import { prepareImportedData, type ImportDateReport } from '../lib/importDates';
import type {
  Customer, Representative, Product, Invoice, Collection, Return,
  StockReceipt, Payment, StockMovement, RepresentativeReturn,
  CompanySettings, LicenseInfo, AuditLog, InventoryLayer,
  OpeningInventoryDocument, OpeningInventoryAdjustment, Expense, CustomerSettlement
} from '../types';
import { generateId } from '../lib/utils';
import { reallocateProductFifo, mergeReallocatedLineCost, isOpeningDocApproved } from '../lib/accounting';
import { liveReturns } from '../lib/returnCancel';
import { repairLayerData } from '../lib/layerRepair';
import { appConfirm } from '../lib/dialogs';
import { registerFlush } from '../lib/flushGate';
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
  /** نسخة/نافذة تانية حفظت بعد تحميل الشاشة دي — الحفظ اترفض ولم يُكتب شيء. */
  staleRevision?: boolean;
  /** رقم مراجعة القرص بعد الحفظ الناجح — الشاشة تتبناه فلا تعتمد على استثناء نفس الكاتب. */
  writeRevision?: number;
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
    // التدقيق وحده append-only: غيابه من الشاشة (نافذة 500) ليس حذفًا أبدًا.
    // حركات المخزون: خط الأساس هو نافذة التحميل نفسها، فغياب حركة كانت فيه
    // حذف صريح من المتجر (تعديل/حذف مرتجع يستبدل حركاته) — كان يُبتلع هنا
    // فتبقى الحركة القديمة والجديدة معًا لمستند واحد (مرتجع 4←2: حركتان).
    // القاعدة تتحقق أن كل حركة محذوفة تخص مستندًا ملموسًا في نفس الحفظ.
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

function asReplaceSnapshot(data: AppData): AppData & { __replaceTables: string[]; __writerId?: string; __loadRevision?: number } {
  // AG-P2-M10: هوية كاتب مستقلة لكل نافذة/سياق. بها تفرّق القاعدة بين «نفس الشاشة بتحفظ تاني»
  // و«شاشة تانية محمّلة من قبل تعديل أحدث» — الرمز نفسه بيتبعت مع كل حفظ.
  // رقم المراجعة يسافر في الحفظ الكامل كما في التفاضلي: غيابه هنا كان بابًا
  // خلفيًا تكتب منه نسخة قديمة فوق الأحدث بلا إشعار.
  return { ...data, __replaceTables: [...REPLACEABLE_TABLES], __writerId: WRITER_ID, __loadRevision: (data as any).__loadRevision };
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
          ...(res.staleRevision ? { staleRevision: true } : {}),
          ...(res.needsDestructiveConfirmation
            ? { needsDestructiveConfirmation: true, removal: (res.removal && typeof res.removal === 'object') ? res.removal : {} }
            : {})
        }, genAtStart);
      } else {
        if (saveErrorListener) saveErrorListener(null);
        // تبنّي رقم مراجعة القرص الجديد: الحفظ الجاي بيقارن برقم محدّث،
        // فأي كتابة من نسخة تانية بعده تترفض مسمّاة بدل ما تعدّي باستثناء الكاتب.
        if (Number.isFinite(Number(res?.writeRevision))) (snapshot as any).__loadRevision = Number(res.writeRevision);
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
          ...(Number.isFinite(Number(res?.writeRevision)) ? { writeRevision: Number(res.writeRevision) } : {}),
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

registerFlush(() => flushToSqlite());

/** Force immediate SQLite flush and verify transactional result */
export async function flushToSqlite(explicitData?: AppData): Promise<{ success: boolean; error?: string; drained?: boolean; safeMode?: boolean }> {
  if (isElectron() && sqliteLoadState !== 'ready') {
    const notReady = { success: false, drained: false, error: sqliteLoadError || 'قاعدة البيانات غير جاهزة للحفظ' };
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
  // الوضع الآمن: الشاشات فارغة عمداً والقاعدة نفسها مصدر التصدير/النسخ/
  // الأرشفة. كتابة الحمولة الفارغة مرفوضة في القاعدة بحق، فباب النجاة
  // (نسخة/تصدير/أرشفة من القاعدة) كان يُرفض عند المزامنة قبل أن يبدأ.
  // المزامنة هنا لا كتابة لها: نجاحها = الطابور فرغ ولا تغيير معلّق يختلف
  // عن حالة الوضع الآمن المحمّلة. أي تغيير معلّق مختلف يُرفض مسمّى —
  // الحفظ مقفول، فلا يُدّعى أنه وصل القاعدة. الحفظ الصريح (explicitData)
  // محاولة كتابة حقيقية ويبقى على رفض القاعدة كما هو.
  if (!explicitData && (memoryCache as any)?.safeMode) {
    if (pendingCache && pendingCache !== memoryCache) {
      const err = 'البرنامج في الوضع الآمن وفيه تغيير معلّق لم يُحفظ — الحفظ مقفول في الوضع الآمن، فالتغيير ده مش في قاعدة البيانات.';
      if (saveErrorListener) saveErrorListener(err);
      settlePendingSave({ success: false, error: err });
      return { success: false, error: err, drained, safeMode: true };
    }
    if (drained) { try { clearUnsavedMarker(); } catch { /* ignore */ } }
    settlePendingSave({ success: true });
    return { success: true, drained, safeMode: true };
  }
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
      settlePendingSave({ success: false, error: err, ...(res.staleRevision ? { staleRevision: true } : {}) });
      return { success: false, error: err, drained, safeMode: res.safeMode === true };
    }
    if (saveErrorListener) saveErrorListener(null);
    if (Number.isFinite(Number(res?.writeRevision))) (flushPayload as any).__loadRevision = Number(res.writeRevision);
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
    return { success: false, error: err, drained };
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

// صنف الأسماء السرية نفسه في electron/db.cjs (isSecretNamedKey) — مسار
// الواجهة الاحتياطي لا يستورد cjs، فالمنطق مكرر هنا حرفيًا بمعناه:
// pin/seed في أي موضع إلا سماح بريء، code بسياق تفعيل/إقران/تحقق،
// وauth/authorization/jwt/keystore قائمة بذاتها. أي تعديل هناك يُنقل هنا.
const SECRET_KEY_ALLOWLIST = new Set([
  'author', 'authorname', 'authorid', 'authorphone', 'authority',
  'authenticity', 'secretary', 'secretaryname', 'secretaryphone',
  'secretarial', 'seedvariety', 'seedvarieties', 'seedtype', 'seedname',
  'seedquantity', 'seedstock', 'seedunit', 'seedcategory', 'seedsupplier',
  'seedcompany', 'pinlocation', 'locationpin', 'mappin', 'pinlatitude',
  'pinlongitude', 'pincoordinate', 'pincoordinates', 'publickey',
  'publickeyid', 'publickeyfingerprint', 'peerpublickey', 'publickeypem',
  'peerpublickeypem', 'shipping', 'seedling', 'seedlings', 'linseed',
  'cottonseed', 'flaxseed', 'rapeseed', 'sunflowerseed', 'spin', 'pinned',
  'spin', 'pinned', 'pinning', 'fingerprintreader',
  'fingerprintreaders', 'fingerprintscanner', 'fingerprintscanners',
  'fingerprintsensor', 'fingerprintsensors', 'fingerprintrecognition',
  'fingerprintlock', 'fingerprintmodule',
  'costunknown', 'costknownzero', 'costestimated', 'unknowncostcount',
  'pagemargin', 'marginnote', 'marginnotes', 'marginoferror',
  'gainweight', 'weightgain', 'markuplanguage', 'tradename',
  'dealername', 'distributorname', 'factoryname', 'importdate',
  'exchangerate', 'interestrate', 'taxrate', 'incometax',
  'incomestatement', 'incometaxes', 'incomestatements',
  'pagemargins', 'gainweights', 'weightgains', 'markuplanguages',
  'tradenames', 'dealernames', 'distributornames', 'factorynames',
  'importdates',
  'surplusstock', 'surplusstocks', 'surplusquantity',
  'surplusquantities', 'cropyield', 'cropyields', 'yieldquantity',
  'commissionmeeting', 'commissioncommittee', 'markoncalendar',
  'surplusinventory', 'surplusinventories', 'surplusitem',
  'surplusitems', 'surplusstockcount', 'surplusstockcounts',
  'markonwall', 'markonwalls', 'markoncalendars',
  'bottomlinepage', 'bottomlinepages', 'schoolincome',
  'schoolincomes', 'incomeschool',
  'fingerprintpainting', 'fingerprintpaintings', 'fingerprintart',
  'fingerprintartwork', 'fingerprintartworks', 'fingerprintartist',
  'fingerprintartists', 'commissioner', 'commissioners',
  'commissioning', 'commissioned', 'decommission', 'decommissions',
  'decommissioning', 'decommissioned', 'salaryman',
  'bonustrack', 'bonustracks'
]);

// طيّ يونيكود جذري قبل الحكم (مرآتان): رياضي/محاط/مربّع/كامل العرض
// عبر NFKC، وسالب محاط ومؤشرات إقليمية بمداها، ومثيلات سيريلية/
// يونانية/حروف صغيرة معدّلة بخريطتها — فلا يفلت عنوان بتغيير رسمه
// وحده (𝐩𝐫𝐨𝐟𝐢𝐭/ⓟⓡⓞⓕⓘⓣ/🅟🅡🅞🅕🅘🅣/сost/pрofit/рrofit/
// ⲣrofit/prօfit/Ꭼarning/prófit/p\u0301rofit/ᶜost/🅿rofit):
// أرمني/قبطي/شيروكي/IPA/علامات تشكيل مركّبة/مربّع سالب كلها تُطوى.
const SANITIZED_HOMOGLYPH: Record<string, string> = {
  '\u0430': 'a', '\u0435': 'e', '\u043E': 'o', '\u0440': 'p',
  '\u0441': 'c', '\u0443': 'y', '\u0445': 'x', '\u043A': 'k',
  '\u043C': 'm', '\u043D': 'h', '\u0442': 't', '\u0432': 'b',
  '\u0456': 'i', '\u0458': 'j', '\u0455': 's', '\u04BB': 'h',
  '\u0410': 'A', '\u0412': 'B', '\u0415': 'E', '\u041A': 'K',
  '\u041C': 'M', '\u041D': 'H', '\u041E': 'O', '\u0420': 'P',
  '\u0421': 'C', '\u0422': 'T', '\u0425': 'X', '\u0406': 'I',
  '\u0408': 'J', '\u0405': 'S',
  '\u03B1': 'a', '\u03B5': 'e', '\u03BF': 'o', '\u03C1': 'p',
  '\u03C4': 't', '\u03C5': 'u', '\u03C7': 'x', '\u03BD': 'v',
  '\u03B9': 'i', '\u03BA': 'k', '\u03C9': 'w',
  '\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0397': 'H',
  '\u0399': 'I', '\u039A': 'K', '\u039C': 'M', '\u039D': 'N',
  '\u039F': 'O', '\u03A1': 'P', '\u03A4': 'T', '\u03A7': 'X',
  '\u0396': 'Z',
  '\u1D00': 'a', '\u0299': 'b', '\u1D04': 'c', '\u1D05': 'd',
  '\u1D07': 'e', '\uA730': 'f', '\u0262': 'g', '\u029C': 'h',
  '\u026A': 'i', '\u1D0A': 'j', '\u1D0B': 'k', '\u029F': 'l',
  '\u1D0D': 'm', '\u0274': 'n', '\u1D0F': 'o', '\u1D18': 'p',
  '\uA7AF': 'q', '\u0280': 'r', '\uA731': 's', '\u1D1B': 't',
  '\u1D1C': 'u', '\u1D20': 'v', '\u1D21': 'w', '\u028F': 'y',
  '\u1D22': 'z',
  '\u1D43': 'a', '\u1D47': 'b', '\u1D9C': 'c', '\u1D48': 'd',
  '\u1D49': 'e', '\u1DA0': 'f', '\u1D4D': 'g', '\u02B0': 'h',
  '\u2071': 'i', '\u02B2': 'j', '\u1D4F': 'k', '\u02E1': 'l',
  '\u1D50': 'm', '\u207F': 'n', '\u1D52': 'o', '\u1D56': 'p',
  '\u02B3': 'r', '\u02E2': 's', '\u1D57': 't', '\u1D58': 'u',
  '\u1D5B': 'v', '\u02B7': 'w', '\u02E3': 'x', '\u02B8': 'y',
  '\u1DBB': 'z',
  '\u00C6': 'AE',   '\u00D0': 'D',   '\u00D8': 'O',   '\u00DE': 'P',
  '\u00DF': 'ss',   '\u00E6': 'ae',   '\u00F0': 'd',   '\u00F8': 'o',
  '\u00FE': 'p',   '\u0110': 'D',   '\u0111': 'd',   '\u0126': 'H',
  '\u0127': 'h',   '\u0131': 'i',   '\u0141': 'L',   '\u0142': 'l',
  '\u014A': 'N',   '\u014B': 'n',   '\u0152': 'OE',   '\u0153': 'oe',
  '\u017F': 's',   '\u0180': 'b',   '\u0181': 'B',   '\u0183': 'b',
  '\u0186': 'O',   '\u0187': 'C',   '\u0188': 'c',   '\u0189': 'D',
  '\u018A': 'D',   '\u018C': 'd',   '\u018E': 'E',   '\u018F': 'E',
  '\u0190': 'E',   '\u0191': 'F',   '\u0192': 'f',   '\u0193': 'G',
  '\u0194': 'Y',   '\u0196': 'I',   '\u0197': 'I',   '\u0198': 'K',
  '\u0199': 'k',   '\u019A': 'l',   '\u019C': 'M',   '\u019D': 'N',
  '\u019E': 'n',   '\u019F': 'O',   '\u01A0': 'O',   '\u01A1': 'o',
  '\u01A4': 'P',   '\u01A5': 'p',   '\u01A7': 'S',   '\u01A8': 's',
  '\u01A9': 'S',   '\u01AB': 't',   '\u01AC': 'T',   '\u01AD': 't',
  '\u01AE': 'T',   '\u01AF': 'U',   '\u01B0': 'u',   '\u01B1': 'U',
  '\u01B2': 'V',   '\u01B3': 'Y',   '\u01B4': 'y',   '\u01B5': 'Z',
  '\u01B6': 'z',   '\u01B7': 'Z',   '\u01BC': 'P',   '\u01BD': 'p',
  '\u01BE': 'p',   '\u01BF': 'p',   '\u01C4': 'D',   '\u01C5': 'D',
  '\u01C6': 'd',   '\u01C7': 'L',   '\u01C8': 'L',   '\u01C9': 'l',
  '\u01CA': 'N',   '\u01CB': 'N',   '\u01CC': 'n',   '\u01DD': 'e',
  '\u01DE': 'A',   '\u01E2': 'AE',   '\u01E3': 'ae',   '\u01E4': 'G',
  '\u01E6': 'G',   '\u01E8': 'K',   '\u01EA': 'O',   '\u01EC': 'O',
  '\u01EE': 'Z',   '\u01F0': 'j',   '\u01F1': 'D',   '\u01F2': 'D',
  '\u01F3': 'd',   '\u01F4': 'G',   '\u01F5': 'g',   '\u01F6': 'H',
  '\u01F7': 'P',   '\u01F8': 'N',   '\u01F9': 'n',   '\u01FA': 'A',
  '\u01FB': 'a',   '\u01FC': 'AE',   '\u01FD': 'ae',   '\u01FE': 'O',
  '\u01FF': 'o',   '\u0200': 'A',   '\u0202': 'A',   '\u0204': 'E',
  '\u0206': 'E',   '\u0208': 'I',   '\u020A': 'I',   '\u020C': 'O',
  '\u020E': 'O',   '\u0210': 'R',   '\u0212': 'R',   '\u0214': 'U',
  '\u0216': 'U',   '\u0218': 'S',   '\u0219': 's',   '\u021A': 'T',
  '\u021B': 't',   '\u021E': 'H',   '\u021F': 'h',   '\u0220': 'N',
  '\u0221': 'd',   '\u0222': 'OU',   '\u0223': 'ou',   '\u0224': 'Z',
  '\u0225': 'z',   '\u0226': 'A',   '\u0227': 'a',   '\u0228': 'E',
  '\u0229': 'e',   '\u022A': 'O',   '\u022B': 'o',   '\u022C': 'O',
  '\u022D': 'o',   '\u022E': 'O',   '\u022F': 'o',   '\u0230': 'O',
  '\u0231': 'o',   '\u0232': 'Y',   '\u0233': 'y',   '\u0234': 'l',
  '\u0235': 'n',   '\u0236': 't',   '\u0237': 'j',   '\u0238': 'db',
  '\u0239': 'qp',   '\u023A': 'A',   '\u023B': 'C',   '\u023C': 'c',
  '\u023D': 'L',   '\u023E': 'T',   '\u023F': 's',   '\u0240': 'z',
  '\u0243': 'B',   '\u0244': 'U',   '\u0245': 'V',   '\u0246': 'E',
  '\u0247': 'e',   '\u0248': 'J',   '\u0249': 'j',   '\u024A': 'Q',
  '\u024B': 'q',   '\u024C': 'R',   '\u024D': 'r',   '\u024E': 'Y',
  '\u024F': 'y',   '\u0250': 'a',   '\u0251': 'a',   '\u0252': 'o',
  '\u0253': 'b',   '\u0254': 'o',   '\u0255': 'c',   '\u0256': 'd',
  '\u0257': 'd',   '\u0258': 'e',   '\u0259': 'e',   '\u025A': 'e',
  '\u025B': 'e',   '\u025C': 'e',   '\u025D': 'e',   '\u025E': 'e',
  '\u025F': 'j',   '\u0260': 'g',   '\u0261': 'g',   '\u0263': 'y',
  '\u0264': 'o',   '\u0265': 'y',   '\u0266': 'h',   '\u0268': 'i',
  '\u026B': 'l',   '\u026C': 'l',   '\u026D': 'l',   '\u026F': 'u',
  '\u0271': 'm',   '\u0272': 'n',   '\u0273': 'n',   '\u0275': 'o',
  '\u0276': 'oe',   '\u0277': 'o',   '\u0278': 'o',   '\u0279': 'r',
  '\u027A': 'r',   '\u027B': 'r',   '\u027C': 'r',   '\u027D': 'r',
  '\u027E': 'r',   '\u027F': 'i',   '\u0281': 'R',   '\u0282': 's',
  '\u0283': 's',   '\u0285': 's',   '\u0287': 't',   '\u0288': 't',
  '\u0289': 'u',   '\u028A': 'u',   '\u028B': 'v',   '\u028C': 'v',
  '\u028D': 'w',   '\u028E': 'y',   '\u0290': 'z',   '\u0291': 'z',
  '\u0292': 'z',   '\u0293': 'z',   '\u0297': 'c',   '\u0298': 'o',
  '\u029A': 'e',   '\u029B': 'G',   '\u029D': 'j',   '\u029E': 'k',
  '\u02A0': 'q',   '\u02A3': 'dz',   '\u02A4': 'd',   '\u02A5': 'd',
  '\u02A6': 'ts',   '\u02A7': 'c',   '\u02A8': 'c',   '\u02A9': 'f',
  '\u02AA': 's',   '\u02AB': 's',   '\u02AE': 'u',   '\u02AF': 'u',
  '\u0386': 'A',   '\u0388': 'E',   '\u0389': 'H',   '\u038A': 'I',
  '\u038C': 'O',   '\u038E': 'Y',   '\u038F': 'O',   '\u0390': 'i',
  '\u0393': 'R',   '\u0394': 'A',   '\u0398': 'O',   '\u039B': 'A',
  '\u039E': 'E',   '\u03A0': 'N',   '\u03A3': 'E',   '\u03A5': 'Y',
  '\u03A6': 'O',   '\u03A8': 'Y',   '\u03A9': 'O',   '\u03AC': 'a',
  '\u03AD': 'e',   '\u03AE': 'n',   '\u03AF': 'i',   '\u03B0': 'u',
  '\u03B2': 'b',   '\u03B3': 'r',   '\u03B4': 'd',   '\u03B6': 'z',
  '\u03B8': 'o',   '\u03BB': 'a',   '\u03BC': 'u',   '\u03BE': 'e',
  '\u03C0': 'n',   '\u03C3': 'o',   '\u03C6': 'o',   '\u03C8': 'y',
  '\u03CA': 'i',   '\u03CB': 'u',   '\u03CC': 'o',   '\u03CD': 'u',
  '\u03CE': 'w',   '\u03E2': 'S',   '\u03E3': 's',   '\u03E4': 'F',
  '\u03E5': 'f',   '\u03E6': 'H',   '\u03E7': 'h',   '\u03E8': 'H',
  '\u03E9': 'h',   '\u03EA': 'J',   '\u03EB': 'j',   '\u03EC': 'C',
  '\u03ED': 'c',   '\u03EE': 'T',   '\u03EF': 't',   '\u03F2': 'c',
  '\u03F3': 'j',   '\u03F4': 'O',   '\u03F5': 'e',   '\u03F9': 'C',
  '\u03FD': 'C',   '\u0400': 'E',   '\u0401': 'E',   '\u0402': 'B',
  '\u0403': 'F',   '\u0404': 'E',   '\u0407': 'I',   '\u040C': 'K',
  '\u040D': 'I',   '\u040E': 'Y',   '\u0413': 'R',   '\u0414': 'D',
  '\u0417': '3',   '\u0419': 'I',   '\u041B': 'N',   '\u041F': 'N',
  '\u0424': 'O',   '\u0426': 'U',   '\u0427': '4',   '\u0428': 'W',
  '\u0429': 'W',   '\u042A': 'B',   '\u042B': 'BL',   '\u042C': 'B',
  '\u042D': 'E',   '\u042E': 'IO',   '\u042F': 'R',   '\u0433': 'r',
  '\u0434': 'd',   '\u0437': '3',   '\u0439': 'i',   '\u043B': 'n',
  '\u043F': 'n',   '\u0444': 'o',   '\u0446': 'u',   '\u0447': '4',
  '\u0448': 'w',   '\u0449': 'w',   '\u044A': 'b',   '\u044B': 'bl',
  '\u044C': 'b',   '\u044D': 'e',   '\u044E': 'io',   '\u044F': 'r',
  '\u0450': 'e',   '\u0451': 'e',   '\u0452': 'b',   '\u0453': 'f',
  '\u0454': 'e',   '\u0457': 'i',   '\u045C': 'k',   '\u045D': 'i',
  '\u045E': 'y',   '\u048F': 'r',   '\u0490': 'R',   '\u0491': 'r',
  '\u04BA': 'H',   '\u04C0': 'I',   '\u04CF': 'l',   '\u0501': 'd',
  '\u051A': 'Q',   '\u051B': 'q',   '\u051C': 'W',   '\u051D': 'w',
  '\u0524': 'E',   '\u0525': 'e',   '\u0531': 'A',   '\u0532': 'B',
  '\u0533': 'G',   '\u0534': 'D',   '\u0535': 'E',   '\u0536': 'Z',
  '\u0537': 'E',   '\u0538': 'E',   '\u0539': 'Q',   '\u053A': 'J',
  '\u053B': 'I',   '\u053C': 'L',   '\u053D': 'X',   '\u053E': 'C',
  '\u053F': 'K',   '\u0540': 'H',   '\u0541': 'J',   '\u0542': 'R',
  '\u0543': 'J',   '\u0544': 'M',   '\u0545': 'Y',   '\u0546': 'N',
  '\u0547': 'S',   '\u0548': 'N',   '\u0549': 'C',   '\u054A': 'P',
  '\u054B': 'J',   '\u054C': 'R',   '\u054D': 'S',   '\u054E': 'V',
  '\u054F': 'T',   '\u0550': 'R',   '\u0551': 'G',   '\u0552': 'W',
  '\u0553': 'P',   '\u0554': 'Q',   '\u0555': 'O',   '\u0556': 'F',
  '\u0561': 'a',   '\u0562': 'b',   '\u0563': 'g',   '\u0564': 'd',
  '\u0565': 'e',   '\u0566': 'z',   '\u0567': 'e',   '\u0568': 'e',
  '\u0569': 'q',   '\u056A': 'j',   '\u056B': 'i',   '\u056C': 'l',
  '\u056D': 'x',   '\u056E': 'c',   '\u056F': 'k',   '\u0570': 'h',
  '\u0571': 'j',   '\u0572': 'r',   '\u0573': 'j',   '\u0574': 'm',
  '\u0575': 'y',   '\u0576': 'n',   '\u0577': 's',   '\u0578': 'n',
  '\u0579': 'c',   '\u057A': 'p',   '\u057B': 'j',   '\u057C': 'r',
  '\u057D': 'u',   '\u057E': 'v',   '\u057F': 't',   '\u0580': 'r',
  '\u0581': 'g',   '\u0582': 'w',   '\u0583': 'p',   '\u0584': 'q',
  '\u0585': 'o',   '\u0586': 'f',   '\u13A0': 'D',   '\u13A2': 'I',
  '\u13A4': 'A',   '\u13A6': 'A',   '\u13A8': 'E',   '\u13AA': 'A',
  '\u13AB': 'E',   '\u13AC': 'E',   '\u13AD': 'E',   '\u13AF': 'H',
  '\u13B3': 'H',   '\u13B7': 'M',   '\u13BA': 'H',   '\u13BB': 'H',
  '\u13BC': 'O',   '\u13BE': 'O',   '\u13C0': 'R',   '\u13C2': 'R',
  '\u13C3': 'R',   '\u13C6': 'S',   '\u13CB': 'S',   '\u13CE': 'S',
  '\u13D0': 'S',   '\u13D2': 'R',   '\u13D6': 'T',   '\u13D7': 'T',
  '\u13D9': 'V',   '\u13DA': 'S',   '\u13DC': 'V',   '\u13DF': 'C',
  '\u13E0': 'C',   '\u13E2': 'P',   '\u13E4': 'P',   '\u13E6': 'K',
  '\u13E8': 'K',   '\u13EC': 'Y',   '\u13F0': 'Y',   '\u13F3': 'Y',
  '\u13F4': 'Y',   '\u2102': 'C',   '\u210A': 'g',   '\u210D': 'H',
  '\u210E': 'h',   '\u2110': 'I',   '\u2112': 'L',   '\u2113': 'l',
  '\u2115': 'N',   '\u2118': 'p',   '\u2119': 'P',   '\u211A': 'Q',
  '\u211B': 'R',   '\u211C': 'R',   '\u211D': 'R',   '\u2124': 'Z',
  '\u212E': 'e',   '\u212F': 'e',   '\u2130': 'E',   '\u2131': 'F',
  '\u2133': 'M',   '\u2134': 'o',   '\u213C': 'pi',   '\u213D': 'r',
  '\u2145': 'D',   '\u2146': 'd',   '\u2147': 'e',   '\u2148': 'i',
  '\u2149': 'j',   '\u2C6E': 'M',   '\u2C6F': 'A',   '\u2C80': 'A',
  '\u2C81': 'a',   '\u2C82': 'B',   '\u2C83': 'b',   '\u2C84': 'G',
  '\u2C85': 'g',   '\u2C86': 'D',   '\u2C87': 'd',   '\u2C88': 'E',
  '\u2C89': 'e',   '\u2C8A': 'Z',   '\u2C8B': 'z',   '\u2C8C': 'H',
  '\u2C8D': 'h',   '\u2C8E': 'O',   '\u2C8F': 'o',   '\u2C90': 'I',
  '\u2C91': 'i',   '\u2C92': 'K',   '\u2C93': 'k',   '\u2C94': 'L',
  '\u2C95': 'l',   '\u2C96': 'M',   '\u2C97': 'm',   '\u2C98': 'N',
  '\u2C99': 'n',   '\u2C9A': 'X',   '\u2C9B': 'x',   '\u2C9C': 'O',
  '\u2C9D': 'o',   '\u2C9E': 'O',   '\u2C9F': 'o',   '\u2CA0': 'P',
  '\u2CA1': 'p',   '\u2CA2': 'P',   '\u2CA3': 'p',   '\u2CA4': 'C',
  '\u2CA5': 'c',   '\u2CA6': 'T',   '\u2CA7': 't',   '\u2CA8': 'U',
  '\u2CA9': 'u',   '\u2CAA': 'O',   '\u2CAB': 'o',   '\u2CAC': 'X',
  '\u2CAD': 'x',   '\u2CAE': 'O',   '\u2CAF': 'o',   '\u2CB0': 'W',
  '\u2CB1': 'w',   '\uA640': 'O',   '\uA641': 'o',   '\uA64A': 'O',
  '\uA64B': 'o',   '\uA65C': 'O',   '\uA65D': 'o',   '\uA668': 'O',
  '\uA669': 'o',   '\uA66D': 'O',   '\uA66E': 'o',   '\uA672': 'e',
  '\uA673': 'e',   '\uA7B8': 'u',   '\uA7B9': 'u',   '\uA7C4': 'C',
  '\uA7C5': 'c'

};
const SANITIZED_HOMOGLYPH_ALT: Record<string, string> = {
  '\u0440': 'r', '\u0420': 'R', '\u043D': 'n', '\u041D': 'N',
  '\u0432': 'v', '\u0412': 'V', '\u0445': 'h', '\u0425': 'H',
  '\u0443': 'u', '\u0423': 'U', '\u0441': 's', '\u0421': 'S',
  '\u03C1': 'r', '\u03A1': 'R', '\u03BD': 'n', '\u039D': 'N',
  '\u03C7': 'h', '\u03A7': 'H', '\u03C9': 'o', '\u03A9': 'O',
  '\u00DE': 'TH',   '\u00F0': 'o',   '\u00FE': 'th',   '\u0131': 'l',
  '\u0252': 'a',   '\u0254': 'c',   '\u0259': 'a',   '\u0261': 'q',
  '\u0283': 'f',   '\u0292': '3',   '\u0394': 'D',   '\u039B': 'L',
  '\u03A3': 'M',   '\u03A5': 'U',   '\u03A6': 'P',   '\u03A8': 'U',
  '\u03B2': 'B',   '\u03B3': 'y',   '\u03B4': 'o',   '\u03B8': '0',
  '\u03BB': 'l',   '\u03BC': 'm',   '\u03C0': 'p',   '\u03C3': 'c',
  '\u03C5': 'y',   '\u03C6': 'p',   '\u03C8': 'u',   '\u0422': 'M',
  '\u0433': 'r',   '\u0434': 'g',   '\u043B': 'l',   '\u043F': 'p',
  '\u0442': 'm',   '\u04CF': 'i',   '\u0548': 'O',   '\u054D': 'U',
  '\u0563': 'r',   '\u056E': 'n',   '\u0578': 'o',   '\u057D': 's',
  '\u0581': 'c',   '\u13AA': 'J',   '\u2C80': 'A',   '\u2C85': 'r',
  '\u2C8D': 'n',   '\u2CA3': 'r',   '\u2CA5': 's',   '\u2CA9': 'y',
  '\u2CB1': 'o'

};
function sanitizedFoldLatin(s: string, alt = false) {
  const mapped = [...String(s == null ? '' : s)].map((c) => {
    const cp = c.codePointAt(0) as number;
    if (cp >= 0x1F110 && cp <= 0x1F129) {
      return String.fromCharCode(97 + cp - 0x1F110);
    }
    if (cp >= 0x1F130 && cp <= 0x1F149) {
      return String.fromCharCode(97 + cp - 0x1F130);
    }
    if (cp >= 0x1F150 && cp <= 0x1F169) {
      return String.fromCharCode(97 + cp - 0x1F150);
    }
    if (cp >= 0x1F170 && cp <= 0x1F189) {
      return String.fromCharCode(97 + cp - 0x1F170);
    }
    if (cp >= 0x1F1E6 && cp <= 0x1F1FF) {
      return String.fromCharCode(97 + cp - 0x1F1E6);
    }
    return (alt && SANITIZED_HOMOGLYPH_ALT[c])
      || SANITIZED_HOMOGLYPH[c] || c;
  }).join('');
  return mapped.normalize('NFKD')
    .replace(/[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/g, '')
    .normalize('NFKC');
}

function isSecretNamedKey(key: string): boolean {
  // اسم مهيكل عربي بسياق عنوانه نفسه: بيانات الاعتماد/ثمن الشراء/
  // بصمته (ملكية بصمة في اسم حقل = عنوان)، وجذر سرّي عربي بملكية
  // مثنى (تكلفتاهما/ربحاهما/كوداهما/مفتاحاهما) لا يمرّ مهيكلًا.
  const arKey = sanitizedNormAr(String(key || '')).replace(/[0-9]/g, '');
  const arWords = arKey.split(/[^\u0621-\u064A]+/).filter(Boolean);
  // عبارة عربية سرّية بمتغيرات ملكيتها مهيكلًا كما في النص (بياناتها
  // الاعتماد/معلومات إعتمادها/أسعارها الشراء/قيمته الشراء): تُردّ كل
  // كلمة لصورتها وتُفحص الأزواج/الثلاثيات ضد العبارات المطبّعة همزةً.
  if (['هامش الصفحه', 'هامش الورقه', 'هامش الكتاب',
    'عميل عايد', 'زبون عايد', 'تمن البيع', 'تمن بيع', 'ثمن البيع',
    'ضريبه الدخل', 'قايمه الدخل', 'فايض المخزون', 'دخل العميل',
    'دخل الزبون', 'الكسبان', 'كسبان', 'الكسبانه', 'كسبانه',
    'لجنه العموله', 'لجنه عموله', 'اجتماع العموله', 'اجتماع عموله',
    'دخل المدرسه', 'مدرسه الدخل', 'كسب المباراه', 'كسب مباراه',
    'فايض الاصناف', 'فايض اصناف', 'لوحه بصمه', 'لوحه البصمه',
    'بصمه فنيه', 'فن البصمه']
    .includes(arKey.replace(/[^\u0621-\u064A]+/g, ' ').trim()))
    return false;
  const arPhraseSecret = [2, 3].some((n) => {
    for (let i = 0; i + n <= arWords.length; i++) {
      let combos = [''];
      for (const w of arWords.slice(i, i + n)) {
        combos = combos.flatMap((p) => sanitizedArVariants(w).map(
          (v) => (p ? p + ' ' + v : v)));
      }
      if (combos.some((p) => SANITIZED_PHRASES_NORM.has(p))) return true;
    }
    return false;
  });
  if (SANITIZED_PHRASE_COMPACT.has(
      arKey.replace(/[^\u0621-\u064A]+/g, ''))
    || arPhraseSecret
    || /^[وفلب]?(ال)?بصم(ات(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?|ت(ا|ي)?(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?)$/
      .test(arKey.trim())
    || arWords.some((w) => sanitizedArWordSecret(w))) return true;
  const keyTokens = (alt: boolean) => sanitizedFoldLatin(
    String(key || ''), alt)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/).filter(Boolean)
    .map((s) => s.toLowerCase().replace(/(\D)\d+$/, '$1'));
  const t = keyTokens(false);
  const tAlt = keyTokens(true);
  if (!t.length) return false;
  const joined = t.join('');
  if (SECRET_KEY_ALLOWLIST.has(joined)
    || SECRET_KEY_ALLOWLIST.has(tAlt.join(''))) return false;
  const has = (...words: string[]) => words.some(
    (w) => t.includes(w) || tAlt.includes(w));
  if (has('password', 'passwords', 'passwd', 'passwds', 'passphrase',
    'passphrases', 'pwd', 'pwds', 'secret', 'secrets', 'token',
    'tokens', 'credential', 'credentials', 'bearer', 'bearers', 'otp',
    'otps', 'mnemonic', 'mnemonics',
    'recovery', 'encryption', 'decryption', 'cipher', 'private', 'session',
    'cookie', 'salt', 'pin', 'seed', 'auth', 'authorization',
    'authentication', 'oauth', 'authn', 'authz', 'jwt', 'keystore',
    'totp', 'mfa', 'passcode', 'passcodes', 'passkey', 'passkeys',
    'fingerprint', 'fingerprints', 'margin', 'margins', 'markup',
    'markups', 'earning', 'earnings', 'gain', 'gains',
    'profitability', 'profit', 'profits', 'cost', 'costs',
    'income', 'incomes', 'cogs', 'roi', 'surplus', 'surpluses',
    'commission', 'commissions', 'payout', 'payouts', 'dividend',
    'dividends', 'ebitda', 'bonus', 'bonuses', 'salary',
    'salaries')) return true;
  if (has('bottom') && has('line', 'lines')) return true;
  if (has('mark') && has('on')) return true;
  if (has('take') && has('home')) return true;
  if (has('net', 'gross') && has('pay')) return true;
  if (has('rate', 'rates') && has('yield', 'yields',
    'commission', 'commissions')) return true;
  if (has('key') && has('store')) return true;
  if ((has('two') && has('factor')) || has('2fa')) return true;
  if (has('key', 'keys') && has('api', 'access', 'signing', 'auth', 'client',
    'master', 'encryption', 'private', 'secret', 'recovery', 'session',
    'license', 'activation')) return true;
  if (has('code', 'codes') && has('api', 'auth', 'license', 'pair',
    'pairing', 'invite', 'verification', 'verify', 'reset', 'recovery',
    'pin', 'otp', 'activation', 'totp', 'mfa', 'login', 'access',
    'security', 'confirmation', 'signup', 'registration', 'pass')) return true;
  if (has('purchase', 'purchasing', 'buy', 'buying', 'supplier',
    'wholesale', 'vendor', 'dealer', 'trade', 'distributor',
    'factory', 'import')
    && has('price', 'prices', 'cost', 'costs', 'value', 'values',
      'amount', 'amounts', 'rate', 'rates')) return true;
  if (has('rate', 'rates') && has('return', 'returns')) return true;
  if (has('return', 'returns')
    && has('investment', 'investments')) return true;
  if (has('login', 'signin')
    && has('info', 'information', 'details')) return true;
  if (has('hash') && has('password', 'passwords', 'secret', 'token',
    'recovery', 'pin',
    'seed', 'auth')) return true;
  if (has('machine', 'device') && has('id', 'ids')) return true;
  return /(commissions?|payouts?|dividends?|ebitda|bonuses|bonus|salaries|salary|takehome|netpay|grosspay)(amounts?|values?|totals?|rates?|yields?|earned|due|payable|paid|payments?|balance|percentage|percent|income|margin|pay)?$|^(commissions?|payouts?|dividends?|ebitda|bonuses|bonus|salaries|salary|takehome|netpay|grosspay)(amounts?|values?|totals?|rates?|yields?|earned|due|payable|paid|payments?|balance|percentage|percent|income|margin|pay)/.test(joined)
    || /(commissions?|payouts?|dividends?|ebitda|bonuses|bonus|salaries|salary|takehome|netpay|grosspay)(amounts?|values?|totals?|rates?|yields?|earned|due|payable|paid|payments?|balance|percentage|percent|income|margin|pay)?$|^(commissions?|payouts?|dividends?|ebitda|bonuses|bonus|salaries|salary|takehome|netpay|grosspay)(amounts?|values?|totals?|rates?|yields?|earned|due|payable|paid|payments?|balance|percentage|percent|income|margin|pay)/.test(tAlt.join(''))
    || /(passcodes|passcode|passkeys|passkey|fingerprints|fingerprint|machinefingerprints|devicefingerprints|purchasevalues|purchasevalue|purchaseamounts|purchaseamount|purchasingvalue|purchasingamount|buyingvalue|buyingamount|supplierprices|supplierprice|wholesaleprices|wholesaleprice|vendorprices|vendorprice|passwords|passwds|passphrases|apikeys|recoverycode|encryptionkey|decryptionkey|pincode|otpcode|seedphrase|bearervalue|apikey|privatekey|accesstoken|authtoken|clientsecret|passphrase|credential|mnemonic|activationcode|pairingcode|totpcode|mfacode|twofactorcode|logincode|verificationcode|resetcode|authheader|authorization|authentication|oauth|jwt|keystore|twofactor|2fa|pwd|seedvalue|seeddata|pinvalue|pindata|pinhash|seedhash|pin$|seed$|^pin(code|value|data|hash|key)|^seed(phrase|value|data|code|key|words|hash)|(dealer|trade|distributor|factory|import)(prices|price|costs|cost|values|value|amounts|amount|rates|rate)|(purchase|purchasing|buying|buy|supplier|wholesale|vendor)(rates|rate)|surpluses|surplus|bottomlines|bottomline|markons|markon|yieldrates|yieldrate|commissionrates|commissionrate|margins|margin|markups|markup|earnings|earning|profitability|gains|gain|incomes|income|cogs|roi|^[a-z]{0,2}profits?[a-z]?$|^(costs|cost|profits|profit|margins|margin|markups|markup|earnings|earning|gains|gain|profitability|incomes|income|cogs|roi|surpluses|surplus|bottomlines|bottomline|markons|markon|yieldrates|yieldrate|commissionrates|commissionrate|passwords|password|passcodes|passcode|secrets|secret|tokens|token|credentials|credential|fingerprints|fingerprint|dealerprices|dealerprice|tradeprices|tradeprice|distributorprices|distributorprice|factoryprices|factoryprice|importprices|importprice|supplierprices|supplierprice|wholesaleprices|wholesaleprice|vendorprices|vendorprice|purchaseprices|purchaseprice|returnoninvestment)$)/.test(joined) || /^[a-z]{0,2}profits?[a-z]?$/.test(tAlt.join(''))
    || /(dealer|trade|distributor|factory|import)(prices|price|rates|rate)|margins|margin|markups|markup|earnings|profitability|surpluses|surplus|bottomlines|bottomline|markons|markon|yieldrates|yieldrate|commissionrates|commissionrate|^(costs|cost|profits|profit|gains|gain|incomes|income|cogs|roi|surpluses|surplus|bottomlines|bottomline|markons|markon|yieldrates|yieldrate|commissionrates|commissionrate|passwords|password|passcodes|passcode|secrets|secret|tokens|token|credentials|credential|fingerprints|fingerprint|returnoninvestment)$/.test(tAlt.join(''));
}
// جذر المنقّح (مرآة db.cjs حرفيًا بمعناها): قائمة سماح بالمخطط المعروف
// فقط — المجهول/المستقبلي يسقط افتراضيًا أيًّا كان اسمه ويُسمّى في
// تقرير السقوط (عدد + أسماء، بلا قيم)، والكامل حرفي. أي تعديل هناك يُنقل هنا.
const SANITIZED_STRIP_KEYS = new Set([
  'costAtSale', 'manualUnitCost', 'unitCost', 'cost', 'purchasePrice',
  'purchase_price', 'totalCost', 'total_cost', 'totalValue', 'total_value',
  'totalValuedAmount', 'total_valued_amount', 'consumedLayers',
  'returnCostParts', 'costParts', 'legacyPaidAt', 'legacy_paid_at',
  'expiryBasis', 'expiry_basis', 'profit_recovery_hash',
  'profit_recovery_created_at', 'profit_dev_code_used_dates',
  'profit_dev_token_used_nonces', 'db_seal', 'seal_anchor', 'licenseCode',
  'license_code', 'hwFingerprint', 'hw_fingerprint', 'machineId',
  'machine_id', 'machineIdHash', 'machine_id_hash', 'lastSeenAt',
  'last_seen_at', 'profitPassword', 'profit_password', 'settingsPasswordHash',
  'autoBackupPasswordEnc', 'password', 'passwordHash', 'pwd', 'token', 'tokens',
  'syncToken', 'pairCode', 'pair_code', 'secret', 'secrets', 'privateKey',
  'apiKey', 'apiKeys', 'api_keys', 'passwords', 'passwds',
  'passphrases', 'purchasePrices', 'purchase_prices', 'purchasingPrice',
  'purchasing_price', 'buyPrice', 'buy_price', 'buyingPrice',
  'buying_price', 'purchaseCost', 'purchase_cost', 'authToken', 'inviteCode', 'invite_code', 'deviceId', 'device_id',
  'databaseTables', 'uiPreferences', 'backupConfig', 'stock_ledger',
  'sync_ops', 'sync_devices', 'sync_pair_codes', 'sync_conflicts',
  'sync_applied_ops', 'sync_op_rejections', 'passcode', 'passcodes',
  'passkey', 'passkeys', 'purchaseValue', 'purchaseValues',
  'purchaseAmount', 'purchaseAmounts', 'supplierPrice', 'supplierPrices',
  'wholesalePrice', 'wholesalePrices', 'vendorPrice', 'vendorPrices',
  'machineFingerprint', 'machineFingerprints', 'deviceFingerprint',
  'deviceFingerprints', 'fingerprint', 'fingerprints',
  'margin', 'margins', 'markup', 'markups', 'earning', 'earnings',
  'gain', 'gains', 'profitability', 'dealerPrice', 'dealerPrices',
  'tradePrice', 'tradePrices', 'distributorPrice', 'distributorPrices',
  'factoryPrice', 'factoryPrices', 'importPrice', 'importPrices',
  'purchaseRate', 'purchaseRates', 'buyingRate', 'supplierRate',
  'wholesaleRate', 'dealerRate', 'tradeRate', 'distributorRate',
  'factoryRate', 'importRate', 'marginRate', 'profitRate', 'costRate',
  'myprofit', 'myProfit', 'xprofit', 'xProfit', 'profitsx', 'profitx',
  'income', 'incomes', 'netIncome', 'grossIncome', 'cogs', 'roi',
  'returnOnInvestment', 'surplus', 'surpluses', 'bottomLine',
  'bottomLines', 'markOn', 'markOns', 'yieldRate', 'yieldRates',
  'commissionRate', 'commissionRates',
  'commission', 'commissions', 'payout', 'payouts',
  'dividend', 'dividends', 'ebitda', 'bonus', 'bonuses',
  'salary', 'salaries', 'takeHome', 'netPay', 'grossPay'
]);
const SANITIZED_SECRET_LABELS = [
  'purchasePrice', 'purchase_price', 'unitCost', 'unit_cost', 'costAtSale',
  'totalCost', 'total_cost', 'totalValue', 'total_value', 'totalValuedAmount',
  'manualUnitCost', 'profitPassword', 'settingsPasswordHash', 'licenseCode',
  'license_code', 'recoveryCode', 'encryptionKey', 'decryptionKey', 'pinCode',
  'pinHash', 'userPin', 'pin_data', 'walletSeed', 'seedPhrase', 'seedData',
  'seed_value', 'otpCode', 'bearerValue', 'apiKey', 'accessToken', 'authToken',
  'authHeader', 'authorizationValue', 'authorization_header', 'authorization',
  'authenticationValue', 'authentication', 'oauthCode', 'jwtValue', 'jwt',
  'keystorePath', 'keyStoreAlias', 'keystore', 'activationCode',
  'activation_code', 'pairingCode', 'pairing_code', 'totpCode', 'mfaCode',
  'mfa_code', 'twoFactorCode', 'two_factor_code', 'loginCode',
  'verificationCode', 'verification_code', 'resetCode', 'clientSecret',
  'credential', 'credentials', 'mnemonic', 'secret', 'secrets', 'token',
  'tokens', 'password', 'passwords', 'passwd', 'passwds', 'passphrase',
  'passphrases', 'pwd', 'pwds', 'apiKeys', 'api_keys', 'purchasePrices',
  'purchasingPrice', 'buyPrice', 'buyingPrice', 'purchaseCost',
  'hwFingerprint',
  'machineId', 'machine_id', 'inviteCode', 'syncToken', 'pairCode',
  'privateKey', 'authorToken', 'seedVarietyCode', 'pinLocationCode',
  'activation_key', 'code2fa', 'twoFactorEnabled', 'userpin', 'walletseed',
  'activationcode', 'jwtstore', 'keystorepath', 'twofactorcode', 'auth_value',
  'passcode', 'passcodes', 'passCode', 'passCodes', 'passkey', 'passkeys',
  'purchaseValue', 'purchaseValues', 'purchaseAmount', 'purchaseAmounts',
  'purchasingValue', 'purchasingAmount', 'buyingValue', 'buyingAmount',
  'buyValue', 'buyAmount', 'supplierPrice', 'supplierPrices',
  'wholesalePrice', 'wholesalePrices', 'vendorPrice', 'vendorPrices',
  'machineFingerprint', 'machineFingerprints', 'deviceFingerprint',
  'deviceFingerprints', 'hwFingerprints', 'hardwareFingerprint',
  'hardwareFingerprints', 'fingerprint', 'fingerprints',
  'margin', 'margins', 'markup', 'markups', 'earning', 'earnings',
  'gain', 'gains', 'profitability', 'dealerPrice', 'dealerPrices',
  'tradePrice', 'tradePrices', 'distributorPrice', 'distributorPrices',
  'factoryPrice', 'factoryPrices', 'importPrice', 'importPrices',
  'purchaseRate', 'purchaseRates', 'buyingRate', 'supplierRate',
  'wholesaleRate', 'dealerRate', 'tradeRate', 'distributorRate',
  'factoryRate', 'importRate', 'marginRate', 'profitRate', 'costRate',
  'myprofit', 'myProfit', 'xprofit', 'xProfit', 'profitsx', 'profitx',
  'income', 'incomes', 'netIncome', 'grossIncome', 'cogs', 'roi',
  'returnOnInvestment', 'surplus', 'surpluses', 'bottomLine',
  'bottomLines', 'markOn', 'markOns', 'yieldRate', 'yieldRates',
  'commissionRate', 'commissionRates',
  'commission', 'commissions', 'payout', 'payouts',
  'dividend', 'dividends', 'ebitda', 'bonus', 'bonuses',
  'salary', 'salaries', 'takeHome', 'netPay', 'grossPay'
];

// سياسة النص الحر الجذرية في المنقّح (مرآتا db.cjs/storage.ts بمعنى واحد):
// أول عنوان سرّي يُكتشف في الحقل يقطع الحقل كله من عنده لنهايته، ولا
// ينجو إلا البادئة البريئة قبله حرفيًا. لا محلّل ذيل ولا حفظ حقل تالٍ
// بعد العنوان — فلا تسريب عبر = أو | أو ; أو فاصلة أو سطر أو تاب أو
// NBSP أو قوس، مهما كان شكل الفاصل بين العنوان وقيمته أو بعدها.
// الملاحظة العادية بلا عنوان سرّي تنجو حرفيًا، والمركّب البريء
// (low-cost/cost-effective/seed variety/pin location/public key/
// author name/secretary name) ينجو ما لم يلتصق به ذيل سرّي.
// تطبيع جذري قبل الحكم لا قائمة صيغ: أرقام عربية/مشرقية/كاملة
// العرض ملتصقة بالعنوان أو داخله (التكلفة١٢٣/co١st/2cost)،
// حروف خفية (ZWSP وأخواتها) داخل العنوان، وعنوان مقسّم بمسافة
// أو نقطة أو شرطة أو حروف مفردة (pass word/a.p.i key/c o s t)
// يُضمّ ويُحكم عليه كعنوان واحد — والبريء المركّب يُفحص أولًا
// فلا يبتلعه الضمّ (seed variety/low cost/public key).
const SANITIZED_LABEL_COMPACT = new Set(SANITIZED_SECRET_LABELS.map(
  (s) => s.toLowerCase().replace(/[_-]/g, '')));
const SANITIZED_INNOCENT_PAIRS = new Set([
  'low cost', 'low costs', 'cost effective', 'cost effectively',
  'cost effectiveness', 'seed variety', 'seed varieties', 'pin location',
  'public key', 'public keys', 'author name', 'author id', 'author phone',
  'secretary name', 'secretary phone', 'map pin', 'location pin',
  'seed type', 'seed name', 'seed quantity', 'seed stock', 'seed unit',
  'seed category', 'seed supplier', 'seed company', 'pin latitude',
  'pin longitude', 'pin coordinate', 'pin coordinates',
  'fingerprint reader', 'fingerprint readers', 'fingerprint scanner',
  'fingerprint scanners', 'fingerprint sensor', 'fingerprint sensors',
  'fingerprint recognition', 'fingerprint lock', 'fingerprint module',
  'fingerprint painting', 'fingerprint paintings', 'fingerprint art',
  'fingerprint artwork', 'fingerprint artworks',
  'fingerprint artist', 'fingerprint artists',
  'page margin', 'margin note', 'margin notes', 'margin of',
  'gain weight', 'weight gain', 'markup language', 'trade name',
  'dealer name', 'distributor name', 'factory name', 'import date',
  'exchange rate', 'interest rate', 'tax rate', 'income tax',
  'income taxes', 'income statement', 'income statements',
  'page margins', 'gain weights', 'weight gains', 'markup languages',
  'trade names', 'dealer names', 'distributor names',
  'factory names', 'import dates',
  'surplus stock', 'surplus stocks', 'surplus quantity',
  'surplus quantities', 'crop yield', 'crop yields', 'yield quantity',
  'commission meeting', 'commission committee',
  'bonus track', 'bonus tracks',
  'surplus inventory', 'surplus inventories', 'surplus item',
  'surplus items', 'surplus stockcount', 'surplus stockcounts',
  'school income', 'school incomes', 'income school',
  'هامش الصفحه', 'هامش الورقه', 'هامش الكتاب', 'عميل عايد',
  'زبون عايد', 'تمن البيع', 'تمن بيع', 'ثمن البيع',
  'ضريبه الدخل', 'قايمه الدخل', 'فايض المخزون', 'دخل العميل',
  'دخل الزبون', 'لجنه العموله', 'لجنه عموله', 'اجتماع العموله',
  'اجتماع عموله', 'دخل المدرسه', 'مدرسه الدخل', 'كسب المباراه',
  'كسب مباراه', 'فايض الاصناف', 'فايض اصناف', 'لوحه بصمه',
  'لوحه البصمه', 'بصمه فنيه', 'فن البصمه'
]);
// عبارات بريئة ثلاثية/رباعية بسياقها الكامل فقط (علامة على حائط/
// تقويم، سطر أخير لصفحة، عدّ مخزون فائض): تُفحص قبل الزوج السرّي
// داخلها (mark on/bottom line) فلا تبتلعها، وذيل سرّي بعدها يُقطع
// من عنده كما في الأزواج، ولا سماح جزئي (markOnWallRate سرّي).
const SANITIZED_INNOCENT_PHRASES = new Set([
  'mark on wall', 'mark on walls', 'mark on calendar',
  'mark on calendars', 'mark on the wall', 'mark on the calendar',
  'bottom line page', 'bottom line pages', 'bottom lines page',
  'page bottom line', 'page bottom lines',
  'bottom line of page', 'bottom line of the page',
  'surplus stock count', 'surplus stock counts'
]);
const SANITIZED_INNOCENT_SINGLE = new Set([
  'lowcost', 'lowcosts', 'costeffective', 'costeffectively',
  'costeffectiveness'
]);
const SANITIZED_SECRET_PHRASES = new Set([
  'purchase price', 'purchase prices', 'purchasing price',
  'purchasing prices', 'buy price', 'buy prices', 'buying price',
  'buying prices', 'price of purchase', 'purchase cost',
  'purchasing cost', 'buy cost', 'buying cost', 'cost of purchase',
  'cost price', 'unit cost', 'unit costs',
  'cost at sale', 'total cost', 'total costs', 'total value',
  'total valued amount', 'manual unit cost', 'future cost',
  'transport cost', 'net profit', 'gross profit', 'total profit',
  'total profits', 'unit profit', 'sale cost', 'selling cost',
  'profit password', 'settings password', 'license code', 'license key',
  'activation code', 'activation key', 'recovery code', 'recovery key',
  'encryption key', 'decryption key', 'private key', 'secret key',
  'api key', 'api keys', 'api code', 'api codes', 'access token',
  'access tokens', 'access key', 'access keys', 'access code',
  'access codes',
  'auth token', 'auth key', 'auth code', 'auth header',
  'authorization header', 'pairing code', 'pair code',
  'verification code', 'verify code', 'reset code', 'login code',
  'pin code', 'seed phrase', 'client secret', 'client key',
  'two factor', 'two factor code', 'hardware fingerprint',
  'hw fingerprint', 'machine id', 'invite code', 'sync token',
  'signing key', 'master key', 'session key', 'security code',
  'confirmation code', 'signup code', 'registration code', 'key store',
  'password hash', 'token hash', 'secret hash', 'recovery hash',
  'pin hash', 'seed hash', 'auth hash',
  'سعر الشراء', 'سعر التكلفه', 'سعر تكلفه', 'اجمالي تكلفه', 'تكلفه الوحده', 'تكلفه المبيعات',
  'اجمالي التكلفه', 'التكلفه المعروفه', 'صافي الربح', 'الربح المعروف',
  'اجمالي الربح', 'صافي التكلفه', 'كلمه سر الارباح', 'كلمه السر',
  'كلمه المرور', 'كلمه سر', 'كلمه مرور', 'الرقم السري', 'كود التفعيل',
  'كود الاسترداد', 'كود التحقق', 'كود الدخول', 'كود الاقران',
  'كود الربط', 'مفتاح التشفير', 'عباره الاسترداد', 'عباره الاسترجاع',
  'بصمه الجهاز', 'بصمه العتاد', 'توكن الربط', 'المفتاح السري',
  'رمز الدخول', 'رمز التحقق', 'رمز الاسترداد', 'رمز الاسترجاع',
  'رمز الربط', 'رمز التفعيل', 'بيانات الدخول', 'بيانات المرور',
  'ثمن الشراء', 'ثمن شراء', 'سعر شراء', 'ثمن التكلفه', 'قيمه الشراء',
  'بيانات الاعتماد', 'بيانات اعتماد', 'معلومات الاعتماد',
  'purchase value', 'purchase values', 'purchase amount',
  'purchase amounts', 'purchasing value', 'purchasing values',
  'purchasing amount', 'purchasing amounts', 'buying value',
  'buying amount', 'buy value', 'buy amount', 'value of purchase',
  'amount of purchase', 'total purchase amount', 'total purchase value',
  'total purchase price', 'total purchase cost',
  'supplier price', 'supplier prices', 'supplier cost', 'supplier costs',
  'supplier value', 'supplier amount', 'wholesale price',
  'wholesale prices', 'wholesale cost', 'wholesale costs',
  'wholesale value', 'wholesale amount', 'vendor price', 'vendor prices',
  'vendor cost', 'vendor costs',
  'pass code', 'pass codes', 'pass key', 'pass keys',
  'machine fingerprint', 'machine fingerprints', 'device fingerprint',
  'device fingerprints', 'hardware fingerprints', 'hw fingerprints',
  'device id', 'device ids', 'machine ids',
  'credential info', 'credential information', 'credential details',
  'credentials info', 'credentials information', 'credentials details',
  'login info', 'login information', 'login details',
  'أسعار الشراء', 'أثمان الشراء', 'قيم الشراء', 'مبالغ الشراء',
  'مبلغ الشراء', 'إجمالي الشراء', 'أسعار شراء', 'قيمة شراء',
  'قيم شراء', 'مبلغ شراء', 'مبالغ شراء', 'إجمالي شراء',
  'سعر المشتريات', 'أسعار المشتريات', 'قيمة المشتريات',
  'قيم المشتريات', 'مبلغ المشتريات', 'مبالغ المشتريات',
  'إجمالي المشتريات', 'ثمن المشتريات', 'أثمان المشتريات',
  'تكلفة المشتريات', 'تكاليف المشتريات', 'تكلفة الشراء',
  'تكاليف الشراء', 'قيمة مشتريات', 'أسعار مشتريات',
  'سعر المورد', 'أسعار المورد', 'ثمن المورد', 'أثمان المورد',
  'سعر الجملة', 'أسعار الجملة', 'ثمن الجملة', 'سعر التوريد',
  'أسعار التوريد', 'ثمن التوريد', 'سعر مورد', 'سعر جملة',
  'معلومات اعتماد', 'تفاصيل الاعتماد', 'تفاصيل اعتماد',
  'معلومات الدخول', 'تفاصيل الدخول', 'بيانات تسجيل الدخول',
  'معلومات تسجيل الدخول', 'تفاصيل تسجيل الدخول',
  'بصمات الجهاز', 'بصمات الأجهزة', 'بصمة الأجهزة', 'بصمات جهاز',
  'بصمات أجهزة',
  'gross margin', 'net margin', 'profit margin', 'rate of profit',
  'net income', 'gross income', 'return on investment',
  'cost of goods sold',
  'rate of return', 'rate of margin', 'rate of purchase',
  'rate of cost', 'return rate', 'return rates',
  'bottom line', 'bottom lines', 'mark on', 'mark ons',
  'yield rate', 'yield rates', 'rate of yield',
  'commission rate', 'commission rates', 'rate of commission',
  'sales commission', 'commission amount', 'commission amounts',
  'commission value', 'commission total', 'commission earned',
  'commission due', 'commission payable', 'take home',
  'take home pay', 'net pay', 'gross pay', 'dividend yield',
  'adjusted ebitda', 'monthly salary', 'net salary',
  'gross salary', 'sales bonus', 'total payout', 'payout amount',
  'عمولة البيع', 'عمولات البيع', 'عمولة المبيعات',
  'عمولات المبيعات', 'عمولة مبيعات', 'مرتب', 'المرتب', 'صافي الراتب',
  'إجمالي الراتب', 'الراتب الصافي', 'صافي المرتب',
  'net surplus', 'gross surplus', 'total surplus',
  'صافي الدخل', 'الدخل الصافي', 'صافي دخل', 'دخل صافي',
  'دخل الصافي', 'الدخل صافي', 'صافي الدخل الصافي',
  'هامش الربح', 'هامش ربح', 'صافي المكسب', 'صافي العائد',
  'إجمالي المكسب', 'إجمالي العائد', 'صافي الكسب', 'إجمالي الكسب',
  'صافي الفائض', 'إجمالي الفائض', 'صافي العمولة', 'إجمالي العمولة',
  'عمولة المندوب', 'عمولات المندوب',
  // أصناف مرادفات مولّدة لا قائمة تُنسى: وكيل/تجارة/موزع/مصنع/
  // استيراد بسعرها/ثمنها/تمنها العامي وقيمتها ومعدلها، ومعدل/نسبة
  // الشراء والربح والهامش والمكسب والكلفة والعائد.
  ...['dealer', 'trade', 'distributor', 'factory', 'import']
    .flatMap((a) => ['price', 'prices', 'cost', 'costs', 'value',
      'values', 'amount', 'amounts', 'rate', 'rates']
      .map((b) => a + ' ' + b)),
  ...['purchase', 'purchasing', 'buying', 'buy', 'supplier',
    'wholesale', 'vendor', 'cost', 'profit', 'margin', 'markup',
    'yield', 'commission', 'surplus']
    .flatMap((a) => ['rate', 'rates'].map((b) => a + ' ' + b)),
  ...['سعر', 'أسعار', 'ثمن', 'أثمان', 'تمن', 'قيمة', 'قيم',
    'مبلغ', 'مبالغ', 'إجمالي', 'تكلفة', 'تكاليف']
    .flatMap((a) => ['الوكيل', 'وكيل', 'التاجر', 'تاجر', 'التجار',
      'الموزع', 'موزع', 'المصنع', 'مصنع', 'الاستيراد', 'استيراد',
      'المستورد', 'مستورد', 'التجارة', 'تجارة', 'الشراء', 'شراء',
      'المشتريات', 'مشتريات', 'المورد', 'مورد', 'الجملة', 'جملة']
      .map((b) => a + ' ' + b)),
  ...['معدل', 'نسبة']
    .flatMap((a) => ['الشراء', 'شراء', 'المشتريات', 'مشتريات',
      'الربح', 'ربح', 'الأرباح', 'الهامش', 'هامش', 'المكسب', 'مكسب',
      'التكلفة', 'تكلفة', 'الكلفة', 'كلفة', 'العائد', 'عائد',
      'المورد', 'الجملة', 'الوكيل', 'التاجر', 'الموزع', 'المصنع',
      'الاستيراد', 'الدخل', 'دخل', 'الكسب', 'كسب', 'الفائض', 'فائض',
      'العمولة', 'عمولة', 'العمولات'].map((b) => a + ' ' + b))
]);
const SANITIZED_AR_SECRET_STEMS = ['رمز', 'رموز', 'ترميز', 'كود', 'اكواد',
  'سر', 'اسرار', 'مفتاح', 'مفاتيح', 'مرور', 'دخول', 'تحقق', 'استرجاع',
  'استرداد', 'ربط', 'تفعيل', 'اقران', 'تشفير', 'توكن', 'بصمه', 'تكلفه',
  'تكاليف', 'ربح', 'ارباح', 'هامش', 'هوامش', 'مكسب', 'مكاسب',
  'كلفه', 'كلفات', 'عايد', 'عوايد', 'دخل', 'كسب', 'فايض', 'فوايض',
  'عموله', 'عمولات', 'راتب', 'رواتب', 'مكافاه', 'مكافات',
  'حافز', 'حوافز'];
const SANITIZED_INVISIBLE_RE =
  /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;
function sanitizedStripInvisible(s: string) {
  return String(s).replace(SANITIZED_INVISIBLE_RE, '');
}
function sanitizedNormDigits(s: string) {
  return String(s).replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g,
    (d) => String(d.charCodeAt(0) % 16));
}
function sanitizedNormAr(w: string) {
  return sanitizedNormDigits(sanitizedStripInvisible(
    sanitizedFoldLatin(String(w))))
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[إأآٱٲٳ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '');
}
// العبارات نفسها مطبّعة (همزة/ة/ى) قبل مقارنتها بمفاتيح مطبّعة —
  // أسعار/إجمالي/الأجهزة/الشراء في القائمة تُحكم بصورتها المطبّعة.
const SANITIZED_PHRASES_NORM = new Set(
  [...SANITIZED_SECRET_PHRASES].map((p) => sanitizedNormAr(p).toLowerCase()));
const SANITIZED_PHRASE_COMPACT = new Set(
  [...SANITIZED_SECRET_PHRASES].map((p) => sanitizedNormAr(p)
    .toLowerCase().replace(/[^a-z\u0621-\u064A\u066E-\u06D3]/g, '')));
const SANITIZED_JOINED_SECRET = new Set([
  ...SANITIZED_LABEL_COMPACT, ...SANITIZED_PHRASE_COMPACT,
  'cost', 'costs', 'profit', 'profits', 'margin', 'margins',
  'markup', 'markups', 'earning', 'earnings', 'gain', 'gains',
  'profitability', 'income', 'incomes', 'cogs', 'roi',
  'surplus', 'surpluses', 'bottomline', 'bottomlines', 'markon',
  'markons', 'yieldrate', 'yieldrates', 'commissionrate',
  'commission', 'commissions', 'payout', 'payouts', 'dividend',
  'dividends', 'ebitda', 'bonus', 'bonuses', 'salary', 'salaries',
  'takehome', 'takehomepay', 'netpay', 'grosspay',
  'commissionrates',
  'myprofit', 'myprofits', 'xprofit', 'xprofits',
  'profitsx', 'profitx', 'pwd', 'pwds', 'password',
  'passwords', 'passwd', 'passwds', 'passphrase', 'passphrases',
  'apikeys', 'secret', 'secrets', 'token', 'tokens', 'credential',
  'credentials', 'bearer', 'otp', 'mnemonic', 'recovery', 'encryption',
  'decryption', 'cipher', 'private', 'session', 'cookie', 'salt',
  'pin', 'seed', 'auth', 'authorization', 'authentication', 'oauth',
  'jwt', 'keystore', 'totp', 'mfa', 'userpwd', 'settingspwd', 'scrypt',
  'recoverycode', 'encryptionkey', 'decryptionkey', 'pincode',
  'otpcode', 'seedphrase', 'bearervalue', 'apikey', 'privatekey',
  'accesstoken', 'authtoken', 'clientsecret', 'activationcode',
  'pairingcode', 'totpcode', 'mfacode', 'twofactorcode', 'logincode',
  'verificationcode', 'resetcode', 'authheader', 'twofactor',
  'passcode', 'passcodes', 'passkey', 'passkeys', 'fingerprint',
  'fingerprints',
  'seedvalue', 'seeddata', 'seedcode', 'seedkey', 'seedwords',
  'seedhash', 'pinvalue', 'pindata', 'pinhash', 'pinkey'
]);
function sanitizedArWordSecret(rawWord: string) {
  const w = sanitizedNormAr(rawWord).replace(/[0-9]/g, '');
  const cands = new Set([w]);
  if (/^[وف]/.test(w)) cands.add(w.slice(1));
  for (const c of [...cands]) {
    if (/^(بال|كال|فال|وال)/.test(c)) cands.add(c.slice(3));
    else if (c.startsWith('لل')) cands.add(c.slice(2));
    else if (c.startsWith('ال')) cands.add(c.slice(2));
    else if (/^[لب]/.test(c)) cands.add(c.slice(1));
  }
  // لاحقات ملكية مفرد وجمع ومثنى (ا/ي + ضمير: اهما/يهما/اكما/
  // يكما/اه/اك/اي/يها/يك) — تكلفتاهما/ربحيهما/كوداكما/مفتاحاي.
  const suffixes = ['', 'ي', 'ك', 'ه', 'ها', 'نا', 'كم', 'كن', 'هم',
    'هن', 'يه', 'يا', 'ات', 'يات', 'ين', 'ون', 'ا', 'ان', 'هما', 'كما',
    'اه', 'اك', 'اي', 'اها', 'اهم', 'اهن', 'اكم', 'اكن', 'انا',
    'اهما', 'اكما', 'يك', 'يها', 'يهم', 'يهن', 'يكم', 'يكن', 'ينا',
    'يهما', 'يكما'];
  // مركّب عربي ملتصق بلا مسافة (عمولةالبيع/عمولاتالمبيعات/
  // صافيالراتب/إجماليالراتب) عنوان واحد سرّي مهيكلًا ونصًّا.
  for (const c of cands) {
    if (/^(ال)?عمول(ه|ات|ت(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?)(ال)?(بيع|مبيعات)$/.test(c)
      || /^(ال|صافي|اجمالي|شهري|سنوي)?(ال)?(راتب|رواتب|مكافاه|مكافات|حافز|حوافز)(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?$/.test(c)
      || /^(ال)?مرتب(هما|كما|ها|هم|هن|كم|كن|نا|ي|ك)?$/.test(c)) {
      return true;
    }
  }
  // الكسبان/كسبانه (الفائز في المزامنة) بريء لا كسب سرّي.
  for (const c of cands) {
    if (c === 'كسبان' || c === 'كسبانه') return false;
  }
  for (const c of cands) {
    for (const stem of SANITIZED_AR_SECRET_STEMS) {
      if (c.startsWith(stem) && suffixes.includes(c.slice(stem.length))) {
        return true;
      }
      // ملكية/إضافة التكلفة بالتاء (تكلفته/تكلفتها/تكلفتي/تكلفت
      // الصنف) والأرقام العربية ملتصقة بها (تكلفتها١٢٣) — الأرقام
      // حُذفت قبل الحكم فتُحكم كالعنوان النقي.
      if ((stem === 'تكلفه' || stem === 'كلفه' || stem === 'عموله')
        && c.startsWith(stem.slice(0, -1) + 'ت')
        && suffixes.includes(c.slice(stem.length))) {
        return true;
      }
    }
  }
  return false;
}
// صور الكلمة العربية بردّ الملكية/الإضافة (تكلفتها→تكلفه، بياناتها→
// بيانات، اعتمادها→اعتماد، سعره→سعر) — للعبارات نصًّا ومهيكلًا.
function sanitizedArVariants(w: string) {
  const vs = new Set([w]);
  const mPoss = w.match(
    /^(.+ت)(اهما|اكما|يهما|يكما|اها|اهم|اهن|اكم|اكن|انا|يها|يهم|يهن|يكم|يكن|ينا|هما|كما|ها|هم|هن|كم|كن|نا|اه|اك|اي|يه|يك|ه|ي|ك)?$/);
  if (mPoss && mPoss[1].length >= 3) vs.add(mPoss[1].slice(0, -1) + 'ه');
  const mPron = w.match(/^(.+?)(هما|كما|ها|هم|هن|كم|كن|نا)$/);
  if (mPron && mPron[1].length >= 2) vs.add(mPron[1]);
  const mPronSingle = w.match(/^(.{3,})(ه|ي|ك)$/);
  if (mPronSingle) vs.add(mPronSingle[1]);
  // ملكية همزة الشراء (شرائها/شرائه/شرائي/شرائهم تُطبّع شرايها/
  // شرايه/شرايي/شرايهم): ردّ الضمير ثم ياء الهمزة لصورة شرا في
  // العبارة، جمعًا ومفردًا (أسعار شرائها/سعر شرائه/قيم شرائهم).
  for (const v of [...vs]) {
    if (v.length >= 4 && v.endsWith('ي')) vs.add(v.slice(0, -1));
  }
  return [...vs];
}
function redactSanitizedAuditDetails(text: string): string {
  const out = String(text == null ? '' : text);
  if (!out) return out;
  const cutFrom = (start: number) => {
    let s = start;
    while (s > 0 && '["\'«“([{'.includes(out[s - 1])) s -= 1;
    return out.slice(0, s) + '[محذوف]';
  };
  const isArabicWord = (w: string) => /^[\u0621-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFF]/
    .test(sanitizedStripInvisible(sanitizedFoldLatin(String(w)))
      .replace(/^[0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]+/, ''));
  // مفتاح الكلمة بعد التطبيع: خفيات تُحذف، أرقام بكل صورها تُحذف
  // (ملتصقة أولًا أو آخرًا أو داخلًا: 2cost/cost١٢٣/co١st/التكل١فة
  // تُحكم كالعنوان النقي)، وحروف كاملة العرض/عربية تقديمة تُطوى.
  const wordKey = (w: string) => {
    if (/^[A-Za-z0-9]+$/.test(w)) {
      return w.toLowerCase().replace(/[0-9]/g, '');
    }
    return isArabicWord(w)
      ? sanitizedNormAr(w).replace(/[0-9]/g, '')
      : sanitizedNormDigits(sanitizedStripInvisible(
        sanitizedFoldLatin(String(w)))).toLowerCase().replace(/[0-9]/g, '');
  };
  const secretWordCache = new Map<string, boolean>();
  const isSecretWord = (w: string) => {
    if (secretWordCache.has(w)) return secretWordCache.get(w) as boolean;
    const result = isSecretWordUncached(w);
    secretWordCache.set(w, result);
    return result;
  };
  const isSecretWordUncached = (w: string) => {
    if (isArabicWord(w)) {
      // عنوان عربي مدمج بتطويل/رقم (كلمةـالسر/سعر١الشراء) يُحكم
      // كعبارة مضغوطة، لا كجذر وحده.
      return SANITIZED_PHRASE_COMPACT.has(
        sanitizedNormAr(w).replace(/[0-9]/g, ''))
        || sanitizedArWordSecret(w);
    }
    const core = sanitizedNormDigits(sanitizedStripInvisible(
      sanitizedFoldLatin(String(w))));
    const stripped = core.replace(/[0-9]/g, '');
    const leet = core.replace(/[013457]/g,
      (d) => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's',
        '7': 't' } as Record<string, string>)[d]);
    const noArDigits = sanitizedStripInvisible(
      sanitizedFoldLatin(String(w)))
      .replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, '');
    // رقم عربي داخل 2fa أو مكان رقمها (٢fa/f٢a/2f٤) عنوان واحد.
    if ([core, noArDigits, leet].some((v) => /^2fa$/i.test(v))
      || /^[a-z]2[a-z]$/i.test(core)) return true;
    const innocent = (v: string) =>
      SANITIZED_INNOCENT_SINGLE.has(v.toLowerCase())
      || SECRET_KEY_ALLOWLIST.has(v.toLowerCase());
    if (innocent(stripped) || innocent(leet)) return false;
    const secretCore = (v: string) => {
      const lower = v.toLowerCase();
      if (SANITIZED_LABEL_COMPACT.has(lower)
        || SANITIZED_PHRASE_COMPACT.has(lower)) return true;
      // cost/profit/pwd رمزًا كاملًا داخل camel أو بلاحقة أرقام فقط:
      // unitCost123/totalProfit2024/userPwd123 سرّية، وcostume/
      // profitable/nonprofit/cost123abc/mycost123/xpwd بريئة في النص
      // الحر (اسم حقل xpwd يبقى مسحوبًا بمصنّف الأسماء وحده).
      const subs = v.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .split(/[^A-Za-z0-9]+/).filter(Boolean)
        .map((s) => s.toLowerCase().replace(/\d+$/, ''));
      if (subs.some((s) => ['cost', 'costs', 'profit', 'profits', 'pwd',
        'margin', 'margins', 'markup', 'markups', 'earning',
        'earnings', 'gain', 'gains', 'profitability', 'income',
        'incomes', 'cogs', 'roi', 'surplus', 'surpluses', 'commission',
        'commissions', 'payout', 'payouts', 'dividend', 'dividends',
        'ebitda', 'bonus', 'bonuses', 'salary', 'salaries']
        .includes(s))) {
        return true;
      }
      // ربح ببادئة/لاحقة قصيرة ملتصقة (myprofit/xprofit/profitsx/
      // myprofits) سرّي، وprofitable/nonprofit/myprofitable بريئة.
      if (/^[a-z]{0,2}profits?[a-z]?$/.test(lower)) return true;
      if (/^[a-z]{2,}pwd$/.test(lower)) return true;
      return isSecretNamedKey(v.replace(/pwd/gi, ''));
    };
    const coreAlt = sanitizedNormDigits(sanitizedStripInvisible(
      sanitizedFoldLatin(String(w), true)));
    return [core, stripped, leet, coreAlt,
      coreAlt.replace(/[0-9]/g, '')].some(secretCore);
  };
  const leetKey = (w: string) => {
    if (/^[A-Za-z0-9]+$/.test(w)) {
      return w.toLowerCase().replace(/[013457]/g,
        (d) => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's',
          '7': 't' } as Record<string, string>)[d])
        .replace(/[0-9]/g, '');
    }
    return isArabicWord(w) ? wordKey(w)
      : sanitizedNormDigits(sanitizedStripInvisible(
        sanitizedFoldLatin(String(w)))).toLowerCase()
        .replace(/[013457]/g, (d) => ({ '0': 'o', '1': 'i', '3': 'e',
          '4': 'a', '5': 's', '7': 't' } as Record<string, string>)[d])
        .replace(/[0-9]/g, '');
  };
  // مفتاح برّي: رقم داخلي بين حرفين (w1rd/k9y/k٣y) حرف مجهول
  // واحد لا حرف leet ثابت وحده — الرمز/الرقم المموّه قد يقوم مقام
  // أي حرف (w@rd=word لا ward، وk@y=key لا kay).
  const wildKey = (w: string) => {
    if (isArabicWord(w)) return wordKey(w);
    return sanitizedNormDigits(sanitizedStripInvisible(
      sanitizedFoldLatin(String(w)))).toLowerCase()
      .replace(/([a-z])[0-9]+(?=[a-z])/g, '$1\u0001')
      .replace(/[0-9]/g, '');
  };
  const joinedCache = new Map<string, boolean>();
  // فاصل رمزي/شبيه حرفي داخل العنوان (p@ssword/pa$$word/
  // p\u0430ssword) يُطوى لحرفه في ضمّ leet وحده.
  const sepLeet = (sep: string) => [...sep].map((c) => ({
    '@': 'a', '$': 's', '!': 'i', '+': 't', '\u20AC': 'e',
    '\u00A3': 'l', '\u00A5': 'y', '\u0430': 'a', '\u0435': 'e',
    '\u043E': 'o', '\u0440': 'p', '\u0441': 'c', '\u0443': 'y',
    '\u0445': 'x', '\u043A': 'k', '\u043C': 'm', '\u043D': 'h',
    '\u0442': 't', '\u0432': 'b', '\u03B1': 'a', '\u03B5': 'e',
    '\u03BF': 'o', '\u03C1': 'p', '\u03C4': 't', '\u03C5': 'u',
    '\u03C7': 'x'
  } as Record<string, string>)[c] || '').join('');
  // فاصل رمزي بين حرفين (w@rd/k@y/w#rd) حرف مجهول واحد لكل رمز؛
  // الفواصل البنيوية (مسافة/نقطة/شرطة/قوس/اقتباس) ليست حرفًا.
  const sepWild = (sep: string) => ([...sanitizedStripInvisible(sep)]
    .some((c) => !/[\s._\-/|;,:()[\]{}<>"'«»]/.test(c))
    ? '\u0001' : '');
  const SANITIZED_JOINED_BY_LEN = new Map<number, string[]>();
  for (const s of SANITIZED_JOINED_SECRET) {
    const arr = SANITIZED_JOINED_BY_LEN.get(s.length);
    if (arr) arr.push(s);
    else SANITIZED_JOINED_BY_LEN.set(s.length, [s]);
  }
  const joinedWildCache = new Map<string, boolean>();
  const isJoinedWildSecret = (pattern: string) => {
    if (!pattern.includes('\u0001')) return false;
    if (joinedWildCache.has(pattern)) {
      return joinedWildCache.get(pattern) as boolean;
    }
    // الرمز قد يكون حرفًا مجهولًا أو مجرد فاصل (w@r@d) — تُجرّب
    // حذف أي مجموعة منه وبقاء الباقي حرفًا.
    const wildCount = [...pattern]
      .filter((c) => c === '\u0001').length;
    const patterns = [pattern];
    if (wildCount <= 8) {
      for (let mask = 1; mask < (1 << wildCount); mask++) {
        let seen = 0;
        patterns.push([...pattern].filter((c) => c !== '\u0001'
          || !(mask & (1 << seen++))).join(''));
      }
    }
    const result = patterns.some((p) => {
      const cands = SANITIZED_JOINED_BY_LEN.get(p.length) || [];
      return cands.some((s) => [...p].every(
        (c, idx) => c === '\u0001' || c === s[idx]));
    });
    joinedWildCache.set(pattern, result);
    return result;
  };
  // حكم الضمّ المقسّم: مطابقة عنوان كامل لا substring — فلا يبتلع
  // inn قبل a.p.i key لأن innapikey يحوي apikey، بل يُقطع من a.
  const isJoinedSecret = (joined: string) => {
    if (joinedCache.has(joined)) return joinedCache.get(joined) as boolean;
    const result = SANITIZED_JOINED_SECRET.has(joined)
      || (isArabicWord(joined) && sanitizedArWordSecret(joined));
    joinedCache.set(joined, result);
    return result;
  };
  const tokens: Array<{ word: string; start: number; end: number;
    key: string; keyAlt: string; leetKey: string;
    wildKey: string }> = [];
  // رموز لاتينية بكل رسومها (رياضي/محاط/سيريلي/يوناني/صغير)
  // رمز واحد يُطوى قبل الحكم، والعربية وحدها كما كانت.
  const tokenRe = /[0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]*(?:[A-Za-z\u00C0-\u024F\u0250-\u02FF\u0300-\u036F\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u13A0-\u13FF\u1AB0-\u1AFF\u1D00-\u1DBF\u1DC0-\u1DFF\u1E00-\u1EFF\u1F00-\u1FFF\u2070-\u209F\u20D0-\u20FF\u2100-\u214F\u2460-\u24FF\u2C80-\u2CFF\u2DE0-\u2DFF\uA640-\uA69F\uA730-\uA7FF\uAB30-\uABBF\uFB00-\uFB06\uFE20-\uFE2F\uFF21-\uFF3A\uFF41-\uFF5A]|\uD835[\uDC00-\uDFFF]|\uD83C[\uDD30-\uDDFF])(?:[A-Za-z\u00C0-\u024F\u0250-\u02FF\u0300-\u036F\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u13A0-\u13FF\u1AB0-\u1AFF\u1D00-\u1DBF\u1DC0-\u1DFF\u1E00-\u1EFF\u1F00-\u1FFF\u2070-\u209F\u20D0-\u20FF\u2100-\u214F\u2460-\u24FF\u2C80-\u2CFF\u2DE0-\u2DFF\uA640-\uA69F\uA730-\uA7FF\uAB30-\uABBF\uFB00-\uFB06\uFE20-\uFE2F\uFF21-\uFF3A\uFF41-\uFF5A0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]|\uD835[\uDC00-\uDFFF]|\uD83C[\uDD30-\uDDFF])*|[0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]+[\u0621-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFF][\u0621-\u064A\u0660-\u0669\u066E-\u06D3\u06F0-\u06F9\uFF10-\uFF19\u064B-\u065F\u0670\u0640\uFB50-\uFDFF\uFE70-\uFEFF]*|[\u0621-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFF][\u0621-\u064A\u0660-\u0669\u066E-\u06D3\u06F0-\u06F9\uFF10-\uFF19\u064B-\u065F\u0670\u0640\uFB50-\uFDFF\uFE70-\uFEFF]*/g;
  let m;
  while ((m = tokenRe.exec(out)) !== null) {
    tokens.push({ word: m[0], start: m.index, end: m.index + m[0].length,
      key: wordKey(m[0]),
      keyAlt: isArabicWord(m[0]) ? wordKey(m[0])
        : sanitizedNormDigits(sanitizedStripInvisible(
          sanitizedFoldLatin(m[0], true))).toLowerCase()
          .replace(/[0-9]/g, ''),
      leetKey: leetKey(m[0]), wildKey: wildKey(m[0]) });
  }
  // كلمتا عنوان متجاورتان بأي فاصل قصير (مسافة/NBSP/تاب/_/-/=/|/;/،/
  // قوس/اقتباس) عنوان واحد — فلا يفلت api|key أو license;code أو
  // كلمة|السر بتغيير الفاصل وحده.
  const adjacent = (a: { word: string; start: number; end: number }, b: { word: string; start: number; end: number }) => {
    if (b.start - a.end > 256) return false;
    const sep = sanitizedStripInvisible(out.slice(a.end, b.start));
    return sep.length <= 8
      && !/[A-Za-z0-9\u00C0-\u024F\u0250-\u02FF\u0300-\u036F\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u0600-\u06FF\u13A0-\u13FF\u1AB0-\u1AFF\u1D00-\u1DBF\u1DC0-\u1DFF\u1E00-\u1EFF\u1F00-\u1FFF\u2070-\u209F\u20D0-\u20FF\u2100-\u214F\u2460-\u24FF\u2C80-\u2CFF\u2DE0-\u2DFF\uA640-\uA69F\uA730-\uA7FF\uAB30-\uABBF\uFB00-\uFB06\uFB50-\uFDFF\uFE20-\uFE2F\uFE70-\uFEFF\uFF21-\uFF3A\uFF41-\uFF5A\uFF10-\uFF19\uD835\uD83C]/.test(sep);
  };
  // تجاور العنوان المقسّم وحده: فاصل بلا حروف مهما طال (مسافة/
  // نقطة/شرطة/خفي/رقم مموّه، ولو أكثر من ٣٢ حرفًا) — طول الفاصل
  // لا يحمي عنوانًا مقسّمًا. لا يُستخدم لحماية مركّب بريء، فلا
  // ينجو cost بعد low 123؛ المركّب البريء غير المقسّم ينجو بفحصه
  // قبل الضمّ، وحجب بريء مقسّم بفاصل طويل مقبول أمنيًا. يُحسب مرة
  // لكل زوج متجاور فلا تتكرر كلفة الفواصل الطويلة.
  const splitAdj = [];
  const sepLeetPart = [];
  const sepWildPart = [];
  for (let k = 0; k + 1 < tokens.length; k++) {
    const sep = out.slice(tokens[k].end, tokens[k + 1].start);
    splitAdj.push(!/[A-Za-z\u00C0-\u024F\u0250-\u02FF\u0300-\u036F\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u0621-\u064A\u066E-\u06D3\u13A0-\u13FF\u1AB0-\u1AFF\u1D00-\u1DBF\u1DC0-\u1DFF\u1E00-\u1EFF\u1F00-\u1FFF\u2070-\u209F\u20D0-\u20FF\u2100-\u214F\u2460-\u24FF\u2C80-\u2CFF\u2DE0-\u2DFF\uA640-\uA69F\uA730-\uA7FF\uAB30-\uABBF\uFB00-\uFB06\uFB50-\uFDFF\uFE20-\uFE2F\uFE70-\uFEFF\uFF21-\uFF3A\uFF41-\uFF5A\uD835\uD83C]/
      .test(sanitizedStripInvisible(sep)));
    sepLeetPart.push(sepLeet(sep));
    sepWildPart.push(sepWild(sep));
  }
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    {
      // علامة قيمة مشفّرة enc1/scrypt ورقم عربي داخلها أو مكان
      // رقمها (e١nc1/en١c/enc١/scr١ypt/٥crypt/scrypt١٢٣).
      const rawTok = sanitizedStripInvisible(sanitizedFoldLatin(tok.word));
      const normTok = sanitizedNormDigits(rawTok).toLowerCase();
      const noArTok = rawTok
        .replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, '')
        .toLowerCase();
      const leetTok = normTok.replace(/[013457]/g,
        (d) => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's',
          '7': 't' } as Record<string, string>)[d]);
      const strippedTok = normTok.replace(/[0-9]/g, '');
      const marker = [normTok, noArTok, leetTok]
        .some((v) => /^(enc1|scrypt)$/.test(v))
        || (/\d/.test(normTok) && /^(enc|scrypt)$/.test(strippedTok));
      if (marker && /^\s*[:：=]/.test(out.slice(tok.end, tok.end + 8))) {
        return cutFrom(tok.start);
      }
    }
    // ملكية بصمة بسياق عنوان فقط (بصمته:/بصمتها=/بصمتي:/بصمتاهما:)
    // تُقطع، وبصمته واضحة بلا عنوان تنجو حرفيًا.
    if (/^[وفلب]?(ال)?بصم(ات(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?|ت(ا|ي)?(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?)$/.test(tok.key)
      && /^\s*[:\uFF1A=]/.test(out.slice(tok.end, tok.end + 8))) {
      return cutFrom(tok.start);
    }
    if (tok.key === 'enc'
      && /^[\s._\-]*[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]*[1\u0661\u06F1\uFF11](?![0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19])\s*[:：=]/.test(
        out.slice(tok.end, tok.end + 64))) {
      return cutFrom(tok.start);
    }
    if (tok.key === 'f' && i + 1 < tokens.length
      && tokens[i + 1].key === 'a' && splitAdj[i]) {
      const sepFa = out.slice(tok.end, tokens[i + 1].start);
      const twoFaSplit = out.slice(Math.max(0, tok.start - 16), tok.start)
        .match(/[2\u0662\u06F2\uFF12][\s._\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF-]*$/);
      if (/[2\u0662\u06F2\uFF12]/.test(sepFa)) {
        return cutFrom(tok.start);
      }
      if (twoFaSplit) return cutFrom(tok.start - twoFaSplit[0].length);
    }
    if (tok.key === 'fa' || tok.key === 'factor') {
      const twoFa = out.slice(Math.max(0, tok.start - 16), tok.start)
        .match(/[2\u0662\u06F2\uFF12][\s._\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF-]*$/);
      if (twoFa) return cutFrom(tok.start - twoFa[0].length);
    }
    {
      let innocentPhraseLen = 0;
      for (let n = 5; n >= 3; n--) {
        if (i + n > tokens.length) continue;
        let chain = true;
        for (let k = i; k < i + n - 1; k++) {
          if (!adjacent(tokens[k], tokens[k + 1])) {
            chain = false; break;
          }
        }
        if (chain && SANITIZED_INNOCENT_PHRASES.has(
          tokens.slice(i, i + n).map((t) => t.key).join(' '))) {
          innocentPhraseLen = n; break;
        }
      }
      if (innocentPhraseLen) {
        const j = i + innocentPhraseLen;
        if (j < tokens.length && adjacent(tokens[j - 1], tokens[j])
          && (['code', 'codes', 'key', 'keys']
            .includes(tokens[j].key)
            || isSecretWord(tokens[j].word))) {
          const compoundSuffix = ['code', 'codes', 'key', 'keys']
            .includes(tokens[j].key)
            && !isSecretWord(tokens[j].word);
          return cutFrom(compoundSuffix ? tok.start : tokens[j].start);
        }
        i += innocentPhraseLen - 1;
        continue;
      }
    }
    if (i + 1 < tokens.length && adjacent(tok, tokens[i + 1])) {
      const pair = tok.key + ' ' + tokens[i + 1].key;
      if (SANITIZED_INNOCENT_PAIRS.has(pair)) {
        const j = i + 2;
        if (j < tokens.length && adjacent(tokens[j - 1], tokens[j])
          && (['code', 'codes', 'key', 'keys']
            .includes(tokens[j].key)
            || isSecretWord(tokens[j].word))) {
          // ذيل سرّي ملتصق بمركّب بريء: عنوان مستقل (profit/token)
          // يُقطع من عنده وينجو المركّب البريء قبله، وcode/key
          // الملتصقان (seed variety code) عنوان سرّي واحد يُقطع
          // من أوله.
          const compoundSuffix = ['code', 'codes', 'key', 'keys']
            .includes(tokens[j].key)
            && !isSecretWord(tokens[j].word);
          return cutFrom(compoundSuffix ? tok.start : tokens[j].start);
        }
        i += 1;
        continue;
      }
    }
    for (let n = 3; n >= 2; n--) {
      if (i + n > tokens.length) continue;
      let chain = true;
      for (let k = i; k < i + n - 1; k++) {
        if (!adjacent(tokens[k], tokens[k + 1])) { chain = false; break; }
      }
      if (!chain) continue;
      // ملكية/إضافة بالتاء أو ضمير (كلمت/كلمتها السر، بصمته
      // الجهاز، عبارته الاسترداد، سعر تكلفتها، كلمة سرها) تُردّ
      // لصورة العبارة، وكلمته/بصمته وحدهما بريئتان بلا عبارة.
      const variants = tokens.slice(i, i + n).map(
        (t) => [...sanitizedArVariants(t.key),
          ...sanitizedArVariants(t.keyAlt)]);
      let combos = [''];
      for (const vs of variants) {
        combos = combos.flatMap((p) => vs.map(
          (v) => (p ? p + ' ' + v : v)));
      }
      // جمع إنجليزي للعبارة (signing keys/master keys) يُردّ لمفرده
      if (combos.some((p) => SANITIZED_PHRASES_NORM.has(p)
        || SANITIZED_PHRASES_NORM.has(p.split(' ').map(
          (w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)
        ).join(' ')))) {
        return cutFrom(tok.start);
      }
    }
    // عنوان مقسّم/مموّه: ضمّ مفاتيح الرموز المتجاورة بلا حروف في
    // الفاصل وحكم الضمّ كعنوان واحد (pass word/a.p.i key/c o s t/
    // passw\u200bord/co١st/التكل فة/كلم ة السر). المركّب البريء
    // فُحص قبله فينجو، والضمّ البريء (product code/pass through)
    // لا يُقطع لأن حكمه بريء.
    {
      let joined = '';
      let joinedAlt = '';
      let joinedLeet = '';
      let joinedWild = '';
      for (let j = i; j < Math.min(tokens.length, i + 20); j++) {
        if (j > i && !splitAdj[j - 1]) break;
        joined += tokens[j].key;
        joinedAlt += tokens[j].keyAlt;
        joinedLeet += (j > i ? sepLeetPart[j - 1] : '')
          + tokens[j].leetKey;
        joinedWild += (j > i ? sepWildPart[j - 1] : '')
          + tokens[j].wildKey;
        if (joined.length > 40 && joinedLeet.length > 40
          && joinedWild.length > 40) break;
        // علامة enc مقسّمة (e n c ١:/e.n.c.1:) قبل رقمها وقيمتها.
        if (joined === 'enc'
          && /^[\s._\-]*[1\u0661\u06F1\uFF11](?![0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19])\s*[:：=]/
            .test(out.slice(tokens[j].end, tokens[j].end + 64))) {
          return cutFrom(tok.start);
        }
        if (j > i && (isJoinedSecret(joined)
          || isJoinedSecret(joinedAlt)
          || isJoinedSecret(joinedLeet)
          || isJoinedWildSecret(joinedWild))) {
          return cutFrom(tok.start);
        }
      }
    }
    if (isSecretWord(tok.word)) {
      // عنوان snake/kebab واحد (settings_password/manual_unit_cost):
      // القطع من أوله لا من رمزه السرّي الأخير وحده.
      let k = i;
      while (k > 0
        && /^[_.-]$/.test(out.slice(tokens[k - 1].end, tokens[k].start))) {
        k -= 1;
      }
      return cutFrom(tokens[k].start);
    }
  }
  return out;
}
// ── تقرير سقوط المجهول: عدد مرات + أسماء مسارات فريدة، بلا قيم ──
function newSanitizedDropReport() {
  return { unknownCount: 0, unknownNames: new Map() };
}
function safeDropName(pathName: string): string {
  const parts = String(pathName || '').split('.');
  // حقل مستقبلي سرّي الاسم (profitTotal): يسقط بقيمته واسمه مقنّعًا.
  const safe = parts.map((p) => (isSecretNamedKey(p) ? '<secret-named>'
    : /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(p) ? p : '<unnamed>'));
  return safe.join('.').slice(0, 160);
}
function noteSanitizedDrop(report: any, pathName: string) {
  if (!report) return;
  report.unknownCount += 1;
  const name = safeDropName(pathName);
  if (report.unknownNames.size < 500 || report.unknownNames.has(name)) {
    report.unknownNames.set(name, (report.unknownNames.get(name) || 0) + 1);
  }
}
function sanitizedDropSummary(report: any): any {
  if (!report || !report.unknownCount) return undefined;
  const names = [...report.unknownNames.keys()].sort();
  return {
    unknownCount: report.unknownCount,
    unknownNames: names.slice(0, 100),
    ...(names.length > 100 ? { unknownNamesTruncated: names.length - 100 } : {}),
    note: 'حقول مجهولة/مستقبلية سقطت من الملف المنقّح وحده (أسماء فقط بلا قيم) — النسخة الكاملة تحتفظ بها حرفيًا'
  };
}

// ── مخطط السماح: سياق → {حقل: سياق فرعي | null قيمة ورقية} ──
// الورقي نص يُحجب عناوينه السرية؛ الرقم/البوليان يمرّ. كائن في موضع ورقي
// أو قائمة كائنات بلا سياق = مجهول البنية فيسقط ويُسمّى.
const SANITIZED_LEAF = null;
function sanitizedFields(names: string[], nested: Record<string, string> = {}): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const n of names) out[n] = SANITIZED_LEAF;
  for (const [k, v] of Object.entries(nested)) out[k] = v;
  return out;
}
const SANITIZED_ITEM_FIELDS = sanitizedFields([
  'productId', 'productName', 'quantity', 'unitPrice', 'total',
  'unitPriceAfterDiscount', 'costUnknown', 'costKnownZero', 'costEstimated',
  'stockShortfall', 'shortfallQty', 'unknownQty', 'discountSharePi'
]);
const SANITIZED_RECEIPT_ITEM_FIELDS = sanitizedFields([
  'productId', 'productName', 'quantity'
]);
const SANITIZED_REP_RETURN_ITEM_FIELDS = sanitizedFields([
  'productId', 'productName', 'quantity', 'unknownQty', 'priceSource'
]);
const SANITIZED_OPENING_ITEM_FIELDS = sanitizedFields([
  'id', 'productId', 'productCode', 'productName', 'unit', 'quantity',
  'costUnknown', 'supplierCompany', 'representativeId', 'representativeName',
  'batchNumber', 'expiryDate', 'notes', 'sourceGroupId'
]);
const SANITIZED_OPENING_GROUP_FIELDS = sanitizedFields(
  ['id', 'supplierCompany', 'representativeId', 'representativeName'],
  { lines: 'openingItems', items: 'openingItems' });
const SANITIZED_ADJUSTMENT_ITEM_FIELDS = sanitizedFields([
  'productId', 'productName', 'unit', 'previousStock', 'deltaQuantity',
  'newStock', 'costUnknown', 'batchNumber', 'expiryDate', 'notes'
]);
const SANITIZED_SCHEMA: Record<string, Record<string, string | null>> = {
  root: sanitizedFields([
    'trialStart', 'trialHighWater', 'damagedNonInvoiceCount',
    'stockMovementsTotal', 'oldestActivityDate', 'stockMovementsTruncated',
    'auditLogsTotal', 'auditLogsTruncated', 'invoiceSeqWarning',
    'tempCleanupNotice', 'pendingUnsavedNotice', 'layerRepairNotice',
    'appliedSyncOpIds', 'damagedInvoiceIds', 'duplicateNumberIds'
  ], {
    customers: 'customers', representatives: 'representatives',
    products: 'products', invoices: 'invoices', collections: 'collections',
    customerSettlements: 'customerSettlements', returns: 'returns',
    stockReceipts: 'stockReceipts', representativeReturns: 'representativeReturns',
    payments: 'payments', expenses: 'expenses', stockMovements: 'stockMovements',
    inventoryLayers: 'inventoryLayers', auditLogs: 'auditLogs',
    openingInventoryDocs: 'openingInventoryDocs',
    openingInventoryAdjustments: 'openingInventoryAdjustments',
    settings: 'settings', license: 'license',
    damagedJsonCells: 'damagedCells', damagedDocuments: 'damagedCells',
    moneyMarks: 'moneyMarks', migrationNotice: 'migrationNotice',
    safeMode: 'capacityNotice', openCapacityNotice: 'capacityNotice',
    exportMeta: 'exportMeta'
  }),
  customers: sanitizedFields(['id', 'syncOpId', 'name', 'phone', 'address',
    'region', 'notes', 'status', 'representativeId', 'openingBalance',
    'openingBalanceDate', 'createdAt', 'updatedAt']),
  representatives: sanitizedFields(['id', 'name', 'phone', 'company', 'region',
    'notes', 'createdAt', 'updatedAt', 'openingBalance', 'openingBalanceDate']),
  products: sanitizedFields(['id', 'syncOpId', 'name', 'tradeName',
    'activeIngredient', 'concentration', 'company', 'unit', 'salePrice',
    'minStock', 'currentStock', 'category', 'notes', 'createdAt', 'updatedAt']),
  invoices: sanitizedFields(['id', 'number', 'customerId', 'customerName',
    'subtotal', 'discount', 'total', 'notes', 'date', 'createdAt', 'updatedAt',
    'printedAt', 'syncOpId', 'paidAmount', 'dataDamaged'], { items: 'items' }),
  collections: sanitizedFields(['id', 'customerId', 'customerName', 'amount',
    'invoiceId', 'date', 'notes', 'createdAt', 'syncOpId']),
  customerSettlements: sanitizedFields(['id', 'customerId', 'customerName',
    'amount', 'invoiceId', 'invoiceNumber', 'date', 'notes', 'createdAt',
    'updatedAt']),
  returns: sanitizedFields(['id', 'invoiceId', 'customerId', 'customerName',
    'total', 'refundAmount', 'discount', 'date', 'notes', 'createdAt',
    'updatedAt', 'cancelled', 'cancelReason', 'cancelledAt', 'cashNotReturned',
    'costUnknown', 'costKnownZero', 'syncOpId', 'dataDamaged'], { items: 'items' }),
  stockReceipts: sanitizedFields(['id', 'representativeId', 'representativeName',
    'paidAmount', 'date', 'notes', 'createdAt', 'dataDamaged'],
    { items: 'receiptItems' }),
  representativeReturns: sanitizedFields(['id', 'representativeId',
    'representativeName', 'paidAmount', 'date', 'notes', 'createdAt',
    'dataDamaged'], { items: 'repReturnItems' }),
  payments: sanitizedFields(['id', 'representativeId', 'representativeName',
    'amount', 'stockReceiptId', 'date', 'notes', 'createdAt']),
  expenses: sanitizedFields(['id', 'category', 'amount', 'date', 'notes',
    'representativeId', 'representativeName', 'createdAt', 'updatedAt']),
  stockMovements: sanitizedFields(['id', 'productId', 'productName', 'type',
    'quantity', 'reference', 'date', 'notes']),
  inventoryLayers: sanitizedFields(['id', 'productId', 'quantity',
    'costUnknown', 'costKnownZero', 'receiptId', 'date', 'availableFrom',
    'seq', 'createdAt']),
  auditLogs: sanitizedFields(['id', 'action', 'entity', 'entityId', 'details',
    'timestamp']),
  openingInventoryDocs: sanitizedFields(['id', 'docNumber', 'openingDate',
    'createdAt', 'updatedAt', 'approvedAt', 'createdBy', 'approvedBy',
    'status', 'entryMode', 'itemCount', 'totalQuantity', 'unknownCostCount',
    'notes', 'dataDamaged'], { groups: 'openingGroups', items: 'openingItems' }),
  openingInventoryAdjustments: sanitizedFields(['id', 'docId', 'docNumber',
    'adjustmentType', 'reason', 'adjustedBy', 'date', 'createdAt', 'notes',
    'dataDamaged'], { items: 'adjustmentItems' }),
  items: SANITIZED_ITEM_FIELDS,
  receiptItems: SANITIZED_RECEIPT_ITEM_FIELDS,
  repReturnItems: SANITIZED_REP_RETURN_ITEM_FIELDS,
  openingItems: SANITIZED_OPENING_ITEM_FIELDS,
  openingGroups: SANITIZED_OPENING_GROUP_FIELDS,
  adjustmentItems: SANITIZED_ADJUSTMENT_ITEM_FIELDS,
  settings: sanitizedFields(['name', 'phone', 'address', 'logo', 'currency',
    'invoicePaperSize', 'openingCostSelfEntryAckAt']),
  // صف الترخيص كله حالة جهاز — لا حقل منه يخرج منقّحًا (معروفًا كان أو مجهولًا)
  license: {},
  damagedCells: sanitizedFields(['table', 'id', 'field', 'error']),
  moneyMarks: sanitizedFields(['table', 'id', 'at'], { fields: 'moneyMarkFields' }),
  moneyMarkFields: sanitizedFields(['field', 'raw', 'readings']),
  migrationNotice: sanitizedFields(['count', 'timestamp'],
    { renames: 'migrationRenames' }),
  migrationRenames: sanitizedFields(['invoiceId', 'oldNumber', 'newNumber']),
  capacityNotice: sanitizedFields(['state', 'count', 'wall', 'limit', 'message']),
  exportMeta: sanitizedFields(['kind', 'mode', 'label', 'costsStripped',
    'includesCosts', 'includesLicenseCode', 'includesProfitPassword',
    'sensitive', 'safeMode', 'exportedAt', 'formatVersion', 'digest'],
    { sectionCounts: 'sectionCounts', sectionDigests: 'sectionDigests',
      sanitizedDropped: 'sanitizedDropped' }),
  sanitizedDropped: sanitizedFields(['unknownCount', 'unknownNames',
    'unknownNamesTruncated', 'note'])
};
// known-but-sensitive: يسقط بلا تسمية في تقرير المجهول (تكلفة/سر/جهاز معروف)
const SANITIZED_KNOWN_SENSITIVE = new Set([
  ...SANITIZED_STRIP_KEYS,
  'costAtSale', 'cost_at_sale', 'unit_cost', 'manual_unit_cost',
  'costEstimatedCost', 'consumedLayers', 'consumed_layers', 'returnCostParts',
  'return_cost_parts', 'cost_parts', 'restored_layers',
  'restoredLayers', 'costParts', 'manualUnitCost', 'unitCost', 'purchasePrice',
  'totalCost', 'totalValue', 'totalValuedAmount', 'profitPassword',
  'settingsPasswordHash', 'hasProfitPassword', 'licenseCode', 'machineId',
  'hwFingerprint', 'legacyPaidAt', 'machineIdHash', 'lastSeenAt',
  'expiryBasis', 'activated', 'type', 'expiresAt', 'activatedAt', 'state',
  'stateMessage', 'stateReasons', 'canRead', 'canWrite', 'canBackupExport',
  'codeStatus', 'machineIdSource', 'persisted', 'uiPreferences',
  'backupConfig', 'databaseTables', 'databaseSchema', 'externalModification',
  'otherProfileNotice', '__loadRevision', 'preview', 'payload',
  'payload_json', 'op_payload', 'itemsLoaded'
]);
function sanitizeKnownValue(v: any, context: string | null, report: any, pathName: string): any {
  if (typeof v === 'string') return redactSanitizedAuditDetails(v);
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    // قائمة في سياق كائنات: كل عنصر بنفس السياق؛ قائمة ورقية (أسماء/أرقام)
    // تمرّ عناصرها الورقية وتسقط الكائنات المجهولة البنية.
    return v.map((x: any) => {
      if (x && typeof x === 'object' && !Array.isArray(x) && context === SANITIZED_LEAF) {
        noteSanitizedDrop(report, pathName);
        return undefined;
      }
      return sanitizeKnownValue(x, context, report, pathName);
    }).filter((x: any) => x !== undefined);
  }
  const schema = context ? SANITIZED_SCHEMA[context] : undefined;
  if (!schema) { noteSanitizedDrop(report, pathName); return undefined; }
  const out: any = {};
  for (const [k, val] of Object.entries(v)) {
    if (val === undefined) continue;
    const childPath = pathName ? pathName + '.' + k : k;
    if (!(k in schema)) {
      // معروف حساس يسقط صامتًا من التقرير؛ المجهول أيًّا كان اسمه يُسمّى
      if (!SANITIZED_KNOWN_SENSITIVE.has(k)) {
        noteSanitizedDrop(report, childPath);
      }
      continue;
    }
    const childContext = schema[k];
    if (childContext === SANITIZED_LEAF) {
      if (val && typeof val === 'object') {
        // بنية مجهولة داخل حقل ورقي معروف (قائمة ورقية تمرّ، كائن يسقط)
        if (Array.isArray(val) && val.every((x: any) => !x || typeof x !== 'object')) {
          out[k] = val.map((x: any) => sanitizeKnownValue(x, SANITIZED_LEAF, report, childPath));
        } else {
          noteSanitizedDrop(report, childPath);
        }
        continue;
      }
      out[k] = sanitizeKnownValue(val, SANITIZED_LEAF, report, childPath);
    } else if (childContext === 'sectionCounts' || childContext === 'sectionDigests') {
      // خريطة أقسام معروفة فقط: اسم قسم مجهول لا يخرج ولو عدّادًا
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const map: any = {};
      for (const [sec, n] of Object.entries(val)) {
        const base = sec.split('.')[0];
        if (base in SANITIZED_SCHEMA.root || base === 'databaseTables') {
          if (typeof n === 'number' || typeof n === 'string') map[sec] = n;
        } else noteSanitizedDrop(report, childPath + '.' + sec);
      }
      out[k] = map;
    } else if (childContext === 'moneyMarkFields') {
      // علامة مبلغ على حقل تكلفة/سر تسقط كلها (raw يحمل الرقم نفسه)
      const rows = Array.isArray(val) ? val : [];
      out[k] = rows.filter((f: any) => {
        const fname = String((f && f.field) || '');
        const ok = ['openingBalance', 'salePrice', 'subtotal', 'discount',
          'total', 'amount', 'refundAmount', 'paidAmount'].includes(fname);
        if (!ok) noteSanitizedDrop(report, childPath + '.' + (fname || '<unnamed>'));
        return ok;
      }).map((f: any) => sanitizeKnownValue(f, 'moneyMarkFields', report, childPath));
    } else {
      const cleaned = sanitizeKnownValue(val, childContext, report, childPath);
      if (cleaned !== undefined) out[k] = cleaned;
    }
  }
  return out;
}
/**
 * المنقّح التصديري: قائمة سماح بالمخطط المعروف وحده.
 * context: 'root' أو اسم قسم/سياق فرعي. report اختياري لتقرير السقوط.
 */
function stripSanitizedDeep(v: any, context = 'root', report: any = null): any {
  const ctx = SANITIZED_SCHEMA[context] ? context : 'root';
  const cleaned = sanitizeKnownValue(v, ctx, report, ctx === 'root' ? '' : ctx);
  return cleaned === undefined ? (Array.isArray(v) ? [] : {}) : cleaned;
}
export function exportToJSON(mode: 'full' | 'sanitized' = 'full', uiPreferences?: any): string {
  const data: any = loadData();
  // تصدير حرفي: ذاكرة الشاشة تحمل نافذة تدقيق/حركات مقصوصة (500/10000).
  // كتابة ملف منها كان يضيّع الباقي صامتًا — يُرفض بالاسم ويُوجَّه لتصدير
  // قاعدة البيانات المتدفق الذي يقرأ كل الصفوف من القرص.
  if (data.auditLogsTruncated || data.stockMovementsTruncated) {
    throw new Error(
      `التصدير من الذاكرة ناقص: سجل التدقيق ${data.auditLogs?.length || 0} من أصل ${data.auditLogsTotal ?? '?'} وحركات المخزون ${data.stockMovements?.length || 0} من أصل ${data.stockMovementsTotal ?? '?'} — استخدم تصدير JSON من الإعدادات (يقرأ القاعدة كاملة) حتى لا يضيع صف.`
    );
  }
  if ((data.invoices || []).some((inv: any) => inv && inv.itemsLoaded === false)) {
    throw new Error('بنود بعض الفواتير غير محمّلة — التصدير من الذاكرة كان سيكتب بنوداً فارغة. استخدم تصدير قاعدة البيانات.');
  }
  if (mode === 'full') return JSON.stringify({ ...data,
    // الكامل حرفيًا: تفضيلات الواجهة كلها (معروفها ومجهولها) كما هي
    ...(uiPreferences && typeof uiPreferences === 'object'
      ? { uiPreferences } : {}),
    exportMeta: { kind: 'full-json', mode: 'full', label: 'نسخة كاملة تشمل كل شيء (غير مشفرة)', sensitive: true } }, null, 2);
  const strip = (rows: any[]) => (rows || []).map((r: any) => ({ ...r, totalValue: undefined, totalCost: undefined, items: Array.isArray(r?.items) ? r.items.map((it: any) => { const { costAtSale, unitCost, purchasePrice, ...rest } = it || {}; return rest; }) : r?.items }));
  // قائمة سماح بالمخطط المعروف (نفس db.cjs): المجهول يسقط مسمّى،
  // والمعروف البريء ينجو، ونص التدقيق الحر تُحجب عناوينه السرية.
  const dropReport = newSanitizedDropReport();
  const payload = stripSanitizedDeep({ ...data,
    products: (data.products || []).map((p: any) => ({ ...p, purchasePrice: undefined })),
    invoices: strip(data.invoices), returns: strip(data.returns), stockReceipts: strip(data.stockReceipts),
    representativeReturns: strip(data.representativeReturns), openingInventoryDocs: strip(data.openingInventoryDocs),
    inventoryLayers: (data.inventoryLayers || []).map((l: any) => ({ ...l, unitCost: undefined })),
    settings: { ...data.settings, profitPassword: '', settingsPasswordHash: undefined }
  }, 'root', dropReport);
  payload.exportMeta = { kind: 'sanitized-json', mode: 'sanitized', label: 'ملف منقّح للمشاركة (منزوع التكلفة والأسرار)', sensitive: false,
    ...(sanitizedDropSummary(dropReport) ? { sanitizedDropped: sanitizedDropSummary(dropReport) } : {}) };
  return JSON.stringify(payload, null, 2);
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
  return exportToJSON(mode, uiPreferences);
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
  // عالي ١٣ (تحقق 1.7.67): نفس بوابة Electron في مسار المتصفح —
  // عائلة الأقواس/إشارة RTL في أي حقل رقمي تُرفض بالاسم قبل الكتابة،
  // فلا تتخزن نصاً يخرج رصيده +1000. السالب الصريح وحده يمر.
  const signProblem = (value: any): boolean => {
    if (typeof value !== 'string') return false;
    const text = value.trim();
    if (!text) return false;
    // تحقق لاحق ١٣: مرآة Electron — إشارة مع عملة/في الآخر/بعد
    // العملة مرفوضة؛ الملتصقة برقم صريح وحده («-1000») تمرّ.
    const plainSigned = /^[+-]?(?:[\d\u0660-\u0669\u06F0-\u06F9][\d.,\u066B\u066C\u0660-\u0669\u06F0-\u06F9]*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text);
    return /[()（）]/.test(text)
      || /[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C\u2212\u2010-\u2015\uFE58\uFE63\uFF0D]/.test(text)
      || (/[+-]/.test(text) && !plainSigned)
      || /[\d\u0660-\u0669\u06F0-\u06F9]\s+[\d\u0660-\u0669\u06F0-\u06F9]/.test(text);
  };
  const numericSpecs: Array<[string, string, string[], string[]]> = [
    ['customers', 'عميل', ['openingBalance'], []],
    ['representatives', 'مندوب', ['openingBalance'], []],
    ['products', 'صنف', ['purchasePrice', 'salePrice', 'minStock', 'currentStock'], []],
    ['invoices', 'فاتورة', ['subtotal', 'discount', 'total', 'paidAmount'], ['quantity', 'unitPrice', 'total', 'costAtSale']],
    ['returns', 'مرتجع', ['total', 'totalCost', 'refundAmount', 'discount'], ['quantity', 'unitPrice', 'total', 'costAtSale']],
    ['collections', 'تحصيل', ['amount'], []],
    ['customerSettlements', 'تسوية عميل', ['amount'], []],
    ['stockReceipts', 'استلام', ['totalValue', 'paidAmount'], ['quantity', 'unitCost', 'unitPrice', 'total']],
    ['representativeReturns', 'مرتجع مندوب', ['totalValue', 'paidAmount'], ['quantity', 'unitPrice', 'unitCost', 'total']],
    ['payments', 'دفعة', ['amount'], []],
    ['expenses', 'مصروف', ['amount'], []],
    ['inventoryLayers', 'طبقة مخزون', ['quantity', 'unitCost'], []],
    ['stockMovements', 'حركة مخزون', ['quantity'], []],
    ['openingInventoryDocs', 'مستند أول مدة', ['totalValuedAmount', 'totalQuantity'], ['quantity', 'unitCost', 'total']],
    ['openingInventoryAdjustments', 'تسوية أول مدة', [], ['quantity', 'deltaQuantity', 'previousStock', 'newStock', 'unitCost']]
  ];
  const signProblems: string[] = [];
  for (const [key, label, fields, itemFields] of numericSpecs) {
    if (!Array.isArray(raw[key])) continue;
    raw[key].forEach((row: any, index: number) => {
      if (!row || typeof row !== 'object') return;
      const name = String(row.number || row.docNumber || row.name || row.id || `#${index + 1}`);
      for (const field of fields) {
        if (field in row && signProblem(row[field])) {
          signProblems.push(`${label} ${name}: ${field} = «${String(row[field]).trim()}»`);
        }
      }
      if (Array.isArray(row.items)) {
        row.items.forEach((it: any, i: number) => {
          if (!it || typeof it !== 'object') return;
          for (const field of itemFields) {
            if (field in it && signProblem(it[field])) {
              signProblems.push(`${label} ${name} — بند ${i + 1}: ${field} = «${String(it[field]).trim()}»`);
            }
          }
        });
      }
      // تحقق لاحق ١٣: مرآة مسح Electron المتداخل — شرائح التكلفة
      // وunknownQty وتكلفة حركة المخزون ورصيد المندوب في أي عمق،
      // عدا ما فحصته المواصفة في الصف وبنوده.
      const numericKeys = new Set(['openingBalance', 'balance', 'quantity', 'unitCost', 'cost',
        'manualUnitCost', 'costAtSale', 'unitPrice', 'unitPriceAfterDiscount', 'purchasePrice',
        'salePrice', 'total', 'subtotal', 'discount', 'paidAmount', 'amount', 'totalValue',
        'totalCost', 'refundAmount', 'totalValuedAmount', 'minStock', 'currentStock',
        'unknownQty', 'stockShortfall', 'shortfallQty', 'consumedFutureStock', 'deltaQuantity',
        'previousStock', 'newStock', 'totalQuantity', 'discountSharePi', 'seq']);
      const negativeOk = new Set(['openingBalance', 'balance', 'currentStock', 'deltaQuantity', 'previousStock', 'newStock']);
      const walk = (node: any, pathLabel: string, depth: number): void => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach((v: any, i: number) => walk(v, `${pathLabel}[${i + 1}]`, depth)); return; }
        for (const [field, value] of Object.entries(node)) {
          const here = pathLabel ? `${pathLabel}.${field}` : field;
          const covered = (depth === 0 && fields.includes(field))
            || (depth === 1 && pathLabel.startsWith('items[') && itemFields.includes(field));
          if (!covered && numericKeys.has(field) && value !== null && value !== undefined
            && !(typeof value === 'string' && value.trim() === '')) {
            if (signProblem(value)) {
              signProblems.push(`${label} ${name}: ${here} = «${String(value).trim()}»`);
            } else if (typeof value === 'number' && Number.isFinite(value) && value < 0 && !negativeOk.has(field)) {
              signProblems.push(`${label} ${name}: ${here} = ${value} (قيمة سالبة)`);
            } else if (typeof value === 'string' && /^-[\d.]+$/.test(value.trim()) && !negativeOk.has(field)) {
              signProblems.push(`${label} ${name}: ${here} = «${value.trim()}» (قيمة سالبة)`);
            }
          }
          if (value && typeof value === 'object') walk(value, here, depth + 1);
        }
      };
      walk(row, '', 0);
    });
  }
  if (signProblems.length) {
    const named = signProblems.slice(0, 8).join(' · ')
      + (signProblems.length > 8 ? ` و${signProblems.length - 8} غيرها` : '');
    return { ok: false, error: `الاستيراد لم يُنفَّذ: الملف فيه ${signProblems.length} قيمة بأقواس/إشارة ملتبسة مرفوضة في الاستيراد — ${named}. اكتب الرقم صريحاً بإشارته إن كان سالباً. لم يُستبدل شيء ولم تُمس بياناتك.` };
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
  const filledNegative: string[] = [];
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
        .filter((d: any) => isOpeningDocApproved(d))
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
      if (prod && stockMissing && expected !== null && Math.abs(expected) <= 1000000000) {
        filledStockByPid.set(pid, expected);
        filledAbsent.push(`«${prodName}» = ${expected} من ${source}`);
        // متوسط ٣٠ (دمج 1.7.67): الملء السالب لا يمر كرقم عادي في قائمة —
        // تحذير صريح باسمه وقيمته وسببه (بيع فوق المستلم)، وحدّ أقصى للمقدار.
        if (expected < 0) filledNegative.push(`«${prodName}» اتملى رصيده الناقص بقيمة سالبة ${expected} من ${source} — مستنداته باعت/خرجت أكتر ما استلمت بمقدار ${Math.abs(expected)}، راجع مستنداته`);
        rebuild = ownLayers.length === 0;
      } else if (prod && stock !== null && Number.isFinite(stock) && expected !== null && Math.abs(stock - expected) > 0.005) {
        if (stock === 0 && !opts?.fullMode && Math.abs(expected) <= 1000000000) {
          filledStockByPid.set(pid, expected);
          filledZero.push(`«${prodName}» كان صفراً صريحاً وبقى ${expected} من ${source}`);
          if (expected < 0) filledNegative.push(`«${prodName}» اتملى رصيده الصفر بقيمة سالبة ${expected} من ${source} — مستنداته باعت/خرجت أكتر ما استلمت بمقدار ${Math.abs(expected)}، راجع مستنداته`);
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
        if (!(Array.isArray(inv.items) ? inv.items : []).some((it: any) => it && String(it.productId ?? '') === pid)) return inv;
        const items = inv.items.map((it: any, idx: number) => {
          if (!it || String(it.productId ?? '') !== pid) return it;
          const lc = realloc.lineCosts.get(`${inv.id}#${idx}`);
          if (!lc) return it;
          // عالي ٤ (تحقق 1.7.67): الختم رقماً وشرائحَ، والمجهول
          // الصريح في الملف لا يُملأ FIFO — الغياب وحده يُملأ.
          const merged = mergeReallocatedLineCost(it, lc, { fillUnknown: false });
          if (merged.unknown) { unknownLines += 1; } else { fixedLines += 1; }
          return merged.item;
        });
        return { ...inv, items };
      });
    }
  }
  const namedList = (rows: string[]) => rows.slice(0, 8).join('، ') + (rows.length > 8 ? ` و${rows.length - 8} غيرها` : '');
  const warnings: string[] = [];
  if (filledAbsent.length) warnings.push(`أرصدة أصناف كانت غايبة من الملف واتملت (${filledAbsent.length}): ${namedList(filledAbsent)}.`);
  if (filledNegative.length) warnings.push(`⚠️ أرصدة سالبة عند ملء الناقص (${filledNegative.length}): ${namedList(filledNegative)}.`);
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
      let reallocWarnings: string[] = [];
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
          // متوسط ٣٠ (تحقق 1.7.67): تحذيرات إعادة التخصيص (ملء رصيد
          // سالب/اختلاف رصيد مسمّى) كانت تسقط في مسار Electron وحده —
          // المتصفح يمرّرها وElectron يبتلعها. تُحمل للنتيجة كما هي.
          reallocWarnings = Array.isArray(re.warnings) ? re.warnings : [];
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
        message: '✓ نجح الاستيراد',
        warnings: [
          ...(passwordNotice ? [passwordNotice] : []),
          ...(costNote ? [costNote] : []),
          ...reallocWarnings,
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
    return { success: true, message: '✓ نجح الاستيراد', warnings: [...webRe.warnings, ...emptyItemsWarnings], summary };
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
