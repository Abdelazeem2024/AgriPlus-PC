import type { Customer, Representative, Product, Invoice } from '../../types';

export type IntentType =
  | 'profit_summary'
  | 'profit_comparison'
  | 'profit_by_customer'
  | 'top_profitable_products'
  | 'customer_debt'
  | 'customer_transactions'
  | 'customer_last_invoice'
  | 'customer_last_collection'
  | 'customers_with_debt'
  | 'late_customers'
  | 'top_customers'
  | 'sales_summary'
  | 'sales_comparison'
  | 'best_sales_period'
  | 'last_invoice'
  | 'invoice_lookup'
  | 'sales_by_product'
  | 'product_profit'
  | 'product_price'
  | 'product_discount'
  | 'sales_by_rep'
  | 'rep_customers'
  | 'purchases_summary'
  | 'returns_summary'
  | 'collections_summary'
  | 'collections_payers'
  | 'collections_vs_sales'
  | 'rep_balance'
  | 'all_reps_balances'
  | 'rep_purchases_and_payments'
  | 'low_stock'
  | 'available_products'
  | 'product_stock'
  | 'top_selling_products'
  | 'stagnant_products'
  | 'product_movements'
  | 'inventory_valuation'
  | 'operational_help'
  | 'inactive_customers'
  | 'greeting'
  | 'unsupported_feature'
  | 'unknown';

export interface DateRange {
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
  label: string;
}

export interface ComparisonDatePair {
  current: DateRange;
  previous: DateRange;
  comparisonLabel: string;
}

export interface EntityMatch<T> {
  item: T;
  score: number;
  matchedBy: 'exact' | 'phone' | 'code' | 'partial' | 'fuzzy' | 'trade' | 'ingredient';
}

export interface ThresholdFilter {
  operator: 'gt' | 'gte' | 'lt' | 'lte' | 'between';
  min?: number;
  max?: number;
}

export interface EntityExtractionResult {
  customer?: EntityMatch<Customer>;
  customerCandidates: EntityMatch<Customer>[];
  customerAmbiguous: boolean;

  representative?: EntityMatch<Representative>;
  representativeCandidates: EntityMatch<Representative>[];
  representativeAmbiguous: boolean;

  product?: EntityMatch<Product>;
  productCandidates: EntityMatch<Product>[];
  productAmbiguous: boolean;

  invoice?: Invoice;
  invoiceNumberQuery?: string;
  // عدد الفواتير اللي رقمها النهائي طابق السؤال (أكتر من ١ ⇒ النتيجة لازم تنبّه)
  invoiceNumberMatchCount?: number;

  excludedCustomers: Customer[];
  excludedRep?: Representative;
  excludedTextHints: string[];
  negatedDiscount?: 'before_discount' | 'after_discount';
  negatedDebt?: boolean;
  negatedStagnant?: boolean;
  negatedLate?: boolean;
  negatedLowStock?: boolean;
  topK?: number;
  thresholdAmount?: ThresholdFilter;
  categoryFilter?: string;
  zeroStockOnly?: boolean;
  inactivityDays?: number;
}

export interface ParsedClause {
  raw: string;
  normalized: string;
  tokens: string[];
  dateRange: DateRange | null;
  comparisonPair: ComparisonDatePair | null;
  isFutureForecast?: boolean;
  entities: EntityExtractionResult;
  conceptHits: Record<string, number>;
  unsupportedTopic?: 'commission' | 'expenses' | 'expiry_date' | 'due_date' | 'treasury' | 'forecast';
  helpTopic?: string;
  intent: IntentType;
  confidence: number;
  personQueryText?: string;
  productQueryText?: string;
}

export interface AIQuickReply {
  label: string;
  query: string;
}

export interface AIActionLink {
  label: string;
  to: string;
}

export interface AISubResult {
  understood: boolean;
  intent: IntentType;
  title: string;
  periodLabel?: string;
  needsClarification?: string;
  summary?: string;
  calculationNote?: string;
  warning?: string;
  stats?: { label: string; value: string; tone?: 'good' | 'bad' | 'neutral' }[];
  table?: { headers: string[]; rows: (string | number)[][] };
  quickReplies?: AIQuickReply[];
  actionLinks?: AIActionLink[];
}

export interface AIResult extends AISubResult {
  /** عند تقسيم سؤال مركب إلى أكثر من طلب، تُعرض النتائج الفرعية هنا أيضاً */
  subResults?: AISubResult[];
  /** يطلب فتح قفل كلمة مرور الأرباح دون حفظ كلمة المرور في السجل */
  requiresProfitUnlock?: boolean;
  profitSetupRequired?: boolean;
}

export interface PendingClarification {
  originalQuery: string;
  intent: IntentType;
  entityType: 'customer' | 'representative' | 'product';
  candidates: { id: string; name: string; sub?: string }[];
  dateRange: DateRange | null;
}

export interface ConversationTurn {
  query: string;
  intent: IntentType;
  dateRange: DateRange | null;
  entity?: { type: 'customer' | 'representative' | 'product'; id: string; name: string };
}

export interface ConversationState {
  lastIntent?: IntentType;
  lastDateRange?: DateRange | null;
  lastEntity?: { type: 'customer' | 'representative' | 'product'; id: string; name: string };
  pendingClarification?: PendingClarification | null;
  recentTurns: ConversationTurn[];
}
