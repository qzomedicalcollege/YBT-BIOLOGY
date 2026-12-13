import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog, readBanks } from './banks.mjs';
import { server } from './http.mjs';
import { Store } from './store.mjs';

const sample = process.argv.includes('--sample');
const data = readBanks(sample);
const folder = fileURLToPath(new URL('.local/', import.meta.url));
mkdirSync(folder, { recursive: true, mode: 0o700 });
const store = new Store(resolve(folder, sample ? 'sample.sqlite' : 'content.sqlite'));
store.replace(data);
for (const [subject, pool] of Object.entries(data.subjects)) {
  console.log(subject, sample ? 'үлгі' : 'дайын', pool.questions.length,
    'кілтсіз', pool.ungraded.length, 'термин', pool.terms.length);
}
for (const row of data.review) console.warn(row.location, row.id, row.reason);
if (process.argv.includes('--import-only')) {
  store.close();
} else {
  const port = Number(process.env.PORT || 4100);
  const app = server(store, catalog, sample);
  app.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + app.address().port + '/api/v1'));
}
