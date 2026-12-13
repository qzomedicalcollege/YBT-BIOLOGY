import { ApiError, exam, requireValid, result, score } from './exam.mjs';

const pick = (row, names) => Object.fromEntries(names.filter(k => Object.hasOwn(row, k)).map(k => [k, row[k]]));
const publicSource = source => pick(source, [
  'bookId', 'part', 'chapter', 'paragraph', 'page', 'endPage', 'figure', 'url',
  'grade', 'authors', 'publisher', 'year', 'stream'
]);
const publicMedia = (pool, rows) => {
  const ids = new Set(rows.map(row => row.mediaId));
  return pool.media.filter(m => ids.has(m.id)).map(m => pick(m, ['id', 'alt', 'path']));
};

function view(session) {
  const { id, mode, subject, questions, contexts, media, answers, outcome } = session;
  const visible = questions.map(q => pick(q, ['id', 'type', 'prompt', 'options', 'rows', 'contextId', 'mediaId']));
  return { id, mode, subject, questions: visible, contexts, media, answers,
    ...(outcome && { outcome }) };
}

function sessionFor(pool, id, params, sample) {
  const { mode, subject, topic, objective, mediaId, bookId, paragraph } = params;
  requireValid(['practice', 'exam'].includes(mode), 'Режим қате');
  const filters = [topic, objective, mediaId, bookId, paragraph].filter(x => x !== undefined);
  requireValid(filters.every(x => typeof x === 'string' && x.trim()) && (mode === 'practice' || !filters.length),
    'Сүзгі жаттығуға ғана беріледі');
  if (!pool.questions.length && pool.ungraded?.length) {
    throw new ApiError(409, 'INSUFFICIENT_POOL', 'Бағалау үшін толық қор қажет',
      { missingAnswerBank: true, ungraded: pool.ungraded.length });
  }
  const contextById = new Map(pool.contexts.map(c => [c.id, c]));
  const questions = mode === 'exam' ? exam(sample ? [] : pool.questions) : pool.questions.filter(q =>
    (!topic || q.topic === topic) && (!objective || q.objective === objective)
    && (!bookId || q.source.bookId === bookId) && (!paragraph || q.source.paragraph === paragraph)
    && (!mediaId || q.mediaId === mediaId || contextById.get(q.contextId)?.mediaId === mediaId));
  if (!questions.length) throw new ApiError(409, 'INSUFFICIENT_POOL', 'Жаттығуға сұрақ табылмады');
  const ids = new Set(questions.map(q => q.contextId));
  const contexts = pool.contexts.filter(c => ids.has(c.id)).map(c => pick(c, ['id', 'text', 'mediaId']));
  return { id, mode, subject, questions, contexts, media: publicMedia(pool, [...questions, ...contexts]),
    answers: {}, rules: 2026 };
}

export function api({ store, catalog, sample, makeId }, owner, method, path, body = {}) {
  const missing = () => { throw new ApiError(404, 'NOT_FOUND', 'Табылмады'); };
  const getPool = subject => {
    requireValid(typeof subject === 'string' && Object.hasOwn(catalog.subjects, subject), 'Пән қате');
    return store.pool(subject);
  };
  const url = new URL(path, 'http://localhost');
  const route = url.pathname;
  requireValid(body && typeof body === 'object' && !Array.isArray(body), 'JSON нысаны қажет');
  if (method === 'GET' && route === '/api/v1/catalog') return catalog;
  if (method === 'GET' && route === '/api/v1/terms') {
    const pool = getPool(url.searchParams.get('subject'));
    return {
      terms: pool.terms.map(t => ({
        ...pick(t, ['id', 'name', 'definition', 'mediaId']), source: publicSource(t.source)
      })),
      media: publicMedia(pool, pool.terms)
    };
  }
  if (method === 'POST' && route === '/api/v1/sessions') {
    const s = sessionFor(getPool(body.subject), makeId(), body, sample);
    store.insert(s, owner);
    return view(s);
  }
  const parts = /^\/api\/v1\/sessions\/([^/]+)(?:\/(finish|answers\/([^/]+)))?$/.exec(route);
  if (!parts) missing();
  const [, id, action, encoded] = parts;
  const s = store.session(id, owner);
  if (!s) missing();
  if (method === 'GET' && !action) return view(s);
  if (method === 'PUT' && encoded) {
    if (s.outcome) throw new ApiError(409, 'FINISHED', 'Сеанс аяқталды');
    let questionId;
    try { questionId = decodeURIComponent(encoded); }
    catch { throw new ApiError(422, 'INVALID_INPUT', 'Сұрақ нөмірі қате'); }
    const q = s.questions.find(row => row.id === questionId);
    if (!q) missing();
    score(q, body.selected);
    s.answers = { ...s.answers, [q.id]: body.selected };
    store.save(s, owner);
    const reply = { saved: true };
    if (s.mode === 'practice') reply.feedback = result(q, body.selected);
    return reply;
  }
  if (method === 'POST' && action === 'finish') {
    if (!s.outcome) {
      const results = s.questions.map(q => result(q, Object.hasOwn(s.answers, q.id) ? s.answers[q.id] : []));
      s.outcome = {
        score: results.reduce((total, r) => total + r.score, 0),
        maxScore: results.reduce((total, r) => total + r.maxScore, 0),
        results
      };
      store.save(s, owner);
    }
    return s.outcome;
  }
  missing();
}
