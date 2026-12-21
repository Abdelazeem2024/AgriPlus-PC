/**
 * نص واحد لحالة «الحفظ متوقف» (بند 27 + قرار المالك 22:24 و22:31).
 *
 * الشاشة بتقرا الحالة من الحمولة (`license.canWrite`)، والحارس في طبقة البيانات بيرفض فعلاً.
 * المطلوب إن كل مدخل بيفتح شاشة كتابة يقول الحقيقة قبل ما صاحب المحل يكتب حرف: الحفظ متوقف،
 * والبيانات سليمة، والتصدير شغال، والخطوة اللي ترجّع الحفظ. مفيش «قراءة فقط» هنا — الصيغة
 * دي بتوعد بحرية قراءة بس، والمطلوب النص اللي بيقول الحفظ نفسه متوقف.
 */
export const SAVING_STOPPED_NOTICE =
  'الحفظ متوقف لحد ما تظبط الترخيص — البيانات سليمة ومقروءة، والتصدير والنسخة الاحتياطية شغالين من شاشة الإعدادات.';

export function savingStopped(license?: { canWrite?: boolean } | null): boolean {
  return !!license && license.canWrite === false;
}

/**
 * مؤشر الترخيص في الهيدر (tip34-ب٢).
 *
 * الترخيص السنوي كان بيسكت لآخر يوم، وبعدها الشغل بيقف من غير تحذير — فالعميل بيتصل بالبائع
 * غاضب. الدالة دي بترجّع نص الحالة ولونها وعدد الأيام الباقية، عشان الهيدر يقول قبلها.
 * عرض بس: مفيش أي تغيير في منطق الترخيص أو الحفظ.
 */
export interface LicenseExpiryNotice {
  /** نص قصير يتحط في الهيدر */
  label: string;
  tone: 'ok' | 'soon' | 'ended' | 'none';
  daysLeft: number | null;
}

export function licenseExpiryNotice(input: {
  type?: string | null;
  expiresAt?: string | null;
  now?: number;
  soonDays?: number;
}): LicenseExpiryNotice {
  const type = String(input?.type || '');
  const raw = input?.expiresAt;
  if (!raw) return { label: '', tone: 'none', daysLeft: null };
  const end = Date.parse(String(raw));
  if (!Number.isFinite(end)) return { label: '', tone: 'none', daysLeft: null };
  const now = Number.isFinite(input?.now) ? Number(input!.now) : Date.now();
  const soonDays = Number.isFinite(input?.soonDays) ? Number(input!.soonDays) : 14;
  const daysLeft = Math.ceil((end - now) / 86400000);
  const date = new Date(end);
  const ymd = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const kind = type === 'yearly' ? 'ترخيص سنوي' : type === 'temporary' ? 'تفعيل مؤقت' : 'ترخيص';
  if (daysLeft < 0) return { label: `${kind} انتهى في ${ymd} — فعّل بكود جديد`, tone: 'ended', daysLeft };
  if (daysLeft <= soonDays) return { label: `${kind} ينتهي في ${ymd} — متبقي ${daysLeft} يوم`, tone: 'soon', daysLeft };
  return { label: `${kind} ساري حتى ${ymd}`, tone: 'ok', daysLeft };
}

/**
 * قرار قفل بدء التشغيل (عيب لحظة الدفع — ١٣ ديسمبر).
 *
 * القفل بيتقرر مرة واحدة في عمر التشغيل، عشان البرنامج ما يقفلش في وش الموظف وهو بيكتب فاتورة.
 * لكن العميل اللي فتح البرنامج بعد انتهاء التجربة (شاشة قفل) وفعّل من الإعدادات كان لسه بيتقفل
 * على أي صفحة تانية لحد ما يقفل البرنامج ويفتحه — رغم إن النص بيقول له العكس. القرار هنا:
 * القفل ما بيبتديش أثناء التشغيل، والفتح بعد التفعيل بيحصل فوراً.
 */
export function nextStartupLockDecision(prev: boolean | null, locksWorkNow: boolean): boolean {
  if (prev === null) return locksWorkNow;
  if (prev === true && !locksWorkNow) return false;
  return prev;
}

/**
 * قفل التجربة النهائي: غير المفعّل يقفل فور وصوله لنهاية 30 يومًا، حتى لو كان
 * البرنامج مفتوحًا لحظة الانتهاء. كل الصفحات مقفولة ما عدا الإعدادات للتفعيل.
 */
export function trialExpiredLock(input: {
  activated?: boolean | null;
  licenseValid?: boolean | null;
  trialDaysLeft?: number | null;
}): boolean {
  return input?.activated !== true
    && input?.licenseValid !== true
    && !(Number(input?.trialDaysLeft) > 0);
}

export function licenseGateLocked(input: {
  startupLocked?: boolean | null;
  activated?: boolean | null;
  licenseValid?: boolean | null;
  trialDaysLeft?: number | null;
}): boolean {
  return input?.startupLocked === true || trialExpiredLock(input);
}

/** شريط «انتهت التجربة»: بيوصف اللي بيحصل فعلاً — الحفظ متوقف والبيانات محفوظة. */
export const TRIAL_ENDED_BAR_TEXT =
  'انتهت التجربة — الحفظ متوقف. بياناتك محفوظة ومش بتتمسح، والتفعيل من الإعدادات في أي وقت';

/** شرح التجربة في نافذة المساعدة: مطابق للسلوك (الحفظ يتوقف + شاشة تفعيل + البيانات محفوظة). */
export const TRIAL_HELP_TEXT =
  'بتجرّب البرنامج كامل ٣٠ يوماً من أول تشغيل. بعد الـ٣٠ يوم الحفظ بيتوقف، والصفحات بتفتح على شاشة تفعيل — بياناتك محفوظة ومش بتتمسح، والتفعيل متاح من الإعدادات في أي وقت.';

/** رسالة جاهزة للعميل يبعتها للبائع: اسم البرنامج + معرّف الجهاز، بلا أي جهة اتصال ثابتة. */
export function deviceIdMessage(appName: string, machineId: string): string {
  return `طلب تفعيل ${appName}\nمعرّف الجهاز (Machine ID): ${machineId}`;
}

/** شارة الترخيص الواحدة (1.7.45): مصدر واحد للرئيسية والهيدر حتى لا تختفي في حالة ولا تظهر 999 في أخرى. */
export interface LicenseBadge { show: boolean; kind: 'trial'|'expired'|'timed'|'none'; label: string; daysLeft: number | null }
export function licenseBadge(input: { activated?: boolean; type?: string | null; state?: string | null; licenseValid?: boolean; trialDaysLeft?: number; expiresAt?: string | null }): LicenseBadge {
  const type = String(input?.type || '').trim().toLowerCase();
  const state = String(input?.state || '').trim().toLowerCase();
  const days = Number.isFinite(input?.trialDaysLeft) ? Math.floor(Number(input.trialDaysLeft)) : 0;
  if (input?.activated && input?.licenseValid) {
    if (type === 'temporary') {
      const end = input.expiresAt ? Date.parse(String(input.expiresAt)) : NaN;
      const real = Number.isFinite(end) ? Math.max(0, Math.ceil((end - Date.now()) / 86400000)) : days;
      return real > 0 ? { show: true, kind: 'timed', label: `تفعيل مؤقت: متبقي ${real} يوم`, daysLeft: real }
                      : { show: true, kind: 'expired', label: 'انتهى التفعيل المؤقت — فعّل الآن', daysLeft: 0 };
    }
    return { show: false, kind: 'none', label: '', daysLeft: null }; // دائم/سنوي سارٍ: لا عدّاد تجريبي ولا 999
  }
  if (input?.activated && !input?.licenseValid) {
    // مهلة إعادة التفعيل/حالة غير محسومة ليست انتهاءً: لا نقول «انتهى» وترخيصه سارٍ.
    const end = input.expiresAt ? Date.parse(String(input.expiresAt)) : NaN;
    const notEnded = Number.isFinite(end) && end > Date.now();
    if (state === 'tampered') return { show: true, kind: 'expired', label: 'مشكلة في سلامة ملفات البرنامج — أعد التثبيت', daysLeft: 0 };
    if (notEnded || state === 'needs_reactivation' || state === 'unknown') {
      return { show: true, kind: 'expired', label: 'الترخيص يحتاج تأكيدًا على هذا الجهاز — افتح الإعدادات', daysLeft: notEnded ? Math.ceil((end - Date.now()) / 86400000) : null };
    }
    const label = type === 'temporary' ? 'انتهى التفعيل المؤقت — فعّل الآن'
      : type === 'yearly' ? 'انتهى الترخيص السنوي — فعّل الآن'
      : 'الترخيص غير مفعّل على هذا الجهاز — فعّل الآن';
    return { show: true, kind: 'expired', label, daysLeft: 0 };
  }
  if (days > 0) return { show: true, kind: 'trial', label: `متبقي ${days} يوم تجريبي`, daysLeft: days };
  return { show: true, kind: 'expired', label: 'انتهت الفترة التجريبية — فعّل الآن', daysLeft: 0 };
}
