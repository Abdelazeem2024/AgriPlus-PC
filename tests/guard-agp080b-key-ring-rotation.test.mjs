/**
 * AGP-080 (الجزء التاني) — «قايمة مفاتيح، مش مفتاح واحد».
 *
 * المقاس: البناء المسلَّم `04a47638` عنده **مفتاح واحد** (`electron/updates/trust.cjs`) ومفيش قايمة،
 * فمفيش تدوير ولا إلغاء: تغيير المفتاح بيكسر كل تحديث اتنشر قبله، ومفتاح مسروق ما بيتلغيش.
 *
 * المطلوب: مفتاح حالي بيوقّع + مفاتيح قديمة **للتحقق بس**، كل واحدة بتاريخ انتهاء. بعد التاريخ
 * التوقيع بيترفض بالكود `UPDATE_KEY_EXPIRED` وبرسالة بتقول التاريخ والحل. مفتاح قديم بلا تاريخ
 * انتهاء أو مش Ed25519 ⇒ القايمة كلها مرفوضة (`INVALID_KEY_ENTRY`).
 *
 * الحارس بيقيس مسار القبول الحقيقي (الكنترولر + مسار التنزيل)، مش دالة مساعدة لوحدها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agp080b-'));
const statePath = path.join(work, 'state.json');
const bytes = Buffer.from('fixture; not a Windows executable');

function load(rel) {
  try { return { mod: require(path.join(ROOT, rel)) }; } catch (err) { return { err }; }
}
const ring = load('electron/updates/trustRing.cjs');
const manifestMod = load('electron/updates/manifest.cjs');
const controllerMod = load('electron/updates/controller.cjs');
// `updater.cjs` بيورّث `electron-updater` اللي بيحتاج `electron` وقت التحميل. بنحط بديل للـ`electron`
// (زي ما `tests/desktop-updater-install-guard.test.cjs` بيعمل) عشان نقيس منطق التحقق نفسه.
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function (id) {
  if (id === 'electron') return { app: { getPath: () => work, getVersion: () => '1.7.35', isPackaged: false }, net: {}, autoUpdater: new EventEmitter() };
  return originalLoad.apply(this, arguments);
};
const updaterMod = load('electron/updates/updater.cjs');
// البديل بيفضل مركّب: بناء `SignedNsisUpdater` نفسه بيلمس `electron` وقت الإنشاء، مش وقت التحميل بس.

function need(loaded, name) {
  if (loaded.err) throw new Error(`${name} مش موجود/مش بيتحمّل على البناء ده: ${loaded.err.code || loaded.err.message}`);
  return loaded.mod;
}

const T = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const current = generateKeyPairSync('ed25519');
const retired = generateKeyPairSync('ed25519');
const foreign = generateKeyPairSync('ed25519');
const pem = (pair) => pair.publicKey.export({ type: 'spki', format: 'pem' });
const iso = (ms) => new Date(ms).toISOString();
const notAfterFuture = iso(T + 30 * DAY);
const notAfterPast = iso(T - 1 * DAY);

function wrap({ changes = {}, who = current.privateKey, at = T, version = '1.7.36' } = {}) {
  const { DOMAIN, validThrough, installerUrl, versionFloor } = need(manifestMod, 'manifest.cjs');
  const issuedAt = new Date(at - 1000).toISOString();
  const body = Buffer.from(JSON.stringify({
    schema: 1, product: 'com.agriplus.app', platform: 'win32', arch: 'x64', channel: 'stable',
    version, sequence: versionFloor(version), issuedAt, expiresAt: validThrough(issuedAt), tag: 'v' + version,
    url: installerUrl('v' + version), size: bytes.length,
    sha512: createHash('sha512').update(bytes).digest('base64'), ...changes,
  }));
  return Buffer.from(JSON.stringify({ payload: body.toString('base64url'), signature: sign(null, Buffer.concat([DOMAIN, body]), who).toString('base64url') }));
}

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const testAsync = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const codeOf = (fn) => { try { fn(); return ''; } catch (e) { return e && e.code; } };

test('قايمة المفاتيح موجودة وفيها المفتاح الحالي', () => {
  const r = need(ring, 'trustRing.cjs');
  const entries = r.buildRing({ current: pem(current) });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].role, 'current');
  const trust = need(load('electron/updates/trust.cjs'), 'trust.cjs');
  assert.equal(r.CURRENT_PEM, trust, 'المفتاح الحالي في القايمة مش هو مفتاح trust.cjs');
});

test('المفتاح الحالي بيوقّع وبيتقبل (role=current)', () => {
  const r = need(ring, 'trustRing.cjs');
  const res = r.readSignedWithRing(wrap(), T, { current: pem(current), retired: [] });
  assert.equal(res.role, 'current');
  assert.equal(res.payload.version, '1.7.36');
});

test('مفتاح قديم لسه في مدته ⇒ توقيعه بيتقبل للتحقق (role=retired)', () => {
  const r = need(ring, 'trustRing.cjs');
  const res = r.readSignedWithRing(wrap({ who: retired.privateKey }), T, {
    current: pem(current), retired: [{ pem: pem(retired), notAfter: notAfterFuture, label: '1.7.36' }],
  });
  assert.equal(res.role, 'retired', 'توقيع المفتاح القديم ما اتحققش — التدوير بيكسر التحديثات اللي اتنشرت');
  assert.equal(res.notAfter, notAfterFuture);
});

test('نفس المفتاح القديم بعد تاريخ انتهائه ⇒ رفض UPDATE_KEY_EXPIRED برسالة فيها التاريخ', () => {
  const r = need(ring, 'trustRing.cjs');
  const at = T + 31 * DAY;
  let message = '';
  const code = codeOf(() => {
    try {
      r.readSignedWithRing(wrap({ who: retired.privateKey, at }), at, {
        current: pem(current), retired: [{ pem: pem(retired), notAfter: notAfterPast, label: '1.7.36' }],
      });
    } catch (e) { message = e.message; throw e; }
  });
  assert.equal(code, 'UPDATE_KEY_EXPIRED', 'مفتاح انتهى وقّع وتوقيعه اتقبل: ' + code);
  assert.ok(message.includes(notAfterPast), 'الرسالة مش بتقول تاريخ الانتهاء: ' + message);
  assert.ok(/نزّل النسخة/.test(message), 'الرسالة مش بتقول الحل: ' + message);
});

test('مفتاح بره القايمة ⇒ INVALID_SIGNATURE', () => {
  const r = need(ring, 'trustRing.cjs');
  const code = codeOf(() => r.readSignedWithRing(wrap({ who: foreign.privateKey }), T, {
    current: pem(current), retired: [{ pem: pem(retired), notAfter: notAfterFuture }],
  }));
  assert.equal(code, 'INVALID_SIGNATURE', code);
});

test('مفتاح قديم بلا تاريخ انتهاء ⇒ القايمة مرفوضة INVALID_KEY_ENTRY', () => {
  const r = need(ring, 'trustRing.cjs');
  const code = codeOf(() => r.buildRing({ current: pem(current), retired: [{ pem: pem(retired) }] }));
  assert.equal(code, 'INVALID_KEY_ENTRY', 'مفتاح بلا صلاحية دخل القايمة: ' + code);
});

test('مفتاح قديم مش Ed25519 ⇒ INVALID_KEY_ENTRY', () => {
  const r = need(ring, 'trustRing.cjs');
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' });
  const code = codeOf(() => r.buildRing({ current: pem(current), retired: [{ pem: rsa, notAfter: notAfterFuture }] }));
  assert.equal(code, 'INVALID_KEY_ENTRY', code);
});

await testAsync('الكنترولر الحقيقي بيقبل بيان موقّع بالمفتاح القديم (القايمة موصولة بمسار القبول)', async () => {
  const { createController } = need(controllerMod, 'controller.cjs');
  const c = createController({
    appVersion: '1.7.35', pem: pem(current), retiredKeys: [{ pem: pem(retired), notAfter: notAfterFuture }],
    statePath, send() {}, online: () => true, now: () => T,
    prepareInstall: async () => false, confirmInstall: async () => false,
    setTimer: () => ({ unref() {} }), clearTimer: () => {},
    fetch: async () => wrap({ who: retired.privateKey }),
    makeUpdater: () => Object.assign(new EventEmitter(), { async downloadApproved() {}, quitAndInstallAuthorized() {} }),
  });
  const snap = await c.check('manual');
  assert.equal(snap.phase, 'available', 'بيان موقّع بمفتاح قديم اترفض في الكنترولر: ' + JSON.stringify(snap));
  assert.equal(snap.error, null);
});

await testAsync('الكنترولر بعد انتهاء المفتاح القديم ⇒ error=keyExpired ومفيش عرض تحديث', async () => {
  const { createController } = need(controllerMod, 'controller.cjs');
  const at = T + 31 * DAY;
  const c = createController({
    appVersion: '1.7.35', pem: pem(current), retiredKeys: [{ pem: pem(retired), notAfter: notAfterPast }],
    statePath: path.join(work, 'state2.json'), send() {}, online: () => true, now: () => at,
    prepareInstall: async () => false, confirmInstall: async () => false,
    setTimer: () => ({ unref() {} }), clearTimer: () => {},
    fetch: async () => wrap({ who: retired.privateKey, at }),
    makeUpdater: () => Object.assign(new EventEmitter(), { async downloadApproved() {}, quitAndInstallAuthorized() {} }),
  });
  const snap = await c.check('manual');
  assert.equal(snap.error, 'keyExpired', 'الرفض مش مسمّى للمستخدم: ' + JSON.stringify(snap));
  assert.notEqual(snap.banner, true, 'تحديث موقّع بمفتاح منتهي اتعرض للمستخدم');
});

test('مسار التنزيل (SignedNsisUpdater) بيقبل بيان موقّع بالمفتاح القديم', () => {
  const { SignedNsisUpdater } = need(updaterMod, 'updater.cjs');
  const u = new SignedNsisUpdater(pem(current), '1.7.35', [{ pem: pem(retired), notAfter: notAfterFuture }]);
  u.offer = wrap({ who: retired.privateKey });
  const p = u.readOffer();
  assert.equal(p.version, '1.7.36', 'مسار التنزيل رفض بيان المفتاح القديم');
});

await testAsync('نص الرفض اللي المستخدم بيشوفه لكود keyExpired موجود وبيقول السبب', async () => {
  const out = path.join(work, `updtext-${process.pid}.mjs`);
  esbuild.buildSync({
    stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/updateErrorText.ts'))};`, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  });
  const m = await import(out);
  const text = m.updateErrorText('keyExpired');
  assert.ok(text && text.trim().length > 0, 'مفيش نص للمستخدم لكود keyExpired');
  assert.ok(text.includes('انتهت صلاحيته'), 'النص مش بيقول إن المفتاح انتهى: ' + text);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
