/**
 * مدير سياق المحادثة متعدد الجولات — Session-Only In-Memory Context Manager
 * =========================================================================
 * يحل الأسئلة المتتابعة مثل:
 * - الرد على سؤال توضيحي ("أحمد محمد" أو "الأول" بعد سؤال "أحمد عليه كام؟")
 * - تغيير الفترة الزمنية ("طب الشهر اللي فات؟" أو "وامبارح؟")
 * - مقارنة مع فترة سابقة ("طب قارنهم" أو "زادت ولا قلت؟")
 * - تبديل الكيان مع بقاء السؤال ("طب ومحمد؟" أو "نفس الكلام لصنف كذا")
 * - تبديل المقياس على نفس العميل ("طب آخر فاتورة له؟" أو "طب كشف حسابه؟")
 */
import { deepNormalizeArabic, extractContentKeywords, tokenizeArabic } from './arabicNormalizer';
import { extractTemporalScope } from './dateParser';
import { extractEntities } from './entityExtractor';
import type { AIIndex } from './indexCache';
import type { ConversationState, DateRange, IntentType, ParsedClause } from './types';

export function createEmptyConversationState(): ConversationState {
  return {
    lastIntent: undefined,
    lastDateRange: null,
    lastEntity: undefined,
    pendingClarification: null,
    recentTurns: []
  };
}

const FOLLOWUP_PREFIX_RE = /^(طب|طيب|طيب و|طب و|و|اوك|طاب|وكمان|طب وال|وال|امال|ايه رايك|نفس)(?=\s|$)/;

function pickOrdinalCandidate(normalized: string, count: number): number | null {
  // C: «لا التاني» و«قصدي التاني» اختيار برضه — النفي/التصحيح قبل الرقم.
  const n = normalized.replace(/^(?:لا|لأ|مش|قصدي|اقصد|يعني|طب|طيب)\s+/, '').trim();
  if (/^(الاول|الاولاني|رقم 1|1)$/.test(n)) return 0;
  if (count >= 2 && /^(التاني|الثاني|رقم 2|2)$/.test(n)) return 1;
  if (count >= 3 && /^(التالت|الثالث|رقم 3|3)$/.test(n)) return 2;
  if (count >= 4 && /^(الرابع|رقم 4|4)$/.test(n)) return 3;
  return null;
}

/**
 * يحاول إكمال عبارة قصيرة أو متتابعة اعتماداً على آخر جولة في الحوار.
 * يُرجع استعلاماً مُعاداً صياغته جاهزاً للتمرير إلى المصنف، أو null إذا لم يكن متابعةً.
 */
export function resolveContextualFollowUp(
  rawText: string,
  parsed: ParsedClause,
  state: ConversationState,
  index: AIIndex,
  now: Date = new Date()
): {
  rewrittenQuery?: string;
  forcedIntent?: IntentType;
  forcedDateRange?: DateRange | null;
  clearPending?: boolean;
} | null {
  const n = deepNormalizeArabic(rawText);
  const tokens = tokenizeArabic(rawText);

  // 1) هل ننتظر من المستخدم اختيار اسم من قائمة توضيح؟
  if (state.pendingClarification) {
    const pc = state.pendingClarification;
    const ord = pickOrdinalCandidate(n, pc.candidates.length);
    if (ord !== null && pc.candidates[ord]) {
      const chosen = pc.candidates[ord];
      return {
        rewrittenQuery: `${pc.originalQuery} ${chosen.name}`.trim(),
        forcedIntent: pc.intent,
        forcedDateRange: pc.dateRange,
        clearPending: true
      };
    }

    // أو هل كتب/اختار جزءاً يطابق اسم المرشح أو منطقته/شركته (sub) بوضوح؟
    // C: تصحيح الاسم («لا قصدي أحمد علي») — مقدمة التصحيح مش جزء من الاسم.
    const correctedText = rawText.replace(/^(?:لا|لأ|مش|قصدي|اقصد|يعني|طب|طيب)[\s،,]+/i, '').trim() || rawText;
    const kws = extractContentKeywords(correctedText);
    const matching = pc.candidates.filter(cand => {
      const cn = deepNormalizeArabic(cand.name);
      const cs = deepNormalizeArabic(cand.sub || '');
      const fullCand = `${cn} ${cs}`.trim();
      const cnText = deepNormalizeArabic(correctedText);
      return (
        cn === cnText ||
        (cs && cs === cnText) ||
        (cnText.length >= 3 && fullCand.includes(cnText)) ||
        (kws.length > 0 && kws.every(k => fullCand.includes(k)))
      );
    });
    if (matching.length === 1) {
      return {
        rewrittenQuery: `${pc.originalQuery} ${matching[0].name}`.trim(),
        forcedIntent: pc.intent,
        forcedDateRange: pc.dateRange,
        clearPending: true
      };
    }

    // C: تصحيح بغلطة إملائية («أحمد محمود» قصدها أحمد محمد) — أقرب
    // مرشح بوضوح وحده، وإلا يفضل السؤال معلّق.
    if (matching.length === 0 && kws.length > 0) {
      const scored = pc.candidates.map(cand => {
        const candWords = deepNormalizeArabic(cand.name).split(' ');
        let sim = 0;
        for (const kw of kws) {
          let best = 0;
          for (const cw of candWords) {
            const common = [...kw].filter((ch, i) => cw[i] === ch).length;
            best = Math.max(best, common / Math.max(kw.length, cw.length));
          }
          sim += best;
        }
        return { cand, sim: sim / kws.length };
      }).sort((a, b) => b.sim - a.sim);
      if (scored[0] && scored[0].sim >= 0.75 && (!scored[1] || scored[0].sim - scored[1].sim >= 0.12)) {
        return {
          rewrittenQuery: `${pc.originalQuery} ${scored[0].cand.name}`.trim(),
          forcedIntent: pc.intent,
          forcedDateRange: pc.dateRange,
          clearPending: true
        };
      }
    }

    // لو السؤال الجديد واضح ومستقل تماماً ولا يحاول اختيار مرشح، نتجاوزه ولا نُقحم المرشح القديم
    if (parsed.intent !== 'unknown' && parsed.confidence >= 0.7) {
      return null;
    }
  }

  if (!state.lastIntent || state.lastIntent === 'unknown') return null;

  // 2) متابعة مقارنة على آخر تقرير مبيعات أو أرباح ("طب قارنهم"، "زادت ولا قلت؟")
  if (
    parsed.intent === 'unknown' ||
    (tokens.length <= 5 && /(قارن|قارنهم|مقارنه|زادت ولا قلت|الفرق عن اللي فات)/.test(n))
  ) {
    if (/(قارن|قارنهم|مقارنه|زادت|قلت)/.test(n)) {
      if (state.lastIntent === 'profit_summary' || state.lastIntent === 'profit_comparison') {
        return { rewrittenQuery: 'قارن الأرباح هذا الشهر بالشهر الماضي', forcedIntent: 'profit_comparison' };
      }
      if (state.lastIntent === 'sales_summary' || state.lastIntent === 'sales_comparison') {
        return { rewrittenQuery: 'قارن المبيعات هذا الشهر بالشهر الماضي', forcedIntent: 'sales_comparison' };
      }
    }
  }

  // 2ب) متابعة مديونية/أرصدة عملاء المندوب ("وكم رصيدهم؟" / "وعليهم كام؟")
  if (
    state.lastEntity?.type === 'representative' &&
    /(رصيدهم|عليهم كام|مديونيتهم|فلوسهم)/.test(n) &&
    tokens.length <= 5
  ) {
    return {
      rewrittenQuery: `عملاء المندوب ${state.lastEntity.name}`,
      forcedIntent: 'rep_customers',
      forcedDateRange: null
    };
  }

  // 2ج) استثناء أو تعديل على آخر استعلام ("طب من غير أحمد"، "طب بدون خصم")
  if (tokens.length <= 6 && /^(طب\s+)?(من غير|بدون|ماعدا|ما عدا)\s+/.test(n) && state.recentTurns.length > 0) {
    const lastTurn = state.recentTurns[state.recentTurns.length - 1];
    return {
      rewrittenQuery: `${lastTurn.query} ${rawText.replace(/^(طب|طيب)\s+/i, '')}`.trim(),
      forcedIntent: state.lastIntent,
      forcedDateRange: state.lastDateRange ?? null
    };
  }

  // 3) تغيير الفترة الزمنية فقط ("طب الشهر اللي فات؟"، "والنهارده؟"، "طب في مارس؟")
  const temporalOnly = extractTemporalScope(rawText, now);
  const looksShortFollowUp = tokens.length <= 5 && (FOLLOWUP_PREFIX_RE.test(n) || parsed.intent === 'unknown');
  if (
    temporalOnly.dateRange &&
    looksShortFollowUp &&
    (parsed.intent === 'unknown' || parsed.confidence < 0.8 || parsed.intent === state.lastIntent) &&
    !parsed.entities.customer &&
    !parsed.entities.product &&
    !parsed.entities.representative
  ) {
    const entitySuffix = state.lastEntity ? ` ${state.lastEntity.name}` : '';
    return {
      rewrittenQuery: `${rawText}${entitySuffix}`.trim(),
      forcedIntent: state.lastIntent,
      forcedDateRange: temporalOnly.dateRange
    };
  }

  // C: متابعة متسلسلة بلا ضمير — «وآخر تحصيل؟» بعد سؤال عن عميل
  // ترث العميل، وضمائر الصنف («سعره/ربحه/حركته») ترث آخر صنف.
  if (state.lastEntity && tokens.length <= 6
    && !parsed.entities.customer && !parsed.entities.representative && !parsed.entities.product) {
    const last = state.lastEntity;
    if (last.type === 'customer') {
      if (/(اخر تحصيل|اخر سداد|اخر دفع)/.test(n)) {
        return { rewrittenQuery: `آخر تحصيل ${last.name}`, forcedIntent: 'customer_last_collection', forcedDateRange: null };
      }
      if (/(اخر فاتوره)/.test(n)) {
        return { rewrittenQuery: `آخر فاتورة ${last.name}`, forcedIntent: 'customer_last_invoice', forcedDateRange: null };
      }
      if (/(كشف حساب|كشف حسابه|تعاملاته)/.test(n)) {
        return { rewrittenQuery: `كشف حساب ${last.name}`, forcedIntent: 'customer_transactions', forcedDateRange: parsed.dateRange ?? state.lastDateRange ?? null };
      }
    }
    if (last.type === 'product') {
      if (/(سعره|سعرها|تمنه|ثمنه|بكام)/.test(n)) {
        return { rewrittenQuery: `سعر ${last.name} كام؟`, forcedIntent: 'product_price', forcedDateRange: null };
      }
      if (/(ربحه|ربحها|مكسبه|بيكسب كام)/.test(n)) {
        return { rewrittenQuery: `ربح ${last.name}`, forcedIntent: 'product_profit', forcedDateRange: parsed.dateRange ?? state.lastDateRange ?? null };
      }
      if (/(حركته|حركتها|حركه)/.test(n)) {
        return { rewrittenQuery: `حركة صنف ${last.name}`, forcedIntent: 'product_movements', forcedDateRange: parsed.dateRange ?? state.lastDateRange ?? null };
      }
      if (/(رصيده|رصيدها|مخزونه|عندنا منه كام)/.test(n)) {
        return { rewrittenQuery: `رصيد ${last.name}`, forcedIntent: 'product_stock', forcedDateRange: null };
      }
    }
  }

  // 4) متابعة مقياس آخر على نفس الكيان ("طب آخر فاتورة له؟"، "طب كشف حسابه؟"، "طب مديونيته؟")
  if (
    state.lastEntity &&
    !parsed.entities.customer &&
    !parsed.entities.representative &&
    !parsed.entities.product &&
    /(له|لها|عليه|عليها|حسابه|حسابها|فواتيره|فواتيرها|تعاملاته|رصيده|رصيدها|مرتجعاته)/.test(n)
  ) {
    return {
      rewrittenQuery: `${rawText} ${state.lastEntity.name}`.trim(),
      forcedDateRange: parsed.dateRange ?? state.lastDateRange ?? null
    };
  }

  // 3ب) فترة + كيان جديد في متابعة قصيرة: النية تفضل، الفترة والكيان يتبدلوا.
  if (temporalOnly.dateRange && looksShortFollowUp
    && (parsed.entities.customer || parsed.entities.product || parsed.entities.representative)) {
    return {
      rewrittenQuery: rawText,
      forcedIntent: state.lastIntent,
      forcedDateRange: temporalOnly.dateRange
    };
  }

  // 5) تبديل الكيان على نفس نوع السؤال ("طب ومحمد؟"، "طب وسوبر كاب؟")
  if (looksShortFollowUp && (parsed.intent === 'unknown' || parsed.confidence < 0.7 || parsed.intent === state.lastIntent)) {
    const ent = extractEntities(rawText, index);
    if (ent.customer || ent.representative || ent.product) {
      return {
        rewrittenQuery: rawText,
        forcedIntent: state.lastIntent,
        forcedDateRange: state.lastDateRange ?? null
      };
    }
  }

  return null;
}

export function updateConversationState(
  prev: ConversationState,
  update: {
    query: string;
    intent: IntentType;
    dateRange: DateRange | null;
    entity?: { type: 'customer' | 'representative' | 'product'; id: string; name: string };
    pendingClarification?: ConversationState['pendingClarification'];
  }
): ConversationState {
  const recentTurns = [
    ...prev.recentTurns.slice(-7),
    {
      query: update.query,
      intent: update.intent,
      dateRange: update.dateRange,
      entity: update.entity
    }
  ];

  return {
    lastIntent: update.intent !== 'unknown' && update.intent !== 'greeting' ? update.intent : prev.lastIntent,
    lastDateRange: update.dateRange ?? prev.lastDateRange ?? null,
    lastEntity: update.entity ?? prev.lastEntity,
    pendingClarification: 'pendingClarification' in update ? (update.pendingClarification ?? null) : (prev.pendingClarification ?? null),
    recentTurns
  };
}
