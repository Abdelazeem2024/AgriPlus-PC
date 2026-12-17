/**
 * محلل الفترات الزمنية والمقارنات — العربية الفصحى واللهجة المصرية
 */
import { deepNormalizeArabic } from './arabicNormalizer';
import type { DateRange, ComparisonDatePair } from './types';

function fmt(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const ARABIC_WORD_NUMBERS: Record<string, number> = {
  'يوم': 1, 'واحد': 1, 'اتنين': 2, 'اثنين': 2, 'يومين': 2, 'اسبوعين': 14, 'شهرين': 2,
  'تلات': 3, 'ثلاث': 3, 'تلاته': 3, 'ثلاثه': 3,
  'اربع': 4, 'اربعه': 4,
  'خمس': 5, 'خمسه': 5,
  'ست': 6, 'سته': 6,
  'سبع': 7, 'سبعه': 7,
  'تمن': 8, 'ثمان': 8, 'تمانيه': 8,
  'تسع': 9, 'تسعه': 9,
  'عشر': 10, 'عشره': 10,
  'حداشر': 11, 'اتناشر': 12, 'خمستاشر': 15, 'عشرين': 20, 'تلاتين': 30, 'ثلاثين': 30,
  // M-101: «آخر سنتين» — العدد جاي في الكلمة نفسها زي «شهرين»
  'سنتين': 2, 'عامين': 2
};

const MONTH_MAP: Record<string, { index: number; label: string }> = {
  'يناير': { index: 0, label: 'يناير' },
  'جانفي': { index: 0, label: 'يناير' },
  'فبراير': { index: 1, label: 'فبراير' },
  'فيفري': { index: 1, label: 'فبراير' },
  'مارس': { index: 2, label: 'مارس' },
  'ابريل': { index: 3, label: 'أبريل' },
  'افريل': { index: 3, label: 'أبريل' },
  'مايو': { index: 4, label: 'مايو' },
  'ماي': { index: 4, label: 'مايو' },
  'يونيو': { index: 5, label: 'يونيو' },
  'يونيه': { index: 5, label: 'يونيو' },
  'جوان': { index: 5, label: 'يونيو' },
  'يوليو': { index: 6, label: 'يوليو' },
  'يوليه': { index: 6, label: 'يوليو' },
  'جويلية': { index: 6, label: 'يوليو' },
  'اغسطس': { index: 7, label: 'أغسطس' },
  'اوت': { index: 7, label: 'أغسطس' },
  'سبتمبر': { index: 8, label: 'سبتمبر' },
  'اكتوبر': { index: 9, label: 'أكتوبر' },
  'نوفمبر': { index: 10, label: 'نوفمبر' },
  'ديسمبر': { index: 11, label: 'ديسمبر' }
};

function parseExplicitToken(rawToken: string, now: Date): string | null {
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(rawToken)) {
    const [y, m, d] = rawToken.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) return fmt(dt);
  }
  const slashOrDash = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/.exec(rawToken);
  if (slashOrDash) {
    const d = Number(slashOrDash[1]);
    const m = Number(slashOrDash[2]);
    let y = slashOrDash[3] ? Number(slashOrDash[3]) : now.getFullYear();
    if (y < 100) y += 2000;
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) return fmt(dt);
  }
  return null;
}

const AR_LETTER_RE = /[\u0621-\u064A]/;

/**
 * M-102: الكلمة التاريخية تتحسب تاريخ بس لو هي كلمة لوحدها.
 * «الشهرية» فيها «الشهر» بس بعده حرف، و«الخامس» فيه «امس» بس قبله حرف — الاتنين مش تاريخ.
 * المسموح قبل الكلمة: بداية النص أو مسافة/ترقيم، أو حرف جر واحد (و ف ب ل ك) قبله مسافة.
 */
function isStandaloneWord(text: string, index: number, length: number): boolean {
  const after = text[index + length] || '';
  if (after && AR_LETTER_RE.test(after)) return false;
  const before = index > 0 ? text[index - 1] : '';
  if (!before) return true;
  if (!AR_LETTER_RE.test(before)) return true;
  if (!/[\u0648\u0641\u0628\u0644\u0643]/.test(before)) return false;
  const before2 = index > 1 ? text[index - 2] : '';
  return !before2 || !AR_LETTER_RE.test(before2);
}

/** هل النص فيه كلمة من الكلمات دي ككلمة مستقلة؟ */
function hasDateWord(text: string, re: RegExp): boolean {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m: RegExpExecArray | null;
  while ((m = g.exec(text)) !== null) {
    if (isStandaloneWord(text, m.index, m[0].length)) return true;
    if (m.index === g.lastIndex) g.lastIndex += 1;
  }
  return false;
}

function monthRange(year: number, monthIndex: number, label: string): DateRange {
  const from = new Date(year, monthIndex, 1);
  const to = new Date(year, monthIndex + 1, 0);
  return { from: fmt(from), to: fmt(to), label: `${label} ${year}` };
}

function egyptianWeekBounds(now: Date): { currentStart: Date; prevStart: Date; prevEnd: Date } {
  // الأسبوع في مصر يبدأ السبت (getDay() === 6) وينتهي الجمعة
  const daysSinceSaturday = (now.getDay() + 1) % 7;
  const currentStart = new Date(now);
  currentStart.setDate(now.getDate() - daysSinceSaturday);
  const prevEnd = new Date(currentStart);
  prevEnd.setDate(currentStart.getDate() - 1);
  const prevStart = new Date(prevEnd);
  prevStart.setDate(prevEnd.getDate() - 6);
  return { currentStart, prevStart, prevEnd };
}

export function extractTemporalScope(
  rawText: string,
  now: Date = new Date()
): { dateRange: DateRange | null; comparisonPair: ComparisonDatePair | null; isFutureForecast?: boolean } {
  const n = deepNormalizeArabic(rawText);

  // 0) كشف العبارات المستقبلية والتنبؤية قبل تفسيرها كفترة حالية (A10)
  if (/(توقع|توقعات|المتوقع|تنبؤ|هتبيع كام|هنبيع كام|هنكسب كام|الشهر الجاي|الشهر القادم|الاسبوع الجاي|الاسبوع القادم|السنه الجايه|العام القادم)/.test(n)) {
    return { dateRange: null, comparisonPair: null, isFutureForecast: true };
  }

  // 1) مقارنة صريحة بين فترتين ("مقارنة بين الشهرين"، "عن الشهر اللي فات"، "زادت عن امبارح")
  if (/(بين الشهرين|الشهر ده و.*اللي فات|عن الشهر اللي فات|عن الشهر الماضي|مقارنه.*الشهر|زادت.*الشهر|قلت.*الشهر)/.test(n)) {
    const curStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0);
    const current: DateRange = { from: fmt(curStart), to: fmt(now), label: 'هذا الشهر' };
    const previous: DateRange = { from: fmt(prevStart), to: fmt(prevEnd), label: 'الشهر الماضي' };
    return {
      dateRange: current,
      comparisonPair: { current, previous, comparisonLabel: 'هذا الشهر مقارنةً بالشهر الماضي' }
    };
  }

  if (/(بين الاسبوعين|عن الاسبوع اللي فات|عن الاسبوع الماضي|الاسبوع ده و.*اللي فات)/.test(n)) {
    const { currentStart, prevStart, prevEnd } = egyptianWeekBounds(now);
    const current: DateRange = { from: fmt(currentStart), to: fmt(now), label: 'هذا الأسبوع' };
    const previous: DateRange = { from: fmt(prevStart), to: fmt(prevEnd), label: 'الأسبوع الماضي' };
    return {
      dateRange: current,
      comparisonPair: { current, previous, comparisonLabel: 'الأسبوع الحالي مقارنةً بالأسبوع الماضي' }
    };
  }

  if (/(عن السنه اللي فاتت|عن العام الماضي|بين السنتين|مقارنه.*السنه)/.test(n)) {
    const y = now.getFullYear();
    const current: DateRange = { from: `${y}-01-01`, to: fmt(now), label: `سنة ${y}` };
    const previous: DateRange = { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: `سنة ${y - 1}` };
    return {
      dateRange: current,
      comparisonPair: { current, previous, comparisonLabel: `سنة ${y} مقارنةً بسنة ${y - 1}` }
    };
  }

  if (/(عن امبارح|عن امس|النهارده و ?امبارح|بين اليوم و ?امس)/.test(n)) {
    const yest = new Date(now); yest.setDate(now.getDate() - 1);
    const current: DateRange = { from: fmt(now), to: fmt(now), label: 'اليوم' };
    const previous: DateRange = { from: fmt(yest), to: fmt(yest), label: 'أمس' };
    return {
      dateRange: current,
      comparisonPair: { current, previous, comparisonLabel: 'اليوم مقارنةً بأمس' }
    };
  }

  // 2) نطاق بين شهرين ("من أول يناير لآخر مارس" / "من يناير إلى مارس 2026")
  const monthNamesRegex = Object.keys(MONTH_MAP).join('|');
  const monthBetweenRe = new RegExp(
    `من\\s+(?:اول\\s+|بدايه\\s+)?(${monthNamesRegex})(?:\\s+(20\\d{2}))?\\s+(?:الي|ل|لحد|حتي|لاخر|لنهايه)\\s+(?:اخر\\s+|نهايه\\s+)?(${monthNamesRegex})(?:\\s+(20\\d{2}))?`
  );
  const monthBetweenMatch = monthBetweenRe.exec(n);
  if (monthBetweenMatch) {
    const m1 = MONTH_MAP[monthBetweenMatch[1]];
    const m2 = MONTH_MAP[monthBetweenMatch[3]];
    if (m1 && m2) {
      const y2 = monthBetweenMatch[4] ? Number(monthBetweenMatch[4]) : (monthBetweenMatch[2] ? Number(monthBetweenMatch[2]) : now.getFullYear());
      const y1 = monthBetweenMatch[2] ? Number(monthBetweenMatch[2]) : (m1.index > m2.index ? y2 - 1 : y2);
      const from = fmt(new Date(y1, m1.index, 1));
      const to = fmt(new Date(y2, m2.index + 1, 0));
      return {
        dateRange: { from, to, label: `من ${m1.label} إلى ${m2.label} ${y2}` },
        comparisonPair: null
      };
    }
  }

  // نطاق تاريخ صريح: "من 1/5 إلى 15/5" أو "من 2026-01-01 لـ 2026-01-31"
  const betweenMatch = /من\s+(\S+)\s+(?:الي|ل|لحد|حتي)\s+(\S+)/.exec(n);
  if (betweenMatch) {
    const d1 = parseExplicitToken(betweenMatch[1], now);
    const d2 = parseExplicitToken(betweenMatch[2], now);
    if (d1 && d2) {
      const from = d1 <= d2 ? d1 : d2;
      const to = d1 <= d2 ? d2 : d1;
      return { dateRange: { from, to, label: `من ${from} إلى ${to}` }, comparisonPair: null };
    }
  }

  // تاريخ يوم واحد صريح مثل "يوم 2026-05-10" أو "بتاريخ 15/5"
  for (const tok of n.split(' ')) {
    const singleDate = parseExplicitToken(tok, now);
    if (singleDate) {
      return { dateRange: { from: singleDate, to: singleDate, label: `يوم ${singleDate}` }, comparisonPair: null };
    }
  }

  // 3) فترات رقمية: "اخر 7 ايام" / "اخر يومين" / "اخر 3 شهور" / "اخر اسبوعين" / "اخر اسبوع" / "اخر سنه"
  const lastUnitOnly = /اخر\s+(اسبوع|شهر|سنه|يوم)(?:\s|$)/.exec(n);
  if (lastUnitOnly) {
    const u = lastUnitOnly[1];
    if (u === 'اسبوع') {
      const from = new Date(now); from.setDate(now.getDate() - 6);
      return { dateRange: { from: fmt(from), to: fmt(now), label: 'آخر 7 أيام' }, comparisonPair: null };
    }
    // M-98: نافذة أيام ثابتة. `setMonth(-1)` بيتزحلق في نهاية الشهر الطويل (٣١ مارس − شهر = ٣ مارس)،
    // فالنافذة كانت تبقى ٢٨ يوم والعنوان لسه بيقول «آخر ٣٠ يوماً». الطرح بالأيام ما بيعرفش الشهور.
    if (u === 'شهر') {
      const from = new Date(now); from.setDate(now.getDate() - 29);
      return { dateRange: { from: fmt(from), to: fmt(now), label: 'آخر 30 يوماً' }, comparisonPair: null };
    }
    if (u === 'سنه') {
      const from = new Date(now); from.setDate(now.getDate() - 364);
      return { dateRange: { from: fmt(from), to: fmt(now), label: 'آخر سنة' }, comparisonPair: null };
    }
  }

  const lastNMatch = /اخر\s+(\S+)(?:\s+(يوم|ايام|اسبوع|اسابيع|شهر|شهور|اشهر|سنه|سنين|سنوات|اعوام|عامين|عام))?/.exec(n);
  if (lastNMatch) {
    const rawQty = lastNMatch[1];
    const unit = lastNMatch[2] || '';
    let count = /^\d+$/.test(rawQty) ? Number(rawQty) : (ARABIC_WORD_NUMBERS[rawQty] || 0);
    if (rawQty === 'اسبوعين') count = 14;
    if (count > 0 && count <= 3650) {
      if (rawQty === 'اسبوعين' || /اسبوع|اسابيع/.test(unit)) {
        const days = rawQty === 'اسبوعين' ? 14 : count * 7;
        const from = new Date(now); from.setDate(now.getDate() - (days - 1));
        return { dateRange: { from: fmt(from), to: fmt(now), label: `آخر ${days} يوماً` }, comparisonPair: null };
      }
      if (rawQty === 'شهرين' || /شهر|شهور|اشهر/.test(unit)) {
        const months = rawQty === 'شهرين' ? 2 : count;
        const from = new Date(now.getFullYear(), now.getMonth() - months + 1, 1);
        return { dateRange: { from: fmt(from), to: fmt(now), label: `آخر ${months} شهور` }, comparisonPair: null };
      }
      if (rawQty === 'سنتين' || rawQty === 'عامين' || /سنه|سنين|سنوات|اعوام|عام/.test(unit)) {
        const from = new Date(now.getFullYear() - count + 1, 0, 1);
        return { dateRange: { from: fmt(from), to: fmt(now), label: `آخر ${count} سنوات` }, comparisonPair: null };
      }
      if (rawQty === 'يومين' || /يوم|ايام/.test(unit)) {
        const from = new Date(now); from.setDate(now.getDate() - (count - 1));
        return { dateRange: { from: fmt(from), to: fmt(now), label: `آخر ${count} أيام` }, comparisonPair: null };
      }
    }
  }

  // 4) عبارات نسبية مألوفة (اليوم، امبارح، اول امبارح، الاسبوع اللي فات، الشهر اللي فات...)
  if (hasDateWord(n, /(اول امبارح|اول امس|قبل امس)/)) {
    const d = new Date(now); d.setDate(now.getDate() - 2);
    const s = fmt(d);
    return { dateRange: { from: s, to: s, label: 'أول أمس' }, comparisonPair: null };
  }
  if (hasDateWord(n, /(اليوم|النهارده)/)) {
    const s = fmt(now);
    return { dateRange: { from: s, to: s, label: 'اليوم' }, comparisonPair: null };
  }
  if (hasDateWord(n, /(امبارح|البارحه|امس)/)) {
    const d = new Date(now); d.setDate(now.getDate() - 1);
    const s = fmt(d);
    return { dateRange: { from: s, to: s, label: 'أمس' }, comparisonPair: null };
  }
  if (hasDateWord(n, /(الاسبوع اللي فات|الاسبوع الماضي|الاسبوع السابق)/)) {
    const { prevStart, prevEnd } = egyptianWeekBounds(now);
    return { dateRange: { from: fmt(prevStart), to: fmt(prevEnd), label: 'الأسبوع الماضي' }, comparisonPair: null };
  }
  if (hasDateWord(n, /(الاسبوع ده|هذا الاسبوع|هالاسبوع|الاسبوع الحالي)/)) {
    const { currentStart } = egyptianWeekBounds(now);
    return { dateRange: { from: fmt(currentStart), to: fmt(now), label: 'هذا الأسبوع' }, comparisonPair: null };
  }
  if (hasDateWord(n, /(اسبوعين|الاسبوع)/)) {
    if (/اسبوعين/.test(n)) {
      const from = new Date(now); from.setDate(now.getDate() - 13);
      return { dateRange: { from: fmt(from), to: fmt(now), label: 'آخر أسبوعين' }, comparisonPair: null };
    }
    const { currentStart } = egyptianWeekBounds(now);
    return { dateRange: { from: fmt(currentStart), to: fmt(now), label: 'هذا الأسبوع' }, comparisonPair: null };
  }

  // 5) أرباع السنة (مع دعم السنة الماضية أو سنة صريحة مثل "الربع الأول السنة اللي فاتت")
  const explicitYearMatch = /\b(20\d{2})\b/.exec(n);
  const qYear = /(السنه اللي فاتت|العام الماضي|السنه الماضيه)/.test(n)
    ? now.getFullYear() - 1
    : (explicitYearMatch ? Number(explicitYearMatch[1]) : now.getFullYear());
  if (/الربع الاول/.test(n)) return { dateRange: { from: `${qYear}-01-01`, to: `${qYear}-03-31`, label: `الربع الأول ${qYear}` }, comparisonPair: null };
  if (/الربع التاني|الربع الثاني/.test(n)) return { dateRange: { from: `${qYear}-04-01`, to: `${qYear}-06-30`, label: `الربع الثاني ${qYear}` }, comparisonPair: null };
  if (/الربع التالت|الربع الثالث/.test(n)) return { dateRange: { from: `${qYear}-07-01`, to: `${qYear}-09-30`, label: `الربع الثالث ${qYear}` }, comparisonPair: null };
  if (/الربع الرابع/.test(n)) return { dateRange: { from: `${qYear}-10-01`, to: `${qYear}-12-31`, label: `الربع الرابع ${qYear}` }, comparisonPair: null };

  // شهر برقم ("شهر 4" أو "شهر 12 2025")
  const numericMonth = /(?:^|\s)شهر\s+(1[0-2]|0?[1-9])(?:\s+(20\d{2}))?(?=\s|$)/.exec(n);
  if (numericMonth) {
    const mIdx = Number(numericMonth[1]) - 1;
    let y = numericMonth[2] ? Number(numericMonth[2]) : now.getFullYear();
    if (!numericMonth[2] && mIdx > now.getMonth()) y -= 1;
    const monthNames = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
    return { dateRange: monthRange(y, mIdx, monthNames[mIdx]), comparisonPair: null };
  }

  if (hasDateWord(n, /(الشهر اللي فات|الشهر الماضي|الشهر السابق)/)) {
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const monthNames = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
    return {
      dateRange: monthRange(prev.getFullYear(), prev.getMonth(), monthNames[prev.getMonth()]),
      comparisonPair: null
    };
  }
  if (hasDateWord(n, /(الشهر|هالشهر|شهر ده|الشهر ده|الشهر الجاري|الشهر الحالي)/)) {
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    return { dateRange: { from: fmt(from), to: fmt(now), label: 'هذا الشهر' }, comparisonPair: null };
  }
  if (hasDateWord(n, /(السنه اللي فاتت|العام الماضي|السنه الماضيه|السنه السابقه)/)) {
    const y = now.getFullYear() - 1;
    return { dateRange: { from: `${y}-01-01`, to: `${y}-12-31`, label: `سنة ${y}` }, comparisonPair: null };
  }
  if (hasDateWord(n, /(السنه|هالسنه|السنه دي|العام|سنه)/)) {
    const y = explicitYearMatch ? Number(explicitYearMatch[1]) : now.getFullYear();
    return {
      dateRange: { from: `${y}-01-01`, to: y === now.getFullYear() ? fmt(now) : `${y}-12-31`, label: `سنة ${y}` },
      comparisonPair: null
    };
  }

  // 6) أسماء الشهور الميلادية بالعربية ("شهر مارس" أو "في يناير 2026")
  for (const [mWord, info] of Object.entries(MONTH_MAP)) {
    if (new RegExp(`(?:^|\\s)${mWord}(?:$|\\s)`).test(n)) {
      let y = explicitYearMatch ? Number(explicitYearMatch[1]) : now.getFullYear();
      if (!explicitYearMatch && info.index > now.getMonth()) {
        y -= 1; // شهر لم يأتِ بعد هذا العام -> يقصد السنة الماضية غالباً
      }
      return { dateRange: monthRange(y, info.index, info.label), comparisonPair: null };
    }
  }

  // سنة صريحة بدون كلمة "سنة" ("مبيعات 2025")
  if (explicitYearMatch) {
    const y = Number(explicitYearMatch[1]);
    return {
      dateRange: { from: `${y}-01-01`, to: y === now.getFullYear() ? fmt(now) : `${y}-12-31`, label: `سنة ${y}` },
      comparisonPair: null
    };
  }

  // 7) مقارنة عامة بدون فترة ("اعمل مقارنة بين الشهرين" سبق ضبطه؛ أو "هل زادت عن اللي فات")
  if (/(قارن|مقارنه|زادت|قلت|عن اللي فات|بين الشهرين)/.test(n)) {
    const curStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0);
    const current: DateRange = { from: fmt(curStart), to: fmt(now), label: 'هذا الشهر' };
    const previous: DateRange = { from: fmt(prevStart), to: fmt(prevEnd), label: 'الشهر الماضي' };
    return {
      dateRange: current,
      comparisonPair: { current, previous, comparisonLabel: 'هذا الشهر مقارنةً بالشهر الماضي' }
    };
  }

  return { dateRange: null, comparisonPair: null };
}
