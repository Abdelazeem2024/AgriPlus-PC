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
