import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api } from '../../services/api.mjs';
import { catalog, readBanks } from '../../services/banks.mjs';
import { Store } from '../../services/store.mjs';
import { full } from './fixtures.mjs';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'orken-banks-'));
  const db = new Store(join(root, 'test.sqlite'));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  function write(subject, name, value) {
    const path = join(root, 'content', subject);
    mkdirSync(path, { recursive: true });
    const file = join(path, name);
    writeFileSync(file, JSON.stringify(value));
    return file;
  }
  return { db, write, env: { ORKEN_ROOT: root } };
}

test('Ашық қор жеке нұсқа мен статистиканы қайталамайды, жабық қор бөлек оқылады', t => {
  const { db, write, env } = setup(t);
  const { batch } = full();
  const questions = batch.questions.map(({ key, explanation, check, ...q }) => q);
  const visible = { ...batch, questions };
  write('biology', 'bank.json', visible);
  write('biology', 'batch-001.json', visible);
  write('biology', 'exam-001.json', visible);
  write('chemistry', 'bank-stats.json', { questions: 40 });
  write('chemistry', 'exam-index.public.json', []);
  const chemistry = structuredClone(visible);
  chemistry.subject = 'chemistry';
  const { books } = catalog.subjects.chemistry;
  for (const row of [...chemistry.questions, ...chemistry.terms]) {
    row.source.bookId = Object.keys(books)[0];
  }
  write('chemistry', 'bank.public.json', chemistry);
  db.replace(readBanks(false, env));
  db.replace(readBanks(false, env));
  const call = (method, route, body) =>
    api({ store: db, catalog, sample: false, makeId: () => 's' }, 'owner', method, '/api/v1/' + route, body);
  for (const subject of ['biology', 'chemistry']) {
    assert.equal(db.pool(subject).ungraded.length, 40);
    assert.equal(db.pool(subject).questions.length, 0);
    assert.equal(call('GET', 'terms?subject=' + subject).terms.length, 1);
    for (const mode of ['practice', 'exam']) {
      assert.throws(() => call('POST', 'sessions', { subject, mode }),
        e => e.status === 409 && e.details.missingAnswerBank && e.details.ungraded === 40);
    }
  }
  env.ORKEN_BIOLOGY_BANK = write('biology', 'private.json', batch);
  db.replace(readBanks(false, env));
  assert.equal(db.pool('biology').ungraded.length, 0);
  assert.equal(db.pool('chemistry').questions.length, 0);
  assert.equal(call('POST', 'sessions', { subject: 'biology', mode: 'exam' }).questions.length, 40);
  assert.equal(readBanks(true, env).subjects.biology.questions.length, 2);
  env.ORKEN_BIOLOGY_BANK = write('biology', 'private.json', visible);
  assert.throws(() => readBanks(false, env), /private.json questions №1/);
});

test('SQLite қатесі бұрынғы қор мен кезекті өзгертпейді', t => {
  const { db, env, write } = setup(t);
  const { batch } = full();
  batch.questions[0].status = 'review';
  write('biology', 'batch-001.json', batch);
  const data = readBanks(false, env);
  db.replace(data);
  assert.equal(db.pool('biology').questions.length, 39);
  assert.equal(data.review.length, 1);
  assert.throws(() => db.replace({ subjects: {}, review: [...data.review, ...data.review] }), /UNIQUE/);
  assert.equal(db.pool('biology').questions.length, 39);
  assert.equal(db.db.prepare('SELECT count(*) AS n FROM review').get().n, 1);
  assert.equal(db.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});
