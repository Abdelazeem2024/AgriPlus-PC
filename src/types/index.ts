export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  region: string;
  notes: string;
  status: 'active' | 'inactive';
  representativeId?: string;
  /** رصيد افتتاحي / مديونية تاريخية (موجب = على العميل) */
  openingBalance: number;
  /** PC-049: تاريخ سريان الرصيد الافتتاحي (YYYY-MM-DD) — بيظهر على سطر «رصيد افتتاحي» في الكشف */
  openingBalanceDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Representative {
  id: string;
  name: string;
  /** N2-17: رصيد افتتاحي للمندوب/المورد (موجب = مستحق له على المحل) */
  openingBalance?: number;
  openingBalanceDate?: string;
  phone: string;
  company: string; // اسم الشركة
  region: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type ProductCategory =
  | 'insecticide'
  | 'fungicide'
  | 'herbicide'
  | 'fertilizer'
  | 'growth_regulator'
  | 'micronutrients'
  | 'foliar_nutrition';

export interface Product {
  id: string;
  name: string;
  tradeName: string;
  activeIngredient: string;
  concentration: string;
  company: string;
  unit: string;
  purchasePrice: number;
  salePrice: number;
  minStock: number;
  currentStock: number;
  category: ProductCategory;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

/** النصوص كما كتبها المستخدم في خانات الفاتورة — بتروح للجارد عشان يسأل بدل ما الخانة تخمّن. */
export interface InvoiceInputRaws {
  discount?: string;
  paidAmount?: string;
  /** PC-047: تاريخ الدفع كما كتبه المستخدم (YYYY-MM-DD). فاضي = اليوم. */
  paidDate?: string;
}

/** نص سطر (كمية/سعر) كما كتبه المستخدم. */
export interface LineRaws {
  quantity?: string;
  unitPrice?: string;
}

/** نصوص تعديل فاتورة قائمة — بالفهرس زي ما الشاشة بتعرض. */
export interface InvoiceUpdateRaws {
  discount?: string;
  items?: LineRaws[];
  /** بند ١٧: «مسدد الآن» في شاشة التعديل — نص الخانة كما كتبها المستخدم. */
  paidAmount?: string;
  /** PC-047: تاريخ الدفع في شاشة التعديل (YYYY-MM-DD). فاضي = اليوم. */
  paidDate?: string;
}

/** نصوص مرتجع العميل. */
export interface ReturnInputRaws {
  refundAmount?: string;
}

export interface InvoiceItem {
  costAtSale?: number; // تكلفة الشراء وقت البيع (للأرباح الدقيقة)
  /** AG-P2-M75: التكلفة دي **تقدير** (كمية بلا طبقة اتقيّمت بسعر وقت البيع) — مش مؤكدة */
  costEstimated?: boolean;
  /** AG-P2-M75: التكلفة غير معروفة (لا رقم مقاس) — تُعدّ وتُسمّى وتخرج من الربح المؤكد */
  costUnknown?: boolean;
  /** متوسط ١٤: صفر صريح مؤكد (هدية) — تكلفة معروفة قيمتها صفر */
  costKnownZero?: boolean;
  /** كمية البيع فوق المخزون (بلا طبقة) على سطر بيع، أو كمية مرتجع خُصصت للعجز */
  stockShortfall?: number;
  shortfallQty?: number;
  unknownQty?: number;
  discountSharePi?: number;
  consumedLayers?: { layerId: string; productId: string; quantity: number; unitCost: number; costUnknown: boolean; costKnownZero?: boolean; estimated?: boolean; futureStock?: boolean; date: string; seq?: number; receiptId?: string }[];
  /** M1/M2: أجزاء مرتجع العميل المخصصة (عجز ← مجهول ← معروف بترتيب الاستهلاك)، بهوية كل جزء */
  returnCostParts?: { quantity: number; unitCost: number | null; unknown?: boolean; estimated?: boolean; shortfall?: boolean; layerCostUnknown?: boolean; layerId?: string; receiptId?: string; date?: string; seq?: number; invoiceLineIndex?: number }[];
  /** الأجزاء اللي رجعت طبقة فعلًا بهويتها — دفتر سحب أثر المرتجع عند تعديله/إلغائه */
  restoredLayers?: { productId: string; quantity: number; unitCost: number; receiptId: string; layerId?: string; date?: string; seq?: number; costUnknown?: boolean }[];
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface Invoice {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  total: number;
  notes: string;
  date: string;
  createdAt: string;
  updatedAt: string;
  /** آخر مرة اتطُبعت فيها الورقة (قرار ١١/١٢: تعديل بعد الطبع لازم يبان على الورق). */
  printedAt?: string;
}

export interface Collection {
  id: string;
  customerId: string;
  customerName: string;
  amount: number;
  invoiceId?: string;
  date: string;
  notes: string;
  createdAt: string;
}

/** تسوية عميل (قرار المالك 2026-12-29): خصم من مديونية العميل بلا كاش — ليست تحصيلاً ولا بيعاً ولا مرتجعاً ولا مصروفاً، ولا تمس الخزينة أو المخزون أو ربح فاتورة قديمة. */
export interface CustomerSettlement {
  id: string;
  customerId: string;
  customerName: string;
  amount: number;
  /** ربط اختياري بفاتورة (يأتي من الموبايل/الاستيراد): ينقص «المتبقي على الفاتورة» ولا يضيع عند الحفظ. */
  invoiceId?: string;
  invoiceNumber?: string;
  date: string;
  notes: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Return {
  id: string;
  invoiceId: string;
  customerId: string;
  customerName: string;
  /** بنود بأسعار الفاتورة الأصلية + costAtSale للربح الدقيق */
  items: InvoiceItem[];
  total: number;
  discount?: number;
  /** تكلفة الوحدات المرتجعة (مجموع costAtSale * qty) */
  totalCost: number;
  /** المبلغ الذي دُفع فعلياً نقداً للعميل عند هذا المرتجع (اختياري) */
  refundAmount?: number;
  /** AG-P2-01: مرتجع غير مربوط بفاتورة ولا يحمل تكلفة البيع — تكلفته مجهولة لا سعر اليوم */
  costUnknown?: boolean;
  cancelled?: boolean;
  cancelReason?: string;
  cancelledAt?: string;
  /** M3: كاش خرج للعميل وفضل معاه بعد تعديل/إلغاء — مديونية عليه، لا يُمسح عند الحفظ */
  cashNotReturned?: number;
  date: string;
  notes: string;
  createdAt: string;
  updatedAt?: string;
}

/** طبقة مخزون بسعر شراء محدد (FIFO للأرباح) */
export interface InventoryLayer {
  id: string;
  productId: string;
  quantity: number; // المتبقي من الطبقة
  unitCost: number;
  receiptId: string;
  date: string;
  seq?: number;
  createdAt?: string;
  /** R-058: طبقة مرتجع بترتيب تاريخها الأصلي ولا تُتاح قبل تاريخ المرتجع */
  availableFrom?: string;
  /** AG-P2-M81: كمية رجعت للرف بتكلفة غير معروفة (لا costAtSale على سطرها) — تُعدّ ولا تُقيَّم */
  costUnknown?: boolean;
  costKnownZero?: boolean;
}

export interface StockReceiptItem {
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number; // سعر الشراء لهذه الكمية
}

export interface StockReceipt {
  id: string;
  representativeId: string;
  representativeName: string;
  items: StockReceiptItem[];
  totalValue: number | string | null; // مجموع quantity * unitCost — null = غياب، نص = غير مقروء كما كتبه المحل
  paidAmount: number; // المبلغ المسدد في نفس الفاتورة
  date: string;
  notes: string;
  createdAt: string;
}

export interface Payment {
  id: string;
  representativeId: string;
  representativeName: string;
  amount: number;
  stockReceiptId?: string;
  date: string;
  notes: string;
  createdAt: string;
}

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  type: 'in' | 'out' | 'return_in' | 'return_out' | 'adjust';
  quantity: number;
  reference: string;
  date: string;
  notes: string;
}

/**
 * مقاس ورقة طباعة الفاتورة (المرحلة 4 · بند 14).
 * الاختيار في الإعدادات، والقراءة في `lib/invoicePrint.ts`. القيم دي بتتكتب في
 * الإعدادات كمان، فأي تعديل هنا لازم يتوافق مع `INVOICE_PAGE_SPECS` هناك.
 * ٥٨ مم مطلوب من المالك ومستني طابعة ٥٨ حقيقية — مش مضاف هنا بالقصد
 * (مقاس ما اتقاسش على ورق حقيقي ما ينفعش يبقى في نسخة بتتسلّم).
 */
export type InvoicePaperSize = 'A4' | 'A5' | '80mm';

export interface CompanySettings {
  name: string;
  phone: string;
  address: string;
  logo?: string;
  currency: string;
  profitPassword: string;
  hasProfitPassword?: boolean;
  /**
   * AGP-075 (قرار المالك ١٥ ديسمبر): إقرار صريح إن المالك بيدخل بضاعة أول المدة بنفسه من غير
   * كلمة سر أرباح. بيتسجّل في سطر التدقيق، والتكاليف بتفضل مكشوفة في شاشة أول المدة **بس**.
   */
  openingCostSelfEntryAckAt?: string;
  /** مقاس ورقة الفاتورة — فاضي = A4. القيم: A4 · A5 · 80mm */
  invoicePaperSize?: InvoicePaperSize;
}

export interface LicenseInfo {
  activated: boolean;
  type: 'trial' | 'permanent' | 'yearly' | 'temporary';
  machineId: string;
  expiresAt?: string;
  activatedAt?: string;
  licenseCode?: string;
  /** حالة الترخيص من آلة الحالة (electron/licenseState.cjs) — تُعرض بالاسم، مش «تجربة منتهية» */
  state?: 'unknown' | 'valid' | 'needs_reactivation' | 'expired' | 'tampered';
  stateMessage?: string;
  stateReasons?: string[];
  canRead?: boolean;
  canWrite?: boolean;
  /** A11: التصدير مفتوح دائماً بسياسة المالك — مصدره آلة الحالة */
  canBackupExport?: boolean;
  /** A9: مصدر بصمة الجهاز (smbios-uuid/baseboard-serial/disk-serial/identity/legacy-os) */
  machineIdSource?: string | null;
  /** حالة الكود المسمّاة (بند 9): مفصولة عن حالة الجهاز */
  codeStatus?: 'verified' | 'rejected' | 'absent';
  /** هل اتكتب صف الترخيص فعلاً بعد التحقق (license-validate) */
  persisted?: boolean;
}

export interface AuditLog {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  details: string;
  timestamp: string;
}

/** مرتجع بضاعة إلى المندوب (إرجاع جزء من البضاعة المستلمة) */
export interface RepresentativeReturn {
  id: string;
  representativeId: string;
  representativeName: string;
  items: {
    productId: string;
    productName: string;
    quantity: number;
    unitPrice?: number;
    manualUnitCost?: number; unknownQty?: number; priceSource?: 'fifo'|'manual'|'fifo+manual';
    /**
     * AG-P2-M81: الأجزاء اللي اتخصمت من طبقات FIFO وقت المرتجع — بهويتها (id الطبقة، الكمية،
     * التكلفة، التاريخ، الترتيب) حتى يرجع حذف المرتجع **نفس الوحدات**، مش تقديراً.
     */
    consumedLayers?: { layerId: string; productId: string; quantity: number; unitCost: number; costUnknown: boolean; date: string; seq?: number; receiptId?: string; availableFrom?: string; manualCost?: boolean }[];
  }[];
  totalValue: number | string | null; // قيمة البضاعة المرجعة — null = غياب، نص = غير مقروء كما كتبه المحل
  paidAmount?: number | string | null;
  date: string;
  notes: string;
  createdAt: string;
}

export type OpeningInventoryStatus = 'draft' | 'approved' | 'cancelled';
export type OpeningEntryMode = 'manual' | 'import' | 'grouped';

export interface OpeningInventorySourceGroup {
  id: string;
  supplierCompany: string;
  representativeId?: string;
  representativeName: string;
}

export interface OpeningInventoryItem {
  id: string;
  productId: string;
  productCode?: string;
  productName: string;
  unit: string;
  quantity: number;
  unitCost: number | null;
  costUnknown: boolean;
  supplierCompany: string;
  representativeId?: string;
  representativeName: string;
  batchNumber?: string;
  expiryDate?: string;
  notes?: string;
  sourceGroupId?: string;
}

export interface OpeningInventoryDocument {
  id: string;
  docNumber: string;
  openingDate: string;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
  createdBy: string;
  approvedBy?: string;
  status: OpeningInventoryStatus;
  entryMode: OpeningEntryMode;
  groups: OpeningInventorySourceGroup[];
  items: OpeningInventoryItem[];
  itemCount: number;
  totalQuantity: number;
  totalValuedAmount: number;
  unknownCostCount: number;
  notes?: string;
}

export interface OpeningInventoryAdjustmentItem {
  productId: string;
  productName: string;
  unit: string;
  previousStock: number;
  deltaQuantity: number;
  newStock: number;
  unitCost: number;
  /** tip25: تكلفة الدفعة المضافة غير معروفة — الطبقة تحمل الوسم نفسه */
  costUnknown?: boolean;
  batchNumber?: string;
  expiryDate?: string;
  notes?: string;
}

export interface OpeningInventoryAdjustment {
  id: string;
  docId: string;
  docNumber: string;
  adjustmentType: 'extra_batch' | 'reconciliation';
  reason: string;
  adjustedBy: string;
  date: string;
  createdAt: string;
  items: OpeningInventoryAdjustmentItem[];
  notes?: string;
}

/** مصروف تشغيلي (A-01): يُخصم من صافي الربح في كل سطح. */
export interface Expense {
  id: string;
  /** نوع المصروف: إيجار/رواتب/كهرباء/مياه/نقل/عمولة مندوب/صيانة/أخرى… */
  category: string;
  amount: number;
  date: string;
  notes: string;
  /** عمولة مرتبطة بمندوب (اختياري) */
  representativeId?: string;
  representativeName?: string;
  createdAt: string;
  updatedAt?: string;
}
