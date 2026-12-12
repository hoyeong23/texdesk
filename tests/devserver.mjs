// Serves this working copy for local testing.
//
//   node tests/devserver.mjs [port] [fallback]      (default: 8180, the published site)
//
// Files that are not in the working copy are fetched from `fallback`. That is how the TeX engine
// (520 MB, not in git) gets here without being downloaded first. Nothing is cached, so an edit shows
// on the next reload. Open http://localhost:<port>/#/local for the project that needs no sign-in.

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2] || 8180);
const fallback = (process.argv[3] || 'https://hoyeong23.github.io/texdesk').replace(/\/+$/, '');
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', wasm: 'application/wasm', woff2: 'font/woff2',
  svg: 'image/svg+xml', txt: 'text/plain; charset=utf-8',
};

http.createServer((req, res) => {
  const relative = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.resolve(root, relative);
  const inside = file === root || file.startsWith(root + path.sep);
  if (inside && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
    return;
  }
  (fallback.startsWith('https:') ? https : http)
    .get(fallback + req.url, (upstream) => { res.writeHead(upstream.statusCode, upstream.headers); upstream.pipe(res); })
    .on('error', () => { res.writeHead(502); res.end(); });
}).listen(port, '127.0.0.1', () => console.log(`TeXDesk working copy on http://localhost:${port}  (missing files from ${fallback})`));
