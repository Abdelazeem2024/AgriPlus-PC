/**
 * صف ترخيص قديم مفعَّل بنوع مدفوع بلا كود مخزَّن: الترحيل بيوسمه في صف القاعدة، والحكم اللي
 * الشاشة وحارس الكتابة بيقروا منه (`computeLicenseSnapshot` عبر `loadAllData`) بيفضل قابل للكتابة
 * بعد ٨ و٣٠ يوم. وصف مش موسوم يفضل يتصعّد لقراءة فقط بعد ٧ أيام.
 *
 * **الحارس ده بيمشي على المسار الحقيقي** — نفس `computeLicenseSnapshot` اللي `loadAllData` وحارس
 * الحفظ بيستخدموها — مش على آلة الحالة مباشرةً. (١٢ ديسمبر: الحارس الأول كان بينادي آلة الحالة
 * ويتمرّر الحقول بإيده، فعدّى أخضر والاستثناء مش شغّال في المسار الحقيقي.)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const licenseMod = require('../electron/licenseState.cjs') && null; // آلة الحالة ما بتتناداش هنا

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

const { db, userData } = loadDbModule({ tag: 'legacypaid' });
db.initDatabase();
const machineId = require('../electron/license.cjs').getMachineId();
const machineIdHash = crypto.createHash('sha256').update(String(machineId || '')).digest('hex');

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e && e.message ? e.message : e); failed++; }
};

const writeRecord = (unknownSinceDays) => {
  const rec = unknownSinceDays
    ? { firstUnknownByReason: { code_missing: new Date(NOW - unknownSinceDays * DAY).toISOString() } }
    : {};
  fs.writeFileSync(path.join(userData, 'license-record.json'), JSON.stringify(rec), 'utf8');
};

const seed = (fields, unknownSinceDays) => {
  const database = db.initDatabase();
  database.prepare('DELETE FROM license WHERE id = 1').run();
  database.prepare('INSERT INTO license (id, activated, type, machine_id, expires_at, activated_at, license_code, legacy_paid_at, machine_id_hash) VALUES (1, @activated, @type, @machineId, @expiresAt, @activatedAt, @code, @legacyPaidAt, @machineIdHash)')
    .run({ activated: 1, type: 'full', machineId: String(machineId || ''), expiresAt: null, activatedAt: '2025-01-01T00:00:00.000Z', code: '', legacyPaidAt: null, machineIdHash: null, ...fields });
  writeRecord(unknownSinceDays);
};

/** الحكم من المسار الحقيقي: نفس الدالة اللي `loadAllData` وحارس الحفظ بيستخدموها. */
const snapshot = () => db.loadAllData().license;

const setRow = (fields) => {
  const database = db.initDatabase();
  database.prepare('DELETE FROM license WHERE id = 1').run();
  database.prepare('INSERT INTO license (id, activated, type, machine_id, expires_at, activated_at, license_code, legacy_paid_at, machine_id_hash) VALUES (1, @activated, @type, @machineId, @expiresAt, @activatedAt, @code, @legacyPaidAt, @machineIdHash)')
    .run({ activated: 1, type: 'permanent', machineId: 'M-1', expiresAt: null, activatedAt: '2025-01-01T00:00:00.000Z', code: '', legacyPaidAt: null, machineIdHash: null, ...fields });
};

const stateFor = (row, atMs, unknownSinceDays) => {
  const record = unknownSinceDays
    ? { machineIdHash: HASH, firstUnknownByReason: { code_missing: new Date((atMs || NOW) - unknownSinceDays * DAY).toISOString() } }
    : { machineIdHash: HASH };
  const built = ls.licenseStateInput({
    integrityResult: okIntegrity,
    record,
    machineIdHash: HASH,
    storedLicense: row,
    currentMachineId: 'M-1',
    verification: { valid: false, reason: 'code_missing' },
    now: atMs || NOW
  });
  return { state: ls.evaluateLicenseState({ ...built.input, now: atMs || NOW }), input: built.input };
};

test('٠) دالة الوسم في القاعدة موجودة وبتكتب العلامة مرة واحدة', () => {
  assert.equal(typeof db.markLegacyPaidRow, 'function', 'markLegacyPaidRow مش موجودة');
  seed({}, 0);
  const first = db.markLegacyPaidRow(machineIdHash, NOW);
  assert.equal(first.migrated, true, first.reason);
  const row = db.readStoredLicense();
  assert.ok(String(row.legacyPaidAt || ''), 'legacyPaidAt مش مكتوب في الصف');
  assert.equal(row.machineIdHash, machineIdHash);
  assert.equal(db.markLegacyPaidRow(machineIdHash, NOW).migrated, false, 'الوسم اتكرر');
});

test('١) المسار الحقيقي: صف موسوم مدفوع ⇒ canWrite بعد ٨ أيام', () => {
  seed({}, 0);
  db.markLegacyPaidRow(machineIdHash, NOW);
  writeRecord(8);
  const snap = snapshot();
  assert.equal(snap.canWrite, true, 'المسار الحقيقي قافل بعد ٨ أيام — ' + snap.state + ' ' + JSON.stringify(snap.stateReasons || []));
});

test('٢) المسار الحقيقي: صف موسوم مدفوع ⇒ canWrite بعد ٣٠ يوم', () => {
  seed({}, 0);
  db.markLegacyPaidRow(machineIdHash, NOW);
  writeRecord(30);
  assert.equal(snapshot().canWrite, true, 'المسار الحقيقي قافل بعد ٣٠ يوم');
});

test('٣) المسار الحقيقي: صف مش موسوم ⇒ قراءة فقط بعد ٧ أيام (الباب ما اتفتحش)', () => {
  seed({}, 8);
  assert.equal(snapshot().canWrite, false, 'صف مش موسوم عدّى في المسار الحقيقي');
});

test('٤) المسار الحقيقي: بصمة الصف مش مطابقة ⇒ ما بيتستثناش', () => {
  seed({}, 0);
  db.markLegacyPaidRow(machineIdHash, NOW);
  const database = db.initDatabase();
  database.prepare("UPDATE license SET machine_id_hash = 'other-machine' WHERE id = 1").run();
  writeRecord(8);
  assert.equal(snapshot().canWrite, false, 'البصمة المختلفة عدّت في المسار الحقيقي');
});

test('٥) نوع مش مدفوع ⇒ ما بيتوسمش أصلاً', () => {
  seed({ type: 'trial' }, 0);
  const r = db.markLegacyPaidRow(machineIdHash, NOW);
  assert.equal(r.migrated, false, 'صف تجربة اتوسم');
  assert.equal(r.reason, 'not_paid_type');
});

test('٦) كود موجود / سنوي منتهٍ ⇒ ما بيتوسمش', () => {
  seed({ code: 'ABC' }, 0);
  assert.equal(db.markLegacyPaidRow(machineIdHash, NOW).migrated, false);
  seed({ type: 'yearly', expiresAt: '2025-01-01T00:00:00.000Z' }, 0);
  assert.equal(db.markLegacyPaidRow(machineIdHash, NOW).migrated, false);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
