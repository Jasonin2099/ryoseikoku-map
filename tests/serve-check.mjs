#!/usr/bin/env node
// The preview server must stay up on malformed URLs and must not escape dist/.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 4181;

function fail(message) {
  throw new Error(message);
}

function get(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: urlPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
  });
}

const child = spawn(process.execPath, [path.join(root, 'scripts/serve.mjs')], {
  cwd: root,
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stderr = '';
child.stderr.on('data', (chunk) => { stderr += chunk; });

async function waitForListen() {
  const start = Date.now();
  while (Date.now() - start < 5000) {
    try {
      const res = await get('/');
      if (res.status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  fail('serve.mjs did not start: ' + stderr);
}

try {
  await waitForListen();

  const home = await get('/');
  if (home.status !== 200 || !home.body.includes('令制国')) fail('GET / should serve index.html');

  const bad = await get('/%');
  if (bad.status !== 400) fail('malformed percent-encoding should be 400, got ' + bad.status);

  const stillUp = await get('/');
  if (stillUp.status !== 200) fail('server died after a malformed URL');

  const traversal = await get('/%2e%2e/package.json');
  if (traversal.status !== 404) fail('path traversal should 404, got ' + traversal.status);
  const pkg = await readFile(path.join(root, 'package.json'), 'utf8');
  if (traversal.body.includes('"name": "ryoseikoku-map"') || traversal.body === pkg) {
    fail('path traversal leaked package.json');
  }

  const missing = await get('/no-such-file.js');
  if (missing.status !== 404) fail('missing file should 404');
} finally {
  child.kill('SIGTERM');
}

console.log('serve-check ok: malformed URLs, traversal, missing files');
