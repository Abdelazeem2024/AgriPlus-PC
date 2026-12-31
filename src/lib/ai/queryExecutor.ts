/**
 * منفذ الاستعلامات المحاسبية الدقيق — Strict Accounting Query Executor
 * =====================================================================
 * المبدأ الحاكم: "ناقل أمين للبيانات — لا يُؤلف أي رقم أو تاريخ أو حساب غير موجود".
 * - كل العمليات المحاسبية تمر حصراً عبر src/lib/accounting.ts.
 * - حماية صارمة لكلمة مرور الأرباح (profitPassword) في أي استعلام عن الأرباح.
 * - كشف التعدد والغموض وإرسال أزرار اختيار سريع بدل التخمين.
 * - إبراز الفترة الزمنية ومعادلة الحساب والتنبيهات عند نقص الحقول.
 */
import type { AppData } from '../../db/storage';
import type { Product, StockMovement } from '../../types';
import {
  collectCustomerUnreadableAmounts,
  getCustomerBalance,
  getInvoiceCost,
  getNetCollections,
  getProfitSummary,
  getInvoiceRevenue,
  getRepresentativeBalance,
  getReturnCost,
  getStockReceiptValue,
  getStockReceiptValueBreakdown,
  getRepresentativeReturnValue,
  getInventoryValuation,
  isLineCostUnknown,
  splitLineCostParts,
  documentTotalMismatches,
  documentMismatchDetail
} from '../accounting';
import { totalExpenses } from '../expenses';
import { countPhrase, type CountForms } from '../arabicCount';
import { cashKeptOf } from '../returnCancel';
import { PRODUCT_CATEGORIES, roundMoney } from '../utils';
// AG-P2-N3: نفس القاعدة — لا نص في مسار حسابي.
import { toAmount, sumAmounts } from '../amounts';
// «المرتجع الملغي»: المساعد بيقرأ نفس تعريف المرتجعات السارية اللي الشاشات بتقرأه.
import { liveReturns } from '../returnCancel';
import { deepNormalizeArabic } from './arabicNormalizer';
import { splitCompoundQuery } from './compoundSplitter';
import { resolveContextualFollowUp, updateConversationState } from './contextManager';
import { extractTemporalScope } from './dateParser';
import { executeHelpTopic } from './helpGuide';
import { getOrBuildAIIndex, type AIIndex } from './indexCache';
import { classifyClause } from './intentClassifier';
import type {
  AIQuickReply,
  AIResult,
  AISubResult,
  ConversationState,
  DateRange,
  IntentType,
  ParsedClause,
  PendingClarification,
  ThresholdFilter
} from './types';

/**
 * قاعدة المالك ١٤:٣٢: «ناقل فقط». أي قيمة مالية مش مقروءة (نص أو NaN) ما تتحوّلش صفر
 * وما تتحسبش في إجمالي — تتسمّى وتتشال بصوت عالي.
 */
function isUnreadableAmount(value: unknown): boolean {
  return typeof value !== 'number' || !Number.isFinite(value);
}

function matchesThreshold(value: number, filter?: ThresholdFilter): boolean {
  if (!filter) return true;
  if (filter.operator === 'gt' && filter.min !== undefined) return value > filter.min;
  if (filter.operator === 'gte' && filter.min !== undefined) return value >= filter.min;
  if (filter.operator === 'lt' && filter.max !== undefined) return value < filter.max;
  if (filter.operator === 'lte' && filter.max !== undefined) return value <= filter.max;
  if (filter.operator === 'between' && filter.min !== undefined && filter.max !== undefined) {
    return value >= filter.min && value <= filter.max;
  }
  return true;
}

function describeThreshold(filter: ThresholdFilter, unit: string): string {
  if (filter.operator === 'between' && filter.min !== undefined && filter.max !== undefined) {
    return `من ${money(filter.min)} إلى ${money(filter.max)} ${unit}`;
  }
  if (filter.operator === 'gte' && filter.min !== undefined) {
    return `أكبر من أو يساوي ${money(filter.min)} ${unit}`;
  }
  if (filter.operator === 'gt' && filter.min !== undefined) {
    return `أكبر من ${money(filter.min)} ${unit}`;
  }
  if (filter.operator === 'lte' && filter.max !== undefined) {
    return `أقل من أو يساوي ${money(filter.max)} ${unit}`;
  }
  if (filter.operator === 'lt' && filter.max !== undefined) {
    return `أقل من ${money(filter.max)} ${unit}`;
  }
  return '';
}

export interface AIExecutionOptions {
  now?: Date;
  profitUnlocked?: boolean;
  /** خيار داخلي للاختبارات الصامتة فقط بعد التحقق، لا يُمرَّر من الواجهة إلا عند فتح القفل */
  bypassProfitLock?: boolean;
  state?: ConversationState;
}

const PROFIT_PROTECTED_INTENTS = new Set<IntentType>([
  'profit_summary',
  'profit_comparison',
  'profit_by_customer',
  'top_profitable_products',
  // B8: ربح صنف واحد وتقييم المخزون بالتكلفة أرقام تكلفة زي صافي الربح.
  'product_profit',
  'inventory_valuation'
]);

function profitLocked(data: AppData, options: AIExecutionOptions): boolean {
  return !(options.bypassProfitLock || options.profitUnlocked);
}

const DEFAULT_CURRENCY = 'ج.م';

// فلوس المساعد: نفس قاعدة البرنامج — أرقام لاتينية، فاصل آلاف، منزلتين
const AR_MONEY_FMT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
// P8: أرقام لاتينية موحدة في كل ردود المساعد — ar-EG كانت بتطلع ١٣ جنب 1,631.50.
const AR_INT_FMT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const AR_QTY_FMT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

function money(n: number): string {
  const v = Number(n);
  if (!Number.isFinite(v)) return 'غير مقروء';
  return AR_MONEY_FMT.format(v);
}

// P10: صياغة العدد — صفر/مفرد/مثنى/جمع/11+، والصفة بتطابق العدد.
const CNT = {
  invoice: { zero: 'لا فواتير', one: 'فاتورة واحدة', two: 'فاتورتان', few: 'فواتير', many: 'فاتورة' },
  invoiceGen: { zero: 'دون فواتير', one: 'فاتورة واحدة', two: 'فاتورتين', few: 'فواتير', many: 'فاتورة' },
  ret: { zero: 'لا مرتجعات', one: 'مرتجع واحد', two: 'مرتجعان', few: 'مرتجعات', many: 'مرتجع' },
  retGen: { zero: 'دون مرتجعات', one: 'مرتجع واحد', two: 'مرتجعين', few: 'مرتجعات', many: 'مرتجع' },
  customer: { zero: 'لا عملاء', one: 'عميل واحد', two: 'عميلان', few: 'عملاء', many: 'عميلاً' },
  customerGen: { zero: 'دون عملاء', one: 'عميل واحد', two: 'عميلين', few: 'عملاء', many: 'عميل' },
  product: { zero: 'لا أصناف', one: 'صنف واحد', two: 'صنفان', few: 'أصناف', many: 'صنفاً' },
  productGen: { zero: 'دون أصناف', one: 'صنف واحد', two: 'صنفين', few: 'أصناف', many: 'صنف' },
  expense: { zero: 'لا مصروفات', one: 'مصروف واحد', two: 'مصروفان', few: 'مصروفات', many: 'مصروفاً' },
  movement: { zero: 'لا حركات', one: 'حركة واحدة', two: 'حركتان', few: 'حركات', many: 'حركة' },
  collection: { zero: 'لا تحصيلات', one: 'تحصيل واحد', two: 'تحصيلان', few: 'تحصيلات', many: 'تحصيل' },
  rep: { zero: 'لا مندوبين', one: 'مندوب واحد', two: 'مندوبان', few: 'مندوبين', many: 'مندوباً' },
  line: { zero: 'لا بنود', one: 'بند واحد', two: 'بندان', few: 'بنود', many: 'بند' },
  doc: { zero: 'لا مستندات', one: 'مستند واحد', two: 'مستندان', few: 'مستندات', many: 'مستند' },
  available: { zero: 'لا أصناف متاحة', one: 'صنف واحد متاح', two: 'صنفان متاحان', few: 'أصناف متاحة', many: 'صنفاً متاحاً' },
  registered: { zero: 'لا أصناف مسجلة', one: 'صنف واحد مسجل', two: 'صنفان مسجلان', few: 'أصناف مسجلة', many: 'صنفاً مسجلاً' }
} as const;
const cnt = (n: number, forms: CountForms): string => countPhrase(n, forms);

function qtyFmt(n: number): string {
  const num = Number(n || 0);
  return Number.isInteger(num) ? AR_INT_FMT.format(num) : AR_QTY_FMT.format(num);
}

function pctDiffText(cur: number, prev: number): { diff: number; pctText: string } {
  const diff = cur - prev;
  if (Math.abs(prev) < 0.0001) {
    return { diff, pctText: cur === 0 ? '0%' : '— (الفترة السابقة كانت صفر)' };
  }
  const pct = ((diff / Math.abs(prev)) * 100).toFixed(1);
  return { diff, pctText: `${diff >= 0 ? '+' : ''}${pct}%` };
}

function inRange(date: string, range: DateRange | null): boolean {
  if (!range) return true;
  return date >= range.from && date <= range.to;
}

function productDisplayName(p: Product): string {
  return p.tradeName && p.tradeName !== p.name ? `${p.name} (${p.tradeName})` : p.name;
}

function daysBetweenDates(laterYmd: string, earlierYmd: string): number {
  const a = new Date(laterYmd + 'T00:00:00');
  const b = new Date(earlierYmd + 'T00:00:00');
  return Math.max(0, Math.round((a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24)));
}

function todayYmd(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function checkProfitGate(intent: IntentType, data: AppData, options: AIExecutionOptions): AIResult | null {
  if (!PROFIT_PROTECTED_INTENTS.has(intent)) return null;
  if (options.bypassProfitLock || options.profitUnlocked) return null;

  const hasPass = Boolean(
    data.settings?.hasProfitPassword ||
      (data.settings?.profitPassword && data.settings.profitPassword.trim() !== '')
  );
  if (!hasPass) {
    return {
      understood: false,
      intent,
      title: 'الأرباح محمية — لم يتم تعيين كلمة مرور بعد',
      needsClarification:
        'حرصاً على خصوصية أرقام التكلفة وصافي الربح، يجب أولاً إعداد كلمة مرور الأرباح من صفحة الأرباح ثم إدخالها هنا.',
      profitSetupRequired: true,
      actionLinks: [{ label: 'فتح صفحة الأرباح لإعداد كلمة المرور', to: '/profits' }]
    };
  }

  return {
    understood: false,
    intent,
    title: 'يلزم إدخال كلمة مرور الأرباح',
    needsClarification: 'بيانات صافي الربح والتكلفة محمية بكلمة مرور. أدخل كلمة مرور الأرباح بالأسفل لعرض النتيجة.',
    requiresProfitUnlock: true,
    actionLinks: [{ label: 'الذهاب لصفحة الأرباح', to: '/profits' }]
  };
}

function makeAmbiguityResult(
  clause: ParsedClause,
  entityType: 'customer' | 'representative' | 'product',
  items: { id: string; name: string; sub?: string }[]
): { result: AIResult; pending: PendingClarification } {
  const labelAr =
    entityType === 'customer' ? 'عميل' : entityType === 'representative' ? 'مندوب' : 'صنف';

  const quickReplies: AIQuickReply[] = items.slice(0, 5).map(item => ({
    label: item.sub ? `${item.name} (${item.sub})` : item.name,
    query: `${clause.raw} ${item.name}`.trim()
  }));

  const namesList = items.slice(0, 5).map((x, idx) => `${idx + 1}. ${x.name}${x.sub ? ` (${x.sub})` : ''}`).join(' — ');

  return {
    result: {
      understood: false,
      intent: clause.intent,
      title: `يوجد أكثر من ${labelAr} مطابق`,
      needsClarification: `أيهما تقصد؟ (${namesList}). اضغط على الاختيار المطلوب أو اكتب الاسم كاملاً:`,
      quickReplies
    },
    pending: {
      originalQuery: clause.raw,
      intent: clause.intent,
      entityType,
      candidates: items.slice(0, 5),
      dateRange: clause.dateRange
    }
  };
}

const MOVEMENT_LABELS: Record<StockMovement['type'], string> = {
  in: 'وارد مخزون',
  out: 'منصرف (بيع)',
  return_in: 'مرتجع عميل',
  return_out: 'مرتجع لمندوب',
  adjust: 'تسوية مخزون'
};

export interface ExecutedClauseOutcome {
  result: AIResult;
  trackedEntity?: { type: 'customer' | 'representative' | 'product'; id: string; name: string };
  pendingClarification?: PendingClarification | null;
}

export function executeParsedClause(
  clause: ParsedClause,
  data: AppData,
  index: AIIndex,
  options: AIExecutionOptions = {},
  preloadedMovements?: { totalCount: number; rows: StockMovement[] },
  // M-95: سبب فشل قراءة الحركات من القاعدة — لو موجود، النتيجة تقول «حصل خطأ» مش «مفيش حركات»
  movementReadError?: string
): ExecutedClauseOutcome {
  const now = options.now || new Date();
  const currency = data.settings?.currency || DEFAULT_CURRENCY;
  const { intent, dateRange, comparisonPair, entities } = clause;
  const periodLabel = dateRange?.label || 'كل الفترات المسجلة';
  const getIndexedCustomerBalance = (c: { id: string } & Parameters<typeof getCustomerBalance>[0]): number =>
    index.customerBalanceById.get(c.id) ?? getCustomerBalance(c, data);

  // 0) فحص بوابة كلمة مرور الأرباح قبل كشف أي رقم ربح أو تكلفة
  const gate = checkProfitGate(intent, data, options);
  if (gate) {
    return { result: gate };
  }

  // استثناء العملاء المستبعدين (إن وُجدوا في السؤال مثل "ما عدا أحمد")
  const excludedIds = new Set(entities.excludedCustomers.map(c => c.id));
  const exclNote = entities.excludedCustomers.length > 0
    ? `تم استثناء: ${entities.excludedCustomers.map(c => c.name).join('، ')}.`
    : undefined;

  switch (intent) {
    // ────────────────────────── غير مدعوم / مساعدة ──────────────────────────
    case 'unsupported_feature': {
      const topic = clause.unsupportedTopic;
      if (topic === 'forecast') {
        return {
          result: {
            understood: true,
            intent,
            title: 'التنبؤات المستقبلية غير مدعومة',
            summary:
              'المساعد المحاسبي المحلي يعرض الأرقام الفعلية المسجلة في قاعدة البيانات فقط، ولا يقدّم توقعات أو تنبؤات مستقبلية للمبيعات أو الأرباح.',
            warning: 'لم يتم تخمين أي رقم مستقبلي حفاظاً على أمانة التقارير المحاسبية.',
            quickReplies: [
              { label: 'مقارنة هذا الشهر بالماضي', query: 'قارن المبيعات عن الشهر اللي فات' },
              { label: 'مبيعات الشهر الحالي', query: 'بعت كام الشهر ده؟' }
            ],
            actionLinks: [{ label: 'فتح شاشة التقارير', to: '/reports' }]
          }
        };
      }
      if (topic === 'due_date') {
        return {
          result: {
            understood: true,
            intent,
            title: 'ميزة غير مسجلة: مواعيد الاستحقاق',
            summary:
              'جدول الفواتير والعملاء في Agri Plus لا يحتوي على حقل لتاريخ استحقاق محدد (Due Date)؛ يمكنك متابعة العملاء المتأخرين حسب تاريخ آخر تحصيل أو فاتورة.',
            warning: 'لم يتم افتراض أي تواريخ استحقاق غير موجودة.',
            quickReplies: [{ label: 'المتأخرون في السداد', query: 'مين العملاء المتأخرين في السداد؟' }],
            actionLinks: [{ label: 'فتح شاشة التحصيلات', to: '/collections' }]
          }
        };
      }
      if (topic === 'treasury') {
        const cols = (data.collections || []).filter(c => inRange(c.date, dateRange));
        const rets = liveReturns(data.returns).filter(r => inRange(r.date, dateRange));
        const kept = (data.returns || []).filter((r: any) => inRange(String(r.cancelledAt || '').slice(0, 10), dateRange))
          .reduce((x: number, r: any) => x + cashKeptOf(r), 0);
        const refunds = rets.reduce((x, r) => x + (Number(r.refundAmount) || 0), 0) + kept;
        const collections = cols.reduce((x, c) => x + (Number(c.amount) || 0), 0);
        const exp = totalExpenses((data as any).expenses || [], dateRange?.from, dateRange?.to);
        const repPay = (data.payments || []).filter(pay => inRange(pay.date, dateRange))
          .reduce((x, pay) => x + (Number(pay.amount) || 0), 0);
        const net = Math.round((collections - refunds - exp.total - repPay) * 100) / 100;
        return {
          result: {
            understood: true,
            intent,
            title: `خزنة الفترة — ${periodLabel}`,
            periodLabel,
            summary: `صافي الخزنة (${periodLabel}) ${money(net)} ${currency}: تحصيلات ${money(collections)} − مستردات ${money(refunds)} − مصروفات ${money(exp.total)} − دفعات مندوبين ${money(repPay)}.`,
            stats: [
              { label: 'تحصيلات', value: `${money(collections)} ${currency}` },
              { label: 'مستردات', value: `${money(refunds)} ${currency}` },
              { label: 'مصروفات', value: `${money(exp.total)} ${currency}` },
              { label: 'دفعات مندوبين', value: `${money(repPay)} ${currency}` },
              { label: 'الصافي', value: `${money(net)} ${currency}`, tone: net >= 0 ? 'good' : 'bad' }
            ],
            warning: 'مفيش رصيد خزنة افتتاحي مسجل في البرنامج — الرقم ده صافي حركات الفترة المسجلة بس، مش رصيد درج فعلي.',
            actionLinks: [{ label: 'فتح شاشة المصروفات', to: '/expenses' }]
          }
        };
      }
      if (topic === 'commission') {
        const rows = ((data as any).expenses || []).filter((e: any) =>
          e.category === 'عمولة مندوب' && inRange(e.date, dateRange));
        const total = rows.reduce((x: number, e: any) => x + (Number(e.amount) || 0), 0);
        const byRep = new Map<string, number>();
        for (const e of rows) byRep.set(e.representativeName || 'بدون اسم', (byRep.get(e.representativeName || 'بدون اسم') || 0) + (Number(e.amount) || 0));
        return {
          result: {
            understood: true,
            intent,
            title: `عمولات المندوبين — ${periodLabel}`,
            periodLabel,
            summary: rows.length
              ? `عمولات المندوبين المسجلة (${periodLabel}) ${money(total)} ${currency} (${cnt(rows.length, CNT.expense)}).`
              : `مفيش عمولات مندوبين مسجلة (${periodLabel}) — بتتسجل من صفحة المصروفات بفئة «عمولة مندوب».`,
            table: byRep.size ? {
              headers: ['المندوب', 'العمولة'],
              rows: [...byRep.entries()].map(([name, v]) => [name, money(v)])
            } : undefined,
            warning: 'العمولة مش بتتحسب تلقائياً — المعروض هو المسجل فقط كمصروف بفئة «عمولة مندوب».',
            actionLinks: [{ label: 'فتح شاشة المصروفات', to: '/expenses' }]
          }
        };
      }
      if (topic === 'expenses') {
        const exp = totalExpenses((data as any).expenses || [], dateRange?.from, dateRange?.to);
        return {
          result: {
            understood: true,
            intent,
            title: `المصروفات — ${periodLabel}`,
            periodLabel,
            summary: exp.count
              ? `مصروفات (${periodLabel}) ${money(exp.total)} ${currency} (${cnt(exp.count, CNT.expense)})، ومخصومة من صافي الربح.`
              : `مفيش مصروفات مسجلة (${periodLabel}).`,
            warning: exp.unreadable > 0 ? `${exp.unreadable} مبلغ مصروف غير مقروء مستبعد من الإجمالي.` : 'المصروفات المعروضة هي المسجلة في صفحة المصروفات فقط — أي مصروف مش مسجل مش داخل الرقم.',
            table: exp.byCategory.length ? {
              headers: ['الفئة', 'المبلغ', 'العدد'],
              rows: exp.byCategory.map(c => [c.category, money(c.total), c.count])
            } : undefined,
            actionLinks: [{ label: 'فتح شاشة المصروفات', to: '/expenses' }]
          }
        };
      }
      return {
        result: {
          understood: true,
          intent,
          title: 'ميزة غير مسجلة: تواريخ الصلاحية',
          summary:
            'جدول المنتجات وطبقات المخزون في Agri Plus لا يحتوي حالياً على حقل لتاريخ انتهاء الصلاحية (Expiry Date).',
          warning: 'يمكنك مراجعة حركة الأصناف والأصناف الراكدة من المخزون.',
          actionLinks: [{ label: 'فتح شاشة المنتجات', to: '/products' }],
          quickReplies: [{ label: 'الأصناف الراكدة', query: 'إيه الأصناف الراكدة؟' }]
        }
      };
    }

    case 'operational_help': {
      return { result: executeHelpTopic(clause.helpTopic) };
    }

    // ────────────────────────── الأرباح (محمية بكلمة المرور) ──────────────────────────
    case 'profit_summary': {
      const invoices = data.invoices.filter(i => inRange(i.date, dateRange) && !excludedIds.has(i.customerId));
      const returns = liveReturns(data.returns).filter(r => inRange(r.date, dateRange) && !excludedIds.has(r.customerId));
      const periodExp = totalExpenses((data as any).expenses || [], dateRange?.from, dateRange?.to);
      const summary = getProfitSummary(invoices, returns, data.products, periodExp.total);
      const { sales, cost, discounts, returnsTotal, returnsCost } = summary;
      // tip25-ج (حكم المالك): المساعد يستهلك نفس تعريف الربح المعروف الذي تعرضه شاشة الأرباح،
      // ويطبع ما ورثه من استبعادات بدل حساب ثانٍ يخالف الشاشة. رقم يخالف الشاشة أسوأ من «لا أعرف».
      const knownProfit = summary.knownNetProfit;
      const excludedLines = summary.unknownCostLines || 0;
      const excludedReturns = summary.unknownCostReturns || 0;
      const damagedCount = summary.damagedDocumentCount || 0;
      const inheritedNotes: string[] = [];
      if (excludedLines > 0) inheritedNotes.push(`${cnt(excludedLines, CNT.line)} تكلفته غير معروفة`);
      if (excludedReturns > 0) inheritedNotes.push(`مرتجع بقيمة ${money(excludedReturns)} ${currency} مجهول التكلفة`);
      if (damagedCount > 0) {
        const numbers = (summary.damagedDocumentNumbers || []).filter(Boolean).slice(0, 5).join('، ');
        inheritedNotes.push(`${cnt(damagedCount, CNT.doc)} بنوده لا تُقرأ (${numbers || 'بلا رقم'}) تكلفته غير معروفة`);
      }

      return {
        result: {
          understood: true,
          intent,
          title: `صافي الربح — ${periodLabel}`,
          periodLabel,
          summary: `صافي الربح المعروف بعد المصروفات (${periodLabel}) هو ${money(knownProfit)} ${currency} من ${cnt(invoices.length, CNT.invoiceGen)} و${cnt(returns.length, CNT.retGen)}.`,
          calculationNote: `صافي الربح المعروف = المبيعات (${money(sales)}) - التكلفة (${money(cost)}) - المرتجعات (${money(returnsTotal)}) + تكلفة المرتجعات (${money(returnsCost)}) - المصروفات (${money(periodExp.total)})، بعد استبعاد البنود المجهولة.${exclNote ? ' ' + exclNote : ''}`,
          stats: [
            { label: 'صافي المبيعات', value: `${money(sales)} ${currency}` },
            { label: 'تكلفة البضاعة', value: `${money(cost)} ${currency}` },
            { label: 'قيمة المرتجعات', value: `${money(returnsTotal)} ${currency}`, tone: returnsTotal > 0 ? 'bad' : 'neutral' },
            { label: 'المصروفات', value: `${money(periodExp.total)} ${currency}`, tone: periodExp.total > 0 ? 'bad' : 'neutral' },
            { label: 'صافي الربح المعروف', value: `${money(knownProfit)} ${currency}`, tone: knownProfit >= 0 ? 'good' : 'bad' }
          ],
          warning: [
            discounts > 0 ? `شاملة خصومات فواتير بقيمة ${money(discounts)} ${currency}.` : '',
            inheritedNotes.length > 0 ? `مستبعد من الربح المعروف: ${inheritedNotes.join(' | ')}.` : ''
          ].filter(Boolean).join(' ') || undefined,
          actionLinks: [{ label: 'فتح شاشة الأرباح', to: '/profits' }]
        }
      };
    }

    case 'profit_comparison': {
      const pair = comparisonPair || extractTemporalScope('مقارنة بين الشهرين', now).comparisonPair!;
      const curInv = data.invoices.filter(i => inRange(i.date, pair.current) && !excludedIds.has(i.customerId));
      const curRet = liveReturns(data.returns).filter(r => inRange(r.date, pair.current) && !excludedIds.has(r.customerId));
      const prevInv = data.invoices.filter(i => inRange(i.date, pair.previous) && !excludedIds.has(i.customerId));
      const prevRet = liveReturns(data.returns).filter(r => inRange(r.date, pair.previous) && !excludedIds.has(r.customerId));

      const cur = getProfitSummary(curInv, curRet, data.products, totalExpenses((data as any).expenses || [], pair.current.from, pair.current.to).total);
      const prev = getProfitSummary(prevInv, prevRet, data.products, totalExpenses((data as any).expenses || [], pair.previous.from, pair.previous.to).total);
      // tip25-ج: المقارنة على الربح المعروف في الفترتين، لا على صافٍ يشمل مستبعدات
      const { diff, pctText } = pctDiffText(cur.knownNetProfit, prev.knownNetProfit);
      const trend = diff > 0 ? 'ارتفعت' : diff < 0 ? 'انخفضت' : 'تساوت';

      return {
        result: {
          understood: true,
          intent,
          title: `مقارنة الأرباح: ${pair.comparisonLabel}`,
          periodLabel: `${pair.current.label} مقابل ${pair.previous.label}`,
          summary: `${trend} الأرباح المعروفة في ${pair.current.label} (${money(cur.knownNetProfit)} ${currency}) مقارنةً بـ ${pair.previous.label} (${money(prev.knownNetProfit)} ${currency}) بفارق ${money(Math.abs(diff))} ${currency} (${pctText}).` + ((cur.unknownCostLines || prev.unknownCostLines) ? ` مستبعد من الربح المعروف: ${cnt((cur.unknownCostLines || 0) + (prev.unknownCostLines || 0), CNT.line)} تكلفته غير معروفة.` : ''),
          calculationNote: 'حُسبت كلا الفترتين بنفس معادلة getProfitSummary المعتمدة على تكلفة FIFO وقت البيع.',
          stats: [
            { label: pair.current.label, value: `${money(cur.knownNetProfit)} ${currency}`, tone: cur.knownNetProfit >= 0 ? 'good' : 'bad' },
            { label: pair.previous.label, value: `${money(prev.knownNetProfit)} ${currency}` },
            { label: 'الفارق', value: `${diff >= 0 ? '+' : ''}${money(diff)} ${currency}`, tone: diff >= 0 ? 'good' : 'bad' },
            { label: 'نسبة التغير', value: pctText, tone: diff >= 0 ? 'good' : 'bad' }
          ],
          table: {
            headers: ['المؤشر', pair.current.label, pair.previous.label],
            rows: [
              ['عدد الفواتير', curInv.length, prevInv.length],
              ['المبيعات', money(cur.sales), money(prev.sales)],
              ['التكلفة', money(cur.cost), money(prev.cost)],
              ['المرتجعات', money(cur.returnsTotal), money(prev.returnsTotal)],
              ['صافي الربح المعروف', money(cur.knownNetProfit), money(prev.knownNetProfit)]
            ]
          },
          actionLinks: [{ label: 'فتح شاشة الأرباح', to: '/profits' }]
        }
      };
    }

    case 'profit_by_customer': {
      if (entities.customerAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'customer',
          entities.customerCandidates.map(c => ({ id: c.item.id, name: c.item.name, sub: c.item.region || c.item.phone }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }

      if (entities.customer) {
        const cust = entities.customer.item;
        const invs = (index.invoicesByCustomerId.get(cust.id) || []).filter(i => inRange(i.date, dateRange));
        const rets = (index.returnsByCustomerId.get(cust.id) || []).filter(r => inRange(r.date, dateRange));
        const sum = getProfitSummary(invs, rets, data.products);
        return {
          trackedEntity: { type: 'customer', id: cust.id, name: cust.name },
          result: {
            understood: true,
            intent,
            title: `أرباح العميل — ${cust.name}`,
            periodLabel,
            summary: `الربح المعروف قبل مصروفات المحل من العميل ${cust.name} (${periodLabel}) هو ${money(sum.knownNetProfit)} ${currency} عبر ${cnt(invs.length, CNT.invoiceGen)}.` + ((sum.unknownCostLines || sum.damagedDocumentCount) ? ` مستبعد: ${cnt(sum.unknownCostLines || 0, CNT.line)} تكلفته غير معروفة${sum.damagedDocumentCount ? ` و${cnt(sum.damagedDocumentCount, CNT.doc)} بنوده لا تُقرأ` : ''}.` : ''),
            calculationNote: 'معادلة: المبيعات - التكلفة - المرتجعات + تكلفة المرتجعات.',
            stats: [
              { label: 'المبيعات', value: `${money(sum.sales)} ${currency}` },
              { label: 'التكلفة', value: `${money(sum.cost)} ${currency}` },
              { label: 'المرتجعات', value: `${money(sum.returnsTotal)} ${currency}` },
              { label: 'الربح المعروف قبل مصروفات المحل', value: `${money(sum.knownNetProfit)} ${currency}`, tone: sum.knownNetProfit >= 0 ? 'good' : 'bad' }
            ],
            actionLinks: [
              { label: 'كشف حساب العميل', to: `/customers/${cust.id}/statement` },
              { label: 'شاشة الأرباح', to: '/profits' }
            ]
          }
        };
      }

      // جدول الأرباح لكل العملاء
      // tip25-ج: الجدول كمان بيقرأ الربح المعروف من نفس التعريف، مش بيحسبه بنفسه.
      // قبل كده كان بيطرح sales - cost - returns + returnsCost هنا، فكان بيطلع ربحاً
      // لعميل فيه مستند تالف أو سطر مجهول التكلفة، وده رقم ثانٍ يخالف الشاشة.
      const byCustomer = new Map<string, { id: string; name: string; invoices: typeof data.invoices; returns: typeof data.returns }>();
      for (const inv of data.invoices) {
        if (!inRange(inv.date, dateRange) || excludedIds.has(inv.customerId)) continue;
        const key = inv.customerId || inv.customerName;
        const cur = byCustomer.get(key) || { id: inv.customerId, name: inv.customerName, invoices: [], returns: [] };
        cur.invoices.push(inv);
        byCustomer.set(key, cur);
      }
      for (const ret of liveReturns(data.returns)) {
        if (!inRange(ret.date, dateRange) || excludedIds.has(ret.customerId)) continue;
        const key = ret.customerId || ret.customerName;
        const cur = byCustomer.get(key) || { id: ret.customerId, name: ret.customerName, invoices: [], returns: [] };
        cur.returns.push(ret);
        byCustomer.set(key, cur);
      }
      const rows = Array.from(byCustomer.values())
        .map(c => {
          const sum = getProfitSummary(c.invoices, c.returns, data.products);
          return {
            id: c.id,
            name: c.name,
            sales: sum.sales,
            cost: sum.cost,
            returns: sum.returnsTotal,
            returnsCost: sum.returnsCost,
            netProfit: sum.knownNetProfit,
            excluded: (sum.unknownCostLines || 0) + (sum.unknownCostReturns || 0) + (sum.damagedDocumentCount || 0)
          };
        })
        .sort((a, b) => b.netProfit - a.netProfit)
        .slice(0, entities.topK || 15);

      return {
        result: {
          understood: true,
          intent,
          title: `الأرباح حسب العميل — ${periodLabel}`,
          periodLabel,
          summary: rows.length > 0
            ? `أعلى عميل ربحية هو ${rows[0].name} بربح معروف قبل مصروفات المحل ${money(rows[0].netProfit)} ${currency}.`
              + (rows.some(r => r.excluded > 0)
                ? ` بعض العملاء لهم بنود مستبعدة من الربح المعروف (${cnt(rows.filter(r => r.excluded > 0).length, CNT.customerGen)}).`
                : '')
            : 'لا توجد فواتير في هذه الفترة لحساب ربحية العملاء.',
          table: rows.length > 0
            ? {
                headers: ['العميل', 'المبيعات', 'التكلفة', 'المرتجعات', 'الربح المعروف قبل مصروفات المحل'],
                rows: rows.map(r => [r.name, money(r.sales), money(r.cost), money(r.returns), money(r.netProfit)])
              }
            : undefined,
          actionLinks: [{ label: 'فتح شاشة الأرباح', to: '/profits' }]
        }
      };
    }

    case 'top_profitable_products': {
      // tip25-ج: سطر تكلفته غير معروفة لا يُقرأ ربحاً بتكلفة صفر، وسعر شراء اليوم مش تكلفة بيع قديم.
      // البند يخرج من الربح المعروف، ويتعدّد ويُسمّى — نفس تعريف getProfitSummary.
      const prodStats = new Map<string, { name: string; qty: number; revenue: number; cost: number; unknownQty: number; unknownRevenue: number }>();
      const prodLookup = new Map(data.products.map(p => [p.id, p]));
      const invoiceById = new Map(data.invoices.map(inv => [inv.id, inv]));

      for (const inv of data.invoices) {
        if (!inRange(inv.date, dateRange) || excludedIds.has(inv.customerId)) continue;
        // توزيع نسبة الخصم على بنود الفاتورة لو كان هناك خصم لتحقيق مطابقة عادلة
        const discountFactor = inv.subtotal > 0 ? inv.total / inv.subtotal : 1;
        for (const item of inv.items) {
          const p = prodLookup.get(item.productId);
          if (entities.categoryFilter && p?.category !== entities.categoryFilter) continue;
          const cur = prodStats.get(item.productId) || { name: item.productName, qty: 0, revenue: 0, cost: 0, unknownQty: 0, unknownRevenue: 0 };
          const lineRevenue = item.total * discountFactor;
          cur.qty += item.quantity;
          // A1: سطر مختلط — الجزء المعروف/المقدَّر في الربح، والمجهول وحده برّه.
          const split = splitLineCostParts(item, 'sale');
          const valuedQty = split.knownQty + split.estimatedQty;
          cur.unknownQty += split.unknownQty;
          cur.unknownRevenue += split.quantity > 0 ? lineRevenue * (split.unknownQty / split.quantity) : 0;
          cur.revenue += split.quantity > 0 ? lineRevenue * (valuedQty / split.quantity) : 0;
          cur.cost += split.valuedCost;
          prodStats.set(item.productId, cur);
        }
      }
      for (const ret of liveReturns(data.returns)) {
        if (!inRange(ret.date, dateRange) || excludedIds.has(ret.customerId)) continue;
        // TX-03: إجمالي المرتجع المخزَّن صافي (بعد خصم فاتورته)، وسطوره بالسعر الكامل.
        // خصم سطر المرتجع بلا نسبة الخصم كان بيربّح الصنف ٢٠٫٠٠ أقل من صفحة الأرباح
        // (٢٢٠٫٠٠ في المساعد مقابل ٢٤٠٫٠٠ في الصفحة) لنفس الفاتورة والمرتجع.
        const retInvoice = ret.invoiceId ? invoiceById.get(ret.invoiceId) : null;
        const retDiscountFactor = retInvoice && Number(retInvoice.subtotal) > 0
          ? Number(retInvoice.total) / Number(retInvoice.subtotal)
          : 1;
        for (const item of ret.items) {
          const p = prodLookup.get(item.productId);
          if (entities.categoryFilter && p?.category !== entities.categoryFilter) continue;
          // AG-P2-M88: مرتجع صنف بلا بيع في نفس المدى خسارة تُحسب، لا صف يُسقط.
          // شاشة الأرباح تحسبه على العميل، فإسقاطه هنا يجعل الجدولين يخبران المحل رقمين مختلفين.
          let cur = prodStats.get(item.productId);
          if (!cur) {
            cur = { name: item.productName || prodLookup.get(item.productId)?.name || item.productId, qty: 0, revenue: 0, cost: 0, unknownQty: 0, unknownRevenue: 0 };
            prodStats.set(item.productId, cur);
          }
          cur.qty -= item.quantity;
          const split = splitLineCostParts(item, 'return');
          const valuedQty = split.knownQty + split.estimatedQty;
          const lineRevenue = toAmount(item.total) * retDiscountFactor;
          cur.unknownQty -= split.unknownQty;
          cur.unknownRevenue -= split.quantity > 0 ? lineRevenue * (split.unknownQty / split.quantity) : 0;
          cur.revenue -= split.quantity > 0 ? lineRevenue * (valuedQty / split.quantity) : 0;
          cur.cost -= split.valuedCost;
        }
      }

      const limit = entities.topK || 10;
      const list = Array.from(prodStats.values())
        .map(s => ({ ...s, profit: roundMoney(s.revenue - s.cost) }))
        .sort((a, b) => b.profit - a.profit)
        .slice(0, limit);
      const unknownProducts = Array.from(prodStats.values()).filter(s => Math.abs(s.unknownQty) > 0);
      const unknownUnits = unknownProducts.reduce((n, s) => n + Math.abs(s.unknownQty), 0);

      return {
        result: {
          understood: true,
          intent,
          title: `الأصناف الأعلى ربحية — ${periodLabel}`,
          periodLabel,
          summary: list.length
            ? `أعلى صنف ربحاً هو ${list[0].name} بربح معروف قبل مصروفات المحل ${money(list[0].profit)} ${currency} من بيع ${qtyFmt(list[0].qty)} وحدة.`
              + (unknownProducts.length
                ? ` مستبعد من الربح المعروف: ${unknownUnits} وحدة في ${cnt(unknownProducts.length, CNT.productGen)} تكلفتها وقت البيع غير معروفة (${unknownProducts.slice(0, 5).map(s => s.name).join('، ')}).`
                : '')
            : 'لا توجد مبيعات كافية في هذه الفترة.',
          calculationNote: 'ربح الصنف قبل مصروفات المحل = صافي مبيعاته (بعد خصم المرتجعات ونسبة خصم الفاتورة) - تكلفته الفعلية وقت البيع (costAtSale). سطر بلا تكلفة وقت البيع خارج الربح المعروف، ولا يُقدَّر بسعر شراء اليوم.',
          table: list.length
            ? {
                headers: ['الصنف', 'صافي الكمية', 'المبيعات', 'التكلفة', 'الربح قبل مصروفات المحل'],
                rows: list.map(r => [r.name, qtyFmt(r.qty), money(r.revenue), money(r.cost), money(r.profit)])
              }
            : undefined,
          actionLinks: [{ label: 'فتح شاشة الأرباح', to: '/profits' }]
        }
      };
    }

    // ────────────────────────── العملاء والمديونيات ──────────────────────────
    case 'customer_debt': {
      if (entities.customerAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'customer',
          entities.customerCandidates.map(c => ({ id: c.item.id, name: c.item.name, sub: c.item.region || c.item.phone }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }

      if (!entities.customer) {
        if (entities.representative && !entities.representativeAmbiguous) {
          // المستخدم كتب اسم شخص طلع مندوب مش عميل
          return executeParsedClause({ ...clause, intent: 'rep_balance' }, data, index, options);
        }
        if (entities.representativeAmbiguous) {
          const amb = makeAmbiguityResult(
            clause,
            'representative',
            entities.representativeCandidates.map(r => ({ id: r.item.id, name: r.item.name, sub: r.item.company }))
          );
          return { result: amb.result, pendingClarification: amb.pending };
        }
        return {
          result: {
            understood: false,
            intent,
            title: 'لم أجد عميلاً أو مندوباً بهذا الاسم',
            needsClarification: 'تأكد من الاسم أو اكتب جزءاً من الاسم المسجل في قائمة العملاء أو المندوبين.',
            actionLinks: [{ label: 'عرض قائمة العملاء', to: '/customers' }]
          }
        };
      }

      const cust = entities.customer.item;
      const balance = getIndexedCustomerBalance(cust);
      const invs = index.invoicesByCustomerId.get(cust.id) || [];
      const cols = index.collectionsByCustomerId.get(cust.id) || [];
      const setts = index.settlementsByCustomerId?.get(cust.id) || [];
      const rets = index.returnsByCustomerId.get(cust.id) || [];

      const openingBal = toAmount(cust.openingBalance);
      const invSum = invs.reduce((s, i) => s + toAmount(i.total), 0);
      const colSum = cols.reduce((s, c) => s + toAmount(c.amount), 0);
      const settSum = setts.reduce((s, x) => s + toAmount(x.amount), 0);
      const retSum = rets.reduce((s, r) => s + toAmount(r.total), 0);

      let summary = `رصيد العميل ${cust.name} متزن حالياً (0 ${currency}).`;
      if (balance > 0) summary = `العميل ${cust.name} عليه مديونية قدرها ${money(balance)} ${currency}.`;
      else if (balance < 0) summary = `العميل ${cust.name} له رصيد دائن (زيادة مدفوعة) قدره ${money(Math.abs(balance))} ${currency}.`;
      // اختلاف إجمالي مستند العميل يُسمّى (مخزَّن 9999 وسطوره 500) — الرصيد على
      // المخزَّن، والاختلاف لا يمر صامتًا في رد المساعد.
      const custMismatches = documentTotalMismatches({ invoices: invs, returns: rets });
      if (custMismatches.length) {
        summary += ` اختلاف إجمالي مستند: ${custMismatches.map((m) => `${m.label}: ${documentMismatchDetail(m)}`).join('؛ ')} — الرصيد محسوب على الإجمالي المخزَّن، راجع المستند.`;
      }

      const stats = [
        ...(Math.abs(openingBal) > 0.0001
          ? [{ label: 'الرصيد الافتتاحي', value: `${money(openingBal)} ${currency}` }]
          : []),
        { label: 'إجمالي الفواتير', value: `${money(invSum)} ${currency}` },
        { label: 'إجمالي التحصيلات', value: `${money(colSum)} ${currency}`, tone: 'good' as const },
        ...(settSum > 0
          ? [{ label: 'تسويات العميل', value: `${money(settSum)} ${currency}`, tone: 'good' as const }]
          : []),
        ...(retSum > 0
          ? [{ label: 'المرتجعات', value: `${money(retSum)} ${currency}` }]
          : []),
        {
          label: balance < 0 ? 'رصيد دائن للعميل' : 'الرصيد المستحق',
          value: `${money(Math.abs(balance))} ${currency}`,
          tone: balance > 0 ? ('bad' as const) : ('good' as const)
        }
      ].slice(0, 5);

      return {
        trackedEntity: { type: 'customer', id: cust.id, name: cust.name },
        result: {
          understood: true,
          intent,
          title: `حساب العميل — ${cust.name}`,
          periodLabel: 'الرصيد التراكمي حتى الآن',
          summary,
          calculationNote: `الرصيد = الافتتاحي (${money(openingBal)}) + الفواتير (${money(invSum)}) - التحصيلات (${money(colSum)}) - تسويات العميل (${money(settSum)}) - المرتجعات (${money(retSum)}) + المسترد النقدي.`,
          stats,
          quickReplies: [
            { label: 'كشف حسابه', query: `كشف حساب ${cust.name}` },
            { label: 'آخر فاتورة له', query: `آخر فاتورة لـ ${cust.name}` }
          ],
          actionLinks: [{ label: `فتح كشف حساب ${cust.name}`, to: `/customers/${cust.id}/statement` }]
        }
      };
    }

    case 'customer_transactions': {
      if (entities.customerAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'customer',
          entities.customerCandidates.map(c => ({ id: c.item.id, name: c.item.name, sub: c.item.region || c.item.phone }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      if (!entities.customer) {
        if (entities.representative) {
          return executeParsedClause({ ...clause, intent: 'rep_purchases_and_payments' }, data, index, options);
        }
        return {
          result: {
            understood: false,
            intent,
            title: 'حدد اسم العميل لعرض تعاملاته',
            needsClarification: 'اكتب اسم العميل مثلاً: "كشف حساب أحمد محمد".',
            actionLinks: [{ label: 'فتح صفحة العملاء', to: '/customers' }]
          }
        };
      }

      const cust = entities.customer.item;
      const balance = getIndexedCustomerBalance(cust);
      const invs = (index.invoicesByCustomerId.get(cust.id) || []).filter(i => inRange(i.date, dateRange));
      const cols = (index.collectionsByCustomerId.get(cust.id) || []).filter(c => inRange(c.date, dateRange));
      const setts = (index.settlementsByCustomerId?.get(cust.id) || []).filter(s => inRange(s.date, dateRange));
      const rets = (index.returnsByCustomerId.get(cust.id) || []).filter(r => inRange(r.date, dateRange));

      type TxRow = { date: string; kind: string; ref: string; amount: string };
      const txs: TxRow[] = [
        ...invs.map(i => ({ date: i.date, kind: 'فاتورة بيع', ref: i.number, amount: `+${money(i.total)}` })),
        ...cols.map(c => ({ date: c.date, kind: 'تحصيل نقدي', ref: c.notes || '—', amount: `-${money(c.amount)}` })),
        ...setts.map(s => ({ date: s.date, kind: 'تسوية عميل', ref: s.notes || '—', amount: `-${money(s.amount)}` })),
        ...rets.map(r => ({ date: r.date, kind: 'مرتجع عميل', ref: r.notes || '—', amount: `-${money(r.total)}` }))
      ].sort((a, b) => b.date.localeCompare(a.date));

      return {
        trackedEntity: { type: 'customer', id: cust.id, name: cust.name },
        result: {
          understood: true,
          intent,
          title: `كشف حساب العميل — ${cust.name} — ${periodLabel}`,
          periodLabel,
          summary: `كشف حساب ${cust.name} عن فترة (${periodLabel}): يوجد ${cnt(txs.length, CNT.movement)} (${cnt(invs.length, CNT.invoiceGen)}، ${cnt(cols.length, CNT.collection)}، ${cnt(rets.length, CNT.retGen)}). الرصيد الحالي الكلي: ${money(balance)} ${currency}.`,
          stats: [
            { label: 'فواتير الفترة', value: `${money(sumAmounts(invs, (i: any) => i.total))} ${currency}` },
            { label: 'تحصيلات الفترة', value: `${money(sumAmounts(cols, (c: any) => c.amount))} ${currency}`, tone: 'good' },
            { label: 'الرصيد الإجمالي الحالي', value: `${money(balance)} ${currency}`, tone: balance > 0 ? 'bad' : 'good' }
          ],
          table: txs.length > 0
            ? {
                headers: ['التاريخ', 'النوع', 'المرجع / ملاحظات', 'المبلغ'],
                rows: txs.slice(0, 15).map(t => [t.date, t.kind, t.ref, t.amount])
              }
            : undefined,
          actionLinks: [{ label: 'فتح كشف الحساب التفصيلي', to: `/customers/${cust.id}/statement` }]
        }
      };
    }

    case 'customer_last_invoice': {
      if (entities.customerAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'customer',
          entities.customerCandidates.map(c => ({ id: c.item.id, name: c.item.name, sub: c.item.region || c.item.phone }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      if (!entities.customer) {
        return executeParsedClause({ ...clause, intent: 'last_invoice' }, data, index, options);
      }
      const cust = entities.customer.item;
      const invs = [...(index.invoicesByCustomerId.get(cust.id) || [])].sort(
        (a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')
      );
      if (invs.length === 0) {
        return {
          trackedEntity: { type: 'customer', id: cust.id, name: cust.name },
          result: {
            understood: true,
            intent,
            title: `آخر فاتورة — ${cust.name}`,
            summary: `لا توجد أي فواتير مسجلة للعميل ${cust.name} حتى الآن.`
          }
        };
      }
      const last = invs[0];
      return {
        trackedEntity: { type: 'customer', id: cust.id, name: cust.name },
        result: {
          understood: true,
          intent,
          title: `آخر فاتورة للعميل ${cust.name} (${last.number})`,
          periodLabel: `تاريخ ${last.date}`,
          summary: `آخر فاتورة للعميل ${cust.name} برقم ${last.number} بتاريخ ${last.date} بإجمالي ${money(last.total)} ${currency}.`,
          stats: [
            { label: 'رقم الفاتورة', value: last.number },
            { label: 'التاريخ', value: last.date },
            { label: 'عدد الأصناف', value: String(last.items.length) },
            { label: 'الإجمالي', value: `${money(last.total)} ${currency}`, tone: 'good' }
          ],
          table: {
            headers: ['الصنف', 'الكمية', 'سعر الوحدة', 'الإجمالي'],
            rows: last.items.map(it => [it.productName, qtyFmt(it.quantity), money(it.unitPrice), money(it.total)])
          },
          actionLinks: [{ label: `كشف حساب ${cust.name}`, to: `/customers/${cust.id}/statement` }]
        }
      };
    }

    case 'customer_last_collection': {
      if (entities.customerAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'customer',
          entities.customerCandidates.map(c => ({ id: c.item.id, name: c.item.name, sub: c.item.region || c.item.phone }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      if (!entities.customer) {
        return {
          result: {
            understood: false,
            intent,
            title: 'حدد اسم العميل',
            needsClarification: 'من فضلك اذكر اسم العميل لمعرفة آخر تحصيل له.'
          }
        };
      }
      const cust = entities.customer.item;
      const cols = [...(index.collectionsByCustomerId.get(cust.id) || [])].sort(
        (a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')
      );
      if (cols.length === 0) {
        return {
          trackedEntity: { type: 'customer', id: cust.id, name: cust.name },
          result: {
            understood: true,
            intent,
            title: `آخر تحصيل — ${cust.name}`,
            summary: `لم تُسجل أي تحصيلات نقدية من العميل ${cust.name} حتى الآن.`
          }
        };
      }
      const last = cols[0];
      const balance = getIndexedCustomerBalance(cust);
      return {
        trackedEntity: { type: 'customer', id: cust.id, name: cust.name },
        result: {
          understood: true,
          intent,
          title: `آخر تحصيل من العميل ${cust.name}`,
          periodLabel: `تاريخ ${last.date}`,
          summary: `آخر سداد من ${cust.name} كان بمبلغ ${money(last.amount)} ${currency} بتاريخ ${last.date}.`,
          stats: [
            { label: 'تاريخ السداد', value: last.date },
            { label: 'المبلغ المدفوع', value: `${money(last.amount)} ${currency}`, tone: 'good' },
            { label: 'الرصيد المتبقي عليه', value: `${money(balance)} ${currency}`, tone: balance > 0 ? 'bad' : 'good' }
          ],
          actionLinks: [{ label: 'فتح كشف الحساب', to: `/customers/${cust.id}/statement` }]
        }
      };
    }

    case 'customers_with_debt': {
      const thresh = entities.thresholdAmount;
      const withBalance = data.customers
        .filter(c => !excludedIds.has(c.id))
        .map(c => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
          region: c.region,
          balance: getIndexedCustomerBalance(c),
          // الرصيد ممكن يطلع رقم مقروء وهو ناقص: `toAmount` بتحوّل النص غير المقروء لصفر،
          // فعميل فاتورته مجهولة كان بيتحسب «مش مديون» ويسقط من العدّ في السكوت.
          unreadable: collectCustomerUnreadableAmounts(c, data).total > 0
        }));
      // قاعدة ١٤:٣٢: عميل رصيده غير مقروء ما يتشالش من العدّ والإجمالي في السكوت — يتسمّى.
      const unreadableBalances = withBalance.filter(r => r.unreadable || isUnreadableAmount(r.balance));
      const unreadableNote = unreadableBalances.length
        ? `ملحوظة: ${cnt(unreadableBalances.length, CNT.customerGen)} رصيده غير مقروء (${unreadableBalances.slice(0, 5).map(r => r.name).join(' · ')}${unreadableBalances.length > 5 ? ' وغيرهم' : ''}) — مش داخلين في العدّ ولا في الإجمالي.`
        : '';
      const negated = (entities as any).negatedDebt === true;
      const rows = withBalance
        .filter(r => !r.unreadable && !isUnreadableAmount(r.balance)
          && (negated ? r.balance <= 0 : r.balance > 0 && matchesThreshold(r.balance, thresh)))
        .sort((a, b) => negated ? a.balance - b.balance : b.balance - a.balance);
      if (negated) {
        const shownNeg = rows.slice(0, entities.topK || 20);
        return {
          result: {
            understood: true,
            intent,
            title: 'العملاء اللي مش عليهم فلوس',
            periodLabel: 'الرصيد التراكمي الحالي',
            summary: (rows.length
              ? `يوجد ${cnt(rows.length, CNT.customer)} مش عليهم مديونية حالياً (رصيدهم صفر أو دائن).`
              : 'كل العملاء عليهم مديونية حالياً.') + (unreadableNote ? ' ' + unreadableNote : ''),
            warning: unreadableNote || undefined,
            stats: [{ label: 'عدد العملاء بلا مديونية', value: String(rows.length) }],
            table: rows.length ? {
              headers: ['العميل', 'الهاتف', 'المنطقة', 'الرصيد'],
              rows: shownNeg.map(r => [r.name, r.phone || '—', r.region || '—', money(r.balance)])
            } : undefined,
            actionLinks: [{ label: 'فتح شاشة العملاء', to: '/customers' }]
          }
        };
      }

      const filterNote = thresh ? ` (${describeThreshold(thresh, currency)})` : '';
      if (rows.length === 0) {
        return {
          result: {
            understood: true,
            intent,
            title: `العملاء المديونون${filterNote}`,
            periodLabel: 'الرصيد التراكمي الحالي',
            summary: (thresh
              ? `لا يوجد أي عميل مديونيته ${describeThreshold(thresh, currency)} حالياً.`
              : 'لا يوجد أي عميل عليه مديونية حالياً.') + (unreadableNote ? ' ' + unreadableNote : ''),
            warning: unreadableNote || undefined
          }
        };
      }
      const totalDebt = sumAmounts(rows, (r: any) => r.balance);
      const shown = rows.slice(0, entities.topK || 20);
      return {
        result: {
          understood: true,
          intent,
          title: `العملاء المديونون${filterNote}`,
          periodLabel: 'الرصيد التراكمي حتى الآن',
          summary: `يوجد ${cnt(rows.length, { zero: 'لا عملاء عليهم مديونية', one: 'عميل واحد عليه مديونية', two: 'عميلان عليهما مديونية', few: 'عملاء عليهم مديونية', many: 'عميلاً عليهم مديونية' })}${filterNote} بإجمالي ${money(totalDebt)} ${currency}. أكبر مديونية على ${rows[0].name} (${money(rows[0].balance)} ${currency}).` + (unreadableNote ? ' ' + unreadableNote : ''),
          warning: unreadableNote || undefined,
          calculationNote: exclNote,
          stats: [
            { label: 'عدد المديونين', value: String(rows.length) },
            { label: 'إجمالي المديونيات', value: `${money(totalDebt)} ${currency}`, tone: 'bad' }
          ],
          table: {
            headers: ['العميل', 'الهاتف', 'المنطقة', 'المديونية'],
            rows: shown.map(r => [r.name, r.phone || '—', r.region || '—', money(r.balance)])
          },
          actionLinks: [{ label: 'فتح شاشة العملاء', to: '/customers' }]
        }
      };
    }

    case 'inactive_customers': {
      // C: اللي ما اشتروش في الفترة — بلا فاتورة بيع في المدى، والفترة
      // متسمّية. بلا فترة صريحة: آخر 30 يوم.
      const range = dateRange || (() => {
        const to = todayYmd(now);
        const fromDate = new Date(now); fromDate.setDate(fromDate.getDate() - 29);
        return { from: todayYmd(fromDate), to, label: 'آخر 30 يوم' };
      })();
      const boughtIds = new Set(data.invoices.filter(i => inRange(i.date, range)).map(i => i.customerId));
      const rows = data.customers
        .filter(c => !excludedIds.has(c.id) && !boughtIds.has(c.id))
        .map(c => ({
          name: c.name, phone: c.phone, region: c.region,
          balance: getIndexedCustomerBalance(c),
          lastInv: index.customerLastInvoiceDate.get(c.id) || 'لم يشترِ أبداً'
        }))
        .sort((a, b) => String(a.lastInv).localeCompare(String(b.lastInv)));
      return {
        result: {
          understood: true,
          intent,
          title: `العملاء اللي ما اشتروش — ${range.label}`,
          periodLabel: range.label,
          summary: rows.length
            ? `يوجد ${cnt(rows.length, CNT.customer)} ما اشتروش في فترة (${range.label}) — بلا فاتورة بيع مسجلة فيها.`
            : `كل العملاء اشتروا في فترة (${range.label}).`,
          table: rows.length ? {
            headers: ['العميل', 'الهاتف', 'المنطقة', 'المديونية الحالية', 'آخر فاتورة'],
            rows: rows.slice(0, entities.topK || 25).map(r => [r.name, r.phone || '—', r.region || '—', money(r.balance), r.lastInv])
          } : undefined,
          actionLinks: [{ label: 'فتح شاشة العملاء', to: '/customers' }]
        }
      };
    }

    case 'late_customers': {
      const today = todayYmd(now);
      const rows = data.customers
        .filter(c => !excludedIds.has(c.id))
        .map(c => {
          const balance = getIndexedCustomerBalance(c);
          const lastCol = index.customerLastCollectionDate.get(c.id);
          const lastSettlement = index.customerLastSettlementDate?.get(c.id);
          const lastInv = index.customerLastInvoiceDate.get(c.id);
          // التسوية حركة حساب حقيقية لقياس آخر نشاط، لكن عمود «آخر تحصيل» يظل نقدياً فقط.
          const refDate = [lastCol, lastSettlement, lastInv].filter(Boolean).sort().at(-1);
          const daysSince = refDate ? daysBetweenDates(today, refDate) : null;
          return {
            name: c.name,
            phone: c.phone,
            balance,
            lastCol: lastCol || 'لم يسدد',
            daysSince: daysSince ?? 9999
          };
        })
        // C: «مش متأخرين» عكس القائمة: رصيدهم مش مديون، أو آخر حركة
        // (تحصيل/فاتورة) في آخر 30 يوم — المعيار متقال في الرد.
        .filter(r => entities.negatedLate
          ? (r.balance <= 0 || r.daysSince <= 30)
          : r.balance > 0)
        .sort((a, b) => entities.negatedLate
          ? a.daysSince - b.daysSince || b.balance - a.balance
          : b.daysSince - a.daysSince || b.balance - a.balance)
        .slice(0, entities.topK || 15);

      return {
        result: {
          understood: true,
          intent,
          title: entities.negatedLate ? 'العملاء اللي مش متأخرين' : 'العملاء الأكثر تأخراً عن السداد',
          periodLabel: `حتى تاريخ ${today}`,
          summary: entities.negatedLate
            ? (rows.length
              ? `يوجد ${cnt(rows.length, CNT.customer)} مش متأخرين: رصيدهم صفر/دائن، أو آخر تحصيل/تسوية/فاتورة لهم في آخر 30 يوم.`
              : 'كل العملاء المديونين متأخرين حسب آخر تحصيل/فاتورة.')
            : rows.length
              ? `يوجد ${cnt(rows.length, { zero: 'لا عملاء لديهم مديونية مفتوحة', one: 'عميل واحد لديه مديونية مفتوحة', two: 'عميلان لديهما مديونية مفتوحة', few: 'عملاء لديهم مديونية مفتوحة', many: 'عميلاً لديهم مديونية مفتوحة' })}، مرتبين حسب أقدم تاريخ آخر تحصيل/تسوية/فاتورة.`
              : 'لا توجد مديونيات مفتوحة حالياً.',
          warning: 'لا يوجد حقل تاريخ استحقاق (Due Date) في البرنامج؛ تم الترتيب بناءً على المدة منذ آخر تحصيل أو تسوية عميل أو فاتورة.',
          table: rows.length
            ? {
                headers: ['العميل', 'المديونية', 'آخر تحصيل', 'منذ (يوم)'],
                rows: rows.map(r => [r.name, money(r.balance), r.lastCol, r.daysSince === 9999 ? 'رصيد افتتاحي' : r.daysSince])
              }
            : undefined,
          actionLinks: [{ label: 'تسجيل تحصيل', to: '/collections' }]
        }
      };
    }

    case 'top_customers': {
      const map = new Map<string, { name: string; count: number; total: number }>();
      // AG-P2-M88: إيراد الفاتورة من قارئ واحد — نفس اللي جدول الأصناف بيقرا منه. الفاتورة اللي
      // مبلغها غير مقروء مستبعدة ومسمّاة (كانت بتتجمع خاماً فتعطي 40.00 مقابل 160.00 في الأصناف).
      let unreadableInvoices = 0;
      const basis = entities.negatedDiscount === 'before_discount' ? 'before_discount' : 'after_discount';
      for (const inv of data.invoices) {
        if (!inRange(inv.date, dateRange) || excludedIds.has(inv.customerId)) continue;
        const revenue = getInvoiceRevenue(inv, basis);
        if (revenue.value === null) { unreadableInvoices += 1; continue; }
        const key = inv.customerId || inv.customerName;
        const cur = map.get(key) || { name: inv.customerName, count: 0, total: 0 };
        cur.count += 1;
        cur.total += revenue.value;
        map.set(key, cur);
      }
      const limit = entities.topK || 10;
      const rows = Array.from(map.values()).sort((a, b) => b.total - a.total).slice(0, limit);
      return {
        result: {
          understood: true,
          intent,
          title: `أكثر العملاء شراءً — ${periodLabel}`,
          periodLabel,
          summary: rows.length
            ? `أكثر عميل شراءً هو ${rows[0].name} بإجمالي ${money(rows[0].total)} ${currency} (${cnt(rows[0].count, CNT.invoiceGen)}).`
            : 'لا توجد فواتير في هذه الفترة.',
          calculationNote: [
            entities.negatedDiscount === 'before_discount' ? 'القيم محسوبة قبل الخصم.' : '',
            unreadableInvoices > 0 ? `${cnt(unreadableInvoices, CNT.invoiceGen)} مبلغها غير مقروء — مستبعدة من الإجمالي ومسمّاة، ومش محسوبة صفراً.` : ''
          ].filter(Boolean).join(' ') || undefined,
          table: rows.length
            ? {
                headers: ['الترتيب', 'العميل', 'عدد الفواتير', 'إجمالي المشتريات'],
                rows: rows.map((r, idx) => [idx + 1, r.name, r.count, money(r.total)])
              }
            : undefined,
          actionLinks: [{ label: 'فتح التقارير', to: '/reports' }]
        }
      };
    }

    // ────────────────────────── المبيعات والفواتير والمرتجعات ──────────────────────────
    case 'sales_summary': {
      const thresh = entities.thresholdAmount;
      const cat = entities.categoryFilter;
      const prodCatMap = cat ? new Map(data.products.map(p => [p.id, p.category])) : null;

      let invoices = data.invoices.filter(i => inRange(i.date, dateRange) && !excludedIds.has(i.customerId));

      if (cat && prodCatMap) {
        let catSubtotal = 0;
        let catNetTotal = 0;
        const matchedInvs: { number: string; customerName: string; date: string; total: number }[] = [];
        for (const inv of invoices) {
          const factor = inv.subtotal > 0 ? inv.total / inv.subtotal : 1;
          let invCatSub = 0;
          for (const it of inv.items) {
            if (prodCatMap.get(it.productId) === cat) {
              invCatSub += it.total;
            }
          }
          if (invCatSub > 0) {
            const invCatNet = invCatSub * factor;
            if (!matchesThreshold(invCatNet, thresh)) continue;
            catSubtotal += invCatSub;
            catNetTotal += invCatNet;
            matchedInvs.push({ number: inv.number, customerName: inv.customerName, date: inv.date, total: invCatNet });
          }
        }
        const catLabel = PRODUCT_CATEGORIES[cat] || cat;
        const catDiscount = Math.max(0, catSubtotal - catNetTotal);
        const beforeDiscount = entities.negatedDiscount === 'before_discount';
        const primary = beforeDiscount ? catSubtotal : catNetTotal;
        return {
          result: {
            understood: true,
            intent,
            title: `ملخص مبيعات (${catLabel}) — ${periodLabel}`,
            periodLabel,
            summary: `إجمالي مبيعات "${catLabel}" (${periodLabel}) هو ${money(primary)} ${currency} ضمن ${cnt(matchedInvs.length, CNT.invoiceGen)}.`,
            calculationNote: `تم حصر بنود فئة ${catLabel} مع توزيع نسبة خصم الفواتير على البنود.${exclNote ? ' ' + exclNote : ''}`,
            stats: [
              { label: 'عدد الفواتير', value: String(matchedInvs.length) },
              { label: beforeDiscount ? 'المبيعات قبل الخصم' : 'صافي مبيعات الفئة', value: `${money(primary)} ${currency}`, tone: 'good' },
              { label: 'حصة الخصم', value: `${money(catDiscount)} ${currency}` }
            ],
            table: matchedInvs.length
              ? {
                  headers: ['رقم الفاتورة', 'العميل', 'التاريخ', 'قيمة الفئة'],
                  rows: matchedInvs.slice(-12).reverse().map(i => [i.number, i.customerName, i.date, money(i.total)])
                }
              : undefined,
            actionLinks: [{ label: 'فتح شاشة الفواتير', to: '/invoices' }]
          }
        };
      }

      // قاعدة ١٤:٣٢ — الفاتورة اللي قيمتها مش مقروءة تخرج من الإجمالي **وتتسمّى**،
      // ما تتحوّلش صفر ولا NaN. قبل كده كانت بتتحسب فالشاشة تقول «إجمالي المبيعات NaN ج.م».
      const unreadableInvoices = invoices.filter(
        i => isUnreadableAmount(i.total) || (i.subtotal !== undefined && isUnreadableAmount(i.subtotal)) ||
          (i.discount !== undefined && isUnreadableAmount(i.discount))
      );
      const unreadableSet = new Set(unreadableInvoices);
      invoices = invoices.filter(i => !unreadableSet.has(i));
      const unreadableNote = unreadableInvoices.length
        ? `ملحوظة: ${cnt(unreadableInvoices.length, CNT.invoiceGen)} قيمتها غير مقروءة (${unreadableInvoices.slice(0, 5).map(i => i.number).join(' · ')}${unreadableInvoices.length > 5 ? ' وغيرها' : ''}) — مش داخلة في الإجمالي.`
        : '';

      if (thresh) {
        invoices = invoices.filter(i => matchesThreshold(i.total, thresh));
      }

      const subtotalSum = sumAmounts(invoices, (i: any) => i.subtotal ?? i.total);
      const discountSum = invoices.reduce((s, i) => s + (i.discount || 0), 0);
      const netTotal = sumAmounts(invoices, (i: any) => i.total);
      const beforeDiscount = entities.negatedDiscount === 'before_discount';
      const primary = beforeDiscount ? subtotalSum : netTotal;
      const threshNote = thresh ? ` (${describeThreshold(thresh, currency)})` : '';

      return {
        result: {
          understood: true,
          intent,
          title: `ملخص المبيعات${threshNote} — ${periodLabel}`,
          periodLabel,
          summary: (beforeDiscount
            ? `إجمالي المبيعات قبل الخصم${threshNote} (${periodLabel}) هو ${money(subtotalSum)} ${currency} من ${cnt(invoices.length, CNT.invoiceGen)} (الخصومات ${money(discountSum)} والصافي ${money(netTotal)}).`
            : `إجمالي المبيعات${threshNote} (${periodLabel}) هو ${money(netTotal)} ${currency} من ${cnt(invoices.length, CNT.invoiceGen)}.`
          ) + (unreadableNote ? ' ' + unreadableNote : ''),
          warning: unreadableNote || undefined,
          calculationNote: exclNote,
          stats: [
            { label: 'عدد الفواتير', value: String(invoices.length) },
            { label: beforeDiscount ? 'المبيعات قبل الخصم' : 'صافي المبيعات', value: `${money(primary)} ${currency}`, tone: 'good' },
            { label: 'الخصومات', value: `${money(discountSum)} ${currency}` },
            { label: beforeDiscount ? 'بعد الخصم' : 'قبل الخصم', value: `${money(beforeDiscount ? netTotal : subtotalSum)} ${currency}` }
          ],
          table: invoices.length
            ? {
                headers: ['رقم الفاتورة', 'العميل', 'التاريخ', 'الصافي'],
                rows: invoices.slice(-12).reverse().map(i => [i.number, i.customerName, i.date, money(i.total)])
              }
            : undefined,
          actionLinks: [{ label: 'فتح شاشة الفواتير', to: '/invoices' }]
        }
      };
    }

    case 'sales_comparison': {
      const pair = comparisonPair || extractTemporalScope('مقارنة بين الشهرين', now).comparisonPair!;
      const curInv = data.invoices.filter(i => inRange(i.date, pair.current) && !excludedIds.has(i.customerId));
      const prevInv = data.invoices.filter(i => inRange(i.date, pair.previous) && !excludedIds.has(i.customerId));
      const curTotal = sumAmounts(curInv, (i: any) => i.total);
      const prevTotal = sumAmounts(prevInv, (i: any) => i.total);
      const { diff, pctText } = pctDiffText(curTotal, prevTotal);
      const dir = diff > 0 ? 'زادت' : diff < 0 ? 'قلت' : 'تساوت';

      return {
        result: {
          understood: true,
          intent,
          title: `مقارنة المبيعات: ${pair.comparisonLabel}`,
          periodLabel: `${pair.current.label} مقابل ${pair.previous.label}`,
          summary: `${dir} المبيعات في ${pair.current.label} (${money(curTotal)} ${currency}) مقارنةً بـ ${pair.previous.label} (${money(prevTotal)} ${currency}) بفارق ${money(Math.abs(diff))} ${currency} (${pctText}).`,
          stats: [
            { label: pair.current.label, value: `${money(curTotal)} ${currency}`, tone: 'good' },
            { label: pair.previous.label, value: `${money(prevTotal)} ${currency}` },
            { label: 'الفارق', value: `${diff >= 0 ? '+' : ''}${money(diff)} ${currency}`, tone: diff >= 0 ? 'good' : 'bad' },
            { label: 'التغير', value: pctText, tone: diff >= 0 ? 'good' : 'bad' }
          ],
          table: {
            headers: ['البيان', pair.current.label, pair.previous.label],
            rows: [
              ['عدد الفواتير', curInv.length, prevInv.length],
              ['إجمالي المبيعات', money(curTotal), money(prevTotal)]
            ]
          },
          actionLinks: [{ label: 'فتح التقارير', to: '/reports' }]
        }
      };
    }

    case 'best_sales_period': {
      const byMonth = new Map<string, { month: string; count: number; total: number }>();
      for (const inv of data.invoices) {
        if (!inRange(inv.date, dateRange) || excludedIds.has(inv.customerId)) continue;
        const m = inv.date.slice(0, 7);
        const cur = byMonth.get(m) || { month: m, count: 0, total: 0 };
        cur.count += 1;
        cur.total += inv.total;
        byMonth.set(m, cur);
      }
      const list = Array.from(byMonth.values()).sort((a, b) => b.total - a.total);
      if (list.length === 0) {
        return {
          result: {
            understood: true,
            intent,
            title: 'أعلى فترات المبيعات',
            summary: 'لا توجد فواتير مبيعات مسجلة بعد.'
          }
        };
      }
      return {
        result: {
          understood: true,
          intent,
          title: 'أعلى شهور المبيعات تحقيقاً',
          periodLabel,
          summary: `أعلى شهر في المبيعات هو ${list[0].month} بإجمالي ${money(list[0].total)} ${currency} (${cnt(list[0].count, CNT.invoiceGen)}).`,
          table: {
            headers: ['الشهر', 'عدد الفواتير', 'إجمالي المبيعات'],
            rows: list.slice(0, 12).map(r => [r.month, r.count, money(r.total)])
          },
          actionLinks: [{ label: 'فتح التقارير', to: '/reports' }]
        }
      };
    }

    case 'last_invoice': {
      const sorted = [...data.invoices].sort(
        (a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')
      );
      if (sorted.length === 0) {
        return {
          result: {
            understood: true,
            intent,
            title: 'آخر فاتورة',
            summary: 'لا توجد أي فواتير مبيعات مسجلة في البرنامج حتى الآن.'
          }
        };
      }
      const inv = sorted[0];
      return {
        result: {
          understood: true,
          intent,
          title: `آخر فاتورة مسجلة — ${inv.number}`,
          periodLabel: `تاريخ ${inv.date}`,
          summary: `آخر فاتورة هي ${inv.number} للعميل ${inv.customerName} بتاريخ ${inv.date} بقيمة ${money(inv.total)} ${currency}.`,
          stats: [
            { label: 'رقم الفاتورة', value: inv.number },
            { label: 'العميل', value: inv.customerName },
            { label: 'التاريخ', value: inv.date },
            { label: 'الإجمالي', value: `${money(inv.total)} ${currency}`, tone: 'good' }
          ],
          table: {
            headers: ['الصنف', 'الكمية', 'السعر', 'الإجمالي'],
            rows: inv.items.map(it => [it.productName, qtyFmt(it.quantity), money(it.unitPrice), money(it.total)])
          },
          actionLinks: [{ label: 'عرض كل الفواتير', to: '/invoices' }]
        }
      };
    }

    case 'invoice_lookup': {
      const inv = entities.invoice;
      if (!inv) {
        return {
          result: {
            understood: false,
            intent,
            title: 'لم أجد فاتورة بهذا الرقم',
            needsClarification: `لم أتمكن من العثور على فاتورة برقم "${entities.invoiceNumberQuery || ''}". تأكد من رقم الفاتورة في شاشة الفواتير.`,
            actionLinks: [{ label: 'فتح قائمة الفواتير', to: '/invoices' }]
          }
        };
      }
      return {
        result: {
          understood: true,
          intent,
          title: `تفاصيل الفاتورة — ${inv.number}`,
          periodLabel: `تاريخ ${inv.date}`,
          summary: `فاتورة ${inv.number} للعميل ${inv.customerName} بتاريخ ${inv.date}: المجموع قبل الخصم ${money(inv.subtotal)} والخصم ${money(inv.discount)} والصافي ${money(inv.total)} ${currency}.`,
          stats: [
            { label: 'العميل', value: inv.customerName },
            { label: 'التاريخ', value: inv.date },
            { label: 'الخصم', value: `${money(inv.discount)} ${currency}` },
            { label: 'الصافي', value: `${money(inv.total)} ${currency}`, tone: 'good' }
          ],
          table: {
            headers: ['الصنف', 'الكمية', 'سعر الوحدة', 'الإجمالي'],
            rows: inv.items.map(it => [it.productName, qtyFmt(it.quantity), money(it.unitPrice), money(it.total)])
          },
          // M-100: الرقم النهائي ممكن يتكرر بين أيام مختلفة — الفاتورة المعروضة هي الأحدث، والباقي بيتسمّى
          warning: (entities.invoiceNumberMatchCount || 0) > 1
            ? `فيه ${entities.invoiceNumberMatchCount} فواتير رقمها بينتهي بـ«${entities.invoiceNumberQuery}» — المعروضة أحدثهم بتاريخ ${inv.date}.`
            : undefined,
          actionLinks: [{ label: 'تعديل أو عرض الفواتير', to: '/invoices' }]
        }
      };
    }

    case 'product_price': {
      // PC-098 (مقاس ١٥ ديسمبر): «سعر سماد ب» كان بيرجع «رصيد الصنف — سماد ب». السعر سؤال عن
      // **الأسعار**، والرد الصح: سعر البيع وسعر الشراء من بطاقة الصنف (نفس الحقول اللي الشاشة بتعرضها).
      if (entities.productAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'product',
          entities.productCandidates.map(p => ({ id: p.item.id, name: p.item.name, sub: p.item.tradeName }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      const prodPrice = entities.product && entities.product.item;
      if (!prodPrice) {
        return { result: { understood: true, intent, title: 'سعر صنف', summary: 'حدّد اسم الصنف — مثال: «سعر سماد ب».' } };
      }
      // السعر رقم اتقرأ أو نص المحل زي ما هو — النص الغامض بيتقال «غير مقروء»، مش صفر.
      const priceText = (raw: unknown) => {
        if (raw === null || raw === undefined || String(raw).trim() === '') return 'غير مسجّل';
        const n = Number(raw);
        return Number.isFinite(n) ? `${money(n)} ${currency}` : 'غير مقروء';
      };
      const saleTxt = priceText((prodPrice as any).salePrice);
      const buyTxt = priceText((prodPrice as any).purchasePrice);
      // B8: سعر الشراء رقم تكلفة — محمي بكلمة سر الأرباح زي الربح نفسه.
      // سؤال صريح عن الشراء/التكلفة وهو مقفول ⇒ بوابة كلمة السر؛ سؤال سعر
      // عام يعرض البيع بس ويسمّي إن الشراء محمي.
      const asksPurchase = /(شراء|تكلفه|تكلفة|جاي بكام|واخدينه بكام|سعر الجمله)/.test(clause.normalized || '');
      if (profitLocked(data, options) && asksPurchase) {
        const gate = checkProfitGate('product_profit', data, options);
        if (gate) return { result: { ...gate, intent } };
      }
      const buyLocked = profitLocked(data, options);
      return {
        trackedEntity: { type: 'product', id: prodPrice.id, name: prodPrice.name },
        result: {
          understood: true,
          intent,
          title: `سعر الصنف — ${productDisplayName(prodPrice)}`,
          summary: buyLocked
            ? `سعر بيع ${prodPrice.name}: ${saleTxt} (للـ${prodPrice.unit || 'وحدة'}). سعر الشراء محمي بكلمة سر الأرباح. الرصيد الحالي ${qtyFmt(prodPrice.currentStock)} ${prodPrice.unit || 'وحدة'}.`
            : `سعر ${prodPrice.name}: البيع ${saleTxt} · الشراء ${buyTxt} (للـ${prodPrice.unit || 'وحدة'}). الرصيد الحالي ${qtyFmt(prodPrice.currentStock)} ${prodPrice.unit || 'وحدة'}.`,
          stats: [
            { label: 'سعر البيع', value: saleTxt },
            ...(buyLocked ? [] : [{ label: 'آخر سعر شراء', value: buyTxt }]),
            { label: 'الرصيد الحالي', value: `${qtyFmt(prodPrice.currentStock)} ${prodPrice.unit || 'وحدة'}` }
          ],
          ...(buyLocked ? { requiresProfitUnlock: true } : {}),
          actionLinks: [{ label: 'صفحة المنتجات', to: '/products' }]
        }
      };
    }

    case 'product_discount': {
      // PC-098 (قرار ١٥ ديسمبر): «خصم سماد ب» كان بيرد بمبيعات الصنف — رقم صحيح على سؤال تاني.
      // الخصم في البرنامج **على الفاتورة** (مفيش خصم على السطر)، فالإجابة الصح: نصيب سطور الصنف
      // من خصومات الفواتير بنفس نسبة التوزيع المستخدمة في المحاسبة — ومفيش خصم ⇒ «مفيش» صريحة.
      if (entities.productAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'product',
          entities.productCandidates.map(p => ({ id: p.item.id, name: p.item.name, sub: p.item.tradeName }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      const prodD = entities.product && entities.product.item;
      if (!prodD) {
        return { result: { understood: true, intent, title: 'خصم صنف', summary: 'حدّد اسم الصنف — مثال: «خصم سماد ب».' } };
      }
      let share = 0, docs = 0, unreadableDocs = 0;
      for (const inv of data.invoices) {
        if (!inRange(inv.date, dateRange) || excludedIds.has(inv.customerId)) continue;
        const disc = Number(inv.discount);
        const sub = Number(inv.subtotal);
        const hit = (inv.items || []).filter(it => it.productId === prodD.id);
        if (!hit.length) continue;
        docs += 1;
        if (!Number.isFinite(disc) || disc <= 0) continue;
        if (!Number.isFinite(sub) || sub <= 0) { unreadableDocs += 1; continue; }
        const lineTotal = hit.reduce((s, it) => s + Math.max(0, Number(it.total) || 0), 0);
        share += lineTotal * (disc / sub);
      }
      const shareR = Math.round(share * 100) / 100;
      if (!(shareR > 0)) {
        return {
          result: {
            understood: true,
            intent,
            title: `خصم الصنف — ${productDisplayName(prodD)}`,
            periodLabel,
            summary: unreadableDocs > 0
              ? `مفيش خصومات مقروءة على ${prodD.name} في ${periodLabel}: ${unreadableDocs === 1 ? 'فاتورة واحدة عليها' : `${unreadableDocs} فواتير عليها`} خصم بمبلغ غير مقروء.`
              : `مفيش خصومات مسجّلة على ${prodD.name} في ${periodLabel}.`,
            stats: [{ label: 'نصيب الصنف من الخصومات', value: `0.00 ${currency}` }]
          }
        };
      }
      return {
        trackedEntity: { type: 'product', id: prodD.id, name: prodD.name },
        result: {
          understood: true,
          intent,
          title: `خصم الصنف — ${productDisplayName(prodD)}`,
          periodLabel,
          summary: `نصيب ${prodD.name} من خصومات الفواتير في ${periodLabel}: ${money(shareR)} ${currency} في ${cnt(docs, CNT.invoiceGen)}. (الخصم بيتسجل على الفاتورة كلها، والنصيب محسوب بنسبة سطر الصنف.)`
            + (unreadableDocs > 0 ? ` و${cnt(unreadableDocs, CNT.invoiceGen)} خصمها غير مقروء خارج الحساب.` : ''),
          stats: [
            { label: 'نصيب الصنف من الخصومات', value: `${money(shareR)} ${currency}` },
            { label: 'عدد الفواتير', value: String(docs) },
            ...(unreadableDocs > 0 ? [{ label: 'فواتير بخصم غير مقروء (خارج الرقم)', value: String(unreadableDocs), tone: 'bad' as const }] : [])
          ],
          actionLinks: [{ label: 'صفحة الفواتير', to: '/invoices' }]
        }
      };
    }

    case 'product_profit': {
      // PC-098 (مقاس ١٥ ديسمبر): ربح صنف واحد من **تكلفة المبيعات المسجّلة على السطور**
      // (`costAtSale`) وصافي إيراد السطر بعد حصته من الخصم — نفس تعريف شاشة الأرباح، مش حساب تاني.
      // السطر اللي تكلفته غير معروفة **بيتسمّى** وما بيتحسبش صفراً، ولو مفيش سطر معروف خالص
      // الرد بيقول إنه مش قادر يحسب — مش بيرد برقم من نوع تاني (كان بيرد «رصيد الصنف»).
      if (entities.productAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'product',
          entities.productCandidates.map(p => ({ id: p.item.id, name: p.item.name, sub: p.item.tradeName }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      const prodP = entities.product && entities.product.item;
      if (!prodP) {
        return { result: { understood: true, intent, title: 'ربح صنف', summary: 'حدّد اسم الصنف اللي عايز ربحيته — مثال: «ربح سماد ب».' } };
      }
      let knownRev = 0, knownCost = 0, knownQty = 0, unknownLines = 0, unknownQty = 0, invCountP = 0;
      for (const inv of data.invoices) {
        if (!inRange(inv.date, dateRange) || excludedIds.has(inv.customerId)) continue;
        const factor = inv.subtotal > 0 ? inv.total / inv.subtotal : 1;
        let hit = false;
        for (const it of inv.items) {
          if (it.productId !== prodP.id) continue;
          hit = true;
          const qty = Math.max(0, Number(it.quantity) || 0);
          const rev = Math.max(0, Number(it.total) || 0) * factor;
          const costRaw = (it as any).costAtSale;
          const costKnown = (it as any).costUnknown !== true && costRaw !== null && costRaw !== undefined && Number.isFinite(Number(costRaw));
          if (!costKnown) { unknownLines += 1; unknownQty += qty; continue; }
          knownRev += rev;
          knownCost += Number(costRaw) * qty;
          knownQty += qty;
        }
        if (hit) invCountP += 1;
      }
      const profitP = Math.round((knownRev - knownCost) * 100) / 100;
      if (knownQty <= 0 && unknownQty <= 0) {
        return { result: { understood: true, intent, title: `ربح الصنف — ${productDisplayName(prodP)}`, summary: `مفيش مبيعات مسجّلة لـ${prodP.name} في ${periodLabel} — فمفيش ربح أتحسب.` } };
      }
      if (knownQty <= 0) {
        return { result: { understood: true, intent, title: `ربح الصنف — ${productDisplayName(prodP)}`, summary: `مش قادر أحسب ربح ${prodP.name} من البيانات المتاحة: كل سطور بيعه في ${periodLabel} تكلفتها غير معروفة (${qtyFmt(unknownQty)} ${prodP.unit || 'وحدة'}). شوف «تقارير ← الأرباح» بعد ما تتسجل التكلفة.` } };
      }
      return {
        trackedEntity: { type: 'product', id: prodP.id, name: prodP.name },
        result: {
          understood: true,
          intent,
          title: `ربح الصنف — ${productDisplayName(prodP)}`,
          periodLabel,
          summary: `ربح ${prodP.name} في ${periodLabel}: ${money(profitP)} ${currency} من ${qtyFmt(knownQty)} ${prodP.unit || 'وحدة'} (إيراد ${money(knownRev)} − تكلفة ${money(knownCost)}).`
            + (unknownLines > 0 ? ` فيه ${unknownLines === 1 ? 'سطر واحد' : `${unknownLines} سطور`} تكلفته غير معروفة (${qtyFmt(unknownQty)} ${prodP.unit || 'وحدة'}) خارج الحساب.` : ''),
          stats: [
            { label: 'الربح', value: `${money(profitP)} ${currency}`, tone: profitP >= 0 ? 'good' : 'bad' },
            { label: 'الإيراد (بعد حصة الخصم)', value: `${money(knownRev)} ${currency}` },
            { label: 'تكلفة المبيعات', value: `${money(knownCost)} ${currency}` },
            { label: 'الكمية المحسوبة', value: `${qtyFmt(knownQty)} ${prodP.unit || 'وحدة'}` },
            ...(unknownLines > 0 ? [{ label: 'سطور بتكلفة غير معروفة (خارج الرقم)', value: String(unknownLines), tone: 'bad' as const }] : [])
          ],
          actionLinks: [{ label: 'صفحة الأرباح', to: '/reports' }]
        }
      };
    }

    case 'sales_by_product': {
      if (entities.productAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'product',
          entities.productCandidates.map(p => ({ id: p.item.id, name: p.item.name, sub: p.item.tradeName }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      if (!entities.product) {
        return executeParsedClause({ ...clause, intent: 'top_selling_products' }, data, index, options);
      }

      const prod = entities.product.item;
      let soldQty = 0;
      let soldRev = 0;
      let invCount = 0;
      for (const inv of data.invoices) {
        if (!inRange(inv.date, dateRange) || excludedIds.has(inv.customerId)) continue;
        let hitInInv = false;
        const factor = inv.subtotal > 0 ? inv.total / inv.subtotal : 1;
        for (const it of inv.items) {
          if (it.productId === prod.id) {
            soldQty += it.quantity;
            soldRev += it.total * factor;
            hitInInv = true;
          }
        }
        if (hitInInv) invCount++;
      }
      let returnedQty = 0;
      let returnedRev = 0;
      for (const ret of liveReturns(data.returns)) {
        if (!inRange(ret.date, dateRange) || excludedIds.has(ret.customerId)) continue;
        for (const it of ret.items) {
          if (it.productId === prod.id) {
            returnedQty += it.quantity;
            returnedRev += it.total;
          }
        }
      }
      const netQty = soldQty - returnedQty;
      const netRev = soldRev - returnedRev;

      return {
        trackedEntity: { type: 'product', id: prod.id, name: prod.name },
        result: {
          understood: true,
          intent,
          title: `مبيعات الصنف — ${productDisplayName(prod)}`,
          periodLabel,
          summary:
            returnedQty > 0
              ? `صافي المبيعات من ${prod.name} (${periodLabel}): ${qtyFmt(netQty)} ${prod.unit || 'وحدة'} بقيمة ${money(netRev)} ${currency} (بعد خصم مرتجعات ${qtyFmt(returnedQty)} ${prod.unit || 'وحدة'}).`
              : `تم بيع ${qtyFmt(netQty)} ${prod.unit || 'وحدة'} من ${prod.name} (${periodLabel}) بقيمة صافية ${money(netRev)} ${currency} في ${cnt(invCount, CNT.invoiceGen)}. الرصيد المتاح حالياً: ${qtyFmt(prod.currentStock)}.`,
          stats: [
            { label: 'صافي الكمية المباعة', value: `${qtyFmt(netQty)} ${prod.unit || 'وحدة'}`, tone: 'good' },
            { label: 'صافي المبيعات', value: `${money(netRev)} ${currency}`, tone: 'good' },
            { label: 'عدد الفواتير', value: String(invCount) },
            { label: 'الرصيد الحالي', value: `${qtyFmt(prod.currentStock)} ${prod.unit || 'وحدة'}` }
          ],
          actionLinks: [{ label: 'صفحة المنتجات', to: '/products' }]
        }
      };
    }

    case 'sales_by_rep': {
      if (entities.representativeAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'representative',
          entities.representativeCandidates.map(r => ({ id: r.item.id, name: r.item.name, sub: r.item.company }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }

      const custByRep = new Map<string, string[]>();
      for (const c of data.customers) {
        if (c.representativeId) {
          const arr = custByRep.get(c.representativeId) || [];
          arr.push(c.id);
          custByRep.set(c.representativeId, arr);
        }
      }

      if (entities.representative) {
        const rep = entities.representative.item;
        const linkedCustomerIds = new Set(custByRep.get(rep.id) || []);
        const linkedInvs = data.invoices.filter(
          i => inRange(i.date, dateRange) && linkedCustomerIds.has(i.customerId)
        );
        const total = sumAmounts(linkedInvs, (i: any) => i.total);
        const repAcc = getRepresentativeBalance(rep.id, data);

        return {
          trackedEntity: { type: 'representative', id: rep.id, name: rep.name },
          result: {
            understood: true,
            intent,
            title: `تقرير خاص بالمندوب — ${rep.name}`,
            periodLabel,
            summary:
              linkedCustomerIds.size > 0
                ? `مبيعات العملاء المرتبطين بالمندوب ${rep.name} (${cnt(linkedCustomerIds.size, CNT.customerGen)}) خلال ${periodLabel}: ${money(total)} ${currency} من ${cnt(linkedInvs.length, CNT.invoiceGen)}.`
                : `المندوب ${rep.name} غير مرتبط بعملاء؛ إجمالي بضاعة التوريد المستلمة منه ${money(repAcc.receivedValue)} ${currency}.`,
            warning:
              'تنبيه: فواتير البيع في Agri Plus لا تحمل حقل مندوب مباشرة؛ المندوبون مخصصون كموردي بضاعة (فواتير التوريد)، وما يعرض هنا يربط الفواتير عبر حقل "مندوب العميل" إن وجد.',
            stats: [
              { label: 'عملاء مرتبطون', value: String(linkedCustomerIds.size) },
              { label: 'مبيعات عملائه', value: `${money(total)} ${currency}` },
              { label: 'توريدات المندوب (كل الفترات)', value: `${money(repAcc.receivedValue)} ${currency}` },
              { label: 'رصيد المندوب الحالي', value: `${money(repAcc.balance)} ${currency}` }
            ],
            actionLinks: [{ label: `كشف حساب ${rep.name}`, to: `/representatives/${rep.id}/statement` }]
          }
        };
      }

      return {
        result: {
          understood: true,
          intent,
          title: 'ملاحظة هامة حول مبيعات المندوبين',
          summary:
            'في Agri Plus، المندوبون هم موردو بضاعة (فواتير استلام، مدفوعات، ومرتجعات)، وفواتير البيع مرتبطة بالعملاء مباشرة بدون حقل مندوب.',
          warning: 'يمكنك عرض حسابات وتوريدات المندوبين أو تحديد اسم مندوب معين لاحتساب مبيعات العملاء المرتبطين به.',
          quickReplies: [
            { label: 'حسابات المندوبين', query: 'حسابات المندوبين' },
            { label: 'إجمالي المبيعات', query: 'كام إجمالي المبيعات؟' }
          ],
          actionLinks: [{ label: 'شاشة المندوبين', to: '/representatives' }]
        }
      };
    }

    case 'rep_customers': {
      if (entities.representativeAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'representative',
          entities.representativeCandidates.map(r => ({ id: r.item.id, name: r.item.name, sub: r.item.company }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      if (!entities.representative) {
        return executeParsedClause({ ...clause, intent: 'all_reps_balances' }, data, index, options);
      }

      const rep = entities.representative.item;
      const linked = data.customers
        .filter(c => String(c.representativeId ?? '') === String(rep.id))
        .map(c => ({
          c,
          balance: getIndexedCustomerBalance(c),
          sales: (index.invoicesByCustomerId.get(c.id) || [])
            .filter(i => inRange(i.date, dateRange))
            .reduce((s, i) => s + i.total, 0)
        }))
        .sort((a, b) => b.balance - a.balance);

      const totalDebt = linked.reduce((s, x) => s + Math.max(0, x.balance), 0);
      return {
        trackedEntity: { type: 'representative', id: rep.id, name: rep.name },
        result: {
          understood: true,
          intent,
          title: `عملاء المندوب — ${rep.name}`,
          periodLabel: dateRange ? periodLabel : 'كل الفترات المسجلة',
          summary: linked.length
            ? `المندوب ${rep.name} مرتبط به ${cnt(linked.length, CNT.customer)} بإجمالي مديونية حالية ${money(totalDebt)} ${currency}.`
            : `لا يوجد عملاء مرتبطون حالياً بالمندوب ${rep.name} في بيانات العملاء.`,
          stats: [
            { label: 'عدد العملاء', value: String(linked.length) },
            { label: 'إجمالي مديونيتهم', value: `${money(totalDebt)} ${currency}`, tone: totalDebt > 0 ? 'bad' : 'good' }
          ],
          table: linked.length
            ? {
                headers: ['العميل', 'المنطقة', 'المبيعات', 'الرصيد المستحق'],
                rows: linked.map(x => [x.c.name, x.c.region || '—', money(x.sales), money(x.balance)])
              }
            : undefined,
          actionLinks: [{ label: `كشف حساب ${rep.name}`, to: `/representatives/${rep.id}/statement` }]
        }
      };
    }

    case 'purchases_summary': {
      const repFilter = entities.representative?.item;
      const receipts = (data.stockReceipts || []).filter(
        r => inRange(r.date, dateRange) && (!repFilter || String(r.representativeId ?? '') === String(repFilter.id))
      );
      const payments = (data.payments || []).filter(
        p => inRange(p.date, dateRange) && (!repFilter || String(p.representativeId ?? '') === String(repFilter.id))
      );
      const repRets = (data.representativeReturns || []).filter(
        rr => inRange(rr.date, dateRange) && (!repFilter || String(rr.representativeId ?? '') === String(repFilter.id))
      );

      // tip25 (بند V): قيمة الاستلام من نفس تعريف الشاشة والكشف — لا من totalValue مباشرة،
      // وسطر بلا تكلفة يُستبعد ويُسمّى بدل ما يتسقّط بصمت.
      const receiptBreakdowns = receipts.map(r => ({ rec: r, b: getStockReceiptValueBreakdown(r, data.products) }));
      const receivedTotal = receiptBreakdowns.reduce((s, x) => s + (typeof x.b.value === 'number' ? x.b.value : 0), 0);
      // المستند اللي مخزَّنه رقم مقروء معلوم ولو فيه سطر ناقص — فالمستبعد هو اللي excluded بس
      const receiptUnknownLines = receiptBreakdowns.reduce((s, x) => s + (x.b.excluded ? (x.b.unknownLines || 0) : 0), 0);
      const receiptUnknownNames = Array.from(new Set(receiptBreakdowns.flatMap(x => (x.b.excluded ? x.b.unknownNames : []))));
      const paidTotal = sumAmounts(payments, (p: any) => p.amount);
      // tip25 (خطوة 1): قيمة مرتجع المندوب من التعريف الواحد
      const returnedTotal = repRets.reduce((s: number, rr) => s + (getRepresentativeReturnValue(rr, data.products) ?? 0), 0);

      const titleSuffix = repFilter ? ` (${repFilter.name})` : '';
      return {
        trackedEntity: repFilter ? { type: 'representative', id: repFilter.id, name: repFilter.name } : undefined,
        result: {
          understood: true,
          intent,
          title: `ملخص المشتريات والتوريدات${titleSuffix} — ${periodLabel}`,
          periodLabel,
          summary: `إجمالي المشتريات المستلمة من الموردين${titleSuffix} خلال (${periodLabel}): ${money(receivedTotal)} ${currency} من ${cnt(receipts.length, CNT.invoiceGen)} شراء، والمسدد للموردين خلال نفس الفترة ${money(paidTotal)} ${currency}.`
            + (receiptUnknownLines > 0
              ? ` مستبعد من القيمة: ${receiptUnknownLines} سطر تكلفته غير معروفة${receiptUnknownNames.length ? ` (${receiptUnknownNames.slice(0, 5).join('، ')})` : ''}.`
              : ''),
          calculationNote: 'تحسب أرقام هذه الفترة من فواتير الشراء والمدفوعات ومرتجعات المندوبين المسجلة ضمن التاريخ المحدد.',
          stats: [
            { label: 'فواتير الشراء', value: String(receipts.length) },
            { label: 'قيمة المشتريات', value: `${money(receivedTotal)} ${currency}`, tone: 'neutral' },
            { label: 'المدفوع للموردين', value: `${money(paidTotal)} ${currency}`, tone: 'good' },
            { label: 'مرتجعات للمندوبين', value: `${money(returnedTotal)} ${currency}` }
          ],
          table: receipts.length
            ? {
                headers: ['التاريخ', 'المندوب', 'الأصناف', 'قيمة الفاتورة', 'المسدد'],
                rows: receipts.slice(-12).reverse().map(r => {
                  // نداء واحد: الفحص والطباعة على نفس القيمة، مش نداءين ممكن يختلفوا
                  const receiptValue = getStockReceiptValue(r, data.products);
                  return [
                    r.date,
                    r.representativeName,
                    String(r.items.length),
                    receiptValue === null ? 'غير مقروء' : money(receiptValue),
                    money(r.paidAmount || 0)
                  ];
                })
              }
            : undefined,
          actionLinks: [{ label: 'فتح فواتير الشراء', to: '/stock-receipts' }]
        }
      };
    }

    case 'returns_summary': {
      const custRets = liveReturns(data.returns).filter(r => inRange(r.date, dateRange) && !excludedIds.has(r.customerId));
      const repRets = (data.representativeReturns || []).filter(r => inRange(r.date, dateRange));
      const custRetTotal = sumAmounts(custRets, (r: any) => r.total);
      const custRefunds = sumAmounts(custRets, (r: any) => r.refundAmount);
      // tip25 (خطوة 1): نفس التعريف
      const repRetTotal = repRets.reduce((s: number, r) => s + (getRepresentativeReturnValue(r, data.products) ?? 0), 0);

      return {
        result: {
          understood: true,
          intent,
          title: `ملخص المرتجعات — ${periodLabel}`,
          periodLabel,
          summary: `مرتجعات العملاء (${periodLabel}): ${cnt(custRets.length, CNT.retGen)} بقيمة ${money(custRetTotal)} ${currency} (منها مسترد نقدي ${money(custRefunds)}). ومرتجعات للمندوبين: ${repRets.length} بقيمة ${money(repRetTotal)} ${currency}.`,
          stats: [
            { label: 'مرتجعات العملاء', value: `${money(custRetTotal)} ${currency}`, tone: custRetTotal > 0 ? 'bad' : 'neutral' },
            { label: 'المسترد نقداً للعملاء', value: `${money(custRefunds)} ${currency}` },
            { label: 'مرتجعات للمندوبين', value: `${money(repRetTotal)} ${currency}` }
          ],
          table: custRets.length > 0
            ? {
                headers: ['العميل', 'التاريخ', 'قيمة المرتجع', 'مسترد نقدي'],
                rows: custRets.slice(-10).reverse().map(r => [r.customerName, r.date, money(r.total), money(r.refundAmount || 0)])
              }
            : undefined,
          actionLinks: [{ label: 'مرتجعات العملاء', to: '/customer-returns' }]
        }
      };
    }

    // ────────────────────────── التحصيلات والمقبوضات ──────────────────────────
    case 'collections_summary': {
      const cols = data.collections.filter(c => inRange(c.date, dateRange) && !excludedIds.has(c.customerId));
      // «كاش لم يُرَد»: `getNetCollections` بتحتاج كل المرتجعات (هي بتفلتر الاسترداد بنفسها)،
      // وإلا خصم الكاش بيتوه والمساعد يقول رقم غير التقارير واللوحة.
      const allRets = data.returns.filter(r => inRange(r.date, dateRange) && !excludedIds.has(r.customerId));
      const rets = liveReturns(allRets);
      const gross = cols.reduce((s, c) => s + c.amount, 0);
      const refunds = rets.reduce((s, r) => s + (r.refundAmount || 0), 0);
      const net = getNetCollections(cols, allRets);

      return {
        result: {
          understood: true,
          intent,
          title: `التحصيلات والمقبوضات — ${periodLabel}`,
          periodLabel,
          summary:
            refunds > 0
              ? `صافي التحصيلات (${periodLabel}) هو ${money(net)} ${currency} (إجمالي مقبوض ${money(gross)} بعد خصم مستردات نقدية ${money(refunds)}).`
              : `إجمالي ما تم تحصيله (${periodLabel}) هو ${money(net)} ${currency} من ${cols.length} عملية تحصيل.`,
          calculationNote: 'صافي التحصيلات = مجموع التحصيلات - المسترد النقدي للعملاء عند المرتجعات.',
          stats: [
            { label: 'عدد التحصيلات', value: String(cols.length) },
            { label: 'إجمالي التحصيلات', value: `${money(gross)} ${currency}` },
            { label: 'مستردات نقدية', value: `${money(refunds)} ${currency}`, tone: refunds > 0 ? 'bad' : 'neutral' },
            { label: 'صافي التحصيلات', value: `${money(net)} ${currency}`, tone: 'good' }
          ],
          table: cols.length
            ? {
                headers: ['العميل', 'التاريخ', 'المبلغ', 'ملاحظات'],
                rows: cols.slice(-10).reverse().map(c => [c.customerName, c.date, money(c.amount), c.notes || '—'])
              }
            : undefined,
          actionLinks: [{ label: 'فتح شاشة التحصيلات', to: '/collections' }]
        }
      };
    }

    case 'collections_payers': {
      const cols = data.collections.filter(c => inRange(c.date, dateRange) && !excludedIds.has(c.customerId));
      const byCust = new Map<string, { name: string; count: number; total: number; lastDate: string }>();
      for (const c of cols) {
        const key = c.customerId || c.customerName;
        const cur = byCust.get(key) || { name: c.customerName, count: 0, total: 0, lastDate: c.date };
        cur.count += 1;
        cur.total += c.amount;
        if (c.date > cur.lastDate) cur.lastDate = c.date;
        byCust.set(key, cur);
      }
      const rows = Array.from(byCust.values()).sort((a, b) => b.total - a.total);
      const totalPaid = rows.reduce((s, r) => s + r.total, 0);

      return {
        result: {
          understood: true,
          intent,
          title: `العملاء المسدّدون — ${periodLabel}`,
          periodLabel,
          summary: rows.length
            ? `قام ${cnt(rows.length, CNT.customer)} بالسداد (${periodLabel}) بإجمالي ${money(totalPaid)} ${currency}.`
            : `لم يسجل أي سداد من العملاء خلال (${periodLabel}).`,
          stats: [
            { label: 'عدد المسددين', value: String(rows.length) },
            { label: 'إجمالي المدفوع', value: `${money(totalPaid)} ${currency}`, tone: 'good' }
          ],
          table: rows.length
            ? {
                headers: ['العميل', 'عدد الدفعات', 'إجمالي المسدد', 'آخر سداد'],
                rows: rows.slice(0, entities.topK || 15).map(r => [r.name, r.count, money(r.total), r.lastDate])
              }
            : undefined,
          actionLinks: [{ label: 'فتح شاشة التحصيلات', to: '/collections' }]
        }
      };
    }

    case 'collections_vs_sales': {
      const invs = data.invoices.filter(i => inRange(i.date, dateRange) && !excludedIds.has(i.customerId));
      const cols = data.collections.filter(c => inRange(c.date, dateRange) && !excludedIds.has(c.customerId));
      const allRets = data.returns.filter(r => inRange(r.date, dateRange) && !excludedIds.has(r.customerId));
      const rets = liveReturns(allRets);

      const salesTotal = invs.reduce((s, i) => s + i.total, 0);
      const retTotal = rets.reduce((s, r) => s + r.total, 0);
      const netSales = salesTotal - retTotal;
      // نفس قاعدة collections_summary: كل المرتجعات للدالة، والسارية للحساب.
      const netCol = getNetCollections(cols, allRets);
      const uncollectedPeriod = Math.max(0, netSales - netCol);
      const rate = netSales > 0 ? Math.min(999, (netCol / netSales) * 100) : 0;

      const totalOpenDebt = data.customers
        .filter(c => !excludedIds.has(c.id))
        .reduce((s, c) => s + Math.max(0, getIndexedCustomerBalance(c)), 0);

      return {
        result: {
          understood: true,
          intent,
          title: `نسبة التحصيل والمتبقي — ${periodLabel}`,
          periodLabel,
          summary: `صافي المبيعات بعد المرتجعات (${periodLabel}): ${money(netSales)} ${currency}، وصافي التحصيل: ${money(netCol)} ${currency} (نسبة ${rate.toFixed(1)}%). إجمالي المديونيات المتبقية حالياً على كل العملاء: ${money(totalOpenDebt)} ${currency}.`,
          stats: [
            { label: 'صافي المبيعات', value: `${money(netSales)} ${currency}` },
            { label: 'صافي التحصيلات', value: `${money(netCol)} ${currency}`, tone: 'good' },
            { label: 'فرق الفترة غير المحصل', value: `${money(uncollectedPeriod)} ${currency}`, tone: uncollectedPeriod > 0 ? 'bad' : 'good' },
            { label: 'كل المديونيات المفتوحة', value: `${money(totalOpenDebt)} ${currency}`, tone: 'bad' }
          ],
          actionLinks: [{ label: 'شاشة التحصيلات', to: '/collections' }]
        }
      };
    }

    // ────────────────────────── المندوبون ──────────────────────────
    case 'rep_balance':
    case 'rep_purchases_and_payments': {
      if (entities.representativeAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'representative',
          entities.representativeCandidates.map(r => ({ id: r.item.id, name: r.item.name, sub: r.item.company }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      if (!entities.representative) {
        return executeParsedClause({ ...clause, intent: 'all_reps_balances' }, data, index, options);
      }

      const rep = entities.representative.item;
      const acc = getRepresentativeBalance(rep.id, data);
      const receipts = (index.repReceiptsByRepId.get(rep.id) || []).filter(r => inRange(r.date, dateRange));
      const payments = (index.repPaymentsByRepId.get(rep.id) || []).filter(p => inRange(p.date, dateRange));

      const txs = [
        // tip25 (خطوة 1): قيمة الاستلام في كشف المندوب من تعريف الاستلام الواحد، لا من totalValue خام
        ...receipts.map(r => {
          const receiptValue = getStockReceiptValue(r, data.products);
          return { date: r.date, kind: 'فاتورة استلام', ref: r.notes || `${r.items.length} أصناف`, amount: receiptValue === null ? 'غير مقروء' : money(receiptValue) };
        }),
        ...payments.map(p => ({ date: p.date, kind: 'دفعة سداد', ref: p.notes || '—', amount: money(p.amount) }))
      ].sort((a, b) => b.date.localeCompare(a.date));

      return {
        trackedEntity: { type: 'representative', id: rep.id, name: rep.name },
        result: {
          understood: true,
          intent,
          title: `حساب المندوب — ${rep.name}${rep.company ? ` (${rep.company})` : ''}`,
          periodLabel: 'الرصيد التراكمي حتى الآن',
          // PC-054 (قرار ١٤ ديسمبر): القائمة بتقول «الرصيد مش شامل مستند قيمته غير مقروءة»
          // والمساعد كان بيرد الرقم كامل بلا وسم — نفس الدالة، نفس الوسم، نفس الجملة.
          summary:
            (acc.unknownReceipts + acc.unknownReturns > 0
              ? `الرصيد مش شامل ${cnt(acc.unknownReceipts + acc.unknownReturns, CNT.doc)} قيمته غير مقروءة. `
              : '')
            + (acc.unknownOpeningLines > 0
              ? `الرصيد مش شامل ${cnt(acc.unknownOpeningLines, CNT.line)} بضاعة أول مدة بتكلفة غير معروفة. `
              : '')
            + ((acc as any).unknownOpeningBalance ? 'الرصيد الافتتاحي غير مقروء — الرقم جزئي ومش شامله. ' : '')
            + ((acc as any).unknownPayments > 0 ? `${(acc as any).unknownPayments} دفعة مبلغها غير مقروء خارج الرقم. ` : '')
            + ((acc as any).documentMismatches?.length
              ? `اختلاف إجمالي مستند: ${(acc as any).documentMismatches.map((m: any) => `${m.label}: ${documentMismatchDetail(m)}`).join('؛ ')}. `
              : '')
            + (acc.balance > 0
              ? `المحل مستحق عليه للمندوب ${rep.name} مبلغ ${money(acc.balance)} ${currency}.`
              : acc.balance < 0
                ? `للمحل رصيد زائد عند المندوب ${rep.name} بمبلغ ${money(Math.abs(acc.balance))} ${currency}.`
                : `حساب المندوب ${rep.name} متزن تماماً (0 ${currency}).`),
          calculationNote: 'رصيد المندوب = الرصيد الافتتاحي + بضاعة أول المدة باسمه + قيمة البضاعة المستلمة - مرتجعات المندوب - المدفوعات له.',
          stats: [
            ...(acc.openingStockValue > 0 || acc.unknownOpeningLines > 0
              ? [{ label: 'بضاعة أول المدة باسمه (دَين على المحل)', value: `${money(acc.openingStockValue)} ${currency}` }]
              : []),
            { label: 'قيمة البضاعة المستلمة', value: `${money(acc.receivedValue)} ${currency}` },
            { label: 'مرتجعات للمندوب', value: `${money(acc.returnedValue)} ${currency}` },
            { label: 'المدفوع للمندوب', value: `${money(acc.paid)} ${currency}`, tone: 'good' },
            { label: 'الرصيد المتبقي له', value: `${money(acc.balance)} ${currency}`, tone: acc.balance > 0 ? 'bad' : 'good' },
            ...((acc.unknownReceipts + acc.unknownReturns) > 0 ? [{
              label: 'مستندات قيمتها غير مقروءة (خارج الرقم)',
              value: String(acc.unknownReceipts + acc.unknownReturns),
              tone: 'bad' as const
            }] : [])
          ],
          table: intent === 'rep_purchases_and_payments' && txs.length > 0
            ? { headers: ['التاريخ', 'العملية', 'تفاصيل', 'المبلغ'], rows: txs.slice(0, 12).map(t => [t.date, t.kind, t.ref, t.amount]) }
            : undefined,
          actionLinks: [{ label: `كشف حساب ${rep.name}`, to: `/representatives/${rep.id}/statement` }]
        }
      };
    }

    case 'all_reps_balances': {
      const rows = data.representatives
        .map(r => ({ rep: r, ...getRepresentativeBalance(r.id, data) }))
        .sort((a, b) => b.balance - a.balance);

      const totalOwed = rows.reduce((s, r) => s + Math.max(0, r.balance), 0);
      const unknownRepDocs = rows.reduce((s, r) => s + (Number((r as any).unknownReceipts) || 0) + (Number((r as any).unknownReturns) || 0) + (Number((r as any).unknownOpeningLines) || 0) + (Number((r as any).unknownPayments) || 0) + ((r as any).unknownOpeningBalance ? 1 : 0), 0);
      const mismatchRepDocs = rows.reduce((s, r) => s + (((r as any).documentMismatches || []).length), 0);
      return {
        result: {
          understood: true,
          intent,
          title: 'أرصدة المندوبين (الموردين)',
          periodLabel: 'الرصيد التراكمي حتى الآن',
          // PC-054: نفس وسم القائمة — الرقم مش شامل مستندات غير مقروءة، ويتقال بالعدد.
          summary: rows.length
            ? `إجمالي المستحق للمندوبين على المحل: ${money(totalOwed)} ${currency} عبر ${cnt(rows.length, CNT.rep)}.`
              + (unknownRepDocs > 0 ? ` الرقم جزئي: مش شامل ${cnt(unknownRepDocs, CNT.doc)} قيمته غير مقروءة.` : '')
              + (mismatchRepDocs > 0 ? ` ${mismatchRepDocs} مستند إجماليه لا يطابق سطوره.` : '')
            : 'لا يوجد مندوبون مسجلون حالياً.',
          stats: [
            { label: 'عدد المندوبين', value: String(rows.length) },
            { label: 'إجمالي المستحق للمندوبين', value: `${money(totalOwed)} ${currency}`, tone: totalOwed > 0 ? 'bad' : 'good' }
          ],
          table: rows.length
            ? {
                headers: ['المندوب', 'الشركة', 'أول المدة + المستلم', 'المدفوع', 'الرصيد المتبقي'],
                rows: rows.map(r => [r.rep.name, r.rep.company || '—', money(r.openingStockValue + r.receivedValue), money(r.paid), money(r.balance)])
              }
            : undefined,
          actionLinks: [{ label: 'فتح شاشة المندوبين', to: '/representatives' }]
        }
      };
    }

    // ────────────────────────── المخزون والأصناف ──────────────────────────
    case 'low_stock': {
      const zeroOnly = Boolean(entities.zeroStockOnly);
      const thresh = entities.thresholdAmount;
      const rows = data.products
        .filter(p => {
          if (entities.categoryFilter && p.category !== entities.categoryFilter) return false;
          // C: «مش ناقصة» = فوق الحد الأدنى، عكس قائمة النواقص.
          if (entities.negatedLowStock) return p.currentStock > p.minStock;
          if (zeroOnly) return p.currentStock <= 0;
          if (thresh) return matchesThreshold(p.currentStock, thresh);
          return p.currentStock <= p.minStock;
        })
        .sort((a, b) => a.currentStock - b.currentStock);

      const title = entities.negatedLowStock
        ? 'الأصناف اللي مش ناقصة (فوق الحد الأدنى)'
        : zeroOnly
          ? 'الأصناف التي نفدت من المخزون (رصيدها صفر)'
          : thresh
            ? `أصناف مخزونها ${describeThreshold(thresh, 'وحدة')}`
            : 'نواقص المخزون والأصناف التي قاربت على النفاد';

      return {
        result: {
          understood: true,
          intent,
          title,
          periodLabel: 'المخزون الحالي',
          summary: rows.length
            ? zeroOnly
              ? `يوجد ${cnt(rows.length, { zero: 'لا أصناف نفدت', one: 'صنف واحد نفد تماماً', two: 'صنفان نفدا تماماً', few: 'أصناف نفدت تماماً', many: 'صنفاً نفد تماماً' })} (رصيدها صفر في المخزون).`
              : `يوجد ${cnt(rows.length, { zero: 'لا أصناف مطابقة', one: 'صنف واحد مطابق', two: 'صنفان مطابقان', few: 'أصناف مطابقة', many: 'صنفاً مطابقاً' })} لمعيار النواقص.`
            : entities.negatedLowStock
              ? 'مفيش صنف فوق الحد الأدنى حالياً — كل الأصناف ناقصة أو عند الحد.'
              : zeroOnly
                ? 'لا توجد أصناف برصيد صفر حالياً.'
                : 'كل الأصناف في مستوى آمن — لا توجد نواقص حالياً.',
          stats: [{ label: zeroOnly ? 'أصناف نفدت' : 'عدد الأصناف المطابقة', value: String(rows.length), tone: rows.length > 0 ? 'bad' : 'good' }],
          table: rows.length
            ? {
                headers: ['الصنف', 'التصنيف', 'الرصيد الحالي', 'الحد الأدنى'],
                rows: rows.slice(0, entities.topK || 25).map(p => [
                  productDisplayName(p),
                  PRODUCT_CATEGORIES[p.category] || p.category,
                  `${qtyFmt(p.currentStock)} ${p.unit || 'وحدة'}`,
                  qtyFmt(p.minStock)
                ])
              }
            : undefined,
          actionLinks: [{ label: 'فتح صفحة المنتجات', to: '/products' }]
        }
      };
    }

    case 'available_products': {
      const thresh = entities.thresholdAmount;
      // M-103: لو المستخدم حدّد حد رقمي، الحد ده هو الفلتر. «> 0» كان بيتزوّد عليه من عندنا،
      // فـ«أقل من 50» كانت تعني (0 < الرصيد < 50) — حد أدنى ما حدش طلبه، والصنف اللي رصيده صفر يختفي.
      const catOk = (p: { category?: string }) => !entities.categoryFilter || p.category === entities.categoryFilter;
      const rows = data.products
        .filter(p => catOk(p) && (thresh ? matchesThreshold(p.currentStock, thresh) : p.currentStock > 0))
        .sort((a, b) => b.currentStock - a.currentStock);
      const threshNote = thresh ? describeThreshold(thresh, 'وحدة') : '';

      return {
        result: {
          understood: true,
          intent,
          title: entities.categoryFilter
            ? `الأصناف المتاحة (${PRODUCT_CATEGORIES[entities.categoryFilter] || entities.categoryFilter})${thresh ? ' — ' + threshNote : ''}`
            : thresh
              ? `أصناف مخزونها ${threshNote}`
              : 'المنتجات المتاحة بالمخزون',
          periodLabel: 'المخزون الحالي',
          summary: thresh
            ? `يوجد ${cnt(rows.length, CNT.product)} مخزونها ${threshNote} (من إجمالي ${cnt(data.products.length, CNT.registered)}).`
            : `يوجد ${cnt(rows.length, CNT.available)} برصيد أكبر من صفر (من إجمالي ${cnt(data.products.length, CNT.registered)}).`,
          stats: [
            { label: 'أصناف متوفرة', value: String(rows.length), tone: 'good' },
            { label: 'أصناف نفدت', value: String(data.products.filter(p => p.currentStock <= 0).length) }
          ],
          table: rows.length
            ? {
                headers: ['الصنف', 'المادة الفعالة', 'الرصيد', 'سعر البيع'],
                rows: rows.slice(0, entities.topK || 25).map(p => [
                  productDisplayName(p),
                  p.activeIngredient || '—',
                  `${qtyFmt(p.currentStock)} ${p.unit || 'وحدة'}`,
                  money(p.salePrice)
                ])
              }
            : undefined,
          actionLinks: [{ label: 'فتح صفحة المنتجات', to: '/products' }]
        }
      };
    }

    case 'product_stock': {
      // PC-098: سؤال السعر ما يتجاوبش برصيد. لو الكلام فيه كلمة سعر، الرد من نية السعر — مش رقم مخزون
      // يُقرأ كأنه سعر. (شبكة أمان في المنفّذ كمان، مش في المصنّف بس.)
      if (/(?:^|\s)(سعر|السعر|بكام|بكم|سعره|سعرها|تمن|ثمن|تمنه|ثمنه)(?=\s|$)/.test(clause.normalized)) {
        return executeParsedClause({ ...clause, intent: 'product_price' }, data, index, options);
      }
      if (entities.productAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'product',
          entities.productCandidates.map(p => ({ id: p.item.id, name: p.item.name, sub: p.item.tradeName || p.item.activeIngredient }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      if (!entities.product) {
        return {
          result: {
            understood: false,
            intent,
            title: 'لم أجد صنفاً بهذا الاسم',
            needsClarification: 'اكتب اسم الصنف أو الاسم التجاري أو المادة الفعالة بوضوح.',
            actionLinks: [{ label: 'عرض قائمة المنتجات', to: '/products' }]
          }
        };
      }

      const p = entities.product.item;
      return {
        trackedEntity: { type: 'product', id: p.id, name: p.name },
        result: {
          understood: true,
          intent,
          title: `رصيد الصنف — ${productDisplayName(p)}`,
          periodLabel: 'المخزون الحالي',
          summary: `المتوفر من ${p.name} حالياً: ${qtyFmt(p.currentStock)} ${p.unit || 'وحدة'} (الحد الأدنى ${qtyFmt(p.minStock)}) بسعر بيع ${money(p.salePrice)} ${currency}.`,
          stats: [
            { label: 'الرصيد الحالي', value: `${qtyFmt(p.currentStock)} ${p.unit || 'وحدة'}`, tone: p.currentStock <= p.minStock ? 'bad' : 'good' },
            { label: 'الحد الأدنى', value: `${qtyFmt(p.minStock)} ${p.unit || 'وحدة'}` },
            { label: 'سعر البيع', value: `${money(p.salePrice)} ${currency}` },
            { label: 'الشركة', value: p.company || '—' }
          ],
          quickReplies: [
            { label: `حركة ${p.name}`, query: `حركة صنف ${p.name}` },
            { label: `مبيعات ${p.name}`, query: `بعت كام من ${p.name}؟` }
          ],
          actionLinks: [{ label: 'فتح صفحة المنتجات', to: '/products' }]
        }
      };
    }

    case 'top_selling_products': {
      const prodLookup = new Map(data.products.map(p => [p.id, p]));
      const stats = new Map<string, { name: string; unit: string; qty: number; rev: number }>();
      // AG-P2-M88: نفس قارئ الإيراد ونفس الاستبعاد اللي في جدول العملاء — رقم واحد للاثنين.
      let unreadableInvoices = 0;
      for (const inv of data.invoices) {
        if (!inRange(inv.date, dateRange) || excludedIds.has(inv.customerId)) continue;
        const revenue = getInvoiceRevenue(inv, 'after_discount');
        if (revenue.value === null) { unreadableInvoices += 1; continue; }
        const sub = toAmount((inv as any).subtotal);
        // نسبة الخصم من **أرقام مقروءة**: total/subtotal لما الاتنين مقروءين، وإلا 1 (بلا نسبة)
        const factor = sub > 0 ? revenue.value / sub : 1;
        for (const it of inv.items) {
          const p = prodLookup.get(it.productId);
          if (entities.categoryFilter && p?.category !== entities.categoryFilter) continue;
          const cur = stats.get(it.productId) || { name: it.productName, unit: p?.unit || '', qty: 0, rev: 0 };
          cur.qty += it.quantity;
          cur.rev += it.total * factor;
          stats.set(it.productId, cur);
        }
      }
      for (const ret of liveReturns(data.returns)) {
        if (!inRange(ret.date, dateRange) || excludedIds.has(ret.customerId)) continue;
        for (const it of ret.items) {
          const cur = stats.get(it.productId);
          if (!cur) continue;
          cur.qty -= it.quantity;
          cur.rev -= it.total;
        }
      }
      const list = Array.from(stats.values())
        .filter(r => r.qty > 0 || r.rev > 0)
        .sort((a, b) => b.qty - a.qty)
        .slice(0, entities.topK || 10);
      return {
        result: {
          understood: true,
          intent,
          title: `الأصناف الأكثر مبيعاً — ${periodLabel}`,
          periodLabel,
          summary: list.length
            ? `أكثر صنف مبيعاً هو ${list[0].name} بصافي كمية ${qtyFmt(list[0].qty)} ${list[0].unit} (قيمة ${money(list[0].rev)} ${currency}).`
            : 'لا توجد مبيعات في هذه الفترة.',
          calculationNote: [
            'القيم محسوبة بصافي المبيعات بعد خصم المرتجعات ونسبة خصم الفواتير.',
            unreadableInvoices > 0 ? `${cnt(unreadableInvoices, CNT.invoiceGen)} مبلغها غير مقروء — مستبعدة من الإجمالي ومسمّاة.` : ''
          ].filter(Boolean).join(' '),
          table: list.length
            ? {
                headers: ['الترتيب', 'الصنف', 'صافي الكمية المباعة', 'صافي البيع'],
                rows: list.map((r, i) => [i + 1, r.name, `${qtyFmt(r.qty)} ${r.unit || 'وحدة'}`, money(r.rev)])
              }
            : undefined,
          actionLinks: [{ label: 'فتح التقارير', to: '/reports' }]
        }
      };
    }

    case 'stagnant_products': {
      const windowDays = entities.inactivityDays || 30;
      const cutoff = new Date(now);
      cutoff.setDate(cutoff.getDate() - windowDays);
      const cutoffStr = dateRange ? dateRange.from : todayYmd(cutoff);

      const soldSinceCutoff = new Set<string>();
      for (const inv of data.invoices) {
        if (inv.date >= cutoffStr && (!dateRange || inv.date <= dateRange.to)) {
          for (const it of inv.items) soldSinceCutoff.add(it.productId);
        }
      }

      // C: «مش راكدة» = اتباعت في الفترة، عكس قائمة الراكد.
      const stagnant = data.products
        .filter(p => p.currentStock > 0
          && (entities.negatedStagnant ? soldSinceCutoff.has(p.id) : !soldSinceCutoff.has(p.id))
          && (!entities.categoryFilter || p.category === entities.categoryFilter))
        .sort((a, b) => b.currentStock * b.salePrice - a.currentStock * a.salePrice);

      return {
        result: {
          understood: true,
          intent,
          title: entities.negatedStagnant ? `الأصناف اللي مش راكدة (اتباعت منذ ${cutoffStr} — آخر ${windowDays} يوم)` : `الأصناف الراكدة (لم تُبع منذ ${cutoffStr} — آخر ${windowDays} يوم)`,
          periodLabel: `منذ ${cutoffStr} حتى الآن`,
          summary: entities.negatedStagnant
            ? (stagnant.length
              ? `يوجد ${cnt(stagnant.length, CNT.product)} مش راكدة — اتباعت منذ ${cutoffStr}.`
              : `مفيش صنف متوفر اتباع منذ ${cutoffStr}.`)
            : stagnant.length
              ? `يوجد ${cnt(stagnant.length, { zero: 'لا أصناف متوفرة', one: 'صنف واحد متوفر', two: 'صنفان متوفران', few: 'أصناف متوفرة', many: 'صنفاً متوفراً' })} بالمخزون ولم يسجل أي فاتورة بيع منذ ${cutoffStr}.`
              : `جميع الأصناف المتوفرة بالمخزون تحركت بالبيع منذ ${cutoffStr}.`,
          table: stagnant.length
            ? {
                headers: ['الصنف', 'الرصيد الحالي', 'آخر بيع مسجل', 'قيمة بسعر البيع'],
                rows: stagnant.slice(0, entities.topK || 20).map(p => [
                  productDisplayName(p),
                  `${qtyFmt(p.currentStock)} ${p.unit || 'وحدة'}`,
                  index.productLastSaleDate.get(p.id) || 'لم يُبع أبداً',
                  money(p.currentStock * p.salePrice)
                ])
              }
            : undefined,
          actionLinks: [{ label: 'فتح صفحة المنتجات', to: '/products' }]
        }
      };
    }

    case 'product_movements': {
      if (entities.productAmbiguous) {
        const amb = makeAmbiguityResult(
          clause,
          'product',
          entities.productCandidates.map(p => ({ id: p.item.id, name: p.item.name, sub: p.item.tradeName }))
        );
        return { result: amb.result, pendingClarification: amb.pending };
      }
      if (!entities.product) {
        return {
          result: {
            understood: false,
            intent,
            title: 'حدد الصنف لعرض حركته',
            needsClarification: 'اكتب اسم الصنف مثلاً: "حركة صنف كذا".',
            actionLinks: [{ label: 'صفحة المنتجات', to: '/products' }]
          }
        };
      }

      const p = entities.product.item;

      // M-95: القراءة من القاعدة فشلت ⇒ نقول فشلت. الرجوع للذاكرة بصمت كان بيخلّي الشاشة
      // تقول «لا توجد حركات مخزنية مسجلة» والحركات موجودة — والمستخدم يبني على «مفيش».
      if (movementReadError) {
        return {
          result: {
            understood: false,
            intent,
            title: `تعذّر قراءة حركة الصنف — ${p.name}`,
            periodLabel,
            needsClarification: `حصل خطأ وأنا بقرأ حركات الصنف من قاعدة البيانات، فالنتيجة مش صفر — القراءة نفسها فشلت: ${movementReadError}. جرّب تاني، ولو اتكرر اقفل البرنامج وافتحه (البيانات المحفوظة مش متأثرة).`,
            actionLinks: [{ label: 'فتح صفحة المنتجات', to: '/products' }]
          }
        };
      }

      const sourceRows = preloadedMovements
        ? preloadedMovements.rows
        : (data.stockMovements || []).filter(m => m.productId === p.id && inRange(m.date, dateRange));

      const sorted = [...sourceRows].sort((a, b) => b.date.localeCompare(a.date));
      const totalMatched = preloadedMovements ? preloadedMovements.totalCount : sorted.length;

      // س4: القاعدة بتحمّل نافذة (LIMIT 10000) وبتبعت معاها المجموع الحقيقي وعلم القطع.
      // الشرط القديم `length >= 2000` رقم مالوش علاقة بالسقف: بيحذّر غلط وما بيحذّرش عند القطع.
      const movementsTotal = Number(data.stockMovementsTotal || 0) || (data.stockMovements || []).length;
      const movementWindowTruncated =
        !preloadedMovements &&
        Boolean(data.stockMovementsTruncated) &&
        movementsTotal > (data.stockMovements || []).length;

      return {
        trackedEntity: { type: 'product', id: p.id, name: p.name },
        result: {
          understood: true,
          intent,
          title: `حركة الصنف — ${p.name}`,
          periodLabel,
          summary: sorted.length
            ? movementWindowTruncated
              ? `تم العثور على ${cnt(totalMatched, CNT.movement)} في النافذة المحمّلة لصنف ${p.name} (من أصل ${cnt(Number(movementsTotal), CNT.movement)} في القاعدة). الرصيد الحالي بالمخزون: ${qtyFmt(p.currentStock)} ${p.unit || 'وحدة'}.`
              : `تم العثور على ${cnt(totalMatched, CNT.movement)} مسجلة لصنف ${p.name}. الرصيد الحالي بالمخزون: ${qtyFmt(p.currentStock)} ${p.unit || 'وحدة'}.`
            : `لا توجد حركات مخزنية مسجلة لصنف ${p.name} خلال (${periodLabel}).`,
          stats: [
            { label: 'إجمالي الحركات', value: String(totalMatched) },
            { label: 'الرصيد الحالي', value: `${qtyFmt(p.currentStock)} ${p.unit || 'وحدة'}` }
          ],
          table: sorted.length
            ? {
                headers: ['التاريخ', 'نوع الحركة', 'الكمية', 'المرجع / ملاحظات'],
                rows: sorted.slice(0, 20).map(m => [
                  m.date,
                  MOVEMENT_LABELS[m.type] || m.type,
                  qtyFmt(m.quantity),
                  [m.reference, m.notes].filter(Boolean).join(' — ') || '—'
                ])
              }
            : undefined,
          warning: movementWindowTruncated
            ? `ملحوظة: الحركات دي من آخر ${cnt((data.stockMovements || []).length, CNT.movement)} محمّلة من أصل ${cnt(Number(movementsTotal), CNT.movement)} في القاعدة — الحركات الأقدم مش داخلة في الأرقام.`
            : undefined,
          actionLinks: [{ label: 'فتح صفحة المنتجات', to: '/products' }]
        }
      };
    }

    case 'inventory_valuation': {
      const layerMap = new Map<string, { qty: number; value: number }>();
      // AG-P2-M81: طبقة رجعت بتكلفة غير معروفة تُعدّ وحدها ولا تُقيَّم — قيمتها مجهولة لا صفر
      let unknownCostLayerUnits = 0;
      let unknownCostLayerCount = 0;
      // AGP-224 (مقاس المشرف ١١:٣١): التقييم هنا كان بيحسب **كل** الطبقات، حتى اللي بتاريخ
      // مستقبلي — فكان يخالف تقييم البرنامج نفسه (getInventoryValuation بيستبعد المستقبلي من
      // AGP-070)، ونصّه كان بيقول «اتقيّمت بسعر شراء بطاقة الصنف» وهي مستبعدة أصلاً.
      const todayLocal = (() => {
        const d = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      })();
      const productNameById = new Map<string, string>();
      for (const p of data.products || []) productNameById.set(String(p.id), String(p.name || ''));
      const futureUnitsByProduct = new Map<string, number>();
      const futureValueByProduct = new Map<string, number>();
      for (const layer of data.inventoryLayers || []) {
        if (layer.quantity <= 0) continue;
        const layerDate = String((layer as any).availableFrom || (layer as any).date || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(layerDate) && layerDate > todayLocal) {
          futureUnitsByProduct.set(String(layer.productId), (futureUnitsByProduct.get(String(layer.productId)) || 0) + layer.quantity);
          futureValueByProduct.set(String(layer.productId), (futureValueByProduct.get(String(layer.productId)) || 0) + layer.quantity * Number(layer.unitCost || 0));
          continue;
        }
        if ((layer as any).costUnknown === true) {
          unknownCostLayerUnits += layer.quantity;
          unknownCostLayerCount += 1;
          continue;
        }
        const cur = layerMap.get(layer.productId) || { qty: 0, value: 0 };
        cur.qty += layer.quantity;
        cur.value += layer.quantity * layer.unitCost;
        layerMap.set(layer.productId, cur);
      }

      let totalUnits = 0;
      let totalCostValue = 0;
      let totalSaleValue = 0;
      let fallbackUnits = 0;
      // وحدات طبقاتها بتاريخ مستقبلي — مستبعدة من التقييم لحد تاريخها، وبتتسمّى
      let futureUnits = 0;
      let futureValue = 0;
      const futureNames: string[] = [];
      // tip30-`|| 0`: وحدة بلا طبقة وسعر شراء غير مسجّل (0) تكلفتها **مجهولة** — تُعدّ وتُسمّى
      // وتُستبعد من القيمة. كان `purchasePrice || 0` بيحسبها صفراً فيقرا المحل مخزونه بصفر جنيه.
      let unknownCostUnits = 0;
      const unknownCostNames: string[] = [];

      const items = data.products
        .filter(p => p.currentStock > 0 && (!entities.categoryFilter || p.category === entities.categoryFilter))
        .map(p => {
          totalUnits += p.currentStock;
          const layerInfo = layerMap.get(p.id);
          // PC-046 (قرار ١٤ ديسمبر): **سعر شراء اليوم مش تكلفة المخزون**. المساعد كان بيقيّم
          // الوحدات اللي مالهاش طبقة بسعر الشراء المسجّل، فصنف ٥ وحدات بلا طبقات وسعر شراء ٦٠
          // كان يقول «٣٠٠» ويتحرك لـ«٢٥٠٠» بمجرد تعديل خانة السعر — رقم مخترع من غير أي حركة بضاعة.
          // القاعدة: التقييم من الطبقات بس (نفس تعريف البرنامج)، وأي وحدة بلا طبقة = مجهولة
          // بتتعدّ وتتسمّى وتخرج من القيمة — مش صفر ومش سعر النهارده.
          let costVal = 0;
          const futureHereOf = (units: number) => {
            const fut = Math.min(units, futureUnitsByProduct.get(String(p.id)) || 0);
            if (fut > 0) {
              const allFutureUnits = futureUnitsByProduct.get(String(p.id)) || 0;
              futureUnits += fut;
              futureValue += allFutureUnits > 0 ? (futureValueByProduct.get(String(p.id)) || 0) * (fut / allFutureUnits) : 0;
              if (!futureNames.includes(p.name)) futureNames.push(p.name);
            }
            return fut;
          };
          if (layerInfo && layerInfo.qty > 0) {
            if (p.currentStock <= layerInfo.qty) {
              // تقريب متناسب لو الطبقات أكبر أو مساوية
              const ratio = p.currentStock / layerInfo.qty;
              costVal = layerInfo.value * ratio;
            } else {
              const rem = p.currentStock - layerInfo.qty;
              fallbackUnits += rem;
              costVal = layerInfo.value;
              const futureHere = futureHereOf(rem);
              const unknownRem = rem - futureHere;
              if (unknownRem > 0) {
                unknownCostUnits += unknownRem;
                unknownCostNames.push(p.name);
              }
            }
          } else {
            fallbackUnits += p.currentStock;
            const futureHere = futureHereOf(p.currentStock);
            const unknownRem = p.currentStock - futureHere;
            if (unknownRem > 0) {
              unknownCostUnits += unknownRem;
              unknownCostNames.push(p.name);
            }
          }
          const saleVal = p.currentStock * (p.salePrice || 0);
          totalCostValue += costVal;
          totalSaleValue += saleVal;
          return { p, costVal, saleVal };
        })
        .sort((a, b) => b.costVal - a.costVal);

      const coreValuation = getInventoryValuation(data.inventoryLayers || [], data.products || []);
      totalCostValue = coreValuation.value;
      return {
        result: {
          understood: true,
          intent,
          title: 'جرد وتقييم المخزون الحالي',
          periodLabel: 'المخزون الفعلي الآن',
          summary: unknownCostUnits > 0
            ? `قيمة المخزون المعروفة بالتكلفة هي ${money(totalCostValue)} ${currency}، وفي ${qtyFmt(unknownCostUnits)} وحدة بتكلفة غير معروفة خارج التقييم (${unknownCostNames.join('، ')}) — مش محسوبة صفراً. وبسعر البيع المتوقع ${money(totalSaleValue)} ${currency} (${cnt(items.length, CNT.available)}).`
            : `قيمة المخزون الحالي بالتكلفة هي ${money(totalCostValue)} ${currency}، وبسعر البيع المتوقع ${money(totalSaleValue)} ${currency} (${cnt(items.length, CNT.available)}).`,
          // AGP-224: النص لازم يوصف الحساب اللي اتعمل فعلاً — التقييم من الطبقات فقط، والمستقبلي
          // مستبعد، والوحدات بلا طبقة مجهولة ومش مقيمة بسعر شراء اليوم (ده كان كلام مش مطابق).
          calculationNote: 'التقييم من طبقات الشراء الفعلية (FIFO) فقط، لحد تاريخ النهارده؛ الطبقات اللي تاريخها مستقبلي مستبعدة، والوحدات اللي مالهاش طبقة تكلفتها غير معروفة وبتتسمّى ومش داخلة في القيمة.',
          warning: [
            // R-144/N2-08: المستقبلية تُسمّى دائماً من عدّاد النواة — كانت بتختفي لما الرصيد
            // ≤ الطبقات غير المستقبلية، فيخالف النصُّ تقييمَ Reports لنفس البيانات.
            (coreValuation.futureDatedQuantity || 0) > 0
              ? `${qtyFmt(coreValuation.futureDatedQuantity || 0)} وحدة طبقاتها بتاريخ مستقبلي (${(coreValuation.futureDatedProductNames || futureNames).join('، ')}) — مش مخزون النهارده، فمستبعدة من التقييم (بقيمتها ${money(coreValuation.futureDatedValue || 0)} ${currency} لما تاريخها يجي).`
              : null,
            unknownCostLayerCount > 0
              ? `${unknownCostLayerCount} طبقة رجعت بتكلفة غير معروفة (${qtyFmt(unknownCostLayerUnits)} وحدة) — مستبعدة من قيمة المخزون ولم تُقيَّم صفراً. صحّح تكلفة السطر الأصلي لتُقيَّم.`
              : null,
            unknownCostUnits > 0
              ? `${qtyFmt(unknownCostUnits)} وحدة بلا طبقة FIFO وسعر شراء غير مسجّل (${unknownCostNames.join('، ')}) — تكلفتها غير معروفة ومستبعدة من القيمة، مش صفراً. سجّل سعر شراء الصنف أو استلاماً لتُقيَّم.`
              : null
          ].filter(Boolean).join(' ') || undefined,
          stats: [
            { label: 'أصناف برصيد > 0', value: String(items.length) },
            { label: 'إجمالي الوحدات', value: qtyFmt(totalUnits) },
            { label: unknownCostUnits > 0 ? 'القيمة المعروفة بسعر الشراء' : 'القيمة بسعر الشراء', value: `${money(totalCostValue)} ${currency}`, tone: 'neutral' },
            { label: 'القيمة بسعر البيع', value: `${money(totalSaleValue)} ${currency}`, tone: 'good' }
          ],
          table: items.length
            ? {
                headers: ['الصنف', 'الرصيد', 'قيمة التكلفة', 'قيمة البيع'],
                rows: items.slice(0, 15).map(r => [r.p.name, `${qtyFmt(r.p.currentStock)} ${r.p.unit || 'وحدة'}`, money(r.costVal), money(r.saleVal)])
              }
            : undefined,
          actionLinks: [{ label: 'فتح شاشة المنتجات', to: '/products' }]
        }
      };
    }

    default:
      return {
        result: {
          understood: false,
          intent: 'unknown',
          title: 'لم أفهم الطلب بدقة',
          needsClarification:
            'لم أستطع تحديد المقصود بدقة، اختر مثالاً أو أعد صياغة السؤال بصيغة أوضح:',
          quickReplies: [
            { label: 'مبيعات اليوم', query: 'بعت كام النهارده؟' },
            { label: 'العملاء المديونين', query: 'مين العملاء اللي عليهم فلوس؟' },
            { label: 'نواقص المخزون', query: 'إيه الأصناف اللي قربت تخلص؟' },
            { label: 'تحصيلات الشهر', query: 'قبضنا كام الشهر ده؟' }
          ]
        }
      };
  }
}

function mergeCompoundOutcomes(
  outcomes: ExecutedClauseOutcome[],
  rawText: string
): { finalResult: AIResult; lastOutcome: ExecutedClauseOutcome } {
  if (outcomes.length === 1) {
    return { finalResult: outcomes[0].result, lastOutcome: outcomes[0] };
  }

  // لو كان أحد الطلبات يحتاج فتح قفل الأرباح، نعرض القفل بوضوح
  const lockNeeded = outcomes.find(o => o.result.requiresProfitUnlock || o.result.profitSetupRequired);
  const subResults: AISubResult[] = outcomes.map(o => ({ ...o.result }));

  const understoodOnes = outcomes.filter(o => o.result.understood);
  const combinedSummary = understoodOnes
    .map(o => `• ${o.result.title}: ${o.result.summary || ''}`)
    .join('\n');

  const mergedStats = outcomes.flatMap(o => (o.result.stats || []).slice(0, 2)).slice(0, 4);
  const mergedLinks = outcomes
    .flatMap(o => o.result.actionLinks || [])
    .filter((l, idx, arr) => arr.findIndex(x => x.to === l.to) === idx)
    .slice(0, 4);

  const finalResult: AIResult = {
    understood: understoodOnes.length > 0,
    intent: outcomes[0].result.intent,
    title: `نتائج سؤالك المركب (${cnt(outcomes.length, { zero: 'لا طلبات', one: 'طلب واحد', two: 'طلبان', few: 'طلبات', many: 'طلباً' })})`,
    summary: combinedSummary || `تم تقسيم سؤالك "${rawText}" إلى ${cnt(outcomes.length, { zero: 'لا أجزاء', one: 'جزء واحد', two: 'جزآن', few: 'أجزاء', many: 'جزءاً' })}:`,
    stats: mergedStats.length > 0 ? mergedStats : undefined,
    subResults,
    actionLinks: mergedLinks,
    requiresProfitUnlock: lockNeeded?.result.requiresProfitUnlock,
    profitSetupRequired: lockNeeded?.result.profitSetupRequired,
    needsClarification: understoodOnes.length === 0 ? outcomes[0].result.needsClarification : undefined
  };

  const tracked = [...outcomes].reverse().find(o => o.trackedEntity || o.pendingClarification) || outcomes[0];
  return { finalResult, lastOutcome: tracked };
}

/**
 * التنفيذ المتزامن الكامل (يدعم الأسئلة المركبة والسياق)
 */
const VOCATIVE = '( يا (صاحبي|غالي|معلم|باشا|حبيبي|صديقي|استاذ|دكتور|هندسه|جماعه|رجاله|كابتن|حاج|حجه|مدير|ريس|زعيم|برنس))?';
const GREETING_PATTERNS: Array<{ re: RegExp; reply: string }> = [
  // C: النداء («يا أستاذ/يا حاج/يا باشا») جزء من التحية مش سؤال بعدها.
  { re: new RegExp('^(السلام عليكم|سلام عليكم|وعليكم السلام|السلام عليكم ورحمه الله( وبركاته)?|سلام)' + VOCATIVE + '$'), reply: 'وعليكم السلام ورحمة الله وبركاته 🌿 أهلاً بيك، أقدر أساعدك في إيه النهارده؟' },
  { re: new RegExp('^(صباح الخير|صباح النور|صباح الفل|صباح الورد|صباحو)' + VOCATIVE + '$'), reply: 'صباح النور 🌞 يومك سعيد إن شاء الله. تحب تعرف مبيعات أو تحصيلات النهارده؟' },
  { re: new RegExp('^(مساء الخير|مساء النور|مساء الفل|مساء الورد)' + VOCATIVE + '$'), reply: 'مساء النور 🌙 أهلاً بيك. تحب ألخص لك شغل النهارده؟' },
  { re: /^(اهلا|اهلا بيك|اهلا وسهلا|هلا|يا هلا|مرحبا|مرحب|هاي|hello( there)?|hi( there)?|hey|good (morning|evening|afternoon))$/, reply: 'أهلاً وسهلاً بيك 👋 اسألني عن المبيعات أو الأرباح أو المخزون أو أي عميل.' },
  { re: /^(نهارك سعيد|يومك سعيد|مساك الله بالخير|صبحك الله بالخير|اسعد الله صباحك|اسعد الله مساءك)$/, reply: 'أهلاً بيك 🌿 يومك سعيد إن شاء الله. أقدر أساعدك في إيه النهارده؟' },
  { re: /^(السلام عليكم|صباح الخير|مساء الخير|اهلا|مرحبا) (ازيك|عامل ايه|اخبارك ايه|اخبارك)$/, reply: 'وعليكم السلام، الحمد لله تمام 😊 إنت عامل إيه؟ لو محتاج أي رقم من المحل أنا جاهز.' },
  { re: /^(ازيك|ازي حضرتك|عامل ايه|عامله ايه|اخبارك( ايه)?|ايه الاخبار|كيفك|شلونك|عاملين ايه)( يا (صاحبي|غالي|معلم|باشا|حبيبي|صديقي|استاذ|دكتور|هندسه))?$/, reply: 'الحمد لله تمام، شكراً لسؤالك 😊 إنت عامل إيه؟ لو محتاج أي رقم من المحل أنا جاهز.' },
  { re: new RegExp('^(شكرا|شكرا ليك|متشكر|متشكرين|تسلم|تسلم ايدك|تسلم ايديك|بارك الله فيك|جزاك الله خيرا|الف شكر|شكرا جزيلا)' + VOCATIVE + '$'), reply: 'العفو، تحت أمرك في أي وقت 🌿' },
  { re: new RegExp('^(انا تمام|انا كويس|انا بخير|تمام|كويس|الحمد لله|بخير|تمام الحمد لله|كويس الحمد لله|بخير الحمد لله|انا تمام الحمد لله|انا كويس الحمد لله)' + VOCATIVE + '$'), reply: 'الحمد لله دايماً 🌿 لو محتاج أي حاجة من البرنامج قولي.' },
  { re: /^(كل سنه وانت طيب|كل سنه وانتي طيبه|كل عام وانت بخير|رمضان كريم|عيد سعيد|عيد مبارك)$/, reply: 'وانت طيب وبخير دايماً 🌿 أقدر أساعدك في إيه النهارده؟' },
  { re: new RegExp('^(يا صباح الخير|يا مساء الخير|صباح الخير|مساء الخير|صباح الفل|مساء الفل|صباح الورد|مساء الورد|سلام عليكم ورحمه الله( وبركاته)?|السلام عليكم ورحمه الله وبركاته|اهلا بيك|اهلا وسهلا بيك|منور|نورت|نورتنا|حمد الله علي السلامه|حمدلله علي السلامه)' + VOCATIVE + '$'), reply: 'أهلاً بيك، منوّر 🌿 أقدر أساعدك في إيه النهارده؟' },
  { re: new RegExp('^(ازيك|عامل ايه|اخبارك ايه|اخبار الشغل ايه|ايه الدنيا|الدنيا عامله ايه|عامل ايه النهارده|اخبارك النهارده)' + VOCATIVE + '$'), reply: 'الحمد لله تمام، الشغل ماشي 😊 إنت عامل إيه؟ لو محتاج أي رقم من المحل أنا جاهز.' },
  { re: new RegExp('^(مع السلامه|سلامات|تصبح علي خير|تصبح على خير|الي اللقاء|الى اللقاء|باي|اشوفك علي خير)' + VOCATIVE + '$'), reply: 'مع السلامة 👋 يومك سعيد، وأنا موجود وقت ما تحتاجني.' },
  { re: /^(انت مين|مين انت|اسمك ايه|انت اسمك ايه|عرفني بنفسك|انت بتعمل ايه|تقدر تعمل ايه|بتعرف تعمل ايه)$/, reply: 'أنا مساعدك في أجري بلس 🌿 أسألني عن المبيعات والتحصيلات والمخزون والعملاء والمصروفات، وأجاوبك من بيانات المحل نفسها.' },
  { re: /^(تمام كده|حلو|جميل|ممتاز|رائع|برافو|احسنت|عاش|الله ينور|ربنا يخليك|كتر خيرك|مشكور|شكرا اوي|شكرا جدا)$/, reply: 'العفو، تحت أمرك 🌿 لو محتاج أي رقم تاني قولي.' },
  { re: /^(صباح الخيرات|مساء الخيرات|اهلا اهلا|سلامات يا غالي|يا اهلا|يا مرحبا|نورك|منور الدنيا|حمد الله ع السلامه|حمدلله ع السلامه)$/, reply: 'أهلاً بيك، منوّر 🌿 أقدر أساعدك في إيه النهارده؟' },
  { re: /^(ايه ده|ايه الكلام ده|بجد|فعلا|معقول|يا سلام|يا نهار ابيض|الله)$/, reply: 'أيوه 🌿 تحب أوريك الرقم بالتفصيل من بيانات المحل؟' }
];

function greetingReply(rawText: string, now: Date): AIResult | null {
  const norm = deepNormalizeArabic(rawText || '')
    .replace(/[؟?!.,،؛:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return null;
  for (const g of GREETING_PATTERNS) {
    if (g.re.test(norm)) {
      return {
        understood: true,
        // C: نوع الرد تحية صريح، مش unknown مفهوم.
        intent: 'greeting',
        title: 'أهلاً بيك',
        summary: g.reply,
        quickReplies: [
          { label: 'مبيعات النهارده', query: 'بعت كام النهارده؟' },
          { label: 'تحصيلات النهارده', query: 'تحصيلات النهارده' },
          { label: 'المصروفات', query: 'مصروفات الشهر ده' },
          { label: 'الأصناف اللي قربت تخلص', query: 'إيه الأصناف اللي قربت تخلص؟' }
        ]
      };
    }
  }
  void now;
  return null;
}

const GREETING_PREFIXES: Array<{ re: RegExp; reply: string }> = [
  { re: /^(السلام عليكم ورحمه الله وبركاته|السلام عليكم ورحمه الله|السلام عليكم|سلام عليكم ورحمه الله|سلام عليكم|وعليكم السلام)( يا \S+)?\s+/, reply: 'وعليكم السلام ورحمة الله وبركاته 🌿' },
  { re: /^(يا صباح الخير|صباح الخير|صباح النور|صباح الفل|صباح الورد)( يا \S+)?\s+/, reply: 'صباح النور 🌞' },
  { re: /^(يا مساء الخير|مساء الخير|مساء النور|مساء الفل|مساء الورد)( يا \S+)?\s+/, reply: 'مساء النور 🌙' },
  { re: /^(اهلا وسهلا|اهلا بيك|اهلا|مرحبا|يا هلا|هلا)( يا \S+)?\s+/, reply: 'أهلاً وسهلاً بيك 👋' },
  { re: /^(ازيك|عامل ايه|اخبارك ايه)( يا \S+)?\s+/, reply: 'الحمد لله تمام 😊' }
];

/** B3: تحية + سؤال — التحية تُرد والسؤال يُجاب، لا واحد يلغي التاني. */
function splitGreetingPrefix(rawText: string): { reply: string; rest: string } | null {
  const norm = deepNormalizeArabic(rawText || '')
    .replace(/[؟?!.,،؛:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const g of GREETING_PREFIXES) {
    const m = g.re.exec(norm);
    if (m) {
      const rest = norm.slice(m[0].length).trim();
      // باقي كلام حقيقي (مش مجرد نداء) = سؤال بعد التحية
      if (/^يا\s+\S+$/.test(rest)) return null;
      if (rest.split(/\s+/).filter(Boolean).length >= 2) return { reply: g.reply, rest };
      return null;
    }
  }
  return null;
}

function pendingReAsk(state: ConversationState): string {
  const pc = state.pendingClarification;
  if (!pc) return '';
  const names = pc.candidates.map((c, i) => `${i + 1}. ${c.name}${c.sub ? ` (${c.sub})` : ''}`).join(' — ');
  return ` ولسه محتاج أعرف قصدك مين: ${names}؟`;
}

export function runAssistantQuerySync(
  rawText: string,
  data: AppData,
  options: AIExecutionOptions = {}
): { result: AIResult; nextState: ConversationState } {
  const now = options.now || new Date();
  const prevState = options.state || { recentTurns: [] };
  const text = (rawText || '').trim();
  if (!text) {
    return {
      result: {
        understood: false,
        intent: 'unknown',
        title: 'لم تكتب شيئاً',
        needsClarification: 'اكتب سؤالك عن المبيعات أو العملاء أو المخزون أو الأرباح.'
      },
      nextState: prevState
    };
  }

  const greeting = greetingReply(text, now);
  if (greeting) {
    // B4: التحية ما تمسحش سؤال توضيحي معلّق.
    return {
      result: { ...greeting, summary: (greeting.summary || '') + pendingReAsk(prevState) },
      nextState: updateConversationState(prevState, {
        query: text, intent: 'greeting', dateRange: null, entity: undefined,
        pendingClarification: prevState.pendingClarification ?? null
      })
    };
  }
  const greetingPrefix = splitGreetingPrefix(text);
  if (greetingPrefix) {
    const inner = runAssistantQuerySync(greetingPrefix.rest, data, options);
    return {
      result: {
        ...inner.result,
        summary: greetingPrefix.reply + (inner.result.summary ? ` ${inner.result.summary}` : ''),
        needsClarification: inner.result.needsClarification
          ? greetingPrefix.reply + ' ' + inner.result.needsClarification
          : inner.result.needsClarification
      },
      nextState: inner.nextState
    };
  }

  const index = getOrBuildAIIndex(data);
  const rawClauses = splitCompoundQuery(text);

  // محاولة حل السياق للأسئلة القصيرة / التوضيحية (عند وجود جملة واحدة)
  let forcedIntent: IntentType | undefined;
  let forcedDateRange: DateRange | null | undefined;
  let workingClauses = rawClauses;

  if (rawClauses.length === 1) {
    const initialParsed = classifyClause(rawClauses[0], index, now);
    const follow = resolveContextualFollowUp(rawClauses[0], initialParsed, prevState, index, now);
    if (follow) {
      if (follow.rewrittenQuery) workingClauses = [follow.rewrittenQuery];
      forcedIntent = follow.forcedIntent;
      forcedDateRange = follow.forcedDateRange;
    }
  }

  const parsedClauses = workingClauses.map(c => {
    const p = classifyClause(c, index, now);
    if (forcedIntent && workingClauses.length === 1 && (p.intent === 'unknown' || p.confidence < 0.7)) {
      p.intent = forcedIntent;
    }
    if (forcedDateRange !== undefined && workingClauses.length === 1 && !p.dateRange) {
      p.dateRange = forcedDateRange;
    }
    return p;
  });

  // وراثة الفترة الزمنية بين أجزاء السؤال المركب ("بعت كام الشهر ده وكام اتحصل؟")
  const firstExplicitDate = parsedClauses.find(p => p.dateRange !== null)?.dateRange || null;
  if (firstExplicitDate) {
    for (const p of parsedClauses) {
      if (!p.dateRange) p.dateRange = firstExplicitDate;
    }
  }

  // PC-098 (شبكة أمان على مستوى الطلب): سؤال فيه كلمة سعر ما يتردّش عليه برصيد مخزون — مهما كانت
  // النية اللي المصنّف طلعها. الرقم من نوع تاني أسوأ من «مش عارف».
  const PRICE_WORD = /(?:^|\s)(سعر|السعر|بكام|بكم|سعره|سعرها|تمن|ثمن|تمنه|ثمنه)(?=\s|$)/;
  const outcomes = parsedClauses.map(pc => {
    const out = executeParsedClause(pc, data, index, options);
    if (out && out.result && out.result.intent === 'product_stock') {
      const q = String(pc.normalized || pc.raw || '');
      if (PRICE_WORD.test(q)) return executeParsedClause({ ...pc, intent: 'product_price' }, data, index, options);
      if (/(?:^|\s)(خصم|خصومات|الخصم|الخصومات)(?=\s|$)/.test(q)) return executeParsedClause({ ...pc, intent: 'product_discount' }, data, index, options);
    }
    return out;
  });
  const { finalResult, lastOutcome } = mergeCompoundOutcomes(outcomes, text);

  const lastParsed = parsedClauses[parsedClauses.length - 1];
  // B4: رد غير مفهوم ما يمسحش توضيحًا معلّقًا — يفضل ويتعاد سؤاله.
  const keepPending = !lastOutcome.pendingClarification && !finalResult.understood
    && prevState.pendingClarification ? prevState.pendingClarification : null;
  const nextState = updateConversationState(prevState, {
    query: text,
    intent: lastOutcome.result.intent,
    dateRange: lastParsed.dateRange,
    entity: lastOutcome.trackedEntity,
    pendingClarification: lastOutcome.pendingClarification || keepPending
  });
  if (keepPending) {
    finalResult.needsClarification = ((finalResult.needsClarification || 'مش فاهم قصدك.') + pendingReAsk(prevState)).trim();
  }

  return { result: finalResult, nextState };
}

/**
 * التنفيذ غير المتزامن (يجلب حركات الصنف من SQLite عبر IPC عند الحاجة لإلغاء قيد 2000 سجل)
 */
export async function runAssistantQueryAsync(
  rawText: string,
  data: AppData,
  options: AIExecutionOptions = {}
): Promise<{ result: AIResult; nextState: ConversationState }> {
  const now = options.now || new Date();
  const prevState = options.state || { recentTurns: [] };
  const text = (rawText || '').trim();
  if (!text) {
    return runAssistantQuerySync(rawText, data, options);
  }
  // B1: مسار الواجهة غير المتزامن يرد على التحيات زي المتزامن بالحرف.
  if (greetingReply(text, now) || splitGreetingPrefix(text)) {
    return runAssistantQuerySync(rawText, data, options);
  }

  const index = getOrBuildAIIndex(data);
  const rawClauses = splitCompoundQuery(text);
  const firstParsed = rawClauses.length === 1 ? classifyClause(rawClauses[0], index, now) : null;
  const follow = firstParsed ? resolveContextualFollowUp(rawClauses[0], firstParsed, prevState, index, now) : null;

  const workingClauses = follow?.rewrittenQuery ? [follow.rewrittenQuery] : rawClauses;
  const parsedClauses = workingClauses.map(c => {
    const p = classifyClause(c, index, now);
    if (follow?.forcedIntent && workingClauses.length === 1 && (p.intent === 'unknown' || p.confidence < 0.7)) {
      p.intent = follow.forcedIntent;
    }
    if (follow?.forcedDateRange !== undefined && workingClauses.length === 1 && !p.dateRange) {
      p.dateRange = follow.forcedDateRange;
    }
    return p;
  });

  const firstExplicitDate = parsedClauses.find(p => p.dateRange !== null)?.dateRange || null;
  if (firstExplicitDate) {
    for (const p of parsedClauses) {
      if (!p.dateRange) p.dateRange = firstExplicitDate;
    }
  }

  const api = typeof window !== 'undefined' ? (window as any).electronAPI : undefined;
  const outcomes: ExecutedClauseOutcome[] = [];

  for (const pc of parsedClauses) {
    let preloaded: { totalCount: number; rows: StockMovement[] } | undefined;
    let movementReadError: string | undefined;
    if (
      pc.intent === 'product_movements' &&
      pc.entities.product &&
      !pc.entities.productAmbiguous &&
      api?.aiQueryStockMovements
    ) {
      try {
        const res = await api.aiQueryStockMovements({
          productId: pc.entities.product.item.id,
          fromDate: pc.dateRange?.from,
          toDate: pc.dateRange?.to,
          limit: 150
        });
        if (res?.success && Array.isArray(res.rows)) {
          preloaded = {
            totalCount: Number(res.totalCount || res.rows.length),
            rows: res.rows
          };
        } else {
          // M-95: فشل الاستعلام كان بيتبلع فيرجع للذاكرة ويقول «لا توجد حركات»
          movementReadError = res && res.error
            ? String(res.error)
            : 'تعذّر قراءة حركات الصنف من قاعدة البيانات.';
        }
      } catch (e: any) {
        movementReadError = e?.message ? String(e.message) : 'تعذّر قراءة حركات الصنف من قاعدة البيانات.';
      }
    }
    outcomes.push(executeParsedClause(pc, data, index, options, preloaded, movementReadError));
  }

  const { finalResult, lastOutcome } = mergeCompoundOutcomes(outcomes, text);
  const lastParsed = parsedClauses[parsedClauses.length - 1];
  const keepPending = !lastOutcome.pendingClarification && !finalResult.understood
    && prevState.pendingClarification ? prevState.pendingClarification : null;
  const nextState = updateConversationState(prevState, {
    query: text,
    intent: lastOutcome.result.intent,
    dateRange: lastParsed.dateRange,
    entity: lastOutcome.trackedEntity,
    pendingClarification: lastOutcome.pendingClarification || keepPending
  });
  if (keepPending) {
    finalResult.needsClarification = ((finalResult.needsClarification || 'مش فاهم قصدك.') + pendingReAsk(prevState)).trim();
  }

  // مساعدة TypeScript للتأكد من مطابقة deepNormalizeArabic المصدّرة
  void deepNormalizeArabic;

  return { result: finalResult, nextState };
}
