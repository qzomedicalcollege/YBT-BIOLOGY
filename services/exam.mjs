export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    Object.assign(this, { status, code, details });
  }
}

export function requireValid(condition, message = 'Жауап пішімі қате') {
  if (!condition) throw new ApiError(422, 'INVALID_INPUT', message);
}

export function score({ type, key, options }, selected) {
  requireValid(Array.isArray(selected));
  if (selected.length === 0) return 0;
  const choices = [...'ABCDEF'].slice(0, options.length);
  if (type === 'match') {
    requireValid(selected.length === 2 && selected.every(x => x === null || choices.includes(x)));
    return selected.filter((x, i) => x === key[i]).length;
  }
  requireValid(selected.every(x => choices.includes(x)) && new Set(selected).size === selected.length);
  if (type !== 'multi') {
    requireValid(selected.length === 1);
    return Number(selected[0] === key[0]);
  }
  const hits = selected.filter(x => key.includes(x)).length;
  const extra = selected.length - hits;
  const missed = key.length - hits;
  if (hits === 0 || extra >= 2 || missed >= 2) return 0;
  return extra || missed ? 1 : 2;
}

export function result(q, selected = []) {
  return {
    questionId: q.id, score: score(q, selected),
    maxScore: ['multi', 'match'].includes(q.type) ? 2 : 1,
    key: q.key, explanation: q.explanation, source: q.source
  };
}

const counts = { single: 25, context: 5, match: 5, multi: 5 };
const levels = { A: 20, B: 12, C: 8 };
const families = rows => new Set(rows.map(q => q.familyId));

function shortfall(rows, field, targets) {
  return Object.fromEntries(Object.entries(targets).map(([name, need]) => [
    name, Math.max(0, need - families(rows.filter(q => q[field] === name)).size)
  ]));
}

// Бір топтың нұсқалары түрі мен деңгейі бойынша өзгере алады.
// Топты таңдаған соң оның қалған нұсқаларына қайта оралмаймыз.
function complete(rows, group) {
  const used = families(group);
  const variants = new Map();
  for (const q of rows) {
    if (q.type === 'context' || used.has(q.familyId)) continue;
    if (!variants.has(q.familyId)) variants.set(q.familyId, new Map());
    variants.get(q.familyId).set(q.type + q.level, q);
  }
  const target = { ...counts, ...levels };
  for (const q of group) {
    target.context--;
    target[q.level]--;
  }
  const available = [...variants.values()];
  const suffix = Array(available.length + 1);
  suffix[available.length] = Object.fromEntries(Object.keys(target).map(k => [k, 0]));
  for (let i = available.length - 1; i >= 0; i--) {
    const capacity = { ...suffix[i + 1] };
    const keys = new Set([...available[i].values()].flatMap(q => [q.type, q.level]));
    for (const k of keys) capacity[k]++;
    suffix[i] = capacity;
  }
  // Бірдей қалдықты үлкенірек жиыннан жинау мүмкін болмаса,
  // оның ішкі жиынын тексерудің қажеті жоқ. Тереңдік ең көбі 35.
  const failed = new Map();
  const chosen = [...group];
  function search(start, remaining) {
    if (chosen.length === 40) return true;
    const id = Object.values(remaining).join(',');
    if (failed.get(id) <= start) return false;
    const keys = Object.keys(remaining);
    for (let i = start; i < available.length; i++) {
      if (available.length - i < 40 - chosen.length ||
          keys.some(k => remaining[k] > suffix[i][k])) break;
      for (const q of available[i].values()) {
        if (!remaining[q.type] || !remaining[q.level]) continue;
        const left = { ...remaining };
        left[q.type]--;
        left[q.level]--;
        chosen.push(q);
        if (search(i + 1, left)) return true;
        chosen.pop();
      }
    }
    failed.set(id, start);
    return false;
  }
  if (search(0, target)) return Object.keys(counts).flatMap(t => chosen.filter(q => q.type === t));
}

export function exam(rows) {
  const groups = new Map();
  for (const q of rows.filter(q => q.type === 'context')) {
    if (!groups.has(q.contextId)) groups.set(q.contextId, []);
    groups.get(q.contextId).push(q);
  }
  const eligible = [...groups.values()].filter(g => g.length === 5 && families(g).size === 5);
  const details = {
    questions: Math.max(0, 40 - rows.length),
    families: Math.max(0, 40 - families(rows).size),
    types: shortfall(rows, 'type', counts),
    levels: shortfall(rows, 'level', levels),
    contextGroups: eligible.length ? 0 : 1,
    largestContext: Math.max(0, ...[...groups.values()].map(g => families(g).size))
  };
  if (!details.families && !Object.values(details.types).some(Boolean)
      && !Object.values(details.levels).some(Boolean) && eligible.length) {
    for (const group of eligible) {
      const chosen = complete(rows, group);
      if (chosen) return chosen;
    }
    details.conflict = 'Түр, деңгей және бірегей топ шарттары бір нұсқада үйлеспейді';
  }
  throw new ApiError(409, 'INSUFFICIENT_POOL', 'Сынаққа сұрақ жеткіліксіз', details);
}
