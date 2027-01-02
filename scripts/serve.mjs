#!/usr/bin/env node
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const port = Number(process.env.PORT || 4179);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function resolvePublicFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return { error: 400 };
  }
  let file = path.normalize(decoded).replace(/^\/+/, '');
  if (!file || file.endsWith('/')) file += 'index.html';
  const full = path.resolve(root, file);
  const rel = path.relative(root, full);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    return { error: 404 };
  }
  if (!existsSync(full) || statSync(full).isDirectory()) {
    return { error: 404 };
  }
  return { full };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const resolved = resolvePublicFile(url.pathname);
    if (resolved.error) {
      res.writeHead(resolved.error);
      res.end(resolved.error === 400 ? 'Bad request' : 'Not found');
      return;
    }
    const ext = path.extname(resolved.full);
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(await readFile(resolved.full));
  } catch {
    if (!res.headersSent) {
      res.writeHead(500);
      res.end('Server error');
    } else {
      res.end();
    }
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('http://127.0.0.1:' + port);
});
