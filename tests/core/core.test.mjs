import { test } from 'node:test';
import assert from 'node:assert/strict';
import { json, catalog, examples, full } from './fixtures.mjs';
import { score, exam } from '../../services/exam.mjs';
import { collect } from '../../services/import.mjs';
import { api } from '../../services/api.mjs';

test('Бір жауап, контекст және екі тәуелсіз жол', () => {
  const [bio, chem] = examples();
  for (const q of bio.batch.questions) {
    assert.equal(score(q, q.key), 1);
    assert.equal(score(q, ['A']), 0);
    assert.equal(score(q, []), 0);
    assert.throws(() => score(q, ['A', 'B']), { status: 422 });
    assert.throws(() => score(q, ['E']), { status: 422 });
  }
  const q = chem.batch.questions[0];
  assert.equal(score(q, q.key), 2);
  assert.equal(score(q, [q.key[0], null]), 1);
  assert.equal(score(q, [null, q.key[1]]), 1);
  assert.equal(score(q, ['A', 'A']), 0);
  assert.equal(score(q, [null, null]), 0);
  assert.equal(score(q, []), 0);
  assert.equal(score({ ...q, key: ['A', 'A'] }, ['A', 'A']), 2);
  assert.throws(() => score(q, ['A']), { status: 422 });
  assert.throws(() => score(q, ['A', 'Z']), { status: 422 });
});

test('Көп жауапты бағалау матрицасы', () => {
  const question = examples()[1].batch.questions[1];
  const matrix = [
    ['A', ['B', 'ABC', ''], ['AB'], ['A']],
    ['AC', ['B', 'ABD', ''], ['A', 'AB', 'ACD'], ['AC', 'CA']],
    ['ACF', ['A', 'AD', 'ACDE', '', 'ABCDEF'], ['AC', 'ACD', 'ACFD'], ['ACF']]
  ];
  for (const [key, ...cases] of matrix) {
    cases.forEach((answers, points) => {
      for (const answer of answers) assert.equal(score({ ...question, key: [...key] }, [...answer]), points);
    });
  }
  for (const invalid of [null, 'A', ['A', 'A'], ['G'], ['AB'], [null], [1]]) {
    assert.throws(() => score(question, invalid), { status: 422 });
  }
});

test('Импорт оқшауланған, қайта жүктеу және кезек', () => {
  const files = examples();
  const load = () => collect(files, catalog, true, () => true);
  assert.deepEqual(load(), load());
  assert.equal(load().subjects.chemistry.questions.length, 2);
  assert.throws(() => collect(files, catalog, false, () => true), /biology.json questions №1/);
  assert.throws(() => collect([...files, files[0]], catalog, true, () => true), /ID қайталанды/);
  const q = files[0].batch.questions[0];
  files[0].batch.questions.push({ ...q, id: 'other', key: ['A'] });
  assert.equal(load().subjects.biology.questions.length, 1);
  assert.equal(load().review.length, 2);
  files[0].batch.questions.pop();
  q.source.page = 0;
  assert.equal(load().review[0].id, q.id);
  files[0].batch.questions[1].contextId = 'missing';
  assert.throws(load, /biology.json questions №2/);
  files[0].batch.questions.pop();
  assert.throws(load, /biology.json contexts №1/);
  q.prompt = ' ';
  assert.throws(load, /biology.json questions №1/);
});

test('Ұқсас нұсқалар арасынан 40 бірегей топ және бір контекст таңдалады', () => {
  const rows = full().batch.questions;
  const variant = { ...rows[0], id: 'alt', level: 'C' };
  const chosen = exam([...rows, variant]);
  assert.deepEqual(chosen.map(q => q.id), rows.map(q => q.id));
  assert.equal(new Set(chosen.map(q => q.familyId)).size, 40);
  assert.equal(new Set(chosen.slice(25, 30).map(q => q.contextId)).size, 1);
  assert.equal(chosen.filter(q => q.level === 'A').length, 20);
  assert.equal(chosen.filter(q => q.level === 'B').length, 12);
  assert.equal(chosen.filter(q => q.level === 'C').length, 8);
  assert.throws(() => exam(rows.slice(1)), e =>
    e.status === 409 && e.details.levels.A === 1 && e.details.types.single === 1 && e.details.families === 1);
  rows[27].contextId = 'other';
  assert.throws(() => exam(rows), e => e.details.contextGroups === 1 && e.details.largestContext === 4);
});

test('API үлгісі, оқшаулау және жаттығу', () => {
  const pools = collect(examples(), catalog, true, () => true).subjects;
  const memory = new Map();
  const store = {
    pool: subject => pools[subject],
    insert: (s, owner) => memory.set(owner + s.id, s),
    session: (id, owner) => memory.get(owner + id),
    save: (s, owner) => memory.set(owner + s.id, s)
  };
  const call = (method, path, body, owner = 'one') => api(
    { store, catalog, sample: true, makeId: () => 'demo-' + body?.subject }, owner, method, '/api/v1/' + path, body);
  assert.deepEqual(call('GET', 'catalog'), catalog);
  assert.equal(call('GET', 'terms?subject=biology').terms.length, 1);
  for (const example of json('examples/student.json').sessions) {
    const s = call('POST', 'sessions', { subject: example.subject, mode: 'practice' });
    assert.deepEqual(s, example);
    const path = 'sessions/' + s.id;
    assert.throws(() => call('GET', path, {}, 'two'), { status: 404 });
    const q = pools[s.subject].questions[0];
    const saved = call('PUT', path + '/answers/' + q.id, { selected: q.key });
    assert.equal(saved.feedback.score, saved.feedback.maxScore);
    assert.deepEqual(call('GET', path).answers[q.id], q.key);
    assert.equal(call('POST', path + '/finish').score, saved.feedback.score);
  }
  assert.throws(() => call('POST', 'sessions', { subject: 'biology', mode: 'exam' }),
    e => e.status === 409 && e.details.questions === 40);
});

test('Сынақты қайта ашу, жабық кілт, өзгерген нұсқа және 50 балл', () => {
  const file = full();
  const pools = collect([file], catalog, false, () => true).subjects;
  const memory = new Map();
  const store = {
    pool: subject => pools[subject],
    insert: (s, owner) => memory.set(owner + s.id, JSON.stringify(s)),
    session: (id, owner) => JSON.parse(memory.get(owner + id) || 'null'),
    save: (s, owner) => memory.set(owner + s.id, JSON.stringify(s))
  };
  const call = (method, path, body, owner = 'one') => api(
    { store, catalog, sample: false, makeId: () => 'test' }, owner, method, '/api/v1/sessions' + path, body);
  const created = call('POST', '', { subject: 'biology', mode: 'exam' });
  assert.equal(created.questions.length, 40);
  for (const row of created.questions) assert.equal('key' in row || 'explanation' in row || 'source' in row, false);
  assert.throws(() => call('POST', '/test/finish', {}, 'other'), { status: 404 });
  const answer = '/test/answers/q0';
  assert.throws(() => call('PUT', answer, { selected: ['A'] }, 'other'), { status: 404 });
  assert.throws(() => call('PUT', answer, { selected: ['F'] }), { status: 422 });
  call('PUT', answer, { selected: ['A'] });
  for (const q of file.batch.questions) {
    assert.deepEqual(call('PUT', '/test/answers/' + q.id, { selected: q.key }), { saved: true });
  }
  const original = pools.biology.questions[0].key;
  pools.biology.questions[0].key = ['A'];
  const session = call('GET', '/test');
  assert.deepEqual(session.answers.q0, original);
  assert.equal('outcome' in session, false);
  const outcome = call('POST', '/test/finish');
  assert.equal(outcome.score, 50);
  assert.equal(outcome.maxScore, 50);
  assert.throws(() => call('PUT', answer, { selected: [] }), { status: 409 });
  assert.deepEqual(call('POST', '/test/finish'), outcome);
  assert.deepEqual(call('GET', '/test').outcome, outcome);
});
