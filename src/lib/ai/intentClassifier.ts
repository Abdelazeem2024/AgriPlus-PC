/**
 * مصنّف النوايا الهجين — Morpho-Phonetic + Entity-Aware Intent Classifier
 * =========================================================================
 */
import {
  deepNormalizeArabic,
  expandArabicToken,
  smartNormalizedSimilarity,
  tokenizeArabic
} from './arabicNormalizer';
import {
  CONCEPT_LEXICON,
  HELP_TOPIC_PATTERNS,
  UNSUPPORTED_PATTERNS
} from './lexicon';
import { extractTemporalScope } from './dateParser';
import { extractEntities } from './entityExtractor';
import type { AIIndex } from './indexCache';
import type { IntentType, ParsedClause } from './types';

const PREPARED_LEXICON = CONCEPT_LEXICON.map(rule => ({
  id: rule.id,
  weight: rule.weight,
  normPhrases: rule.phrases.map(p => deepNormalizeArabic(p)).filter(Boolean),
  normWords: rule.words.map(w => deepNormalizeArabic(w)).filter(Boolean),
  wordSet: new Set(rule.words.map(w => deepNormalizeArabic(w)).filter(Boolean))
}));

function computeConceptHits(normalized: string, tokens: string[]): Record<string, number> {
  const hits: Record<string, number> = {};
  const expandedTokens = tokens.map(t => expandArabicToken(t));
  const exactMatchedTokenIndices = new Set<number>();

  // Pass 1: exact phrase + exact lexicon word matches across all concepts
  for (const rule of PREPARED_LEXICON) {
    let score = 0;

    for (const pn of rule.normPhrases) {
      if (normalized.includes(pn)) {
        score += rule.weight * 1.45;
      }
    }

    for (let i = 0; i < tokens.length; i++) {
      const variants = expandedTokens[i];
      for (const v of variants) {
        if (rule.wordSet.has(v)) {
          score += rule.weight;
          exactMatchedTokenIndices.add(i);
          break;
        }
      }
    }

    if (score > 0) {
      hits[rule.id] = Number(score.toFixed(2));
    }
  }

  // Pass 2: fuzzy typo recovery ONLY for tokens not cleanly matched by any known concept word
  for (let i = 0; i < tokens.length; i++) {
    if (exactMatchedTokenIndices.has(i) || tokens[i].length < 3) continue;
    const variants = expandedTokens[i];

    for (const rule of PREPARED_LEXICON) {
      let bestFuzzy = 0;
      for (const v of variants) {
        if (v.length < 3) continue;
        for (const wn of rule.normWords) {
          if (wn.length < 3) continue;
          const sim = smartNormalizedSimilarity(v, wn);
          if (sim > bestFuzzy) bestFuzzy = sim;
        }
      }
      if (bestFuzzy >= 0.80) {
        hits[rule.id] = Number(((hits[rule.id] || 0) + rule.weight * bestFuzzy).toFixed(2));
      }
    }
  }

  return hits;
}

// «فلوس» كانت هنا لوحدها دليل مديونية، فأي سؤال نقدية كان بيقع على قائمة المديونين
// (todo-01M9JPZQHJ94QPJG6HFZN6PVZK). الكلمة لوحدها مش دين — لازم كلمة دين معاها.
// «مين اشترى اكتر» سؤال عن العملاء — من غير كلمة «عميل» كان بيقع على ملخص مبيعات
const BUYER_RANK_RE = /(?:مين|اللي)\s+(?:اشترى|اشتري|بيشتري|اشتروا)/;
const DEBT_STYLE_RE = /(عليه|عليها|عليهم|عليا|له|لها|لهم|ليهم|مديون|مديونيه|حساب|حسابه|رصيد|رصيده|مستحق|متبقي|باقي|عندنا)/;
/**
 * سؤال رصيد صريح على عميل مسمّى: «عنده كام فلوس» · «معاه كام» · «فلوسه كام» · «رصيده كام».
 * «فلوس» لوحدها مش علامة دين (بتيجي في أسئلة الدرج والتقارير)، فالنمط بيربطها بالعميل
 * وبصيغة السؤال. اتضاف ١١ ديسمبر بعد قياس: «حسن ابراهيم عنده كام فلوس؟» كان بيروح تعاملات.
 */
const BALANCE_QUESTION_RE = /(?:عنده|معاه|عليها|عليه|عليهم)\s+(?:كام|كم)\s+(?:فلوس|باقي|متبقي|رصيد)|(?:فلوسه|رصيده|حسابه|باقيه)\s+(?:كام|كم)/;

export function classifyClause(rawClause: string, index: AIIndex, now: Date = new Date()): ParsedClause {
  const normalized = deepNormalizeArabic(rawClause);
  const tokens = tokenizeArabic(rawClause);
  const { dateRange, comparisonPair, isFutureForecast } = extractTemporalScope(rawClause, now);
  const entities = extractEntities(rawClause, index);
  const conceptHits = computeConceptHits(normalized, tokens);

  const has = (c: string) => (conceptHits[c] || 0) > 0;
  const hit = (c: string) => conceptHits[c] || 0;

  // 1) كشف التنبؤات المستقبلية والطلبات خارج نطاق بيانات البرنامج قبل أي تخمين (A10)
  if (isFutureForecast) {
    return {
      raw: rawClause,
      normalized,
      tokens,
      dateRange: null,
      comparisonPair: null,
      isFutureForecast: true,
      entities,
      conceptHits,
      unsupportedTopic: 'forecast',
      intent: 'unsupported_feature',
      confidence: 0.98
    };
  }

  // الخزنة قبل المصروفات («الخزنة فيها كام بعد المصروفات» سؤال خزنة)،
  // والمصروفات ما تخطفش سؤال ربح («صافي الربح بعد المصروفات» سؤال ربح).
  const orderedUnsupported = [...UNSUPPORTED_PATTERNS].sort((a, b) =>
    (a.topic === 'treasury' ? -1 : 0) - (b.topic === 'treasury' ? -1 : 0));
  for (const u of orderedUnsupported) {
    if (u.topic === 'expenses' && /(ربح|ارباح|مكسب|كسبنا|كسبت)/.test(normalized)) continue;
    if (u.regex.test(normalized)) {
      return {
        raw: rawClause,
        normalized,
        tokens,
        dateRange,
        comparisonPair,
        entities,
        conceptHits,
        unsupportedTopic: u.topic,
        intent: 'unsupported_feature',
        confidence: 0.96
      };
    }
  }

  // 2) كشف المساعدة التشغيلية
  if (has('help') || /^(ازاي|كيف|طريقه|خطوات|شرح)(?:\s|$)/.test(normalized)) {
    for (const hp of HELP_TOPIC_PATTERNS) {
      if (hp.regex.test(normalized)) {
        return {
          raw: rawClause,
          normalized,
          tokens,
          dateRange,
          comparisonPair,
          entities,
          conceptHits,
          helpTopic: hp.topic,
          intent: 'operational_help',
          confidence: 0.95
        };
      }
    }
    // P9: ازاي/كيف + فعل تشغيلي = مساعدة، حتى لو الكلام فيه مبيعات/ربح/دين.
    const operationalVerb = /^(?:ازاي|كيف)\s+(?:اعمل|اضيف|اسجل|انشئ|احسب|اطبع|اصدر|اعدل|احذف|الغي|افتح|اغير|ابيع|اشتري|اخد|اعرض|اشوف|اراجع|اصحح)(?:\s|$)/.test(normalized);
    if (operationalVerb || (/^(ازاي|كيف|طريقه|علمني)(?:\s|$)/.test(normalized) && !has('sales') && !has('profit') && !has('debt'))) {
      return {
        raw: rawClause,
        normalized,
        tokens,
        dateRange,
        comparisonPair,
        entities,
        conceptHits,
        helpTopic: 'general',
        intent: 'operational_help',
        confidence: 0.85
      };
    }
  }

  // 3) نظام النقاط المتوازن لكل نية
  // قاعدة المالك ١٤:٣٢: المساعد ناقل — السؤال الجمعي بيحدد النية.
  // سؤال عن «الأصناف» ما يتجاوبش بحساب عميل/عملاء، وسؤال عن «العملاء» ما يتجاوبش بقائمة أصناف.
  const mentionsStockNoun = /(?:^|\s)(?:مخزون|المخزون|مخزوني|رصيد|الرصيد|ارصده|الارصده|اصناف|الاصناف|منتجات|المنتجات|بضاعه|البضاعه|صنف|الصنف)(?=\s|$)/.test(normalized);
  const pluralProducts = /(?:^|\s)(?:الاصناف|اصناف|المنتجات|منتجات|البضاعه|بضاعه)(?=\s|$)/.test(normalized);
  const pluralCustomers = /(?:^|\s)(?:العملاء|الزباين|عملاء|زباين)(?=\s|$)/.test(normalized);
  const contradictsSubject = (intent: IntentType): boolean => {
    if (pluralProducts) {
      // حد رقمي في سؤال عن أصناف = فلتر على الرصيد، مش ترتيب («الأكثر مبيعاً»)
      if (entities.thresholdAmount && intent === 'top_selling_products') return true;
      return intent === 'customers_with_debt' || intent === 'customer_debt' || intent === 'top_customers' || intent === 'late_customers';
    }
    if (pluralCustomers) return intent === 'available_products' || intent === 'top_selling_products' || intent === 'low_stock' || intent === 'product_stock';
    return false;
  };

  const scores: Partial<Record<IntentType, number>> = {};
  const add = (intent: IntentType, val: number) => {
    scores[intent] = (scores[intent] || 0) + val;
  };

  const hasCustomerSignal = Boolean(entities.customer || entities.customerAmbiguous);
  const hasRepSignal = Boolean(entities.representative || entities.representativeAmbiguous);
  const hasProductSignal = Boolean(entities.product || entities.productAmbiguous);

  // منع A3: "آخر 7 أيام / آخر أسبوع / آخر 3 شهور / آخر سنة" تعني فترة زمنية لا آخر فاتورة
  const isTemporalLastPhrase = /(?:^|\s)اخر\s+(?:\d+|يوم|يومين|ايام|اسبوع|اسبوعين|اسابيع|شهر|شهرين|شهور|اشهر|سنه|سنين|اعوام)(?=\s|$)/.test(normalized);
  const hasRealLastItem = !isTemporalLastPhrase && (has('last_item') || /(اخر فاتوره|اخر تحصيل|اخر معامله|اخر دفع|اخر سداد)/.test(normalized));

  // C: «اشترينا بكام» مشتريات المحل من الموردين، مش مبيعات للعملاء.
  const isPurchaseReceiptPhrase = has('purchases') && /(مشتريات|شراء|مورد|موردين|استلام|استلمت|توريد|اشترينا|اشتريت|مشترياتنا)/.test(normalized);

  // --- الفواتير المحددة ---
  if (entities.invoice || entities.invoiceNumberQuery) {
    add('invoice_lookup', 18);
  }
  if (hasRealLastItem && (has('invoice_entity') || /(اخر فاتوره|احدث فاتوره)/.test(normalized))) {
    if (hasCustomerSignal) {
      add('customer_last_invoice', 17 + hit('sales'));
    } else if (!hasRepSignal) {
      add('last_invoice', 17 + hit('sales'));
    }
  }

  // C: نفي صريح مع بديل مطلوب — «مش عايز الأرباح عايز المبيعات»:
  // البديل اللي بعد «عايز» التانية هو النية، والمنفي بيخرج خالص.
  const negatedWanted = /(?:مش عايز|مش عاوز|لا اريد|مش محتاج|مش عايزه)\s+[^؟?]*?(?:عايز|عاوز|محتاج|اريد)\s+(المبيعات|مبيعات|الارباح|ارباح|التحصيلات|تحصيلات|المشتريات|مشتريات|المرتجعات|مرتجعات)/.exec(normalized);
  if (negatedWanted) {
    const wanted = negatedWanted[1];
    if (/مبيعات/.test(wanted)) add('sales_summary', 30);
    else if (/ارباح/.test(wanted)) add('profit_summary', 30);
    else if (/تحصيلات/.test(wanted)) add('collections_summary', 30);
    else if (/مشتريات/.test(wanted)) add('purchases_summary', 30);
    else if (/مرتجعات/.test(wanted)) add('returns_summary', 30);
  }

  // C: «مين العملاء اللي ما اشتروش الشهر ده؟» — اللي ما اشتراش في
  // الفترة، مش ملخص مبيعات ومش متأخرين سداد.
  if (/(ما اشتروش|ماشتروش|مش بيشتروا|ما اشتراش|لم يشتروا|ما اشترتش|مشتراش|ما جابش بضاعه)/.test(normalized)
    && (has('customers') || /^مين/.test(normalized) || pluralCustomers)) {
    add('inactive_customers', 30);
  }

  // --- الأرباح ---
  // PC-098 (مقاس ١٥ ديسمبر): «ربح سماد ب» كان بيرجع «رصيد الصنف — سماد ب» (أرقام مخزون تُقرأ كأنها
  // ربح). النية دي بتخص صنفاً معيّناً ومش بتستخدم أي رقم مخزون.
  if (has('profit') && hasProductSignal) {
    add('product_profit', 22 + hit('profit'));
  }
  // «سعر سماد ب» كان بيرجع «رصيد الصنف» — رقم مخزون على سؤال سعر. النية دي بترد بسعر البيع/الشراء.
  if (hasProductSignal && /(?:^|\s)(سعر|السعر|بكام|بكم|سعره|سعرها|تمن|ثمن|تمنه|ثمنه)(?=\s|$)/.test(normalized) && !has('profit')) {
    add('product_price', 21);
  }
  // «خصم سماد ب» كان بيرد بمبيعات الصنف — رقم صحيح على سؤال تاني.
  if (hasProductSignal && /(?:^|\s)(خصم|خصومات|الخصم|الخصومات)(?=\s|$)/.test(normalized)) {
    add('product_discount', 21);
  }
  if (has('profit') && !negatedWanted) {
    if (comparisonPair || has('comparison')) {
      add('profit_comparison', 14 + hit('profit'));
    } else if (has('ranking_top') && (has('stock') || /(?:^|\s)(منتج|منتجات|صنف|اصناف)(?=\s|$)/.test(normalized))) {
      add('top_profitable_products', 14 + hit('profit'));
    } else if (
      hasCustomerSignal ||
      (has('customers') && !/(?:^|\s)(الشهر|اليوم|النهارده|السنه)(?=\s|$)/.test(normalized))
    ) {
      add('profit_by_customer', 13 + hit('profit'));
    } else {
      add('profit_summary', 12 + hit('profit'));
    }
  }

  // --- المتأخرون في السداد ---
  if (has('late') && (has('customers') || has('debt') || has('collections') || /متاخرين/.test(normalized))) {
    add('late_customers', 15 + hit('late'));
  }

  // --- المندوبون (موردون) وعملاء المندوب والمشتريات (A8, A14) ---
  if (/(عملاء المندوب|عملاء التابعين|العملاء التابعين|عملاء.*مندوب|العملاء بتوع المندوب)/.test(normalized)) {
    add('rep_customers', 18 + hit('representatives'));
  } else if (has('representatives') || (hasRepSignal && !entities.customer)) {
    if (has('sales') && !isPurchaseReceiptPhrase && /(مبيعات|بيع|باع)/.test(normalized)) {
      add('sales_by_rep', 16 + hit('sales'));
    } else if (hasRepSignal) {
      if (isPurchaseReceiptPhrase || /(استلام|استلمت|مستلم|مدفوعات|دفعات|كشف|تعاملات|حركات|مرتجع)/.test(normalized) || hasRealLastItem) {
        add('rep_purchases_and_payments', 16 + hit('representatives'));
      } else {
        add('rep_balance', 14 + hit('representatives'));
      }
    } else if (isPurchaseReceiptPhrase && !/(رصيد|ارصده|مديونيه|مستحق للمندوبين|حسابات المندوبين)/.test(normalized)) {
      add('purchases_summary', 17 + hit('purchases'));
    } else if (/(مندوبين|موردين|كل المندوبين|المندوبين|حسابات المندوبين|ارصده.*مندوبين)/.test(normalized)) {
      add('all_reps_balances', 14 + hit('representatives'));
    }
  } else if (isPurchaseReceiptPhrase && !hasCustomerSignal) {
    add('purchases_summary', 17 + hit('purchases'));
  }

  // --- المرتجعات ---
  if (has('returns') && !has('profit') && !has('collections')) {
    add('returns_summary', 13 + hit('returns'));
  }

  // --- التحصيلات مقابل المبيعات ---
  if (
    (has('collections') && (has('sales') || /نسبه التحصيل|مقابل/.test(normalized)) && /(باقي تحصيل|مقارنه|نسبه|مقابل|متبقي تحصيل|من المبيعات)/.test(normalized)) ||
    /(باقي تحصيل|متبقي تحصيل|لم يحصل|ما اتحصلش)/.test(normalized)
  ) {
    add('collections_vs_sales', 16 + hit('collections'));
  }

  // --- التحصيلات ---
  if (has('collections')) {
    if (hasCustomerSignal && hasRealLastItem) {
      add('customer_last_collection', 16 + hit('collections'));
    } else if (/(مين دفع|مين سدد|دفعوا|سددوا|سدد جزء|اللي دفعو|العملاء اللي دفعوا)/.test(normalized)) {
      add('collections_payers', 15 + hit('collections'));
    } else if (entities.customer && !has('sales')) {
      add('customer_transactions', 12 + hit('collections'));
    } else {
      add('collections_summary', 10 + hit('collections'));
    }
  }

  // --- المخزون والأصناف ---
  if (has('low_stock') || entities.zeroStockOnly) {
    add('low_stock', 15 + hit('low_stock'));
  }
  if (has('stagnant')) {
    add('stagnant_products', 16 + hit('stagnant'));
  }
  if (has('valuation')) {
    add('inventory_valuation', 15 + hit('valuation'));
  }
  if (has('movements') && !/(تاريخ تعامل|سجل تعاملات)/.test(normalized)) {
    add('product_movements', 14 + hit('movements'));
  }
  if (
    has('ranking_top') &&
    (has('stock') || /(?:^|\s)(منتج|صنف|اصناف|منتجات|مبيد|مبيدات)(?=\s|$)/.test(normalized)) &&
    !has('profit')
  ) {
    add('top_selling_products', 15 + hit('sales'));
  }
  if (
    (has('stock') || entities.categoryFilter) &&
    /(متاح|متاحه|موجوده|كل الاصناف|قائمه|عرض المنتجات|اعرض المنتجات|بضاعه موجوده)/.test(normalized) &&
    !hasProductSignal &&
    !has('stagnant') &&
    !has('sales')
  ) {
    add('available_products', 12 + hit('stock'));
  }
  if (hasProductSignal) {
    if (has('movements')) {
      add('product_movements', 16);
    } else if (has('sales') && /(مبيعات|اتباع|اتصرف|بعت كام|بعنا كام)/.test(normalized)) {
      add('sales_by_product', 15 + hit('sales'));
    } else {
      add('product_stock', 13 + hit('stock'));
    }
  } else if (
    // قاعدة ١٤:٣٢: لازم اسم مخزون صريح (مخزون/رصيد/أصناف/منتجات/بضاعة). «كمية» لوحدها كلمة مخزون
    // في المعجم، فكان سؤال زي «كمية المطر في أسوان» بياخد نية «المنتجات المتاحة» ويجاوب بثقة.
    mentionsStockNoun &&
    !has('low_stock') && !has('stagnant') && !has('valuation') && !has('movements') &&
    !has('ranking_top') && !has('sales') && !entities.zeroStockOnly
  ) {
    add('available_products', 8);
  }
  // «الأصناف اللي مخزونها أكبر من 50» سؤال عن رصيد مخزون بحد رقمي — مش ترتيب مبيعات
  if (pluralProducts && entities.thresholdAmount) {
    add('available_products', 18);
  }

  // --- المبيعات ---
  if (has('sales') && !isPurchaseReceiptPhrase) {
    if (comparisonPair || has('comparison')) {
      add('sales_comparison', 15 + hit('sales'));
    } else if (/(اكتر فتره|اعلي فتره|اعلي شهر|اكتر شهر|اعلي يوم|افضل شهر|امتى بعنا اكتر)/.test(normalized)) {
      add('best_sales_period', 16 + hit('sales'));
    } else if (has('ranking_top') && (has('customers') || BUYER_RANK_RE.test(normalized)) && !has('debt')) {
      add('top_customers', 15 + hit('sales'));
    } else if (has('ranking_top') && (has('stock') || /منتج|صنف/.test(normalized)) && !has('profit')) {
      add('top_selling_products', 16 + hit('sales'));
    } else if (hasProductSignal) {
      add('sales_by_product', 14 + hit('sales'));
    } else if (hasCustomerSignal && !hasRealLastItem) {
      add('customer_transactions', 11 + hit('sales'));
    } else if (!hasRealLastItem && !hasRepSignal) {
      add('sales_summary', 9 + hit('sales'));
    }
  }

  // نفي المديونية: «اللي مش عليهم فلوس» قائمة عملاء بلا دين، مش مديونين.
  if ((entities as any).negatedDebt) add('customers_with_debt', 18);

  // --- العملاء والمديونيات (A2 & A7) ---
  if (has('ranking_top') && has('customers') && !has('debt') && !has('profit') && !/(عليه|عليهم|فلوس|مديون|مديونيه)/.test(normalized)) {
    add('top_customers', 14);
  }
  if ((has('ranking_top') && (has('debt') || /(عليه|فلوس|مديون|مديونيه)/.test(normalized))) && !hasCustomerSignal) {
    add('customers_with_debt', 17);
  }
  // C: جمع صريح + حد/مديونية = قائمة، حتى لو اسم عميل اتطابق بالغلط
  // («العملاء اللي عليهم أكتر من ألف» كانت بتجاوب بعميل واحد).
  const pluralDebtList = pluralCustomers && (Boolean(entities.thresholdAmount) || has('debt')
    || /(عليهم|مديون|مديونيه|فلوس)/.test(normalized));
  if (pluralDebtList) add('customers_with_debt', 24);

  if (hasCustomerSignal) {
    if (/(كشف حساب|تعاملات|سجل|فواتير وتحصلات|تاريخ تعامل)/.test(normalized)) {
      add('customer_transactions', 15);
    } else if (!pluralDebtList && !hasRealLastItem && (has('debt') || DEBT_STYLE_RE.test(normalized) || BALANCE_QUESTION_RE.test(normalized) || tokens.length <= 4)) {
      add('customer_debt', 13);
    }
    // قرار ١١ ديسمبر (تودو المساعد): **مفيش سقوط على نية قريبة**. كان هنا فرع افتراضي
    // `add('customer_transactions', 9)` لأي سؤال فيه اسم عميل مش مفهوم — فـ«حسن ابراهيم عنده
    // كام فلوس؟» كان بياخد **شاشة تعاملات** بدل الرصيد، بثقة. سؤال مش مفهوم ⇒ `unknown`
    // (والرفض الأمين)، مش إجابة عن سؤال تاني.
  } else if (has('customers') && (
    has('debt') ||
    // صيغة الجمع نفسها كافية: «العملاء اللي عليهم أقل من 50» كانت بتقع على مسار العميل الواحد
    // لأن النية كانت بتتحسب من كلمة تصنيف (ranking) مع «عليهم»، و«أقل» مش كلمة تصنيف.
    /(?:العملاء|الزباين|عملاء|زباين)\s+(?:اللي\s+|الذين\s+|الي\s+)?(?:عليهم|عليه|عليها)/.test(normalized) ||
    /(مين عليهم|عملاء عليهم|عليه فلوس|عليهم فلوس|فلوس بره|زباين عليهم)/.test(normalized)
  )) {
    add('customers_with_debt', 15);
  } else if (!hasRepSignal && !hasProductSignal && (has('debt') || /(مين عليه فلوس|مين عليهم فلوس|اجمالي المديونيات|المديونيات|كام بره|الفلوس اللي بره|مين مديون|المديونين|عليهم فلوس|اكبر مديونيه)/.test(normalized))) {
    add('customers_with_debt', 14);
  }

  // اختيار النية الأعلى نقاطاً
  let bestIntent: IntentType = 'unknown';
  let bestScore = 0;
  for (const [intentKey, sc] of Object.entries(scores) as [IntentType, number][]) {
    if (sc > bestScore) {
      bestScore = sc;
      bestIntent = intentKey;
    }
  }

  if (bestIntent !== 'unknown' && contradictsSubject(bestIntent)) bestIntent = 'unknown';

  if (bestIntent === 'unknown' && !hasCustomerSignal && !hasRepSignal && !hasProductSignal && !pluralProducts) {
    if (/^(?:مين|كم|كام)\s+(?:عليه|عليهم|مديون)/.test(normalized) || /(فلوس بره|مديونيه)/.test(normalized)) {
      bestIntent = 'customers_with_debt';
      bestScore = 7;
    } else if (DEBT_STYLE_RE.test(normalized)) {
      bestIntent = 'customer_debt';
      bestScore = 5.5;
    }
  }

  const confidence = bestIntent === 'unknown' ? 0 : Math.min(0.99, bestScore / 16);

  return {
    raw: rawClause,
    normalized,
    tokens,
    dateRange,
    comparisonPair,
    isFutureForecast,
    entities,
    conceptHits,
    intent: bestIntent,
    confidence
  };
}
