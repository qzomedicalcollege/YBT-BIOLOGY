const text = x => typeof x === 'string' && x.trim().length > 0;
const fields = (obj, ...names) => names.every(k => text(obj?.[k]));
const https = value => {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
};
const normalized = value => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');

function sourceOK(s, books) {
  return fields(s, 'bookId', 'chapter', 'paragraph', 'url') && https(s.url)
    && Object.hasOwn(books, s.bookId) && Number.isInteger(s.part)
    && s.part >= 1 && s.part <= books[s.bookId].parts
    && Number.isInteger(s.page) && s.page > 0
    && (!('endPage' in s) || (Number.isInteger(s.endPage) && s.endPage >= s.page));
}

function validCheck(check) {
  if (!fields(check, 'method', 'date') || !/^\d{4}-\d{2}-\d{2}$/.test(check.date)) return false;
  const d = new Date(check.date);
  return !isNaN(d) && d.toISOString().startsWith(check.date);
}

function validKey(q) {
  const key = q.key;
  if (!Array.isArray(key) || !key.every(x => [...'ABCDEF'].slice(0, q.options.length).includes(x))) return false;
  if (q.type === 'match') return key.length === 2;
  return key.length === new Set(key).size && key.length >= 1 && key.length <= (q.type === 'multi' ? 3 : 1);
}

// Қорды дерекқорға жазар алдында барлық файлды бірге тексереміз.
export function collect(files, catalog, sample, validPath) {
  const subjects = {};
  const review = [];
  for (const [subject, spec] of Object.entries(catalog.subjects)) {
    const pool = { questions: [], contexts: [], terms: [], media: [] };
    subjects[subject] = pool;
    const ungraded = [];
    const seen = new Map();
    const signatures = new Map();
    const held = new Set();
    for (const { file, batch, expected, keyless } of files.filter(f => f.expected === subject)) {
      let at = file + ' №1';
      const check = (ok, reason) => {
        if (!ok) throw new Error(at + ' — ' + reason);
      };
      check(batch?.version === 1 && batch.subject === expected, 'Пән не нұсқа қате');
      for (const kind of Object.keys(pool)) {
        check(Array.isArray(batch[kind]), kind + ' массиві қажет');
        for (const [i, row] of batch[kind].entries()) {
          at = file + ' ' + kind + ' №' + (i + 1);
          check(fields(row, 'id') && row.id === row.id.trim(), 'ID бос не қате');
          check(!seen.has(row.id), 'ID қайталанды ' + row.id + ' (' + seen.get(row.id) + ')');
          seen.set(row.id, at);
        }
        at = file + ' №1';
      }
      check(batch.questions.length, 'Сұрақ жоқ');
      const hold = (row, reason) => {
        held.add(row.id);
        review.push({ subject, id: row.id, location: seen.get(row.id), reason });
      };
      const media = new Map(batch.media.map(m => [m.id, m]));
      const contexts = new Map(batch.contexts.map(c => [c.id, c]));
      const checkMedia = row => {
        if (!('mediaId' in row)) return;
        check(media.has(row.mediaId), 'Сурет табылмады');
        if (held.has(row.mediaId)) hold(row, 'Сурет тексерілмеген');
      };
      for (const m of batch.media) {
        at = seen.get(m.id);
        check(fields(m, 'alt', 'url', 'author', 'license') && ['cleared', 'pending'].includes(m.rights),
          'Сурет дерегі толық емес');
        if (!https(m.url) || m.rights !== 'cleared' || ('path' in m && !validPath(m.path))) {
          hold(m, 'Сурет құқығын, сілтемесін немесе жолын тексер');
        }
        pool.media.push(m);
      }
      for (const t of batch.terms) {
        at = seen.get(t.id);
        check(fields(t, 'name', 'definition'), 'Термин бос');
        checkMedia(t);
        if (!sourceOK(t.source, spec.books)) hold(t, 'Термин дереккөзін тексер');
        pool.terms.push(t);
      }
      const linked = new Set();
      for (const c of batch.contexts) {
        at = seen.get(c.id);
        check(fields(c, 'text'), 'Контекст бос');
        checkMedia(c);
        pool.contexts.push(c);
      }
      for (const q of batch.questions) {
        at = seen.get(q.id);
        check(fields(q, 'type', 'level', 'topic', 'familyId', 'prompt', 'objective') && (keyless || fields(q, 'explanation')),
          'Міндетті өріс бос');
        check(sample ? q.status === 'sample' : ['draft', 'review', 'ready'].includes(q.status),
          'Күй режимге сәйкес емес');
        check(Object.hasOwn(spec.topics, q.topic) && ['A', 'B', 'C'].includes(q.level),
          'Тақырып не деңгей қате');
        check(['single', 'multi', 'context', 'match'].includes(q.type), 'Түр қате');
        check((q.type === 'context') === ('contextId' in q), 'Контекст байланысы қате');
        if (q.type === 'context') {
          check(contexts.has(q.contextId), 'Контекст табылмады');
          linked.add(q.contextId);
          if (held.has(q.contextId)) hold(q, 'Контекст тексерілмеген');
        }
        checkMedia(q);
        check(Array.isArray(q.options) && q.options.length === (q.type === 'multi' ? 6 : 4)
          && q.options.every(text) && new Set(q.options.map(x => x.trim())).size === q.options.length,
          'Нұсқалар бос, қайталанған немесе саны қате');
        check(q.type === 'match' ? Array.isArray(q.rows) && q.rows.length === 2
          && q.rows.every(text) && q.rows[0].trim() !== q.rows[1].trim() : !('rows' in q),
          'Сәйкестік жолдары қате');
        if (!keyless && !validKey(q)) hold(q, 'Кілт жарамсыз');
        if (!sourceOK(q.source, spec.books)) hold(q, 'Дереккөзді тексер');
        if (q.status === 'review' || (!keyless && q.status === 'ready' && !validCheck(q.check))) {
          hold(q, 'Жауапты қайта тексер');
        }
        if (q.status === 'draft') continue;
        const signature = JSON.stringify([normalized(q.prompt), q.rows?.map(normalized),
          q.options.map(normalized).sort(), q.contextId, q.mediaId]);
        const prior = signatures.get(signature);
        if (prior) {
          if (!held.has(prior.id)) hold(prior, 'Ықтимал көшірме немесе қайшы жауап');
          hold(q, 'Ұқсас тапсырма ' + prior.id);
        } else signatures.set(signature, q);
        if (keyless) ungraded.push(q);
        else pool.questions.push(q);
      }
      for (const c of batch.contexts) {
        at = seen.get(c.id);
        check(linked.has(c.id), 'Сұрақсыз контекст');
      }
    }
    pool.ungraded = ungraded;
    for (const kind of Object.keys(pool)) pool[kind] = pool[kind].filter(row => !held.has(row.id));
  }
  return { subjects, review };
}
