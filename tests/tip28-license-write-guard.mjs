/**
 * tip28 — حارس الكتابة في طبقة البيانات (بند 27): canWrite=false = مفيش كتابة، من غير أي شاشة.
 *
 * المقاس قبل الإصلاح على 466093b0 (عند المدقق، WP1/WP2): ترخيص tampered أو needs_reactivation
 * بـcanWrite=false، وaddInvoice كتب الفاتورة على القرص والعداد زاد 0→1 ورجّع true. يعني القفل
 * كان قفل شاشة: الشاشات بتتقفل والبيانات بتتقبل.
 *
 * التست بيقيس على وحدة القاعدة الحقيقية (electron/db.cjs + node:sqlite)، بحالات مشتقّة من
 * evaluateLicenseState نفسه مش بحقن: «غير معروف» متواصل 10 أيام ⇒ تصعيد لقراءة فقط، وبصمة
 * متغيّرة بعد مهلة الـ14 يوم. وبيقيس إن الصفوف على القرص ما اتغيّرتش.
 * مش مقيس هنا: tampered (محتاج بيان سلامة حقيقي) وexpired (محتاج كود موقَّع). الاتنين عند
 * المدقق على التطبيق (WP1/WP2)، والحارس واحد بيقرأ canWrite فبيغطيهم بنفس السطر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const licenseRecord = require('../electron/licenseRecord.cjs');
const licenseMod = require('../electron/license.cjs');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY_MS = 86400000;

// وحدة القاعدة بتتحمّل مرة واحدة (الـstub بيقفل مجلد البيانات عند أول تحميل)، فالمحل واحد
// لكل الملف، وكل تست بيصفّر سجل الترخيص وصفّه قبل ما يبدأ.
const shop = loadDbModule({ tag: 'tip28' });
shop.db.initDatabase();
const USER_DATA = path.dirname(shop.db.getDbPath());
const db = shop.db;

function resetLicense({ activated = 0, type = 'trial', expiresAt = null, code = null, record = null } = {}) {
  licenseRecord.resetMemory();
  try { fs.unlinkSync(path.join(USER_DATA, 'license-record.json')); } catch { /* مفيش سجل */ }
  db.initDatabase().prepare("UPDATE license SET activated = ?, type = ?, expires_at = ?, machine_id = ?, license_code = ? WHERE id = 1")
    .run(activated, type, expiresAt, activated ? 'm1' : '', code);
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فأول حفظ (حتى التهيئة) بيترفض
  // «اتغيّرت من برّه» قبل ما الحارس يقيس بوابة الترخيص. إعادة الختم = نفس اللي البرنامج بيعمله.
  db.resignDbSeal();
  if (record) licenseRecord.write(USER_DATA, record);
}

/** عدّاد الصفوف على القرص — مش من الذاكرة، ولا من الحمولة اللي بعتها الحارس */
function diskCounts() {
  const loaded = db.loadAllData();
  return {
    invoices: (loaded.invoices || []).length,
    customers: (loaded.customers || []).length,
    licenseState: loaded.license?.state,
    canWrite: loaded.license?.canWrite
  };
}

function seedShop() {
  resetLicense();
  const res = db.saveAllData(basePayload(), { internal: true });
  assert.equal(res.success, true, 'تهيئة المحل فشلت: ' + JSON.stringify(res).slice(0, 200));
}

console.log('\n=== tip28: حارس الكتابة في طبقة البيانات ===\n');

test('١. قراءة فقط بعد 7 أيام «غير معروف» متواصل: saveAllData بيرفض، والصفوف ما اتغيّرتش', () => {
  seedShop();
  // السبب code_unverified: صف مفعَّل بكود ما اتحققش، مستمر من 10 أيام ⇒ تصعيد لقراءة فقط (حكم المالك)
  resetLicense({ activated: 1, type: 'yearly', expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(), code: 'AGRI2-BAD',
    record: { firstUnknownByReason: { code_unverified: new Date(Date.now() - 10 * DAY_MS).toISOString() } } });
  const before = diskCounts();
  assert.equal(before.canWrite, false, 'المفروض canWrite=false بعد التصعيد، والمقيس: ' + before.canWrite);
  assert.equal(before.canWrite, false, 'canWrite مش false في expired');
  const payload = basePayload();
  payload.invoices.push({ ...payload.invoices[0], id: 'i2', number: 'INV-2' });
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'الكتابة عدّت في ترخيص منتهٍ: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(res.licenseReadOnly, true, 'الرفض مش مسمّى licenseReadOnly');
  assert.ok(['unknown', 'expired', 'tampered', 'needs_reactivation'].includes(res.licenseState), 'الرفض مش مسمّي الحالة: ' + res.licenseState);
  assert.match(res.error, /لم يُكتب/, 'الرسالة ما طمأنتش إن مفيش كتابة: ' + res.error);
  const after = diskCounts();
  assert.equal(after.invoices, before.invoices, 'صف انكتب على القرص في ترخيص منتهٍ');
});

test('٢. بصمة متغيّرة بعد المهلة: نفس الرفض ونفس الطمأنة', () => {
  seedShop();
  resetLicense({ activated: 1, type: 'permanent', code: 'AGRI2-OTHER-DEVICE',
    record: { machineIdHash: 'a-different-machine-hash', firstDifferedAt: new Date(Date.now() - 20 * DAY_MS).toISOString() } });
  const before = diskCounts();
  assert.equal(before.licenseState, 'needs_reactivation', 'الحالة مش needs_reactivation: ' + before.licenseState);
  assert.equal(before.canWrite, false, 'المفروض canWrite=false بعد المهلة، والمقيس: ' + before.canWrite);
  const payload = basePayload();
  payload.customers.push({ ...payload.customers[0], id: 'c2', name: 'عميل جديد' });
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'الكتابة عدّت في needs_reactivation: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(res.licenseReadOnly, true);
  const after = diskCounts();
  assert.equal(after.customers, before.customers, 'صف انكتب على القرص في needs_reactivation');
});

test('٣. محل شغال (مفيش صف ترخيص = تجربة): الكتابة مسموحة زي ما كانت', () => {
  seedShop();
  const before = diskCounts();
  assert.notEqual(before.canWrite, false, 'حارس بيمنع محلاً سليماً: ' + before.canWrite);
  const payload = basePayload();
  payload.invoices.push({ ...payload.invoices[0], id: 'i3', number: 'INV-3' });
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'الحفظ اترفض في محل سليم: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(diskCounts().invoices, before.invoices + 1, 'الفاتورة ما اتكتبتش في المحل السليم');
});

test('٤. مسار الاستعادة الداخلي (internal) ما بيتقفلش بالحارس — مسار نجاة', () => {
  seedShop();
  resetLicense({ activated: 1, type: 'yearly', expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(), code: 'AGRI2-BAD',
    record: { firstUnknownByReason: { code_unverified: new Date(Date.now() - 10 * DAY_MS).toISOString() } } });
  assert.equal(diskCounts().canWrite, false);
  const payload = basePayload();
  payload.invoices.push({ ...payload.invoices[0], id: 'i4', number: 'INV-4' });
  const res = db.saveAllData(payload, { internal: true });
  assert.equal(res.success, true, 'الاستعادة اتقفلت بالحارس: ' + JSON.stringify(res).slice(0, 200));
});

test('٥. قراءة فقط + كود صالح = صف الترخيص بيتكتب لوحده، وبيانات المحل ما بتتكتبش', () => {
  seedShop();
  resetLicense({ activated: 1, type: 'yearly', expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(), code: 'AGRI2-BAD',
    record: { firstUnknownByReason: { code_unverified: new Date(Date.now() - 10 * DAY_MS).toISOString() } } });
  const before = diskCounts();
  assert.equal(before.canWrite, false, 'المفروض الحالة قراءة فقط');
  // التحقق نفسه متبدّل هنا (مفيش مفتاح توقيع في الشجرة): المقيس هو فرع الحارس مش التوقيع.
  const realVerify = licenseMod.isStoredLicenseValid;
  // التحقق بيتنادى من أكتر من باب (`isStoredLicenseValid` المُصدَّر، و`verifyLicenseCode` جوه
  // الحارس)، فبنحاكي الاتنين — وإلا الحالة بتفضل read-only والرفض بييجي من البوابة مش من المسار
  // المقاس. الكود المخزَّن (BAD) يفضل مرفوض.
  const realCodeVerify = licenseMod.verifyLicenseCode;
  const fakeVerify = (code) => (String(code) === 'AGRI2-VALID'
    ? { valid: true, type: 'permanent', expiresAt: null }
    : { valid: false, reason: 'code_unverified' });
  licenseMod.isStoredLicenseValid = fakeVerify;
  licenseMod.verifyLicenseCode = fakeVerify;
  let res;
  try {
    const payload = basePayload();
    payload.license = { ...payload.license, licenseCode: 'AGRI2-VALID' };
    payload.invoices.push({ ...payload.invoices[0], id: 'i9', number: 'INV-9' });
    res = db.saveAllData(payload);
  } finally { licenseMod.isStoredLicenseValid = realVerify; licenseMod.verifyLicenseCode = realCodeVerify; }
  // PC-002 (قرار ١٤ ديسمبر): الحمولة اللي فيها صف ترخيص **وبيانات محل** بترجع رفضاً صريحاً —
  // «البيانات مش هتتحفظ» — لأن الكاشير ما يصحّش يشوف «اتحفظت» والفاتورة تعيش في الذاكرة.
  // اللي بيهم العميل: صف الترخيص نفسه بيتكتب (التفعيل بينجح)، والفاتورة لأ.
  assert.equal(res.success, false, 'حمولة فيها بيانات محل مع الترخيص رجعت نجاح: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(res.licenseOnly, true, 'الرفض مش مسمّى كـ«ترخيص فقط»');
  assert.match(String(res.error || ''), /مش هتتحفظ|مش متحفظ/, 'الرفض مش بيقول إن البيانات ما اتكتبتش: ' + res.error);
  const row = db.readStoredLicense() || {};
  assert.equal(row.activated, true, 'صف الترخيص ما اتكتبش — العميل دفع والبرنامج لسه مقفول');
  assert.equal(diskCounts().invoices, before.invoices, 'فاتورة انكتبت في نفس حفظ التفعيل');
  // اللي بعده (الحالة بتبقى مسموحة بعد التفعيل) بيحصل في مسار التفعيل الحقيقي في main.cjs:
  // `license-validate` بيكتب الصف **و** بيحدّث سجل الترخيص (lastState + مسح علامة «مجهول»).
  // الحارس ده بيحاكي التحقق على مستوى الستور بس، فمش بيمرّ على تحديث السجل — قياس الحالة بعد
  // التفعيل الكامل مكانه حراس license-validate (item36-license-row-real). المقيس هنا: الصف
  // بيتكتب، وبيانات المحل ما بتتكتبش.
});

test('٦. الحفظ المرفوض ما بيحرقش رقم فاتورة: نفس الرقم قبل وبعد الرفض', () => {
  seedShop();
  resetLicense({ activated: 1, type: 'yearly', expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(), code: 'AGRI2-BAD',
    record: { firstUnknownByReason: { code_unverified: new Date(Date.now() - 10 * DAY_MS).toISOString() } } });
  assert.equal(diskCounts().canWrite, false, 'المفروض قراءة فقط');
  const n1 = db.allocateNextInvoiceNumber();
  const payload = basePayload();
  payload.invoices.push({ ...payload.invoices[0], id: 'i7', number: n1 });
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'الكتابة عدّت في وضع القراءة فقط');
  const n2 = db.allocateNextInvoiceNumber();
  assert.equal(n2, n1, 'الرقم اتحرق في حفظ مرفوض: ' + n1 + ' ← ' + n2);
  // ضابط: في محل شغال الحفظ بيثبّت الرقم، فالرقم اللي بعده بيتقدّم
  resetLicense();
  const m1 = db.allocateNextInvoiceNumber();
  const okPayload = basePayload();
  okPayload.invoices.push({ ...okPayload.invoices[0], id: 'i8', number: m1 });
  assert.equal(db.saveAllData(okPayload).success, true, 'الحفظ في محل شغال اترفض');
  const m2 = db.allocateNextInvoiceNumber();
  assert.notEqual(m2, m1, 'الرقم ما اتقدّمش بعد حفظ ناجح: ' + m1 + ' / ' + m2);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
