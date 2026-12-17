'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { createController, nextDue } = require('../electron/updates/controller.cjs');
const { DOMAIN, validThrough, installerUrl, readSigned, verifyFile, digestFile, versionFloor, publicKey } = require('../electron/updates/manifest.cjs');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-updater-check-'));
const statePath = path.join(work, 'state.json');
const k = generateKeyPairSync('ed25519'), foreign = generateKeyPairSync('ed25519');
const pem = k.publicKey.export({ type: 'spki', format: 'pem' });
let t = Number(new Date(2026, 11, 13, 11));
const bytes = Buffer.from('test fixture; not a Windows executable');
const exe = path.join(work, 'fixture.exe');
fs.writeFileSync(exe, bytes);
function wrap(changes = {}, who = k.privateKey, tag = 'v1.7.36') {
  const issuedAt = new Date(t - 1000).toISOString();
  const body = Buffer.from(JSON.stringify({ schema: 1, product: 'com.agriplus.app', platform: 'win32', arch: 'x64', channel: 'stable',
    version: '1.7.36', sequence: 2, issuedAt, expiresAt: validThrough(issuedAt), tag, url: installerUrl(tag),
    size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64'), ...changes, sequence: changes.sequence ?? versionFloor(changes.version ?? '1.7.36') }));
  return Buffer.from(JSON.stringify({ payload: body.toString('base64url'), signature: sign(null, Buffer.concat([DOMAIN, body]), who).toString('base64url') }));
}
async function run() {
  assert.throws(() => publicKey(pem + 'ignored material'), /INVALID_PUBLIC_KEY/);
  assert.throws(() => publicKey(pem + '\n'), /INVALID_PUBLIC_KEY/);
  assert.ok(versionFloor('1.7.35') < versionFloor('1.7.36'));
  const night = +new Date(2026, 11, 13, 23);
  assert.equal(nextDue(night, +new Date(2026, 11, 14, 0, 15)), night + 12 * 3600 * 1000);
  assert.equal(readSigned(wrap(), k.publicKey, t).version, '1.7.36');
  assert.throws(() => readSigned(wrap({}, foreign.privateKey), k.publicKey, t), /INVALID_SIGNATURE/);
  assert.throws(() => readSigned(wrap({ url: 'https://elsewhere.invalid/AgriPlus-Setup-x64.exe' }), k.publicKey, t), /INVALID_URL/);
  assert.throws(() => readSigned(wrap({ platform: 'android' }), k.publicKey, t), /WRONG_PRODUCT/);
  const tampered = JSON.parse(wrap().toString()); tampered.payload = Buffer.from('{}').toString('base64url');
  assert.throws(() => readSigned(Buffer.from(JSON.stringify(tampered)), k.publicKey, t), /INVALID_SIGNATURE/);
  assert.throws(() => readSigned(Buffer.from('{}'), k.publicKey, t), /INVALID_ENVELOPE/);
  assert.throws(() => readSigned(wrap({ expiresAt: new Date(t).toISOString() }), k.publicKey, t), /UPDATE_EXPIRED/);
  assert.equal(validThrough('2028-02-29T11:22:33.444Z'), '2029-02-28T11:22:33.444Z');
  assert.doesNotThrow(() => verifyFile(exe, readSigned(wrap(), k.publicKey, t)));
  assert.throws(() => verifyFile(exe, { ...digestFile(exe), size: 1 }), /INSTALLER_MISMATCH/);
  fs.appendFileSync(exe, 'x');
  assert.throws(() => verifyFile(exe, readSigned(wrap(), k.publicKey, t)), /INSTALLER_MISMATCH/);
  assert.throws(() => readSigned(wrap({ sequence: 2 }), k.publicKey, t), /INVALID_SEQUENCE/);
  let connected = false, requests = 0, downloads = 0, installs = 0, saved = false, confirmed = false, onlineResult = wrap(), timer;
  const create = (version = '1.7.35') => createController({ appVersion: version, pem, statePath, now: () => t,
    send() {}, online: () => connected, prepareInstall: async () => saved, confirmInstall: async () => confirmed,
    setTimer: (fn, ms) => { timer = { fn, ms }; return timer; }, clearTimer: () => { timer = null; },
    fetch: async () => { requests++; if (onlineResult instanceof Error) throw onlineResult; return onlineResult; },
    makeUpdater: () => Object.assign(new EventEmitter(), {
      async downloadApproved() { downloads++; this.emit('download-progress', { percent: 25 }); }, quitAndInstallAuthorized() { installs++; },
    }),
  });
  let c = create();
  assert.equal((await c.check()).phase, 'idle'); assert.equal(requests, 0); assert.equal(fs.existsSync(statePath), false);
  connected = true;
  assert.equal((await c.check('reconnected')).banner, true); assert.equal(requests, 1); assert.equal(downloads, 0);
  assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).checkedAt, t);
  assert.ok(timer.ms > 0);
  assert.equal((await c.dismiss()).banner, false);
  c.stop(); c = create();
  for (let i = 0; i < 10; i++) await c.check('startup');
  assert.equal(requests, 1, 'Repeated startup same day does not fetch.');
  assert.equal((await c.check('manual')).banner, false, 'The same release does not show another banner.');
  assert.equal(requests, 2);
  assert.equal((await c.download()).phase, 'ready'); assert.equal(downloads, 1);
  assert.equal((await c.download()).phase, 'ready'); assert.equal(downloads, 1, 'Second download request reuses approval.');
  assert.equal((await c.install()).phase, 'ready'); assert.equal(installs, 0);
  confirmed = true;
  assert.equal((await c.install()).error, 'flush'); assert.equal(installs, 0);
  saved = true;
  assert.equal((await c.install()).phase, 'installing'); assert.equal(installs, 1);
  c.stop(); c = create();
  t += 24 * 3600 * 1000;
  onlineResult = wrap({ version: '1.7.37' }, k.privateKey, 'v1.7.37');
  assert.equal((await c.check('timer')).banner, true); assert.equal(requests, 3);
  fs.writeFileSync(statePath, fs.readFileSync(statePath));
  const beforeFailure = fs.readFileSync(statePath);
  onlineResult = wrap({}, foreign.privateKey);
  assert.equal((await c.check('manual')).phase, 'idle');
  assert.equal((await c.download()).phase, 'idle'); assert.equal(downloads, 1);
  assert.deepEqual(fs.readFileSync(statePath), beforeFailure);
  onlineResult = new Error('offline');
  assert.equal((await c.check('manual')).error, 'check');
  assert.deepEqual(fs.readFileSync(statePath), beforeFailure);
  onlineResult = wrap({ version: '1.7.36' });
  assert.equal((await c.check('manual')).error, 'check');
  assert.deepEqual(fs.readFileSync(statePath), beforeFailure);
  c.stop();
  const path2 = path.join(work, 'fresh.json');
  const recent = createController({ appVersion: '1.7.35', pem, statePath: path2, send() {}, online: () => true,
    fetch: async () => wrap({ version: '1.7.34' }), now: () => t, setTimer: () => {}, clearTimer: () => {} });
  assert.equal((await recent.check('manual')).error, 'check');
  assert.equal(fs.existsSync(path2), false);
  recent.stop();
  // A later, valid renewal of a lower version can advance the sequence only
  // within its version partition and may never reopen a dismissed banner.
  onlineResult = wrap({ version: '1.7.38' }, k.privateKey, 'v1.7.38');
  c = create();
  assert.equal((await c.check('manual')).banner, true);
  assert.equal((await c.dismiss()).banner, false);
  const changedState = JSON.parse(fs.readFileSync(statePath));
  assert.equal(changedState.dismissed, '1.7.38');
  // Simulate a surviving preferences file without feed high-water metadata.
  delete changedState.sequence; delete changedState.digest;
  fs.writeFileSync(statePath, JSON.stringify(changedState));
  c.stop(); c = create();
  onlineResult = wrap({ version: '1.7.37' }, k.privateKey, 'v1.7.37');
  assert.equal((await c.check('manual')).banner, false);
  assert.equal(c.snapshot().phase, 'available', 'Older eligible offer remains accessible manually.');
  c.stop();
  const disabled = createController({ appVersion: '1.7.35', pem: null });
  assert.equal(disabled.snapshot().phase, 'disabled');
  console.log('PASS: Ed25519/expiry/file digest/tampering/URL/platform; daily and reconnect; offline no writes; refusals and unsigned blocked; flush gate; newer banner.');
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(work, { recursive: true, force: true }));
