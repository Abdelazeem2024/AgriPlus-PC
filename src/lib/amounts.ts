import { formatMoney, roundMoney, roundRate4 } from './utils';
/**
 * AG-P2-4: قراءة المبالغ كما تُكتب فعلاً في المحل.
 *
 * سبب الملف: قيمة مبلغ قد تصل نصاً (من استيراد JSON قديم، أو من نسخة احتياطية كُتبت بأرقام عربية،
 * أو من إدخال فيه فاصلة آلاف)، فيُجمع النص كنص: "1500" + "900" = "1500900"، فتتضخم المبيعات والأرباح
 * بلا أي رسالة. كل جمع مبلغ في البرنامج يمر من هنا بدل أن يفترض أن القيمة رقم.
 */

const ARABIC_INDIC = /[\u0660-\u0669]/g;
const EXTENDED_ARABIC_INDIC = /[\u06F0-\u06F9]/g;

/** يحوّل الأرقام العربية/الفارسية إلى أرقام لاتينية ويزيل فواصل الآلاف والمسافات */
function toLatinDigits(raw: string): string {
  return raw
    .replace(ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.') // الفاصلة العشرية العربية
    .replace(/[\u066C\u060C,\u00A0\u202F\u2009]/g, '');
}

/**
 * مبلغ رقمي من أي قيمة قادمة من القاعدة أو من ملف.
 * غير المقروء يُعيد صفراً؛ استخدم isAmountUnreadable لمعرفة أن القيمة لم تُقرأ بدل أن تُحسب صفراً بصمت.
 */
export function toAmount(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  const parsed = parseAmount(value);
  return parsed.value === null ? 0 : parsed.value;
}

/** هل القيمة نص غير فارغ بلا أي رقم فيه (مثل «غير محدد»)؟ تُقرأ صفراً لكنها ليست صفراً حقيقياً */
/**
 * AG-P2: نص الخانة لمبلغ مخزَّن. النص غير المقروء يُعرض كما هو بين علامتي تنصيص بدل «ليس رقمًا»،
 * لأن نص المتجر هو الشيء الوحيد الذي يدل صاحبه على الحقل الذي يحتاج تصحيحاً.
 */
export function moneyCellText(value: unknown, currency?: string): string {
  // رقم مش صالح (NaN/Infinity) مش «نص مخزَّن غير مقروء» — ده حساب ما تمّش، واسمه «غير معروف»
  if (typeof value === 'number' && !Number.isFinite(value)) return formatMoney(value, currency);
  if (isAmountUnreadable(value)) return '«' + String(value) + '»';
  const n = toAmount(value);
  // التنسيق من الدالة الواحدة، والحكم (غير المقروء بين علامتين) بيفضل هنا
  return formatMoney(n, currency);
}

export function isAmountUnreadable(value: unknown): boolean {
  if (value == null) return false;
  const parsed = parseAmount(value);
  return parsed.value === null;
}

/**
 * tip30: خلية مبلغ **غائبة** (NULL في القاعدة) مش صفر. `isAmountUnreadable` بترجّع false
 * للغياب عن قصد (بتقيس النص اللي فشل في القراءة)، فالمستدعي اللي بيسأل «هل الرقم ده مقروء؟»
 * لازم يسأل الاتنين. القياس: مرتجع ٣٠٠ إجماليه NULL كان بيخصم **صفر** من الأرباح بلا سطر
 * ولا تحذير — قيمة المرتجعات ٠٫٠٠ وصافي الربح ٩٠٠ بدل ٦٠٠.
 */
export function isAmountMissing(value: unknown): boolean {
  return value === null || value === undefined;
}

/**
 * أكبر رقم مكتوب صراحةً في النص، بعد توحيد الأرقام وإزالة فواصل الآلاف.
 * القاعدة (قرار المالك): الناتج لا يجوز أن يكبر على أكبر رقم في النص — "150-200" ليست −150200.
 */
function largestNumberInText(latin: string): number {
  let max = 0;
  for (const token of latin.split(/[^0-9.]+/)) {
    if (!/\d/.test(token)) continue;
    const normalized = token.split('.').length > 2 ? token.replace(/\./g, '') : token;
    const value = Number(normalized);
    if (Number.isFinite(value)) max = Math.max(max, Math.abs(value));
  }
  return max;
}

export interface ParsedAmount {
  /** الرقم المقروء، أو null إذا كان النص ليس مبلغاً صريحاً */
  value: number | null;
  /** النص كما وصل، يُسجَّل بدل اختراع رقم */
  raw: string;
}

/** قراءة صريحة: تعرف الفرق بين مبلغ ونص لا يُقرأ */
export function parseAmount(input: unknown): ParsedAmount {
  const raw = input === null || input === undefined ? '' : String(input);
  if (typeof input === 'number') {
    return { value: Number.isFinite(input) ? input : null, raw };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { value: 0, raw };
  // عالي ١٣ (تحقق 1.7.67): عائلة الأقواس/الإشارة الملتبسة لا تُقرأ
  // بتجريد حروفها — «1000-» (إشارة RTL في الآخر) و«−1000» و«-(1000)»
  // و«+(1000)» كانت تخرج +1000 في الرصيد. غير مقروءة ومسمّاة،
  // والقوسان وحدهما حول الرقم «(1500)» يبقيان سالباً مخزَّناً قديماً.
  // تحقق لاحق ١٣: الإشارة مع عملة/حروف أو في آخر النص أو بعد العملة
  // («-1000 ج.م» و«1000 -» و«1000 ج.م-» و«ج.م -1000») كانت تُجرَّد
  // حروفها فتخرج +1000. الحكم واحد: إشارة لا تُقرأ إلا ملتصقة أول رقم
  // صريح وحده («-1000»)؛ غير ذلك غير مقروءة ومسمّاة، لا موجب مخترع.
  // «1000 ج.م» بلا إشارة تبقى موجبة كما كانت، و«(1000)» سالب مخزَّن.
  const plainSigned = /^[+-]?(?:[\d\u0660-\u0669\u06F0-\u06F9][\d.,\u066B\u066C\u0660-\u0669\u06F0-\u06F9]*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed);
  if (/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C\u2212\u2010-\u2015\uFE58\uFE63\uFF0D]/.test(trimmed)
    || (/[+-]/.test(trimmed) && !plainSigned)
    || (/[()（）]/.test(trimmed) && !/^\([^()（）]*\)$/.test(trimmed))) {
    return { value: null, raw };
  }
  // د٢ (حكم المالك): قانون الشكل واحد مع readRate، والغامض يرجع null — ما بيخمّنش.
  // القوسان «(1500)» يعني سالب في المحاسبة، فبيتشالوا قبل القراءة ويرجعوا إشارة.
  const paren = /^\((.*)\)$/.test(trimmed);
  const body = paren ? trimmed.slice(1, -1).trim() : trimmed;
  // إشارة صريحة جوه القوسين التباس: «(-150)» مش +150 و«(+150)» مش -150 — غير مقروءة.
  if (paren && (/^[+-]/.test(body) || body === '')) return { value: null, raw };
  // قارئ القيمة المخزَّنة. الحكم مكتوب فوق بعشرين سطر (د٢): الغموض بيرجع `null`، ما بيخمّنش —
  // فـ`1.500` (نقطة + تلات أرقام) غامضة بين 1.5 و1500 وبترجع null، والرسالة بتعرض القراءتين
  // وتسأل. الفاصلة الآلاف صريحة في المال — readMoney('1,500') = 1500 — عشان المحل يعبّر عن
  // ١٥٠٠ بلا لبس، فمفيش غموض عند الفاصلة.
  const pick = (text: string): number | null => {
    const many = /^-?\d{1,3}(?:\.\d{3}){2,}$/.exec(text);
    if (many) return Number(text.replace(/\./g, ''));
    const r = readRate(text);
    if (r.ok && !r.ambiguous) return r.value;
    if (r.ok && r.ambiguous && /,/.test(text)) return Math.max(...r.ambiguous);
    return null;
  };
  let picked = pick(body);
  if (picked === null) {
    // نص فيه عملة وحروف («900 ج.م»): الرقم الواحد اللي جواه يتقري. حارس «الاختراع» تحت بيمنع لصق رقمين.
    const stripped = body.replace(/[^\d.,\-\u066B\u066C]/g, '').replace(/^[.,\-]+|[.,\-]+$/g, '');
    if (stripped && stripped !== body) picked = pick(stripped);
  }
  if (picked === null) return { value: null, raw };
  const signed = paren ? -picked : picked;
  const largest = largestNumberInText(toLatinDigits(body));
  // الناتج أكبر من أي رقم مكتوب في النص = اختراع رقم (شرطة، أو لصق أرقام)
  if (Math.abs(signed) > largest + 1e-9) return { value: null, raw };
  return { value: signed, raw };
}

/** مجموع مبالغ من صفوف، مع قراءة كل قيمة كرقم قبل الجمع */
export function sumAmounts<T>(rows: readonly T[] | undefined | null, pick: (row: T) => unknown): number {
  if (!rows || rows.length === 0) return 0;
  let total = 0;
  for (const row of rows) total += toAmount(pick(row));
  return total;
}

/**
 * AG-P2-D3b: المبلغ الغامض لا يُقرأ بصمت.
 *
 * «1.500» تحتمل 1.5 وتحتمل 1500، و«1.234» تحتمل 1.23 وتحتمل 1234. البرنامج كان يقرأها 1.5 ويمضي.
 * القاعدة (قرار المالك 10 ديسمبر): النقد حتى قرشين؛ ما زاد على قرشين أو جاء بشكل رقم-نقطة-ثلاثة
 * أرقام يُرفض عند الإدخال بقراءتيه، ويُوقف عند الاستيراد في قائمة مراجعة للمالك — ولا يُكتب شيء.
 */
export interface MoneyRead {
  ok: boolean;
  /** القيمة المقرَّبة إلى قرشين عندما تكون القراءة واضحة. `null` لما `ok:false` — مش صفر */
  value: number | null;
  raw: string;
  /** القراءتان المحتملتان عندما يكون الشكل غامضاً */
  ambiguous?: [number, number];
  /** سبب الرفض حين لا يُقرأ النص أصلاً (مسافة جوه الرقم، فواصل آلاف مش مظبوطة…) */
  reason?: RateReadReason;
}

/** تقريب مرة واحدة إلى قرشين */
export function roundMoneyValue(value: number): number {
  // AG-P2-M84: قاعدة واحدة للتقريب — `roundMoney` في utils (نصف بعيد عن الصفر).
  return roundMoney(value);
}

export function readMoney(raw: unknown): MoneyRead {
  // رقم فعلي ليس غامضاً؛ الغموض في النص («1.500») لا في 1.005.
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { ok: true, value: roundMoneyValue(raw), raw: String(raw) } : { ok: false, value: null, raw: String(raw) };
  }
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  if (text === '') return { ok: true, value: 0, raw: text };
  // م8: قانون الشكل واحد (readRate) — «1.500,50» = 1500.50 في المال زي المعدَّل، مش 1.5.
  const r = readRate(text);
  if (r.ambiguous) {
    // المال: فاصلة الآلاف صريحة — «1,500» = 1500 بلا سؤال (زي القانون القديم وزي readMoney قبل ١ و٢).
    // الغموض الباقي في المال = نقطة + تلات أرقام («1.500»)، وده اللي بيتسأل عنه.
    if (/^-?\d{1,3}(?:,\d{3})+$/.test(text)) {
      const big = Math.abs(r.ambiguous[0]) >= Math.abs(r.ambiguous[1]) ? r.ambiguous[0] : r.ambiguous[1];
      return { ok: true, value: roundMoneyValue(big), raw: r.raw };
    }
    return { ok: false, value: null, raw: r.raw, reason: r.reason, ambiguous: [roundMoneyValue(r.ambiguous[0]), roundMoneyValue(r.ambiguous[1])] };
  }
  if (!r.ok || r.value === null) return { ok: false, value: null, raw: r.raw, reason: r.reason };
  // د١ (حكم المالك): المال حتى قرشين — نص بأكتر من خانتين مرفوض، لا يُقرَّب بصامت (1.0055 ≠ 1.01).
  if (r.decimals > 2) return { ok: false, value: null, raw: r.raw, reason: 'decimals' };
  return { ok: true, value: roundMoneyValue(r.value), raw: r.raw };
}

/**
 * القيمة بعد حارس: للمسارات اللي فحصت `ok` قبلها. بترمي بدل ما ترجّع صفر —
 * عشان أي مسار جديد ينسى الحارس يفشل بصوت، مش يكتب صفر معلوم.
 */
/**
 * tip31 — الحارس بيرجّع **رفضاً مسمّى** مش `throw`، ومش `null`:
 * `null` بيموت في أول عملية حسابية (`null * كمية = 0`)، والرمي بيمنع المستدعي من إنه يسمّي السبب
 * ويخلّي كل مستدعي غير جاهز للرفض. النتيجة بنوع بتجبر كل مستدعي يبص قبل ما يستخدم القيمة.
 */
export type GuardedMoney =
  | { ok: true; value: number }
  | { ok: false; reason: 'unreadable'; raw: string; label: string; message: string };

export function moneyAfterGuard(read: MoneyRead, what = ''): GuardedMoney {
  if (!read.ok || read.value === null) {
    const label = what ? ': ' + what : '';
    return { ok: false, reason: 'unreadable', raw: String(read.raw ?? ''), label, message: `قراءة غير مقروءة بعد الحارس${label} — «${read.raw}»` };
  }
  return { ok: true, value: read.value };
}

/** تقريب معدَّل الوحدة (سعر أو تكلفة): أربع خانات عشرية */
export function roundRateValue(value: number): number {
  // AG-P2-M84: نفس قاعدة المال، أربع خانات.
  return roundRate4(Number(value));
}

/**
 * قراءة معدَّل وحدة: مثل readMoney في كشف الغموض، لكنها تحفظ أربع خانات لا قرشين —
 * تكلفة الوحدة 1.0055 تبقى 1.0055، والنص «1.500» يبقى غامضاً بقراءتيه.
 */
/**
 * اللي بيروح للمتجر من خانة على القارئ: القراية الناجحة بتروح **رقم**، والفاشلة بتروح نصها
 * الخام (عشان حارس المتجر يسمّي السبب بدل ما يستلم رقم مخمَّن)، والفراغ بيفضل فاضي — حكمه في
 * المتجر («الفراغ لا يُحفظ صفراً»)، وما بنحوّلهوش صفر هنا.
 *
 * مراجعة صاحب المحل (١١ ديسمبر): الترتيب المعكوس (`raw ?? value`) كان بيخلّي النص الخام يغلب
 * على قراية سليمة. «1,5» في سعر الشراء: الشاشة قارياها ١٫٥، والنص «1,5» وصل المتجر، و`num()`
 * اللي بتشيل الفاصلة كتبتها ١٥.٠٠ — عشرة أضعاف بصامت. الغرض من الخام إن **الغامض** يوصل
 * للحارس، مش إن السليم يتبهدل.
 */
export function storeValue(
  read: { ok: boolean; value: number | null },
  raw: string | null,
  mirror: number
): number | string {
  const text = (raw ?? String(mirror)).trim();
  if (text === '') return raw ?? mirror;
  return read.ok && read.value !== null ? read.value : raw ?? mirror;
}

export function readUnitRate(raw: unknown): MoneyRead {
  // قانون واحد للأرقام (حكم المالك، 10 ديسمبر): خانة السعر مالهاش قانون تاني — «1,200» غامضة هنا
  // كمان، و«2,5» بتتقري 2.5 مش 25. الغامض بيوقف ويسأل؛ الرقم الغلط بيمشي ويتباع بيه.
  const r = readRate(raw);
  const ambiguous = r.ambiguous
    ? { ambiguous: [roundRateValue(r.ambiguous[0]), roundRateValue(r.ambiguous[1])] as [number, number] }
    : {};
  if (!r.ok || r.ambiguous || r.value === null) return { ok: false, value: null, raw: r.raw, ...ambiguous, ...(r.ok ? {} : { reason: r.reason }) };
  return { ok: true, value: roundRateValue(r.value), raw: r.raw };
}

/**
 * AG-P2-tip25-ب: نص الرفض حين لا يكون النص مبلغاً أصلاً — لا قراءتان، بل لا رقم.
 * يسمّي الحقل والنص المخزَّن، لأن نص المحل هو دليله الوحيد على الخانة التي تحتاج تصحيحاً.
 */
export function unreadableMoneyMessage(label: string, raw: string): string {
  return `${label}: «${raw}» غير مقروء كمبلغ — صحّحه أو اكتب 0 بنفسك. لم يُحفظ شيء.`;
}

/** نص الرفض: يعرض القراءتين ويسأل، بلا معرّفات داخلية */
export function ambiguousMoneyMessage(raw: string, readings: [number, number]): string {
  const show = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `المبلغ «${raw}» يحتمل قراءتين: ${show(readings[0])} أو ${show(readings[1])} — أيّهما تقصد؟ اكتبه بوضوح (حتى قرشين) ولن يُحفظ شيء قبل أن تحدّده.`;
}

/** القراءتان بصيغة معدَّل: أربع خانات — «1.005 أو 1,005»، لا «1.01 أو 1,005» */
export function formatRateReadings(readings: [number, number]): string {
  const show = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return `${show(readings[0])} أو ${show(readings[1])}`;
}

/** نص الرفض لمعدَّل غير مقروء: يسمّي الحقل والنص والسبب، ولا يقول «اكتب 0» — الصفر نفسه مرفوض في المعدَّل */
export function unreadableRateMessage(label: string, raw: string, reason?: RateReadReason): string {
  const why = reason === 'spaced'
    ? 'فيه مسافة جوه الرقم — ده رقمين مش رقم واحد'
    : reason === 'grouping'
      ? 'فواصل الآلاف فيه مش مظبوطة — سيبه من غير فواصل، أو حط فاصلة كل ٣ أرقام'
      : reason === 'trailing'
        ? 'آخره فاصلة من غير أرقام'
        : 'مش رقم واحد';
  return `${label}: «${raw}» غير مقروء كمعدّل — ${why}. صحّحه (المعدَّل حتى أربع خانات عشرية) ولم يُحفظ شيء.`;
}

/** نص الرفض لمعدَّل وحدة: نفس قانون التسمية، وقراءتان بأربع خانات لا بقرشين */
/**
 * رسالة رفض السالب في خانة معدَّل: بتسمّي الخانة والنص، وتقول إن الكتابة اتوقفت.
 * (قرار ١١ ديسمبر: السالب في الحد الأدنى يترفض بصوت، مش يتقصّ بصمت.)
 */
export function negativeRateMessage(label: string, raw: string): string {
  return `${label} «${raw}» مابيقبلش سالب — اكتبه صفر أو أكثر. لم يُحفظ شيء.`;
}

export function ambiguousRateMessage(raw: string, readings: [number, number], label?: string): string {
  // «المعدّل» كانت مكتوبة جوّه القارئ، فخانة الكمية «1.500» تقرا رسالة عن المعدّل. الاسم بييجي من
  // الخانة؛ ومن غير اسم: «الرقم».
  const who = label && label.trim() ? label.trim() : 'الرقم';
  return `${who}: «${raw}» يحتمل قراءتين: ${formatRateReadings(readings)} — أيّهما تقصد؟ اكتبه بوضوح (حتى أربع خانات) ولن يُحفظ شيء قبل أن تحدّده.`;
}

export type RateReadReason = 'spaced' | 'grouping' | 'trailing' | 'garbled' | 'decimals';

/**
 * AG-P2-D3b + حكم المالك (10 ديسمبر): رقم واحد، وبنفس الحكم في كل مسار.
 * القاعدة: مفيش مدخل يطلع رقماً مختلفاً عن اللي المالك هيقراه.
 *  - '1,5' و'1.5' → 1.5 (فاصل واحد، وأقل من ٣ أرقام بعده = عشري).
 *  - '1,500' و'1.500' → غامض: 1.5 أو 1500 — نفس الحكم للفاصلتين، مفيش فاصل بيتشال في صمت.
 *  - '1,500.00' و'1.500,00' → 1500.00 (الفاصل الأخير عشري، والتاني آلاف بثلاثات).
 *  - '1٬500' (فاصلة آلاف عربية U+066C) → 1500 بلا سؤال: هي فاصل آلاف صريح.
 *  - '150 200' → مرفوض: مسافة جوه الرقم معناها رقمين، مش 150200.
 *  - '١٥٠' و'150٫٥' → 150 و150.5.
 */
export interface RateRead {
  /**
   * الرقم المقروء، و`null` لما `ok:false` — **مش صفر**.
   * كان صفراً: أي مستدعي بيقرا `.value` لوحده (أو `Number(null)`/`null * كمية`) كان بياخد
   * «صفر» معلوم من نص مش مقروء، وده نفس عيب `readMoney` اللي اتصلح، من باب تاني.
   * العقود اللي بتبص على `ok` ما اتغيرتش؛ اللي ما كانش بيبص بقى مجبَر يبص.
   */
  value: number | null;
  raw: string;
  ok: boolean;
  ambiguous?: [number, number];
  reason?: RateReadReason;
  /** عدد الخانات بعد الفاصل العشري كما كتبها المحل — المال بيرفض أكتر من قرشين */
  decimals: number;
}

export function readRate(raw: unknown): RateRead {
  // رقم غير منتهٍ (NaN/Infinity) فشل بسببه — السبب بيمشي في نفس رسالة «مش رقم»
  if (typeof raw === 'number') return Number.isFinite(raw)
    ? { value: raw, raw: String(raw), ok: true, decimals: 0 }
    : { value: null, raw: String(raw), ok: false, reason: 'garbled', decimals: 0 };
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  // الفراغ مش «غير مقروء»: قيمته صفر بحكم المتجر («الفراغ لا يُحفظ صفراً»)، والقرار هناك.
  if (text === '') return { value: 0, raw: text, ok: true, decimals: 0 };

  // XLSX33-19 (تصحيح المراجعة المستقلة): خانة الإدخال ترفض الأقواس كما تقول
  // رسالتها («اكتب السالب بعلامة ناقص»)، وقارئ المخزَّن وحده يقرأ «(150)» سالبًا
  // ويرفض الإشارة الصريحة جواها. قبولها هنا كان تراجعًا كسر 11 اختبار خانات.
  if (/^\(.*\)$/.test(text)) {
    return { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };
  }
  const bodyText = text;

  let s = bodyText
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/[\u00A0\u202F\u2009]/g, ' ');

  // مسافة جوه الرقم: «150 200» رقمين، مش رقم واحد. الرسالة دي صح **بس** لما النص كله أرقام
  // مفصولة بمسافة. «نص غلط» فيه مسافة برضه، وكان بيطلع له «ده رقمين مش رقم واحد» — كلام مش
  // صحيح عن نصه (مراجعة صاحب المحل، ١١ ديسمبر)، فبيروح `garbled` برسالة عامة.
  if (/\s/.test(s)) {
    const allNumericGroups = /^[-+]?\d[\d.,\u066C]*(?:\s+\d[\d.,\u066C]*)*$/.test(s.trim());
    return { value: null, raw: text, ok: false, reason: allNumericGroups ? 'spaced' : 'garbled', decimals: 0 };
  }

  let sign = 1;
  if (s.startsWith('-')) { sign = -1; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  if (s === '' || !/^[0-9.,\u066C]+$/.test(s)) return { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };

  const explicitThousands = s.includes('\u066C');
  s = s.replace(/\u066C/g, ',');

  const sepCount = (s.match(/[.,]/g) || []).length;
  if (sepCount === 0) {
    const n = Number(s);
    return Number.isFinite(n) ? { value: sign * n, raw: text, ok: true, decimals: 0 } : { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };
  }

  // مجموعات آلاف: أول مجموعة ١..٣ أرقام والباقي ٣ بالظبط.
  const groupsOfThree = (digits: string): string | null => {
    const groups = digits.split(/[.,]/);
    if (groups.length < 2) return null;
    if (!/^\d{1,3}$/.test(groups[0])) return null;
    for (let i = 1; i < groups.length; i++) if (!/^\d{3}$/.test(groups[i])) return null;
    return groups.join('');
  };

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  const lastSep = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const intPart = s.slice(0, lastSep);
  const decPart = s.slice(lastSep + 1);

  if (hasComma && hasDot) {
    // الفاصل الأخير عشري، والتاني آلاف بثلاثات.
    const intDigits = /[.,]/.test(intPart) ? groupsOfThree(intPart) : (/^\d*$/.test(intPart) ? (intPart || '0') : null);
    if (intDigits === null || !/^\d+$/.test(decPart)) return { value: null, raw: text, ok: false, reason: 'grouping', decimals: 0 };
    return { value: sign * Number(`${intDigits}.${decPart}`), raw: text, ok: true, decimals: decPart.length };
  }

  if (sepCount > 1 || explicitThousands) {
    const digits = groupsOfThree(s);
    if (digits === null) return { value: null, raw: text, ok: false, reason: 'grouping', decimals: 0 };
    return { value: sign * Number(digits), raw: text, ok: true, decimals: 0 };
  }

  // فاصل واحد، مرة واحدة.
  if (decPart === '') return { value: null, raw: text, ok: false, reason: 'trailing', decimals: 0 };
  if (!/^\d+$/.test(decPart) || (intPart !== '' && !/^\d+$/.test(intPart))) return { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };
  const intDigits = intPart === '' ? '0' : intPart;
  const asDecimal = Number(`${intDigits}.${decPart}`);
  if (!Number.isFinite(asDecimal)) return { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };
  if (decPart.length === 3 && intPart !== '') {
    const asInteger = Number(`${intDigits}${decPart}`);
    if (Number.isFinite(asInteger)) return { value: sign * asDecimal, raw: text, ok: true, decimals: decPart.length, ambiguous: [sign * asDecimal, sign * asInteger] };
  }
  return { value: sign * asDecimal, raw: text, ok: true, decimals: decPart.length };
}

/** رسالة واحدة لمشكلة قراءة الرقم — كل باب بيقول نفس السبب، مش «غير صالح». */
export function rateProblemMessage(
  read: { ok: boolean; raw: string; reason?: RateReadReason },
  label?: string
): string {
  // الاسم بييجي من **الخانة** اللي المحل واقف فيها (نفس `fieldLabel` اللي على الخانة)، مش من نوع
  // مخترع هنا. كان الافتراضي بيقول «التكلفة» — فالمحل يكتب في خانة الحد الأدنى ويقرا رسالة عن
  // التكلفة، ويدوّر على غلط مش موجود (مراجعة القارئ C، ١١ ديسمبر). ومن غير اسم: «الرقم»، مش نوع.
  const who = `${label && label.trim() ? label.trim() : 'الرقم'}: `;
  switch (read.reason) {
    case 'spaced':
      return `${who}«${read.raw}» فيه مسافة جوه الرقم — ده رقمين مش رقم واحد. اكتب رقم واحد.`;
    case 'grouping':
      return `${who}«${read.raw}» فواصل الآلاف فيه مش مظبوطة — سيب الرقم من غير فواصل، أو حط فاصلة كل ٣ أرقام.`;
    case 'trailing':
      return `${who}«${read.raw}» آخره فاصلة من غير أرقام — اكتب الرقم كامل.`;
    case 'decimals':
      return `${who}«${read.raw}» فيه أكتر من خانتين عشريتين — المبلغ حتى قرشين، اكتبه بقيمته النهائية.`;
    default:
      return `${who}«${read.raw}» مش رقم — اكتب رقم واحد.`;
  }
}
