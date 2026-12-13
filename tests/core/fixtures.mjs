import { readFileSync } from 'node:fs';

export const json = path => JSON.parse(readFileSync(new URL('../../contracts/' + path, import.meta.url), 'utf8'));
export const catalog = json('catalog.json');
export function examples() {
  return ['biology', 'chemistry'].map(expected => {
    const file = 'examples/' + expected + '.json';
    return { file, expected, batch: json(file) };
  });
}

// Жасанды сұрақтар тек сынақ кезінде жадта жасалады.
export function full() {
  const [bio, chem] = examples();
  const templates = [...bio.batch.questions, ...chem.batch.questions];
  const questions = [];
  for (const [i, count] of [25, 5, 5, 5].entries()) {
    for (let n = 0; n < count; n++) {
      const id = 'q' + questions.length;
      const { mediaId, ...q } = templates[i];
      questions.push({ ...q, id, familyId: id, prompt: id + ' ' + q.prompt,
        source: templates[0].source, status: 'ready', check: { method: 'test', date: '2026-01-01' },
        level: questions.length < 20 ? 'A' : questions.length < 32 ? 'B' : 'C' });
    }
  }
  bio.batch.questions = questions;
  return bio;
}
