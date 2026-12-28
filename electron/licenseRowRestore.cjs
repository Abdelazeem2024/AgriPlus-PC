/**
 * إعادة بناء صف الترخيص من السجل لو القاعدة اتبدلت أو الصف ضاع (حكم المالك، 11 ديسمبر 2026)
 * =====================================================================================
 * العَرَض: برنامج مفعّل بكود مدى الحياة، وبعد تحديث ظهر غير مفعّل ولما دخل نفس الكود اترفض.
 * جزء من السبب إن الصف (دليل الدفع) عايش في القاعدة بس، فلو القاعدة اتبدلت أو الصف ضاع،
 * مفيش حاجة تذكّر البرنامج إن المحل دفع.
 *
 * الحل: `license-record.json` (نفس مجلد التعريف، بره مجلد `data/`) بيحمل الكود والنوع والانتهاء،
 * والإقلاع بيعيد بناء الصف منها لو لقاه مش مفعّل.
 *
 * الحماية (نفس مستوى القاعدة، مش أقل):
 *   - نفس المجلد ونفس صلاحيات ملف التعريف، والملف بيتكتب `0600`.
 *   - الكود مربوط بالجهاز (توقيع Ed25519 على البصمة)، فنسخه لجهاز تاني ما بيديش ترخيص.
 *   - الكود أصلاً مخزَّن في القاعدة (`license.license_code`) وفي النسخ الاحتياطية اللي بيعملها المحل.
 * الحد الصريح: بيغطي «القاعدة اتبدلت/الصف ضاع»، **مش** «مجلد التعريف اتمسح بالكامل» — السجل
 * عايش في نفس المجلد، فلو المجلد راح بيروح معاه.
 */
'use strict';

/**
 * @param {object} opts
 *   db:        وحدة القاعدة (readStoredLicense + writeVerifiedLicenseRow)
 *   record:    محتوى `license-record.json`
 *   machineId: بصمة الجهاز الحالية
 *   verify:    دالة التحقق الحقيقية (licenseMod.verifyLicenseCode)
 * @returns {{restored:boolean, reason:string|null}}
 */
function restoreRowFromRecord(opts) {
  const o = opts || {};
  const record = o.record && typeof o.record === 'object' ? o.record : {};
  const code = String(record.licenseCode || '').trim();
  if (!code) return { restored: false, reason: 'no_stored_code' };
  if (!o.db || typeof o.db.readStoredLicense !== 'function' || typeof o.db.writeVerifiedLicenseRow !== 'function') {
    return { restored: false, reason: 'no_db' };
  }

  let row = null;
  try {
    row = o.db.readStoredLicense();
  } catch {
    return { restored: false, reason: 'db_unreadable' };
  }
  // صف مفعّل قائم **ومعاه كوده** هو الدليل: ممنوع نكتب فوقه من السجل.
  // ١٢ ديسمبر: صف مفعّل بلا كود (`activated=1` و`license_code=''`) مش دليل — البرنامج كان بيقف
  // على `code_missing` ويطلب كوداً جديداً من عميل دافع. السجل معاه الكود، فبيتعاد بناؤه.
  if (row && row.activated && String(row.licenseCode || '').trim()) return { restored: false, reason: 'row_present' };
  if (row && row.activated) {
    // نفس حماية التاريخ تحت: بلا تاريخ تفعيل صالح ما بنكتبش (ما نمنحش مهلة جديدة).
    const activatedMs = record.licenseActivatedAt ? Date.parse(String(record.licenseActivatedAt)) : NaN;
    if (!Number.isFinite(activatedMs)) return { restored: false, reason: 'no_activation_date' };
  }

  const verified = typeof o.verify === 'function' ? o.verify(code, o.machineId) : null;
  if (!verified || !verified.valid) {
    return { restored: false, reason: (verified && verified.reason) || 'code_rejected' };
  }

  // LIC-03 (١١ ديسمبر): تاريخ التفعيل هو مرساة المدة المدفوعة. السجل اللي مالوش تاريخ صالح
  // ما بيتعادش بناؤه منه: الكتابة كانت بتاخد «الآن» كتاريخ تفعيل، وده بيدّي مهلة جديدة مجاناً
  // لكود اتولّد قبل شهور. الرفض بيتسمّى في السجل (no_activation_date) وبيتعالج بالكود نفسه.
  const activatedMs = record.licenseActivatedAt ? Date.parse(String(record.licenseActivatedAt)) : NaN;
  if (!Number.isFinite(activatedMs)) return { restored: false, reason: 'no_activation_date' };

  let written = false;
  try {
    written = o.db.writeVerifiedLicenseRow(verified, verified.matchedMachineId || o.machineId, code, String(record.licenseActivatedAt), record.licenseExpiresAt || null) === true;
  } catch {
    written = false;
  }
  return { restored: written, reason: written ? null : 'write_failed' };
}

module.exports = { restoreRowFromRecord };
