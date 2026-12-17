/**
 * tip30-تجربة: التجربة المنتهية بتقفل الكتابة في طبقة البيانات، مش على الشاشة.
 *
 * قبل: `not_activated` (صف ترخيص `activated=0 type=trial`) كان **معفى من ساعة التصعيد وبلا
 * صلاحية زمنية**، فصف بـ`trial_start` من ٩٠ يوماً كان `unknown · canWrite=true` — و`addInvoice`
 * بتنجح وفاتورة بتتكتب على القرص. بوابة التجربة كانت في `App.tsx` بس.
 *
 * القياس على مسار الكتابة الحقيقي (`saveAllData`)، مش على الشاشة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const ROOT = process.cwd();
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-trial-'));
const USER_DATA = path.join(TEMP, 'userData');
const INSTALL = path.join(TEMP, 'program');
fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(INSTALL, { recursive: true });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

class Compat {
  constructor(p, opts = {}) { this._db = new DatabaseSync(p, { readOnly: !!opts.readonly }); }
  exec(sql) { return this._db.exec(sql); }
  pragma(s, o = {}) {
    const rows = this._db.prepare(`PRAGMA ${s}`).all();
    if (o.simple) return rows.length ? Object.values(rows[0])[0] : undefined;
    return rows;
  }
  prepare(sql) { return this._db.prepare(sql); }
  transaction(fn) {
    return (...a) => {
      this._db.exec('BEGIN IMMEDIATE');
      try { const r = fn(...a); this._db.exec('COMMIT'); return r; }
      catch (e) { try { this._db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
    };
  }
  close() { this._db.close(); }
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        getPath: (k) => (k === 'exe' ? path.join(INSTALL, 'Agri Plus.exe') : k === 'temp' ? os.tmpdir() : USER_DATA),
        getVersion: () => '1.7.6',
        isPackaged: true
      }
    };
  }
  if (request === 'better-sqlite3') return Compat;
  return originalLoad.call(this, request, parent, isMain);
};
const { createRequire } = Module;
const req = createRequire(import.meta.url);
const db = req(path.join(ROOT, 'electron/db.cjs'));
const ls = req(path.join(ROOT, 'electron/licenseState.cjs'));
process.on('exit', () => { try { fs.rmSync(TEMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

const handle = db.initDatabase();
// صف ترخيص تجربة غير مفعَّل — نفس شكل اللي المدقق قاسه
handle.prepare("UPDATE license SET activated = 0, type = 'trial', license_code = NULL WHERE id = 1").run();

// تعديل مباشر في ملف القاعدة بيسيب الختم قديماً، وأول حفظ بعده بيترفض بـ«اتغيّرت من برّه»
// قبل ما الحارس يقيس صلاحية التجربة خالص. إعادة الختم هي نفس اللي البرنامج بيعمله بعد كاتب شرعي.
function reseal() { db.resignDbSeal(handle); }

function setTrialStart(iso) {
  handle.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(iso);
  reseal();
}
reseal();
const countInvoices = () => handle.prepare('SELECT COUNT(*) AS c FROM invoices').get().c;

function tryWrite(label) {
  const payload = {
    products: [], customers: [], invoices: [{
      id: 'inv-' + label, number: 'INV-' + label, customerId: 'c1', customerName: 'عميل',
      items: [], subtotal: 100, discount: 0, total: 100, date: new Date().toLocaleDateString('en-CA'),
      paidAmount: 0, notes: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    }],
    returns: [], collections: [], stockReceipts: [], representativeReturns: [], representatives: [],
    payments: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [],
    openingInventoryAdjustments: [], auditLogs: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' }
  };
  let res = null;
  try { res = db.saveAllData(payload); } catch (e) { res = { success: false, message: e.message }; }
  if (process.env.TRIAL_DEBUG) console.log('      DEBUG', label, JSON.stringify(res).slice(0, 400));
  return res;
}

// ١) تجربة منتهية: ٣١ يوماً
setTrialStart(daysAgo(31));
const before = countInvoices();
const expiredRes = tryWrite('expired');
const after = countInvoices();
console.log('      saveAllData (31 يوم) =', JSON.stringify({ success: expiredRes && expiredRes.success, message: String((expiredRes && expiredRes.message) || '').slice(0, 80) }), '| صفوف', before, '⇒', after);

test('تجربة منتهية (٣١ يوم): الكتابة مرفوضة والصفوف على القرص ٠ ⇒ ٠', () => {
  assert.equal(expiredRes && expiredRes.success, false, 'الكتابة نجحت والتجربة منتهية: ' + JSON.stringify(expiredRes));
  assert.equal(before, after, 'صف اتكتب على القرص رغم الرفض: ' + before + ' ⇒ ' + after);
});

test('الحالة نفسها expired و canWrite=false (من آلة الحالة، مش من الشاشة)', () => {
  const built = ls.licenseStateInput({
    integrityResult: { checked: true, ok: true },
    record: {},
    machineIdHash: 'x',
    storedLicense: { activated: false, type: 'trial', expiresAt: null },
    verification: null,
    trialStart: daysAgo(31)
  });
  const st = ls.evaluateLicenseState(built.input);
  console.log('      state =', st.state, '| canWrite =', st.canWrite);
  assert.equal(st.state, 'expired', 'الحالة ' + st.state);
  assert.equal(st.canWrite, false, 'canWrite لسه true');
});

// ٢) تجربة سارية: ٢٩ يوماً
setTrialStart(daysAgo(29));
const okRes = tryWrite('trial-ok');
const afterOk = countInvoices();
console.log('      saveAllData (29 يوم) =', JSON.stringify({ success: okRes && okRes.success }), '| صفوف ⇒', afterOk);

test('تجربة سارية (٢٩ يوم): بيكتب عادي — اللي شغال ما اتكسرش', () => {
  assert.equal(okRes && okRes.success, true, 'الكتابة اتقفلت والتجربة سارية: ' + JSON.stringify(okRes));
  assert.equal(afterOk, 1, 'الفاتورة ما اتكتبتش: ' + afterOk);
});

test('الحالة عند ٢٩ يوم unknown · canWrite=true (نفس سلوك ما قبل الإصلاح)', () => {
  const built = ls.licenseStateInput({
    integrityResult: { checked: true, ok: true }, record: {}, machineIdHash: 'x',
    storedLicense: { activated: false, type: 'trial', expiresAt: null }, verification: null, trialStart: daysAgo(29)
  });
  const st = ls.evaluateLicenseState(built.input);
  console.log('      state =', st.state, '| canWrite =', st.canWrite);
  assert.equal(st.canWrite, true, 'التجربة السارية اتقفلت');
});

// ٣) الحالات اللي ممنوع تتكسر
test('مفعَّل بكود صالح ⇒ يكتب', () => {
  const built = ls.licenseStateInput({
    integrityResult: { checked: true, ok: true }, record: {}, machineIdHash: 'x',
    storedLicense: { activated: true, type: 'yearly', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() },
    verification: { valid: true, reason: 'code_valid' }, trialStart: daysAgo(200)
  });
  const st = ls.evaluateLicenseState(built.input);
  assert.equal(st.canWrite, true, 'المفعَّل اتقفل: ' + st.state);
});

test('مفيش صف ترخيص خالص ⇒ يتصعّد ٧ أيام (canWrite=true في أولها)', () => {
  const built = ls.licenseStateInput({
    integrityResult: { checked: true, ok: true }, record: {}, machineIdHash: 'x',
    storedLicense: null, verification: null, trialStart: daysAgo(200)
  });
  const st = ls.evaluateLicenseState(built.input);
  assert.equal(st.canWrite, true, 'no_license_row اتقفل من أول يوم: ' + st.state);
});

test('عتبة الثلاثين: ٣٠ يوماً بالظبط ⇒ منتهية', () => {
  const built = ls.licenseStateInput({
    integrityResult: { checked: true, ok: true }, record: {}, machineIdHash: 'x',
    storedLicense: { activated: false, type: 'trial', expiresAt: null }, verification: null,
    trialStart: new Date(Date.now() - 30 * 86400000 - 60000).toISOString()
  });
  const st = ls.evaluateLicenseState(built.input);
  assert.equal(st.state, 'expired', 'الحالة ' + st.state);
});

// ٤) بصيغة SQLite الحقيقية اللي `db.cjs` بيزرعها: 'YYYY-MM-DD HH:MM:SS' بتوقيت UTC بلا علامة
const sqliteStyle = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
setTrialStart(sqliteStyle(31));
const sqliteRes = tryWrite('sqlite-style');
const sqliteRows = countInvoices();
test('trial_start بصيغة SQLite (٣١ يوم) ⇒ مرفوض كذلك', () => {
  assert.equal(sqliteRes && sqliteRes.success, false, 'الكتابة نجحت: ' + JSON.stringify(sqliteRes).slice(0, 200));
  assert.equal(sqliteRows, 1, 'الصفوف اتغيرت: ' + sqliteRows);
});

// ٥) التوصيل: الطرفان بيقروا نفس الرقم — الإقلاع (main.cjs) والحارس (db.cjs)
test('main.cjs وdb.cjs بيقرا trial_start ويبعته لآلة الحالة (توصيل مش نية)', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
  const dbSrc = fs.readFileSync(path.join(ROOT, 'electron/db.cjs'), 'utf8');
  assert.match(mainSrc, /FROM meta WHERE key = 'trial_start'/, 'main.cjs مش بيقرا trial_start');
  assert.match(mainSrc, /licenseStateInput\(\{[\s\S]{0,400}?trialStart: bootTrialStart/, 'main.cjs مش بيبعت trialStart');
  assert.match(dbSrc, /FROM meta WHERE key = 'trial_start'/, 'db.cjs مش بيقرا trial_start');
  assert.match(dbSrc, /licenseStateInput\(\{[\s\S]{0,400}?trialStart:/, 'db.cjs مش بيبعت trialStart');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
