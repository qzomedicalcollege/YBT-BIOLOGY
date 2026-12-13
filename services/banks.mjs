import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { resolve, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from './import.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function load(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (err) {
    const line = err.message.match(/line (\d+)/)?.[1] || 1;
    throw new Error(file + ' №' + line + ' — JSON файлын оқу мүмкін болмады');
  }
}

export const catalog = load(resolve(root, 'contracts/catalog.json'));

// Толық қор алғашқы топтамалар мен жеке нұсқаларды да қамтиды.
function paths(dir) {
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).sort();
  for (const name of ['bank.json', 'bank.public.json']) {
    if (names.includes(name)) return [resolve(dir, name)];
  }
  return names.filter(name => /^batch-.*\.json$/.test(name)).map(name => resolve(dir, name));
}

export function readBanks(sample, env = process.env) {
  const publicRoot = sample ? root : resolve(env.ORKEN_ROOT || root);
  function validPath(path) {
    if (typeof path !== 'string' || isAbsolute(path)) return false;
    const file = resolve(publicRoot, path);
    return existsSync(file) && realpathSync(file).startsWith(realpathSync(publicRoot) + sep)
      && statSync(file).isFile();
  }
  const files = [];
  for (const expected of Object.keys(catalog.subjects)) {
    const privateFile = env['ORKEN_' + expected.toUpperCase() + '_BANK'];
    const sources = sample ? [resolve(root, 'contracts/examples', expected + '.json')]
      : privateFile ? [resolve(privateFile)] : paths(resolve(publicRoot, 'content', expected));
    for (const file of sources) {
      const batch = load(file);
      const keyless = !sample && !privateFile && Array.isArray(batch?.questions)
        && batch.questions.every(q => q && typeof q === 'object' && !('key' in q) && !('explanation' in q));
      files.push({ file, expected, batch, keyless });
    }
  }
  return collect(files, catalog, sample, validPath);
}
