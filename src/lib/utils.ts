import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * دالة الفلوس الواحدة للبرنامج كله — شاشة وورق.
 * القاعدة (حكم المالك، 11 ديسمبر): أرقام لاتينية في كل مكان، فاصل آلاف `,`، منزلتين دايماً،
 * العملة بعد الرقم بمسافة، والسالب بعلامة في الأول. السبب مش الشكل: الأرقام العربية-هندية
 * فئتها bidi هي AN، فبتترتب في سياق عربي بطريقة بتخلّي علامة السالب تطلع في آخر الرقم.
 * العلامة `\u200E` قبل السالب بتخلّي المقطع يتعرض LTR، ومتقاسة على السطحين.
 */
// البند 43: منشئ واحد على مستوى الوحدة — مش منشئ لكل خلية. إنشاء `Intl.NumberFormat` غالي،
// والدالة دي بتتنادى لكل رقم في كل جدول وكل ورقة (مقيس: ٢٠٠٠ منشئ لـ٢٠٠٠ خلية قبل التعديل).
const MONEY_FMT = new Intl.NumberFormat('en-US', {
  style: 'decimal',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

// عملة المحل الحالية — بتتظبط من إعدادات المحل (Layout) مرة، وكل مبلغ بلا عملة صريحة
// بيقراها من هنا بدل الافتراضي، فمحل عملته «ر.س» ما يشوفش «ج.م» في أي سطح.
let currentShopCurrency = 'ج.م';
export function setCurrentShopCurrency(currency?: string | null): void {
  const c = typeof currency === 'string' ? currency.trim() : '';
  currentShopCurrency = c || 'ج.م';
}
export function getCurrentShopCurrency(): string { return currentShopCurrency; }

export function formatMoney(amount: number | null | undefined, currency?: string): string {
  if (currency === undefined) currency = currentShopCurrency;
  // `Number(null) === 0` — فـ`null` كان بيطبع «0.00 ج.م» ويقول للمحاسب إن المجهول صفر معروف.
  // الغياب (null/undefined) مجهول زي NaN بالظبط، والصفر الحقيقي (0) يفضل صفر.
  if (amount === null || amount === undefined) {
    if (typeof process !== 'undefined' && process.env && process.env.NODE_ENV !== 'production') {
      console.error('formatMoney: قيمة غائبة', amount);
    }
    return 'غير معروف';
  }
  const value = Number(amount);
  if (!Number.isFinite(value)) {
    // رقم مش مقدرش أحسبه ما يتحوّلش لصفر: صفر على ورقة محاسب كدبة، والمحاسب بيبني عليه.
    // الاسم المعتمد في البرنامج للمجهول هو «غير معروف»، والخطأ بيبان للمطوّر في وضع التطوير.
    if (typeof process !== 'undefined' && process.env && process.env.NODE_ENV !== 'production') {
      console.error('formatMoney: قيمة غير صالحة', amount);
    }
    return 'غير معروف';
  }
  const safe = value;
  const abs = MONEY_FMT.format(Math.abs(safe));
  return (safe < -0.005 ? '\u200E-' : '') + abs + ' ' + currency;
}

/**
 * عملة المحل من إعداداته — و«ج.م» لو مش متسجلة أو فاضية.
 * السبب: شاشة الفاتورة كانت بتطبع «ج.م» بإيدها، فمحل عملته «ر.س» كان يشوف رمزين مختلفين
 * على نفس الشاشة (الجدول «ج.م» والحوار «ر.س»). والقاعدة: **ممنوع مبلغ يتطبع بلا رمز**،
 * فالفراغ بيرجع للافتراضي بدل ما يسيب الرقم عريان.
 */
export function shopCurrency(settings?: { currency?: string } | null): string {
  const c = typeof settings?.currency === 'string' ? settings.currency.trim() : '';
  return c || 'ج.م';
}

/** الاسم القديم — نفس الدالة الواحدة، مفيش فورماتر تاني */
export const formatCurrency = formatMoney;

// نفس عيب البند 43 بالحرف: `Intl.DateTimeFormat` جوّه الدالة = منشئ لكل خلية تاريخ.
const DATE_FMT = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  year: 'numeric',
  month: 'short',
  day: 'numeric'
});
const DATE_TIME_FMT = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
});

/**
 * تواريخ المستندات مخزَّنة `YYYY-MM-DD` — يعني **يوم محلي**، مش لحظة زمنية.
 * `new Date('2026-12-01')` بتتقري منتصف ليل UTC، فأي جهاز غرب UTC بيعرض «30 نوفمبر».
 * في مصر الرقم بيطلع صح، فالعيب مش بيتشاف عندنا — وبيظهر على ورقة بتتسلّم لعميل.
 */
const BARE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDocumentDate(value: string): Date {
  const m = BARE_DATE.exec(value.trim());
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(value);
}

/**
 * ١٢ ديسمبر (قارئ F): تاريخ فاضي أو تالف كان بيرمي `RangeError` من `Intl.format`، و`ErrorBoundary`
 * بيستبدل البرنامج كله بشاشة «حدث خطأ في الواجهة» — يعني سطر واحد بتاريخ فاضي بيقفل المحل.
 * العرض بقى يرجّع «—» بدل ما يرمي؛ والمنع الحقيقي عند الحفظ (الشاشات بترفض التاريخ الفاضي).
 */
function safeDate(date: string | Date): Date | null {
  if (date == null) return null;
  if (typeof date === 'string' && !date.trim()) return null;
  const d = typeof date === 'string' ? parseDocumentDate(date) : date;
  return d instanceof Date && Number.isFinite(d.getTime()) ? d : null;
}

export function formatDate(date: string | Date): string {
  const d = safeDate(date);
  return d ? DATE_FMT.format(d) : '—';
}

export function formatDateTime(date: string | Date): string {
  const d = safeDate(date);
  return d ? DATE_TIME_FMT.format(d) : '—';
}

export function generateId(): string {
  return crypto.randomUUID();
}

export function generateInvoiceNumber(): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  const d = now.getDate().toString().padStart(2, '0');
  const r = Math.floor(Math.random() * 9000 + 1000);
  return `INV-${y}${m}${d}-${r}`;
}

/**
 * PDF16 (١٦): الاحتياطي المحلي (متصفح/قاعدة ما ردّتش برقم) كان رقماً عشوائياً —
 * فواتير اليوم تطلع بلا ترتيب وممكن تصطدم وتتولّد من جديد. نفس قاعدة القاعدة
 * (`nextInvoiceNumberFromTable`): أعلى لاحقة رقمية مخزَّنة + ١، بنفس بادئة
 * اليوم وبأربع خانات، وأرقام الموبايل (MOB-) بعدّادها المنفصل لا ترفع العدّاد.
 */
export function nextLocalInvoiceNumber(
  existing: Array<{ number?: unknown } | string> = [],
  now = new Date()
): string {
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const prefix = `INV-${y}${m}${d}-`;
  const taken = new Set<string>();
  let max = 0;
  for (const row of existing || []) {
    const number = String(typeof row === 'string' ? row : (row && row.number) || '').trim();
    if (!number) continue;
    taken.add(number);
    if (/^MOB-/i.test(number)) continue;
    const suffix = Number(number.split('-').pop());
    if (Number.isFinite(suffix) && suffix > max) max = suffix;
  }
  let seq = max + 1;
  let candidate = `${prefix}${String(seq).padStart(4, '0')}`;
  while (taken.has(candidate)) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

export const PRODUCT_CATEGORIES: Record<string, string> = {
  insecticide: 'مبيد حشري',
  fungicide: 'مبيد فطري',
  herbicide: 'مبيد حشائش',
  fertilizer: 'سماد',
  growth_regulator: 'منظم نمو',
  micronutrients: 'عناصر صغرى',
  foliar_nutrition: 'تغذية ورقية'
};

/** يوحّد أشكال الحروف العربية (الألف، التاء المربوطة، الياء، الهمزات) للبحث والمطابقة */
const normalizeCache = new Map<string, string>();
export function normalizeArabic(text: string): string {
  const raw = text || '';
  const hit = normalizeCache.get(raw);
  if (hit !== undefined) return hit;
  const out = raw
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[أإآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىي]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (normalizeCache.size > 20000) normalizeCache.clear();
  normalizeCache.set(raw, out);
  return out;
}

export function includesArabic(haystack: string | undefined | null, needle: string): boolean {
  if (!needle.trim()) return true;
  const hay = normalizeArabic(haystack || '');
  const tokens = normalizeArabic(needle).split(' ').filter(Boolean);
  // M23: كل كلمات البحث موجودة بأي ترتيب.
  return tokens.every((t) => hay.includes(t));
}

/** تاريخ اليوم بصيغة YYYY-MM-DD حسب التوقيت المحلي للجهاز */
/**
 * تاريخ الفاتورة **وقت الحفظ** — مش وقت ما الشاشة اتفتحت.
 *
 * المقيس على جهاز المالك (١١ ديسمبر ١١:١١ م، القاهرة): رقم الفاتورة `INV-261211-9921` وتاريخها
 * «10 ديسمبر 2026». الرقم بيتولّد وقت الحفظ، والتاريخ بيتقرا مرة واحدة وقت فتح الشاشة
 * (`useState(todayLocalDate())`). فلو الفاتورة اتفتحت قبل نص الليل واتحفظت بعده — أو البرنامج
 * فاضل مفتوح يوم — التاريخ بيفضل يوم فات، والرقم بيقول اليوم الصح.
 *
 * القاعدة: لو الموظف ما لمسش خانة التاريخ، التاريخ هو يوم الحفظ. لو لمسها، اللي كتبه هو الحاكم.
 */
export function invoiceDateOnSave(typed: string, edited: boolean, now: Date = new Date()): string {
  if (edited) return typed;
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayLocalDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * TX-05: يوم العملية المحلي من طابع زمني مخزَّن (UTC ISO).
 *
 * سجل التدقيق بيتخزّن `new Date().toISOString()` أي UTC، لكن المحل بيقرأ أيامه بتوقيت جهازه.
 * عملية 01:30 بتوقيت القاهرة يوم 11 ديسمبر بتتخزن `2026-12-10T23:30:00.000Z`، و`.slice(0,10)`
 * كانت بتقراها «10 ديسمبر» فتختفي من فلتر 11→11 (صفر صفوف). نفس المفتاح المحلي هنا هو اللي
 * الفلتر والتجميع بيستخدموه، فالرقم اللي بيتعرض هو اليوم اللي حصلت فيه العملية فعلاً.
 */
export function localDateKey(value: string | undefined | null): string {
  const raw = String(value || '');
  if (!raw) return '';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw.slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** سطور التدقيق اللي يومها المحلي داخل النطاق — نفس مفتاح `localDateKey` المستخدم في العرض. */
export function auditLogInRange(
  log: { timestamp?: string },
  fromDate?: string,
  toDate?: string
): boolean {
  const day = localDateKey(log && log.timestamp);
  if (!day) return true;
  if (fromDate && day < fromDate) return false;
  if (toDate && day > toDate) return false;
  return true;
}

/** صياغة عربية سليمة للأيام المتبقية في العداد التنازلي */
/**
 * صياغة العدد بالعربية: 1 مفرد، 2 مثنى، 3-10 جمع، 11 وأكثر مفرد منصوب.
 * ترجع العبارة كاملة بالعدد بتاعها: «سطر واحد»، «سطران»، «5 سطور»، «11 سطراً».
 * كل عدد بيتكتب على ورقة أو شاشة بيمر من هنا — صياغة العدد في نص مباشر بتطلع ركيكة.
 */
export function arabicCountPhrase(
  n: number,
  forms: { one: string; two: string; few: string; many: string }
): string {
  const value = Math.abs(Math.trunc(Number(n) || 0));
  const rest = value % 100;
  if (value === 1) return forms.one;
  if (value === 2) return forms.two;
  if (rest >= 3 && rest <= 10) return `${value} ${forms.few}`;
  return `${value} ${forms.many}`;
}

export function formatRemainingDaysAr(days: number): string {
  const n = Math.max(0, Math.floor(days));
  if (n === 0) return '0 يوم';
  return arabicCountPhrase(n, { one: 'يوم واحد', two: 'يومان', few: 'أيام', many: 'يوماً' });
}

/**
 * AG-P2-M84 (قرار المالك، ١٢ ديسمبر): تقريب المال — **قاعدة واحدة، متماثلة حول الصفر**.
 *
 * `Math.round` بيقرّب النصف ناحية +∞، فالسالب كان بيتقرّب ناحية الصفر: −1.005 → −1 و−2.675 → −2.67،
 * بينما الموجب 1.005 → 1.01 و2.675 → 2.68. نفس الرقم بيتقرّب في اتجاهين حسب إشارته — فالمرتجع
 * والخصم والتسوية بالسالب بيفرقوا عن الموجب، والفرق بيظهر في الأرباح والكشوف.
 *
 * القانون: نصف بعيد عن الصفر. والتصحيح `EPSILON` مش زينة: 1.005×100 = 100.49999999999999 في
 * الفاصلة العائمة، فبلا تصحيح «النصف» نفسه بيتقرّب لتحت.
 *
 * ودي **الدالة الوحيدة** للتقريب: `roundMoneyValue` و`roundRateValue` و`roundRate` و`toPi` و
 * `round2` في الشجرة كلها بتقرا منها — رقم واحد ما ينفعش يتقرّب بقاعدتين.
 */
export function roundTo(value: number, decimals: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** decimals;
  const scaled = Math.abs(num) * factor;
  const bumped = scaled + scaled * Number.EPSILON * 8;
  const rounded = Math.round(bumped) / factor;
  return num < 0 ? -rounded : rounded;
}

/** تقريب المبالغ المالية لمنزلتين عشريتين لمنع تراكم أخطاء الفاصلة العائمة */
export function roundMoney(n: number): number {
  return roundTo(n, 2);
}

/** تقريب معدَّل الوحدة (سعر/تكلفة): أربع خانات عشرية، بنفس قاعدة المال */
export function roundRate4(n: number): number {
  return roundTo(n, 4);
}

/**
 * تليفون للطبع والعرض: مجموعات الأرقام المفرودة بمسافات بتترتب من الشمال لليمين جوه سياق عربي،
 * فـ«0100 000 0000» بتطلع «0000 000 0100». العزل هنا بيحل العيب في كل سطح مرة واحدة،
 * مش في الهيدر بس — نفس الدالة للشاشة وللورق.
 */
export function formatPhone(phone: string | null | undefined): string {
  const raw = String(phone ?? '').trim();
  if (!raw) return '';
  // مسافة غير فاصلة (NBSP) بين المجموعات: بتمنع ترتيب المجموعات بالمقلوب في سياق عربي،
  // ومن غير أي محرف تحكّم — LRI/PDI كانوا بيطلعوا علامة ظاهرة على الورق («|» و«]»)
  // لأن خط الطباعة مافيهوش حرف ليهم.
  return raw.replace(/\s+/g, '\u00A0');
}
