/**
 * مستخرج الكيانات الآمن — مع كشف التعدد والغموض (Anti-Guessing)
 * ===============================================================
 * - يطابق العملاء بالاسم والهاتف.
 * - يطابق المندوبين بالاسم والشركة والهاتف.
 * - يطابق الأصناف بالاسم والاسم التجاري والمادة الفعالة والشركة والتصنيف.
 * - يلتقط أرقام الفواتير، المحددات الرقمية (أعلى N)، وأدوات النفي والاستثناء.
 */
import type { Customer, Representative, Product, Invoice } from '../../types';
import {
  deepNormalizeArabic,
  extractContentKeywords,
  smartNormalizedSimilarity
} from './arabicNormalizer';
import { PRODUCT_CATEGORIES } from '../utils';
import type { EntityExtractionResult, EntityMatch } from './types';
import type { AIIndex } from './indexCache';

function containsWholePhrase(haystack: string, phrase: string): boolean {
  if (phrase.length < 4) return false;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(phrase, pos);
    if (idx === -1) return false;
    const beforeOk = idx === 0 || haystack.charCodeAt(idx - 1) === 32;
    const end = idx + phrase.length;
    const afterOk = end === haystack.length || haystack.charCodeAt(end) === 32;
    if (beforeOk && afterOk) return true;
    pos = idx + 1;
  }
}

function stripArabicPrefixToken(qw: string): string {
  if (qw.length >= 5 && /^(وال|فال|بال|كال)/.test(qw)) return qw.slice(3);
  if (qw.length >= 4 && /^(ال|لل|ول|فل|بل|كل)/.test(qw)) return qw.slice(2);
  if (qw.length >= 4 && /^(و|ف|ب|ل)/.test(qw)) return qw.slice(1);
  return qw;
}

function expandQueryTokensForName(keywords: string[]): string[] {
  const out = new Set<string>();
  for (const qw of keywords) {
    out.add(qw);
    const stripped = stripArabicPrefixToken(qw);
    if (stripped && stripped !== qw) {
      out.add(stripped);
      if (stripped.length >= 4 && stripped.startsWith('ال')) {
        out.add(stripped.slice(2));
      }
    }
  }
  return Array.from(out);
}

function tokenMatchesCandidateWord(qw: string, cw: string): boolean {
  const qStripped = stripArabicPrefixToken(qw);
  const cStripped = stripArabicPrefixToken(cw);
  if (qw === cw || qStripped === cw || qw === cStripped || qStripped === cStripped) {
    return true;
  }
  if (qStripped.length >= 3 && cw.startsWith(qStripped)) return true;
  if (qw.length >= 3 && cw.startsWith(qw)) return true;
  return false;
}

function scoreNamedMatch(
  queryNormalized: string,
  queryKeywords: string[],
  expandedKeywords: string[],
  candidateNameNormalized: string,
  candidateWords: string[],
  allowFuzzy: boolean
): { score: number; kind: 'exact' | 'partial' | 'fuzzy' } | null {
  if (!candidateNameNormalized || !queryNormalized) return null;

  if (candidateNameNormalized === queryNormalized) {
    return { score: 1.0, kind: 'exact' };
  }

  if (containsWholePhrase(queryNormalized, candidateNameNormalized)) {
    return { score: 0.99, kind: 'exact' };
  }

  const candWithoutAl = candidateWords.map(stripArabicPrefixToken);
  const queryWithoutNums = queryKeywords.filter(k => !/^\d+(?:\.\d+)?$/.test(k));

  if (expandedKeywords.length === 0 || candidateWords.length === 0) return null;

  // تطابق جميع كلمات المرشح حرفياً أولاً (بما في ذلك بعد تجريد الـ/و/ب/ل)
  const allCandExact = candidateWords.every((cw, i) => {
    const cs = candWithoutAl[i];
    return expandedKeywords.includes(cw) || (cs.length >= 3 && expandedKeywords.includes(cs));
  });
  if (allCandExact) {
    return { score: 0.94, kind: 'partial' };
  }

  // احتواء كلمات السؤال الاسمية داخل اسم المرشح (مع منع التطابق البادئ لأقل من 3 حروف مثل "اح")
  if (queryWithoutNums.length > 0) {
    const allQueryExact = queryWithoutNums.every(qw =>
      candidateWords.some(cw => tokenMatchesCandidateWord(qw, cw))
    );
    if (allQueryExact) {
      const coverage = queryWithoutNums.length / candidateWords.length;
      return { score: 0.78 + coverage * 0.14, kind: 'partial' };
    }
  }

  if (!allowFuzzy) return null;

  // المرحلة التقريبية للأخطاء الإملائية
  const allCandWordsPresent = candidateWords.every((cw, idx) => {
    const cs = candWithoutAl[idx];
    return expandedKeywords.some(
      qw =>
        qw === cw ||
        qw === cs ||
        (qw.length >= 3 && Math.abs(qw.length - cw.length) <= 1 && smartNormalizedSimilarity(qw, cw) >= 0.88) ||
        (qw.length >= 3 && cs.length >= 3 && Math.abs(qw.length - cs.length) <= 1 && smartNormalizedSimilarity(qw, cs) >= 0.88)
    );
  });
  if (allCandWordsPresent) {
    return { score: 0.91, kind: 'partial' };
  }

  let totalSim = 0;
  let matchedWords = 0;
  for (const qw of expandedKeywords) {
    if (qw.length < 3 || /^\d+$/.test(qw)) continue;
    let bestWordSim = 0;
    for (let j = 0; j < candidateWords.length; j++) {
      const cw = candidateWords[j];
      const cs = candWithoutAl[j];
      if (cw.length >= 3 && Math.abs(qw.length - cw.length) <= Math.ceil(Math.max(qw.length, cw.length) * 0.35)) {
        const sim = smartNormalizedSimilarity(qw, cw);
        if (sim > bestWordSim) bestWordSim = sim;
      }
      if (cs !== cw && cs.length >= 3 && Math.abs(qw.length - cs.length) <= Math.ceil(Math.max(qw.length, cs.length) * 0.35)) {
        const sim2 = smartNormalizedSimilarity(qw, cs);
        if (sim2 > bestWordSim) bestWordSim = sim2;
      }
    }
    if (bestWordSim >= 0.78) {
      matchedWords++;
      totalSim += bestWordSim;
    }
  }
  if (matchedWords === 0) return null;
  const avg = totalSim / Math.max(queryWithoutNums.length || 1, candidateWords.length);
  if (avg >= 0.62) {
    return { score: avg * 0.85, kind: 'fuzzy' };
  }
  return null;
}

function resolveCandidateList<T extends { id: string; name: string }>(
  matches: EntityMatch<T>[]
): { winner?: EntityMatch<T>; candidates: EntityMatch<T>[]; ambiguous: boolean } {
  if (matches.length === 0) return { candidates: [], ambiguous: false };
  const sorted = [...matches].sort((a, b) => b.score - a.score);
  const top = sorted[0];

  if (top.matchedBy === 'exact' || top.matchedBy === 'phone' || top.matchedBy === 'code') {
    const closeExact = sorted.filter(m => m.score >= 0.98 && m.item.id !== top.item.id);
    if (closeExact.length === 0) {
      return { winner: top, candidates: sorted.slice(0, 6), ambiguous: false };
    }
  }

  const closeCompetitors = sorted.filter(m => top.score - m.score <= 0.08 && m.score >= 0.65);
  if (closeCompetitors.length >= 2) {
    return {
      winner: undefined,
      candidates: closeCompetitors.slice(0, 6),
      ambiguous: true
    };
  }

  return { winner: top, candidates: sorted.slice(0, 6), ambiguous: false };
}

function extractThresholdFilter(n: string): EntityExtractionResult['thresholdAmount'] {
  // تجنب تفسير التواريخ أو ساعات محددة كحدود مالية
  const sanitized = n
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ');

  const betweenMatch = /من\s+(\d+(?:\.\d+)?)\s+(?:الي|ل|لحد|حتي)\s+(\d+(?:\.\d+)?)(?:\s*(?:جنيه|ج|وحده|عبوه))?/.exec(sanitized);
  if (betweenMatch) {
    const a = Number(betweenMatch[1]);
    const b = Number(betweenMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { operator: 'between', min: Math.min(a, b), max: Math.max(a, b) };
    }
  }

  const gtMatch = /(?:اكتر|اكثر|اكبر|اعلي|ازيد|فوق)\s*(?:من)?\s*(\d+(?:\.\d+)?)/.exec(sanitized);
  if (gtMatch) {
    const v = Number(gtMatch[1]);
    if (Number.isFinite(v)) return { operator: 'gt', min: v };
  }

  const ltMatch = /(?:اقل|تحت|اصغر)\s*(?:من)?\s*(\d+(?:\.\d+)?)/.exec(sanitized);
  if (ltMatch) {
    const v = Number(ltMatch[1]);
    if (Number.isFinite(v)) return { operator: 'lt', max: v };
  }

  return undefined;
}

export function extractEntities(rawText: string, index: AIIndex): EntityExtractionResult {
  const n = deepNormalizeArabic(rawText);

  let mainText = n;
  let exclusionText = '';
  const exclMatch = /(?:^|\s)(ما عدا|ماعدا|باستثناء|بدون|من غير|غير)\s+(.+)$/.exec(n);
  if (exclMatch) {
    mainText = n.slice(0, exclMatch.index).trim();
    exclusionText = exclMatch[2].trim();
  }

  const rawKeywords = extractContentKeywords(mainText);
  const contentKeywords = rawKeywords.filter(k => !/^\d+(?:\.\d+)?$/.test(k));
  const expandedKeywords = expandQueryTokensForName(contentKeywords);
  const phoneTokens = mainText.match(/\b0\d{7,11}\b/g) || [];
  const invCodeMatch = /\b(inv[- ]?\d{4,}[- ]?\d*|inv-\S+)\b/i.exec(rawText);

  // جمع كل كلمات المناطق المسجلة حتى لا تعيق مطابقة اسم العميل ("أحمد اللي في بنها")
  const knownRegionWords = new Set<string>();
  for (const c of index.customers) {
    for (const rw of c.regionWords) knownRegionWords.add(rw);
  }
  const personNameKeywords = contentKeywords.filter(k => !knownRegionWords.has(stripArabicPrefixToken(k)) && !knownRegionWords.has(k));
  const personSearchKeywords = personNameKeywords.length > 0 ? personNameKeywords : contentKeywords;
  const personExpanded = expandQueryTokensForName(personSearchKeywords);

  // 1) البحث عن فاتورة برقمها
  // M-100: الرقم لازم يطابق الرقم نفسه، مش أي جزء من نص الفاتورة. `includes` كان بيطابق
  // جزء من **تاريخ** الفاتورة («1211» جوّه 20261211)، و`find` كان بياخد أول واحد في المصفوفة
  // مش الأقرب — فسؤال «فاتورة رقم 1211» كان بيرجّع فاتورة تانية خالص.
  const invoiceTail = (num: string): string => {
    const parts = String(num || '').toUpperCase().split('-').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  };
  const pickInvoiceByNumber = (q: string): { inv?: Invoice; count: number } => {
    const exact = index.invoicesByNumber.get(q);
    if (exact) return { inv: exact, count: 1 };
    const byTail = index.invoices.filter(i => invoiceTail(i.number) === q);
    if (byTail.length === 0) return { count: 0 };
    // أكتر من فاتورة بنفس الرقم النهائي: الأحدث تتعرض، والنتيجة لازم تقول إن فيه غيرها
    const newest = [...byTail].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    return { inv: newest, count: byTail.length };
  };

  let matchedInvoice: Invoice | undefined;
  let invoiceNumberQuery: string | undefined;
  let invoiceNumberMatchCount = 0;
  if (invCodeMatch) {
    invoiceNumberQuery = invCodeMatch[1].toUpperCase();
    const picked = pickInvoiceByNumber(invoiceNumberQuery);
    matchedInvoice = picked.inv;
    invoiceNumberMatchCount = picked.count;
  } else {
    const invNumWithWord = /(?:فاتوره|الفاتوره)\s*(?:#|رقم)?\s*([0-9]{3,})/.exec(n)
      || /(?:^|\s)رقم\s*([0-9]{4,})/.exec(n);
    if (invNumWithWord) {
      const numCandidate = invNumWithWord[1];
      const looksLikeMobile = /^01[0125]\d{8}$/.test(numCandidate);
      if (!looksLikeMobile || /فاتوره/.test(n)) {
        invoiceNumberQuery = numCandidate;
        const picked = pickInvoiceByNumber(numCandidate);
        matchedInvoice = picked.inv;
        invoiceNumberMatchCount = picked.count;
      }
    }
  }

  // 2) العملاء (مرحلة سريعة + فحص التوافق مع المنطقة A15)
  const customerMatches: EntityMatch<Customer>[] = [];
  for (const entry of index.customers) {
    if (phoneTokens.some(p => entry.phoneNorm && entry.phoneNorm.includes(p))) {
      customerMatches.push({ item: entry.raw, score: 1.0, matchedBy: 'phone' });
      continue;
    }
    const res = scoreNamedMatch(mainText, personSearchKeywords, personExpanded, entry.nameNorm, entry.words, false);
    if (res) {
      let score = res.score;
      // تمييز المنطقة إذا ذُكرت في السؤال ("أحمد اللي في بنها")
      if (entry.regionWords.length > 0 && contentKeywords.some(k => entry.regionWords.includes(stripArabicPrefixToken(k)) || entry.regionWords.includes(k))) {
        score = Math.min(0.99, score + 0.16);
      }
      customerMatches.push({ item: entry.raw, score, matchedBy: res.kind });
    }
  }
  if (customerMatches.length === 0 && personExpanded.length > 0) {
    for (const entry of index.customers) {
      const res = scoreNamedMatch(mainText, personSearchKeywords, personExpanded, entry.nameNorm, entry.words, true);
      if (res) {
        let score = res.score;
        if (entry.regionWords.length > 0 && contentKeywords.some(k => entry.regionWords.includes(stripArabicPrefixToken(k)) || entry.regionWords.includes(k))) {
          score = Math.min(0.96, score + 0.16);
        }
        customerMatches.push({ item: entry.raw, score, matchedBy: res.kind });
      }
    }
  }
  const custResolved = resolveCandidateList(customerMatches);

  // 3) المندوبون
  const repMatches: EntityMatch<Representative>[] = [];
  for (const entry of index.representatives) {
    if (phoneTokens.some(p => entry.phoneNorm && entry.phoneNorm.includes(p))) {
      repMatches.push({ item: entry.raw, score: 1.0, matchedBy: 'phone' });
      continue;
    }
    const res = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.nameNorm, entry.words, false);
    if (res) {
      repMatches.push({ item: entry.raw, score: res.score, matchedBy: res.kind });
    } else if (entry.companyWords.length > 0 && expandedKeywords.length > 0) {
      const compRes = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.companyNorm, entry.companyWords, false);
      if (compRes) repMatches.push({ item: entry.raw, score: compRes.score * 0.9, matchedBy: compRes.kind });
    }
  }
  if (repMatches.length === 0 && expandedKeywords.length > 0) {
    for (const entry of index.representatives) {
      const res = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.nameNorm, entry.words, true);
      if (res) {
        repMatches.push({ item: entry.raw, score: res.score, matchedBy: res.kind });
      } else if (entry.companyWords.length > 0) {
        const compRes = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.companyNorm, entry.companyWords, true);
        if (compRes) repMatches.push({ item: entry.raw, score: compRes.score * 0.9, matchedBy: compRes.kind });
      }
    }
  }
  const repResolved = resolveCandidateList(repMatches);

  // 4) الأصناف (الاسم + التجاري + المادة الفعالة — مع تجريد الـ مثل "التوبسين")
  const productMatches: EntityMatch<Product>[] = [];
  for (const entry of index.products) {
    const res = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.nameNorm, entry.words, false);
    if (res) {
      productMatches.push({ item: entry.raw, score: res.score, matchedBy: res.kind });
      continue;
    }
    if (entry.tradeWords.length > 0 && expandedKeywords.length > 0) {
      const tRes = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.tradeNorm, entry.tradeWords, false);
      if (tRes) {
        productMatches.push({ item: entry.raw, score: tRes.score * 0.95, matchedBy: 'trade' });
        continue;
      }
    }
    if (entry.ingredientWords.length > 0 && expandedKeywords.length > 0) {
      const iRes = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.ingredientNorm, entry.ingredientWords, false);
      if (iRes) productMatches.push({ item: entry.raw, score: iRes.score * 0.9, matchedBy: 'ingredient' });
    }
  }
  const hasProductKeywordHint = /(صنف|اصناف|منتج|منتجات|مبيد|مبيدات|سماد|بذور|عبوه|لتر|كيلو|كجم|مخزون|رصيد|بيع|باع|بعت|اتباع|حركه|سحب)/.test(n);
  const exactPersonAlreadyMatched =
    (custResolved.winner?.matchedBy === 'exact' || custResolved.winner?.matchedBy === 'phone') ||
    (repResolved.winner?.matchedBy === 'exact' || repResolved.winner?.matchedBy === 'phone');

  if (productMatches.length === 0 && expandedKeywords.length > 0 && !(exactPersonAlreadyMatched && !hasProductKeywordHint)) {
    for (const entry of index.products) {
      const res = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.nameNorm, entry.words, true);
      if (res) {
        productMatches.push({ item: entry.raw, score: res.score, matchedBy: res.kind });
        continue;
      }
      if (entry.tradeWords.length > 0) {
        const tRes = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.tradeNorm, entry.tradeWords, true);
        if (tRes) {
          productMatches.push({ item: entry.raw, score: tRes.score * 0.95, matchedBy: 'trade' });
          continue;
        }
      }
      if (entry.ingredientWords.length > 0) {
        const iRes = scoreNamedMatch(mainText, contentKeywords, expandedKeywords, entry.ingredientNorm, entry.ingredientWords, true);
        if (iRes) productMatches.push({ item: entry.raw, score: iRes.score * 0.9, matchedBy: 'ingredient' });
      }
    }
  }
  const prodResolved = resolveCandidateList(productMatches);

  // 5) استثناءات النفي
  const excludedCustomers: Customer[] = [];
  let excludedRep: Representative | undefined;
  const excludedTextHints: string[] = [];
  if (exclusionText) {
    const exclKeywords = extractContentKeywords(exclusionText);
    const exclExpanded = expandQueryTokensForName(exclKeywords);
    for (const entry of index.customers) {
      const res = scoreNamedMatch(exclusionText, exclKeywords, exclExpanded, entry.nameNorm, entry.words, true);
      if (res && res.score >= 0.72) excludedCustomers.push(entry.raw);
    }
    for (const entry of index.representatives) {
      const res = scoreNamedMatch(exclusionText, exclKeywords, exclExpanded, entry.nameNorm, entry.words, true);
      if (res && res.score >= 0.75) {
        excludedRep = entry.raw;
        break;
      }
    }
    if (exclKeywords.length > 0) excludedTextHints.push(...exclKeywords);
  }

  let negatedDiscount: 'before_discount' | 'after_discount' | undefined;
  if (/(قبل الخصم|بدون خصم|من غير خصم|قبل خصومات)/.test(n)) {
    negatedDiscount = 'before_discount';
  } else if (/(بعد الخصم|شامل الخصم|صافي بعد الخصم)/.test(n)) {
    negatedDiscount = 'after_discount';
  }

  // 6) استخراج Top-K وشرط الحد الرقمي A11
  let topK: number | undefined;
  const topMatch = /(?:اكتر|اكثر|اعلي|افضل|اول|اهم|اقل)\s+(\d{1,2})\b(?!\s*(?:يوم|ايام|اسبوع|اسابيع|شهر|شهور))/.exec(n);
  if (topMatch) topK = Math.min(50, Math.max(1, Number(topMatch[1])));

  const thresholdAmount = extractThresholdFilter(n);
  const zeroStockOnly = /(رصيده صفر|رصيدها صفر|رصيدهم صفر|خلصت|نفدت|صفر في المخزن|متبقي 0|اللي خلص|بدون رصيد|من غير رصيد|مفيش رصيد|بدون مخزون|رصيد صفر|مفيش عندي بضاعه|مفيش بضاعه|مفيش عندي حاجه|مفيش حاجه في المخزن)/.test(n);

  let inactivityDays: number | undefined;
  if (/شهرين/.test(n)) inactivityDays = 60;
  else {
    const mMatch = /(\d+)\s*(?:شهور|اشهر|شهر)/.exec(n);
    if (mMatch) inactivityDays = Number(mMatch[1]) * 30;
    else {
      const dMatch = /(\d+)\s*(?:يوم|ايام)/.exec(n);
      if (dMatch) inactivityDays = Number(dMatch[1]);
    }
  }

  // 7) تصنيف الصنف إن ذُكر (مبيد حشري / مبيدات حشرية / فطري / سماد / أسمدة...)
  const CATEGORY_ALIASES: Record<string, string[]> = {
    insecticide: ['مبيد حشري', 'مبيدات حشريه', 'حشري', 'حشريه'],
    fungicide: ['مبيد فطري', 'مبيدات فطريه', 'فطري', 'فطريه'],
    herbicide: ['مبيد حشائش', 'مبيدات حشائش', 'حشائش'],
    fertilizer: ['سماد', 'اسمده', 'الاسمده'],
    growth_regulator: ['منظم نمو', 'منظمات نمو'],
    micronutrients: ['عناصر صغري', 'العناصر الصغري'],
    foliar_nutrition: ['تغذيه ورقيه', 'مغذي ورقي', 'ورقي']
  };
  let categoryFilter: string | undefined;
  for (const [catKey, catLabel] of Object.entries(PRODUCT_CATEGORIES)) {
    const aliases = CATEGORY_ALIASES[catKey] || [];
    if (n.includes(deepNormalizeArabic(catLabel)) || aliases.some(a => n.includes(a))) {
      categoryFilter = catKey;
      break;
    }
  }

  return {
    customer: custResolved.winner,
    customerCandidates: custResolved.candidates,
    customerAmbiguous: custResolved.ambiguous,

    representative: repResolved.winner,
    representativeCandidates: repResolved.candidates,
    representativeAmbiguous: repResolved.ambiguous,

    product: prodResolved.winner,
    productCandidates: prodResolved.candidates,
    productAmbiguous: prodResolved.ambiguous,

    invoice: matchedInvoice,
    invoiceNumberQuery,
    invoiceNumberMatchCount,

    excludedCustomers,
    excludedRep,
    excludedTextHints,
    negatedDiscount,
    topK,
    thresholdAmount,
    categoryFilter,
    zeroStockOnly,
    inactivityDays
  };
}
