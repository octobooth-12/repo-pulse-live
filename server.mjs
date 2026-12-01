// Zero-dependency live server: serves docs/ and proxies a small allowlist of
// GitHub REST endpoints with your token + ETag caching (304s are free).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'docs');
const PORT = Number(process.env.PORT || 4173);
const REPO = process.env.REPO || 'octobooth-12/repo-pulse-live';
const POLL_MS = Number(process.env.POLL_MS || 5000);

let token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
if (!token) {
  try { token = execFileSync('gh', ['auth', 'token'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* unauthenticated */ }
}

const ALLOWED = /^\/repos\/[\w.-]+\/[\w.-]+\/(issues|issues\/comments|pulls|pulls\/comments|actions\/runs)(\?[\w=&%.-]*)?$/;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const cache = new Map();

async function proxy(apiPath, res) {
  if (!ALLOWED.test(apiPath)) return send(res, 403, 'application/json', JSON.stringify({ message: 'Path not allowed' }));
  const hit = cache.get(apiPath);
  if (hit && Date.now() - hit.at < 2000) return send(res, 200, 'application/json', hit.body, hit.headers);
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'repo-pulse-live', 'x-github-api-version': '2022-11-28' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (hit?.etag) headers['if-none-match'] = hit.etag;
  const r = await fetch(`https://api.github.com${apiPath}`, { headers });
  const rl = { 'x-ratelimit-remaining': r.headers.get('x-ratelimit-remaining') || '' };
  if (r.status === 304 && hit) {
    hit.at = Date.now();
    return send(res, 200, 'application/json', hit.body, { ...hit.headers, ...rl });
  }
  const body = await r.text();
  if (r.ok) cache.set(apiPath, { body, etag: r.headers.get('etag'), at: Date.now(), headers: rl });
  send(res, r.status, 'application/json', body, rl);
}

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET') return send(res, 405, 'text/plain', 'Method not allowed');
    if (url.pathname === '/config.json') {
      return send(res, 200, 'application/json', JSON.stringify({ apiBase: '/gh', repo: REPO, pollMs: POLL_MS, authenticated: Boolean(token) }));
    }
    if (url.pathname.startsWith('/gh/')) return await proxy(url.pathname.slice(3) + url.search, res);
    const file = path.normalize(path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(ROOT + path.sep)) return send(res, 403, 'text/plain', 'Forbidden');
    send(res, 200, TYPES[path.extname(file)] || 'application/octet-stream', await readFile(file));
  } catch (err) {
    send(res, err.code === 'ENOENT' ? 404 : 502, 'text/plain', err.code === 'ENOENT' ? 'Not found' : String(err.message));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Repo Pulse live → http://localhost:${PORT}  (repo: ${REPO}, auth: ${token ? 'yes' : 'no'}, poll: ${POLL_MS}ms)`);
});
