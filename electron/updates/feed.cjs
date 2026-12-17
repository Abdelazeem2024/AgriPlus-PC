'use strict';
const https = require('node:https');
const fs = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { FEED, MAX_MANIFEST, fail } = require('./manifest.cjs');
const REDIRECT_ORIGINS = new Set(['https://github.com', 'https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com']);
function checkOrigin(url) {
  if (!REDIRECT_ORIGINS.has(url.origin) || url.username || url.password) fail('UNTRUSTED_REDIRECT');
  return url;
}
function openResponse(url, signal, hops = 0) {
  checkOrigin(url);
  if (hops > 5) fail('TOO_MANY_REDIRECTS');
  return new Promise((resolve, reject) => {
    const req = https.get(url, { signal, headers: { Accept: 'application/octet-stream, application/json', 'Cache-Control': 'no-cache', 'User-Agent': 'AgriPlus-Updater' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        res.resume();
        try { resolve(openResponse(new URL(res.headers.location, url), signal, hops + 1)); } catch (e) { reject(e); }
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP_${res.statusCode}`)); return; }
      resolve(res);
    });
    req.on('error', reject);
  });
}
async function fetchManifest() {
  const res = await openResponse(new URL(FEED), AbortSignal.timeout(12_000));
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > MAX_MANIFEST) fail('MANIFEST_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
async function downloadInstaller(payload, output, onProgress) {
  const signal = AbortSignal.timeout(60 * 60_000);
  const res = await openResponse(new URL(payload.url), signal);
  res.setTimeout(60_000, () => res.destroy(new Error('DOWNLOAD_STALLED')));
  const declared = res.headers['content-length'];
  if (declared != null && Number(declared) !== payload.size) { res.destroy(); fail('INSTALLER_SIZE'); }
  let received = 0, lastPercent = -1;
  const checkSize = new Transform({
    transform(chunk, _encoding, done) {
      received += chunk.length;
      if (received > payload.size) return done(new Error('INSTALLER_SIZE'));
      const percent = Math.floor(100 * received / payload.size);
      if (percent !== lastPercent) { lastPercent = percent; onProgress(percent); }
      done(null, chunk);
    },
  });
  await pipeline(res, checkSize, fs.createWriteStream(output, { flags: 'wx', mode: 0o600 }), { signal });
  if (received !== payload.size) fail('INSTALLER_SIZE');
}
module.exports = { fetchManifest, downloadInstaller, checkOrigin };
