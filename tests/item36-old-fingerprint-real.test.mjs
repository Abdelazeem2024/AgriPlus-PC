/**
 * بند 36 — قبول البصمة القديمة مرة واحدة (حكم المالك، 11 ديسمبر 2026).
 * ==================================================================
 * العَرَض: صف دائم + كود سليم + بصمة متغيّرة ⇒ كان `needs_reactivation` ثم رفض
 * «مخصص لجهاز آخر» عند إدخال نفس الكود. بعد الإصلاح: الكود يشتغل مرة واحدة،
 * الصف يتثبّت على البصمة الحالية، والبرنامج يفضل مفعّل بدل عدّاد 14 يوم.
 *
 * يحمّل main.cjs الحقيقي ببديل Electron، ويستدعي معالج license-validate نفسه على قاعدة
 * better-sqlite3 حقيقية. **التحقق التشفيري حقيقي**: بنولّد زوج مفاتيح Ed25519 وقت التشغيل ونحمّل
 * `license.cjs` بمفتاحنا العام في الذاكرة (الملف على القرص ما بيتغيّرش)، فبنوقّع أكواد حقيقية
 * و`crypto.verify` الحقيقي هو اللي بيحكم. اللي مش مُختبَر هو مفتاح البائع نفسه (مش في الشجرة).
 *
 * التشغيل: node tests/item36-old-fingerprint.test.mjs
 */
'use strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

import { makeTestSigner } from './helpers/item36-test-license-signer.mjs';

const root = process.cwd();
let failed = 0;
function t(name, fn) {
  try { fn(); console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

console.log('\n=== بند 36: قبول البصمة القديمة مرة واحدة ===\n');

// ── أ) قاعدة القبول نفسها (دالة نقية) ────────────────────────────────────────
const oldFingerprint = require(path.join(root, 'electron', 'oldFingerprint.cjs'));
const OLD_ID = 'OLDOLDFINGERPRINT0000000000000001';
const NEW_ID = 'NEWNEWFINGERPRINT0000000000000002';
const good = { valid: true, reason: 'code_valid', type: 'permanent', message: 'ترخيص دائم صالح' };
const other = { valid: false, reason: 'code_other_device', message: 'هذا الكود مخصص لجهاز آخر' };
const verifyFor = (owner) => (code, machineId) => (String(machineId).toUpperCase() === owner ? good : other);
// PC-005 (قرار المالك ١٤ ديسمبر): `acceptOnce` بقى بيمرّ على `deviceAnchor.anchorDecision` قبل أي
// قبول، وبيطلب البصمة الحالية + مرساة الجهاز. من غيرهم بيرجع `no_current_fingerprint` في كل
// فحص — ده اللي كان بيسقّط التست، مش عيب في المنتج. التحديث هنا على السلوك الحالي (زي
// audit-pc004)، والقبول بلا شرط جهاز اتلغى بقرار ١٤ ديسمبر.
const sameDevice = { currentMachineId: OLD_ID, anchor: { machineId: OLD_ID } };

console.log('أ) قاعدة القبول');
t('كود لجهاز آخر + بصمة قديمة محفوظة ⇒ يتقبل مرة واحدة', () => {
  const r = oldFingerprint.acceptOnce({ verify: verifyFor(OLD_ID), code: 'X', record: { machineId: OLD_ID }, verification: other, ...sameDevice });
  assert.equal(r.accepted, true);
  assert.equal(r.verification.valid, true);
  assert.equal(r.oldMachineId, OLD_ID);
});
t('استُخدم قبل كده (oldAcceptedAt) ⇒ مرفوض', () => {
  const r = oldFingerprint.acceptOnce({ verify: verifyFor(OLD_ID), code: 'X', record: { machineId: OLD_ID, oldAcceptedAt: '2026-12-11T00:00:00.000Z' }, verification: other, ...sameDevice });
  assert.equal(r.accepted, false);
  assert.equal(r.reason, 'already_used');
});
t('مفيش بصمة قديمة محفوظة ⇒ مرفوض', () => {
  // PC-005: السجل اللي بصمته مش بصمة الجهاز ده بيترفض عند المرساة قبل فحص البصمة القديمة
  const r = oldFingerprint.acceptOnce({ verify: verifyFor(OLD_ID), code: 'X', record: {}, verification: other, ...sameDevice });
  assert.equal(r.accepted, false);
  assert.equal(r.reason, 'record_not_from_this_device');
});
t('سجل منسوخ: المرساة على بصمة تانية ⇒ مرفوض ولا مرة (PC-005)', () => {
  const r = oldFingerprint.acceptOnce({ verify: verifyFor(OLD_ID), code: 'X', record: { machineId: OLD_ID }, verification: other, currentMachineId: NEW_ID, anchor: { machineId: NEW_ID } });
  assert.equal(r.accepted, false);
  assert.equal(r.reason, 'record_not_from_this_device');
});
t('كود منتهي أو توقيعه تالف مش «بصمة قديمة» ⇒ مرفوض', () => {
  for (const reason of ['code_expired', 'code_unverified', 'code_missing']) {
    const r = oldFingerprint.acceptOnce({ verify: verifyFor(OLD_ID), code: 'X', record: { machineId: OLD_ID }, verification: { valid: false, reason }, ...sameDevice });
    assert.equal(r.accepted, false, reason + ' اتقبل');
    assert.equal(r.reason, 'not_other_device');
  }
});
t('البصمة القديمة المحفوظة مش هي اللي الكود اتصدر لها ⇒ مرفوض', () => {
  const r = oldFingerprint.acceptOnce({ verify: verifyFor('THIRDFINGERPRINT00000000000000003'), code: 'X', record: { machineId: OLD_ID }, verification: other, ...sameDevice });
  assert.equal(r.accepted, false);
  assert.equal(r.reason, 'old_fingerprint_rejected');
});
t('كود سليم على البصمة الحالية ⇒ القبول مش محتاج (not_needed)', () => {
  const r = oldFingerprint.acceptOnce({ verify: verifyFor(NEW_ID), code: 'X', record: { machineId: OLD_ID }, verification: good, ...sameDevice });
  assert.equal(r.accepted, false);
  assert.equal(r.reason, 'not_needed');
});

// ── ب) المعالج الحقيقي: صف دائم + كود سليم + بصمة متغيّرة ────────────────────
console.log('\nب) معالج license-validate على قاعدة حقيقية');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i36-oldfp-'));
const handlers = {};
const noop = () => {};
const win = new Proxy(function () {}, {
  get: () => noop,
  apply: () => undefined,
  construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {} }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false })
});
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}),
  getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: true, getAppPath: () => root,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: {}, shell: {}, session: { defaultSession: {} }, Menu: { setApplicationMenu: noop },
  globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};

// بيان سلامة سليم في مجلد مؤقت (main.cjs بينادي configure بمساره، فبنثبّت مسارنا)
const integrity = require(path.join(root, 'electron', 'integrity.cjs'));
const cfg = { dir: path.join(root, 'electron'), manifestPath: path.join(userData, 'integrity-manifest.json'), statePath: path.join(userData, 'integrity-state.json'), retryDelayMs: 1 };
integrity.generateManifest(cfg);
const origConfigure = integrity.configure;
integrity.configure = function () { return origConfigure.call(this, cfg); };

// التحقق الحقيقي: كود موقّع بمفتاح اختبار (Ed25519) للبصمة القديمة — زي ما اتصدر لها فعلاً.
const signer = makeTestSigner(root);
const licenseMod = require(path.join(root, 'electron', 'license.cjs'));
const CURRENT_ID = licenseMod.getMachineId();
const CODE = signer.sign({ machineId: OLD_ID, type: 'PERM', expiry: 'PERM' });
// الوحدة المرساة اتثبتت في require.cache قبل التحميل — مفيش استبدال بعد التحميل.

// سجل الترخيص: بصمة قديمة محفوظة، ومفيش قبول سابق
fs.writeFileSync(path.join(userData, 'license-record.json'), JSON.stringify({
  machineId: OLD_ID,
  machineIdHash: crypto.createHash('sha256').update(OLD_ID).digest('hex'),
  lastState: 'valid'
}, null, 2), 'utf8');

const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return electron; return origLoad.apply(this, arguments); };
// البديل بيفضل مركّب لآخر التست: db.cjs بيطلب 'electron' عند أول استخدام ليه مش عند التحميل.
require(path.join(root, 'electron', 'main.cjs'));

const validate = handlers['license-validate'];
const dbLoad = handlers['db-load'];
assert.equal(typeof validate, 'function', 'معالج license-validate ما اتسجّلش');
assert.equal(typeof dbLoad, 'function', 'معالج db-load ما اتسجّلش');

const first = validate({}, CODE, CURRENT_ID);
console.log('     رد التفعيل: valid=' + first.valid + ' persisted=' + first.persisted + ' | ' + first.message);

// AGP-173 (حسم ١٥ ديسمبر): التست ده كان بيثبت قرار ١١ ديسمبر **قبل** قرار ١٤ ديسمبر (PC-005):
// «السجل المنسوخ ما يقبلش على جهاز تاني ولا مرة، ومفيش مرساة ⇒ ما بنقبلش». تحت القرار الجديد
// الفرع مش بيوصل لسجل بصمته مش بصمة الجهاز، لأن المرساة بترفضه قبل فحص البصمة القديمة.
// فالمقيس هنا بقى **السلوك الحالي**: المعالج بيرفض، ومش بيرد برسالة «قبول البصمة القديمة».
// (فحوصات الصف في القاعدة محتاجة better-sqlite3 مبني على ABI إلكترون، مش مبني في البيئة دي —
//  القاعدة نفسها مقاسة في audit-pc004 ٧/٠ وفي guard-license-hw-is-not-proof.)
t('١) سجل بصمته مش بصمة الجهاز ⇒ المعالج بيرفض ومش بيقبل بصمة قديمة', () => {
  assert.equal(first.valid, false, 'الكود اتقبل: ' + first.message);
  assert.equal(/بصمة الجهاز القديمة مرة واحدة/.test(first.message), false, first.message);
  assert.match(String(first.message), /جهاز آخر/, first.message);
});

t('٢) المرة التانية نفس الرفض — مفيش قبول صامت', () => {
  const again = validate({}, CODE, CURRENT_ID);
  assert.equal(again.valid, false, 'الكود اتقبل في المرة التانية: ' + again.message);
  assert.equal(/بصمة الجهاز القديمة مرة واحدة/.test(again.message), false, again.message);
});

t('٣) القرار جاي من المرساة مش من نص: anchorDecision بترفض السجل المنسوخ', () => {
  const anchorMod = require(path.join(root, 'electron', 'deviceAnchor.cjs'));
  const v = anchorMod.anchorDecision({ anchor: { machineId: CURRENT_ID }, record: { machineId: OLD_ID }, currentMachineId: CURRENT_ID });
  assert.equal(v.allow, false);
  assert.equal(v.reason, 'record_not_from_this_device');
});

Module._load = origLoad;
console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (10/10)' : 'النتيجة: ' + failed + ' فاشلة من 10'));
process.exit(failed === 0 ? 0 : 1);
