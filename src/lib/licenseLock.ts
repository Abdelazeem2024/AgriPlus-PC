/**
 * قرار «هل نقفل الشاشات؟» — دالة نقية، مقاسة مباشرة.
 *
 * ١٢ ديسمبر (قارئ K): ترخيص **دائم** في `needs_reactivation` (عتاد اتغيّر أو ساعة رجعت) كان
 * بيتقفل بالكامل لأن `licenseValid=false` و`trialDaysLeft=0`، والرسالة على نفس الشاشة بتقول
 * «الكتابة مسموحة ١٤ يوماً». السنوي في نفس الحالة ما كانش بيتقفل ولا بيقول حاجة — سلوكين
 * لحالة واحدة. القاعدة: مهلة الـ١٤ يوم معناها الشغل شغال (`canWrite !== false`)، والقفل يرجع
 * لما الكتابة تتقفل فعلاً أو لما الترخيص يبقى expired.
 */
export type LicenseLockInput = {
  state?: string | null;
  canWrite?: boolean | null;
  licenseValid: boolean;
  trialDaysLeft: number;
  /** الصف مخزَّن مفعَّل (activated=1) — دليل إن المحل دفع، حتى لو الكود مش مخزَّن. */
  activated?: boolean | null;
};

export function licenseBlocksWork(input: LicenseLockInput): boolean {
  const state = input.state;
  return state === 'expired' || (state === 'needs_reactivation' && input.canWrite === false);
}

export function graceWritable(input: LicenseLockInput): boolean {
  return input.state === 'needs_reactivation' && input.canWrite !== false;
}

/**
 * ١٢ ديسمبر (قارئ J): عميل جاي من نسخة قديمة (v1.4.2) صفه `activated=1` بلا كود مخزَّن ⇒
 * `code_missing`/unknown. الشاشة كانت بتقفل عليه ويطلب كود جديد رغم إنه دافع. الصف المفعَّل
 * دليل دفع: ما بيقفلش الشاشة، والكتابة تفضل مسموحة.
 */
export function paidRowWithoutCode(input: LicenseLockInput): boolean {
  return input.activated === true && input.state === 'unknown' && input.canWrite !== false;
}

export function locksWorkNow(input: LicenseLockInput): boolean {
  const trialOver = !input.licenseValid && !(Number(input.trialDaysLeft) > 0);
  if (paidRowWithoutCode(input)) return false;
  return licenseBlocksWork(input) || (trialOver && !graceWritable(input));
}
