/**
 * قبول البصمة القديمة مرة واحدة (حكم المالك، 11 ديسمبر 2026)
 * =========================================================
 * العَرَض اللي بلّغ عنه المالك: برنامج مفعّل بكود مدى الحياة، بعد تحديث ظهر غير مفعّل،
 * ولما دخل نفس الكود القديم البرنامج رفضه «مخصص لجهاز آخر».
 *
 * السبب: البصمة = sha256(اسم الجهاز + platform + arch + موديل المعالج + الرام)، فأي تغيير
 * في أي واحد منهم بيغيّرها. والكود القديم اتصدر للبصمة القديمة، فبيرجع `code_other_device`.
 * الفرع اللي بيقبل البصمة القديمة موجود في آلة الحالة (`licenseState.cjs:106-111`) ومكانش موصول.
 *
 * القاعدة هنا: القبول مرة واحدة بس، وبشرط إن البصمة الخام القديمة محفوظة فعلاً في
 * `license-record.json` (`record.machineId`)، وإن الكود يتحقق لها هي. بعدها السجل بيتختم
 * بـ`oldAcceptedAt`، فأي تغيير بصمة تاني بيلزمه كود جديد.
 *
 * **مش بيغيّر تعريف البصمة** (MachineGuid + installId قرار مؤجّل لبند 30)، ومش بيضيف أي تخزين.
 *
 * ملاحظة أمان: اللي بيقبل الكود هو نفس التحقق الموقَّع (Ed25519) ضد بصمة قديمة محفوظة على
 * الجهاز نفسه. نسخ ملف الشخصية كامل (السجل + القاعدة) لجهاز تاني بيدّي قبولاً واحداً هناك،
 * وده الحد المقصود من التصميم: «نفس الجهاز ⇒ نفس الكود»، والاستثناء بيتصرف مرة واحدة.
 */
'use strict';

/**
 * @param {object} opts
 *   verification: نتيجة verifyLicenseCode(code, البصمة الحالية)
 *   record:       سجل الترخيص (`license-record.json`)
 *   code:         الكود المُدخل
 *   verify:       دالة التحقق الحقيقية (licenseMod.verifyLicenseCode)
 * @returns {{accepted:boolean, reason:string, verification:object|null, oldMachineId?:string}}
 */
function acceptOnce(opts) {
  const o = opts || {};
  const verification = o.verification || null;
  const record = o.record && typeof o.record === 'object' ? o.record : {};
  // PC-005 (قرار ١٤ ديسمبر): القبول مشروط بمرساة الجهاز — سجل منسوخ على جهاز تاني ما يقبلش
  // ولا مرة. الحكم من `deviceAnchor.anchorDecision` (دالة نقية مقاسة)، والنداء هنا **قبل** أي كتابة.
  const anchorVerdict = require('./deviceAnchor.cjs').anchorDecision({
    anchor: o.anchor || null,
    record,
    currentMachineId: o.currentMachineId
  });
  if (!anchorVerdict.allow) {
    return { accepted: false, reason: anchorVerdict.reason, verification: null, anchorVerdict };
  }

  if (!verification) return { accepted: false, reason: 'no_verification', verification: null };
  if (verification.valid) return { accepted: false, reason: 'not_needed', verification: null };
  // البصمة القديمة بتتقبل للحالة دي بس. كود منتهي أو توقيعه تالف مش «بصمة قديمة».
  if (verification.reason !== 'code_other_device') return { accepted: false, reason: 'not_other_device', verification: null };
  if (record.oldAcceptedAt) return { accepted: false, reason: 'already_used', verification: null };

  const oldMachineId = String(record.machineId || '').trim();
  if (!oldMachineId) return { accepted: false, reason: 'no_old_fingerprint', verification: null };
  if (typeof o.verify !== 'function') return { accepted: false, reason: 'no_verifier', verification: null };

  const again = o.verify(o.code, oldMachineId);
  if (!again || !again.valid) return { accepted: false, reason: 'old_fingerprint_rejected', verification: null };

  return { accepted: true, reason: 'accepted', verification: again, oldMachineId, anchorVerdict };
}

module.exports = { acceptOnce };
