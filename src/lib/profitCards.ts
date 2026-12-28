/**
 * ٠٨ (١١ ديسمبر) — بطاقات شاشة الأرباح: كلمة «صفر» تختفي لما الرقم مش مقاس.
 *
 * العيب المقيس: فاتورة ١٢٬٨٥٠٫٠٠ كل بنودها (١٢ بند) تكلفتها غير معروفة كانت تعرض
 * «تكلفة المبيعات (FIFO) 0.00» و«صافي الربح 0.00». الصفر رقم معقول، فالمحل ما بيشكّش فيه —
 * والمقصود «مش عارف»، مش «كسبت صفر». البرنامج عنده المفردات الصح في باقي الشاشة
 * (`{unknown:true}` · «غير معروف» · «—»)؛ البطاقات كانت الوحيدة اللي نسيوها.
 *
 * الحكم: مفيش ولا بند تكلفته معروفة ⇒ التكلفة والربح **«غير معروف»**، والمبيعات تفضل رقمها
 * (هي مقاسة) وجانبها إنها كلها بلا تكلفة. خليط ⇒ «الربح المؤكد» بالرقم + سطر بيقول قد إيه مش داخل.
 * النسبة «—» لما مفيش مقام معروف.
 *
 * القاعدة: ممنوع `|| 0` هنا. الصفر بييجي من الحساب لما يكون مقاس، مش بديلاً عن المجهول.
 */
import { formatCurrency } from './utils';

export interface ProfitCardsInput {
  /** إجمالي المبيعات (كل الفواتير السليمة) */
  sales: number;
  /** تكلفة FIFO للبنود المعروفة التكلفة */
  cost: number;
  /** المبيعات اللي تكلفتها معروفة (مقام النسبة) */
  knownSales: number;
  /** الربح على البنود المعروفة فقط (بعد المصروفات) */
  knownNetProfit: number;
  /** D4 (1.7.53): الربح الإجمالي المعروف قبل المصروفات — بسط نسبة الهامش.
   * غيابه = لا مصروفات منفصلة معروفة، فالإجمالي هو الصافي نفسه. */
  knownGrossProfit?: number;
  /** مصروفات الفترة المخصومة من الصافي — لتسمية نسبة الصافي منفصلة */
  expenses?: number;
  /** عدد البنود (بيع + مرتجع) اللي تكلفتها غير معروفة */
  unknownCostLines: number;
  /** قيمة المبيعات اللي تكلفتها غير معروفة */
  unknownCostSales: number;
  /** قيمة المرتجعات اللي تكلفتها غير معروفة (بتتعدّ في نفس العدّاد) */
  unknownCostReturns?: number;
  /** AG-P2-M75: عدد بنود البيع اللي تكلفتها **مقدَّرة** (رقم موجود، مش مؤكد) */
  estimatedCostLines?: number;
  /** وقيمة مبيعاتها */
  estimatedCostSales?: number;
  /** مستندات مبلغها غير مقروء فخرجت من الإجمالي (فاتورة) — الرقم اللي فوقها ناقصها */
  unreadableExcludedInvoices?: number;
  /** ونفس الحكاية للمرتجعات */
  unreadableExcludedReturns?: number;
  /** عدد حقول المبلغ اللي مش بتتقري — أي واحد منهم بيدخل في الربح والنسبة */
  unreadableFields?: number;
}

export interface ProfitCard {
  label: string;
  value: string;
  /** سطر تحت الرقم — بيسمّي السبب لما الرقم مش مقاس أو ناقص */
  note: string;
  /** `unknown` = الرقم نفسه مجهول (مش صفر) */
  tone: 'normal' | 'unknown' | 'partial';
}

const UNKNOWN = 'غير معروف';

/** البطاقات الأربع اللي بيتغير حكمها: المبيعات · التكلفة · الربح · النسبة. */
export function profitCards(input: ProfitCardsInput): {
  sales: ProfitCard;
  cost: ProfitCard;
  profit: ProfitCard;
  ratio: ProfitCard;
} {
  const sales = Number(input.sales) || 0;
  const cost = Number(input.cost) || 0;
  const knownSales = Number(input.knownSales) || 0;
  const knownNetProfit = Number(input.knownNetProfit) || 0;
  const unknownLines = Number(input.unknownCostLines) || 0;
  const unknownSales = Number(input.unknownCostSales) || 0;

  const unknownReturns = Number(input.unknownCostReturns) || 0;
  // AG-P2-M75: التقدير مش جهل — لكنه مش تأكيد كمان. رقمه بيفضل معروضاً، والربح المؤكد بيستبعده،
  // والسطر التحتي بيسمّيه باسمه (تقدير) مش باسم المجهول.
  const estimatedLines = Number(input.estimatedCostLines) || 0;
  const estimatedSales = Number(input.estimatedCostSales) || 0;
  const estimatedNote = estimatedLines > 0
    ? `${estimatedLines} بند بتكلفة مقدَّرة${estimatedSales > 0 ? ` (مبيعاتها ${formatCurrency(estimatedSales)})` : ''}`
    : '';
  // tip33: مجهول **مبلغه** (مش تكلفته) كان بيسيب الأرقام قاطعة. فاتورة مبلغها غير مقروء كانت
  // بتخرج من المبيعات والتكلفة والربح، والكارت بيعرض المتبقي كأنه الإجمالي — «0.00» و«500.00»
  // بدل «غير معروف». الرقم اللي بيتقري لوحده لازم يكون صادق لوحده؛ السطر التحتي تفصيل مش حماية.
  const excludedInvoices = Number(input.unreadableExcludedInvoices) || 0;
  const excludedReturns = Number(input.unreadableExcludedReturns) || 0;
  const unreadableFields = Number(input.unreadableFields) || 0;
  const anyUnreadable = unreadableFields > 0 || excludedInvoices > 0 || excludedReturns > 0;
  // الجزء المعروف ليه معنى (مبيعات حقيقية موجودة) ⇒ علامة على الرقم نفسه بدل «غير معروف».
  const partialMark = (value: string) => (value === UNKNOWN || value === '—' ? value : value + '+');
  const unreadableNote = [
    excludedInvoices > 0 ? `${excludedInvoices} فاتورة مبلغها غير مقروء — مش داخلة` : '',
    excludedReturns > 0 ? `${excludedReturns} مرتجع مبلغه غير مقروء — مش داخل` : '',
  ].filter(Boolean).join(' · ');
  // المبلغ المسمّى: البنود المجهولة منها مبيعات ومنها مرتجعات. لو الاقتصار على المبيعات، مرتجع
  // تالف واحد يطلع السطر «0.00 من 1 بند مش داخلة» — صفر كدّاب تاني، وهو نفس العيب اللي بنقفله.
  const amountParts = [
    unknownSales > 0 ? `مبيعاتها ${formatCurrency(unknownSales)}` : '',
    unknownReturns > 0 ? `مرتجعاتها ${formatCurrency(unknownReturns)}` : '',
  ].filter(Boolean);
  const unknownAmount = amountParts.join('، ');
  // «مفيش ولا بند معروف» — الحالة اللي الرقم فيها مش مقاس خالص.
  const notConfirmedLines = unknownLines + estimatedLines;
  const nothingKnown = notConfirmedLines > 0 && knownSales <= 0;
  const mixed = notConfirmedLines > 0 && knownSales > 0;

  const unknownReason = [
    unknownLines > 0 ? `${unknownLines} بند${unknownAmount ? ' (' + unknownAmount + ')' : ''} مفيش لها تكلفة معروفة` : '',
    estimatedNote
  ].filter(Boolean).join(' · ');

  return {
    sales: {
      label: 'إجمالي المبيعات',
      value: excludedInvoices > 0 ? partialMark(formatCurrency(sales)) : formatCurrency(sales),
      // ١٢ ديسمبر (مراجعة عدائية): الرقم ٨٠٠ جواه ٥٠٠ تكلفتها مجهولة. الملاحظة كانت بتقول
      // «منها ٥٠٠ بلا تكلفة معروفة» — يعني «مستبعدة» ملزوقة في الرقم اللي **جواها**، مش في الرقم
      // اللي بتستبعده فعلاً. السطر بقى يسمّي الجزأين بأرقامهما: المعروف التكلفة، والمجهول اللي
      // خارج الربح المؤكد — والرقم الكبير (إجمالي المبيعات) يفضل زي ما هو.
      note: [nothingKnown
        ? 'كلها بلا تكلفة معروفة — الرقم ده مبيعات، مش ربح'
        : unknownSales > 0
          ? `مبيعات تكلفتها معروفة ${formatCurrency(knownSales)} · ${unknownLines} بند تكلفته غير معروفة (مبيعاته ${formatCurrency(unknownSales)}) — مستبعدة من الربح المؤكد`
          : '', unreadableNote].filter(Boolean).join(' · '),
      tone: nothingKnown || excludedInvoices > 0 ? 'partial' : 'normal',
    },
    cost: {
      label: 'تكلفة المبيعات (FIFO)',
      value: nothingKnown ? UNKNOWN : excludedInvoices > 0 ? partialMark(formatCurrency(cost)) : formatCurrency(cost),
      note: [nothingKnown
        ? `${unknownReason} — التكلفة مش مقدرة، مش صفر`
        : mixed
          ? `على البنود المعروفة بس — ${notConfirmedLines} بند مش داخلة${unknownAmount ? ' (' + unknownAmount + ')' : ''}${estimatedNote ? ' · ' + estimatedNote : ''}`
          : '', unreadableNote].filter(Boolean).join(' · '),
      tone: nothingKnown ? 'unknown' : mixed || excludedInvoices > 0 ? 'partial' : 'normal',
    },
    profit: {
      // أي مجهول بيدخل في الربح ⇒ الربح نفسه «غير معروف». رقم ناقص بعلامة كان هيبقى غلط كمان:
      // الربح مش مجموع جزئي، هو حاصل طرح — الناقص فيه بيغيّر إشارته مش مقداره بس.
      label: nothingKnown || anyUnreadable ? 'صافي الربح' : mixed ? 'الربح المؤكد' : 'صافي الربح',
      value: nothingKnown || anyUnreadable ? UNKNOWN : formatCurrency(knownNetProfit),
      note: nothingKnown
        ? `${unknownReason} — الربح مش مقدر، مش صفر`
        : anyUnreadable
          ? [unreadableNote, 'الربح مش مقدر — مش صفر'].filter(Boolean).join(' · ')
          : mixed
            ? `${notConfirmedLines} بند مش داخلة${unknownAmount ? ' (' + unknownAmount + ')' : ''}${estimatedNote ? ' · ' + estimatedNote : ''}`
            : '',
      tone: nothingKnown || anyUnreadable ? 'unknown' : mixed ? 'partial' : 'normal',
    },
    ratio: {
      // D4 (1.7.53، مثال الشيت M29): النسبة هامش إجمالي قبل المصروفات
      // (ربح 600 على صافي بيع معروف 900 = 67%)، ونسبة الصافي بعد المصروفات
      // (500/900 = 56%) مسمّاة منفصلة في السطر التحتي — مش رقم واحد باسمين.
      label: 'نسبة الربح الإجمالي (قبل المصروفات)',
      value: anyUnreadable ? '—' : knownSales > 0 ? Math.round(((Number(input.knownGrossProfit ?? knownNetProfit) || 0) / knownSales) * 100) + '%' : '—',
      note: anyUnreadable
        ? 'النسبة مش محسوبة — فيه مبلغ غير مقروء'
        : knownSales > 0
          ? ((Number(input.expenses) || 0) > 0
            ? `نسبة صافي الربح بعد المصروفات ${Math.round((knownNetProfit / knownSales) * 100)}%`
            : '')
          : unknownLines > 0 ? 'مفيش بنود معروفة التكلفة تحسب عليها النسبة' : '',
      tone: anyUnreadable || knownSales <= 0 ? 'unknown' : 'normal',
    },
  };
}

/**
 * ٤٢ (١١ ديسمبر) — حكم **صف العميل** بنفس منطق البطاقة.
 *
 * الكارت بيقول «الربح المؤكد 100.00» والصف كان بيقول «غير معروف» لنفس العميل ونفس المبيعات —
 * جوابين على شاشة واحدة. وبعد ما اتوحّدوا، الحالة التانية ظهرت: عميل كل مبيعاته بلا تكلفة كان
 * الصف يقول «الربح المؤكد 0.00» — صفر كدّاب تاني، لأن مفيش ولا بند معروف يتبنى عليه رقم.
 *
 * فالحكم هنا واحد: مفيش ولا بند معروف ⇒ «غير معروف» · فيه خليط ⇒ «الربح المؤكد X» · كله معروف ⇒ X.
 */
export function customerRowProfit(input: {
  sales: number;
  unknownCostSales: number;
  knownProfit: number;
  unknownCostLines: number;
  /** AG-P2-M75: بنود بتكلفة **مقدَّرة** — رقمها موجود ومش مؤكد، فبتدخل قرار الصف زي المجهولة */
  estimatedCostLines?: number;
  estimatedCostSales?: number;
}): { kind: 'unknown' | 'partial' | 'known'; text: string } {
  // M-75: المقدَّر مش مؤكد — الصف ما يقراش ربحاً مؤكداً وهو مبني على تقدير.
  const unknownLines = (Number(input.unknownCostLines) || 0) + (Number(input.estimatedCostLines) || 0);
  const unknownSales = (Number(input.unknownCostSales) || 0) + (Number(input.estimatedCostSales) || 0);
  const knownProfit = Number(input.knownProfit) || 0;
  if (unknownLines > 0) {
    const knownPart = (Number(input.sales) || 0) - unknownSales;
    if (knownPart <= 0) return { kind: 'unknown', text: UNKNOWN };
    return { kind: 'partial', text: `الربح المؤكد ${formatCurrency(knownProfit)}` };
  }
  return { kind: 'known', text: formatCurrency(knownProfit) };
}
