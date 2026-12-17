/**
 * بند 36 — خانة كود التفعيل تفضل مفتوحة في كل الحالات (حكم المالك 13:18) + النوع القديم full (حكم 13:20)
 * =====================================================================================================
 * القاعدة بالحرف: «يمكن وضع الكود أو كود التفعيل الجديد في أي وقت — تبقى الخانة مفعّلة في أي وقت».
 * التلاتة حالات: (١) التجربة شغالة · (٢) الترخيص ساري (سنوي/دائم) · (٣) المدة خلصت والبرنامج قراءة فقط.
 *
 * العيب اللي اتقاس قبل الـpatch: الخانة كانت ملفوفة في `{!isFullLicenseActive && (...)}`، فصاحب
 * الترخيص السنوي أو الدائم ما كانش يشوفها خالص — مش يقدر يجدّد ولا يرقّي قبل ما المدة تخلص.
 *
 * القياس: (أ) مصدر الشاشة نفسه — مفيش شرط بين «معرف الجهاز» وخانة الكود.
 *         (ب) مسار البيانات الحقيقي في التلاتة حالات (صف + snapshot حقيقيين).
 *         (ج) النوع القديم full: كود متحقق = دائم، بلا كود = unknown.
 *
 * التشغيل: node tests/item36-code-entry-always.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const ROOT = process.cwd();
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-codeentry-'));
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
const ls = req(path.join(ROOT, 'electron/licenseState.cjs'));
process.on('exit', () => { try { fs.rmSync(TEMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const DAY = 86400000;
const handle = db.initDatabase();
const row = () => handle.prepare('SELECT activated, type, expires_at, activated_at, license_code FROM license WHERE id = 1').get();
const snapshot = () => (db.loadAllData() || {}).license || {};

// صف «متحقق» بشكل مسار التحقق الحقيقي. التحقق بالتوقيع نفسه محروس في tip31/item36-license-row-real؛
// هنا المقيس مسار الكتابة والحالة بعد كود ناجح.
const future = new Date(Date.now() + 365 * DAY);
const ymd = (d) => String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
const VERIFIED = {
  valid: true,
  reason: 'code_valid',
  type: 'yearly',
  expiresAt: new Date(future.getFullYear(), future.getMonth(), future.getDate(), 23, 59, 59, 999).toISOString(),
  payload: { productId: 'PROD-002', machineId: 'M', type: 'YEAR', expiry: ymd(future), firstActivation: ymd(new Date()), issuedAt: ymd(new Date()), reissueCount: 0 }
};
const write = (code) => db.writeVerifiedLicenseRow(VERIFIED, 'M', code, null);

console.log('\n=== بند 36: خانة الكود في كل الحالات + النوع القديم full ===\n');

// ── (أ) الشاشة: مفيش شرط بين معرف الجهاز وخانة الكود
test('٠) الشاشة: خانة الكود وزرار التفعيل موجودين، ومفيش شرط بيلفّهم', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/Settings.tsx'), 'utf8');
  const cardStart = src.indexOf('{/* License */}');
  assert.ok(cardStart > 0, 'مش لاقي كارت الترخيص في Settings.tsx');
  const fromId = src.indexOf('معرف الجهاز (Machine ID)', cardStart);
  const toField = src.indexOf('كود التفعيل', fromId);
  assert.ok(fromId > cardStart && toField > fromId, 'خانة الكود مش بعد معرف الجهاز جوه الكارت');
  const between = src.slice(fromId, toField);
  assert.equal(between.includes('&&'), false, 'فيه شرط بيلفّ خانة الكود: ' + between.trim().slice(-120));
  // مفيش أي شرط من حالات الترخيص حوالين الخانة (الحالات التلاتة كلها بتعرضها).
  for (const gate of ['isFullLicenseActive', 'isTemporaryActive', 'isTimedExpired', 'trialDaysLeft']) {
    assert.equal(between.includes(gate), false, 'الخانة مربوطة بحالة: ' + gate);
  }
  assert.ok(src.includes('value={licenseCode}'), 'خانة الكود نفسها مش موجودة');
  assert.ok(src.includes('onClick={handleActivate}'), 'زرار التفعيل مش موجود');
  assert.equal(src.includes('!isFullLicenseActive &&'), false, 'الشرط القديم رجع');
});

// ── (ب) التلاتة حالات على مسار البيانات الحقيقي
test('١) تجربة شغالة: الكود بيكتب صف الترخيص والكتابة شغالة', () => {
  handle.prepare("UPDATE license SET activated=0, type='trial', expires_at=NULL, activated_at=NULL, license_code='' WHERE id=1").run();
  handle.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', datetime('now'))").run();
  assert.equal(snapshot().canWrite, true, 'التجربة لازم تكون قابلة للكتابة');
  assert.equal(write('CODE-TRIAL'), true, 'صف الترخيص ما اتكتبش في التجربة');
  const r = row(), snap = snapshot();
  console.log('      type=' + r.type + ' · ينتهي=' + String(r.expires_at).slice(0, 10) + ' · canWrite=' + snap.canWrite);
  assert.equal(r.activated, 1, 'الصف ما اتفعّلش');
  assert.equal(r.type, 'yearly');
  assert.ok(Date.parse(r.expires_at) > Date.now(), 'تاريخ الانتهاء مش في المستقبل');
  assert.equal(snap.canWrite, true);
});

test('٢) ساري: الكود الجديد بيعدّي والصف بيتحدّث (تجديد قبل الانتهاء)', () => {
  const before = new Date(Date.now() + 20 * DAY).toISOString();
  handle.prepare("UPDATE license SET activated=1, type='yearly', expires_at=?, activated_at=NULL, license_code='CODE-OLD' WHERE id=1").run(before);
  assert.equal(snapshot().canWrite, true, 'الترخيص الساري لازم يكون قابل للكتابة');
  assert.equal(write('CODE-RENEW'), true, 'كود التجديد ما اتقبلش والترخيص ساري');
  const after = row().expires_at;
  console.log('      قبل=' + before.slice(0, 10) + ' · بعد=' + String(after).slice(0, 10) + ' · canWrite=' + snapshot().canWrite);
  assert.ok(Date.parse(after) > Date.parse(before), 'الصف ما اتحدّثش بكود التجديد');
  assert.equal(snapshot().canWrite, true);
});

test('٣) المدة خلصت (قراءة فقط): حفظ البيانات مرفوض، وكتابة الكود بتعدّي وتفكّ القراءة فقط', () => {
  handle.prepare("UPDATE license SET activated=0, type='trial', expires_at=NULL, activated_at=NULL, license_code='' WHERE id=1").run();
  const started = new Date(Date.now() - 40 * DAY).toISOString().slice(0, 19).replace('T', ' ');
  handle.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(started);
  const dead = snapshot();
  console.log('      قبل الكود: state=' + dead.state + ' · canWrite=' + dead.canWrite);
  assert.equal(dead.state, 'expired', 'الحالة مش expired (التجربة خلصت من 40 يوم)');
  assert.equal(dead.canWrite, false, 'القراءة فقط مش مفعّلة');
  const refused = db.saveAllData(db.loadAllData());
  assert.equal(refused.success, false, 'حفظ بيانات عادي عدّى في القراءة فقط');
  assert.equal(write('CODE-RESCUE'), true, 'الكود ما اتقبلش في حالة القراءة فقط');
  const snap = snapshot(), r = row();
  console.log('      بعد الكود: state=' + snap.state + ' · canWrite=' + snap.canWrite + ' · ينتهي=' + String(r.expires_at).slice(0, 10));
  assert.equal(r.activated, 1, 'الصف ما اتفعّلش بالكود');
  assert.equal(snap.canWrite, true, 'الكود ما فكّش القراءة فقط');
  assert.notEqual(snap.state, 'expired', 'الحالة لسه expired بعد الكود');
});

// ── (ج) النوع القديم full: الاسم لوحده ما بيديش ترخيص، والكود المتحقق بيدي دائم
test('٤) full + كود متحقق = دائم (valid) · full بلا كود = unknown', () => {
  const okIntegrity = { checked: true, ok: true, degraded: false, escalated: false, mismatches: [] };
  const build = (reason) => ls.licenseStateInput({
    integrityResult: okIntegrity,
    record: { machineIdHash: 'h' },
    machineIdHash: 'h',
    storedLicense: { activated: true, type: 'full', expiresAt: null, licenseCode: 'X' },
    verification: { valid: reason === 'code_valid', reason },
    now: Date.now()
  });
  const withCode = ls.evaluateLicenseState(build('code_valid').input);
  const noCode = ls.evaluateLicenseState(build('code_missing').input);
  console.log('      full + كود: ' + withCode.state + ' · full بلا كود: ' + noCode.state);
  assert.equal(withCode.state, 'valid', 'full بكود متحقق مش دائم');
  assert.equal(withCode.canWrite, true);
  assert.equal(noCode.state, 'unknown', 'الاسم لوحده إدّى ترخيص');
});

test('٥) التجربة لسه ٣٠ يوماً، والأنواع الدائمة زي ما هي', () => {
  assert.equal(ls.TRIAL_DAYS, 30);
  assert.equal(ls.isPermanentType('permanent'), true);
  assert.equal(ls.isPermanentType('perm'), true);
  assert.equal(ls.isPermanentType('full'), false, 'full بقى نوع دائم عام — الاسم لوحده ما بيديش ترخيص');
  assert.equal(ls.isLegacyPermanentType('full'), true);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (' + passed + '/' + passed + ')' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
