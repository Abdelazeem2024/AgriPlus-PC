/**
 * مقسم الأسئلة المركبة — Compound Query Splitter
 * =================================================
 * يحلل السؤال الطويل أو الذي يضم أكثر من طلب (مثل "بعت كام النهارده وكام اتحصل؟"
 * أو "مبيعات وأرباح الشهر ده") مع حماية التواريخ والمقارنات ("من ... لـ ...", "بين الشهرين").
 */
import { deepNormalizeArabic } from './arabicNormalizer';

const METRIC_OR_QUESTION_TERMS =
  'كام|بكام|قد ايه|ايه|مين|فين|ازاي|كيف|هل|وريني|هات|هاتلي|اعرض|اظهر|احسب|احسبلي|قولي|طلع|شوف|جيب|' +
  'مبيعات|المبيعات|بيع|بعت|بعنا|فواتير|فاتوره|ربح|الارباح|ارباح|مكسب|كسبنا|' +
  'تحصيل|تحصيلات|التحصيلات|محصل|اتحصل|قبضنا|مقبوضات|دفع|سدد|مرتجع|مرتجعات|' +
  'مخزون|نواقص|ناقص|اصناف|عملاء|مديونين|مديونيه|متاخرين|مندوب|مندوبين|جرد|تقييم|حركه|حركات';

const ANY_CUE_RE = new RegExp(`(?:^|\\s)(?:${METRIC_OR_QUESTION_TERMS})(?=\\s|$)`);
const STARTS_WITH_CUE_RE = new RegExp(`^(?:${METRIC_OR_QUESTION_TERMS})(?:\\s|$)`);

const METRIC_TERMS =
  '(?:المبيعات|مبيعات|الارباح|ارباح|المكسب|مكسب|التحصيلات|تحصيلات|المرتجعات|مرتجعات|المشتريات|مشتريات|المديونيات|مديونيات|النواقص|نواقص)';

/** يفكّ اختصار العطف المتقارب مثل "مبيعات وأرباح الشهر ده" أو "المبيعات والأرباح والتحصيلات" */
function expandCompactMetricConjunction(text: string): string[] | null {
  const n = deepNormalizeArabic(text);
  if (/(قارن|مقارنه|بين|نسبه|مقابل|قصاد)/.test(n)) return null;

  const listRe = new RegExp(
    `^(.*?)(?:^|\\s)(${METRIC_TERMS}(?:\\s+و\\s*${METRIC_TERMS})+)(\\s+.*|$)$`
  );
  const m = listRe.exec(n);
  if (!m) return null;

  const prefix = m[1].trim();
  const chain = m[2].trim();
  const suffix = m[3].trim();

  const metrics = chain
    .split(/\s+و\s*(?=(?:ال)?(?:مبيعات|ارباح|مكسب|تحصيلات|مرتجعات|مشتريات|مديونيات|نواقص))/)
    .map(s => s.trim())
    .filter(Boolean);
  if (metrics.length < 2) return null;

  return metrics.slice(0, 4).map(metric => `${prefix} ${metric} ${suffix}`.replace(/\s+/g, ' ').trim());
}

export function splitCompoundQuery(rawText: string): string[] {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return [];

  const norm = deepNormalizeArabic(trimmed);
  if (/(بين الشهرين|بين الاسبوعين|بين السنتين|بين اليوم وامس|مقارنه بين)/.test(norm)) {
    return [trimmed];
  }

  // 1) فكّ أنماط العطف المختصر ("مبيعات وأرباح الشهر ده")
  const compact = expandCompactMetricConjunction(trimmed);
  if (compact && compact.length > 1) {
    return compact;
  }

  // 2) التقسيم على فواصل الجمل الواضحة ثم فحص "و + أداة استفهام/مؤشر مالي"
  const byPunct = trimmed
    .split(/[؟?!؛;]+|\s+[،,]\s+|\s+(?:وكمان|وبعدين|ثم)\s+/g)
    .map(s => s.trim())
    .filter(Boolean);

  const clauses: string[] = [];

  for (const segment of byPunct) {
    const segNorm = deepNormalizeArabic(segment);
    const parts = splitOnIndependentConjunction(segment, segNorm);
    for (const p of parts) {
      if (p.trim()) clauses.push(p.trim());
    }
  }

  if (clauses.length === 0) return [trimmed];
  return clauses.slice(0, 4);
}

function splitOnIndependentConjunction(segment: string, segNorm: string): string[] {
  const cleanedRaw = segment.replace(/[؟?!]+$/g, '').trim();
  const wordsRaw = cleanedRaw.split(/\s+/).filter(Boolean);
  const wordsNorm = segNorm.split(/\s+/).filter(Boolean);
  if (wordsNorm.length < 4 || wordsRaw.length !== wordsNorm.length) {
    return [segment];
  }

  const splitIndices: number[] = [];

  for (let i = 2; i < wordsNorm.length - 1; i++) {
    const w = wordsNorm[i];
    let candidateRight = '';
    if (w === 'و' && i + 1 < wordsNorm.length) {
      candidateRight = wordsNorm.slice(i + 1).join(' ');
    } else if (w.startsWith('و') && w.length >= 3) {
      const stripped = w.slice(1);
      candidateRight = [stripped, ...wordsNorm.slice(i + 1)].join(' ');
    } else {
      continue;
    }

    const leftText = wordsNorm.slice(0, i).join(' ');
    const leftHasCue = ANY_CUE_RE.test(leftText);
    const rightStartsWithCue = STARTS_WITH_CUE_RE.test(candidateRight);

    // M-104: حماية النفي وقائمة الاستثناء تشتغل بس لما اللي بعد الـ«و» تكمّلة للقائمة
    // («غير أحمد ومحمد»). لو اللي بعدها بيبدأ بأداة سؤال/مؤشر («وكام اتحصل»)، دي بداية طلب
    // جديد — والحماية هنا كانت بتلغّي الطلب كله وتخلّي السؤال المركب جملة واحدة.
    if (!rightStartsWithCue) {
      if (/(?:^|\s)بين\s+[^و]+$/.test(leftText)) continue;
      if (/(?:^|\s)(?:ما عدا|باستثناء|غير|بدون)\s+[^و]+$/.test(leftText)) continue;
    }

    if (leftHasCue && rightStartsWithCue) {
      splitIndices.push(i);
    }
  }

  if (splitIndices.length === 0) return [segment];

  const out: string[] = [];
  let start = 0;
  for (const idx of splitIndices) {
    const leftChunk = wordsRaw.slice(start, idx).join(' ').trim();
    if (leftChunk) out.push(leftChunk);
    start = idx;
  }
  const tail = wordsRaw.slice(start).join(' ').trim();
  if (tail) out.push(tail);

  return out.length > 0 ? out : [segment];
}
