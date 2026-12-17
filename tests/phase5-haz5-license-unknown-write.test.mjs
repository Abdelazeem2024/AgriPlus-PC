/**
 * HAZ5 — «تجربة منتهية + كود مجهول = كتابة؟»
 *
 * المقيس هو الحكم النهائي اللي البرنامج بيبعته (`canWrite`)، مش وجود فرع في النص.
 * السلسلة الحقيقية: licenseStateInput (الدليل) ⇒ evaluateLicenseState (الحكم).
 *
 * العيب اللي بيمنعه: صف تجربة `activated=0` بكود ما اتحققش يفضل يكتب للأبد
 * (نفس عيب tip30-تجربة اللي اتصلح: صف activated=0 وtrial_start من 90 يوم كان addInvoice=true).
 * والقاعدة الثانية: «unknown» مسموح بالكتابة 7 أيام بس، وبعدها قراءة فقط.
 *
 * تشغيل: AGRI_TREE=<مسار الشجرة> node phase5-haz5-license-unknown-write.test.mjs
 * (المسار الافتراضي = الشجرة اللي الحارس عايش فيها، مش مسار جهاز حد.)
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// تعديل مقصود ١١/١٢: المسار كان ثابت `/tmp/s9/agri-plus` (شجرة جهاز المطوّر) فالحارس
// بيفشل MODULE_NOT_FOUND في أي مكان تاني. الافتراضي بقى الشجرة اللي الحارس فيها.
const TREE = process.env.AGRI_TREE || new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const require = createRequire(import.meta.url);
const { licenseStateInput, evaluateLicenseState } = require(TREE + '/electron/licenseState.cjs');

const NOW = new Date('2026-12-11T12:00:00Z').getTime();
const daysAgo = (n) => new Date(NOW - n * 24 * 3600 * 1000).toISOString();

/** يحكم من دليل مخزَّن + نتيجة تحقق، ويرجّع الحكم النهائي. */
function verdict({ storedLicense, verification, trialStart, record = {}, integrityResult = null, machineIdHash = 'M1' }) {
  const { input, codeStatus } = licenseStateInput({ storedLicense, verification, now: NOW, trialStart, record, integrityResult, machineIdHash });
  const out = evaluateLicenseState(input);
  return { ...out, codeStatus, input };
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const trialRow = { activated: 0, type: 'trial', machineId: '', expiresAt: null };
const activeRow = { activated: 1, type: 'permanent', machineId: 'M1', code: 'CODE-1', expiresAt: null };
const okIntegrity = { checked: true, ok: true };
const unreadableIntegrity = { escalated: true, kind: 'integrity_unreadable', message: 'ملف السلامة مقفول' };
const tamperedIntegrity = { checked: true, ok: false, mismatches: ['app.asar'] };

console.log('HAZ5 — حالة الترخيص والكتابة (الشجرة: ' + TREE + ')');

// 1) السؤال نفسه: تجربة منتهية + كود مجهول ⇒ لازم قراءة فقط.
test('تجربة منتهية (90 يوم) + كود ما اتحققش ⇒ كتابة ممنوعة', () => {
  const v = verdict({ storedLicense: trialRow, verification: { valid: false, reason: 'code_unverified' }, trialStart: daysAgo(90), integrityResult: okIntegrity });
  assert.equal(v.state, 'expired', 'الحالة لازم تكون expired، طلعت: ' + v.state);
  assert.equal(v.canWrite, false, 'الكتابة اتسمحت لتجربة منتهية بكود مجهول');
  assert.equal(v.canRead, true);
  assert.equal(v.canBackupExport, true, 'التصدير لازم يفضل مسموح');
});

test('تجربة منتهية + كود منتهي ⇒ كتابة ممنوعة', () => {
  const v = verdict({ storedLicense: trialRow, verification: { valid: false, reason: 'code_expired' }, trialStart: daysAgo(90), integrityResult: okIntegrity });
  assert.equal(v.canWrite, false);
});

// 2) التجربة اللي لسه شغالة: الكتابة مسموحة (ما نكسرش محل جديد).
test('تجربة جارية (3 أيام) ⇒ كتابة مسموحة', () => {
  const v = verdict({ storedLicense: trialRow, verification: { valid: false, reason: 'code_unverified' }, trialStart: daysAgo(3), integrityResult: okIntegrity });
  assert.equal(v.canWrite, true, 'التجربة الجارية اتقفلت');
});

// 3) unknown 3 أيام ⇒ كتابة.
test('صف مفعَّل + كود غير متحقق من 3 أيام ⇒ كتابة مسموحة (داخل الـ7)', () => {
  const v = verdict({ storedLicense: activeRow, verification: { valid: false, reason: 'code_unverified' }, trialStart: daysAgo(200), integrityResult: okIntegrity, record: { machineIdHash: 'M1', firstUnknownByReason: { code_unverified: daysAgo(3) } } });
  assert.equal(v.state, 'unknown', 'الحالة طلعت: ' + v.state);
  assert.equal(v.canWrite, true);
  assert.equal(v.unknownDays, 3, 'عدد الأيام المقيس: ' + v.unknownDays);
});

// 4) unknown 8 أيام ⇒ قراءة فقط.
test('صف مفعَّل + كود غير متحقق من 8 أيام ⇒ كتابة ممنوعة', () => {
  const v = verdict({ storedLicense: activeRow, verification: { valid: false, reason: 'code_unverified' }, trialStart: daysAgo(200), integrityResult: okIntegrity, record: { machineIdHash: 'M1', firstUnknownByReason: { code_unverified: daysAgo(8) } } });
  assert.equal(v.canWrite, false, 'الكتابة فضلت مسموحة بعد 8 أيام unknown');
  assert.equal(v.escalated, true);
  assert.equal(v.canRead, true);
  assert.equal(v.canBackupExport, true);
});

test('صف مفعَّل + كود غير متحقق من 30 يوم ⇒ كتابة ممنوعة', () => {
  const v = verdict({ storedLicense: activeRow, verification: { valid: false, reason: 'code_unverified' }, trialStart: daysAgo(200), integrityResult: okIntegrity, record: { machineIdHash: 'M1', firstUnknownByReason: { code_unverified: daysAgo(30) } } });
  assert.equal(v.canWrite, false);
});

// 5) ملف سلامة مقفول 8 أيام ⇒ قراءة فقط، والرسالة تسمّي السبب.
test('ملف سلامة مقفول من 8 أيام ⇒ كتابة ممنوعة والسبب مسمّى', () => {
  const v = verdict({ storedLicense: activeRow, verification: { valid: true, reason: 'code_valid' }, trialStart: daysAgo(200), integrityResult: unreadableIntegrity, record: { machineIdHash: 'M1', firstUnknownByReason: { integrity_unreadable: daysAgo(8) } } });
  assert.equal(v.canWrite, false, 'سلامة مقفولة من 8 أيام والكتابة مفتوحة');
  assert.match(v.message, /غير معروفة|سلامة|قراءة/, 'الرسالة لازم تشرح السبب: ' + v.message);
});

// 6) الحراس اللي مش مكانهم هنا، بس لازم يفضلوا شغالين.
test('ملف معدَّل ⇒ قراءة فقط فوراً', () => {
  const v = verdict({ storedLicense: activeRow, verification: { valid: true, reason: 'code_valid' }, trialStart: daysAgo(200), integrityResult: tamperedIntegrity, record: { machineIdHash: 'M1' } });
  assert.equal(v.state, 'tampered');
  assert.equal(v.canWrite, false);
});

test('ترخيص صالح ⇒ كتابة مسموحة', () => {
  const v = verdict({ storedLicense: activeRow, verification: { valid: true, reason: 'code_valid' }, trialStart: daysAgo(200), integrityResult: okIntegrity, record: { machineIdHash: 'M1' } });
  assert.equal(v.state, 'valid');
  assert.equal(v.canWrite, true);
});

console.log('\n' + (failed === 0 ? 'أخضر' : 'أحمر') + ': ' + passed + ' ناجح / ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
