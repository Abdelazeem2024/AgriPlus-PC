/**
 * M-41 — تغيير اسم الجهاز ما يقفلش ترخيصاً مدفوعاً.
 *
 * **تاريخ القرار (مهم):** الإصلاح الأول كان «بصمة عتاد منفصلة، والعتاد مطابق والاسم مختلف ⇒
 * needs_reactivation بمهلة ١٤ يوم». قرار المالك ١٥ ديسمبر (PC-005) ألغى المنح ده: بصمة العتاد
 * = platform|arch|cpuModel، فأي جهازين بنفس المعالج ونفس النظام بيتطابقوا — يعني أي سجل ترخيص
 * منسوخ على جهاز تاني بنفس الموديل كان بياخد مهلة ١٤ يوم بلا كود. **العتاد مش إثبات ملكية.**
 *
 * الهدف الأصلي (تغيير الاسم ما يقفلش الترخيص) محفوظ بطريقة أقوى: بصمة الجهاز بقت هوية عشوائية
 * مشفّرة (PC-004)، واسم الجهاز مش داخل فيها — فتغيير الاسم ما بيغيّرش البصمة من أساسه.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const lic = require(path.join(ROOT, 'electron', 'license.cjs'));
const LS = require(path.join(ROOT, 'electron', 'licenseState.cjs'));
const { db, userData } = loadDbModule({ tag: 'm41' });

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const realHostname = os.hostname;
const withHostname = (name, fn) => { os.hostname = () => name; try { return fn(); } finally { os.hostname = realHostname; } };

test('١) اسمان مختلفان على نفس الجهاز ⇒ بصمة واحدة (الاسم مش داخل بصمة الجهاز)، وبصمة العتاد واحدة', () => {
  // PC-004: البصمة من هوية عشوائية مشفّرة. بنجهّز مخزن هوية للاختبار، وإلا بنرجع للبصمة القديمة.
  if (typeof lic.configureDeviceIdentity === 'function') {
    const idMod = require(path.join(ROOT, 'electron', 'deviceIdentity.cjs'));
    lic.configureDeviceIdentity(idMod.makeStore(path.join(userData, 'device-identity-test')));
  }
  const a = withHostname('SHOP-PC', () => lic.getMachineId());
  const b = withHostname('SHOP-PC-2', () => lic.getMachineId());
  assert.equal(a, b, 'بصمة الجهاز اتغيرت مع الاسم — يعني الاسم لسه داخل البصمة');
  const hw1 = withHostname('SHOP-PC', () => lic.getHardwareFingerprint());
  const hw2 = withHostname('SHOP-PC-2', () => lic.getHardwareFingerprint());
  assert.equal(hw1, hw2, 'بصمة العتاد اتغيرت مع الاسم — الاسم لسه جواها');
  assert.match(hw1, /^[0-9A-F]{32}$/, 'شكل بصمة العتاد غلط: ' + hw1);
});

test('٢) العتاد مطابق ⇒ مفيش منح تفعيل (العتاد مش إثبات — PC-005)', () => {
  const hw = lic.getHardwareFingerprint();
  const v = LS.deviceNameChangeVerdict({
    verification: { valid: false, reason: 'code_other_device' },
    storedHwFingerprint: hw,
    currentHwFingerprint: hw
  });
  assert.equal(v.applied, false, 'تطابق العتاد منح تفعيل: ' + v.reason);
  assert.equal(v.reason, 'hardware_is_not_proof');
});

test('٢ب) العتاد مختلف ⇒ الرفض زي ما هو (مفيش فرق: العتاد مش داخل القرار)', () => {
  const v = LS.deviceNameChangeVerdict({
    verification: { valid: false, reason: 'code_other_device' },
    storedHwFingerprint: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    currentHwFingerprint: lic.getHardwareFingerprint()
  });
  assert.equal(v.applied, false);
  assert.equal(v.reason, 'hardware_is_not_proof');
});

test('٢ج) زيادة الذاكرة ⇒ بصمة الجهاز ما بتتغيّرش (مش جزء منها) ومفيش منح تفعيل', () => {
  // قبل PC-004 كانت الذاكرة جزء من بصمة الكود (totalMem)، فزيادة الرامة = code_other_device.
  // بعد الهوية العشوائية الذاكرة مش داخلة في البصمة أصلاً، والعتاد (اللي فيه الذاكرة برضه) مش إثبات.
  const realTotal = os.totalmem;
  const idWith = (mem) => { os.totalmem = () => mem; try { return lic.getMachineId(); } finally { os.totalmem = realTotal; } };
  const hwWith = (mem) => { os.totalmem = () => mem; try { return lic.getHardwareFingerprint(); } finally { os.totalmem = realTotal; } };
  const before = idWith(8 * 1024 ** 3);
  const after = idWith(32 * 1024 ** 3);
  assert.equal(before, after, 'بصمة الجهاز اتغيرت مع الذاكرة — الذاكرة لسه داخلة في الهوية');
  assert.equal(hwWith(8 * 1024 ** 3), hwWith(32 * 1024 ** 3), 'الذاكرة لسه جزء من بصمة العتاد');
  const v = LS.deviceNameChangeVerdict({
    verification: { valid: false, reason: 'code_other_device' },
    storedHwFingerprint: hwWith(8 * 1024 ** 3),
    currentHwFingerprint: hwWith(32 * 1024 ** 3)
  });
  assert.equal(v.applied, false, 'زيادة الذاكرة منحت تفعيل: ' + v.reason);
});

test('٣) الكود الأصلي لسه شغال على الجهاز الأصلي', () => {
  const v = LS.deviceNameChangeVerdict({
    verification: { valid: true, reason: 'code_valid' },
    storedHwFingerprint: lic.getHardwareFingerprint(),
    currentHwFingerprint: lic.getHardwareFingerprint()
  });
  assert.equal(v.applied, false);
  assert.equal(v.reason, 'already_valid');
  // ومسار الحالة: صف مربوط بالاسم الحالي + عتاد مطابق ⇒ الكود القديم دليل صحيح (مش رفض)
  const built = LS.licenseStateInput({
    storedLicense: { activated: 1, type: 'yearly', expiresAt: '2027-06-01', machineId: 'NEW-ID', hwFingerprint: lic.getHardwareFingerprint() },
    verification: { valid: false, reason: 'code_other_device' },
    integrityResult: { status: 'ok' },
    record: { machineIdHash: 'h' },
    machineIdHash: 'h',
    currentMachineId: 'NEW-ID',
    currentHwFingerprint: lic.getHardwareFingerprint(),
    now: Date.now()
  });
  assert.equal(built.codeStatus, 'verified', 'الصف المربوط بالاسم الحالي على نفس العتاد لسه بيترفض');
  assert.notEqual(LS.evaluateLicenseState(built.input).state, 'needs_reactivation');
});

test('٤) صف ترخيص قديم بلا بصمة عتاد بيتعبّى عند الترقية وما بيتقفلش', () => {
  const database = db.liveDatabase();
  database.exec('ALTER TABLE license DROP COLUMN hw_fingerprint');
  database.prepare("UPDATE license SET activated=1, type='yearly', machine_id=?, expires_at='2027-06-01' WHERE id=1").run(lic.getMachineId());
  assert.equal((database.prepare('PRAGMA table_info(license)').all().map((c) => c.name)).includes('hw_fingerprint'), false, 'العمود ما اتشالش — الاختبار مش بيقيس الترقية');
  // نفس دالة الترحيل اللي `initDatabase` بيناديها عند فتح قاعدة قديمة (الوحدة في الذاكرة مش
  // بتعيد الفتح، فبنشغّل الترحيل نفسه على الاتصال المفتوح).
  db.applySchemaAndMigrations(database);
  const row = database.prepare('SELECT hw_fingerprint FROM license WHERE id = 1').get();
  assert.equal(row && row.hw_fingerprint, lic.getHardwareFingerprint(), 'الصف القديم ما اتعبّاش — العميل هيتقفل بعد التحديث');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
