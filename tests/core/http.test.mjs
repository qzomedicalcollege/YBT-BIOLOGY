import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { catalog, full } from './fixtures.mjs';
import { collect } from '../../services/import.mjs';
import { Store } from '../../services/store.mjs';
import { server } from '../../services/http.mjs';

test('HTTP, SQLite, иесі, 50 балл және қайта іске қосу', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'orken-'));
  const file = join(dir, 'test.sqlite');
  let db, app, base;
  async function start() {
    db = new Store(file);
    app = server(db, catalog, false);
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    base = 'http://127.0.0.1:' + app.address().port + '/api/v1/sessions';
  }
  async function stop() {
    if (app?.listening) await new Promise(resolve => app.close(resolve));
    db?.close();
    db = null;
  }
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await start();
  const fixture = full();
  const refresh = () => db.replace(collect([fixture], catalog, false, () => true));
  refresh();
  refresh();
  assert.equal(db.pool('biology').questions.length, 40);
  const client = () => {
    let cookie;
    return async (method, path, body, expected = 200) => {
      const headers = { 'Content-Type': 'application/json' };
      if (cookie) headers.Cookie = cookie;
      const res = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
      const value = await res.json();
      assert.equal(res.status, expected);
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      return value;
    };
  };
  const first = client();
  const second = client();
  const params = { subject: 'biology', mode: 'exam' };
  const session = await first('POST', '', params);
  await second('POST', '', params);
  const path = '/' + session.id;
  const answer = path + '/answers/q0';
  const finish = path + '/finish';
  const hidden = data => assert.doesNotMatch(JSON.stringify(data),
    /"(key|explanation|score|maxScore|source|feedback|check|outcome)":/);
  hidden(session);
  assert.equal(session.questions.length, 40);
  assert.equal(session.contexts.length, 1);
  await second('GET', path, undefined, 404);
  await second('PUT', answer, { selected: ['A'] }, 404);
  await second('POST', finish, {}, 404);
  await first('PUT', answer, { selected: ['G'] }, 422);
  await first('PUT', answer, { selected: ['A'] });
  for (const q of fixture.batch.questions) {
    const reply = await first('PUT', path + '/answers/' + q.id, { selected: q.key });
    assert.deepEqual(reply, { saved: true });
  }
  const original = fixture.batch.questions[0].key;
  await first('PUT', answer, { selected: original });
  fixture.batch.questions[0].key = ['A'];
  refresh();
  await stop();
  await start();
  const restored = await first('GET', path);
  hidden(restored);
  assert.deepEqual(restored.answers.q0, original);
  const outcome = await first('POST', finish);
  assert.equal(outcome.score, 50);
  assert.equal(outcome.maxScore, 50);
  assert.equal(outcome.results.length, 40);
  assert.deepEqual(outcome.results[0].key, original);
  await first('PUT', answer, { selected: [] }, 409);
  refresh();
  assert.deepEqual(await first('POST', finish), outcome);
  assert.deepEqual((await first('GET', path)).outcome, outcome);
  await second('GET', path, undefined, 404);
});
