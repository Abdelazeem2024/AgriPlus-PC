/**
 * معالج النصوص العربية واللهجة المصرية — Agri Plus NLU
 * ======================================================
 * يوفر:
 * 1) التطبيع العميق (الهمزات، التاء المربوطة، التشكيل، الأرقام الهندية، المدود المبالغ فيها).
 * 2) بصمة صوتية تقاربية (Phonetic Skeleton) لتحمّل أخطاء الإملاء وأخطاء Whisper.
 * 3) تفكيك السوابق واللواحق الشائعة مع حماية الكلمات المحاسبية الأساسية.
 * 4) مسافة Damerau-Levenshtein لمعالجة التبديل والحذف والإضافة.
 */

const EASTERN_TO_WESTERN_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
};

export function toWesternDigits(text: string): string {
  return (text || '').replace(/[٠-٩۰-۹]/g, ch => EASTERN_TO_WESTERN_DIGITS[ch] ?? ch);
}

/** تطبيع شامل للغة العربية واللهجة المصرية مع الحفاظ على التواريخ وأكواد الفواتير */
export function deepNormalizeArabic(text: string): string {
  let s = toWesternDigits(text || '').toLowerCase();

  // إزالة التشكيل والتطويل
  s = s.replace(/[\u064B-\u065F\u0670\u0640]/g, '');

  // توحيد أشكال الحروف العربية والفارسية الشائعة في لوحات المفاتيح
  s = s
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/گ/g, 'ك')
    .replace(/ڤ/g, 'ف')
    .replace(/چ/g, 'ج')
    .replace(/پ/g, 'ب');

  // تقليص تكرار الحرف 3 مرات فأكثر إلى حرف واحد ("كااااام" -> "كام"، مع بقاء "اللي" و"سدد")
  s = s.replace(/([^\d])\1{2,}/g, '$1');

  // توحيد بعض التعبيرات العامية المركبة الشائعة (بدون \b لأنها لا تدعم العربية في JS)
  s = s
    // P9: «بكام» بتفضل كلمة واحدة — تقسيمها «ب كام» كان بيخترع اسم صنف «سماد ب» من «سماد بكام».
    .replace(/(^|\s)قدايه(?=\s|$)/g, '$1قد ايه')
    .replace(/(^|\s)(?:انهارده|انهرده|النهاردا)(?=\s|$)/g, '$1النهارده')
    .replace(/(^|\s)(?:امبارح|انبارح|مبارح)(?=\s|$)/g, '$1امبارح')
    .replace(/(^|\s)ازاي(?=\s|$)/g, '$1ازاي')
    .replace(/(^|\s)إزاي(?=\s|$)/g, '$1ازاي')
    .replace(/(^|\s)اكتر(?=\s|$)/g, '$1اكتر')
    .replace(/(^|\s)اكثر(?=\s|$)/g, '$1اكتر')
    .replace(/(^|\s)بعتي(?=\s|$)/g, '$1بعت')
    .replace(/(^|\s)باعت(?=\s|$)/g, '$1باع');

  // عزل علامات الترقيم مع الحفاظ على فواصل التواريخ وأكواد الفواتير (مثل 2026-05-01 أو INV-123 أو 15/5)
  s = s.replace(/[؟?!،,;؛()\[\]{}"'«»*#]/g, ' ');
  s = s.replace(/(?<![a-z0-9])[-/](?![a-z0-9])/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/** بصمة صوتية مصرية لتحمل الخلط الإملائي (ث/س، ذ/ز، ض/ظ، ق/ك) */
export function phoneticSkeleton(word: string): string {
  const n = deepNormalizeArabic(word);
  return n
    .replace(/ث/g, 'س')
    .replace(/ذ/g, 'ز')
    .replace(/ظ/g, 'ض')
    .replace(/ق/g, 'ك');
}

/** كلمات قصيرة أو أساسية لا نجرّد أولها حتى لا يتشوّه معناها */
const PROTECTED_TOKENS = new Set([
  'عليه', 'عليها', 'عليهم', 'عليا', 'علي', 'له', 'لها', 'لهم', 'ليهم', 'ليا',
  'ليه', 'بكم', 'كام', 'مبيد', 'مبيدات', 'مبيعات', 'مقبوضات', 'مديون', 'مديونيه',
  'مرتجع', 'مرتجعات', 'مندوب', 'مندوبين', 'مخزون', 'مخزن', 'منتج', 'منتجات',
  'مكسب', 'مكاسب', 'مشتريات', 'متاخرين', 'متاح', 'موجود', 'محصل', 'مستحق',
  'بضاعه', 'فواتير', 'فاتوره', 'فلوس', 'هامش', 'وريني', 'هات', 'قولي', 'باقي',
  'في', 'من', 'الي', 'عن', 'على', 'مع', 'بين', 'بدون', 'ماعدا', 'هل', 'امتى'
]);

/** يولّد صوراً جذرية خفيفة للتوكن العربي/المصري دون تدمير الكلمة الأصلية */
export function expandArabicToken(token: string): string[] {
  const n = deepNormalizeArabic(token);
  if (!n) return [];
  const out = new Set<string>([n]);
  if (n.length <= 3 || PROTECTED_TOKENS.has(n)) {
    return Array.from(out);
  }

  // إزالة واو/فاء العطف + الباء/اللام/الـ التعريف
  const candidates: string[] = [n];
  if (/^(و|ف|ب|ل|ك|س|ه)/.test(n) && n.length >= 4) {
    candidates.push(n.slice(1));
  }
  if (/^(ال|ول|فل|بل|كل|لل)/.test(n) && n.length >= 5) {
    candidates.push(n.slice(2));
  }
  if (/^(وال|فال|بال|كال)/.test(n) && n.length >= 6) {
    candidates.push(n.slice(3));
  }

  for (const c of candidates) {
    if (c.length >= 2) out.add(c);
    // تجريد اللواحق الشائعة للجمع والمؤنث والضمائر وتصريفات الأفعال المصرية (-ت / -وا / -تي / -وش)
    if (c.length >= 5 && /(ات|ين|ون|هم|ها|نا|كم|وا|تي|وش)$/.test(c)) {
      out.add(c.slice(0, -2));
    } else if (c.length >= 4 && /(ه|ي|ك|ت)$/.test(c)) {
      out.add(c.slice(0, -1));
    }
  }
  return Array.from(out);
}

export function tokenizeArabic(text: string): string[] {
  const n = deepNormalizeArabic(text);
  if (!n) return [];
  return n.split(' ').filter(Boolean);
}

// مصفوفة مسطحة واحدة مُعاد استخدامها لتفادي تخصيص الذاكرة أثناء الحساب السريع
const DL_STRIDE = 64;
const dlMatrix = new Int32Array(DL_STRIDE * DL_STRIDE);

/** مسافة Damerau-Levenshtein (تعالج التبديل مثل "ارابح" <-> "ارباح" كخطأ واحد) */
export function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (a === b) return 0;

  if (m + 1 <= DL_STRIDE && n + 1 <= DL_STRIDE) {
    for (let i = 0; i <= m; i++) dlMatrix[i * DL_STRIDE] = i;
    for (let j = 0; j <= n; j++) dlMatrix[j] = j;

    for (let i = 1; i <= m; i++) {
      const rowOff = i * DL_STRIDE;
      const prevOff = (i - 1) * DL_STRIDE;
      const prev2Off = (i - 2) * DL_STRIDE;
      for (let j = 1; j <= n; j++) {
        const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        let val = dlMatrix[prevOff + j] + 1;
        const ins = dlMatrix[rowOff + j - 1] + 1;
        const sub = dlMatrix[prevOff + j - 1] + cost;
        if (ins < val) val = ins;
        if (sub < val) val = sub;
        if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
          const tr = dlMatrix[prev2Off + j - 2] + cost;
          if (tr < val) val = tr;
        }
        dlMatrix[rowOff + j] = val;
      }
    }
    return dlMatrix[m * DL_STRIDE + n];
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

/** بصمة صوتية سريعة لنص مُطبَّع مسبقاً (دون إعادة التطبيع الكامل) */
export function phoneticSkeletonNormalized(na: string): string {
  return na
    .replace(/ث/g, 'س')
    .replace(/ذ/g, 'ز')
    .replace(/ظ/g, 'ض')
    .replace(/ق/g, 'ك');
}

/** تشابه ذكي لنصين مُطبَّعين مسبقاً — المسار السريع للحلقة الداخلية */
export function smartNormalizedSimilarity(na: string, nb: string): number {
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const pa = phoneticSkeletonNormalized(na);
  const pb = phoneticSkeletonNormalized(nb);
  if (pa === pb) return 0.96;

  const maxLen = Math.max(pa.length, pb.length);
  if (Math.abs(pa.length - pb.length) > Math.ceil(maxLen * 0.42)) return 0;

  let shared = 0;
  for (let i = 0; i < pa.length; i++) {
    if (pb.indexOf(pa[i]) !== -1) shared++;
  }
  if (shared / maxLen < 0.5) return 0;

  const dist = damerauLevenshtein(pa, pb);
  return Math.max(0, 1 - dist / maxLen);
}

/** تشابه ذكي يجمع بين التطبيع والبصمة الصوتية وDamerau-Levenshtein */
export function smartWordSimilarity(a: string, b: string): number {
  return smartNormalizedSimilarity(deepNormalizeArabic(a), deepNormalizeArabic(b));
}

/** الكلمات الوظيفية التي تُزال عند البحث عن أسماء العملاء والأصناف حتى لا تشوّه المطابقة */
export const CONVERSATION_STOP_WORDS = new Set([
  'عايز', 'عاوز', 'محتاج', 'ممكن', 'لو', 'سمحت', 'تكرمت', 'فضلك', 'من',
  'قولي', 'قلي', 'احسب', 'احسبلي', 'هات', 'هاتلي', 'وريني', 'اعرض', 'اظهر',
  'اديني', 'طلع', 'طلعلي', 'شوف', 'شوفلي', 'جيب', 'جبلي', 'ابعت', 'اسال',
  'كام', 'بكام', 'بكم', 'وكام', 'وكم', 'سعر', 'السعر', 'سعره', 'سعرها', 'تمن', 'ثمن', 'تمنه', 'ثمنه', 'خصم', 'الخصم', 'ايه', 'اي', 'هي', 'هو', 'قد', 'هل', 'فين', 'امتى', 'متى',
  'ازاي', 'كيف', 'ليه', 'مين', 'كم', 'ما', 'عن', 'علي', 'على', 'الي', 'إلى', 'ل',
  'في', 'مع', 'عند', 'عندي', 'عندنا', 'اللي', 'ده', 'دي', 'دول', 'بتاع', 'بتاعت',
  'بتوع', 'الخاص', 'الخاصه', 'كل', 'جميع', 'اجمالي', 'صافي', 'قيمه', 'مبلغ',
  'رصيد', 'رصيده', 'رصيدهم', 'حساب', 'حسابه', 'كشف', 'مديونية', 'مديونيه', 'مديون', 'مديونين', 'مديونيات', 'مستحق', 'متبقي', 'باقي',
  'عليه', 'عليها', 'عليهم', 'عليا', 'له', 'لها', 'لهم', 'ليهم', 'فلوس', 'الفلوس', 'والفلوس', 'بره', 'جنيه', 'مبلغ',
  'عميل', 'العميل', 'عملاء', 'العملاء', 'زبون', 'زباين', 'مندوب', 'المندوب', 'تابع', 'تابعين',
  'مندوبين', 'المندوبين', 'مورد', 'موردين', 'الموردين', 'شركه', 'الشركه', 'شركات',
  'صنف', 'الصنف', 'اصناف', 'الاصناف', 'منتج', 'المنتج', 'منتجات', 'المنتجات', 'بضاعه', 'البضاعه', 'مخزون', 'المخزون', 'مخزن', 'المخزن',
  'فاتوره', 'الفاتوره', 'فواتير', 'الفواتير', 'بيع', 'بعت', 'باعت', 'بعنا', 'مبيعات', 'المبيعات', 'اشترى', 'اشتري', 'اشترت', 'اشتريت', 'اشترينا', 'اشتروا', 'شراء', 'مشتريات', 'المشتريات',
  'تحصيل', 'التحصيل', 'تحصيلات', 'التحصيلات', 'اتحصل', 'قبضنا', 'مقبوضات', 'سدد', 'سددت', 'سددوا', 'دفع', 'دفعت', 'دفعوا', 'استلمت', 'استلام',
  'مرتجع', 'مرتجعات', 'رجع', 'رجعت', 'رجعنا', 'ربح', 'ارباح', 'الارباح', 'ربحت', 'كسبت', 'مكسب', 'كسبنا', 'تكلفه', 'حركه', 'حركات', 'تقرير',
  'قربت', 'تخلص', 'خلصت', 'نفدت', 'صفر', 'ناقص', 'نواقص', 'متاح', 'متاحه', 'راكد', 'راكده', 'الراكده', 'سحب', 'مفيش', 'بتتباع', 'بيتباع',
  'اكتر', 'اكثر', 'اعلي', 'افضل', 'اكبر', 'اصغر', 'اقل', 'تحت', 'فوق',
  'اليوم', 'النهارده', 'امس', 'امبارح', 'بكره', 'الاسبوع', 'الشهر', 'السنه', 'العام',
  'الفات', 'الماضي', 'الحالي', 'الجاري', 'المتوقع', 'توقع', 'توقعات', 'تنبؤ', 'الجاي', 'الجايه', 'القادم', 'القادمه',
  'الماضيه', 'قبل', 'بعد', 'اخر', 'احدث', 'اول', 'ربع', 'الربع',
  'بين', 'طب', 'طيب', 'و', 'وكمان', 'كمان', 'او', 'يا', 'باشا', 'ريس', 'قارن', 'مقارنه', 'بقالها'
]);

export function extractContentKeywords(text: string): string[] {
  return tokenizeArabic(text).filter(t => {
    if (t.length < 2) return false;
    if (CONVERSATION_STOP_WORDS.has(t)) return false;
    if (t.length >= 5 && /^(وال|فال|بال|كال)/.test(t) && CONVERSATION_STOP_WORDS.has(t.slice(3))) return false;
    if (t.length >= 4 && /^(لل|ال|ول|فل|بل|كل)/.test(t) && CONVERSATION_STOP_WORDS.has(t.slice(2))) return false;
    if (t.length >= 4 && /^(و|ف|ب|ل)/.test(t) && CONVERSATION_STOP_WORDS.has(t.slice(1))) return false;
    return true;
  });
}
