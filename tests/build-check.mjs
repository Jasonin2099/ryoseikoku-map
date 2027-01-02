#!/usr/bin/env node
// Regression checks for --site validation, HTML injection, and ogImageFile handling.
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, copyFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applySiteConfig,
  loadSiteConfig,
  sitePathFromArgv,
  validateSiteConfig,
} from '../scripts/site-config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

function fail(message) {
  throw new Error(message);
}

function expectThrow(fn, snippet) {
  try {
    fn();
  } catch (err) {
    if (!String(err.message).includes(snippet)) {
      fail('expected error containing ' + JSON.stringify(snippet) + ', got ' + err.message);
    }
    return;
  }
  fail('expected throw containing ' + JSON.stringify(snippet));
}

async function expectReject(promise, snippet) {
  try {
    await promise;
  } catch (err) {
    if (!String(err.message).includes(snippet)) {
      fail('expected error containing ' + JSON.stringify(snippet) + ', got ' + err.message);
    }
    return;
  }
  fail('expected rejection containing ' + JSON.stringify(snippet));
}

expectThrow(() => sitePathFromArgv(['node', 'build.mjs', '--site']), 'Missing path after --site');
expectThrow(() => sitePathFromArgv(['node', 'build.mjs', '--site', '--other']), 'Missing path after --site');
if (sitePathFromArgv(['node', 'build.mjs']) !== null) fail('absent --site should be null');

expectThrow(() => validateSiteConfig([]), 'JSON object');
expectThrow(() => validateSiteConfig({ canonical: 1 }), 'canonical must be a non-empty string');
expectThrow(() => validateSiteConfig({ extraScripts: 'app.js' }), 'extraScripts must be an array');
expectThrow(() => validateSiteConfig({ extraBody: ['x'] }), 'extraBody must be a string');
function originUnsafe() {
  return 'https://config-check.invalid/"><script>';
}
expectThrow(
  () => validateSiteConfig({ canonical: originUnsafe() }),
  'not allowed in HTML attributes',
);
expectThrow(() => validateSiteConfig({ canonical: 'javascript:alert(1)' }), 'http(s) URL');
expectThrow(() => validateSiteConfig({ ogImage: '/og.png' }), 'http(s) URL');
expectThrow(
  () => validateSiteConfig({ ogImageFile: path.join(os.tmpdir(), 'ryoseikoku-missing-og.png') }),
  'ogImageFile does not exist',
);

const origin = 'https://config-check.invalid';
const html = applySiteConfig('<title>t</title></body>', {
  canonical: origin,
  ogImage: origin + '/og.png',
  extraScripts: [origin + '/extra.js'],
});
if (!html.includes('<link rel="canonical" href="' + origin + '/">')) {
  fail('canonical tag missing or not slash-normalized');
}
if (!html.includes('<meta property="og:image" content="' + origin + '/og.png">')) {
  fail('og:image missing');
}
if (!html.includes('<script src="' + origin + '/extra.js" defer></script>')) {
  fail('extraScripts missing');
}

const tmp = await mkdtemp(path.join(os.tmpdir(), 'ryoseikoku-site-'));
try {
  const missing = path.join(tmp, 'missing.json');
  await expectReject(loadSiteConfig(missing), 'Cannot read site config');

  const badJson = path.join(tmp, 'bad.json');
  await writeFile(badJson, 'not json');
  await expectReject(loadSiteConfig(badJson), 'not valid JSON');

  const arrayPath = path.join(tmp, 'array.json');
  await writeFile(arrayPath, '[]');
  await expectReject(loadSiteConfig(arrayPath), 'JSON object');

  const env = { ...process.env };
  if (!env.FONT_OPTIONAL) {
    const fontCandidates = [
      env.FONT_FILE,
      path.join(root, '.cache/fonts/京華老宋体v3.0.ttf'),
      path.join(root, 'vendor/fonts/京華老宋体v3.0.ttf'),
    ].filter(Boolean);
    if (!fontCandidates.some((p) => existsSync(p))) env.FONT_OPTIONAL = '1';
  }

  function runBuild(args) {
    return spawnSync(process.execPath, [path.join(root, 'scripts/build.mjs'), ...args], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
  }

  const noPath = runBuild(['--site']);
  if (noPath.status === 0) fail('--site without a path should fail');
  if (!String(noPath.stderr).includes('Missing path after --site')) {
    fail('--site without a path should print a clear error, got: ' + noPath.stderr);
  }

  const missingFile = runBuild(['--site', missing]);
  if (missingFile.status === 0) fail('missing site config should fail');
  if (!String(missingFile.stderr).includes('Cannot read site config')) {
    fail('missing site config should print a clear error, got: ' + missingFile.stderr);
  }

  const ogMissing = path.join(tmp, 'og-missing.json');
  await writeFile(ogMissing, JSON.stringify({ ogImageFile: path.join(tmp, 'nope.png') }));
  const beforeOg = existsSync(path.join(dist, 'og.png'));
  const ogFail = runBuild(['--site', ogMissing]);
  if (ogFail.status === 0) fail('missing ogImageFile should fail');
  if (!String(ogFail.stderr).includes('ogImageFile does not exist')) {
    fail('missing ogImageFile should print a clear error, got: ' + ogFail.stderr);
  }
  if (beforeOg && !existsSync(path.join(dist, 'og.png'))) {
    fail('a rejected site config must not wipe the previous dist/og.png');
  }

  const customOg = path.join(tmp, 'custom-og.png');
  await copyFile(path.join(root, 'assets/og.png'), customOg);
  const good = path.join(tmp, 'site.json');
  await writeFile(good, JSON.stringify({
    canonical: 'https://config-check.invalid',
    ogImage: 'https://config-check.invalid/og.png',
    ogImageFile: customOg,
    extraBody: '<!-- site-extra -->',
    extraScripts: ['https://config-check.invalid/extra.js'],
  }));
  const built = runBuild(['--site', good]);
  if (built.status !== 0) fail('valid site config failed: ' + built.stderr + built.stdout);
  const outHtml = await readFile(path.join(dist, 'index.html'), 'utf8');
  if (!outHtml.includes('href="https://config-check.invalid/"')) fail('built canonical missing');
  if (!outHtml.includes('content="https://config-check.invalid/og.png"')) fail('built og:image missing');
  if (!outHtml.includes('<!-- site-extra -->')) fail('built extraBody missing');
  if (!outHtml.includes('src="https://config-check.invalid/extra.js"')) fail('built extraScripts missing');
  if (!existsSync(path.join(dist, 'og.png'))) fail('custom og.png was not copied');
} finally {
  await rm(tmp, { recursive: true, force: true });
  const restoreEnv = { ...process.env };
  if (!restoreEnv.FONT_OPTIONAL) {
    const fontCandidates = [
      restoreEnv.FONT_FILE,
      path.join(root, '.cache/fonts/京華老宋体v3.0.ttf'),
      path.join(root, 'vendor/fonts/京華老宋体v3.0.ttf'),
    ].filter(Boolean);
    if (!fontCandidates.some((p) => existsSync(p))) restoreEnv.FONT_OPTIONAL = '1';
  }
  const restored = spawnSync(process.execPath, [path.join(root, 'scripts/build.mjs')], {
    cwd: root,
    env: restoreEnv,
    encoding: 'utf8',
  });
  if (restored.status !== 0) {
    throw new Error('failed to restore default dist after site-config checks: ' + restored.stderr);
  }
}

console.log('build-check ok: site-config validation, HTML escaping, ogImageFile, default rebuild');
