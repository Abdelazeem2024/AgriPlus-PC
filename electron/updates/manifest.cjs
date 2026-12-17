'use strict';
const { createPublicKey, createHash, verify } = require('node:crypto');
const fs = require('node:fs');
const BASE = 'https://github.com/Abdelazeem2024/Agri-plus-updates-';
const FEED = `${BASE}/releases/latest/download/windows-update.json`;
const INSTALLER = 'AgriPlus-Setup-x64.exe';
const MAX_BYTES = 512 * 1024 * 1024; // R-106: سقف واقعي لمثبّت، لا 2GiB
const MAX_MANIFEST = 32 * 1024;
const DOMAIN = Buffer.from('AgriPlus Windows updates v1\0');
const VERSION = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
const SEQUENCE_STEP = 1_000_000;
const TAG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
const KEYS = ['schema', 'product', 'platform', 'arch', 'channel', 'version', 'sequence', 'issuedAt', 'expiresAt', 'tag', 'url', 'size', 'sha512'];
function fail(code) { throw Object.assign(new Error(code), { code }); }
function exact(regex, value) { return typeof value === 'string' && value.match(regex)?.[0] === value; }
function compareVersion(a, b) {
  if (!exact(VERSION, a) || !exact(VERSION, b)) fail('INVALID_VERSION');
  const aa = a.split('.').map(Number), bb = b.split('.').map(Number);
  return (aa[0] - bb[0]) || (aa[1] - bb[1]) || (aa[2] - bb[2]);
}
function versionFloor(version) {
  compareVersion(version, version);
  const [major, minor, patch] = version.split('.').map(Number);
  return (major * 1_000_000 + minor * 1000 + patch) * SEQUENCE_STEP + 1;
}
function installerUrl(tag) {
  if (!exact(TAG, tag)) fail('INVALID_TAG');
  return `${BASE}/releases/download/${tag}/${INSTALLER}`;
}
function decode(value, encoding) {
  if (typeof value !== 'string' || !value.length) fail('INVALID_ENCODING');
  const bytes = Buffer.from(value, encoding);
  if (bytes.toString(encoding) !== value) fail('INVALID_ENCODING');
  return bytes;
}
function utc(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) fail('INVALID_TIME');
  return ms;
}
function validThrough(issuedAt) {
  const date = new Date(utc(issuedAt));
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.toISOString();
}
function validate(payload, now) {
  if (!payload || Object.keys(payload).sort().join(',') !== [...KEYS].sort().join(',')) fail('INVALID_PAYLOAD');
  const { schema, product, platform, arch, channel, version, sequence, tag, url, size, sha512 } = payload;
  if (schema !== 1 || product !== 'com.agriplus.app' || platform !== 'win32' || arch !== 'x64' || channel !== 'stable') fail('WRONG_PRODUCT');
  if (!exact(VERSION, version) || !Number.isSafeInteger(sequence) || sequence < 1) fail('INVALID_VERSION');
  const floor = versionFloor(version);
  if (sequence < floor || sequence >= floor + SEQUENCE_STEP) fail('INVALID_SEQUENCE');
  if (url !== installerUrl(tag)) fail('INVALID_URL');
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES || decode(sha512, 'base64').length !== 64) fail('INVALID_ARTIFACT');
  const issued = utc(payload.issuedAt), expires = utc(payload.expiresAt);
  if (expires <= issued || expires > utc(validThrough(payload.issuedAt)) || issued > now + 5 * 60 * 1000) fail('INVALID_TIME');
  if (now >= expires) fail('UPDATE_EXPIRED');
  return Object.freeze(payload);
}
function publicKey(pem) {
  if (typeof pem !== 'string') fail('UPDATE_KEY_MISSING');
  const normalized = pem.replaceAll('\r\n', '\n');
  const shape = normalized.match(/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n?$/);
  if (!shape || shape[0] !== normalized) fail('INVALID_PUBLIC_KEY');
  const canonical = normalized.endsWith('\n') ? normalized : normalized + '\n';
  const key = createPublicKey(canonical);
  if (key.asymmetricKeyType !== 'ed25519' || key.export({ type: 'spki', format: 'pem' }) !== canonical) fail('WRONG_KEY_TYPE');
  return key;
}
function readSigned(raw, key, now = Date.now()) {
  if (!Buffer.isBuffer(raw) || raw.length > MAX_MANIFEST) fail('INVALID_ENVELOPE');
  const env = JSON.parse(raw.toString('utf8'));
  if (!env || Object.keys(env).sort().join(',') !== 'payload,signature') fail('INVALID_ENVELOPE');
  const bytes = decode(env.payload, 'base64url'), sig = decode(env.signature, 'base64url');
  if (sig.length !== 64 || !verify(null, Buffer.concat([DOMAIN, bytes]), key, sig)) fail('INVALID_SIGNATURE');
  return validate(JSON.parse(bytes.toString('utf8')), now);
}
function digestFile(file) {
  if (!fs.lstatSync(file).isFile()) fail('INVALID_INSTALLER_FILE');
  const fd = fs.openSync(file, 'r');
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size < 1 || st.size > MAX_BYTES) fail('INVALID_INSTALLER_FILE');
    const hash = createHash('sha512'), buffer = Buffer.allocUnsafe(1024 * 1024);
    let read, size = 0;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      size += read;
      if (size > st.size) fail('INSTALLER_CHANGED');
      hash.update(buffer.subarray(0, read));
    }
    if (size !== st.size) fail('INSTALLER_CHANGED');
    return { size, sha512: hash.digest('base64') };
  } finally { fs.closeSync(fd); }
}
function verifyFile(file, manifest) {
  const observed = digestFile(file);
  if (manifest.size !== observed.size || manifest.sha512 !== observed.sha512) fail('INSTALLER_MISMATCH');
}
module.exports = { BASE, FEED, INSTALLER, MAX_MANIFEST, DOMAIN, compareVersion, versionFloor, installerUrl, validThrough, validate, publicKey, readSigned, digestFile, verifyFile, fail };
