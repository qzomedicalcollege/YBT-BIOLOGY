import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { api } from './api.mjs';
import { ApiError } from './exam.mjs';

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) throw new ApiError(413, 'TOO_LARGE', 'Сұрау тым үлкен');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError(422, 'INVALID_INPUT', 'JSON пішімі қате'); }
}

const digest = token => createHash('sha256').update(token).digest('hex');

export function server(store, catalog, sample) {
  const options = { store, catalog, sample, makeId: randomUUID };
  const cookieName = sample ? 'orken_sample' : 'orken_owner';
  return createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const body = await readBody(req);
      const cookie = (req.headers.cookie || '').split(';').map(x => x.trim())
        .find(x => x.startsWith(cookieName + '='));
      let token = cookie?.slice(cookieName.length + 1);
      const fresh = !token || !store.known(digest(token));
      if (fresh) token = randomBytes(32).toString('hex');
      const run = () => api(options, digest(token), req.method, req.url, body);
      const value = req.method === 'GET' ? run() : store.transaction(run);
      if (fresh && req.method === 'POST' && value.id) {
        res.setHeader('Set-Cookie', cookieName + '=' + token +
          '; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age=2592000');
      }
      res.end(JSON.stringify(value));
    } catch (error) {
      const err = error instanceof ApiError ? error : new ApiError(500, 'INTERNAL', 'Сервер қатесі');
      res.statusCode = err.status;
      res.end(JSON.stringify({ code: err.code, message: err.message, details: err.details }));
    }
  });
}
