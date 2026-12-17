/**
 * منع إعادة استعمال نفس الكود المنتهي (بند 19) — بقاعدة واحدة قابلة للقياس.
 * ======================================================================
 * العَرَض (بلاغ المالك، ١١ ديسمبر): «بعد التحديث بيطلب كود تفعيل جديد، والكود القديم اللي لسه
 * في فترة عمله بيترفض ويطلب كود جديد».
 *
 * السبب المقيس: الصف القديم (`saveAllData` في ١٫٧٫٦) كان بيسجّل `expires_at` = انتهاء **الحمولة**،
 * أي تاريخ إصدار الكود + المدة، مش لحظة التفعيل. فكود اتولّد قبل شهور واتفعّل الشهر ده بيبقى
 * صفه «منتهي» من يوم التفعيل ⇒ بعد التحديث الكود نفسه يترفض `code_already_used` برسالة
 * «محتاج كود جديد من المورّد» — وده بالحرف اللي العميل بيشتكي منه.
 *
 * القاعدة (المصحّحة): المنع بيتقرر من **المدة الحقيقية** — لحظة التفعيل المسجَّلة + مدة الكود
 * اللي التحقق رجّعها (`durationDays`) — مش من `expires_at` المخزَّن. الصفوف القديمة `expires_at`
 * فيها محسوب من تاريخ **إصدار** الكود، فمقارنته بالنهارده بتقول «انتهى» لكود لسه في أوله.
 * والمدة بتتحسب من `activated_at` اللي بيثبّتها writeVerifiedLicenseRow (COALESCE) فمفيش تجديد
 * بلا نهاية: كود سنوي اتفعّل من ٤٠٠ يوم بيترفض، وكود اتفعّل الشهر ده بيدخل.
 * نوع دائم (PERM) مالوش مدة ⇒ ما بيتمنعش.
 */
'use strict';

/**
 * @param {object} o
 *   storedRow:    صف الترخيص المخزَّن (activated/expiresAt/licenseCode/activatedAt/expiryBasis)
 *   incomingCode: الكود اللي العميل بيدخله
 *   durationDays: مدة الكود من التحقق نفسه (365 للسنة، 7/30 للمؤقت)
 *   nowMs:        الوقت الحالي بالمللي
 * @returns {{blocked:boolean, reason:string|null, migrateToActivation?:boolean, reanchoredExpiresAt?:string}}
 */
function reuseVerdict(o) {
  const opts = o || {};
  const row = opts.storedRow || null;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const clean = (s) => String(s || '').replace(/\s+/g, '');
  const storedCode = clean(row && row.licenseCode);
  const incomingCode = clean(opts.incomingCode);
  if (!row || !row.activated || !storedCode || !incomingCode) return { blocked: false, reason: null };
  if (storedCode !== incomingCode) return { blocked: false, reason: null };

  const storedMs = row.expiresAt ? Date.parse(String(row.expiresAt)) : NaN;
  const activatedMs = row.activatedAt ? Date.parse(String(row.activatedAt)) : NaN;
  const durationDays = Number(opts.durationDays);
  const basis = String(row.expiryBasis || 'issue').toLowerCase();
  const dayMs = 24 * 60 * 60 * 1000;
  const periodFromActivationMs = Number.isFinite(activatedMs) && Number.isFinite(durationDays) && durationDays > 0
    ? activatedMs + durationDays * dayMs
    : NaN;

  // (١) الصف اللي أساسه **'activation'** (اترحّل خلاص): الحاكم هو الانتهاء **المخزَّن** — هو نفسه
  // اللي الترحيل كتبه (التفعيل + المدة). إعادة الحساب من `activated_at` في كل تحقق كانت بتخلّي
  // صفاً منتهياً يرجع ساري، وترخيص مجاني بحجة «احسب من التفعيل». الترحيل مرة واحدة بس (تحت).
  if (basis === 'activation') {
    if (Number.isFinite(storedMs)) {
      return storedMs < nowMs
        ? { blocked: true, reason: 'code_already_used' }
        : { blocked: false, reason: null };
    }
    // صف بلا تاريخ مخزَّن (نادر): المرساة من التفعيل، ومافيش مرساة ⇒ ما نمنعش.
    if (Number.isFinite(periodFromActivationMs) && periodFromActivationMs < nowMs) return { blocked: true, reason: 'code_already_used' };
    return { blocked: false, reason: null };
  }

  // (٢) صف قديم انتهاؤه من **تاريخ الإصدار**: المخزَّن حاكم على الكود اللي مدته من الإصدار خلصت.
  if (!Number.isFinite(storedMs) || storedMs >= nowMs) return { blocked: false, reason: null };
  // لكن لو العميل فعّله مؤخراً والمدة من التفعيل لسه ما خلصتش، الصف ده ترحيل ناقص مش كود مستهلك:
  // يتقبل **مرة واحدة**، ويتكتب عليه أساس 'activation' بانتهاء محسوب من التفعيل.
  if (Number.isFinite(periodFromActivationMs) && periodFromActivationMs >= nowMs) {
    return { blocked: false, reason: null, migrateToActivation: true, reanchoredExpiresAt: new Date(periodFromActivationMs).toISOString() };
  }
  return { blocked: true, reason: 'code_already_used' };
}

module.exports = { reuseVerdict };
