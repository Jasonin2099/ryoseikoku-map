// Optional --site JSON for `scripts/build.mjs`. Kept separate so tests can
// validate configs without running a full font subset / minify build.

import { readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const UNSAFE_ATTR = /["'<>\\\s]/;

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function sitePathFromArgv(argv) {
  const i = argv.indexOf('--site');
  if (i < 0) return null;
  const value = argv[i + 1];
  if (value == null || value.startsWith('-')) {
    throw new Error('Missing path after --site');
  }
  return value;
}

function requireHttpUrl(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(field + ' must be a non-empty string');
  }
  if (UNSAFE_ATTR.test(value)) {
    throw new Error(field + ' contains characters that are not allowed in HTML attributes');
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(field + ' must be an absolute http(s) URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(field + ' must be an absolute http(s) URL');
  }
  return value;
}

function requireScriptUrl(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(field + ' must be a non-empty string');
  }
  if (UNSAFE_ATTR.test(value)) {
    throw new Error(field + ' contains characters that are not allowed in HTML attributes');
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) {
    return requireHttpUrl(value, field);
  }
  return value;
}

export function validateSiteConfig(site) {
  if (!site || typeof site !== 'object' || Array.isArray(site)) {
    throw new Error('Site config must be a JSON object');
  }
  if (site.canonical != null && site.canonical !== '') {
    requireHttpUrl(site.canonical, 'canonical');
  }
  if (site.ogImage != null && site.ogImage !== '') {
    requireHttpUrl(site.ogImage, 'ogImage');
  }
  if (site.ogImageFile != null && site.ogImageFile !== '') {
    if (typeof site.ogImageFile !== 'string') {
      throw new Error('ogImageFile must be a string path');
    }
    const resolved = path.resolve(site.ogImageFile);
    if (!existsSync(resolved) || !statSync(resolved).isFile()) {
      throw new Error('ogImageFile does not exist: ' + site.ogImageFile);
    }
  }
  if (site.extraBody != null && typeof site.extraBody !== 'string') {
    throw new Error('extraBody must be a string');
  }
  if (site.extraScripts != null) {
    if (!Array.isArray(site.extraScripts)) {
      throw new Error('extraScripts must be an array of script URLs');
    }
    site.extraScripts.forEach((src, i) => requireScriptUrl(src, 'extraScripts[' + i + ']'));
  }
  return site;
}

export async function loadSiteConfig(sitePath) {
  if (!sitePath) return null;
  const resolved = path.resolve(sitePath);
  let raw;
  try {
    raw = await readFile(resolved, 'utf8');
  } catch (err) {
    throw new Error('Cannot read site config ' + sitePath + ': ' + err.message);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error('Site config is not valid JSON: ' + err.message);
  }
  return validateSiteConfig(parsed);
}

export function applySiteConfig(html, site) {
  if (!site) return html;
  const canon = site.canonical ? site.canonical.replace(/\/?$/, '/') : '';
  if (canon) {
    const safeCanon = escapeHtml(canon);
    const tags = [
      `<link rel="canonical" href="${safeCanon}">`,
      `<link rel="alternate" hreflang="ja" href="${safeCanon}">`,
      `<meta property="og:url" content="${safeCanon}">`,
    ];
    if (site.ogImage) {
      const safeImage = escapeHtml(site.ogImage);
      tags.push(`<meta property="og:image" content="${safeImage}">`);
      tags.push(`<meta name="twitter:image" content="${safeImage}">`);
    }
    html = html.replace('</title>', `</title>\n${tags.join('\n')}`);
  }
  if (site.extraBody) {
    html = html.replace('</body>', `${site.extraBody}\n</body>`);
  }
  if (Array.isArray(site.extraScripts) && site.extraScripts.length) {
    const scripts = site.extraScripts
      .map((src) => `<script src="${escapeHtml(src)}" defer></script>`)
      .join('\n');
    html = html.replace('</body>', `${scripts}\n</body>`);
  }
  return html;
}
