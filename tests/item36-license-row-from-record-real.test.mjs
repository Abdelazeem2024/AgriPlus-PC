/**
 * بند 36 — إعادة بناء صف الترخيص من السجل لو القاعدة اتبدلت أو الصف ضاع.
 * =====================================================================
 * العَرَض: برنامج مفعّل بكود مدى الحياة، بعد تحديث ظهر غير مفعّل، ولما دخل نفس الكود اترفض.
 * جزء من السبب إن دليل الدفع (صف الترخيص) عايش في القاعدة بس.
 *
 * الحد المعلن: بيغطي «القاعدة اتبدلت/الصف ضاع»، مش «مجلد التعريف اتمسح بالكامل».
 *
 * التشغيل: node tests/item36-license-row-from-record.test.mjs
 */
'use strict';
import { createRequire } from 'node:module';
import { makeTestSigner } from './helpers/item36-test-license-signer.mjs';
const require = createRequire(import.meta.url);
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const root = process.cwd();
let failed = 0;
function t(name, fn) {
  try { fn(); console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

console.log('\n=== بند 36: إعادة بناء صف الترخيص من السجل ===\n');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i36-rowrestore-'));
const noop = () => {};
const win = new Proxy(function () {}, {
  get: () => noop,
  apply: () => undefined,
  construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {}, send: noop }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false, show: noop, focus: noop, maximize: noop })
});
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop,
  whenReady: () => Promise.resolve(),
  getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: true, getAppPath: () => root,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: {}, shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }), Menu: { setApplicationMenu: noop },
  globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};
const handlers = {};

const integrity = require(path.join(root, 'electron', 'integrity.cjs'));
const cfg = { dir: path.join(root, 'electron'), manifestPath: path.join(userData, 'integrity-manifest.json'), statePath: path.join(userData, 'integrity-state.json'), retryDelayMs: 1 };
integrity.generateManifest(cfg);
const origConfigure = integrity.configure;
integrity.configure = function () { return origConfigure.call(this, cfg); };

// التحقق الحقيقي: كود سليم موقّع بمفتاح اختبار (Ed25519) للجهاز ده، وكود تاني لجهاز غير ده.
const signer = makeTestSigner(root);
const licenseMod = require(path.join(root, 'electron', 'license.cjs'));
const CURRENT_ID = licenseMod.getMachineId();
const GOOD = signer.sign({ machineId: CURRENT_ID, type: 'PERM', expiry: 'PERM' });
const OTHER = signer.sign({ machineId: 'OTHERFINGERPRINT00000000000000009', type: 'PERM', expiry: 'PERM' });
const fakeVerify = signer.verify;
// الوحدة المرساة اتثبتت في require.cache قبل التحميل — مفيش استبدال بعد التحميل.

const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return electron; return origLoad.apply(this, arguments); };
require(path.join(root, 'electron', 'main.cjs'));

const dbMod = require(path.join(root, 'electron', 'db.cjs'));
const licenseRecord = require(path.join(root, 'electron', 'licenseRecord.cjs'));
const licenseRowRestore = require(path.join(root, 'electron', 'licenseRowRestore.cjs'));
const recordPath = path.join(userData, 'license-record.json');
const setRow = (r) => {
  const raw = dbMod.initDatabase();
  raw.prepare('UPDATE license SET activated=?, type=?, machine_id=?, expires_at=?, activated_at=?, license_code=? WHERE id=1')
    .run(r.activated ? 1 : 0, r.type || 'trial', r.machineId || '', r.expiresAt || null, r.activatedAt || null, r.licenseCode || '');
};

console.log('أ) وحدة الإعادة (قاعدة حقيقية)');
t('صف مش مفعّل + كود سليم في السجل ⇒ الصف اتبنى والكود والمفتاح اتحفظوا', () => {
  setRow({ activated: false });
  // LIC-03: السجل لازم يحمل تاريخ تفعيل (وإلا الإعادة بترفض) — التاريخ هنا للاختبار بس
  const r = licenseRowRestore.restoreRowFromRecord({ db: dbMod, record: { licenseCode: GOOD, licenseActivatedAt: '2026-06-01T00:00:00.000Z' }, machineId: CURRENT_ID, verify: fakeVerify });
  assert.equal(r.restored, true, JSON.stringify(r));
  const row = dbMod.readStoredLicense();
  assert.equal(row.activated, true);
  assert.equal(row.type, 'permanent');
  assert.equal(row.licenseCode, GOOD);
  assert.equal(row.machineId, CURRENT_ID);
});
t('صف مفعّل قائم ⇒ ممنوع الكتابة فوقه من السجل', () => {
  setRow({ activated: true, type: 'yearly', machineId: CURRENT_ID, expiresAt: '2027-01-01T00:00:00.000Z', licenseCode: 'AP-OLD' });
  const r = licenseRowRestore.restoreRowFromRecord({ db: dbMod, record: { licenseCode: GOOD }, machineId: CURRENT_ID, verify: fakeVerify });
  assert.equal(r.restored, false);
  assert.equal(r.reason, 'row_present');
  assert.equal(dbMod.readStoredLicense().licenseCode, 'AP-OLD');
});
t('كود في السجل مش بيتحقق للجهاز ده ⇒ مفيش صف', () => {
  setRow({ activated: false });
  const r = licenseRowRestore.restoreRowFromRecord({ db: dbMod, record: { licenseCode: OTHER }, machineId: CURRENT_ID, verify: fakeVerify });
  assert.equal(r.restored, false);
  assert.equal(r.reason, 'code_other_device');
  assert.equal(dbMod.readStoredLicense().activated, false);
});
t('السجل بلا كود ⇒ مفيش محاولة', () => {
  const r = licenseRowRestore.restoreRowFromRecord({ db: dbMod, record: {}, machineId: CURRENT_ID, verify: fakeVerify });
  assert.equal(r.restored, false);
  assert.equal(r.reason, 'no_stored_code');
});
t('فشل كتابة الصف بيتسمّى write_failed مش نجاح', () => {
  const fakeDb = { readStoredLicense: () => ({ activated: false }), writeVerifiedLicenseRow: () => false };
  // LIC-03: تاريخ التفعيل مطلوب قبل ما نوصل لكتابة الصف (وإلا السبب يبقى no_activation_date)
  const r = licenseRowRestore.restoreRowFromRecord({ db: fakeDb, record: { licenseCode: GOOD, licenseActivatedAt: '2026-06-01T00:00:00.000Z' }, machineId: CURRENT_ID, verify: fakeVerify });
  assert.equal(r.restored, false);
  assert.equal(r.reason, 'write_failed');
});

console.log('\nب) الكود بيتحفظ في السجل من مسار التفعيل الحقيقي');
setRow({ activated: false });
const validate = handlers['license-validate'];
assert.equal(typeof validate, 'function', 'معالج license-validate ما اتسجّلش');
const res = validate({}, GOOD, CURRENT_ID);
t('التفعيل نجح والكود والنوع والانتهاء اتكتبوا في license-record.json', () => {
  assert.equal(res.valid, true, res.message);
  const rec = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
  // M10: الكود في السجل مشفّر على القرص، وبيتفك بقارئ السجل نفسه.
  assert.equal(rec.licenseCode, undefined, 'الكود نص صريح في السجل');
  assert.ok(rec.licenseCodeEnc, 'مفيش كود مشفّر في السجل');
  const licenseRecord = require(path.join(root, 'electron', 'licenseRecord.cjs'));
  assert.equal(licenseRecord.decryptRecordCode(rec, path.dirname(recordPath)).licenseCode, GOOD, JSON.stringify({keys:Object.keys(rec),type:rec.licenseType,exp:'licenseExpiresAt' in rec,act:rec.licenseActivatedAt,dec:String(licenseRecord.decryptRecordCode(rec, path.dirname(recordPath)).licenseCode||'').slice(0,20),good:GOOD.slice(0,20)}));
  assert.equal(rec.licenseType, 'permanent');
  assert.ok('licenseExpiresAt' in rec);
  assert.ok(rec.licenseActivatedAt);
});
t('الملف اتكتب بصلاحية 0600 (المستخدم صاحبه بس)', () => {
  const mode = fs.statSync(recordPath).mode & 0o777;
  assert.equal(mode, 0o600, 'الصلاحية ' + mode.toString(8));
});

console.log('\nج) الإقلاع الحقيقي: قاعدة فاضية + سجل فيه الكود ⇒ الصف رجع لوحده');
t('عملية جديدة: main.cjs بيفتح على قاعدة فاضية والصف اتعاد بناؤه قبل أي حكم', () => {
  const { spawnSync } = require('child_process');
  const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i36-boot-'));
  const probe = path.join(root, 'tests', 'helpers', 'boot-restore-probe.cjs');
  const out = spawnSync(process.execPath, [probe, probeDir], {
    encoding: 'utf8', timeout: 30000,
    // PC-004: البصمة بقت هوية مشفّرة بيعملها المسبار نفسه في مجلد المستخدم اللي بيديهوله، فالتست
    // ما يقدرش يعرفها قبل التشغيل. بنسيب المسبار يوقّع الكود لبصمته (نفس دالة المكتبة) بدل ما
    // نمرّر كوداً موقّعاً لبصمة العتاد القديمة — التوقيع على بصمة تانية هو سبب code_other_device.
    env: { ...process.env, TEST_LICENSE_PUBLIC_PEM: signer.publicPem, TEST_LICENSE_PRIVATE_PEM: signer.privatePem }
  });
  const line = String(out.stdout || '').split('\n').find((l) => l.startsWith('PROBE '));
  assert.ok(line, 'المسبار ما طبعش نتيجة: ' + String(out.stdout || '').slice(-300) + String(out.stderr || '').slice(-300));
  const res = JSON.parse(line.slice(6));
  assert.equal(res.error, undefined, res.error);
  assert.equal(res.row.activated, true, 'الصف ما اتعادش بناؤه عند الإقلاع');
  // المسبار بيوقّع لبصمة الهوية اللي بيعملها بنفسه (PC-004)، فالكود اللي في الصف هو كوده هو —
  // المقيس إن الصف اتبنى بالكود اللي السجل شايله، مش إنه نسخة من كود التيست.
  assert.equal(res.row.licenseCode, res.code, 'الصف اتبنى بكود غير اللي في السجل');
  assert.ok(String(res.code || '').startsWith('AGRI2.'), 'المسبار ما رجّعش الكود اللي وقّعه: ' + String(res.code).slice(0, 40));
  assert.equal(res.row.machineId, res.currentId);
  console.log('     المسبار: activated=' + res.row.activated + ' · code=' + String(res.row.licenseCode).slice(0, 16) + '… · machine=' + String(res.row.machineId).slice(0, 8) + '…');
});

Module._load = origLoad;
console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (8/8)' : 'النتيجة: ' + failed + ' فاشلة من 8'));
process.exit(failed === 0 ? 0 : 1);
