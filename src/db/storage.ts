import { prepareImportedData, type ImportDateReport } from '../lib/importDates';
import type {
  Customer, Representative, Product, Invoice, Collection, Return,
  StockReceipt, Payment, StockMovement, RepresentativeReturn,
  CompanySettings, LicenseInfo, AuditLog, InventoryLayer,
  OpeningInventoryDocument, OpeningInventoryAdjustment, Expense, CustomerSettlement
} from '../types';
import { generateId } from '../lib/utils';
import { reallocateProductFifo } from '../lib/accounting';
import { liveReturns } from '../lib/returnCancel';
import { repairLayerData } from '../lib/layerRepair';
import { appConfirm } from '../lib/dialogs';
// تعريف «دائم» الواحد: نفس الملف اللي المحرّك بيقراه (electron/licenseTypes.json).
import licenseTypes from '../../electron/licenseTypes.json';

const PERMANENT_LICENSE_TYPES: readonly string[] = licenseTypes.permanentTypes;

function isPermanentLicenseType(type: unknown): boolean {
  const t = typeof type === 'string' ? type.trim().toLowerCase() : '';
  return PERMANENT_LICENSE_TYPES.includes(t);
}

const STORAGE_KEY = 'agri-plus-data';

export interface AppData {
  customers: Customer[];
  representatives: Representative[];
  products: Product[];
  invoices: Invoice[];
  collections: Collection[];
  customerSettlements: CustomerSettlement[];
  returns: Return[];
  stockReceipts: StockReceipt[];
  inventoryLayers: InventoryLayer[];
  representativeReturns: RepresentativeReturn[];
  payments: Payment[];
  stockMovements: StockMovement[];
  /** س4: عدد الحركات في القاعدة كلها (التحميل يقف عند 10000) */
  stockMovementsTotal?: number;
  /** س4: هل نافذة الحركات المحمّلة أقل من الكتاب كله */
  stockMovementsTruncated?: boolean;
  /** U10: أقدم نشاط من القاعدة كلها (MIN)، لا من القائمة المقصوصة */
  oldestActivityDate?: string | null;
  openingInventoryDocs: OpeningInventoryDocument[];
  expenses: Expense[];
  openingInventoryAdjustments: OpeningInventoryAdjustment[];
  settings: CompanySettings;
  license: LicenseInfo;
  auditLogs: AuditLog[];
  /** AG-P2-ص9ب: عدد سطور التدقيق في الكتاب كله (التحميل يقف عند 500) */
  auditLogsTotal?: number;
  auditLogsTruncated?: boolean;
  trialStart: string;
  invoiceItemsReady?: boolean;
  openCapacityNotice?: {
    state: string;
    count: number;
    wall: number;
    limit: number;
    message: string;
  };
  tempCleanupNotice?: {
    count: number;
    bytes: number;
    message: string;
  };
  /** AG-P2-E: وسم الغموض المخزَّن على السجلات — يبقى بعد الحفظ وبعد الإغلاق حتى قرار فعلي */
  moneyMarks?: Array<{
    table: string;
    id: string;
    at?: string;
    fields: Array<{ field: string; raw: string; readings: [number, number] }>;
  }>;
  migrationNotice?: {
    count: number;
    renames: Array<{ invoiceId?: string; oldNumber: string; newNumber: string }>;
    timestamp: string;
  };
}

const defaultSettings: CompanySettings = {
  name: 'شركة المبيدات الزراعية',
  phone: '',
  address: '',
  currency: 'ج.م',
  profitPassword: ''
};

const defaultLicense: LicenseInfo = {
  activated: false,
  type: 'trial',
  machineId: ''
};

function getDefaultData(): AppData {
  return {
    customers: [],
    representatives: [],
    products: [],
    invoices: [],
    collections: [],
    customerSettlements: [],
    returns: [],
    stockReceipts: [],
    inventoryLayers: [],
    representativeReturns: [],
    payments: [],
    stockMovements: [],
    openingInventoryDocs: [],
    openingInventoryAdjustments: [],
    expenses: [],
    settings: { ...defaultSettings },
    license: { ...defaultLicense },
    auditLogs: [],
    trialStart: new Date().toISOString()
  };
}

function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.dbLoad;
}

// AG-P1-ص17: النسخة المحلية (localStorage) كانت تحمل كل البيانات في كل حفظ: 99.2 ميجابايت عند 100 ألف
// فاتورة في حصة تقارب 5 ميجابايت، والفشل يُبتلع صامتاً فتصير النسخة قديمة بلا أن يعلم أحد.
// في Electron صارت تحمل ملخّصاً صغيراً (إحصاءات وإعدادات ورخصة) للتشخيص فقط؛ قاعدة البيانات هي الأصل.
// في وضع المتصفح وحده تبقى هي المخزن، ويُسجَّل فشلها بدل ابتلاعه.
const MIRROR_MAX_BYTES = 1024 * 1024;

function buildMirrorPayload(data: AppData): Record<string, unknown> {
  const count = (rows: unknown) => (Array.isArray(rows) ? rows.length : 0);
  return {
    __mirror: true,
    savedAt: new Date().toISOString(),
    counts: {
      customers: count((data as any).customers),
      products: count((data as any).products),
      invoices: count((data as any).invoices),
      collections: count((data as any).collections),
      customerSettlements: count((data as any).customerSettlements),
      stockMovements: count((data as any).stockMovements)
    },
    // M44: الشعار والحقول الضخمة خارج الملخّص — سقف 1MB لا يبتلع المرآة كلها.
    settings: (() => { const st = { ...((data as any).settings || {}) }; delete st.profitPassword; delete st.logo; return st; })(),
    license: (data as any).license,
    trialStart: (data as any).trialStart
  };
}

function writeLocalMirror(data: AppData): void {
  try {
    const raw = isElectron() ? JSON.stringify(buildMirrorPayload(data)) : JSON.stringify(data);
    if (isElectron() && raw.length > MIRROR_MAX_BYTES) {
      const msg = 'النسخة المحلية (المرآة) أكبر من الحد — لم تُكتب. البيانات في قاعدة البيانات كما هي.';
      console.error('[localStorage] ' + msg);
      if (saveErrorListener) saveErrorListener(msg, false);
      return;
    }
    localStorage.setItem(STORAGE_KEY, raw);
  } catch (e) {
    const msg = '[localStorage] تعذّر حفظ النسخة المحلية (المرآة). البيانات في قاعدة البيانات كما هي.';
    console.error(msg, e);
    if (saveErrorListener) saveErrorListener(msg, false);
  }
}

/** In-memory cache after first load from SQLite — لا تتقدّم إلا بعد تأكيد الكتابة (AG-P1-13ب) */
let memoryCache: AppData | null = null;
/** أعلى ساعة شافها الجهاز (من القاعدة): بتحمي ملف شخصي جديد من ترجيع الساعة. */
let dbTrialHighWaterMs: number | null = null;
/** آخر حمولة أُرسلت للكتابة ولم تتأكد بعد */
let pendingCache: AppData | null = null;
/** آخر حفظ لم يُحسم بعد — يُستخدم لتأجيل سجل التدقيق حتى يُقبل الحفظ (AG-P1-13) */
let pendingSavePromise: Promise<SaveResult> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let sqliteLoadState: 'idle' | 'ready' | 'error' = 'idle';
let sqliteLoadError: string | null = null;
// AG-P1-ص (الرفض): الرفض بسبب البيانات لا ينجح بإعادة المحاولة — يُمرَّر ذلك إلى الواجهة كي لا يُعرض زر عبثي.
let saveErrorListener: ((errMsg: string | null, retryable?: boolean) => void) | null = null;

// Band B (500k): بنود الفواتير كسولة — الفتح بالرؤوس فقط، ولا جلب شامل إلا
// عند دخول سطح يحتاجه (تقارير/أرباح/مساعد) أو عملية شاملة، ومحدود النطاق
// للفاتورة/العميل. الحفظ لا ينتظر البنود: صف الرأس يحمل itemsLoaded:false
// والقاعدة تبقي items_json المخزَّن حرفياً.
let invoiceItemsReadyPromise: Promise<void> | null = null;
let invoiceItemsLoadedFlag = true;
let invoiceItemsError: string | null = null;
const invoiceItemsListeners = new Set<() => void>();
const invoiceItemsInFlight = new Map<string, Promise<void>>();
let invoiceItemsSnapSeq = 0;
export function areInvoiceItemsLoaded(): boolean { return invoiceItemsLoadedFlag; }
export function invoiceItemsState(): { ready: boolean; error: string | null } {
  return { ready: invoiceItemsLoadedFlag, error: invoiceItemsError };
}
export function whenInvoiceItemsReady(): Promise<void> {
  return invoiceItemsReadyPromise || Promise.resolve();
}
let invoiceItemsDataRef: AppData | null = null;
function notifyInvoiceItems(): void {
  for (const fn of [...invoiceItemsListeners]) { try { fn(); } catch { /* مستمع */ } }
}
function refreshInvoiceItemsFlag(data: any): void {
  const pending = (data?.invoices || []).some((inv: any) => inv && inv.itemsLoaded === false);
  invoiceItemsLoadedFlag = !pending;
  if (data) data.invoiceItemsReady = !pending;
}
/** تسجيل أحدث لقطة كمرجع للبنود الكسولة (تحميل/استعادة/حفظ مؤكد). */
export function registerInvoiceItemsData(data: AppData): void {
  invoiceItemsDataRef = data;
  invoiceItemsError = null;
  refreshInvoiceItemsFlag(data);
  notifyInvoiceItems();
}
export async function ensureInvoiceItems(ids?: string[], dataOverride?: AppData): Promise<void> {
  const data: any = dataOverride || invoiceItemsDataRef || memoryCache;
  if (!data) return;
  invoiceItemsDataRef = data;
  // ids معرّفة (حتى فارغة) = نطاق محدود؛ undefined فقط = الكل. قائمة فارغة لا
  // تعني أبداً جلب 500 ألف بند لعميل بلا فواتير.
  const wanted = ids !== undefined ? Array.from(new Set((ids || []).map(String))) : null;
  const wantedSet = wanted ? new Set(wanted) : null;
  const pendingRows = (data.invoices || []).filter((inv: any) => inv && inv.itemsLoaded === false
    && (!wantedSet || wantedSet.has(String(inv.id))));
  if (!pendingRows.length) { refreshInvoiceItemsFlag(data); return; }
  const api = (window as any).electronAPI;
  if (!api || typeof api.dbInvoiceItems !== 'function') {
    // ويب/بلا قاعدة: البنود في الذاكرة أصلاً؛ رأس بلا بنود هنا خطأ مسمّى لا [].
    throw new Error('بنود الفواتير غير محمّلة ولا توجد قاعدة بيانات لجلبها — أعد فتح البرنامج.');
  }
  // مفتاح الإزالة المكررة مربوط بهوية اللقطة: نفس المعرّفات على لقطة منسوخة
  // أخرى يجب أن تُجلب لها هي، لا أن تعود بوعد لقطة غيرها.
  const snapId = ((data as any).__snapId ??= ++invoiceItemsSnapSeq);
  const key = snapId + ':' + (wanted ? 'ids:' + wanted.slice().sort().join(',') : 'all');
  const existing = invoiceItemsInFlight.get(key);
  if (existing) return existing;
  const run = (async () => {
    const byIdInv = new Map<string, any>(pendingRows.map((inv: any) => [String(inv.id), inv] as [string, any]));
    const list: string[] = [...byIdInv.keys()];
    const missing: string[] = [];
    const damaged: string[] = [];
    for (let i = 0; i < list.length; i += 2000) {
      const chunk = list.slice(i, i + 2000);
      const res = await api.dbInvoiceItems(chunk);
      if (!res || res.success === false) throw new Error(res?.error || 'تعذّرت قراءة بنود الفواتير');
      for (const [id, items] of Object.entries((res.items || {}) as Record<string, unknown>)) {
        const inv: any = byIdInv.get(String(id));
        if (inv) { inv.items = items; inv.itemsLoaded = true; }
      }
      if (Array.isArray(res.missing)) missing.push(...res.missing.map((x: any) => String(x)));
      if (Array.isArray(res.damaged)) damaged.push(...res.damaged.map((x: any) => String(x)));
      // توافق مع رد قديم بلا missing: الغائب من الرد مفقود مسمّى.
      if (!Array.isArray(res.missing)) {
        for (const id of chunk) {
          if (!res.items || !Object.prototype.hasOwnProperty.call(res.items, id)) missing.push(id);
        }
      }
    }
    for (const id of damaged) {
      const inv: any = byIdInv.get(id);
      if (inv) inv.dataDamaged = true;
    }
    data.__itemsVersion = (Number(data.__itemsVersion) || 0) + 1;
    refreshInvoiceItemsFlag(data);
    notifyInvoiceItems();
    if (missing.length) {
      throw new Error('بنود ' + missing.length + ' فاتورة غير موجودة في قاعدة البيانات (المعرّفات: '
        + missing.slice(0, 5).join('، ') + (missing.length > 5 ? '…' : '') + ') — لم يُحسب شيء على بنود فارغة.');
    }
  })();
  invoiceItemsInFlight.set(key, run);
  if (!wanted) invoiceItemsReadyPromise = run;
  try {
    await run;
    invoiceItemsError = null;
  } catch (e: any) {
    invoiceItemsError = String(e?.message || e || 'تعذّرت قراءة بنود الفواتير');
    notifyInvoiceItems();
    throw e;
  } finally {
    invoiceItemsInFlight.delete(key);
    if (!wanted && invoiceItemsReadyPromise === run) invoiceItemsReadyPromise = null;
  }
}
export function onInvoiceItemsLoaded(fn: () => void): () => void {
  invoiceItemsListeners.add(fn);
  return () => { invoiceItemsListeners.delete(fn); };
}
function startInvoiceItemsFetch(data: AppData): void {
  // Band B: تسجيل فقط — لا جلب شامل عند الفتح.
  registerInvoiceItemsData(data);
  setLoadStage('');
}

let loadStage = '';
const loadStageListeners = new Set<(stage: string) => void>();
export function getLoadStage(): string { return loadStage; }
export function onLoadStage(fn: (stage: string) => void): () => void {
  loadStageListeners.add(fn);
  return () => { loadStageListeners.delete(fn); };
}
function setLoadStage(stage: string): void {
  loadStage = stage;
  for (const fn of [...loadStageListeners]) { try { fn(stage); } catch { /* مستمع */ } }
}
export function setSaveErrorListener(fn: ((errMsg: string | null, retryable?: boolean) => void) | null): void {
  saveErrorListener = fn;
}

export function getSqliteStorageStatus(): { state: 'idle' | 'ready' | 'error'; error: string | null } {
  return { state: sqliteLoadState, error: sqliteLoadError };
}

export function loadData(): AppData {
  // Prefer memory cache (kept in sync)
  if (memoryCache) return memoryCache;

  // In browser-only mode (no Electron SQLite), fallback to localStorage
  if (!isElectron()) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = normalizeData(JSON.parse(raw));
        memoryCache = parsed;
        return parsed;
      }
    } catch { /* ignore */ }
  }

  const data = getDefaultData();
  if (!isElectron()) {
    memoryCache = data;
  }
  return data;
}

function countRecords(d: AppData): number {
  // PC-025 (قرار ١٤ ديسمبر): العدّاد كان بيعدّ ٧ جداول بس، فقاعدة فيها **مرتجع مندوب واحد**
  // (أو دفعة أو مرتجع عميل أو حركة مخزون) كانت بتتقرا «فاضية» (countRecords = 0)، والترحيل
  // المحلي يضيف صفوفاً قديمة فوق الحقيقي (مقاس: ١ ⇒ ٢ على القرص). العدّاد بيغطي كل جداول الحركة.
  return (d.customers?.length || 0) + (d.products?.length || 0) + (d.invoices?.length || 0)
    + (d.representatives?.length || 0) + (d.stockReceipts?.length || 0) + (d.collections?.length || 0)
    + (d.openingInventoryDocs?.length || 0)
    + (d.returns?.length || 0) + (d.representativeReturns?.length || 0) + (d.payments?.length || 0)
    + (d.stockMovements?.length || 0) + (d.inventoryLayers?.length || 0)
    + (d.openingInventoryAdjustments?.length || 0) + ((d as any).auditLogs?.length || 0)
    + ((d as any).expenses?.length || 0) + ((d as any).customerSettlements?.length || 0);
}

/**
 * ١٥ ديسمبر (كسر المحاكي — موبايل↔كمبيوتر): معرّفات العملاء مختلفة بين النسختين، فمستند بيوصل
 * بمعرّف مش موجود على الجهاز ده. المعرّف الموجود ما بيتغيّرش؛ اللي معرّفه مش موجود واسمه موجود
 * بياخد معرّف العميل الصح؛ واللي الاتنين مش موجودين بيتوسم orphanCustomerId ويتسمّى.
 */
function relinkOrphanCustomerIds(data: AppData): { data: AppData; relinked: number; orphans: number } {
  const customers = (data.customers || []) as any[];
  const ids = new Set(customers.map((c) => String((c && c.id) || '')));
  const byName = new Map<string, string[]>();
  for (const c of customers) {
    const n = String((c && c.name) || '').trim();
    if (!n) continue;
    const list = byName.get(n) || [];
    list.push(String(c.id));
    byName.set(n, list);
  }
  let relinked = 0, orphans = 0;
  const fix = (doc: any) => {
    if (!doc || typeof doc !== 'object') return doc;
    const cid = String(doc.customerId || '');
    if (cid && ids.has(cid)) return doc;
    const name = String(doc.customerName || '').trim();
    const hits = name ? (byName.get(name) || []) : [];
    // R-134: اسم مكرر = لا ربط تلقائي؛ النسبة لعميل آخر أخطر من ترك المستند يتيمًا موسومًا.
    const hit = hits.length === 1 ? hits[0] : undefined;
    if (hit) {
      relinked += 1;
      return { ...doc, customerId: hit, ...(cid ? { customerIdFromFile: cid } : {}) };
    }
    if (cid || name) {
      orphans += 1;
      return { ...doc, orphanCustomerId: true, ...(hits.length > 1 ? { orphanCustomerAmbiguous: true } : {}) };
    }
    return doc;
  };
  return {
    data: {
      ...data,
      invoices: ((data.invoices || []) as any[]).map(fix),
      returns: ((data.returns || []) as any[]).map(fix),
      collections: ((data.collections || []) as any[]).map(fix),
      customerSettlements: (((data as any).customerSettlements || []) as any[]).map(fix)
    } as AppData,
    relinked,
    orphans
  };
}

function normalizeData(d: any): AppData {
  const base = getDefaultData();
  const merged = {
    ...base,
    ...d,
    inventoryLayers: d?.inventoryLayers || [],
    representativeReturns: d?.representativeReturns || [],
    stockMovements: d?.stockMovements || [],
    openingInventoryDocs: d?.openingInventoryDocs || [],
    openingInventoryAdjustments: d?.openingInventoryAdjustments || [],
    expenses: Array.isArray(d?.expenses) ? d.expenses : [],
    customerSettlements: Array.isArray(d?.customerSettlements) ? d.customerSettlements : [],
    settings: { ...defaultSettings, ...(d?.settings || {}) },
    license: { ...defaultLicense, ...(d?.license || {}) },
    trialStart: d?.trialStart || base.trialStart,
    ...(d?.migrationNotice ? { migrationNotice: d.migrationNotice } : {}),
    ...((d as any)?.tempCleanupNotice ? { tempCleanupNotice: (d as any).tempCleanupNotice } : {}),
    ...((d as any)?.openCapacityNotice ? { openCapacityNotice: (d as any).openCapacityNotice } : {}),
    ...((d as any)?.safeMode ? { safeMode: (d as any).safeMode } : {})
  };
  // 1.7.58: ترميم طبقات متضررة (حذف مرتجع مندوب) عند كل تحميل/استيراد واجهة.
  const layerRepaired = repairLayerData(merged);
  const mergedRepaired = layerRepaired.data;
  if (layerRepaired.report.warnings.length) (mergedRepaired as any).layerRepairNotice = layerRepaired.report.warnings.join(' ');
  // مطابقة بالاسم لما المعرّف مش موجود، ووسم اللي اسمه مش موجود كمان (بيتسمّى في الكشف والتنبيه)
  const relinked = relinkOrphanCustomerIds(mergedRepaired);
  const out = withImportedPaidCollections(relinked.data);
  if (relinked.relinked > 0 || relinked.orphans > 0) {
    (out as any).customerRelinkNotice = {
      relinked: relinked.relinked,
      orphans: relinked.orphans,
      message: relinked.relinked > 0
        ? `اتربط ${relinked.relinked} مستند بعميله بالاسم (المعرّف في الملف كان مختلف)`
          + (relinked.orphans > 0 ? ` — و${relinked.orphans} مستند معرّفه واسمه مش موجودين، متوسّم ومش محسوب في أي رصيد ومحتاج مراجعة قبل الاعتماد.` : '.')
        : `${relinked.orphans} مستند بمعرّف عميل مش موجود — متوسّم ومش محسوب في أي رصيد ومحتاج مراجعة قبل الاعتماد.`
    };
  }
  return out;
}

/**
 * تدقيق مستقل (١٤ ديسمبر): الفلوس المدفوعة في ملف الموبايل بتضيع في الاستيراد.
 *
 * نسخة الموبايل بتكتب على الفاتورة حقل `paid` (المدفوع وقت البيع) **بدون سطر تحصيل**. الكمبيوتر
 * مابيقراش `paid` خالص، فالمدفوع بيتجاهل والرصيد بيطلع أكبر من الحقيقة بلا أي رسالة
 * (مقاس: فاتورة ١٠٠٠ مدفوعة ٢٠٠ ⇒ الكشف ١٠٠٠ والصح ٨٠٠). وعبدالعظيم هينقل بياناته من الموبايل،
 * فده واقع مش نظري.
 *
 * الإصلاح: كل فاتورة جاي معاها `paid` > 0 ومالهاش تحصيل مربوط بيها ⇒ بيتولّد سطر تحصيل صريح
 * (بنفس تاريخ الفاتورة، وملاحظته بتقول إنه مستورد) — فالمبلغ بيدخل الرصيد من مساره الطبيعي.
 * مش بنكتب فوق تحصيل موجود: لو الملف فيه تحصيلات، هي اللي بتحكم.
 */
function withImportedPaidCollections(data: AppData): AppData {
  const invoices = Array.isArray((data as any).invoices) ? (data as any).invoices : [];
  if (invoices.length === 0) return data;
  const collections = Array.isArray((data as any).collections) ? [...(data as any).collections] : [];
  const paidByInvoice = new Map<string, number>();
  for (const col of collections) {
    const id = String((col && (col as any).invoiceId) || '');
    if (!id) continue;
    paidByInvoice.set(id, (paidByInvoice.get(id) || 0) + (Number((col as any).amount) || 0));
  }
  let added = 0;
  const warnings: string[] = Array.isArray((data as any).importPaidWarnings) ? [...(data as any).importPaidWarnings] : [];
  for (const inv of invoices) {
    if (!inv || !inv.id) continue;
    const paid = Number((inv as any).paid);
    if (!Number.isFinite(paid) || paid <= 0) continue;
    // R-066: لا تحصيل يتيم ولا فوق إجمالي الفاتورة ولا بتاريخ فاسد — التجاوز يُعلن ولا يُكتب صامتًا.
    const invTotal = Number((inv as any).totalAmount ?? (inv as any).total ?? NaN);
    const invDate = String((inv as any).date || '').slice(0, 10);
    if (!String((inv as any).customerId || '').trim() || !/^\d{4}-\d{2}-\d{2}$/.test(invDate)) {
      warnings.push(`فاتورة ${String((inv as any).number || inv.id)}: مدفوع مستورد ${paid} لم يُولَّد له تحصيل (عميل أو تاريخ ناقص) — راجعه يدويًا.`);
      continue;
    }
    const cappedPaid = Number.isFinite(invTotal) && invTotal >= 0 ? Math.min(paid, invTotal) : paid;
    if (cappedPaid < paid - 0.005) {
      warnings.push(`فاتورة ${String((inv as any).number || inv.id)}: المدفوع المستورد ${paid} أكبر من إجماليها ${invTotal} — اتولّد تحصيل بالإجمالي فقط والفرق محتاج مراجعة.`);
    }
    const already = paidByInvoice.get(String(inv.id)) || 0;
    const missing = Math.round((cappedPaid - already) * 100) / 100;
    if (missing <= 0.005) continue;
    collections.push({
      id: `import-paid-${String(inv.id)}`,
      customerId: String((inv as any).customerId || ''),
      customerName: String((inv as any).customerName || ''),
      amount: missing,
      invoiceId: String(inv.id),
      date: String((inv as any).date || '').slice(0, 10),
      notes: 'مسدد مع فاتورة البيع — مستورد من نسخة الموبايل',
      createdAt: new Date().toISOString()
    } as any);
    paidByInvoice.set(String(inv.id), already + missing);
    added += 1;
  }
  return (added > 0 || warnings.length > 0) ? { ...(data as any), collections, ...(warnings.length ? { importPaidWarnings: warnings } : {}) } : data;
}

/** Call once on app start in Electron to load from SQLite (fail-closed on SQLite error) */
/** AG-P1-2: يُنادى بعد أن يُعرض إشعار عدّاد الفواتير في الشريط — عندها فقط يُمحى ملفه. */
export async function acknowledgeInvoiceSeqWarning(): Promise<void> {
  try {
    const api = (window as any).electronAPI;
    if (api && typeof api.dbAckInvoiceSeqWarning === 'function') await api.dbAckInvoiceSeqWarning();
  } catch { /* الإشعار عُرض؛ محو الملف يعود في التشغيل التالي */ }
}

export async function loadDataAsync(): Promise<AppData> {
  if (!isElectron() || !(window as any).electronAPI?.dbLoad) {
    const local = loadData();
    sqliteLoadState = 'ready';
    sqliteLoadError = null;
    memoryCache = local;
    return local;
  }

  try {
    const api = (window as any).electronAPI;
    if (typeof api.dbInitStatus === 'function') {
      const initStatus = await api.dbInitStatus();
      if (initStatus && initStatus.ok === false) {
        throw new Error(initStatus.error || 'فشل فتح قاعدة البيانات SQLite');
      }
    }

    // M09: لا مهلة قاتلة — قرص بطيء يفتح بتقدّم مرحلي، والخطأ الحقيقي يُسمّى.
    setLoadStage('جاري فتح قاعدة البيانات…');
    const res: any = await api.dbLoad();
    setLoadStage('جاري تجهيز البيانات…');
    if (!res?.success || !res.data) {
      throw new Error(res?.error || 'تعذّر تحميل البيانات من قاعدة البيانات SQLite');
    }

    const sqliteData = normalizeData(res.data);
    // علامة أعلى ساعة من القاعدة (db.cjs:trialHighWaterNow) — نفس مصدر الحكم في المحرّك.
    const dbHigh = Date.parse(String((res.data as any)?.trialHighWater || ''));
    if (Number.isFinite(dbHigh)) dbTrialHighWaterMs = dbHigh;
    // AG-P2-E: الوسم يصل من القاعدة مع التحميل، لا من رد الحفظ وحده.
    if (Array.isArray((res.data as any).moneyMarks)) (sqliteData as any).moneyMarks = (res.data as any).moneyMarks;
    // ترقية لمرة واحدة فقط عندما تكون قاعدة SQLite فارغة تماماً ويوجد بيانات محلية قديمة
    let localCandidate: AppData | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) localCandidate = normalizeData(JSON.parse(raw));
    } catch { /* ignore */ }

    const inSafeMode = !!(res.data as any)?.safeMode;
    if (!inSafeMode && countRecords(sqliteData) === 0 && localCandidate && countRecords(localCandidate) > 0) {
      const saveRes = await api.dbSave(localCandidate);
      if (saveRes && saveRes.success === false) {
        throw new Error(saveRes.error || 'فشل ترحيل البيانات المحلية إلى قاعدة البيانات');
      }
      memoryCache = localCandidate;
      confirmedBaseline = null;
      sqliteLoadState = 'ready';
      sqliteLoadError = null;
      return localCandidate;
    }

    memoryCache = sqliteData;
    confirmedBaseline = sqliteData;
    startInvoiceItemsFetch(sqliteData);
    sqliteLoadState = 'ready';
    sqliteLoadError = null;
    // R-135: الوضع الآمن يفتح للواجهة كما هو، ولا يكتب مرآة فارغة فوق مرشح محلي، ولا يرحّله.
    if (!inSafeMode) { try { writeLocalMirror(sqliteData); } catch { /* quota */ } }
    return sqliteData;
  } catch (e: any) {
    const errMsg = e?.message || 'فشل فتح أو تحميل قاعدة البيانات SQLite';
    console.error('SQLite load failed (blocking write fallback):', e);
    sqliteLoadState = 'error';
    sqliteLoadError = errMsg;
    throw new Error(errMsg);
  }
}

// AG-P1-2: ما خزّنه الحفظ فعلاً لصفوف الفواتير التي تغيّرت — لا ما أرسلته الشاشة.
export interface StoredInvoiceChange {
  id: string;
  number: string;
  storedTotal: number;
  storedSubtotal: number;
  storedDiscount: number;
  // AG-P1-3: المجموع الذي وصل الحفظ من الشاشة، ليُقال للمحل الرقمان لا رقم واحد.
  sentTotal?: number | null;
  differsFromPayload: boolean;
}

export interface SaveResult {
  success: boolean;
  error?: string;
  warnings?: string[];
  changedInvoices?: StoredInvoiceChange[];
  /** AG-P1-س2 (د): الحفظ توقّف ليسأل المحل عن حذف واسع — والعدد لكل جدول في `removal`. */
  needsDestructiveConfirmation?: boolean;
  removal?: Record<string, number>;
  /** AG-P2-N2: سطر التدقيق كما كتبته القاعدة داخل المعاملة نفسها — يعود للشاشة كما هو. */
  auditRow?: { id: string; action: string; entity: string; entityId: string; details: string; timestamp: string };
}

export interface SaveOptions {
  /** إقرار المحل بالحذف الواسع بعد رؤية العدد. يُمرَّر للقاعدة، وهي التي تقرر. */
  destructiveConfirmed?: boolean;
}

/**
 * AG-P1-13: كل حفظ يُرجع وعداً يُحل عند تأكيد قاعدة البيانات (أو رفضها)،
 * فلا تعلن الواجهة النجاح قبل أن يقبل القرص الكتابة.
 */
let pendingSaveResolvers: Array<{ gen: number; resolve: (r: SaveResult) => void }> = [];
// SIM-ADV-01: تسلسل الحفظ بأجيال. حفظ قديم يكتمل بعد وصول أحدث كان يمسح pendingCache
// ويُنهي وعود الأحدث بنجاح قبل كتابته، فتضيع فاتورة محفوظة بصمت عند الإغلاق/العملية التالية.
let saveGeneration = 0;
let saveEpoch = 0;
let saveInFlight: Promise<void> | null = null;
let pendingSaveOptions: SaveOptions = {};

/**
/**
 * AG-P1-12 (إعادة بناء): الحمولة القادمة من الواجهة هي حالة الشاشة كاملة، فتطلب استبدال الجداول
 * القابلة للاستبدال فقط — وهي الجداول التي يُحمَّل منها كل ما في القاعدة. جدولا stockMovements
 * وauditLogs للإضافة فقط (يُحمَّلان مقصوصين 10000 و500 صف)، فلا يُطلَب استبدالهما أبداً.
 */
const REPLACEABLE_TABLES = [
  'customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses', 'customerSettlements'
];

// AG-P2-M10: هوية كاتب ثابتة لعمر النافذة — كل نافذة ليها سياق JS مستقل، فالرمز بيفرّق بينها.
const WRITER_ID: string = (() => {
  try { return (globalThis as any).crypto?.randomUUID?.() || Math.random().toString(36).slice(2); }
  catch { return Math.random().toString(36).slice(2); }
})();

// M08: خط الأساس المؤكد من القاعدة — الفرق يُحسب ضده، ولا يتقدّم إلا بعد نجاح الحفظ.
let confirmedBaseline: AppData | null = null;
function valueChangedShallow(a: any, b: any): boolean {
  if (a === b) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return true;
    for (let i = 0; i < a.length; i++) if (valueChangedShallow(a[i], b[i])) return true;
    return false;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a); const kb = Object.keys(b);
    if (ka.length !== kb.length) return true;
    for (const k of ka) if (valueChangedShallow(a[k], b[k])) return true;
    return false;
  }
  return true;
}
function rowChangedShallow(prev: any, row: any): boolean { return valueChangedShallow(prev, row); }
const DELTA_TABLES = [...REPLACEABLE_TABLES, 'stockMovements', 'auditLogs'];
// Band B: خرائط خط الأساس تُبنى مرة لكل مصفوفة جدول وتُعاد (WeakMap بهوية
// المصفوفة)؛ جدول لم تتغيّر هويته يُتخطى كلياً بلا خرائط ولا مسح.
const baselineMapCache = new WeakMap<any[], Map<string, any>>();
function baselineMapFor(before: any[]): Map<string, any> {
  let map = baselineMapCache.get(before);
  if (!map) {
    map = new Map(before.map((r) => [String(r && r.id), r]));
    baselineMapCache.set(before, map);
  }
  return map;
}
// 1.7.59: صفّان بنفس المعرّف في حالة الشاشة كانا يُطويان في upsert واحد
// (واحد لم يتغيّر فيُتخطى، والثاني يكتب فوقه) فيضيع صف بصمت. أي تكرار
// يُلغي التفاضلي ويذهب لحفظ كامل يرفضه مسمّى (أو يرمّم طبقات متضررة بتحذير).
// النتيجة تُحفظ بهوية المصفوفة فلا مسح متكرر لجدول لم يتغيّر.
const duplicateIdCache = new WeakMap<any[], boolean>();
function hasDuplicateIds(rows: any[]): boolean {
  let cached = duplicateIdCache.get(rows);
  if (cached !== undefined) return cached;
  const seen = new Set<string>();
  cached = false;
  for (const row of rows) {
    const id = row && row.id !== undefined && row.id !== null ? String(row.id) : '';
    if (!id) continue;
    if (seen.has(id)) { cached = true; break; }
    seen.add(id);
  }
  duplicateIdCache.set(rows, cached);
  return cached;
}
function buildDeltaPayload(data: AppData): any | null {
  const base: any = confirmedBaseline;
  if (!base) return null;
  const tables: Record<string, { upsert: any[]; deleteIds: string[]; total: number }> = {};
  for (const t of DELTA_TABLES) {
    const before: any[] = Array.isArray(base[t]) ? base[t] : [];
    const after: any[] = Array.isArray((data as any)[t]) ? (data as any)[t] : [];
    if (hasDuplicateIds(after)) return null;
    if (before === after) {
      tables[t] = { upsert: [], deleteIds: [], total: after.length };
      continue;
    }
    const beforeById = baselineMapFor(before);
    const afterIds = new Set<string>();
    const upsert: any[] = [];
    for (const row of after) {
      const id = String(row && row.id);
      afterIds.add(id);
      const prev = beforeById.get(id);
      if (!prev) { upsert.push(row); continue; }
      if (prev === row) continue;
      if (rowChangedShallow(prev, row)) upsert.push(row);
    }
    const deleteIds: string[] = [];
    if (t !== 'auditLogs') {
      for (const r of before) {
        const id = String(r && r.id);
        if (!afterIds.has(id)) deleteIds.push(id);
      }
    }
    tables[t] = { upsert, deleteIds, total: after.length };
  }
  // Band B: لا عتبة استبدال كامل — فرق كبير يبقى تفاضلياً ذرياً في معاملة
  // واحدة بالقاعدة (تعديل وحذف معاً)، بدل إعادة كتابة كل الجداول.
  return {
    __delta: {
      tables,
      settings: (() => { const st = { ...((data as any).settings || {}) }; delete st.logo; delete st.profitPassword; return st; })(),
      license: (data as any).license,
      trialStart: (data as any).trialStart,
      moneyMarks: (data as any).moneyMarks
    },
    __writerId: WRITER_ID,
    __loadRevision: (data as any).__loadRevision,
    ...((data as any).__audit ? { __audit: (data as any).__audit } : {})
  };
}
function asSavePayload(data: AppData): any {
  return buildDeltaPayload(data) || asReplaceSnapshot(data);
}

function asReplaceSnapshot(data: AppData): AppData & { __replaceTables: string[]; __writerId?: string } {
  // AG-P2-M10: هوية كاتب مستقلة لكل نافذة/سياق. بها تفرّق القاعدة بين «نفس الشاشة بتحفظ تاني»
  // و«شاشة تانية محمّلة من قبل تعديل أحدث» — الرمز نفسه بيتبعت مع كل حفظ.
  return { ...data, __replaceTables: [...REPLACEABLE_TABLES], __writerId: WRITER_ID };
}

function settlePendingSave(result: SaveResult, upToGen: number = Number.POSITIVE_INFINITY): void {
  const waiting = pendingSaveResolvers.filter((w) => w.gen <= upToGen);
  pendingSaveResolvers = pendingSaveResolvers.filter((w) => w.gen > upToGen);
  for (const w of waiting) {
    try { w.resolve(result); } catch { /* ignore */ }
  }
}

export function saveData(data: AppData, options: SaveOptions = {}): Promise<SaveResult> {
  if (isElectron() && sqliteLoadState !== 'ready') {
    const msg = sqliteLoadError || 'لم تكتمل تهيئة قاعدة البيانات — تم إيقاف الكتابة لحماية البيانات';
    console.error('Blocked saveData before SQLite ready:', msg);
    if (saveErrorListener) saveErrorListener(msg);
    return Promise.resolve({ success: false, error: msg });
  }
  pendingCache = data;
  pendingSaveOptions = options;
  if (!isElectron()) {
    memoryCache = data;
    pendingCache = null;
    try { writeLocalMirror(data); } catch { /* ignore quota */ }
    return Promise.resolve({ success: true });
  }
  const gen = ++saveGeneration;
  const result = new Promise<SaveResult>((resolve) => { pendingSaveResolvers.push({ gen, resolve }); });
  pendingSavePromise = result;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; void runQueuedSave(); }, 150);
  return result;
}

async function runQueuedSave(): Promise<void> {
  if (saveInFlight) return saveInFlight;
  const snapshot = pendingCache as AppData | null;
  if (!snapshot) return;
  const genAtStart = saveGeneration;
  const epochAtStart = saveEpoch;
  const options = pendingSaveOptions;
  let settled = false;
  const unconfirmed = setTimeout(() => {
    if (settled) return;
    const msg = 'الحفظ لم يُؤكَّد بعد — آخر تغيير لم يُحفظ. البرنامج ينتظر رد قاعدة البيانات ولا يغلق شيئاً.';
    console.warn('[save] unconfirmed after 10s');
    if (saveErrorListener) saveErrorListener(msg, true);
  }, 10000);
  saveInFlight = (async () => {
    try {
      const res = await (window as any).electronAPI.dbSave(asSavePayload(snapshot), options);
      settled = true;
      clearTimeout(unconfirmed);
      if (epochAtStart !== saveEpoch) return; // استعادة وقعت أثناء الطيران: لا تلمس حالة ما بعدها
      if (res && (res as any).licenseOnly === true) {
        const msg = (res as any).error || 'وضع قراءة فقط — البيانات ما اتحفظتش (البرنامج مش مفعّل).';
        console.error('SQLite license-only save:', msg);
        if (saveErrorListener) saveErrorListener(msg, false);
        if (pendingCache === snapshot) pendingCache = null;
        settlePendingSave({ success: false, error: msg, ...( { licenseOnly: true } as any) }, genAtStart);
        return;
      }
      if (res && res.success === false) {
        const msg = res.error || 'فشل الحفظ في قاعدة البيانات SQLite';
        console.error('SQLite save error:', msg);
        if (saveErrorListener) saveErrorListener(msg, res.retryable !== false);
        settlePendingSave({
          success: false,
          error: msg,
          ...(res.needsDestructiveConfirmation
            ? { needsDestructiveConfirmation: true, removal: (res.removal && typeof res.removal === 'object') ? res.removal : {} }
            : {})
        }, genAtStart);
      } else {
        if (saveErrorListener) saveErrorListener(null);
        // لا نرجع بالذاكرة لورا لو وصل أحدث أثناء الطيران.
        if (saveGeneration === genAtStart) { memoryCache = snapshot; confirmedBaseline = snapshot; registerInvoiceItemsData(snapshot); }
        if (pendingCache === snapshot) pendingCache = null;
        try { clearUnsavedMarker(); } catch { /* لا وسيط كتابة */ }
        try { writeLocalMirror(snapshot); } catch { /* ignore quota */ }
        const warnings = Array.isArray(res?.warnings) ? res.warnings : [];
        const changedInvoices = Array.isArray(res?.changedInvoices) ? res.changedInvoices : [];
        const auditRow = res && res.auditRow && typeof res.auditRow === 'object' ? res.auditRow : null;
        settlePendingSave({
          success: true,
          ...(warnings.length > 0 ? { warnings } : {}),
          ...(changedInvoices.length > 0 ? { changedInvoices } : {}),
          ...(auditRow ? { auditRow } : {})
        }, genAtStart);
      }
    } catch (e: any) {
      settled = true;
      clearTimeout(unconfirmed);
      if (epochAtStart !== saveEpoch) return;
      const msg = e?.message || 'فشل الحفظ في قاعدة البيانات';
      console.error('SQLite save failed', e);
      if (saveErrorListener) saveErrorListener(msg);
      settlePendingSave({ success: false, error: msg }, genAtStart);
    } finally {
      saveInFlight = null;
      // أحدث وصل أثناء الطيران: يُكتب فورًا بعده، لا ينتظر مؤقتًا قد يُلغى بالإغلاق.
      if (epochAtStart === saveEpoch && pendingCache && pendingCache !== snapshot) {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        void runQueuedSave();
      }
    }
  })();
  return saveInFlight;
}

/** AG-P2-N2: الطابور يُفرَّغ قبل الإغلاق بمهلة قصوى معروفة (أقل من مهلة الإغلاق في main.cjs: 2500) */
let mutationDrain: (() => Promise<unknown>) | null = null;
const CLOSE_DRAIN_TIMEOUT_MS = 1500;

/**
 * AG-P2-N2: لو لم يفرغ الطابور في المهلة، الحقيقة أننا لا نعرف هل آخر تغيير وصل القاعدة.
 * فتُكتب علامة على القرص (localStorage يعيش بين الجلسات) وتُقرأ مرة واحدة عند الفتح التالي،
 * ثم تُمحى بعد العرض. السكوت عن هذا هو ما يجعل المحل يظن أن كل شيء حُفظ.
 */
const UNSAVED_MARKER_KEY = 'agri_unsaved_at_close';
export const UNSAVED_MARKER_MESSAGE = 'آخر تغيير قبل الإغلاق لم يُحفظ';
export function writeUnsavedMarker(): void {
  try { localStorage.setItem(UNSAVED_MARKER_KEY, new Date().toISOString()); } catch { /* لا وسيط كتابة: لا شيء آخر نفعله */ }
}
export function readUnsavedMarker(): string | null {
  try { return localStorage.getItem(UNSAVED_MARKER_KEY); } catch { return null; }
}
export function clearUnsavedMarker(): void {
  try { localStorage.removeItem(UNSAVED_MARKER_KEY); } catch { /* ignore */ }
}
export function registerMutationDrain(fn: (() => Promise<unknown>) | null): void {
  mutationDrain = fn;
}

/** Force immediate SQLite flush and verify transactional result */
export async function flushToSqlite(explicitData?: AppData): Promise<{ success: boolean; error?: string; drained?: boolean }> {
  if (isElectron() && sqliteLoadState !== 'ready') {
    const notReady = { success: false, error: sqliteLoadError || 'قاعدة البيانات غير جاهزة للحفظ' };
    settlePendingSave(notReady);
    return notReady;
  }
  if (explicitData) {
    pendingCache = explicitData;
    saveGeneration += 1;
    try {
      writeLocalMirror(explicitData);
    } catch { /* ignore quota */ }
  }
  if (!isElectron() || !memoryCache) {
    // مفيش طابور في المسار ده، فمفيش حاجة ممكن تكون معلّقة: الفراغ صحيح هنا.
    try { clearUnsavedMarker(); } catch { /* ignore */ }
    settlePendingSave({ success: true });
    return { success: true, drained: true };
  }
  // AG-P2-N2: حركة ضغط عليها المحل وقفل قبل أن يبدأ الطابور تنفيذها كانت تضيع. الفلاش ينتظر فراغ
  // الطابور بمهلة قصوى 1500 مللي (أقل من 2500 مهلة الإغلاق في main.cjs)، ثم يكتب آخر حالة كاملة.
  let drained = true; // افتراضياً: مفيش طابور ⇒ مفيش شيء معلّق
  if (mutationDrain) {
    let timer: any = null;
    let timedOut = false;
    try {
      const winner = await Promise.race([
        Promise.resolve().then(() => mutationDrain!()).then(() => 'drained').catch(() => 'drained'),
        new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), CLOSE_DRAIN_TIMEOUT_MS); })
      ]);
      timedOut = winner === 'timeout';
    } finally {
      if (timer) clearTimeout(timer);
    }
    // لم يفرغ الطابور: نكتب العلامة، فلا يفتح المحل على رقم ناقص بلا كلمة.
    if (timedOut) writeUnsavedMarker();
    // **نجاح الحفظ مش معناه إن الطابور فرغ**: الفلاش بيكتب آخر حالة كاملة ويرجّع نجاحاً حتى لو
    // الطابور فوّت المهلة. فالمسح مشروط بالفراغ، وإلا العلامة اللي كتبناها فوق تتمسح في نفس النداء.
    drained = !timedOut;
  }
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  // SIM-ADV-01: لا نكتب فوق حفظ طائر ولا نقرأ pendingCache قبل حسمه.
  if (saveInFlight) { try { await saveInFlight; } catch { /* نتيجته وصلت لمنتظريه */ } }
  // AG-P2-N1 (الإغلاق): كان الفلاش يكتب `memoryCache` وحدها، والحمولة المنتظرة في `pendingCache`.
  // فإغلاق البرنامج داخل نافذة التأجيل يُسقط الحركة الأخيرة — وسطر تدقيقها معها. الآن تُكتب
  // المنتظرة إن وُجدت، فهي الأحدث، ولا يُغلق البرنامج على تغيير لم يُحفظ.
  const flushPayload = (pendingCache as AppData) || memoryCache;
  // AG-P2-N2 + م9 (مصحَّح بقياس القارئ، ١١ ديسمبر): `closePending` معناها **«الطابور ما فرغش»**،
  // مش «كان فيه تغيير معلّق أول الفلاش». المعنى التاني كان بيخلي حفظ إغلاق ناجح وطابوره فرغ
  // يسيب علامة على القرص، فالفتح اللي بعده يقول للمحل «آخر تغيير لم يُحفظ» وهو محفوظ فعلاً.
  // القاعدة بتكتب العلامة بناءً على الراية دي، فمصدرها الوحيد لازم يكون نتيجة انتظار الطابور.
  const closePending = !drained;
  try {
    const res = await (window as any).electronAPI.dbSave(asSavePayload(flushPayload), { closeFlush: true, closePending });
    if (res && res.success === false) {
      const err = res.error || 'فشل الحفظ في قاعدة البيانات';
      if (saveErrorListener) saveErrorListener(err);
      settlePendingSave({ success: false, error: err });
      return { success: false, error: err };
    }
    if (saveErrorListener) saveErrorListener(null);
    memoryCache = flushPayload;
    confirmedBaseline = flushPayload;
    registerInvoiceItemsData(flushPayload);
    if (pendingCache === flushPayload) pendingCache = null;
    // م9 (مصحَّح بعد حكم القارئ على N2): العلامة بتتمسح بس لو الطابور فرغ فعلاً.
    if (drained) { try { clearUnsavedMarker(); } catch { /* ignore */ } }
    settlePendingSave({ success: true });
    return { success: true, drained };
  } catch (e: any) {
    const err = e?.message || 'فشل الاتصال بقاعدة البيانات';
    if (saveErrorListener) saveErrorListener(err);
    settlePendingSave({ success: false, error: err });
    return { success: false, error: err };
  }
}

/** تحديث الذاكرة المحلية فوراً بعد استعادة قاعدة البيانات مع إلغاء أي مؤقت حفظ قديم لمنع الكتابة فوق القاعدة المستعادة */
/**
 * قرار ١٤ ديسمبر: تواريخ النسخة المستوردة بتتطبّع قبل ما تدخل الذاكرة.
 * `inspectRestoreDates` بيقرا التقرير **قبل** الاستعادة عشان الشاشة تسأل: المستقبلي بتأكيد،
 * والمستحيل ما يتخزنش (بيتستبعد بعد ما المحل يشوفه بالاسم).
 */
export function inspectRestoreDates(restoredRaw: any, today?: string): ImportDateReport {
  return prepareImportedData(normalizeData(restoredRaw), { today }).report;
}

let lastRestoreDateReport: ImportDateReport | null = null;

/** تقرير تواريخ آخر استعادة — الشاشة بتقراه بعد الاستعادة عشان تقول اللي اتستبعد. */
export function getLastRestoreDateReport(): ImportDateReport | null {
  return lastRestoreDateReport;
}

export function setRestoredDataInMemory(
  restoredRaw: any,
  dateOpts: { acceptFuture?: boolean; dropInvalid?: boolean } = {}
): AppData {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saveEpoch += 1;
  pendingCache = null;
  settlePendingSave({ success: true });
  const prepared = prepareImportedData(normalizeData(restoredRaw), dateOpts);
  lastRestoreDateReport = prepared.report;
  const normalized = prepared.data as AppData;
  memoryCache = normalized;
  confirmedBaseline = normalized;
  registerInvoiceItemsData(normalized);
  sqliteLoadState = 'ready';
  sqliteLoadError = null;
  if (saveErrorListener) saveErrorListener(null);
  try {
    writeLocalMirror(normalized);
  } catch { /* ignore quota */ }
  return normalized;
}

export function addAudit(action: string, entity: string, entityId: string, details: string) {
  // AG-P1-13: سجل التدقيق لا يُكتب إلا بعد قبول الحفظ — وإلا سجّل «حذف عميل» لعملية رُفضت.
  const pending = pendingSavePromise;
  if (pending) {
    pending.then((r) => { if (r && r.success) writeAuditRow(action, entity, entityId, details); })
      .catch(() => { /* لا سجل لعملية فشلت */ });
    return;
  }
  writeAuditRow(action, entity, entityId, details);
}

function writeAuditRow(action: string, entity: string, entityId: string, details: string) {
  const data = loadData();
  data.auditLogs.unshift({
    id: generateId(),
    action,
    entity,
    entityId,
    details,
    timestamp: new Date().toISOString()
  });
  // داخل Electron، db.cjs يستخدم INSERT OR IGNORE ولا يحذف السجلات التاريخية من SQLite
  if (data.auditLogs.length > 500) data.auditLogs = data.auditLogs.slice(0, 500);
  saveData(data);
}

export function exportToJSON(mode: 'full' | 'sanitized' = 'full'): string {
  const data: any = loadData();
  if ((data.invoices || []).some((inv: any) => inv && inv.itemsLoaded === false)) {
    throw new Error('بنود بعض الفواتير غير محمّلة — التصدير من الذاكرة كان سيكتب بنوداً فارغة. استخدم تصدير قاعدة البيانات.');
  }
  if (mode === 'full') return JSON.stringify({ ...data, exportMeta: { kind: 'full-json', mode: 'full', label: 'نسخة كاملة تشمل كل شيء (غير مشفرة)', sensitive: true } }, null, 2);
  const strip = (rows: any[]) => (rows || []).map((r: any) => ({ ...r, totalValue: undefined, totalCost: undefined, items: Array.isArray(r?.items) ? r.items.map((it: any) => { const { costAtSale, unitCost, purchasePrice, ...rest } = it || {}; return rest; }) : r?.items }));
  // D2: تفاصيل التدقيق نص حر فيه سعر الشراء — تُحجب في المنقّح وحده.
  const redactDetails = (text: any) => String(text ?? '')
    .replace(/(enc1:[A-Za-z0-9+/=.]+|scrypt:[0-9a-fA-F:]+)/g, '[محذوف]')
    .replace(/((?:سعر الشراء|سعر التكلفة|تكلفة الوحدة|تكلفة المبيعات|التكلفة المعروفة|التكلفة|صافي الربح[^:|]*|الربح المعروف|الربح|كود التفعيل|كلمة سر[^:|]*|purchasePrice|unitCost|costAtSale|totalCost|profitPassword|settingsPasswordHash|licenseCode)\s*[:：]\s*)(\{[^{}]*\}|[^\s|،؛]+(?:\s*[←→]\s*[^\s|،؛]+)?)/g, '$1[محذوف]');
  return JSON.stringify({ ...data,
    exportMeta: { kind: 'sanitized-json', mode: 'sanitized', label: 'ملف منقّح للمشاركة (منزوع التكلفة والأسرار)', sensitive: false },
    products: (data.products || []).map((p: any) => ({ ...p, purchasePrice: undefined })),
    invoices: strip(data.invoices), returns: strip(data.returns), stockReceipts: strip(data.stockReceipts),
    representativeReturns: strip(data.representativeReturns), openingInventoryDocs: strip(data.openingInventoryDocs),
    inventoryLayers: (data.inventoryLayers || []).map((l: any) => ({ ...l, unitCost: undefined })),
    auditLogs: (data.auditLogs || []).map((a: any) => ({ ...a, details: redactDetails(a?.details) })),
    license: data.license ? { ...data.license, licenseCode: undefined, machineId: undefined } : data.license,
    settings: { ...data.settings, profitPassword: '', settingsPasswordHash: undefined }
  }, null, 2);
}

// Band A: سقف مسار الويب الاحتياطي — المتصفح يحمل الملف كله في الذاكرة
// أكثر من مرة، فالأكبر من كده يُرفض بالاسم ويُوجَّه لنسخة سطح المكتب
// اللي بتكتب/تقرأ بالتدفق بلا سقف عملي.
export const WEB_JSON_MAX_BYTES = 32 * 1024 * 1024;

/** تصدير JSON لملف بمسار في العملية الرئيسية. null = مش Electron (ويب). */
export async function exportJsonFileAsync(
  mode: 'full' | 'sanitized' = 'full', uiPreferences?: any, defaultName?: string
): Promise<any | null> {
  const api = (window as any).electronAPI;
  if (isElectron() && api && typeof api.dbExportJsonFile === 'function') {
    return api.dbExportJsonFile({ mode, uiPreferences, defaultName });
  }
  return null;
}

export async function exportToJSONAsync(mode: 'full' | 'sanitized' = 'full', uiPreferences?: any): Promise<string> {
  if (isElectron()) {
    const res = await (window as any).electronAPI.dbExportJson({ mode, uiPreferences });
    if (res?.success) return res.data;
    throw new Error(res?.error || 'تعذّر تصدير قاعدة البيانات');
  }
  return exportToJSON(mode);
}

function validateImportedJsonShape(raw: any): { ok: boolean; error?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'ملف غير صالح — البنية الأساسية مفقودة' };
  }
  if (!Array.isArray(raw.customers) || !Array.isArray(raw.products) || !Array.isArray(raw.invoices)) {
    return { ok: false, error: 'ملف غير صالح — يجب أن يتضمن قوائم العملاء والأصناف والفواتير' };
  }
  // PDF16 (٨): بنود نصية = رفض عربي مسمّى قبل أي كتابة، زي المسار المتدفق.
  const itemsTables: Array<[string, string]> = [
    ['invoices', 'فواتير'], ['returns', 'مرتجعات'], ['stockReceipts', 'استلامات'],
    ['representativeReturns', 'مرتجعات مندوبين'], ['openingInventoryDocs', 'بضاعة أول المدة'],
    ['openingInventoryAdjustments', 'تسويات أول المدة']
  ];
  const stringItems: string[] = [];
  for (const [key, label] of itemsTables) {
    if (!Array.isArray(raw[key])) continue;
    for (const row of raw[key]) {
      if (row && typeof row.items === 'string') {
        stringItems.push(`${label} ${String(row.number || row.docNumber || row.id || '')}`.trim());
      }
    }
  }
  if (stringItems.length) {
    const named = stringItems.slice(0, 8).join('، ') + (stringItems.length > 8 ? ` و${stringItems.length - 8} غيرها` : '');
    return { ok: false, error: `الاستيراد لم يُنفَّذ: بنود ${stringItems.length} مستند جاية نصاً مش قائمة بنود (${named}) — البنود لازم تكون قائمة داخل المستند. لم يُستبدل شيء ولم تُمس بياناتك. صحّح شكل البنود في الملف ثم استورد من جديد.` };
  }
  return { ok: true };
}

// M-03: `importFromJSON` المتزامن اتشال. كان بيرجّع {success:true} في ١ ملّي ثانية
// والكتابة في القاعدة بتخلص بعدها بـ١٢٠ ملّي ثانية، فمستخدم بيقرأ «نجاح» لعملية لسه ما وقعتش.
// المسار الوحيد للاستيراد بقى `importFromJSONAsync` اللي بيستنى رد القاعدة.
/**
 * PC-001 (مقاس ١٤ ديسمبر): أسماء الجداول **الغايبة من الملف الأصلي** قبل أي تطبيع.
 * لازم تُقاس هنا لأن `normalizeData` بتحوّل الغياب لقوائم فاضية، فالعملية الرئيسية كانت
 * بتشوف ملفاً كاملاً وتستبدل كل حاجة — وتمسح مرتجعات المندوبين والدفعات والطبقات والتحصيلات
 * واسم المحل. الواجهة بتبعت القايمة دي مع الاستيراد، والقاعدة بتحافظ على الجداول دي زي ما هي.
 */
export const IMPORT_OPTIONAL_TABLES = [
  'representatives', 'collections', 'returns', 'stockReceipts', 'representativeReturns',
  'payments', 'stockMovements', 'inventoryLayers', 'auditLogs',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses', 'customerSettlements'
] as const;

export function absentTablesInImportJson(json: string): string[] {
  try {
    const raw = JSON.parse(json);
    if (!raw || typeof raw !== 'object') return [];
    // 1.7.48 (A3): الغياب وحده يُبقي الجدول الحالي. قائمة فارغة صريحة [] تعني
    // «استبدل بفارغ» وتدور round-trip كما هي — الخلط بينهما كان يمنع تفريغ
    // جدول مقصودًا ويعيد بيانات حذفها صاحب النسخة.
    const absent: string[] = IMPORT_OPTIONAL_TABLES.filter((k) => (raw as any)[k] === undefined);
    if ((raw as any).settings === undefined) absent.push('settings');
    return absent;
  } catch { return []; }
}

/**
 * (ب-٢) قرار المالك ١٤ ديسمبر: التصدير لـJSON **ما بيصدّرش التكلفة** (سرّ المحل — قرار ١٢ ديسمبر)،
 * فاستيراد نسخة كان بيرجّع سطور بيع بتكلفة صفر أو مجهولة: ربح غلط وتكلفة مبيعات غلط لكل محل
 * بيرجّع نسخته. الحل: الاستيراد **يعيد حساب التكلفة من الطبقات** بنفس منطق FIFO المستخدم في
 * `addStockReceipt`/`addInvoice` — `reallocateProductFifo` نفسها، مفيش نسخة تانية من المنطق.
 * السطر اللي مش ممكن يتعرف (طبقة مجهولة/بلا مستند) **يفضل مجهولاً ومسمّى بالعدد**، مش صفراً.
 * التصدير ما اتغيّرش — مفيش تكلفة بتتسرّب.
 */
export function reallocateImportCosts(
  data: any,
  opts?: { rebuildStock?: boolean; rawProducts?: any[]; fullMode?: boolean }
): { data: any; fixedLines: number; unknownLines: number; rebuiltLayers?: number; warnings: string[] } {
  const invoicesIn = Array.isArray(data.invoices) ? data.invoices : [];
  const pids = Array.from(new Set<string>([
    ...((data.products || []).map((p: any) => String((p && p.id) || ''))),
    ...invoicesIn.flatMap((inv: any) => (Array.isArray(inv.items) ? inv.items : []).map((it: any) => String((it && it.productId) || '')))
  ].filter(Boolean)));
  let invoices = invoicesIn;
  let fixedLines = 0;
  let unknownLines = 0;
  // PDF16 (١/٢): نفس مصالحة المسار المتدفق، صنفاً صنفاً — الغايب يُملأ من
  // طبقاته/مستنداته، والصفر الصريح يُملأ بتحذير (غير الكامل)، والمخالف
  // الصريح يُسمّى ولا يُكتب فوقه. الغياب يُقرأ من الملف الخام (rawProducts)
  // لأن التحضير بيحوّله صفراً؛ وrebuildStock القديم معناه «الكل غايب».
  const rawByPid = new Map<string, any>((opts?.rawProducts || []).map((prod: any) => [String(prod?.id || ''), prod]));
  const existingLayersAll: any[] = Array.isArray(data.inventoryLayers) ? data.inventoryLayers : [];
  const rebuiltLayers: any[] = [];
  const filledStockByPid = new Map<string, number>();
  const filledAbsent: string[] = [];
  const filledZero: string[] = [];
  const mismatches: string[] = [];
  for (const pid of pids) {
    let realloc: any;
    try {
      realloc = reallocateProductFifo({
        productId: pid,
        invoices,
        receipts: data.stockReceipts || [],
        openingDocs: data.openingInventoryDocs || [],
        returns: liveReturns(data.returns || []),
        adjustments: data.openingInventoryAdjustments || [],
        repReturns: data.representativeReturns || [],
        layers: existingLayersAll
      });
    } catch { continue; }
    if (!realloc || !realloc.lineCosts) continue;
    {
      const qtyOf = (rows: any[], field = 'quantity') => (rows || []).reduce((sum: number, row: any) => sum
        + (Array.isArray(row?.items) ? row.items : [])
          .filter((it: any) => it && String(it.productId || '') === pid)
          .reduce((x: number, it: any) => x + (Number(it[field]) || 0), 0), 0);
      const openingQty = (data.openingInventoryDocs || [])
        .filter((d: any) => !d.status || d.status === 'approved')
        .reduce((sum: number, d: any) => sum + (Array.isArray(d.items) ? d.items : [])
          .filter((it: any) => it && String(it.productId || '') === pid)
          .reduce((x: number, it: any) => x + (Number(it.quantity) || 0), 0), 0);
      const net = Math.round((openingQty + qtyOf(data.stockReceipts || []) + qtyOf(liveReturns(data.returns || []))
        + qtyOf(data.openingInventoryAdjustments || [], 'deltaQuantity')
        - qtyOf(invoicesIn) - qtyOf(data.representativeReturns || [])) * 10000) / 10000;
      const ownLayers = existingLayersAll.filter((l: any) => String(l?.productId || '') === pid);
      const layerQty = Math.round(ownLayers.reduce((sum: number, l: any) => sum + (Number(l.quantity) || 0), 0) * 10000) / 10000;
      // ملاحظة قبل التسليم (٣٠ ديسمبر): بلا مستندات وبلا طبقات، الصافي صفر
      // مش دليل اختلاف — لا تحذير زيادة على صنف برصيد في ملف منقّح.
      const hasDocs = [invoicesIn, data.stockReceipts || [], data.openingInventoryDocs || [],
        liveReturns(data.returns || []), data.openingInventoryAdjustments || [], data.representativeReturns || []]
        .some((rows: any[]) => rows.some((row: any) => (Array.isArray(row?.items) ? row.items : [])
          .some((it: any) => it && String(it.productId || '') === pid)));
      const prod = (data.products || []).find((x: any) => String(x?.id || '') === pid);
      const rawProd = rawByPid.get(pid);
      const stockMissing = opts?.rebuildStock === true
        || (rawProd ? (rawProd.currentStock === undefined || rawProd.currentStock === null || rawProd.currentStock === '')
          : (!prod || prod.currentStock === undefined || prod.currentStock === null || prod.currentStock === ''));
      const expected = ownLayers.length ? layerQty : (hasDocs || stockMissing ? net : null);
      const source = ownLayers.length ? 'طبقاته' : 'صافي مستنداته';
      const stock = stockMissing ? null : Number((rawProd ?? prod)?.currentStock);
      const prodName = String(prod?.name || rawProd?.name || pid);
      let rebuild = false;
      if (prod && stockMissing && expected !== null) {
        filledStockByPid.set(pid, expected);
        filledAbsent.push(`«${prodName}» = ${expected} من ${source}`);
        rebuild = ownLayers.length === 0;
      } else if (prod && stock !== null && Number.isFinite(stock) && expected !== null && Math.abs(stock - expected) > 0.005) {
        if (stock === 0 && !opts?.fullMode) {
          filledStockByPid.set(pid, expected);
          filledZero.push(`«${prodName}» كان صفراً صريحاً وبقى ${expected} من ${source}`);
          rebuild = ownLayers.length === 0;
        } else {
          mismatches.push(`«${prodName}» رصيده في الملف ${stock} و${source} ${expected}`);
        }
      } else {
        rebuild = ownLayers.length === 0 && !opts?.fullMode;
      }
      if (rebuild && !opts?.fullMode) {
        for (const layer of realloc.layers || []) rebuiltLayers.push(layer);
      }
    }
    if (!opts?.fullMode) {
      invoices = invoices.map((inv: any) => {
        if (!(Array.isArray(inv.items) ? inv.items : []).some((it: any) => it && it.productId === pid)) return inv;
        const items = inv.items.map((it: any, idx: number) => {
          if (!it || it.productId !== pid) return it;
          const lc = realloc.lineCosts.get(`${inv.id}#${idx}`);
          if (!lc) return it;
          const { stockShortfall: _sh, costEstimated: _ce, unknownQty: _uq, ...rest } = it;
          // XLSX33-12: تكلفة وقت البيع المختومة في الملف لا تُعاد كتابتها.
          const preservedCost = it.costAtSale !== null && it.costAtSale !== undefined
            && String(it.costAtSale).trim() !== '' && Number.isFinite(Number(it.costAtSale))
            ? Number(it.costAtSale) : null;
          const partial = preservedCost === null && Number(lc.stockShortfall || 0) > 0.000001;
          const isUnknown = preservedCost !== null
            ? (it.costUnknown === true || !(preservedCost > 0))
            : (lc.costUnknown === true || partial);
          if (isUnknown) { unknownLines += 1; } else { fixedLines += 1; }
          return {
            ...rest,
            costAtSale: preservedCost !== null ? preservedCost : lc.costAtSale,
            ...(isUnknown ? { costUnknown: true } : { costUnknown: undefined }),
            ...(partial ? { costEstimated: true, unknownQty: lc.stockShortfall } : { costEstimated: undefined }),
            ...(partial ? { stockShortfall: lc.stockShortfall } : {}),
            consumedLayers: Array.isArray(it.consumedLayers) && it.consumedLayers.length
              ? it.consumedLayers : lc.consumedLayers
          };
        });
        return { ...inv, items };
      });
    }
  }
  const namedList = (rows: string[]) => rows.slice(0, 8).join('، ') + (rows.length > 8 ? ` و${rows.length - 8} غيرها` : '');
  const warnings: string[] = [];
  if (filledAbsent.length) warnings.push(`أرصدة أصناف كانت غايبة من الملف واتملت (${filledAbsent.length}): ${namedList(filledAbsent)}.`);
  if (filledZero.length) warnings.push(`أرصدة أصناف كانت صفراً صريحاً ومستنداتها/طبقاتها تقول غير صفر، فاتملت (${filledZero.length}): ${namedList(filledZero)}. راجعها لو الصفر كان مقصوداً.`);
  if (mismatches.length) warnings.push(`أرصدة أصناف صريحة في الملف تخالف طبقاتها/مستنداتها ولم تُكتب فوقها (${mismatches.length}): ${namedList(mismatches)}. الرصيد الصريح فضل كما هو — راجع الفرق قبل الاعتماد على تقييم المخزون.`);
  if (rebuiltLayers.length || filledStockByPid.size) {
    const maxSeq = existingLayersAll.reduce((m: number, l: any) => Math.max(m, Number(l.seq) || 0), 0);
    const layers = [...existingLayersAll, ...rebuiltLayers.map((layer: any, idx: number) => ({ ...layer, seq: maxSeq + idx + 1 }))];
    const products = (data.products || []).map((prod: any) => filledStockByPid.has(String(prod?.id || ''))
      ? { ...prod, currentStock: filledStockByPid.get(String(prod.id)) } : prod);
    return { data: { ...data, invoices, inventoryLayers: layers, products }, fixedLines, unknownLines, rebuiltLayers: rebuiltLayers.length, warnings };
  }
  return { data: { ...data, invoices }, fixedLines, unknownLines, warnings };
}

export async function importFromJSONAsync(json: string): Promise<{ success: boolean; message: string; warnings?: string[]; summary?: any }> {
  if (typeof json === 'string' && json.length > WEB_JSON_MAX_BYTES) {
    return {
      success: false,
      message: isElectron()
        ? 'ملف JSON أكبر من 32 ميجا — لا يُستورد كنص في الذاكرة. استخدم زر «استيراد JSON» في الإعدادات: يقرأ الملف بالتدفق من القرص وبلا سقف عملي.'
        : 'ملف JSON أكبر من 32 ميجا — مسار المتصفح بيحمله كله في الذاكرة فمش آمن. استخدم نسخة سطح المكتب: الاستيراد هناك بالتدفق من مسار الملف وبلا سقف عملي.'
    };
  }
  try {
    const raw = JSON.parse(json);
    const check = validateImportedJsonShape(raw);
    if (!check.ok) {
      return { success: false, message: check.error || 'ملف غير صالح' };
    }
    const absentFromFile = absentTablesInImportJson(json);
    if (absentFromFile.includes('settings')) {
      // A4: غياب الإعدادات يُبقي هوية المحل وشعاره الحاليين — في Electron
      // وفي مسار الويب على السواء، لا اسم فارغ يمسح الهوية بصمت.
      if (isElectron() && (window as any).electronAPI?.dbLoad) {
        const current = await (window as any).electronAPI.dbLoad();
        if (current?.success && current.data?.settings) raw.settings = current.data.settings;
      } else {
        const current = memoryCache || loadData();
        if (current?.settings) raw.settings = current.settings;
      }
    }
    const incoming = normalizeData(raw);
    const summary = {
      customers: incoming.customers?.length || 0,
      products: incoming.products?.length || 0,
      invoices: incoming.invoices?.length || 0,
      representatives: incoming.representatives?.length || 0
    };
    if (isElectron() && (window as any).electronAPI?.dbImportJson) {
      // (ب-٢): تحضير بلا كتابة ⇒ إعادة تخصيص التكلفة في الذاكرة ⇒ **حفظة واحدة**.
      // لو المسار الجديد مش متاح (عملية رئيسية أقدم) بنكمّل بالمسار القديم زي ما هو.
      let payload: any = incoming;
      // D1: الملف الكامل يُرسل حرفيًا كما هو — بصمته تُصادق على بايتاته هو، لا على
      // حمولة أعيد بناؤها في الواجهة (كانت digest تُحذف فتُرفض النسخة السليمة كمعبث بها).
      let payloadJson: string | null = null;
      let importOpts: any = undefined;
      let costNote: string | null = null;
      let prepareWarnings: string[] = [];
      if (typeof (window as any).electronAPI?.dbPrepareImportJson === 'function') {
        const prep = await (window as any).electronAPI.dbPrepareImportJson(json, absentFromFile);
        if (prep && prep.success === false) {
          return { success: false, message: prep.message || 'فشل تحضير البيانات المستوردة' };
        }
        if (prep && prep.success && prep.data) {
          // PC-001 (١٥ ديسمبر): الملف اللي مش جايبه طبقات كان بيعدّي على إعادة
          // التخصيص بطبقات فاضية. الجداول **الغايبة فقط** بتتكمّل من القاعدة الحية
          // **لحساب التكلفة بس** — أما [] الصريحة فهي تفريغ مقصود (A3) والتكلفة
          // تفضل مجهولة بصدق بدل استعارة طبقات حذفها صاحب النسخة.
          let reallocInput = prep.data;
          const emptyOrAbsent = (key: string) => absentFromFile.includes(key);
          const needsLive = ['inventoryLayers', 'stockReceipts', 'openingInventoryDocs', 'representativeReturns', 'returns']
            .some((key) => emptyOrAbsent(key));
          if (needsLive && typeof (window as any).electronAPI?.dbLoad === 'function') {
            try {
              const live = await (window as any).electronAPI.dbLoad();
              if (live && live.success && live.data) {
                reallocInput = { ...prep.data };
                for (const key of ['inventoryLayers', 'stockReceipts', 'openingInventoryDocs', 'representativeReturns', 'returns', 'openingInventoryAdjustments']) {
                  if (emptyOrAbsent(key)) (reallocInput as any)[key] = (live.data as any)[key] || [];
                }
              }
            } catch { /* لو القراءة الحية فشلت، نكمّل بالحمولة زي ما هي */ }
          }
          const isFullFile = raw?.exportMeta?.mode === 'full';
          let reallocStats: any = { fixedLines: 0, unknownLines: 0 };
          if (isFullFile) {
            // التحضير صادق على بصمة الملف الأصلي؛ الحفظ يأخذ الملف نفسه حرفيًا
            // (ترخيص/جداول خام/تفضيلات/هاش كما هي) فتطابق البصمة في القاعدة.
            payloadJson = json;
            payload = prep.data;
          } else {
            const re = reallocateImportCosts(reallocInput, { rawProducts: Array.isArray(raw?.products) ? raw.products : [] });
            // اللي بيتحسب هو **سطور الفواتير** بس — الجداول اللي جت من القاعدة الحية للحساب
            // ما بترجعش للحمولة، فما تتكتبش على القرص من مسار الاستيراد.
            // استثناء EC: طبقات/أرصدة اتبنت من مستندات الملف نفسه ترجع للحمولة.
            re.data = { ...prep.data, invoices: re.data.invoices,
              ...(re.rebuiltLayers !== undefined ? { inventoryLayers: re.data.inventoryLayers, products: re.data.products } : {}) };
            payload = re.data;
            // الحمولة المعاد بناؤها داخلية: الملف الأصلي صودق على بصمته في التحضير،
            // فلا تُعاد مصادقتها كبصمة ملف (إعادة التخصيص غيّرت سطورها قصدًا).
            if (raw?.exportMeta?.mode === 'sanitized') importOpts = { preparedInternal: true };
            reallocStats = re;
          }
          const re = reallocStats;
          prepareWarnings = Array.isArray(prep.warnings) ? prep.warnings : [];
          costNote = re.fixedLines + re.unknownLines > 0
            ? `اتحسبت التكلفة من طبقات المخزون (الملف مش نسخة احتياطية كاملة): ${re.fixedLines} سطر`
              + (re.unknownLines > 0 ? ` · و${re.unknownLines} سطر فضل «تكلفة غير معروفة» (مستبعد من الربح المؤكد)` : '')
              + (re.rebuiltLayers !== undefined ? ` · والمخزون اتبنى من مستندات الملف (${re.rebuiltLayers} طبقة متبقية) بدل صفر` : '')
            : null;
        }
      }
      let res = await (window as any).electronAPI.dbImportJson(payloadJson ?? JSON.stringify(payload), absentFromFile, importOpts);
      // U02/U11/U12: تحذير مسمّى قبل الكتابة — التأكيد من صاحب المحل ثم إعادة النداء بالأعلام.
      if (res && res.needsImportConfirmation) {
        if (!appConfirm(res.message || res.error || 'أكمل الاستيراد؟')) {
          return { success: false, message: 'اتلغى الاستيراد قبل أي كتابة — بياناتك كما هي.' };
        }
        res = await (window as any).electronAPI.dbImportJson(payloadJson ?? JSON.stringify(payload), absentFromFile, {
          ...(importOpts || {}), sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true
        });
      }
      if (res && res.success === false) {
        return { success: false, message: res.message || 'فشل حفظ البيانات المستوردة' };
      }
      const reload = await (window as any).electronAPI.dbLoad();
      if (reload?.success && reload.data) {
        setRestoredDataInMemory(reload.data);
      } else {
        setRestoredDataInMemory(incoming);
      }
      // M2: الملف الكامل يحمل كلمة سر الأرباح ويطبّقها؛ المنقّح/القديم قد لا يحملها.
      // المحل كان بيتعيّن عليه من جديد بلا أي تنبيه، فيفتكر إن كلمة السر اتلغت أو إن حد دخل على
      // الأرباح. التنبيه صريح وبيسمّي الإجراء: عيّن كلمة سر جديدة الآن.
      const importedSettings = (reload?.success && reload.data && reload.data.settings) || (incoming && (incoming as any).settings) || {};
      const importedHasPassword = !!(importedSettings && (importedSettings.hasProfitPassword
        || String(importedSettings.profitPassword || '').trim()
        || String(importedSettings.settingsPasswordHash || '').trim()));
      const passwordNotice = importedHasPassword ? null
        : 'النسخة المستوردة مفيهاش كلمة سر أرباح (ملف منقّح/قديم). عيّن كلمة سر جديدة الآن من صفحة الأرباح.';
      return {
        success: true,
        message: 'تم الاستيراد بنجاح',
        warnings: [
          ...(passwordNotice ? [passwordNotice] : []),
          ...(costNote ? [costNote] : []),
          ...prepareWarnings,
          ...(Array.isArray(res?.warnings) ? res.warnings : [])
        ],
        summary: res?.summary || summary
      };
    }
    // PDF16 (١/٢/٧): مسار المتصفح بنفس مصالحة الرصيد وتحذيرات البنود الفارغة،
    // مش استيراد صامت بمخزون صفر.
    const webRe = reallocateImportCosts(
      { ...raw, settings: incoming.settings },
      { rawProducts: Array.isArray(raw?.products) ? raw.products : [], fullMode: raw?.exportMeta?.mode === 'full' }
    );
    const webData = normalizeData(webRe.data);
    const emptyItemsWarnings: string[] = [];
    {
      const tables: Array<[string, string]> = [
        ['invoices', 'فواتير'], ['returns', 'مرتجعات'], ['stockReceipts', 'استلامات'],
        ['representativeReturns', 'مرتجعات مندوبين'], ['openingInventoryDocs', 'بضاعة أول المدة']
      ];
      const hits: string[] = [];
      for (const [key, label] of tables) {
        if (!Array.isArray(raw[key])) continue;
        for (const row of raw[key]) {
          const total = Number(row?.total ?? row?.totalValue ?? row?.totalValuedAmount);
          if ((!Array.isArray(row?.items) || row.items.length === 0) && Number.isFinite(total) && Math.abs(total) > 0.005) {
            hits.push(`${label} ${String(row.number || row.docNumber || row.id || '')} بإجمالي ${total}`);
          }
        }
      }
      if (hits.length) {
        emptyItemsWarnings.push(`الملف فيه ${hits.length} مستند إجماليه غير صفر وبنوده غايبة أو فارغة — ${hits.slice(0, 8).join('، ')}${hits.length > 8 ? ` و${hits.length - 8} غيرها` : ''}. هتتستورد بإجماليها، لكن تكلفتها وربحها «غير معروف» ومستبعدة من الربح المؤكد لحد ما بنودها تتسجل.`);
      }
    }
    memoryCache = webData;
    try {
      writeLocalMirror(webData);
    } catch { /* ignore quota */ }
    return { success: true, message: 'تم الاستيراد بنجاح', warnings: [...webRe.warnings, ...emptyItemsWarnings], summary };
  } catch (e: any) {
    return { success: false, message: e.message || 'خطأ في قراءة الملف' };
  }
}

export const TRIAL_PERIOD_DAYS = 30;

function parseDateMs(raw?: string): number {
  if (!raw) return Date.now();
  // يدعم صيغة ISO وصيغة SQLite datetime('now') مثل '2026-12-07 12:00:00'
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw.trim())
    ? raw.trim().replace(' ', 'T') + 'Z'
    : raw;
  const ms = new Date(normalized).getTime();
  return Number.isFinite(ms) ? ms : Date.now();
}

// AG-P1-ص10: عدّاد التجربة كان يُحسب من trialStart إلى ساعة الجهاز، فإرجاع الساعة إلى الوراء يُعيد
// الأيام (ومن انتهت تجربته يعمل من جديد). العلامة هنا هي **أعلى ساعة رآها هذا الملف الشخصي**، فلا ينقص
// الزمن المنقضي أبداً. لا عمود ولا ترحيل: مفتاح في التخزين القائم نفسه.
const TRIAL_HIGH_WATER_KEY = 'agri-trial-high-water-ms';

/**
 * أعلى لحظة رآها هذا الملف الشخصي (بالمللي). تُقرأ من التخزين القائم وتُرفع عند كل نداء.
 * لو غابت العلامة — ملف شخصي جديد، تخزين مُفرَّغ، أو نسخة احتياطية من بناء أقدم — فالمرجع هو ساعة
 * الجهاز نفسها: لا أيام تُمنح، ولا أيام تُسحب؛ والثمن أن إرجاع الساعة **قبل أول قراءة** على ذلك الملف
 * الشخصي قد يُعيد الأيام مرة واحدة، قبل أن تُكتب العلامة.
 */
function trialHighWaterMs(now: number): number {
  try {
    const raw = localStorage.getItem(TRIAL_HIGH_WATER_KEY);
    const seen = raw ? Number(raw) : NaN;
    // علامة الجهاز من القاعدة بتشارك مع العلامة المحلية: ملف شخصي جديد مفيهوش علامة محلية
    // كان بياخد "الآن" وترجيع الساعة كان بيقدر يرجع أيام.
    const best = Math.max(now, Number.isFinite(seen) ? seen : now, dbTrialHighWaterMs != null ? dbTrialHighWaterMs : now);
    if (best !== seen) localStorage.setItem(TRIAL_HIGH_WATER_KEY, String(best));
    return best;
  } catch {
    return now;
  }
}

export function getTrialDaysLeft(): number {
  const data = memoryCache || loadData();
  if (data.license?.activated) {
    if (isPermanentLicenseType(data.license.type) || isLegacyFullPermanent(data.license.type, data.license.state)) return 999; // دائم
    // نوع محدود المدة بلا تاريخ نهاية مقروء = مش سارية، مش 999 (حكم 11 ديسمبر).
    const expiresAt = data.license.expiresAt ? new Date(data.license.expiresAt).getTime() : NaN;
    if (!Number.isFinite(expiresAt)) return 0;
    const ms = expiresAt - Date.now();
    if (ms <= 0) return 0; // منتهي
    return Math.max(1, Math.ceil(ms / (1000 * 60 * 60 * 24)));
  }
  const start = parseDateMs(data.trialStart);
  const elapsed = Math.max(0, trialHighWaterMs(Date.now()) - start);
  const left = TRIAL_PERIOD_DAYS - Math.floor(elapsed / (1000 * 60 * 60 * 24));
  return Math.max(0, left);
}

/**
 * النوع القديم 'full' (حكم المالك 13:20): دائم **بس** لما آلة الحالة تقول `valid` — يعني كود الصف
 * اتحقق للجهاز ده. الاسم لوحده ما بيديش ترخيص، و`full` بلا كود يفضل `unknown` في المحرّك.
 * من غير السطر ده المحرّك يقول ساري والواجهة تقفل الشاشة على عميل دافع (مقاس).
 */
function isLegacyFullPermanent(type: string | undefined, state: string | undefined): boolean {
  // A4: 'lifetime' القديم زي 'full' — دائم بس لما آلة الحالة تقول valid (كود متحقق للجهاز).
  const t = String(type || '').trim().toLowerCase();
  return (t === 'full' || t === 'lifetime') && state === 'valid';
}

export function isLicenseValid(): boolean {
  const data = memoryCache || loadData();
  // ١١ ديسمبر (تحقق مستقل): الشاشة كانت بتحكم من **صف الترخيص لوحده**، فتقول «مفعّل» والبرنامج
  // رافض يحفظ (الحالة expired / canWrite=false). الحالة المحسوبة هي الحكم، مش الصف: لو الرد
  // قال `state` أو `canWrite`، بيحكموا هما. غيابهم (بيانات قديمة/شاشة بلا رد) بيرجّعنا للصف
  // زي الأول — ما بنكسرش حالة قايمة.
  const lic: any = data.license || {};
  if (lic.state && String(lic.state) !== 'valid') return false;
  if (lic.canWrite === false) return false;
  if (data.license?.activated) {
    // حكم المالك (11 ديسمبر): PERM وحدها سارية بلا تاريخ. أي نوع تاني (yearly / temporary /
    // monthly / full / مجهول) لازم تاريخ نهاية في المستقبل، وإلا مش سارية — والمنتهي مش سارية.
    if (isPermanentLicenseType(data.license.type) || isLegacyFullPermanent(data.license.type, data.license.state)) return true;
    const expiresAt = data.license.expiresAt ? new Date(data.license.expiresAt).getTime() : NaN;
    return Number.isFinite(expiresAt) && expiresAt > Date.now();
  }
  return getTrialDaysLeft() > 0;
}

export function getStorageMode(): 'sqlite' | 'localStorage' {
  return isElectron() ? 'sqlite' : 'localStorage';
}

/** R-001: معاينة استيراد قبل التنفيذ — أعداد ما سيُستبدل وما سيُبقى لكل قسم. */
export function importPreview(json: string, current: any): Array<{ table: string; incoming: number | null; current: number; action: 'replace' | 'keep' }> {
  let raw: any = {};
  try { raw = JSON.parse(json); } catch { raw = {}; }
  const absent = new Set(absentTablesInImportJson(json));
  const tables = ['customers', 'representatives', 'products', 'invoices', 'collections', 'customerSettlements', 'returns', 'stockReceipts', 'representativeReturns', 'payments', 'stockMovements', 'inventoryLayers', 'auditLogs', 'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses'];
  return tables.map((table) => ({
    table,
    incoming: Array.isArray(raw?.[table]) ? raw[table].length : null,
    current: Array.isArray(current?.[table]) ? current[table].length : 0,
    action: absent.has(table) ? 'keep' as const : 'replace' as const
  }));
}
