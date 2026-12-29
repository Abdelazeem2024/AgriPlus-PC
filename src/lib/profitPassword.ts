/**
 * كلمة سر الأرباح: القاعدة في مكان واحد.
 * قرار المالك (١٤ ديسمبر): **مفيش كلمة سر افتراضية**. أول فتح لصفحة الأرباح = تعيين إجباري
 * بكلمة يختارها المحل + تأكيد. الرقم القديم (1234) مابقاش يفتح أي حاجة، ولو كان مخزَّن من نسخة
 * قديمة بيُقرأ «لسه ما اتعيّنتش» وبيتطلب تعيين.
 *
 * الرقم موجود هنا **للترحيل فقط**: عشان نعرف إن المخزَّن هو الافتراضي القديم فنرفضه ونطلب تعيين.
 * ما بيتزرعش في قاعدة جديدة، وما بيفتحش أي صفحة، وما بيظهرش في أي نص موجّه للعميل.
 */
export const LEGACY_DEFAULT_PASSWORD = '1234';

/** أقل طول لكلمة سر الأرباح (نفس حد قاعدة البيانات). */
/** قرار المالك ٢٩ ديسمبر: الحد الأدنى ٤ خانات. الاستثناء الوحيد «1234» نفسها
 * (الافتراضية القديمة المعروفة) تفضل مرفوضة كتعيين جديد، وأي ٤ خانات غيرها مقبولة.
 * المخزَّن نصيًا «1234» = لسه ما اتعيّنتش، والمُعيَّنة صراحةً بتتخزن مُجزَّأة فتتميّز عنها. */
export const MIN_PROFIT_PASSWORD_LENGTH = 4;

export type ProfitPasswordState = {
  /** الكلمة المُدخلة بتفتح الأرباح */
  valid: boolean;
  /** المحل عيّن كلمة سر حقيقية (مش الافتراضية القديمة) */
  hasPassword: boolean;
  /** لازم تعيين كلمة سر قبل أي دخول */
  needsSetup: boolean;
  /** المخزَّن هو الافتراضي القديم — بيتعامل «ما اتعيّنش» */
  legacyDefault?: boolean;
};

/** المخزَّن نص الافتراضي القديم (غير مُجزَّأ) — الحالة القديمة اللي محتاجة ترحيل. */
export function isLegacyDefaultStored(stored: string | null | undefined): boolean {
  return String(stored === undefined || stored === null ? '' : stored).trim() === LEGACY_DEFAULT_PASSWORD;
}

/** كلمة المرور الجديدة مقبولة شكلاً؟ (الرسالة للعرض، والرفض بيتقال صريح) */
export function validateNewProfitPassword(
  password: string,
  confirm?: string
): { ok: boolean; message?: string } {
  const value = String(password === undefined || password === null ? '' : password);
  if (value.length < MIN_PROFIT_PASSWORD_LENGTH) {
    return { ok: false, message: `كلمة المرور يجب أن تكون ${MIN_PROFIT_PASSWORD_LENGTH} أحرف على الأقل` };
  }
  if (value === LEGACY_DEFAULT_PASSWORD) {
    return { ok: false, message: 'كلمة المرور دي هي الافتراضية القديمة — اختر كلمة تانية' };
  }
  if (confirm !== undefined && value !== String(confirm)) {
    return { ok: false, message: 'كلمتا المرور غير متطابقتين' };
  }
  return { ok: true };
}

/**
 * فحص كلمة السر ضد المخزَّن (بدون تجزئة — التجزئة بتتحسم في العملية الرئيسية).
 * مفيش مخزَّن أو المخزَّن هو الافتراضي القديم ⇒ `needsSetup`، ومفيش كلمة بتفتح.
 */
export function checkProfitPassword(
  password: string,
  stored: string | null | undefined
): ProfitPasswordState {
  const value = String(password === undefined || password === null ? '' : password);
  const saved = String(stored === undefined || stored === null ? '' : stored);
  if (!saved.trim()) {
    return { valid: false, hasPassword: false, needsSetup: true };
  }
  if (isLegacyDefaultStored(saved)) {
    return { valid: false, hasPassword: false, needsSetup: true, legacyDefault: true };
  }
  // الكود المخزَّن ممكن يكون مُجزَّأ (scrypt) — المقارنة النصية مش بتحسمه، والمسار الآمن بيحسمه.
  if (/^scrypt:/.test(saved)) return { valid: false, hasPassword: true, needsSetup: false };
  return { valid: value === saved, hasPassword: true, needsSetup: false };
}
