/**
 * بند 36 — المدة من تاريخ التفعيل، مش من تاريخ التوليد (حكم المالك، 11 ديسمبر 2026).
 * ==============================================================================
 * القرار بالحرف: «يقفل الجهاز بعد المدة السنوية، والمدة الأسبوعية من تاريخ وضع كود التفعيل».
 * العيب اللي اتقاس قبل كده: كود سنوي بيتفعّل بعد ٩٠ يوم بيخسر ٩٠ يوم، والتجديد بيخسر ٦٥.
 *
 * القياس على مسار الكتابة الحقيقي (`writeVerifiedLicenseRow` + قاعدة حقيقية)، ومفيش تعديل
 * على الكود المقاس. التجربة ٣٠ يوم لازم تفضل زي ما هي.
 *
 * التشغيل: node tests/item36-activation-expiry.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const ROOT = process.cwd();
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-actexp-'));
const USER_DATA = path.join(TEMP, 'userData');
fs.mkdirSync(USER_DATA, { recursive: true });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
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
    return { app: { getPath: () => USER_DATA, getVersion: () => '1.7.6', isPackaged: true } };
  }
  if (request === 'better-sqlite3') return Compat;
  return originalLoad.call(this, request, parent, isMain);
};
const { createRequire } = Module;
const req = createRequire(import.meta.url);
const db = req(path.join(ROOT, 'electron/db.cjs'));
const licenseState = req(path.join(ROOT, 'electron/licenseState.cjs'));
const activationExpiry = req(path.join(ROOT, 'electron/activationExpiry.cjs'));
process.on('exit', () => { try { fs.rmSync(TEMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const DAY = 86400000;
const handle = db.initDatabase();
const realNow = Date.now;
const atClock = (ms, fn) => { Date.now = () => ms; try { return fn(); } finally { Date.now = realNow; }; };
const readRow = () => handle.prepare('SELECT activated, type, expires_at, activated_at, license_code FROM license WHERE id = 1').get();
const resetRow = () => handle.prepare("UPDATE license SET activated=0, type='trial', machine_id='', expires_at=NULL, activated_at=NULL, license_code='' WHERE id = 1").run();

// حمولة كود سنوي حقيقي: اتولّد 2026-12-11 وينتهي 2027-12-11 ⇒ المدة 365 يوماً
const YEAR_PAYLOAD = { productId: 'PROD-002', machineId: 'M', type: 'YEAR', expiry: '20271211', firstActivation: '20261211', reissueCount: 0, issuedAt: '20261211' };
const YEAR_VERIFIED = { valid: true, reason: 'code_valid', type: 'yearly', expiresAt: '2027-12-11T21:59:59.999Z', payload: YEAR_PAYLOAD };
// حمولة 7 أيام: 2026-12-11 ⇒ 2026-12-18
const WEEK_PAYLOAD = { productId: 'PROD-002', machineId: 'M', type: 'DAYS', expiry: '20261218', firstActivation: '20261211', reissueCount: 0, issuedAt: '20261211' };
const WEEK_VERIFIED = { valid: true, reason: 'code_valid', type: 'temporary', expiresAt: '2026-12-18T21:59:59.999Z', payload: WEEK_PAYLOAD };
const PERM_VERIFIED = { valid: true, reason: 'code_valid', type: 'permanent', expiresAt: null, payload: { productId: 'PROD-002', machineId: 'M', type: 'PERM', expiry: 'PERM', firstActivation: '20261211', reissueCount: 0, issuedAt: '20261211' } };

console.log('\n=== بند 36: المدة من تاريخ التفعيل ===\n');

test('٠) المدة المستخرجة من الكود: سنوي ٣٦٥ · أسبوعي ٧ · دائم بلا مدة', () => {
  assert.equal(activationExpiry.durationDaysOf(YEAR_PAYLOAD), 365);
  assert.equal(activationExpiry.durationDaysOf(WEEK_PAYLOAD), 7);
  assert.equal(activationExpiry.durationDaysOf(PERM_VERIFIED.payload), null);
});

// كود سنوي اتولّد 2026-12-11 واتفعّل 2027-03-11 (بعد ٩٠ يوم)
const ACTIVATION = Date.parse('2027-03-11T10:00:00+02:00');
test('١) كود سنوي مولّد قبل ٩٠ يوم واتفعّل النهاردة ⇒ ٣٦٥ يوم من التفعيل', () => {
  resetRow();
  atClock(ACTIVATION, () => db.writeVerifiedLicenseRow(YEAR_VERIFIED, 'M', 'CODE-YEAR', null));
  const row = readRow();
  const expMs = Date.parse(row.expires_at);
  const days = Math.round((expMs - ACTIVATION) / DAY);
  console.log('      الصف: ينتهي ' + row.expires_at.slice(0, 10) + ' · من التفعيل ' + days + ' يوم · الكود الموقَّع كان بيقول 2027-12-11');
  assert.ok(days >= 364 && days <= 366, 'المدة من التفعيل ' + days + ' يوم مش ٣٦٥');
  assert.ok(expMs > Date.parse('2027-12-11T21:59:59.999Z'), 'الصف مش أبعد من التاريخ الموقَّع');
});

// كود 7 أيام اتولّد 2026-12-11 واتفعّل 2026-12-20
const WEEK_ACTIVATION = Date.parse('2026-12-20T09:00:00+02:00');
test('٢) كود أسبوعي مولّد قبل ٩ أيام واتفعّل ⇒ ٧ أيام من التفعيل', () => {
  resetRow();
  atClock(WEEK_ACTIVATION, () => db.writeVerifiedLicenseRow(WEEK_VERIFIED, 'M', 'CODE-WEEK', null));
  const row = readRow();
  const days = Math.round((Date.parse(row.expires_at) - WEEK_ACTIVATION) / DAY);
  console.log('      الصف: ينتهي ' + row.expires_at.slice(0, 10) + ' · من التفعيل ' + days + ' يوم');
  assert.ok(days >= 6 && days <= 8, 'المدة من التفعيل ' + days + ' يوم مش ٧');
});

test('٣) PERM: بلا تاريخ انتهاء (مدى الحياة)', () => {
  resetRow();
  atClock(ACTIVATION, () => db.writeVerifiedLicenseRow(PERM_VERIFIED, 'M', 'CODE-PERM', null));
  assert.equal(readRow().expires_at, null);
});

test('٤) نفس الكود لو اتحقق تاني (كل إقلاع) ⇒ نفس التاريخ، مافيش عدّ مزدوج', () => {
  resetRow();
  atClock(ACTIVATION, () => db.writeVerifiedLicenseRow(YEAR_VERIFIED, 'M', 'CODE-YEAR', null));
  const first = readRow().expires_at;
  atClock(ACTIVATION + 40 * DAY, () => db.writeVerifiedLicenseRow(YEAR_VERIFIED, 'M', 'CODE-YEAR', null));
  const second = readRow().expires_at;
  console.log('      أول تفعيل: ' + first.slice(0, 10) + ' · بعد ٤٠ يوم بنفس الكود: ' + second.slice(0, 10));
  assert.equal(second, first, 'نفس الكود مدّد الرخصة (عدّ مزدوج)');
});

test('٤ب) نفس الكود وتاريخ التفعيل محفوظ ⇒ يتعاد من تاريخ التفعيل، مش من النهاردة', () => {
  resetRow();
  atClock(ACTIVATION, () => db.writeVerifiedLicenseRow(YEAR_VERIFIED, 'M', 'CODE-YEAR', new Date(ACTIVATION).toISOString()));
  const first = readRow().expires_at;
  atClock(ACTIVATION + 40 * DAY, () => db.writeVerifiedLicenseRow(YEAR_VERIFIED, 'M', 'CODE-YEAR', new Date(ACTIVATION + 40 * DAY).toISOString()));
  const second = readRow().expires_at;
  console.log('      أول تفعيل: ' + first.slice(0, 10) + ' · بعد ٤٠ يوم: ' + second.slice(0, 10) + ' · activated_at محفوظ');
  assert.equal(second, first, 'نفس الكود مع تاريخ محفوظ مدّد الرخصة');
});

test('٥) كود جديد والجهاز لسه فيه ٢٠ يوم ⇒ بيكمّل من آخر يوم (٢٠ + ٣٦٥)', () => {
  resetRow();
  const now = ACTIVATION;
  const rowLeft = new Date(now + 20 * DAY).toISOString();
  handle.prepare("UPDATE license SET activated=1, type='yearly', expires_at=?, activated_at=?, license_code='CODE-OLD' WHERE id=1").run(rowLeft, new Date(now - 345 * DAY).toISOString());
  atClock(now, () => db.writeVerifiedLicenseRow(YEAR_VERIFIED, 'M', 'CODE-YEAR', null));
  const row = readRow();
  const days = Math.round((Date.parse(row.expires_at) - now) / DAY);
  console.log('      كان فاضل ٢٠ يوم · بقى ' + days + ' يوم من النهاردة (' + row.expires_at.slice(0, 10) + ')');
  assert.ok(days >= 384 && days <= 386, 'التجديد ضيّع الباقي: ' + days + ' يوم');
});

test('٦) صف بتاريخ أبعد (٢٠٣٠) + كود جديد ⇒ بيتكمّل من ٢٠٣٠، ما بيتقصّرش', () => {
  resetRow();
  handle.prepare("UPDATE license SET activated=1, type='yearly', expires_at='2030-01-01T00:00:00.000Z', activated_at='2026-01-01T00:00:00.000Z', license_code='CODE-OLD' WHERE id=1").run();
  atClock(ACTIVATION, () => db.writeVerifiedLicenseRow(YEAR_VERIFIED, 'M', 'CODE-YEAR', null));
  const out = readRow().expires_at;
  console.log('      الصف: ' + out.slice(0, 10));
  assert.ok(Date.parse(out) > Date.parse('2030-01-01T00:00:00.000Z'), 'الصف الأبعد اتنقص');
});

test('٧) الكود الموقَّع «منتهي» + تاريخ الصف في المستقبل ⇒ الصف بيحكم', () => {
  const future = new Date(Date.now() + 30 * DAY).toISOString();
  const g = activationExpiry.rowGoverns({ valid: false, reason: 'code_expired', message: 'منتهي' }, future, Date.now());
  assert.equal(g.valid, true);
  assert.equal(g.reason, 'code_valid');
  const past = new Date(Date.now() - 30 * DAY).toISOString();
  const e = activationExpiry.rowGoverns({ valid: false, reason: 'code_expired', message: 'منتهي' }, past, Date.now());
  assert.equal(e.valid, false);
  assert.equal(e.reason, 'code_expired');
});

test('٨) التجربة المجانية لسه ٣٠ يوماً', () => {
  assert.equal(licenseState.TRIAL_DAYS, 30, 'TRIAL_DAYS اتغيّرت');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (' + passed + '/' + passed + ')' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
