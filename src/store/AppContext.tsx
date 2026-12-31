import { createWriteGate, writeRequest } from '../lib/writeRequest';
import { UI_PREFERENCES_CHANGED_EVENT, syncUiPreferencesNow } from '../lib/uiPreferencesSync';
import { getDesktopUpdates } from '../lib/desktopUpdates';
import { prepareUpdateFlush } from '../lib/updateFlush';
import { hasUnsavedWork } from '../lib/unsavedWork';
import { installUnsavedNavigationGuard } from '../lib/navigationGuard';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { AppData, StoredInvoiceChange } from '../db/storage';
import { differencePhrase as layerDifferencePhrase } from '../lib/layerCostPhrase';
import { checkProfitPassword, isLegacyDefaultStored, validateNewProfitPassword } from '../lib/profitPassword';
import { registerMutationDrain } from '../db/storage';
import {
  loadData, loadDataAsync, saveData, flushToSqlite, setRestoredDataInMemory, acknowledgeInvoiceSeqWarning, onInvoiceItemsLoaded, ensureInvoiceItems, invoiceItemsState, registerInvoiceItemsData,
  setSaveErrorListener, addAudit, getTrialDaysLeft, isLicenseValid, getStorageMode,
  readUnsavedMarker, clearUnsavedMarker, UNSAVED_MARKER_MESSAGE
} from '../db/storage';
import type {
  Customer, Representative, Product, Invoice, Collection, Return,
  StockReceipt, Payment, RepresentativeReturn, CompanySettings, InventoryLayer,
  OpeningInventoryDocument, OpeningInventoryAdjustment, InvoiceInputRaws, Expense,
  InvoiceUpdateRaws, ReturnInputRaws, CustomerSettlement
} from '../types';
import { generateId, nextLocalInvoiceNumber, todayLocalDate, formatCurrency } from '../lib/utils';
import { syncInvoiceInput, syncReturnInput, syncCollectionInput, syncFailureMessage } from '../lib/syncApply';
import { listFieldIssues, fieldIssuesMessage } from '../lib/fieldTexts';
import { customerUsageCounts, customerRefusalMessage, customerDeleteConfirmMessage } from '../lib/customerDelete';
import { productDeleteUsage, representativeDeleteUsage, invoiceDeleteLinks } from '../lib/deleteGuards';
import { restoreBackupNotice } from '../lib/restoreBackupNotice';
import { readMoney, readUnitRate, moneyAfterGuard, roundRateValue, ambiguousMoneyMessage, ambiguousRateMessage, unreadableMoneyMessage, unreadableRateMessage, toAmount, type MoneyRead, type RateReadReason } from '../lib/amounts';
import { isRateField } from '../lib/moneyMarks';
import { allocateDiscountByLine, alreadyReturnedByLine, netReturnTotalForInvoice, assertDiscountSharesSum } from '../lib/discount';
import { storedTotalDiffNotice } from '../lib/arabicCount';
import { productAuditDetails, zeroPurchaseWarning, purchasePriceBecameZero } from '../lib/productAudit';
import { cancellationNotes, isCancelledReturn, liveReturns, cashKeptMarker } from '../lib/returnCancel';
import { renameCustomerInDocs, renameRepresentativeInDocs, renameProductInDocs } from '../lib/renameInDocs';
import { invoiceLimitViolation, paymentLimitViolation, stockDocumentLimitViolation } from '../lib/limits';
import { priceRepReturnByFifo, repKnownLayers } from '../lib/repReturnPricing';

/**
 * AG-P1-3: هل هذا «تعديل» لا يغيّر شيئاً؟ (فتح فاتورة والضغط على حفظ)
 * يُقارن كل حقل أرسلته الشاشة بما هو مخزَّن، بمقارنة نقدية للأرقام، وبنوداً ببنود.
 * التاريخ (updatedAt) لا يُعدّ تغييراً بذاته، وإلا كان كل حفظ تعديلاً.
 */
/** نفس مقارنة السطر المستخدمة في «بلا تغيير» — مقارنة قيمة، مش وجود حقل. */
function sameInvoiceItems(a: any[] | undefined, b: any[] | undefined): boolean {
  const normVal = (v: any) => (typeof v === 'string' ? 's:' + v.trim() : 'n:' + (v == null ? '' : Number(v)));
  const normItem = (it: any) => [
    String(it && it.productId || ''),
    Number(it && it.quantity) || 0,
    normVal(it && it.unitPrice),
    it && it.total != null ? normVal(it.total) : null,
    it && it.costAtSale != null ? Number(it.costAtSale) : null
  ].join('|');
  return (a || []).map(normItem).join(',') === (b || []).map(normItem).join(',');
}

function invoiceUpdatesAreNoOp(oldInv: Invoice, updates: Partial<Invoice>): boolean {
  // AG-P2-T6 (محرر السطر): القيمة المخزَّنة قد تكون نصاً غامضاً مثل "1.500" وقراءتها الرقمية 1.5 —
  // مقارنتها بالرقم الواصل 1.5 كانت تجعل الحفظ «بلا تغيير»، فلا يُستبدل النص الغامض بالرقم ويبقى وسطه.
  // النص المخزَّن يُقارَن بنصه، والرقم برقمه، فأي كتابة رقمية فوق نص غامض تُعدّ تغييراً.
  const normVal = (v: any) => (typeof v === 'string' ? 's:' + v.trim() : 'n:' + (v == null ? '' : Number(v)));
  const normItem = (it: any) => [
    String(it && it.productId || ''),
    Number(it && it.quantity) || 0,
    normVal(it && it.unitPrice),
    it && it.total != null ? normVal(it.total) : null,
    it && it.costAtSale != null ? Number(it.costAtSale) : null
  ].join('|');
  for (const key of Object.keys(updates || {})) {
    if (key === 'updatedAt') continue;
    if (key === 'items') {
      const next = (updates.items || []).map(normItem).join(',');
      const prev = (oldInv.items || []).map(normItem).join(',');
      if (next !== prev) return false;
      continue;
    }
    const next: any = (updates as any)[key];
    const prev: any = (oldInv as any)[key];
    if (typeof next === 'number' || typeof prev === 'number') {
      if (Math.abs((Number(next) || 0) - (Number(prev) || 0)) >= 0.005) return false;
      continue;
    }
    if (String(next ?? '') !== String(prev ?? '')) return false;
  }
  return true;
}
import { collectionOverpayGate } from '../lib/collectionGate';
import { settlementOverBalanceMessage, settlementInvoiceLinkProblem } from '../lib/customerSettlement';
import { priorReturnsForInvoice } from '../lib/discount';
import { readPaymentDate } from '../lib/paymentDate';
import { consumeFifoLayers, pushInventoryLayer, pushRestoredLayer, restoreCostOf, restorableQuantityOf, restoreConsumedLayers, reallocateProductFifo, getCustomerBalance, isLineCostUnknown, getRepresentativeReturnValue, getStockReceiptValue, getReceiptAffectedInvoices, getRepresentativeBalance, collectedOnInvoice, invoiceRemaining, allocateReturnCostParts, allocateCustomerReturnCostParts, customerReturnLedgers, invoiceLineTotalMismatch, repricedInvoiceMoves, returnSegmentsForLine, settleShortfallParts, hasKnownStampedCost, isExplicitZeroCost, mergeReallocatedLineCost, isOpeningDocApproved, assignUnknownLayerInData, stampedLineSegments, stampedSegmentToPart, lineItemFromStampedSegments, type ReturnCostPart } from '../lib/accounting';
import { customerIsStopped } from '../lib/customerRisk';
import {
  applyOpeningInventoryToData,
  applyOpeningAdjustmentToData,
  recalcOpeningDocTotals,
  openingLineValue,
  roundMoney,
  type ApplyOpeningAdjustmentInput
} from '../lib/openingInventory';
import { appAlert, appConfirm, appConfirmDanger, __setDialogSeamForTest } from '../lib/dialogs';
import { checkDocumentDate, documentDateCheckIfProvided, futureDateWarning } from '../lib/documentDate';
import { representativeDeleteLine, parseRepresentativeDeleteLine, repIdFromLine } from '../lib/representativeAudit';
import { stockShortages, stockShortageWarning, futureStockShortages, futureStockWarning } from '../lib/stockShortage';
import { cashKeptOf } from '../lib/returnCancel';
import { invoiceSaveGate } from '../lib/invoiceSaveGate';

interface AppContextType {
  data: AppData;
  refresh: () => void;
  /** AG-P2-E: قرار المحل على مبلغ غامض — يضبط القيمة الصحيحة ويشيل الوسم في خطوة واحدة */
  resolveMoneyMark: (table: string, id: string, field: string, value: number) => Promise<boolean>;
  // Customers
  addCustomer: (c: Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>) => Promise<boolean>;
  updateCustomer: (id: string, c: Partial<Customer>) => Promise<boolean>;
  deleteCustomer: (id: string) => Promise<boolean>;
  // Representatives
  addRepresentative: (r: Omit<Representative, 'id' | 'createdAt' | 'updatedAt'>) => Promise<boolean>;
  updateRepresentative: (id: string, r: Partial<Representative>) => Promise<boolean>;
  deleteRepresentative: (id: string) => Promise<boolean>;
  /** AG-P2-ص9ب: إصلاح واحد على نتيجة فحص العلاقات — إعادة المندوب من سطر حذفه (هوية فقط، بلا رصيد) */
  restoreRepresentative: (id: string, hint?: { name?: string; docNumber?: string }) => Promise<boolean>;
  /** AG-P2-ص9ب: الإصلاح التاني — نقل أسطر أول المدة اليتيمة إلى مندوب موجود (الملكية تتغيّر، القيمة لا) */
  reassignOpeningLines: (missingRepId: string, targetRepId: string) => Promise<boolean>;
  // Products
  addProduct: (p: Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'currentStock'>) => Promise<boolean>;
  updateProduct: (id: string, p: Partial<Product>) => Promise<boolean>;
  deleteProduct: (id: string) => void;
  /** متوسط ٢٨: إسناد طبقة مجهولة الصنف/التكلفة من شاشة الأصناف */
  assignUnknownLayer: (layerId: string, productId: string, unitCost: number, zeroConfirmed?: boolean) => Promise<boolean>;
  // Invoices
  addInvoice: (inv: Omit<Invoice, 'id' | 'number' | 'createdAt' | 'updatedAt'>, paidAmount?: number, raws?: InvoiceInputRaws, opts?: { shortageGate?: (message: string) => boolean; onShortageWarning?: (message: string) => void }) => Promise<boolean>;
  updateInvoice: (id: string, inv: Partial<Invoice>, raws?: InvoiceUpdateRaws) => Promise<boolean>;
  markInvoicePrinted: (id: string) => Promise<boolean>;
  deleteInvoice: (id: string) => void;
  // Collections
  addCollection: (c: Omit<Collection, 'id' | 'createdAt'>, opts?: { overpayConfirmed?: boolean }) => Promise<boolean>;
  deleteCollection: (id: string) => void;
  // Customer settlements (تسوية عميل — خصم من المديونية بلا كاش)
  addCustomerSettlement: (s: Omit<CustomerSettlement, 'id' | 'createdAt' | 'updatedAt'>, opts?: { overBalanceConfirmed?: boolean }) => Promise<boolean>;
  updateCustomerSettlement: (id: string, s: Partial<CustomerSettlement>, opts?: { overBalanceConfirmed?: boolean }) => Promise<boolean>;
  deleteCustomerSettlement: (id: string) => Promise<boolean>;
  // Returns
  addReturn: (r: Omit<Return, 'id' | 'createdAt' | 'totalCost'>, raws?: ReturnInputRaws) => Promise<boolean>;
  /** حذف مرتجع عميل (قرار المالك 2026-12-29): يعكس المخزون والطبقات والرصيد والربح بالضبط، ويُرفض لو البضاعة الراجعة اتباعت تاني. */
  deleteReturn: (id: string) => Promise<boolean>;
  /** تعديل مرتجع قائم (قرار المالك ١٤ ديسمبر): بديل الإلغاء — يعيد حساب المخزون والطبقات والرصيد بالفرق. */
  updateReturn: (id: string, r: Omit<Return, 'id' | 'createdAt' | 'totalCost'>, raws?: ReturnInputRaws) => Promise<boolean>;
  // Stock Receipts
  addStockReceipt: (s: Omit<StockReceipt, 'id' | 'createdAt' | 'totalValue'> & { paidAmount?: number }) => Promise<boolean>;
  deleteStockReceipt: (id: string, options?: { silent?: boolean }) => Promise<boolean>;
  updateStockReceipt: (id: string, s: Omit<StockReceipt, 'id' | 'createdAt' | 'totalValue'>) => Promise<boolean>;
  /**
   * PC-003 (طلب المدقق ١٤ ديسمبر): خطاف اختياري لتشغيل عملية مزامنة واحدة من أي هيكل اختبار
   * بدون الطابور. نفس الدالة اللي الطابور بيستخدمها، فالتكرار (نفس `opId`) بيتجاهل بنفس القاعدة —
   * يعني الاختبار بيقيس **السلوك الحقيقي** مش نسخة منه.
   */
  applySyncOp: (op: any) => Promise<boolean>;
  // Payments
  addPayment: (p: Omit<Payment, 'id' | 'createdAt'>) => Promise<boolean>;
  deletePayment: (id: string, options?: { silent?: boolean }) => Promise<boolean>;
  updatePayment: (id: string, p: Omit<Payment, 'id' | 'createdAt'>) => Promise<boolean>;
  // Representative Returns (مرتجعات المندوبين)
  addRepresentativeReturn: (r: Omit<RepresentativeReturn, 'id' | 'createdAt'>) => Promise<boolean>;
  /** تعديل مرتجع مندوب (قرار المالك 2026-12-29): نفس تحقق/تسعير الإنشاء مع استبدال الأثر القديم بالضبط. */
  updateRepresentativeReturn: (id: string, r: Omit<RepresentativeReturn, 'id' | 'createdAt'>) => Promise<boolean>;
  deleteRepresentativeReturn: (id: string) => Promise<boolean>;
  // Expenses (المصروفات)
  addExpense: (e: Omit<Expense, 'id' | 'createdAt' | 'updatedAt'>) => Promise<boolean>;
  updateExpense: (id: string, e: Partial<Expense>) => Promise<boolean>;
  deleteExpense: (id: string) => Promise<boolean>;
  // Opening Inventory (بضاعة أول المدة)
  saveOpeningDraft: (doc: OpeningInventoryDocument) => OpeningInventoryDocument;
  deleteOpeningDraft: (id: string) => void;
  approveOpeningInventory: (
    doc: OpeningInventoryDocument,
    approverName?: string
  ) => Promise<{ ok: boolean; error?: string; doc?: OpeningInventoryDocument }>;
  addOpeningAdjustment: (
    input: ApplyOpeningAdjustmentInput
  ) => Promise<{ ok: boolean; error?: string; adjustment?: OpeningInventoryAdjustment }>;
  addQuickProducts: (
    items: Array<{ name: string; company?: string; unit?: string; purchasePrice?: number; salePrice?: number }>,
    raws?: Array<{ purchasePrice?: string; salePrice?: string }>
  ) => Product[];
  // Settings & Auth
  updateSettings: (s: Partial<CompanySettings>) => void;
  verifyProfitPassword: (password: string) => Promise<{ valid: boolean; hasPassword: boolean }>;
  setProfitPassword: (oldPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string; recoveryCode?: string; hasRecoveryCode?: boolean }>;
  regenerateProfitRecoveryCode: (password: string) => Promise<any>;
  resetProfitPasswordWithRecoveryCode: (code: string, newPassword: string) => Promise<any>;
  resetProfitPasswordWithDeveloperCode: (token: string, newPassword: string) => Promise<any>;
  getProfitRecoveryDeviceCode: () => Promise<any>;
  /**
   * AGP-075: إقرار المالك إنه بيدخل تكاليف أول المدة بنفسه من غير كلمة سر أرباح.
   * بيتسجّل في سطر التدقيق بتاريخه، وبيفتح التكاليف في شاشة أول المدة لوحدها.
   */
  acknowledgeOpeningCosts: () => Promise<boolean>;
  clearAllData: (password: string) => Promise<boolean>;
  // License
  trialDaysLeft: number;
  licenseValid: boolean;
  activateLicense: (code: string, machineId: string) => boolean;
  activateLicenseSecure: (code: string, machineId: string) => Promise<{ ok: boolean; message: string; state?: string; canWrite?: boolean }>;
  // Storage
  storageReady: boolean;
  storageError: string | null;
  saveError: string | null;
  saveErrorRetryable: boolean;
  saveNotice: string | null;
  // إشعار عدّاد الفواتير له حقله الخاص: ضغط «فهمت» في لافتة الحفظ لا يمسحه، ولا يُمحى ملفه إلا بإقراره.
  invoiceSeqNotice: string | null;
  acknowledgeInvoiceSeqNotice: () => Promise<void>;
  retryLoadStorage: () => Promise<void>;
  retrySaveStorage: () => Promise<boolean>;
  dismissSaveError: () => void;
  dismissSaveNotice: () => void;
  storageMode: 'sqlite' | 'localStorage';
  // Restore sync
  applyRestoredState: (restoredRaw: any, restoredDarkMode?: boolean | null, dateOpts?: { acceptFuture?: boolean }) => void;
  /** خطاف اختبار: تطبيق عمليات الطابور من الهيكل (وضع الاختبار بس). */
  applyQueuedSyncOps?: (ops: any[]) => Promise<{ opId: string; ok: boolean }[]>;
  /**
   * خطاف اختبار (قرار ١٤ ديسمبر): زرع رد الحوار (`appConfirm`/`appAlert`) لقياس **أن الرفض
   * بيوقف الحفظ**، مش إن الحوار ظهر بس. `undefined` في الإنتاج.
   */
  setDialogSeam?: (seam: { confirm?: ((message: string) => boolean) | null; alert?: ((message: string) => void) | null } | null) => void;
  /** ٤٢(ج): الاستعادة ما بترجّعش إعداد النسخ — اللافتة اللي بتظهر بعدها، و`null` لما مفيش حاجة تتقال */
  restoreBackupNotice: { text: string; autoOff: boolean } | null;
  dismissRestoreBackupNotice: () => void;
  dismissMigrationNotice: () => Promise<void>;
  // Dark mode
  darkMode: boolean;
  toggleDarkMode: () => void;
  setDarkModeExplicit: (val: boolean) => void;
}

// AG-P2-N2: وصف سطر تدقيق يسافر مع الحركة في نفس الحمولة. `kind` للفواتير: التفاصيل (قبل ← بعد)
// تُبنى داخل القاعدة من القيمة المخزَّنة، لا من حساب الشاشة.
type AuditLogRow = { id: string; action: string; entity: string; entityId: string; details: string; timestamp: string };

type AuditSpec =
  | { action: string; entity: string; entityId: string; details: string }
  | { action: string; entity: string; entityId: string; kind: 'invoice-total' | 'invoice-items'; number: string; from: number };

/**
 * «الباقي يرجع لأقدم طبقة» (كسر المراجع، ١٤ ديسمبر): لما نرجّع كمية أكبر من الأجزاء المحفوظة
 * (فاتورة اتعدّلت قبل الحذف)، الجزء الزيادة مالوش هوية استلام — فبدل ما نخلق طبقة جديدة برقم
 * الفاتورة (فتتحسب كأصل تاني)، بنضيفها لأقدم طبقة موجودة للصنف. الهوية الأصلية بتفضل.
 */
function restoreRemainderToOldestLayer(
  layers: InventoryLayer[], productId: string, quantity: number, item: any, date: string,
  fallbackReceiptId = ''
): InventoryLayer[] {
  const { unknown } = restoreCostOf(item);
  const idx = layers.findIndex(l => l.productId === productId);
  // مفيش طبقة باقية (التغطية استهلكت الاستلام كله): الطبقة الجديدة بتاخد **هوية الاستلام**
  // اللي غطّى العجز لو معروف — وإلا بتحمل مفتاحاً مجهولاً فمستند الاستلام بيتحسب مرتين
  // (مقاس س٤٨: تقييم الطبقات ٧٤ وإعادة البناء ١٤٨).
  if (idx < 0) return pushRestoredLayer(layers, productId, quantity, item, fallbackReceiptId, date);
  const out = layers.slice();
  const target: any = { ...out[idx] };
  target.quantity = Math.round(((Number(target.quantity) || 0) + quantity) * 10000) / 10000;
  // س٤٧ (مقاس ١٤ ديسمبر): سطر بيع من صفر تكلفته مجهولة، لكن الوحدة اللي رجعت للرف بتاخد
  // **تكلفة الطبقة اللي اتحطت فيها** (الاستلام اللي غطّى العجز). وسم «مجهول» على طبقة
  // تكلفتها معروفة كان بيحوّل ٦×١١٠ إلى ٦×٠ ⇒ تقييم ٠ وإعادة بناء ٦٦٠.
  const targetCost = Number(target.unitCost) || 0;
  if (unknown && !(targetCost > 0)) target.costUnknown = true;
  out[idx] = target;
  return out;
}

/**
 * M6: نص إعادة التسعير — الفواتير اللي تكلفتها اتحركت فعلًا بس، بالرقم وقبل/بعد.
 * بيروح لشريط الإشعار وسطر التدقيق معًا، فاللي شافه المحل هو اللي في السجل.
 */
function repricedInvoicesText(before: any[], after: any[]): string {
  const moves = repricedInvoiceMoves(before, after);
  if (moves.length === 0) return '';
  const rows = moves.map((m) => `فاتورة ${m.number}: التكلفة المعروفة ${m.beforeCost} ← ${m.afterCost} (${m.delta > 0 ? '+' : ''}${m.delta})، الربح المعروف ${m.profitBefore} ← ${m.profitAfter}`
    + ((m.unknownSalesBefore !== m.unknownSalesAfter || m.unknownQtyBefore !== m.unknownQtyAfter)
      ? `، مبيعات بلا تكلفة معروفة ${m.unknownSalesBefore} ← ${m.unknownSalesAfter} (كمية مجهولة ${m.unknownQtyBefore} ← ${m.unknownQtyAfter}) — ربحها غير معروف، مش صفر`
      : '')
    + ((m.estimatedSalesBefore !== m.estimatedSalesAfter || m.estimatedQtyBefore !== m.estimatedQtyAfter)
      ? `، مبيعات بتكلفة مقدَّرة ${m.estimatedSalesBefore} ← ${m.estimatedSalesAfter} (كمية مقدَّرة ${m.estimatedQtyBefore} ← ${m.estimatedQtyAfter}) — خارج الربح المؤكد`
      : ''));
  return `إعادة تسعير فواتير قائمة بسبب الاستلام: ${rows.join('؛ ')}`;
}

/** أقدم استلام للصنف — هوية الطبقة اللي ترجع لها الكمية لو مفيش طبقة باقية (س٤٨). */
function oldestReceiptIdFor(receipts: any[] | undefined, productId: string): string {
  const rs = (receipts || [])
    .filter((r: any) => ((r && r.items) || []).some((it: any) => it && it.productId === productId))
    .sort((a: any, b: any) => String(a?.date || '').localeCompare(String(b?.date || '')));
  return rs.length ? String(rs[0]?.id || '') : '';
}

const AppContext = createContext<AppContextType | null>(null);

/**
 * PC-063 (قرار ١٤ ديسمبر): وسوم التكلفة تُحسب من التكلفة نفسها، مش تفضل من حالة قديمة.
 * السطر اللي تكلفته رقم معروف (> ٠) وبلا عجز ولا بضاعة مستقبلية **ما يبقاش** موسوماً
 * «مجهول/تقديري» — كان الوسم يفضل بعد إعادة التخصيص، فيخرج سطر تكلفته معروفة من الربح المؤكد.
 */
function normalizeCostFlagsOnItems<T extends any>(items: T[]): T[] {
  return (items || []).map((it: any) => {
    if (!it) return it;
    const cost = Number(it.costAtSale);
    const shortfall = Number(it.stockShortfall || 0);
    const future = Number(it.consumedFutureStock || 0);
    const unknownQty = Number(it.unknownQty || 0);
    const known = Number.isFinite(cost) && (cost > 0 || isExplicitZeroCost(it, it.costAtSale))
      && !(shortfall > 0.000001) && !(future > 0.000001)
      && !(unknownQty > 0.000001) && it.costEstimated !== true;
    if (!known) return it;
    const { costUnknown: _u, ...rest } = it;
    return (cost === 0 ? { ...rest, costKnownZero: true, costUnknown: false } : rest) as T;
  });
}

/**
 * عالي ٤/متوسط ١٤ (تحقق 1.7.67) + قرار المالك: الختم رقماً وشرائحَ —
 * تعديل تكلفة استلام/استلام رجعي/تغيير تاريخ لا يحرّك ربح فاتورة
 * قائمة (٤٠ يبقى ٤٠، شرائح ٧٠ تبقى ٧٠، هدية ٦٠٠ تبقى ٦٠٠). الحكم
 * الواحد في `mergeReallocatedLineCost`: المعروف بحرفه، وداخل التطبيق
 * الجزء غير المعروف وحده يُملأ من FIFO. الصفر الصريح مختوم كالموجب.
 */
function applyReallocatedLineCost(it: any, lc: any, forceChronology = false): any {
  return mergeReallocatedLineCost(it, lc, { fillUnknown: true, forceChronology }).item;
}

/**
 * PC-112 (قرار ١٤ ديسمبر): تحذير البيع بأقل من التكلفة — نفس قاعدة الهاتف
 * (`saleCostWarnings.ts`): بيسمّي الصنف وسعر البيع والتكلفة والخسارة، والرفض ما بيحفظش،
 * وسطر تكلفته مجهولة **مالوش تحذير** (مفيش تكلفة نقارن بيها).
 */
function belowCostWarningText(lines: any[]): string | null {
  const netUnit = (it: any) => {
    const qty = Number(it.quantity) || 0;
    const share = (Number(it.discountSharePi) || 0) / 100;
    return qty > 0 ? Number(it.unitPrice) - share / qty : Number(it.unitPrice);
  };
  const hits = (lines || []).filter((it: any) => {
    if (!it) return false;
    if (isLineCostUnknown(it)) return false;
    const cost = Number(it.costAtSale);
    const price = netUnit(it);
    const qty = Number(it.quantity) || 0;
    return Number.isFinite(cost) && cost > 0 && Number.isFinite(price) && qty > 0 && price < cost - 0.0001;
  });
  if (hits.length === 0) return null;
  const rows = hits.map((it: any) => {
    const cost = Number(it.costAtSale);
    const price = Math.round(netUnit(it) * 100) / 100;
    const qty = Number(it.quantity) || 0;
    const loss = Math.round((cost - price) * qty * 100) / 100;
    return `• «${it.productName || it.productId}»: صافي سعر البيع بعد الخصم ${price} والتكلفة ${cost} — خسارة ${Math.round((cost - price) * 100) / 100} للوحدة (${loss} على ${qty})`;
  });
  const unknownLines = (lines || []).filter((it: any) => it && isLineCostUnknown(it));
  const unknownNote = unknownLines.length
    ? `\nوفيه ${unknownLines.length} سطر تكلفته غير معروفة — مش داخل في الحكم ده.`
    : '';
  return `⚠️ بيع بأقل من التكلفة في ${hits.length} صنف:\n${rows.join('\n')}${unknownNote}\n\nالفرق هيتحمّل على المحل. هل تريد الاستمرار؟`;
}

function allocateUniqueLocalInvoiceNumber(existingInvoices: Invoice[]): string {
  // PDF16 (١٦): متسلسل من أعلى رقم مخزَّن + ١ — لا عشوائي في الاحتياطي المحلي.
  return nextLocalInvoiceNumber(existingInvoices);
}

// منشئ واحد على مستوى الوحدة: منشئ Intl لكل نداء بيكلّف parse+locale lookup لكل صف/خلية.
// (نفس درس بند ٤٣: ٢٠٠٠ منشئ لـ٢٠٠٠ خلية ⇒ منشئ واحد.)
const NF_EN = new Intl.NumberFormat('en-US');
const NF_AR = new Intl.NumberFormat('ar-EG');
const NF_AR_2DP = new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 });

/**
 * M-74: سعر شراء الصنف للعرض = تكلفة **أحدث** استلام يحتويه (بالتاريخ ثم وقت الإنشاء).
 * تعديل استلام قديم، أو إضافة استلام بتاريخ أقدم، ما بيغيّرش سعر الصنف الحالي.
 * تكلفة صفر «لم تُكتب» لا «مجاناً»، فالسطر الصفري ما بيرشّحش كسعر.
 */
function latestReceiptUnitCost(receipts: any[] | undefined, productId: string): number | undefined {
  let bestStamp = '';
  let bestLine: any = null;
  for (const r of receipts || []) {
    if (!r || !Array.isArray(r.items)) continue;
    const line = r.items.find((it: any) => it && it.productId === productId);
    if (!line) continue;
    const stamp = `${r.date || ''}|${r.createdAt || ''}`;
    if (!bestLine || stamp > bestStamp) {
      bestStamp = stamp;
      bestLine = line;
    }
  }
  // صفر التكلفة على أحدث استلام «لم تُكتب» لا «مجاناً»: يُبقي السعر المعروف بدل ما يرجّعه لاستلام أقدم.
  const cost = bestLine ? Number(bestLine.unitCost) : NaN;
  return Number.isFinite(cost) && cost > 0 ? cost : undefined;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<AppData>(loadData());
  const dataRef = useRef<AppData>(data);
  const lastSavedRef = useRef<AppData>(data);
  // AG-P2-M19: النسخة المرجعية لا ترجع لورا. كانت تُكتب في كل رسم من حالة الشاشة، فرسم واحد
  // أثناء حفظ في الطريق (مؤقّت الترخيص مثلاً) يعيدها إلى ما قبل الحفظ، والحركة التالية تُبنى
  // منها فتضيع الفاتورة. الآن تُحدَّث عندما تتغيّر الحالة فعلاً، لا مع كل رسم.
  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  const [darkMode, setDarkMode] = useState(() => {
    // منخفض ٣٩: أول تشغيل يتبع وضع الجهاز؛ المحفوظ يحكم دائمًا.
    const v = localStorage.getItem('darkMode');
    if (v !== null) return v === 'true';
    try { return !!window.matchMedia?.('(prefers-color-scheme: dark)').matches; }
    catch { return false; }
  });
  const [trialDaysLeft, setTrialDaysLeft] = useState(getTrialDaysLeft());
  const [licenseValid, setLicenseValid] = useState(isLicenseValid());
  const [storageReady, setStorageReady] = useState(getStorageMode() === 'localStorage');
  const [storageError, setStorageError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveErrorRetryable, setSaveErrorRetryable] = useState(true);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [invoiceSeqNotice, setInvoiceSeqNotice] = useState<string | null>(null);
  // 42(ج): لافتة ما بعد الاستعادة — إعداد النسخ مش بيتسجّل في البيانات، فحالته بتتقرا بعد الاستعادة.
  const [restoreBackupNoticeState, setRestoreBackupNotice] = useState<{ text: string; autoOff: boolean } | null>(null);
  const dismissRestoreBackupNotice = () => setRestoreBackupNotice(null);
  // AG-P1-12: التحذير نفسه لا يعود مع كل حفظ بعد أن ضغط العامل «فهمت».
  // ما يبقى ظاهراً هو العلامة الدائمة في قائمة الفواتير، لا لافتة تُفتح من جديد.
  const shownNoticesRef = useRef<Set<string>>(new Set());

  const performStorageLoad = useCallback(async () => {
    setStorageError(null);
    if (getStorageMode() !== 'localStorage') {
      setStorageReady(false);
    }
    try {
      const d = await loadDataAsync();
      dataRef.current = d;
      lastSavedRef.current = d;
      setData(d);
      setTrialDaysLeft(getTrialDaysLeft());
      setLicenseValid(isLicenseValid());
      setStorageError(null);
      setStorageReady(true);
      // حكم رقم الفاتورة: إشعار واحد بكلمات المحل عند أول تشغيل بعد استعادة تعذّرت فيها قراءة العدّاد.
      // لا سؤال يحجب التشغيل، ولا علامة في صيغة الرقم — سطر في الشريط يُقرأ مرة.
      const seqWarning = (d as any).invoiceSeqWarning;
      if (seqWarning && seqWarning.message) {
        // حقله الخاص: يُرسم في شريط المحل، ولا يمسحه ضغط «فهمت» في لافتة الحفظ.
        // وملفه لا يُمحى هنا: الإقرار وحده هو الذي يمحوه، بعد أن تكون الجملة على الشاشة.
        setInvoiceSeqNotice(String(seqWarning.message));
      }
    } catch (e: any) {
      console.error(e);
      setStorageError(e?.message || 'فشل فتح أو تحميل قاعدة البيانات SQLite');
      setStorageReady(false);
    }
  }, []);

  // ١٢ ديسمبر (قارئ L): نافذة تانية حفظت ⇒ الشاشة دي بتعيد التحميل. قبل كده كانت بتفضل على
  // الرقم القديم للأبد (البيانات بتتحمّل مرة واحدة عند الفتح)، فالموظف يسجّل نفس الفاتورة تاني.
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api || typeof api.onDbChangedExternal !== 'function') return undefined;
    let cancelled = false;
    let reloading = false;
    const off = api.onDbChangedExternal(async () => {
      if (cancelled || reloading) return;
      reloading = true;
      try {
        const d = await loadDataAsync();
        if (cancelled) return;
        dataRef.current = d;
        lastSavedRef.current = d;
        setData(d);
      } catch (e) {
        // فشل إعادة التحميل ما يمسحش اللي على الشاشة — الشاشة تفضل على آخر بيانات عندها.
        console.warn('تعذّر تحديث البيانات بعد حفظ من نافذة تانية:', (e as any)?.message || e);
      } finally {
        reloading = false;
      }
    });
    return () => { cancelled = true; if (typeof off === 'function') off(); };
  }, []);

  // نسخة تانية اتفتحت واتقفلت بقفل النسخة الواحدة ⇒ إشعار صريح هنا،
  // لا صمت يخلي الموظف يفتكر إن النسختين شغالين على نفس البيانات.
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api || typeof api.onSecondInstanceNotice !== 'function') return undefined;
    const off = api.onSecondInstanceNotice((message: string) => {
      if (message) setSaveNotice(message);
    });
    return () => { if (typeof off === 'function') off(); };
  }, []);

  // M06: اكتمال بنود الفواتير يعيد العرض بالأرقام الكاملة.
  useEffect(() => onInvoiceItemsLoaded(() => {
    setData((prev) => ({ ...prev, invoiceItemsReady: invoiceItemsState().ready } as AppData));
  }), []);

  // تحميل البيانات من SQLite عند التشغيل في Electron (دون تجاوز صامت عند الفشل)
  useEffect(() => {
    let cancelled = false;
    setSaveErrorListener((msg, retryable = true) => {
      if (cancelled) return;
      setSaveError(msg);
      setSaveErrorRetryable(retryable);
    });

    (async () => {
      try {
        const d = await loadDataAsync();
        if (cancelled) return;
        dataRef.current = d;
        lastSavedRef.current = d;
        setData(d);
        setTrialDaysLeft(getTrialDaysLeft());
        setLicenseValid(isLicenseValid());
        setStorageError(null);
        setStorageReady(true);
        // AG-P1-2: إشعار عدّاد الفواتير يصل إلى الحقل الذي يرسمه شريط المحل (Layout: saveNotice)،
        // ثم يُمحى ملفه — بعد العرض لا عند القراءة، فسقوط المصيّر يكلّف إشعاراً مكرراً لا ضائعاً.
        const seqWarning = (d as any).invoiceSeqWarning;
        if (seqWarning && seqWarning.message) {
          setInvoiceSeqNotice(String(seqWarning.message));
        }
        // AG-P2-N2: العلامة تُقرأ من ملف البرنامج (تكتبه القاعدة عند الإغلاق) أو من وسيط الجهاز،
        // وتُعرض مرة واحدة ثم تُمحى، فلا تبقى شارة دائمة.
        const layerNotice = (d as any).layerRepairNotice;
        // تنبيه ترميم لا فشل حفظ: قناة الإشعارات، لا شريط «تعذّر حفظ آخر تعديل».
        if (layerNotice) setSaveNotice(String(layerNotice));
        const pendingUnsaved = (d as any).pendingUnsavedNotice;
        if (pendingUnsaved) {
          setSaveError(String(pendingUnsaved));
          setSaveErrorRetryable(false);
        } else if (readUnsavedMarker()) {
          clearUnsavedMarker();
          setSaveError(UNSAVED_MARKER_MESSAGE);
          setSaveErrorRetryable(false);
        }
      } catch (e: any) {
        if (cancelled) return;
        console.error(e);
        setStorageError(e?.message || 'فشل فتح أو تحميل قاعدة البيانات SQLite');
        setStorageReady(false);
      }
    })();

    const onLeave = () => {
      try { flushToSqlite(); } catch { /* ignore */ }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') onLeave();
    };
    const unsubCloseFlush = typeof window !== 'undefined' && window.electronAPI?.onRequestFlushBeforeClose
      ? window.electronAPI.onRequestFlushBeforeClose(async () => {
          try {
            await flushToSqlite();
          } finally {
            try { window.electronAPI?.notifyFlushComplete?.(); } catch { /* ignore */ }
          }
        })
      : null;

    const updates = getDesktopUpdates();
    let updateLocked = false;
    const setUpdateLock = (locked: boolean) => {
      if (updateLocked === locked) return;
      updateLocked = locked;
      const root = document.getElementById('root');
      if (root) root.inert = locked;
    };
    const unsubUpdateState = updates?.onState(state => {
      if (state.phase !== 'installing') setUpdateLock(false);
    });
    const unsubUpdateFlush = updates?.onInstallFlush(() => prepareUpdateFlush(hasUnsavedWork, setUpdateLock, flushToSqlite));
    // النسخ المجدول يطلب مزامنة الشاشة أولًا: النتيجة كما هي (نجاح +
    // طابور فارغ، أو فشل مسمّى) — العملية الرئيسية تحكم «قديمة» بها.
    const unsubAutoBackupFlush = typeof window !== 'undefined' && (window as any).electronAPI?.onAutoBackupFlush
      ? (window as any).electronAPI.onAutoBackupFlush(() => flushToSqlite())
      : null;

    window.addEventListener('beforeunload', onLeave);
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onVisibilityChange);
    // بند ١٥: beforeunload بيحمي إغلاق البرنامج بس؛ التنقّل جوّه البرنامج كان بيمشي بلا سؤال.
    const uninstallNavigationGuard = installUnsavedNavigationGuard(document);

    return () => {
      cancelled = true;
      setSaveErrorListener(null);
      if (unsubCloseFlush) unsubCloseFlush();
      unsubUpdateState?.();
      unsubUpdateFlush?.();
      unsubAutoBackupFlush?.();
      setUpdateLock(false);
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      uninstallNavigationGuard();
      onLeave();
    };
  }, []);

  const refresh = useCallback(() => {
    const d = loadData();
    dataRef.current = d;
    setData(d);
    setTrialDaysLeft(getTrialDaysLeft());
    setLicenseValid(isLicenseValid());
  }, []);

  // تحديث العداد التنازلي للفترة التجريبية/المؤقتة يومياً ولحظياً حتى لو ظل البرنامج مفتوحاً
  useEffect(() => {
    const syncLicenseCountdown = () => {
      setTrialDaysLeft(getTrialDaysLeft());
      setLicenseValid(isLicenseValid());
    };
    const timer = setInterval(syncLicenseCountdown, 60_000);
    const onFocusOrVisible = () => {
      if (document.visibilityState !== 'hidden') syncLicenseCountdown();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    // لا يُحفظ وضع أول تشغيل (متابعة الجهاز) كأنه اختيار مستخدم — الحفظ
    // عند التبديل الصريح فقط، فتغيّر وضع الجهاز لاحقًا يظل متبوعًا.
    // A8+B5: آخر تفضيلات حقيقية توصل العملية الرئيسية عند أي تغيير
    // (فئة مصروف/إشعار/كود دعوة/وضع ليلي)، فالنسخة المجدولة ونسخ
    // الأمان تحملها بدل حالة قديمة.
    syncUiPreferencesNow(darkMode);
    const onPrefsChanged = () => syncUiPreferencesNow(darkMode);
    const onFocusOrVisible = () => {
      if (document.visibilityState !== 'hidden') syncUiPreferencesNow(darkMode);
    };
    window.addEventListener(UI_PREFERENCES_CHANGED_EVENT, onPrefsChanged);
    window.addEventListener('storage', onPrefsChanged);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener(UI_PREFERENCES_CHANGED_EVENT, onPrefsChanged);
      window.removeEventListener('storage', onPrefsChanged);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [darkMode]);

  // منخفض ٣٩: بلا اختيار صريح تتبع السمةُ الجهازَ حيًا (لا عند الفتح
  // فقط)، والاختيار الصريح لا يحرّكه تغيّر الجهاز.
  useEffect(() => {
    let mq: MediaQueryList | null = null;
    try { mq = window.matchMedia?.('(prefers-color-scheme: dark)') || null; } catch { mq = null; }
    if (!mq) return;
    const onDeviceTheme = (e: MediaQueryListEvent) => {
      try {
        if (localStorage.getItem('darkMode') === null) setDarkMode(!!e.matches);
      } catch { /* التخزين غير متاح */ }
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onDeviceTheme);
    else if (typeof (mq as any).addListener === 'function') (mq as any).addListener(onDeviceTheme);
    return () => {
      if (typeof mq!.removeEventListener === 'function') mq!.removeEventListener('change', onDeviceTheme);
      else if (typeof (mq as any).removeListener === 'function') (mq as any).removeListener(onDeviceTheme);
    };
  }, []);

  /**
   * AG-P1-13: الحفظ ينتظر قاعدة البيانات.
   * لا تُحدَّث الشاشة إلا بعد أن تقبل القاعدة الكتابة، وإن رفضتها تُرجَع الحالة
   * السابقة كاملة ويظهر خطأ واحد واضح للمحل (نفس نمط approveOpeningInventory).
   */
  /**
   * AG-P1-س2 (د): حوار إقرار الحذف الواسع — يسمّي العدد لكل جدول بالعربية، فلا يوافق المحل على
   * رقم مجهول. البوابة في القاعدة ترفض بلا إقرار، فالحوار هو الطريق الوحيد للموافقة.
   */
  const wideDeleteQuestion = (removal: Record<string, number> | undefined): string => {
    const labels: Record<string, string> = {
      customers: 'عملاء', representatives: 'مندوبين', products: 'أصناف', invoices: 'فواتير',
      collections: 'تحصيلات', customerSettlements: 'تسويات عملاء', returns: 'مرتجعات', stockReceipts: 'توريدات مخزون',
      representativeReturns: 'مرتجعات مندوبين', payments: 'مدفوعات', inventoryLayers: 'طبقات مخزون',
      openingInventoryDocs: 'مستندات جرد افتتاحي', openingInventoryAdjustments: 'تسويات جرد افتتاحي'
    };
    // أرقام لاتينية زي باقي البرنامج — الحوار بيعدّ صفوف، والعدّاد لازم يتكلم بنفس اللسان
    const nf = NF_EN;
    const rows = Object.entries(removal || {}).filter(([, n]) => Number(n) > 0);
    const total = rows.reduce((sum, [, n]) => sum + Number(n), 0);
    const lines = rows.map(([t, n]) => `• ${nf.format(Number(n))} ${labels[t] || t}`);
    return `⚠️ هذا الحفظ سيمسح ${nf.format(total)} صفاً من بيانات المحل:\n${lines.join('\n')}\n\nلو مش متأكد اضغط «إلغاء» — مش هيُكتب أي شيء.`;
  };

  // AG-P2-20: رقم فاتورة طُلب لحفظ لم يتم — يُعاد استعماله بدل أن يُحرق في العدّاد.
  const pendingInvoiceNumberRef = useRef<string>('');
  // Band B: بنود كسولة — عملية تقرأ بنوداً تضمنها أولاً (محدودة/شاملة)
  // وترفض بالاسم لو تعذّر التحميل؛ لا حساب على items:[] أبداً.
  const ensureItemsOrRefuse = async (ids?: string[]): Promise<boolean> => {
    try { await ensureInvoiceItems(ids, dataRef.current); return true; }
    catch (e: any) {
      appAlert('تعذّر تحميل بنود الفواتير اللازمة لهذه العملية — لم يُنفَّذ شيء.\n' + String(e?.message || e || ''));
      return false;
    }
  };
  const customerInvoiceIds = (customerId: string): string[] =>
    (dataRef.current.invoices || []).filter(i => i.customerId === customerId).map(i => i.id);
  const persist = async (newData: AppData, audit?: AuditSpec): Promise<{ ok: boolean; error?: string; changedInvoices?: StoredInvoiceChange[] }> => {
    // شبكة أمان الخانات: خانة فيها نص غامض أو غير مقروء في أي صفحة ⇒ مفيش حفظ، والرسالة بتسمّيها.
    // قبل كده القيمة القديمة (غالباً صفر) كانت بتتحفظ بصامت في الصفحات اللي لسه مش موصولة بالجارد.
    if (listFieldIssues().length > 0) {
      appAlert(fieldIssuesMessage());
      return { ok: false, error: 'field-text-invalid' };
    }
    // AG-P1-13: التراجع يعود إلى آخر حالة قبِلتها قاعدة البيانات، لا إلى الحالة السابقة في الذاكرة.
    const lastSaved = lastSavedRef.current;
    const nextSnapshot = { ...newData };
    dataRef.current = nextSnapshot;
    // AG-P2-N2: سطر التدقيق يسافر مع الحركة في نفس الحمولة ونفس المعاملة. لو رُفض الحفظ أو فشل،
    // لا حركة ولا سطر — ولا سطر لحركة لم تُحفظ.
    // سطر التدقيق: للأسطر الجاهزة يُبنى هنا ويسافر داخل auditLogs في نفس الحمولة؛ وللفواتير يبقى
    // وصفاً تُكمله القاعدة من القيمة المخزَّنة وتُعيده، فيُضاف إلى حالة الشاشة بعد النجاح.
    let auditRow: AuditLogRow | null = null;
    let payload: AppData = nextSnapshot;
    if (audit && 'details' in audit) {
      auditRow = { id: generateId(), action: audit.action, entity: audit.entity, entityId: audit.entityId, details: audit.details, timestamp: new Date().toISOString() };
      const logs = [auditRow, ...(nextSnapshot.auditLogs || [])].slice(0, 500);
      nextSnapshot.auditLogs = logs;
      payload = nextSnapshot;
    } else if (audit) {
      payload = { ...nextSnapshot, __audit: audit } as AppData;
    }
    let res = await saveData(payload);
    // AG-P1-س2 (د): الحفظ توقّف ليسأل عن حذف واسع. نسأل المحل بعدد الصفوف لكل جدول، وبموافقته
    // يُعاد الحفظ بإقرار صريح — وإلا فلا كتابة، والرسالة تقول إن شيئاً لم يُكتب.
    if (!res.success && (res as any).needsDestructiveConfirmation) {
      if (appConfirm(wideDeleteQuestion((res as any).removal))) {
        res = await saveData(payload, { destructiveConfirmed: true });
      }
    }
    // PC-002 (قرار ١٤ ديسمبر): وضع «ترخيص فقط» بيرجع `success:true` + `licenseOnly:true` من القاعدة
    // (مسار التفعيل بيكتب صف الترخيص بس). الستور ما كانش بيقرا الوسم، فـ`addInvoice` بيرجع **نجاح**
    // والمستند يعيش في الذاكرة ويختفي بعد إعادة التشغيل. القاعدة: الوسم = **مفيش حفظ** — تنبيه
    // صريح، رجوع للحالة المحفوظة، وإرجاع فشل.
    if ((res as any).licenseOnly === true) {
      const errorMsg = (res as any).error
        || 'وضع قراءة فقط — البيانات ما اتحفظتش (البرنامج مش مفعّل). فعّل النسخة وبعدها احفظ تاني.';
      setRestoredDataInMemory(lastSaved);
      dataRef.current = lastSaved;
      setData(lastSaved);
      setSaveError(errorMsg);
      try { appAlert(errorMsg); } catch { /* التنبيه مش شرط لرجوع الحالة */ }
      return { ok: false, error: errorMsg };
    }
    if (!res.success) {
      const errorMsg = res.error || 'فشل الحفظ في قاعدة البيانات — لم تُنفّذ العملية';
      setRestoredDataInMemory(lastSaved);
      dataRef.current = lastSaved;
      setData(lastSaved);
      setSaveError(errorMsg);
      // ١٥ ديسمبر (مقاس المحاكاة): فشل الحفظ النهائي كان بيرجع `ok:false` **بلا أي رسالة** —
      // الموظف يقفل البرنامج فاكر إن الفاتورة اتسجلت، والصف مش مكتوب. التنبيه إجباري هنا
      // زي مسار «وضع قراءة فقط» بالظبط: اللي مش بيتحفظ لازم يتقال.
      try { appAlert(errorMsg); } catch { /* التنبيه مش شرط لرجوع الحالة */ }
      return { ok: false, error: errorMsg };
    }
    if (audit && !auditRow) {
      // سطر الفاتورة يُكتب في القاعدة داخل المعاملة، ويعود هنا كما كُتب — بالرقم المخزَّن لا بحساب الشاشة.
      const inv = audit as Extract<AuditSpec, { kind: string }>;
      const r = (res || {}) as any;
      let row = r.auditRow || null;
      if (!row) {
        const change = (r.changedInvoices || []).find((c: any) => String(c.id) === String(inv.entityId));
        if (change) {
          const label = inv.kind === 'invoice-total' ? 'تعديل بيانات الفاتورة' : 'تعديل بنود';
          row = { id: generateId(), action: inv.action, entity: inv.entity, entityId: inv.entityId, details: `${inv.number} | ${label} (${inv.from} ← ${change.storedTotal})`, timestamp: new Date().toISOString() };
        }
      }
      if (row) {
        const logs = nextSnapshot.auditLogs || [];
        if (!logs.some((l) => l.id === row.id)) nextSnapshot.auditLogs = [row, ...logs].slice(0, 500);
      }
    }
    lastSavedRef.current = nextSnapshot;
    setData(nextSnapshot);
    // AG-P1-12 (ح): تحذيرات القاعدة (مثل رقمين محفوظين أصلاً يتشابهان) كانت تُهمَل هنا،
    // فيعرف البرنامج ويعلم الحفظ ولا يعلم المحل. تُعرض مرة واحدة، بلا حجب للحفظ.
    const warnings = Array.isArray((res as any).warnings) ? (res as any).warnings : [];
    const fresh = warnings.filter((w: string) => !shownNoticesRef.current.has(w));
    if (fresh.length > 0) {
      fresh.forEach((w: string) => shownNoticesRef.current.add(w));
      setSaveNotice(fresh.join(' '));
    }
    // AG-P1-2: ما خزّنه الحفظ فعلاً، لتُبنى منه أسطر التدقيق بدل حساب الشاشة.
    const changedInvoices: StoredInvoiceChange[] = Array.isArray((res as any).changedInvoices) ? (res as any).changedInvoices : [];
    // AG-P1-3: حفظ خزّن رقماً غير الذي وصله يُقال في شريط المحل، لا في قيمة مُرجَعة يقرأها نداء واحد.
    // ولا يُقال في حفظ عادي لم يخالف فيه المخزَّن ما وصل — وإلا صار تنبيهاً يُتعلَّم تجاهله.
    const diffRows = changedInvoices.filter((c) => c && c.differsFromPayload);
    const diffNotice = diffRows.length > 0 ? storedTotalDiffNotice(diffRows) : null;
    if (diffNotice) setSaveNotice([...fresh, diffNotice].join(' '));
    return { ok: true, changedInvoices };
  };

  // Customers
  // AG-P2-D3b: مبلغ غامض («1.500») لا يُقرأ بصمت ولا يُحفظ — يُرفض بقراءتيه.
  // AG-P2-D3b: الفراغ ليس صفراً — الحقل الفارغ غير صالح ويُطلب من المحل كتابة 0 بنفسه.
  const isEmptyMoney = (raw: unknown): boolean => raw === null || raw === undefined || String(raw).trim() === '';

  /**
   * tip25-ج: هل النص المسلَّم هو نفسه النص المخزَّن حرفياً؟ القيمة المخزَّنة تفضل كما هي حتى
   * يستبدلها المحل بقيمة جديدة مشروعة — لا تُطبَّع عند القراءة ولا تُفرَّغ في تعديل لا يخصّها.
   */
  const isUnchangedStoredText = (raw: unknown, stored: unknown): boolean =>
    typeof raw === 'string' && typeof stored === 'string' && raw === stored;

  // AG-P2-tip25-ب: قاعدة واحدة لكل كتابة مال. الحارس يقرأ بنفس القارئ الذي يكتب به الحفظ،
  // ويرفض كل قراءة ok=false: الغامضة («1.500») وغير المقروءة («غير محدد») على السواء.
  // الفراغ يبقى ok=true بقيمة 0، فيُحفظ 0 كما كتبه المحل — والفراغ في خانة مطلوبة يرفضه فحص isEmptyMoney.
  const guardMoneyWrites = (
    fields: Array<{ label: string; raw: unknown; storedRaw?: unknown }>,
    reader: (raw: unknown) => MoneyRead = readMoney,
    ambiguousMessage: (raw: string, readings: [number, number]) => string = ambiguousMoneyMessage,
    unreadableMessage: (label: string, raw: string, reason?: RateReadReason) => string = unreadableMoneyMessage,
    // مستند بضاعة أول المدة بيتقرا كله مرة واحدة: عشرين سطر غامض = عشرين تنبيه لو وقفنا عند الأول.
    aggregate = false
  ): boolean => {
    const collected: string[] = [];
    for (const f of fields) {
      // tip25-ج (حكم المالك): نص مخزَّن يُعاد كما هو لا ادّعاء جديد — يمرّ بلا قراءة.
      // المقارنة حرفية: بلا trim ولا توحيد ولا toAmount على أي من الطرفين، فـ«150 - 200»
      // نص مختلف عن «150-200» ويُرفض لأن المحل كتب شيئاً جديداً.
      if ('storedRaw' in f && isUnchangedStoredText(f.raw, f.storedRaw)) continue;
      const read = reader(f.raw);
      if (read.ok) continue;
      // tip25-ج (حكم المالك): الرفض يسمّي السطر برقمه وصنفه حين يمرّره المستدعي («السطر 2 (مبيد)»)،
      // ويبقى على اسم الحقل وحده حين لا سطر («سعر الشراء»).
      const message = read.ambiguous
        ? `${f.label}: ${ambiguousMessage(read.raw, read.ambiguous)}`
        : unreadableMessage(f.label, read.raw, read.reason);
      if (!aggregate) { appAlert(message); return true; }
      collected.push(message);
    }
    if (collected.length > 0) { appAlert(collected.join('\n')); return true; }
    return false;
  };

  /** المبالغ (قرشان) */
  const guardAmbiguousMoney = (fields: Array<{ label: string; raw: unknown }>): boolean => guardMoneyWrites(fields, readMoney);
  /** المعدّلات: سعر أو تكلفة وحدة (أربع خانات) — تُقرأ بنفس ما تُكتب به، ورسالتها بأربع خانات لا بقرشين */
  const guardUnitRates = (fields: Array<{ label: string; raw: unknown; storedRaw?: unknown }>, aggregate = false): boolean =>
    guardMoneyWrites(fields, readUnitRate, ambiguousRateMessage, unreadableRateMessage, aggregate);

  const resolveMoneyMark = async (table: string, id: string, field: string, value: number): Promise<boolean> => {
    // AG-P2-E/D3c: اختيار القراءة يمرّ على نفس مسار الحفظ العادي (لا واجهة سطح مكتب فقط)،
    // فيُكتب الرقم في القاعدة مع سطر تدقيق ويختفي الوسم في اللحظة نفسها.
    const cur = dataRef.current as any;
    const rows = cur[table];
    if (!Array.isArray(rows)) {
      appAlert('لا يمكن تصحيح هذا المبلغ من هنا — افتح شاشته وعدّله.');
      return false;
    }
    if (field.includes('[')) {
      appAlert('هذا المبلغ داخل بند — افتح الفاتورة أو المستند وعدّل البند نفسه.');
      return false;
    }
    // م8: الحقل المعدَّل يُكتب بأربع خانات لا بقرشين — نفس ما يُقرأ به (readUnitRate).
    const rounded = isRateField(table, field) ? roundRateValue(value) : roundMoney(value);
    // AG-P2-D3h: القرار يمرّ على جسر سطح المكتب حين يوجد (preload dbResolveMoneyMark ⇒ db.resolveMoneyMark)،
    // فيُكتب الرقم ويُمسح الوسم في القاعدة نفسها ثم تُقرأ الشاشة منها — لا نسخة في الذاكرة تعيد النص القديم.
    const bridge = typeof window !== 'undefined' ? (window as any).electronAPI?.dbResolveMoneyMark : null;
    if (typeof bridge === 'function') {
      const ok = await bridge(table, id, field, rounded);
      if (!ok) return false;
      try {
        const d = await loadDataAsync();
        if (d) { dataRef.current = d; setData(d); }
      } catch { /* القاعدة كتبت القرار؛ إعادة القراءة تحسين للعرض */ }
      return true;
    }
    const next = {
      ...cur,
      [table]: rows.map((row: any) => (String(row.id) === String(id) ? { ...row, [field]: rounded } : row)),
      moneyMarks: (cur.moneyMarks || []).map((m: any) => {
        if (!(m.table === table && String(m.id) === String(id))) return m;
        const fields = (m.fields || []).filter((f: any) => f.field !== field);
        return fields.length ? { ...m, fields } : null;
      }).filter(Boolean)
    };
    const res = await persist(next, { action: 'update', entity: table, entityId: String(id), details: `تصحيح مبلغ غامض: ${field} = ${rounded}` });
    if (!res.ok) return false;
    // بعد الحفظ نُثبّت الرقم على الحالة التي عادت من الحفظ نفسها، لا على نسخة سابقة:
    // أي إعادة تحميل أثناء الحفظ كانت تعيد النص القديم فتظهر العلامة من جديد.
    const settled = dataRef.current as any;
    const cleaned = {
      ...settled,
      [table]: (Array.isArray(settled[table]) ? settled[table] : []).map((row: any) =>
        String(row.id) === String(id) ? { ...row, [field]: rounded } : row),
      moneyMarks: (settled.moneyMarks || []).map((m: any) => {
        if (!(m.table === table && String(m.id) === String(id))) return m;
        const fields = (m.fields || []).filter((f: any) => f.field !== field);
        return fields.length ? { ...m, fields } : null;
      }).filter(Boolean)
    };
    dataRef.current = cleaned;
    setData(cleaned);
    // القرار يُثبَّت في ذاكرة التخزين أيضاً: أي refresh/loadData بعد الحفظ يقرأ النسخة المصحَّحة،
    // فلا يعود الوسم إلى الشاشة من نسخة قديمة.
    try { setRestoredDataInMemory(cleaned); } catch { /* التخزين غير مهيّأ في هذه الجلسة */ }
    return true;
  };

  const addCustomer = async (c: Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>): Promise<boolean> => {
    const cur = dataRef.current;
    if (guardAmbiguousMoney([{ label: 'الرصيد الافتتاحي', raw: (c as any).openingBalance }])) return false;
    if (isEmptyMoney((c as any).openingBalance)) {
      appAlert('الرصيد الافتتاحي مطلوب — اكتب 0 إذا لا يوجد رصيد سابق. الفراغ لا يُحفظ صفراً.');
      return false;
    }
    const now = new Date().toISOString();
    // لا يُخزَّن نص: القيمة المقرَّبة رقماً، والفراغ غير مقبول أصلاً (لا يصير صفراً بصمت).
    const openingRead = moneyAfterGuard(readMoney((c as any).openingBalance), 'الرصيد الافتتاحي');
    if (!openingRead.ok) { appAlert(openingRead.message); return false; }
    const customer: Customer = { ...c, openingBalance: roundMoney(openingRead.value), id: generateId(), createdAt: now, updatedAt: now };
    const newData = { ...cur, customers: [...cur.customers, customer] };
    const res = await persist(newData, { action: 'create', entity: 'customer', entityId: customer.id, details: customer.name });
    if (!res.ok) return false;

    return true;
  };

  const updateCustomer = async (id: string, updates: Partial<Customer>): Promise<boolean> => {
    const cur = dataRef.current;
    if ('openingBalance' in updates) {
      if (guardAmbiguousMoney([{ label: 'الرصيد الافتتاحي', raw: (updates as any).openingBalance }])) return false;
      if (isEmptyMoney((updates as any).openingBalance)) {
        appAlert('الرصيد الافتتاحي مطلوب — اكتب 0 إذا لا يوجد رصيد سابق. الفراغ لا يُحفظ صفراً.');
        return false;
      }
      const openingRead = moneyAfterGuard(readMoney((updates as any).openingBalance), 'الرصيد الافتتاحي');
      if (!openingRead.ok) { appAlert(openingRead.message); return false; }
      updates = { ...updates, openingBalance: roundMoney(openingRead.value) };
      // PC-049 (قرار ١٤ ديسمبر): الرصيد الافتتاحي بيدخل في رصيد العميل وكشفه، فتعديله على عميل
      // موجود بيتأكد **بالرقمين** قبل أي كتابة. مقاس العيب: ٨٠٠ ← ٥٣٠٠ عدّى بلا تأكيد (`confirms:[]`).
      // سطر التدقيق بيفضل زي ما هو — بس ما بقاش بديل عن التأكيد.
      const beforeRow = cur.customers.find(c => c.id === id);
      if (beforeRow) {
        const oldVal = roundMoney(Number((beforeRow as any).openingBalance) || 0);
        const newVal = roundMoney(Number((updates as any).openingBalance) || 0);
        // (مراجعة ١٤ ديسمبر): تاريخ السريان لوحده كمان تغيير في معنى الرصيد — بيعدّي بتأكيد
        // زي تغيير الرقم بالحرف. التأكيد هنا رخيص والغلط غالي.
        const oldDate = String((beforeRow as any).openingBalanceDate || '').trim();
        const newDate = String((updates as any).openingBalanceDate ?? oldDate).trim();
        if (Math.abs(newVal - oldVal) >= 0.005 || newDate !== oldDate) {
          const effective = String((updates as any).openingBalanceDate || (beforeRow as any).openingBalanceDate || '').trim();
          if (effective) {
            const dc = checkDocumentDate(effective, 'تاريخ سريان الرصيد الافتتاحي');
            if (!dc.ok) { appAlert(dc.message); return false; }
            const fw = futureDateWarning(effective, 'تاريخ سريان الرصيد الافتتاحي');
            if (fw && !appConfirm(fw)) return false;
          }
          if (!await ensureItemsOrRefuse(customerInvoiceIds(id))) return false;
          const totalBefore = getCustomerBalance(beforeRow, dataRef.current);
          const totalAfter = roundMoney(totalBefore - oldVal + newVal);
          if (!appConfirm(
            `تغيير الرصيد الافتتاحي للعميل «${beforeRow.name}»\n\n`
            + `من ${oldVal} إلى ${newVal}\n`
            + `رصيد العميل الكلي: ${roundMoney(totalBefore)} ← ${totalAfter}\n`
            + `تاريخ السريان: ${effective || 'غير محدد'}\n\n`
            + 'الرصيد الافتتاحي بيدخل في رصيد العميل وفي كشف حسابه. هل أنت متأكد؟'
          )) return false;
        }
      }
    }
    // AGP-059 (مقاس المشرف ١١:٣١): الاسم الجديد بيتكتب كمان في المستندات اللي بتحمله
    // (`invoice.customerName` · `collection.customerName` · `return.customerName`) — كانت
    // بتفضل بالاسم القديم، والورقة المطبوعة والكشف يتكلموا باسم مش موجود في الجدول.
    const customerRename = typeof (updates as any).name === 'string' ? String((updates as any).name).trim() : '';
    const renamedDocs = customerRename
      ? renameCustomerInDocs(cur as any, id, customerRename)
      : {};
    const newData = {
      ...cur,
      ...renamedDocs,
      customers: cur.customers.map(c => c.id === id ? { ...c, ...updates, updatedAt: new Date().toISOString() } : c)
    };
    // AG-P2-د3: أي تعديل على رصيد أو مبلغ يحمل قبل/بعد في السطر نفسه.
    const before = cur.customers.find((c) => c.id === id);
    const changedFields = before
      ? (['openingBalance', 'name', 'phone', 'address', 'region', 'status'] as const).filter((f) => f in updates && (updates as any)[f] !== (before as any)[f])
      : [];
    const details = changedFields.length
      ? changedFields.map((f) => (f === 'openingBalance'
          ? `الرصيد الافتتاحي (${Number(before!.openingBalance) || 0} ← ${Number((updates as any).openingBalance) || 0})`
            + (String((updates as any).openingBalanceDate || (before as any).openingBalanceDate || '')
              ? ` — تاريخ السريان ${String((updates as any).openingBalanceDate || (before as any).openingBalanceDate)}`
              : '')
          : `${f}: ${String((before as any)[f] ?? '')} ← ${String((updates as any)[f] ?? '')}`)).join(' | ')
      : (updates.name || id);
    const res = await persist(newData, { action: 'update', entity: 'customer', entityId: id, details });
    if (!res.ok) return false;

    return true;
  };

  const deleteCustomer = async (id: string) => {
    const cur = dataRef.current;
    // م11 (شرط الرابعة ١): الرسالة بتسمّي **العدد** مش النوع بس — نفس شكل حذف الصنف.
    // العدّ بيتحسب من نفس المصفوفات اللي الحارس بيقراها، والكلام كله في `lib/customerDelete`.
    const usage = customerUsageCounts(cur, id);
    const refusal = customerRefusalMessage(usage);
    if (refusal) {
      appAlert(refusal);
      return false;
    }
    // AG-P2-ص9 (قرار المالك): رصيد افتتاحي غير صفري هو فلوس للمحل أو عليه — الحذف يشيله من كل صفحة
    // ويسيب سطر تدقيق نصي وحده. لا ننقل الرصيد لعميل آخر (علاقة لم يخترها أحد) ولا نخترع صف رصيد معلّق.
    const openingBalanceAtDelete = toAmount(cur.customers.find(c => c.id === id)?.openingBalance);
    if (Math.abs(openingBalanceAtDelete) >= 0.005) {
      appAlert(`لا يمكن حذف هذا العميل: عليه رصيد افتتاحي ${openingBalanceAtDelete.toFixed(2)} — حذفه يشيل الرصيد من كل الصفحات.\nصفّر الرصيد الافتتاحي أولاً، أو أوقف العميل (حالته "غير نشط") بدل حذفه.`);
      return false;
    }
    // الصفر بيتقال صريح («مش مستخدم في أي حاجة») بدل سؤال عام ما بيقولش حاجة.
    if (!appConfirm(customerDeleteConfirmMessage(usage))) return false;
    const target = cur.customers.find(c => c.id === id);
    // AG-P2-F (د4): سطر الحذف يحمل الرصيد الذي كان على العميل وقت حذفه، كما يحمل حذف التحصيل مبلغه
    if (target && !await ensureItemsOrRefuse(customerInvoiceIds(id))) return false;
    const balanceAtDelete = target ? getCustomerBalance(target, dataRef.current) : 0;
    const newData = { ...cur, customers: cur.customers.filter(c => c.id !== id) };
    const saved = await persist(newData, {
      action: 'delete', entity: 'customer', entityId: id,
      details: target ? `الاسم: ${target.name} | معرّف العميل: ${target.id} | الرصيد عند الحذف: ${balanceAtDelete}` : ''
    });
    return saved.ok === true;

  };

  // Representatives
  const addRepresentative = async (r: Omit<Representative, 'id' | 'createdAt' | 'updatedAt'>): Promise<boolean> => {
    const cur = dataRef.current;
    if ((r as any).openingBalance !== undefined && (r as any).openingBalance !== null && String((r as any).openingBalance).trim() !== '') {
      if (guardAmbiguousMoney([{ label: 'الرصيد الافتتاحي للمندوب', raw: (r as any).openingBalance }])) return false;
      const obRead = moneyAfterGuard(readMoney((r as any).openingBalance), 'الرصيد الافتتاحي للمندوب');
      if (!obRead.ok) { appAlert(obRead.message); return false; }
      r = { ...r, openingBalance: roundMoney(obRead.value) };
    }
    const now = new Date().toISOString();
    const rep: Representative = { ...r, id: generateId(), createdAt: now, updatedAt: now };
    const res = await persist({ ...cur, representatives: [...cur.representatives, rep] }, { action: 'create', entity: 'representative', entityId: rep.id, details: rep.name });
    if (!res.ok) return false;

    return true;
  };

  const updateRepresentative = async (id: string, updates: Partial<Representative>): Promise<boolean> => {
    const cur = dataRef.current;
    if ('openingBalance' in updates) {
      if (guardAmbiguousMoney([{ label: 'الرصيد الافتتاحي للمندوب', raw: (updates as any).openingBalance }])) return false;
      if (isEmptyMoney((updates as any).openingBalance)) {
        appAlert('الرصيد الافتتاحي للمندوب مطلوب — اكتب 0 إذا لا يوجد. الفراغ لا يُحفظ صفراً.');
        return false;
      }
      const obRead = moneyAfterGuard(readMoney((updates as any).openingBalance), 'الرصيد الافتتاحي للمندوب');
      if (!obRead.ok) { appAlert(obRead.message); return false; }
      updates = { ...updates, openingBalance: roundMoney(obRead.value) };
      const beforeRep = cur.representatives.find(x => x.id === id);
      if (beforeRep) {
        const oldVal = roundMoney(toAmount((beforeRep as any).openingBalance));
        const newVal = roundMoney(Number((updates as any).openingBalance) || 0);
        const oldDate = String((beforeRep as any).openingBalanceDate || '').trim();
        const newDate = String((updates as any).openingBalanceDate ?? oldDate).trim();
        if (Math.abs(newVal - oldVal) >= 0.005 || newDate !== oldDate) {
          if (newDate) {
            const dc = checkDocumentDate(newDate, 'تاريخ سريان الرصيد الافتتاحي');
            if (!dc.ok) { appAlert(dc.message); return false; }
            const fw = futureDateWarning(newDate, 'تاريخ سريان الرصيد الافتتاحي');
            if (fw && !appConfirm(fw)) return false;
          }
          const totalBefore = getRepresentativeBalance(id, cur).balance;
          const totalAfter = roundMoney(totalBefore - oldVal + newVal);
          if (!appConfirm(
            `تغيير الرصيد الافتتاحي للمندوب «${beforeRep.name}»\n\nمن ${oldVal} إلى ${newVal}\n`
            + `رصيد المندوب الكلي: ${roundMoney(totalBefore)} ← ${totalAfter}\n`
            + `تاريخ السريان: ${newDate || 'غير محدد'}\n\nهل أنت متأكد؟`
          )) return false;
        }
      }
    }
    // AGP-059: اسم المندوب في استلاماته ومرتجعاته ودفعاته — نفس قاعدة العميل.
    const repRename = typeof (updates as any).name === 'string' ? String((updates as any).name).trim() : '';
    const renamedRepDocs = repRename ? renameRepresentativeInDocs(cur as any, id, repRename) : {};
    const res = await persist({
      ...cur,
      ...renamedRepDocs,
      representatives: cur.representatives.map(r => r.id === id ? { ...r, ...updates, updatedAt: new Date().toISOString() } : r)
    }, { action: 'update', entity: 'representative', entityId: id, details: updates.name || id });
    if (!res.ok) return false;

    return true;
  };

  const deleteRepresentative = async (id: string) => {
    const cur = dataRef.current;
    // قاعدة المالك: «العدد مش النوع» — نفس اللي بيتقال على الصنف والعميل. الرسالة كانت بتقول
    // «فيه توريدات أو تحصيلات أو مرتجعات» بلا عدد، فالمحل ما يعرفش قد إيه واقف وراه.
    const repUsage = representativeDeleteUsage(cur as any, id);
    const receiptCount = repUsage.receipts;
    const paymentCount = repUsage.payments;
    const returnCount = repUsage.repReturns;
    const hasCustomers = repUsage.customers > 0;
    if (receiptCount || paymentCount || returnCount || repUsage.openingDrafts || repUsage.openingGroups || repUsage.expenses) {
      const parts: string[] = [];
      if (receiptCount) parts.push(`${receiptCount} توريد`);
      if (paymentCount) parts.push(`${paymentCount} تحصيل`);
      if (returnCount) parts.push(`${returnCount} مرتجع`);
      if (repUsage.openingDrafts) parts.push(`${repUsage.openingDrafts} مسودة أول مدة`);
      if (repUsage.openingGroups) parts.push(`${repUsage.openingGroups} مجموعة أول مدة`);
      if (repUsage.expenses) parts.push(`${repUsage.expenses} مصروف`);
      appAlert(`لا يمكن حذف هذا المندوب: عليه ${parts.join(' و')} في السجلات المحاسبية — حذفه سيفقدك القدرة على مراجعة كشف حسابه لاحقاً.`);
      return false;
    }
    if (hasCustomers) {
      appAlert('لا يمكن حذف هذا المندوب لارتباط عملاء به. عدّل ربط هؤلاء العملاء أولاً من شاشة العملاء.');
      return false;
    }
    // AG-P2-ص9 (نفس القاعدة على المندوب): بضاعة أول المدة باسمه فلوس في عهدته — الحذف يشيلها من
    // كشفه ويسيب مستند أول المدة يشير إلى مندوب غير موجود. لا نحذف، ولا ننقلها لمناديب آخرين.
    const repOpening = (cur.openingInventoryDocs || [])
      .filter(d => isOpeningDocApproved(d))
      .flatMap(d => (d.items || []).filter(it => String(it.representativeId ?? '') === String(id))
        .map(it => {
          const qty = toAmount(it.quantity);
          // ١١ ديسمبر (مراجعة المدقق): `toAmount(it.unitCost ?? 0)` كانت تقرا «غير معروف» صفراً،
          // فالرسالة تقول «بقيمة 0.00» وفي عهدته بضاعة. التكلفة المجهولة بتتسمّى وما بتتحسبش.
          const costRead = readUnitRate(it.unitCost);
          // القيمة الغائبة بتتفصل عن المقروءة: المجهول مش صفر، وبيتسمّى في الرسالة تحت.
          const costKnown = (it as any).costUnknown !== true && costRead.ok && costRead.value !== null;
          // الشرط على `value` نفسه مش على `ok` بس: النوع `number | null`، والضرب في null بيرجّع NaN.
          const costValue = costKnown ? costRead.value : null;
          return { qty, value: costValue !== null ? qty * costValue : 0, unknown: costValue === null };
        }));
    if (repOpening.length > 0) {
      const units = repOpening.reduce((s, r) => s + r.qty, 0);
      const value = repOpening.reduce((s, r) => s + r.value, 0);
      const unknownUnits = repOpening.filter(r => r.unknown).reduce((s, r) => s + r.qty, 0);
      const unknownNote = unknownUnits > 0
        ? ` (وفيها ${unknownUnits} وحدة بتكلفة غير معروفة، مش محسوبة في القيمة)`
        : '';
      appAlert(`لا يمكن حذف هذا المندوب: باسمه بضاعة أول المدة ${units} وحدة بقيمة ${value.toFixed(2)}${unknownNote} — دَين على المحل له، وحذفه يشيله من كشفه ويترك مستند أول المدة بلا صاحب.\nانقل بضاعة أول المدة إلى مندوب آخر من مستند الجرد، أو أوقف المندوب بدل حذفه.`);
      return false;
    }
    // 1.7.56: رصيد افتتاحي وحده (٥٠٠٠ بلا أي مستند) فلوس — حذفه كان يعدّي
    // بينما العميل بنفس الرصيد يُمنع. غير المقروء يُمنع أيضاً ويُسمّى.
    {
      const repRow: any = cur.representatives.find(r => r.id === id);
      const rawOb = repRow ? repRow.openingBalance : 0;
      const ob = toAmount(rawOb);
      if ((rawOb !== undefined && rawOb !== null && String(rawOb).trim() !== '' && !(Math.abs(ob) >= 0.005) && Number(rawOb) !== 0 && !Number.isFinite(Number(rawOb)))
        || Math.abs(ob) >= 0.005) {
        appAlert(`لا يمكن حذف هذا المندوب: عليه رصيد افتتاحي ${Math.abs(ob) >= 0.005 ? ob.toFixed(2) : '«' + String(rawOb) + '» غير مقروء'} — حذفه يشيل الرصيد من كل الصفحات.\nصفّر الرصيد الافتتاحي أولاً، أو أوقف المندوب بدل حذفه.`);
        return false;
      }
    }
    if (!appConfirm('هل أنت متأكد من حذف هذا المندوب؟')) return false;
    const repAtDelete = cur.representatives.find(r => r.id === id);
    // AG-P2-ص9ب: السطر يحمل كل ما كان للسجل في لحظة الحذف — الاسم والمعرّف والهاتف والمنطقة،
    // وما كان في عهدته من بضاعة أول المدة (وحدات وقيمة). السطر هو اللحظة الوحيدة التي تُلتقط فيها
    // الهوية قبل أن تختفي، وإعادة المندوب بتقرأ منها.
    const held = repOpening.reduce(
      (acc, r) => ({ units: acc.units + r.qty, value: acc.value + r.value, unknownUnits: acc.unknownUnits + (r.unknown ? r.qty : 0) }),
      { units: 0, value: 0, unknownUnits: 0 }
    );
    const savedRep = await persist(
      { ...cur, representatives: cur.representatives.filter(r => r.id !== id) },
      { action: 'delete', entity: 'representative', entityId: id, details: repAtDelete ? representativeDeleteLine(repAtDelete, held) : '' }
    );
    return savedRep.ok === true;

  };

  // AG-P2-ص9ب: إصلاح واحد على نتيجة فحص العلاقات — إعادة المندوب من سطر حذفه.
  // الهوية فقط: المعرّف والاسم والهاتف والمنطقة من السطر. ولا رصيد ولا طبقة ولا كمية تُكتب هنا:
  // عهدته ترجع من سطر مستند أول المدة اللي بيلاقي صاحبه من جديد، مرة واحدة. ومعرّف ملهوش سطر حذف
  // يُرفض، ومندوب موجود بالفعل يُرفض — الإصلاح مش بيخترع ومش بيكرر.
  const restoreRepresentative = async (id: string, hint?: { name?: string; docNumber?: string }) => {
    const cur = dataRef.current;
    if (!id) return false;
    // اسم الرجل لأغراض الرفض: الاسم من سطر المستند إن وُجد، وإلا رقم المستند — المحل لازم يعرف مين
    // الواقف، مش يفضل بص على معرّف.
    const docLineName = (cur.openingInventoryDocs || [])
      .flatMap(d => d.items || [])
      .filter(it => it && String(it.representativeId || '') === id)
      .map(it => String(it.representativeName || '').trim())
      .find(n => n && n !== 'غير محدد');
    const who = hint?.name
      ? `«${hint.name}» (معرّفه ${id})`
      : docLineName
        ? `«${docLineName}» (معرّفه ${id})`
        : hint?.docNumber
          ? `صاحب المعرّف ${id} في مستند ${hint.docNumber}`
          : `المندوب ${id}`;
    if (cur.representatives.some(r => r.id === id)) {
      appAlert('هذا المندوب موجود بالفعل — لا شيء يُعاد.');
      return false;
    }
    const line = (cur.auditLogs || []).find(l => l.action === 'delete' && l.entity === 'representative'
      && (String(l.entityId || '') === id || repIdFromLine(l.details) === id));
    if (!line) {
      appAlert(`لا يوجد سطر حذف لـ${who} في سجل التدقيق — الحذف تم قبل هذا الإصدار فما كتبش هويته، ولا يمكن إعادة إنشائه من السجل. الطريق الوحيد: نسخة احتياطية أُخذت قبل الحذف.`);
      return false;
    }
    const parsed = parseRepresentativeDeleteLine(line.details);
    if (!parsed.name) {
      appAlert(`سطر حذف ${who} لا يحمل اسمه — الهوية ناقصة، ولا نعيد صفاً بلا اسم.`);
      return false;
    }
    const now = new Date().toISOString();
    const rep = {
      id, name: parsed.name, phone: parsed.phone, company: parsed.company || '', region: parsed.region, notes: '',
      // 1.7.56: الرصيد الافتتاحي وتاريخه من سطر الحذف إن حمله (حذف قديم قبل
      // المنع) — الإعادة لا تصفّر فلوساً كانت على السطر.
      openingBalance: parsed.openingBalance || 0,
      ...(parsed.openingBalanceDate ? { openingBalanceDate: parsed.openingBalanceDate } : {}),
      createdAt: now, updatedAt: now
    };
    const saved = await persist({ ...cur, representatives: [...cur.representatives, rep] }, {
      action: 'restore', entity: 'representative', entityId: id,
      details: `الاسم: ${rep.name} | معرّف المندوب: ${id} | أُعيد من سطر الحذف: ${line.id} بتاريخ ${line.timestamp || ''} | بلا رصيد من السطر: العهدة تجي من سطر مستند أول المدة`
    });
    return saved.ok === true;
  };

  // AG-P2-ص9ب: الإصلاح التاني — نقل أسطر أول المدة اليتيمة إلى مندوب موجود.
  // ده الإصلاح اللي بيشتغل دايماً: ما بيحتاجش حاجة ضاعت. بيغيّر حقل واحد في السطر (representativeId)
  // وبس — كل حقل تاني في المستند زي ما هو بايت-بايت، وقيمة المخزون قبل وبعد واحدة لأن البضاعة بتغيّر
  // صاحبها مش مقدارها. التأكيد بيسمّي من وإلى وعدد السطور والوحدات والقيمة قبل ما يكتب، وسطر التدقيق
  // بيحمل نفس الأرقام. ومندوب مش مفقود أو مندوب هدف مش موجود: رفض.
  const reassignOpeningLines = async (missingRepId: string, targetRepId: string) => {
    const cur = dataRef.current;
    if (!missingRepId || !targetRepId) return false;
    if (missingRepId === targetRepId) {
      appAlert('المندوب المفقود والمندوب الهدف واحد — اختر مندوباً آخر.');
      return false;
    }
    if (cur.representatives.some(r => String(r.id).trim() === String(missingRepId).trim())) {
      appAlert(`المندوب ${missingRepId} موجود بالفعل — لا يوجد سطر يتيم يحتاج نقلاً.`);
      return false;
    }
    const target = cur.representatives.find(r => r.id === targetRepId);
    if (!target) {
      appAlert(`المندوب الهدف ${targetRepId} غير موجود — اختر مندوباً من القائمة.`);
      return false;
    }
    const missing = String(missingRepId).trim();
    // التكلفة المجهولة مش صفر (قاعدة م4): السطر اللي تكلفته مجهولة بيتعدّ ويُسمّى، وما بيدخلش في
    // قيمة بتُعرض للمحل كأنها القيمة المتحركة. والاسم بيمشي مع المعرّف: المستند بيطبع
    // representativeName، فسطر اتنقل لصاحب جديد واسمه القديم بيعرض الرجل الغلط على الورقة.
    const hits: { docNumber: string; units: number; value: number; costKnown: boolean }[] = [];
    const docs = (cur.openingInventoryDocs || []).map(d => {
      let touched = false;
      const items = (d.items || []).map(it => {
        if (String(it?.representativeId ?? '').trim() !== missing) return it;
        touched = true;
        const qty = toAmount(it.quantity);
        // قارئ واحد (openingLineValue): رقم مكتوب بيكسب الوسم، والصفر المتوسّم مجهول.
        const lineCost = openingLineValue(it);
        const costKnown = lineCost.value != null;
        hits.push({
          docNumber: String(d.docNumber || d.id || ''), units: qty,
          value: costKnown ? qty * (lineCost.value as number) : 0, costKnown
        });
        return { ...it, representativeId: targetRepId, representativeName: target.name };
      });
      return touched ? { ...d, items } : d;
    });
    if (hits.length === 0) {
      appAlert(`لا يوجد سطر بضاعة أول المدة يشير إلى المندوب ${missingRepId}.`);
      return false;
    }
    const units = hits.reduce((a, h) => a + h.units, 0);
    const value = hits.reduce((a, h) => a + h.value, 0);
    const unknownLines = hits.filter(h => !h.costKnown).length;
    const docList = [...new Set(hits.map(h => h.docNumber))].join('، ');
    const ok = appConfirm(
      `نقل ${hits.length} سطر بضاعة أول المدة من المندوب ${missing} إلى «${target.name}» (${targetRepId}).\n` +
      `المستندات: ${docList} | السطور: ${hits.length}${unknownLines ? ` (منها ${unknownLines} بتكلفة غير معروفة)` : ''} | ${units} وحدة | قيمة السطور المعروفة ${value.toFixed(2)}` +
      (unknownLines ? ` — السطور المجهولة التكلفة ما دخلتش في القيمة.` : '.') + `\n` +
      `البضاعة بتغيّر صاحبها بس — القيمة الإجمالية للمخزون زي ما هي، وباقي حقول السطر ما بتتغيّرش.`
    );
    if (!ok) return false;
    const saved = await persist({ ...cur, openingInventoryDocs: docs }, {
      // AG-P2-ص9ب: المرساة على المندوب المستلم — هو اللي كشفه اتغيّر وهيتسأل ليه شايل البضاعة،
      // فلازم يلاقي السطر في تاريخه. المندوب المفقود والمستندات والأرقام في التفاصيل، سطر واحد.
      action: 'reassign', entity: 'representative', entityId: targetRepId,
      details: `من: ${missing} | إلى: ${targetRepId} («${target.name}») | المستندات: ${docList} | السطور: ${hits.length}${unknownLines ? ` (منها ${unknownLines} بتكلفة غير معروفة)` : ''} | ${units} وحدة | قيمة السطور المعروفة ${value.toFixed(2)}`
    });
    return saved.ok === true;
  };

  // Products
  const addProduct = async (p: Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'currentStock'>): Promise<boolean> => {
    if ((p as any).minStock !== undefined && !(Number((p as any).minStock) >= 0)) {
      appAlert(`الحد الأدنى من المخزون (${(p as any).minStock}) لا يمكن أن يكون سالباً أو غير مقروء — لم يُحفظ الصنف.`);
      return false;
    }
    if (guardUnitRates([{ label: 'سعر الشراء', raw: (p as any).purchasePrice }, { label: 'سعر البيع', raw: (p as any).salePrice }])) return false;
    if (isEmptyMoney((p as any).purchasePrice) || isEmptyMoney((p as any).salePrice)) {
      appAlert('سعر الشراء وسعر البيع مطلوبان — اكتب 0 إذا كان مجانياً. الفراغ لا يُحفظ صفراً.');
      return false;
    }
    const cur = dataRef.current;
    const now = new Date().toISOString();
    // AG-P2-E/D3c: أسعار الصنف معدَّلات رقمية — «150.50» من النموذج كانت تُخزَّن نصاً
    const purchaseRead = moneyAfterGuard(readUnitRate((p as any).purchasePrice), 'سعر الشراء');
    if (!purchaseRead.ok) { appAlert(purchaseRead.message); return false; }
    const saleRead = moneyAfterGuard(readUnitRate((p as any).salePrice), 'سعر البيع');
    if (!saleRead.ok) { appAlert(saleRead.message); return false; }
    const product: Product = {
      ...p,
      purchasePrice: roundRateValue(purchaseRead.value),
      salePrice: roundRateValue(saleRead.value),
      id: generateId(), currentStock: 0, createdAt: now, updatedAt: now
    };
    const res = await persist({ ...cur, products: [...cur.products, product] }, {
      action: 'create', entity: 'product', entityId: product.id,
      // HW33: السطر بيحمل بداية تاريخ السعر — القيمة القديمة (null، مفيش سعر قبل كده) والجديدة.
      details: productAuditDetails('create', null, product)
    });
    if (!res.ok) return false;
    // HW33 (قرار المالك، ١١ ديسمبر): سعر شراء صفر **صريح** بيتقبل — بضاعة مجانية/هدية موجودة في
    // المحلات — لكن بتحذير مسمّى. الصامت هو المرفوض: صفر بلا كلمة بيخلّي الربح يبان أكبر من
    // الحقيقة وما حدش يعرف ليه. والتحذير بعد الحفظ: «اتحفظ» ما تتقالش قبل ما الحفظ ينجح.
    if (purchasePriceBecameZero(null, product)) appAlert(zeroPurchaseWarning(product.name));
    return true;
  };

  const updateProduct = async (id: string, updates: Partial<Product>): Promise<boolean> => {
    const cur = dataRef.current;
    const storedProduct = cur.products.find(p => p.id === id);
    // PDF16 (٥): قائمة بيضاء — تعديل الصنف كان بينشر `...updates` كله، فحمولة
    // فيها currentStock/id/createdAt مختلفة كانت بتكتب رصيداً وهوية وتاريخاً
    // من باب التعديل بلا مستند ولا حركة. المختلف يُرفض بالاسم؛ والمطابق
    // للمخزَّن يعدّي (شاشة بتبعت الصف كله ما تتكسرش). وحقل برّه القائمة يُرفض.
    {
      const allowed = new Set(['name', 'tradeName', 'activeIngredient', 'concentration', 'company', 'unit',
        'purchasePrice', 'salePrice', 'minStock', 'category', 'notes', 'syncOpId']);
      const protectedFields: Array<[string, string]> = [
        ['currentStock', 'رصيد المخزون'], ['id', 'معرّف الصنف'], ['createdAt', 'تاريخ إنشاء الصنف']
      ];
      for (const [field, label] of protectedFields) {
        if (field in (updates as any) && storedProduct
          && String((updates as any)[field] ?? '') !== String((storedProduct as any)[field] ?? '')) {
          appAlert(`${label} لا يتغيّر من تعديل الصنف (المخزَّن: ${(storedProduct as any)[field]} — المرسل: ${(updates as any)[field]}) — لم يُحفظ التعديل. الرصيد يتغيّر بمستند (استلام/بيع/مرتجع/تسوية أول مدة) بس.`);
          return false;
        }
      }
      const unknownFields = Object.keys(updates as any).filter((k) => !allowed.has(k)
        && !protectedFields.some(([f]) => f === k) && k !== 'updatedAt');
      if (unknownFields.length) {
        appAlert(`حقل غير مسموح في تعديل الصنف: ${unknownFields.join('، ')} — لم يُحفظ التعديل.`);
        return false;
      }
      if ('minStock' in (updates as any) && !(Number((updates as any).minStock) >= 0)) {
        appAlert(`الحد الأدنى من المخزون (${(updates as any).minStock}) لا يمكن أن يكون سالباً أو غير مقروء — لم يُحفظ التعديل.`);
        return false;
      }
      // الحقول المحمية المطابقة لا تُنشر أصلاً — المخزَّن هو الحكم.
      const { currentStock: _cs, id: _pid, createdAt: _ca, updatedAt: _ua, ...safeUpdates } = updates as any;
      updates = safeUpdates;
    }
    const storedRaw = (key: 'purchasePrice' | 'salePrice') => (storedProduct ? (storedProduct as any)[key] : undefined);
    // نص مخزَّن يُعاد كما هو يمرّ؛ نص جديد أو مختلف غير مقروء يُرفض
    if (guardUnitRates([
      { label: 'سعر الشراء', raw: (updates as any).purchasePrice, storedRaw: storedRaw('purchasePrice') },
      { label: 'سعر البيع', raw: (updates as any).salePrice, storedRaw: storedRaw('salePrice') }
    ])) return false;
    if (('purchasePrice' in updates && isEmptyMoney((updates as any).purchasePrice) && !isUnchangedStoredText((updates as any).purchasePrice, storedRaw('purchasePrice')))
      || ('salePrice' in updates && isEmptyMoney((updates as any).salePrice) && !isUnchangedStoredText((updates as any).salePrice, storedRaw('salePrice')))) {
      appAlert('سعر الشراء وسعر البيع مطلوبان — اكتب 0 إذا كان مجانياً. الفراغ لا يُحفظ صفراً.');
      return false;
    }
    // القيمة المخزَّنة تُكتب كما هي حرفياً (الانتشار `...updates` يحملها)، ولا تُعاد قراءتها
    const keepPurchaseRaw = isUnchangedStoredText((updates as any).purchasePrice, storedRaw('purchasePrice'));
    const keepSaleRaw = isUnchangedStoredText((updates as any).salePrice, storedRaw('salePrice'));
    let newCost: number | null = null;
    if ('purchasePrice' in updates && !keepPurchaseRaw) {
      const costRead = moneyAfterGuard(readUnitRate((updates as any).purchasePrice), 'سعر الشراء');
      if (!costRead.ok) { appAlert(costRead.message); return false; }
      newCost = roundRateValue(costRead.value);
    }
    let newSale: number | null = null;
    if ('salePrice' in updates && !keepSaleRaw) {
      const saleRead = moneyAfterGuard(readUnitRate((updates as any).salePrice), 'سعر البيع');
      if (!saleRead.ok) { appAlert(saleRead.message); return false; }
      newSale = roundRateValue(saleRead.value);
    }
    // tip25 (حكم المالك، 10 ديسمبر): تعديل سعر الصنف لا يكتب تاريخاً. كان هنا ملء رجعي يمرّ على
    // كل فاتورة قديمة للصنف ويكتب سعر الشراء الجديد في سطور تكلفتها مجهولة ويمسح وسمها — أي أن
    // سعر شراء اليوم يصبح تكلفة بيع فات كأثر جانبي لتعديل الصنف، ولا محل يقرأ «عدّلت السعر»
    // على أنه «أعد كتابة فواتيري». (قياس: بيع 5×200 بلا تكلفة ومرتجع 2 مجهول، وبعد كتابة سعر
    // 100 صار الربح المعروف 500.00 والحقيقة 300.00 — 200.00 زيادة، لأن السطور وحدها تُكتب
    // والمرتجعات لا.) السعر حقيقة عن الصنف، لا عن بيوع مضت. إصلاح تكاليف قديمة يحتاج فعلاً
    // صريحاً منفصلاً يقول كم فاتورة سيمسّ ويسأل أولاً ويشمل سطور المرتجعات بنفس الشروط.
    const nextProduct: Product | null = storedProduct ? {
      ...storedProduct,
      ...updates,
      ...(newCost !== null ? { purchasePrice: newCost } : {}),
      ...(newSale !== null ? { salePrice: newSale } : {}),
      updatedAt: new Date().toISOString()
    } : null;
    // AGP-059: اسم الصنف في سطور الفواتير والمرتجعات والاستلامات وحركات المخزون — الربط
    // بالـ`productId` مش بالاسم، فصنفين بنفس الاسم ما يتلخبطوش.
    const productRename = nextProduct && storedProduct && nextProduct.name !== storedProduct.name
      ? String(nextProduct.name || '').trim()
      : '';
    if (productRename && !await ensureItemsOrRefuse()) return false;
    const renamedProductDocs = productRename ? renameProductInDocs(dataRef.current as any, id, productRename) : {};
    const res = await persist({
      ...cur,
      ...renamedProductDocs,
      products: cur.products.map(p => p.id === id ? (nextProduct as Product) : p)
    }, {
      action: 'update',
      entity: 'product',
      entityId: id,
      // HW33: كل حقل اتغيّر بيسجّل قيمته القديمة والجديدة ({old,new}) — الاسم والمادة الفعالة
      // والشركة وسعر الشراء وسعر البيع والحد الأدنى. قبل كده كان الاسم بس، فسعر الصنف مالوش تاريخ.
      // تعديل بلا أي تغيير بيرجع للشكل القديم (اسم الصنف أو المعرّف) — مفيش سطر بيدّعي تغييراً.
      // تعديل بلا تغيير: السطر لازم يقول اسم الصنف — كان بيرجع معرّفه الخام (UUID) في التقارير،
      // والمالك بيقرا السطر ده وهو بيحقق في تغيير سعر، فـUUID مكان الاسم بيخليه يلف ويدور.
      details: (nextProduct ? productAuditDetails('update', storedProduct, nextProduct) : '')
        || (updates.name || (storedProduct && storedProduct.name) || id)
    });
    if (!res.ok) return false;
    // نفس تحذير الصفر المسمّى على باب التعديل: الصفر المكتوب بيتحفظ، والكلمة بتظهر معاه.
    if (nextProduct && purchasePriceBecameZero(storedProduct, nextProduct)) appAlert(zeroPurchaseWarning(nextProduct.name));

    return true;
  };

  const deleteProduct = async (id: string) => {
    if (!await ensureItemsOrRefuse()) return;
    const cur = dataRef.current;
    // م11 (شرط الرابعة ١): الرسالة بتسمّي **العدد** مش النوع بس — «مستخدم في ٣ فواتير و١ توريد»
    // مش «فواتير أو توريدات». العدّ بيتحسب من نفس المصفوفات اللي الحارس بيقراها.
    const nf = (n: number) => NF_AR.format(n);
    const prodUsage = productDeleteUsage(cur as any, id);
    const invoicesUsing = prodUsage.invoices;
    const returnsUsing = prodUsage.returns;
    const receiptsUsing = prodUsage.receipts;
    const repReturnsUsing = prodUsage.repReturns;
    const openingUsing = prodUsage.openingDocs;
    const adjUsing = prodUsage.adjustments;
    const moveUsing = prodUsage.movements;
    const usedInInvoices = invoicesUsing > 0;
    const usedInReturns = returnsUsing > 0;
    const usedInReceipts = receiptsUsing > 0;
    const usedInRepReturns = repReturnsUsing > 0;
    const usedInOpening = openingUsing > 0;
    if (usedInInvoices || usedInReturns || usedInReceipts || usedInRepReturns || usedInOpening || adjUsing || moveUsing) {
      const word = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n === 2 ? one : (n % 100 >= 3 && n % 100 <= 10) ? few : many);
      const parts: string[] = [];
      if (usedInInvoices) parts.push(`${nf(invoicesUsing)} ${word(invoicesUsing, 'فاتورة', 'فواتير', 'فاتورة')}`);
      if (usedInReceipts) parts.push(`${nf(receiptsUsing)} ${word(receiptsUsing, 'توريد', 'توريدات', 'توريد')}`);
      if (usedInReturns) parts.push(`${nf(returnsUsing)} ${word(returnsUsing, 'مرتجع', 'مرتجعات', 'مرتجع')}`);
      if (usedInRepReturns) parts.push(`${nf(repReturnsUsing)} ${word(repReturnsUsing, 'مرتجع مندوب', 'مرتجعات مندوبين', 'مرتجع مندوب')}`);
      if (usedInOpening) parts.push(`${nf(openingUsing)} ${word(openingUsing, 'مستند أول المدة', 'مستندات أول المدة', 'مستند أول المدة')}`);
      if (prodUsage.openingDrafts) parts.push(`${nf(prodUsage.openingDrafts)} مسودة أول مدة`);
      if (prodUsage.openingGroups) parts.push(`${nf(prodUsage.openingGroups)} مجموعة أول مدة`);
      if (adjUsing) parts.push(`${nf(adjUsing)} تسوية أول مدة`);
      if (moveUsing) parts.push(`${nf(moveUsing)} حركة مخزون`);
      // ١٥ ديسمبر (مقاس المراجع المستقل): الرسالة كانت بتوعد بخاصية مش موجودة — `Product` مالهاش
      // حقل حالة، ومفيش كود بيقرا ملاحظة «متوقف». وعد كاذب بيتشال، والنص بيقول الحقيقة والبديل.
      appAlert(`لا يمكن حذف هذا الصنف: مستخدم في ${parts.join(' و')} — حذفه يسب سطوراً بتشاور على صنف مش موجود، فتفسد تقارير المبيعات وحركة المخزون.\nالصنف بيتمسح بس لما ميبقاش عليه أي حركة. لو عايز توقفه، صفّر مخزونه — البرنامج لسه مش بيدعم حالة "موقوف" للصنف.`);
      return;
    }
    const product = cur.products.find(p => p.id === id);
    // N9: رصيد سالب = عجز بيع فوق المخزون — حذفه يمحو العجز وأثره. ممنوع حتى التسوية.
    if (product && product.currentStock < 0) {
      appAlert(`لا يمكن حذف «${product.name}»: رصيده سالب (${product.currentStock}) — ده عجز بيع فوق المخزون، وحذفه يمحو العجز وأثره على التكلفة والربح. سوِّ العجز الأول (استلام أو تسوية أول مدة) لحد ما الرصيد يبقى صفر أو موجب، وبعدها احذف.`);
      return;
    }
    if (product && product.currentStock > 0) {
      if (!appConfirm(`هذا الصنف لديه رصيد مخزون حالي (${product.currentStock}). حذفه سيفقد سجل هذه الكمية نهائياً. هل أنت متأكد؟`)) return;
    } else {
      if (!appConfirm('هل أنت متأكد من حذف هذا الصنف؟')) return;
    }
    // AG-P2-02 (قرار المالك): لا تنظيف تلقائي عند الحذف. بقايا الصنف تُزال بأداة صريحة يطلبها المحل
    // (`cleanOrphanProductRows` في القاعدة)، فلا يمسح البرنامج صفوفاً من خلف ظهره.
    // D-13 (مقاس ١٥ ديسمبر): طبقات المخزون الخاصة بالصنف كانت بتفضل بعد حذفه — مقاس: صنف بلا
    // فواتير ولا استلامات وله طبقة ٣ وحدات ⇒ الحذف عدّى وخلّى **صف طبقة بيشاور على صنف مش موجود**،
    // فتقييم المخزون بيفضل يحسب بضاعة مالهاش صنف. الطبقات دي سجل مخزون الصنف نفسه، والتأكيد فوق
    // بيقول للمحل إن الكمية هتضيع — فبتتمسح معه وبعددها في سطر التدقيق، مش بتتساب يتيمة.
    const removedLayers = (cur.inventoryLayers || []).filter(l => l.productId === id);
    const removedLayerUnits = removedLayers.reduce((s, l) => s + (Number(l.quantity) || 0), 0);
    await persist({
      ...cur,
      products: cur.products.filter(p => p.id !== id),
      inventoryLayers: (cur.inventoryLayers || []).filter(l => l.productId !== id)
    }, {
      action: 'delete', entity: 'product', entityId: id,
      details: removedLayers.length > 0
        ? `حذف الصنف مع ${removedLayers.length} طبقة مخزون (${removedLayerUnits} وحدة) — مفيش صف بيشاور على صنف محذوف`
        : ''
    });

  };

  /**
   * متوسط ٢٨ (R4) + منخفض ٤٧ (R5): طبقة بلا صنف أو بتكلفة مجهولة لها طريق
   * إصلاح واحد من شاشة الأصناف — إسناد لصنف موجود بتكلفة يدخلها صاحب
   * المحل، في حفظ واحد مع سطر تدقيق. الكمية تدخل رصيد الصنف عند الإسناد
   * الأول فقط (لم تكن في رصيد أحد)، وتصحيح تكلفة طبقة صنفها معروف لا
   * يحرّك الرصيد. طبقة صنفها معروف لا تُنقل لصنف آخر من هنا.
   */
  const assignUnknownLayer = async (
    layerId: string, productId: string, unitCost: number, zeroConfirmed = false
  ): Promise<boolean> => {
    const result = assignUnknownLayerInData(dataRef.current, layerId, productId, unitCost, zeroConfirmed);
    if (!result.ok) { appAlert(result.error); return false; }
    const res = await persist(result.nextData, {
      action: 'update', entity: 'inventoryLayer', entityId: String(layerId), details: result.details
    });
    return !!res.ok;
  };

  // AG-P2-N1: حركتان تبدأان معاً (دبل كليك أو Enter مرتين) كانتا تقرآن نفس الحالة قبل أن يصل أي
  // حفظ، فتُبنى الحمولة الثانية بلا الأولى ويُكتب الأخير وحده. الحركات صارت تصطف: كل واحدة تقرأ
  // الحالة بعد أن تُطبَّق التي قبلها. الطابور لا يزيد زمن الحركة الواحدة: الكتابة نفسها لم تتغيّر.
  const mutationChainRef = useRef<Promise<unknown>>(Promise.resolve());
  // AG-P2-N2: مسار الإغلاق يسأل الطابور: «خلصت؟» — بلا نداء من داخل حركة، فلا انتظار دائري.
  useEffect(() => {
    registerMutationDrain(() => mutationChainRef.current);
    return () => registerMutationDrain(null);
  }, []);
  const withMutationLock = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = mutationChainRef.current.then(fn, fn);
    mutationChainRef.current = run.then(() => undefined, () => undefined);
    return run;
  };

  // Invoices - FIFO cost layers + منع المخزون السالب + ترقيم تسلسلي غير متكرر
  const addInvoice = async (
    inv: Omit<Invoice, 'id' | 'number' | 'createdAt' | 'updatedAt'>,
    paidAmount?: number,
    raws?: InvoiceInputRaws,
    // ١٥ ديسمبر (مقاس المراجعة الافتراضية): تحذير «البيع أكتر من المخزون» كان في الشاشة بس،
    // فأي مسار تاني (المزامنة · المساعد) كان بيبيع بالسالب في صمت. الحساب بقى هنا — مصدر واحد —
    // والشاشة بتتمرّر لها بوابة التأكيد. أي مسار بلا بوابة بياخد **نفس التحذير** كإشعار.
    opts?: { shortageGate?: (message: string) => boolean; onShortageWarning?: (message: string) => void }
  ): Promise<boolean> => {
    // ١٢ ديسمبر (قارئ F) + ١٥ ديسمبر (PC-048، قرار المالك): تاريخ مطلوب في **مسارات المتجر**
    // كمان، مش في الشاشات بس. `documentDateCheckIfProvided` كانت بتسمح بالحقل الغايب، فالمزامنة
    // والمساعد والاستيراد كانوا بيكتبوا يوم UTC صامتاً. الغياب أو الفراغ ⇒ مفيش حفظ برسالة مسمّاة.
    const dateCheck = checkDocumentDate(inv.date, 'تاريخ الفاتورة');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
    const futureWarn = futureDateWarning(inv.date, 'تاريخ الفاتورة');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    // ١٥ ديسمبر (قرار المالك): سقوف الأرقام على **مسار الحفظ نفسه** — غلطة خانة (١٠^١٢) كانت
    // بتتحفظ كفاتورة حقيقية. الرفض بيسمّي الخانة والرقم والسقف.
    const invLimit = invoiceLimitViolation(inv as any);
    if (invLimit) { appAlert(invLimit.message); return false; }
    // AG-P2-N1: تُبنى الفاتورة من آخر حالة (بما فيها الحفظ الذي لم تؤكده القاعدة بعد)، لا من آخر
    // نسخة مؤكَّدة. البناء من المؤكَّد كان يجعل حفظين في نافذة واحدة يكتبان حمولة واحدة، فتضيع الأولى.
    // PC-107 (قرار ١٤ ديسمبر): **مفيش فاتورة بلا سطور** — البوابة في المتجر مش في الشاشة.
    // مقاس: فاتورة بلا سطور اتعملت واتعمل معاها تحصيل ١٠٠، والطباعة بترفضها والتعديل بيمنع
    // إضافتها، فقفلت على نفسها. الرفض هنا قبل أي كتابة أو ترقيم.
    if (!Array.isArray(inv.items) || inv.items.length === 0) {
      appAlert('الفاتورة لازم يكون فيها صنف واحد على الأقل — مافيش فاتورة بلا سطور.');
      return false;
    }
    const current = dataRef.current || loadData();
    if (guardUnitRates([
      ...(inv.items || []).flatMap((it, i) => [{ label: `سعر بند ${it.productName || i + 1}`, raw: (it as any).unitPrice }])
    ])) return false;
    // PC-051 (قرار ١٤ ديسمبر): «مسدد الآن» نص غير مقروء كان بيتحوّل صفراً صامتاً — الفاتورة
    // تتحفظ بلا تحصيل والفلوس تضيع بلا كلمة (مقاس: 'كلام' و'١٢٣٤' ⇒ صفر تحصيل وصفر تنبيه).
    // القاعدة: أي نص مش رقم صالح يرفض الحفظ ويسمّي الخانة والقيمة. الصفر الصريح يعدّي.
    const paidRawText = String(raws?.paidAmount ?? paidAmount ?? '').trim();
    if (paidRawText !== '') {
      const paidRead = readMoney(paidRawText);
      if (!paidRead.ok || paidRead.value === null || paidRead.value === undefined) {
        appAlert(`المبلغ المسدد «${paidRawText}» مش رقم صالح — اكتبه أرقاماً (مثال: 100) أو اتركه فارغاً. لم تُحفظ الفاتورة.`);
        return false;
      }
    }
    if (guardAmbiguousMoney([
      ...(inv.items || []).flatMap((it, i) => [{ label: `إجمالي بند ${it.productName || i + 1}`, raw: (it as any).total }]),
      { label: 'الخصم', raw: raws?.discount ?? (inv as any).discount },
      { label: 'المبلغ المسدد', raw: raws?.paidAmount ?? paidAmount }
    ])) return false;
    // AG-P2-02: سعر بند الفاتورة مطلوب — الفراغ ليس صفراً (بند مجاني يُكتب 0 صراحةً)
    const emptyPriceLine = (inv.items || []).findIndex((it) => isEmptyMoney((it as any).unitPrice));
    if (emptyPriceLine >= 0) {
      appAlert(`سعر بند «${(inv.items || [])[emptyPriceLine].productName || emptyPriceLine + 1}» مطلوب — اكتب 0 إذا كان مجانياً. الفراغ لا يُحفظ صفراً.`);
      return false;
    }
    // M5: إجمالي بند لا يساوي الكمية×السعر (خصم سطر ضمني) كان بيتبدل صامتًا بحاصل
    // الضرب. الرفض صريح بالاسم والرقمين — مفيش حقل خصم سطر، فالخصم مكانه خانة الفاتورة.
    const lineTotalMismatch = invoiceLineTotalMismatch(inv.items as any[]);
    if (lineTotalMismatch) { appAlert(lineTotalMismatch); return false; }
    const customer = current.customers.find(c => c.id === inv.customerId);
    if (!customer) {
      appAlert('العميل المختار غير موجود');
      return false;
    }
    // PC-103 (مراجعة ١٤ ديسمبر): العميل الموقوف ما يتسجلش عليه مستند جديد — البوابة هنا كمان
    // مش في الشاشة بس، فأي مسار (موبايل، استيراد، نداء مباشر) بيعدّي على نفس الحكم.
    // الشاشة بتوريه وبتحذّر (تحذير مش إخفاء) وبعدين ترجّعه «نشط» بقرار صريح قبل الحفظ.
    if (customerIsStopped(customer)) {
      appAlert(
        `العميل «${customer.name}» موقوف — السبب: ${String((customer as any).notes || '').trim() || 'غير مذكور'}.\n`
        + 'ما ينفعش يتسجّل عليه مستند جديد وهو موقوف. رجّعه «نشط» من شاشة العملاء لو القرار إنه يشتري تاني، وبعدها سجّل الفاتورة.'
      );
      return false;
    }
    // قرار المالك (١١/١٢): الفاتورة بدون أصناف ما بتترفضش من طبقة البيانات — الشاشة بتحذّر
    // والمحل بيقرر. الرفض هنا كان بيمنع فاتورة بمبلغ مسدد بلا أصناف حتى بعد تأكيد المحل.
    const paidNowEarly = paidRawText !== ''
      ? Number(readMoney(paidRawText).value) || 0
      : (Number(paidAmount) || 0);
    if ((inv.discount || 0) < 0 || paidNowEarly < 0) {
      appAlert('لا يمكن إدخال قيم سالبة للخصم أو المبلغ المسدد');
      return false;
    }

    // تجميع الكميات المطلوبة لكل صنف لمنع تجاوز المخزون عند تكرار نفس الصنف بأسعار مختلفة
    const requestedQtyByProduct: Record<string, number> = {};
    for (const item of inv.items) {
      // AG-P2-tip25-ب: السالب يُقاس على المعدّل المقروء لا على النص كما وصل
      // نص غير مقروء مش «سالب»: السطر المحفوظ بيتحفظ حرفياً، والجديد بيترفض من حارس السعر فوق
      const priceRead = readUnitRate((item as any).unitPrice);
      if (!(item.quantity > 0) || (priceRead.ok && Number(priceRead.value) < 0)) {
        appAlert(`بيانات غير صالحة للصنف "${item.productName}"`);
        return false;
      }
      const product = current.products.find(p => p.id === item.productId);
      if (!product) {
        appAlert('صنف غير موجود: ' + item.productName);
        return false;
      }
      requestedQtyByProduct[item.productId] = (requestedQtyByProduct[item.productId] || 0) + item.quantity;
    }
    // ١٥ ديسمبر (مقاس المراجع المستقل): بوابة الفاتورة (بلا أصناف · مدفوع أكبر من الإجمالي ·
    // سقف ٥٠٬٠٠٠) كانت في الشاشة بس، ففاتورة ٦٠٬٠٠٠ من المزامنة اتحفظت بصفر تنبيهات.
    // البوابة بقت هنا — مصدر واحد لكل مسار، والشاشة بتعرض اللي الستور رجّعه.
    const saveGate = invoiceSaveGate({
      itemCount: (inv.items || []).length,
      paidNow: paidNowEarly,
      total: Number(inv.total) || 0,
      currency: (current.settings && (current.settings as any).currency) || 'ج.م'
    });
    if (saveGate) {
      if (saveGate.kind === 'alert') { appAlert(saveGate.message); return false; }
      // AGP-221: السؤال الواحد بيقول كمان مصير الزيادة (رصيد دائن) — كان في سؤال تاني منفصل.
      const excess = paidNowEarly > Number(inv.total) + 0.005 ? roundMoney(paidNowEarly - Number(inv.total)) : 0;
      const message = excess > 0
        ? `${saveGate.message}\nالزيادة ${excess} هتتسجل رصيد دائن للعميل (دفعة على الحساب).`
        : saveGate.message;
      const gate = opts && typeof opts.shortageGate === 'function' ? opts.shortageGate : null;
      if (gate) { if (!gate(message)) return false; }
      else appAlert(message);
    }
    // تحذير النقص — من الستور، فكل مسار بياخده بنفس النص.
    // قرار المالك (١٧ ديسمبر ٢:٣٩ ص، عبر المنسّق): سلوك واحد في كل المسارات — تحذير + السماح +
    // المخزون ينزل سالب + لافتة «رصيد سالب — محتاج جرد». ممنوع مسار يرفض والتاني يعدّي، وكان ده
    // الفرق المقاس في محاكاة يوم العمل: المسار اللي بيمرّر بوابة كان بيرفض، والمسار المباشر بيعدّي.
    // فالتحذير هنا **إبلاغ فقط** — مفيش `return false` منه في أي مسار. البوابة (`shortageGate`)
    // فضلت لبوابة الفاتورة وحدها (بلا أصناف · مدفوع أكبر من الإجمالي · سقف المبلغ).
    // 1.7.48: بيع بتاريخ قبل طبقة المخزون المستهلكة — تأكيد في المتجر نفسه
    // (كل المسارات) يسمّي أثر الربح قبل الحفظ، لا في الشاشة فقط.
    const futureStockWarn = futureStockWarning(
      futureStockShortages(inv.items || [], current.products, current.inventoryLayers || [], String(inv.date || '')),
      String(inv.date || '').slice(0, 10));
    if (futureStockWarn && !appConfirm(futureStockWarn)) return false;
    const shortageWarning = stockShortageWarning(stockShortages(inv.items || [], current.products));
    if (shortageWarning) {
      // إبلاغ فقط في كل المسارات: مفيش بوابة بتتراجع هنا ومفيش return false —
      // البيع بيتحفظ والمخزون ينزل سالب (قرار المالك: تحذير + سماح).
      const notify = opts && typeof opts.onShortageWarning === 'function' ? opts.onShortageWarning : null;
      if (notify) notify(shortageWarning);
      else appAlert(shortageWarning);
    }
    // قرار المالك (١١/١٢): البيع الزيادة **مسموح** — المحل واقف قدام العميل، ومنع بيعة حقيقية
    // أخطر من رقم مخزون غلط. المخزون بينزل للسالب (مش يفضل زي ما هو)، والسالب بيبان في الأصناف
    // والتقارير بعلامة «رصيد سالب — محتاج جرد». التحذير على الشاشة قبل الحفظ، مش رفض هنا.
    // (الشاشة بتحذّر بالمتاح/المطلوب/الفرق عبر `stockShortageWarning` — التحذير مش هنا.)

    let invoiceNumber = '';
    const pendingNumber = pendingInvoiceNumberRef.current;
    // منع تكرار فاتورة الموبايل (كسر المراجع العدائي، ١١ ديسمبر): الطابور بيسحب العملية كل
    // ١٥ ثانية، و«اتطبقت» بتتكتب في خطوة منفصلة بعد الحفظ. لو البرنامج قفل أو الـIPC فشل بعد
    // الحفظ، العملية تفضل pending وتتطبّق تاني — والكود كان بيديها **رقم جديد** ويكمّل، فالعميل
    // بيتحمّل مرتين والمخزون بينزل مرتين. الرقم المحجوز بقى هو مفتاح المنع: لو موجود في
    // الفواتير، العملية دي اتنفّذت خلاص ⇒ نرجّع نجاح بلا أي كتابة (idempotent).
    if (pendingNumber && current.invoices.some(i => i.number === pendingNumber)) {
      pendingInvoiceNumberRef.current = '';
      return true;
    }
    if (pendingNumber) {
      invoiceNumber = pendingNumber;
      pendingInvoiceNumberRef.current = '';
    }
    if (!invoiceNumber && typeof window !== 'undefined' && window.electronAPI?.dbNextInvoiceNumber) {
      try {
        const res = await window.electronAPI.dbNextInvoiceNumber();
        if (res?.success && res.number) invoiceNumber = res.number;
      } catch { /* fallback below */ }
    }
    if (!invoiceNumber || current.invoices.some(i => i.number === invoiceNumber)) {
      invoiceNumber = allocateUniqueLocalInvoiceNumber(current.invoices);
    }

    const latest = loadData();
    const now = new Date().toISOString();
    let layers: InventoryLayer[] = [...(latest.inventoryLayers || [])];

    // tip30-mب: «وقت البيع» هو يوم الفاتورة نفسه. فاتورة بتاريخ ماضي (أو مستوردة) سعر الصنف
    // النهاردة مش تكلفة بيعها: الرقم ده مجرد إعداد على الصنف، مش دليل على تكلفة يوم البيع.
    // فالاحتياطي يبقى صفر (والسطر يتوسم مجهول) إلا لو الفاتورة في نفس اليوم — حكم المالك 10 ديسمبر.
    const saleIsToday = inv.date === todayLocalDate();

    // tip31: التحقق قبل الـ`map` — الرفض بيرجع من الدالة، مش من الكولباك.
    const priceByItemIndex: number[] = [];
    for (let i = 0; i < inv.items.length; i++) {
      const priceRead = moneyAfterGuard(readUnitRate((inv.items[i] as any).unitPrice), 'سعر الوحدة');
      if (!priceRead.ok) { appAlert(priceRead.message); return false; }
      priceByItemIndex[i] = roundRateValue(priceRead.value);
    }
    // FIFO: خصم من أقدم الطبقات وحساب متوسط التكلفة للبند
    const itemsWithCost = inv.items.map((item, itemIndex) => {
      const product = latest.products.find(p => p.id === item.productId);
      // وقت البيع: سعر الصنف هنا هو تكلفة الشراء المقروءة في يوم البيع، فيُقيَّم به الشورت فال
      const saleDayFallback = saleIsToday ? (Number(product?.purchasePrice) || 0) : 0;
      // PC-063 (قرار ١٤ ديسمبر): التخصيص يحترم تاريخ المستند — فاتورة في الماضي ما تاخدش تكلفة
      // استلام لسه ما وصلش. الجزء اللي جاي من طبقة أحدث بيتخصم من الرف ويفضل **مجهول التكلفة**.
      const consumed = consumeFifoLayers(layers, item.productId, item.quantity, saleDayFallback, { atSaleTime: true, notAfterDate: inv.date });
      layers = consumed.layers;
      return {
        ...item,
        // AG-P2-E/D3c: سعر الوحدة رقم لا نص — «150.50» كانت تُخزَّن نصاً في البنود
        quantity: Number(item.quantity) || 0,
        unitPrice: priceByItemIndex[itemIndex],
        total: roundMoney((Number(item.quantity) || 0) * priceByItemIndex[itemIndex]),
        costAtSale: consumed.averageCost,
        // tip25 (حكم المالك): المعرفة تُقرأ من الاستهلاك نفسه لا من الرقم النهائي — كل طبقة
        // لمسها البيع معروفة؟ الطبقة الواحدة المجهولة تجعل السطر مجهولاً، والمتوسط لا يمحوها.
        ...(consumed.costUnknown ? { costUnknown: true } : {}),
        ...(!consumed.costUnknown && !consumed.costEstimated && consumed.averageCost === 0
          && consumed.consumed.length > 0 ? { costKnownZero: true, costUnknown: false } : {}),
        // AG-P2-M75: كمية بلا طبقة اتقيّمت بسعر وقت البيع = **تقدير** — رقمه بيفضل على السطر،
        // ومش داخل الربح المؤكد، ومسمّى على صفحة الأرباح.
        ...(consumed.costEstimated ? { costEstimated: true } : {}),
        // قرار المالك (١١/١٢): البيع الزيادة مسموح — والنقص بيتسجّل على السطر نفسه عشان
        // انحراف الطبقات يبقى **مفسَّراً** بدل ما يصرخ على حالة إحنا قصدناها.
        ...(consumed.shortfall > 0 ? { stockShortfall: consumed.shortfall } : {}),
        // PC-063: وحدات من بضاعة وصلت بعد تاريخ الفاتورة — مسمّاة على السطر، ومخرجها من الربح المؤكد.
        ...(consumed.futureStockQty > 0 ? { consumedFutureStock: consumed.futureStockQty, costUnknown: true, unknownQty: consumed.futureStockQty } : {}),
        // كسر المراجع (١٤ ديسمبر): أجزاء الطبقات اللي البيع خصمها بتتحفظ بهويتها على سطر
        // الفاتورة (زي مرتجع المندوب). من غيرها، تعديل الفاتورة كان بيرجّع الكمية **بمتوسط
        // السطر** وفي طبقة جديدة برقم الفاتورة — فيسحق استلامين مختلفي التكلفة في طبقة واحدة
        // (مقاس: 10×60 + 10×70 ← تعديل ⇒ طبقة 10×61.67 بدل 10×70) ويكسر هوية الأصل.
        ...(consumed.consumed.length > 0 ? { consumedLayers: consumed.consumed } : {})
      };
    });

    const subtotal = roundMoney(itemsWithCost.reduce((s, i) => s + i.total, 0));
    // AG-P4-a3: الخصم لا يتجاوز إجمالي البنود — يُقيَّد ويُعلَن للمحل، ولا يُخزَّن إجمالي سالب أبداً
    const discountRead = moneyAfterGuard(readMoney((inv as any).discount), 'الخصم');
    if (!discountRead.ok) { appAlert(discountRead.message); return false; }
    const wantedDiscount = Math.max(0, discountRead.value);
    const discount = Math.min(wantedDiscount, subtotal);
    if (wantedDiscount > subtotal) {
      // PDF16 (٦): تأكيد قبل القصّ — إلغاء = لا حفظ، مش تنبيه بعد ما اتقصّ.
      if (!appConfirm(`الخصم ${wantedDiscount} أكبر من إجمالي البنود ${subtotal}.\nهيتقيّد الخصم إلى ${discount} والإجمالي هيبقى صفر — أكمّل الحفظ كده؟ إلغاء = لا حفظ، عدّل الخصم أو البنود.`)) return false;
    }
    const total = Math.max(0, roundMoney(subtotal - discount));
    // AG-P2-D: الخصم يوزَّع على السطور مرة واحدة وقت إنشاء الفاتورة، والنصيب يُختم على السطر
    // نفسه — فأي مرتجع، أو أي شاشة تقرأ سطراً واحداً، ترى نفس الحصة لا تقريباً جديداً.
    const allocation = allocateDiscountByLine(itemsWithCost, discount);
    const itemsWithShare = itemsWithCost.map((it, i) => ({ ...it, discountSharePi: allocation[i].sharePi }));
    // PC-112: البوابة قبل أي كتابة — بيع بأقل من التكلفة بيتأكد بالرقم، والرفض ما بيحفظش.
    {
      const belowCost = belowCostWarningText(itemsWithShare);
      if (belowCost && !appConfirm(belowCost)) return false;
    }
    // الحارس في الكود لا في الاختبار: مجموع الحصص المختمة = الخصم بالقروش، وإلا خطأ صريح
    assertDiscountSharesSum(itemsWithShare, discount);

    // PC-061 (قرار ١٤ ديسمبر): مستند مكرر بالحرف كان بيتسجل مرتين بلا تنبيه (فاتورتين ⇒ خصم مخزون
    // مرتين ومديونية مرتين). البوابة قبل أي كتابة: نفس العميل + نفس اليوم + نفس الإجمالي + نفس
    // السطور ⇒ سؤال بالرقم، و«متابعة» لو ده مقصود.
    {
      const sig = (lines: any[]) => (lines || [])
        .map((it: any) => `${String(it?.productId || '')}:${Number(it?.quantity) || 0}:${Number(it?.unitPrice) || 0}`)
        .sort().join('|');
      const newSig = sig(itemsWithShare);
      const twinCandidateIds = (current.invoices || [])
        .filter((i: any) => String(i.customerId || '') === String(inv.customerId || '')
          && String(i.date || '').slice(0, 10) === String(inv.date || '').slice(0, 10)
          && Math.abs(Number(i.total || 0) - total) < 0.005)
        .map((i: any) => i.id);
      if (twinCandidateIds.length && !await ensureItemsOrRefuse(twinCandidateIds)) return false;
      const twin = (dataRef.current.invoices || []).find((i: any) =>
        String(i.customerId || '') === String(inv.customerId || '')
        && String(i.date || '').slice(0, 10) === String(inv.date || '').slice(0, 10)
        && Math.abs(Number(i.total || 0) - total) < 0.005
        && sig(i.items || []) === newSig);
      if (twin) {
        if (!appConfirm(
          `⚠️ فيه فاتورة مطابقة للعميل «${inv.customerName || ''}» بنفس اليوم وبنفس المبلغ (${total}) وبنفس الأصناف — رقم ${twin.number}.\n\n`
          + 'لو دي نفس الفاتورة، إلغِ الحفظ وارجع للفاتورة الموجودة. لو ده بيع حقيقي متكرر، اضغط «متابعة».'
        )) return false;
      }
    }
    const invoice: Invoice = {
      ...inv,
      items: itemsWithShare,
      subtotal,
      discount,
      total,
      id: generateId(),
      number: invoiceNumber,
      createdAt: now,
      updatedAt: now
    };

    let products = [...latest.products];
    const newMovements = itemsWithCost.map(item => {
      products = products.map(p =>
        p.id === item.productId ? { ...p, currentStock: p.currentStock - item.quantity } : p
      );
      return {
        id: generateId(),
        productId: item.productId,
        productName: item.productName,
        type: 'out' as const,
        quantity: item.quantity,
        reference: invoice.number,
        date: inv.date,
        notes: 'بيع'
      };
    });

    const collections = [...(latest.collections || [])];
    // PC-074 (قرار ١٤ ديسمبر): دفع أكبر من الفاتورة من الموبايل كان بيمرّ بلا سؤال (فاتورة ١٥٠
    // وتحصيل ٥٠٠ مربوط بيها). الدفع الزيادة مشروع (رصيد دائن للعميل)، بس لازم يتشاف: تحذير
    // بالرقمين + «متابعة»، **والزيادة تتسجل دفعة على الحساب** مش على الفاتورة.
    // PC-051: المبلغ المسدد بيتقرا من **نفس النص** اللي في الخانة (مصدر واحد). قبل كده كان
    // الرقم الجاهز بيتاخد ويسيب النص، فأي اختلاف بينهم كان بيتحول صفراً بلا كلمة.
    const paidNowValue = paidRawText !== ''
      ? Number(readMoney(paidRawText).value) || 0
      : (Number(paidAmount) || 0);
    // PC-047: تاريخ الدفع — من الخانة، وإلا اليوم. تاريخ مش صالح أو مستقبلي ⇒ مفيش حفظ.
    const paidDateRead = readPaymentDate((raws as any)?.paidDate);
    if (!paidDateRead.ok) { appAlert(paidDateRead.message); return false; }
    const paidDateValue = paidDateRead.value;
    if (paidNowValue > 0 && String(inv.date || '').slice(0, 10) > paidDateValue) {
      if (!appConfirm(`تاريخ السداد ${paidDateValue} قبل تاريخ الفاتورة ${String(inv.date).slice(0, 10)} — التحصيل هيظهر قبل الفاتورة في كشف العميل. تحب تحفظ؟`)) return false;
    }
    let paidOnInvoice = paidNowValue;
    let paidOnAccount = 0;
    if (paidNowValue > total + 0.005) {
      // AGP-221 (مقاس المشرف ١١:٣١): الزيادة كانت بتتسأل **مرتين** — مرة في `invoiceSaveGate`
      // فوق (سؤال «هل هذا دفعة مقدمة؟») ومرة هنا بسؤال تاني بنفس المعنى. القرار بيتاخد مرة
      // واحدة: البوابة فوق هي اللي بتسأل، والزيادة هنا بتتسجل دفعة على الحساب بلا سؤال تاني.
      paidOnInvoice = total;
      paidOnAccount = roundMoney(paidNowValue - total);
    }
    if (paidOnInvoice > 0) {
      collections.push({
        id: generateId(),
        customerId: inv.customerId,
        customerName: inv.customerName,
        amount: paidOnInvoice,
        invoiceId: invoice.id,
        // PC-047 (قرار ١٤ ديسمبر + ١٥ ديسمبر): القبض بيتسجّل **يوم الدفع** مش يوم الفاتورة،
        // واليوم ده بقى خانة في الشاشة (`raws.paidDate`) — دفعة حصلت أمس أو الشهر اللي فات
        // بتتسجل بتاريخها هي، وإلا تقرير الفترة بيحط الفلوس في شهر غير شهرها.
        date: paidDateValue,
        notes: 'تحصيل مع فاتورة البيع ' + invoice.number,
        createdAt: now
      });
    }
    if (paidOnAccount > 0) {
      collections.push({
        id: generateId(),
        customerId: inv.customerId,
        customerName: inv.customerName,
        amount: paidOnAccount,
        // بلا `invoiceId`: دفعة على الحساب — مش مربوطة بالفاتورة
        date: paidDateValue,
        notes: `زيادة دفع على الحساب مع فاتورة البيع ${invoice.number}`,
        createdAt: now
      });
    }

    const saveRes = await persist({
      ...latest,
      invoices: [...latest.invoices, invoice],
      products,
      stockMovements: [...newMovements, ...(latest.stockMovements || [])],
      inventoryLayers: layers,
      collections
    }, { action: 'create', entity: 'invoice', entityId: invoice.id, details: `${invoice.number} | العميل: ${invoice.customerName} | الصافي: ${invoice.total}${paidNowValue > 0 ? ` | مسدد الآن: ${paidNowValue}` : ''}` });
    if (!saveRes.ok) {
      // الرقم لم يُحفظ: يبقى محفوظاً هنا ويُستعمل في المحاولة التالية، فلا فجوة في الترقيم.
      pendingInvoiceNumberRef.current = invoice.number;
      return false;
    }
    pendingInvoiceNumberRef.current = '';

    return true;
  };




  // قرار المالك (١١/١٢): نختم وقت الطبع بعد نجاحه، فتعديل بعده يبان على الورق.
  // ما بيمسّش أي حقل تاني في الفاتورة.
  const markInvoicePrinted = async (id: string): Promise<boolean> => {
    const cur = dataRef.current;
    const inv = cur.invoices.find((i) => i.id === id);
    if (!inv) return false;
    const stamp = new Date().toISOString();
    const next = { ...cur, invoices: cur.invoices.map((i) => (i.id === id ? { ...i, printedAt: stamp } : i)) };
    setData(next);
    try {
      const saved = await persist(next);
      return saved.ok;
    } catch { return false; }
  };

  const updateInvoice = async (id: string, updates: Partial<Invoice>, raws?: InvoiceUpdateRaws): Promise<boolean> => {
    // ١٢ ديسمبر (قارئ F): تاريخ مطلوب لو التعديل بيغيّره.
    if (updates && updates.date !== undefined) {
      const dateCheck = documentDateCheckIfProvided(updates.date, 'تاريخ الفاتورة');
      if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
      // PC-060 (قرار ١٤ ديسمبر): بوابة التاريخ واحدة على الإنشاء والتعديل — تعديل تاريخ لمستقبل
      // كان بيعدّي بلا أي تأكيد (مقاس: دفعة اتعدّلت لـ2027-03-01 واتقبلت).
      const futureWarn = futureDateWarning(updates.date, 'تاريخ الفاتورة');
      if (futureWarn && !appConfirm(futureWarn)) return false;
    }
    // AG-P2-D3c: نفس حارس كل مسارات المال — التعديل لا يقبل نصاً غامضاً ولا يكتب قبله
    const curBefore = dataRef.current;
    const oldBefore = curBefore.invoices.find(i => i.id === id);
    const storedItemsBefore: any[] = ((oldBefore && (oldBefore as any).items) || []);
    const storedLineBefore = (item: any, index: number): any => {
      const byId = item && item.id ? storedItemsBefore.find((o: any) => o && o.id === item.id) : undefined;
      if (byId) return byId;
      const byShape = storedItemsBefore.find((o: any) => o && item && o.productId === item.productId
        && Number(o.quantity) === Number(item.quantity) && o.unitPrice === item.unitPrice);
      return byShape || storedItemsBefore[index];
    };
    if (guardUnitRates(
      (((updates as any).items || []) as any[]).flatMap((it: any, i: number) => [
        { label: `السطر ${i + 1} (${it.productName || 'صنف'})`, raw: raws?.items?.[i]?.unitPrice ?? it.unitPrice, storedRaw: storedLineBefore(it, i) ? storedLineBefore(it, i).unitPrice : undefined }
      ])
    )) return false;
    if (guardAmbiguousMoney([
      ...(((updates as any).items || []) as any[]).flatMap((it: any, i: number) => [
        { label: `إجمالي بند ${it.productName || i + 1}`, raw: it.total }
      ]),
      { label: 'الخصم', raw: raws?.discount ?? (updates as any).discount },
      { label: 'المجموع', raw: (updates as any).subtotal }
    ])) return false;
    {
      const preInv = dataRef.current.invoices.find(i => i.id === id);
      if (!preInv) return false;
      const dateMoves = updates.date !== undefined
        && String(updates.date || '').slice(0, 10) !== String(preInv.date || '').slice(0, 10);
      const hasUnlinked = liveReturns(dataRef.current.returns)
        .some((r: any) => r.customerId === preInv.customerId && !r.invoiceId);
      const okEnsure = dateMoves
        ? await ensureItemsOrRefuse()
        : await ensureItemsOrRefuse(hasUnlinked ? customerInvoiceIds(preInv.customerId) : [id]);
      if (!okEnsure) return false;
    }
    const cur = dataRef.current;
    const oldInv = cur.invoices.find(i => i.id === id);
    if (!oldInv) return false;
    // AG-P1-3: فتح فاتورة وحفظها كما هي ليس تعديلاً: لا حركة مخزون ولا سطر تدقيق.
    // (كان يُكتب «تعديل بنود (20 ← 20)» وحركتا مخزون لفاتورة لم يمسّها أحد.)
    // PC-007 (قرار ١٤ ديسمبر): «مسدد الآن» لوحده (بلا أي تغيير تاني في الفاتورة) كان بيتقري
    // «مفيش تغيير» فيرجع نجاح من غير ما يكتب حاجة — والقبض النقدي بيضيع والشاشة بتقفل.
    // الدفع نفسه تغيير: طالما فيه مبلغ مسدد الآن، الحفظ بيكمّل وبيعمل التحصيل.
    // PC-051 (تعديل): نفس قاعدة الإنشاء — نص غير مقروء في «مسدد الآن» يوقف الحفظ بدل ما يبلعه.
    const payingNowRawText = String((raws as any)?.paidAmount ?? '').trim();
    if (payingNowRawText !== '') {
      const read = readMoney(payingNowRawText);
      if (!read.ok || read.value === null || read.value === undefined) {
        appAlert(`المبلغ المسدد «${payingNowRawText}» مش رقم صالح — اكتبه أرقاماً (مثال: 100) أو اتركه فارغاً. لم يُحفظ التعديل.`);
        return false;
      }
    }
    const payingNowRequested = (() => {
      const raw = payingNowRawText;
      if (!raw) return 0;
      const read = readMoney(raw);
      return read.ok && read.value != null && Number(read.value) > 0 ? Number(read.value) : 0;
    })();
    if (payingNowRawText !== '') {
      const negRead = readMoney(payingNowRawText);
      if (negRead.ok && Number(negRead.value) < 0) {
        appAlert('المبلغ المسدد لا يمكن أن يكون سالباً — لم يُحفظ التعديل.');
        return false;
      }
    }
    if (Array.isArray((updates as any).items)) {
      // U-163: الشاشة بتحوّل خانة السعر الفاضية لصفر في البنود، والفراغ بيبان في النص الخام بس —
      // فالفحص على البنود لوحده كان بيعدّي. الفراغ الصريح في الخام يُرفض زي الإنشاء والمرتجع.
      const emptyIdx = ((updates as any).items as any[]).findIndex((it: any, i: number) =>
        isEmptyMoney(it?.unitPrice)
        || ((raws as any)?.items?.[i] && 'unitPrice' in (raws as any).items[i] && isEmptyMoney((raws as any).items[i].unitPrice)));
      if (emptyIdx >= 0) {
        appAlert(`سعر بند «${((updates as any).items as any[])[emptyIdx]?.productName || emptyIdx + 1}» مطلوب — اكتب 0 إذا كان مجانياً. الفراغ لا يُحفظ صفراً.`);
        return false;
      }
      const editLimit = invoiceLimitViolation({ ...(oldBefore as any), ...(updates as any) } as any);
      if (editLimit) { appAlert(editLimit.message); return false; }
      // M5 على التعديل كمان: سطر جديد/متغيّر إجماليه لا يساوي الكمية×السعر يُرفض
      // بالاسم والرقمين. سطر مخزَّن قديم لم يتغيّر لا يقفل تعديل ملاحظة.
      const editLineMismatch = invoiceLineTotalMismatch((updates as any).items as any[], storedItemsBefore);
      if (editLineMismatch) { appAlert(editLineMismatch); return false; }
    }
    if (invoiceUpdatesAreNoOp(oldInv, updates) && !(payingNowRequested > 0)) return true;

    // «قفل الفاتورة» (١٤ ديسمبر): المرتجع الملغي مش مرتبط فعليًا — الفاتورة لازم ترجع تتعدّل وتتمسح.
    // قبل كده كان أي مرتجع ملغي بيقفل الفاتورة للأبد: التعديل والحذف بيرفضوا، وحذف المرتجع ممنوع بالتصميم.
    const linkedReturns = liveReturns(cur.returns).filter(r => r.invoiceId === id);

    // فاتورة مصدر مرتجع غير مرتبط محمية زي المرتبطة: حذفها/تعديلها يسيب المرتجع يتيمًا.
    const unlinkedAttributedEdit = (inv: any): boolean => {
      const unlinked = liveReturns(cur.returns).filter((ret: any) => ret.customerId === inv.customerId && !ret.invoiceId);
      if (!unlinked.length) return false;
      for (const pid of new Set((inv.items || []).map((i: any) => i.productId))) {
        const led = customerReturnLedgers(
          (cur.invoices || []).filter((i: any) => i.customerId === inv.customerId),
          unlinked, String(pid)).get(String(inv.id)) || {};
        if (Object.values(led).some((q) => Number(q) > 0.000001)) return true;
      }
      return false;
    };
    // PC-009 (قرار ١٤ ديسمبر): الباب كان مقفول على **أي** تعديل لأن الشاشة بتبعت البنود كلها مع
    // كل حفظ — حتى تعديل ملاحظة. القفل بقى على التغيير الفعلي: الأصناف/العميل/الخصم بس،
    // والملاحظات والتاريخ والطباعة مسموحين. والرسالة بتقول اللي بيحصل بالظبط وطريق الحل.
    const itemsReallyChanged = Array.isArray(updates.items) && !sameInvoiceItems(oldInv.items, updates.items);
    const customerReallyChanged = !!(updates.customerId && updates.customerId !== oldInv.customerId);
    const discountReallyChanged = updates.discount != null && Math.abs((Number(updates.discount) || 0) - (Number(oldInv.discount) || 0)) >= 0.005;
    if ((linkedReturns.length > 0 || unlinkedAttributedEdit(oldInv)) && (itemsReallyChanged || customerReallyChanged || discountReallyChanged)) {
      appAlert(
        'الفاتورة دي عليها مرتجع ساري، فالأصناف والعميل والخصم مقفولين — عشان أرباحها وكمياتها تفضل مظبوطة.\n'
        + 'الملاحظات والتاريخ والطباعة مسموحين عادي.\n'
        + 'لو محتاج تغيّر الأصناف أو العميل أو الخصم، عدّل المرتجع الأول من «مرتجعات العملاء».'
      );
      return false;
    }
    // 1.7.48: تعديل ينقل البيع قبل طبقة مخزونه — نفس تأكيد الإنشاء، والطبقات
    // المفحوصة تشمل أجزاء الفاتورة القديمة (بترجع للرف قبل الخصم الجديد).
    {
      const editDate = String((updates as any).date || oldInv.date || '').slice(0, 10);
      const restoredParts = (oldInv.items || []).flatMap((it: any) =>
        (Array.isArray(it.consumedLayers) ? it.consumedLayers : []).map((part: any) => ({
          productId: it.productId, quantity: part.quantity,
          date: part.date || oldInv.date, availableFrom: part.availableFrom
        })));
      const dateMoved = editDate !== String(oldInv.date || '').slice(0, 10);
      const editFutureWarn = (dateMoved || itemsReallyChanged) ? futureStockWarning(
        futureStockShortages((updates.items as any[]) || oldInv.items || [], cur.products,
          [...(cur.inventoryLayers || []), ...restoredParts], editDate),
        editDate) : null;
      if (editFutureWarn && !appConfirm(editFutureWarn)) return false;
    }

    // بند ١٧ (مقيس على القرص، ١٣ ديسمبر): فاتورة 1000 مدفوعة بالكامل، تعديل الإجمالي لـ1400 ⇒
    // المدفوع فضل 1000 والدين طلع 400 **بصمت**: مافيش أي تنبيه، و`EditInvoice` مافيهاش خانة مدفوع.
    // يعني «تصحيح غلطة في فاتورة نقدية» بيحوّل العميل لمدين بلا كلمة. الحاجز هنا في الستور (مش الزر)
    // عشان أي مستدعي يعدّي عليه: الزيادة في الدين بتتقال بأرقامها، ولو الفرق بيتسدد في نفس الحفظ
    // (raws.paidAmount) ما فيش سؤال — الحفظ بيقول اللي هو بيعمله.
    // «مسدد الآن» في التعديل — يُقرأ مرة واحدة ويُسمّى في سطر التدقيق (AGP-205)
    const payingNow = (() => {
      const raw = String((raws as any)?.paidAmount ?? '').trim();
      if (raw === '') return 0;
      const read = readMoney((raws as any).paidAmount);
      return read.ok ? Number(read.value) || 0 : 0;
    })();
    const paidOnInvoiceBefore = (cur.collections || [])
      .filter(c => c.invoiceId === id)
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);
    const nextItemsTotal = Array.isArray(updates.items)
      ? (updates.items as any[]).reduce((sum, it) => sum + Number(it && it.total || 0), 0)
      : Number(oldInv.subtotal || 0);
    const nextDiscountForDebt = updates.discount != null ? Number(updates.discount) : Number(oldInv.discount || 0);
    const nextTotalForDebt = Math.max(0, roundMoney(nextItemsTotal - nextDiscountForDebt));
    const debtIncrease = roundMoney((nextTotalForDebt - paidOnInvoiceBefore) - (Number(oldInv.total || 0) - paidOnInvoiceBefore));
    const payingNowRawInEdit = String((raws as any)?.paidAmount ?? '').trim();
    const payingNowRead = readMoney(payingNowRawInEdit === '' ? 0 : (raws as any).paidAmount);
    // PC-051 (قرار المالك ١٥ ديسمبر): «مسدد الآن» غير المقروء كان بيتحوّل **صفراً** بصامت في
    // التعديل — الفاتورة تتعدّل والفلوس ما تتسجلش، والرسالة بتقول «تم الحفظ». نفس قاعدة الإنشاء:
    // أي نص مش رقم يرفض الحفظ ويسمّي الخانة والقيمة.
    if (payingNowRawInEdit !== '' && !payingNowRead.ok) {
      appAlert(`المبلغ المسدد «${payingNowRawInEdit}» مش رقم صالح — اكتبه أرقاماً (مثال: 100) أو اتركه فاضياً. لم يُحفظ التعديل.`);
      return false;
    }
    // (payingNow معرَّفة فوق — قراءة واحدة لسطر التدقيق وللسلوك)
    if (debtIncrease > 0.005 && !(payingNow > 0)) {
      const debtConfirm = appConfirm(
        `⚠️ الإجمالي بيتغيّر من ${formatCurrency(Number(oldInv.total || 0))} إلى ${formatCurrency(nextTotalForDebt)}\n\n`
        + `المدفوع على الفاتورة: ${formatCurrency(paidOnInvoiceBefore)}\n`
        + `دين العميل «${oldInv.customerName}» هيزيد ${formatCurrency(debtIncrease)} (يبقى ${formatCurrency(nextTotalForDebt - paidOnInvoiceBefore)}).\n\n`
        + `لو العميل دفع الفرق، سجّله في خانة «مسدد الآن» قبل الحفظ.\nهل أنت متأكد؟`
      );
      if (!debtConfirm) return false;
    }

    // AG-P2-M71b: نقل فاتورة إلى عميل آخر ينقل معها التحصيل المرتبط بها — بسؤال يسمّي العميلين
    // والمبلغ، وفي حفظ واحد يحمل الفاتورة والتحصيل وسطر التدقيق معاً. الرفض لا يحرّك شيئاً.
    const customerChanged = !!(updates.customerId && updates.customerId !== oldInv.customerId);
    if (customerChanged) {
      const targetCustomer = cur.customers.find(c => c.id === updates.customerId);
      if (!targetCustomer) { appAlert('العميل الجديد غير موجود — لم يُحفظ التعديل.'); return false; }
      if (customerIsStopped(targetCustomer)) {
        appAlert(`العميل «${targetCustomer.name}» موقوف — ما تتنقلش فاتورة عليه وهو موقوف.`);
        return false;
      }
    }
    if (updates.date && String(updates.date).slice(0, 10) !== String(oldInv.date || '').slice(0, 10)) {
      const numPrefix = String(oldInv.number || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
      const newDate = String(updates.date).slice(0, 10);
      if (numPrefix && `${numPrefix[1]}-${numPrefix[2]}-${numPrefix[3]}` !== newDate) {
        if (!appConfirm(`تاريخ الفاتورة هيبقى ${newDate} ورقمها ${oldInv.number} بيبدأ بتاريخ تاني — الرقم مش هيتغيّر. تحب تحفظ؟`)) return false;
      }
    }
    const movedCollectionsList = customerChanged
      ? (cur.collections || []).filter(c => c.invoiceId === id
          || (c.customerId === oldInv.customerId && (c.notes || '').trim() === ('تحصيل مع فاتورة البيع ' + oldInv.number).trim()))
      : [];
    const movedPaid = movedCollectionsList.reduce((sum, c) => sum + Number(c.amount || 0), 0);
    const nextCustomerName = updates.customerName || (cur.customers.find(c => c.id === updates.customerId)?.name || '');
    if (customerChanged) {
      const freePaidOld = roundMoney((cur.collections || [])
        .filter(c => c.customerId === oldInv.customerId && !c.invoiceId)
        .reduce((sum, c) => sum + (Number(c.amount) || 0), 0));
      const freeNote = freePaidOld > 0
        ? `\nفيه تحصيل على الحساب ${freePaidOld} للعميل القديم — ده مش هيتنقل، هيفضل على حسابه.`
        : '';
      const moveMsg = movedCollectionsList.length > 0
        ? `⚠️ نقل الفاتورة ${oldInv.number}\n\nمن العميل: ${oldInv.customerName}\nإلى العميل: ${nextCustomerName}\n\nالتحصيل المرتبط بها ${movedPaid} ينتقل معها إلى العميل الجديد في نفس الحفظ.${freeNote}\nهل أنت متأكد؟`
        : `⚠️ نقل الفاتورة ${oldInv.number}\n\nمن العميل: ${oldInv.customerName}\nإلى العميل: ${nextCustomerName}${freeNote}\n\nهل أنت متأكد؟`;
      if (!appConfirm(moveMsg)) return false;
    }
    const collectionsAfterMove = customerChanged && movedCollectionsList.length > 0
      ? (cur.collections || []).map(c => movedCollectionsList.some(m => m.id === c.id)
          ? { ...c, customerId: updates.customerId as string, customerName: nextCustomerName }
          : c)
      : (cur.collections || []);
    const moveDetails = customerChanged
      ? `نقل الفاتورة ${oldInv.number} من العميل ${oldInv.customerName} إلى العميل ${nextCustomerName}${movedPaid > 0 ? ` — التحصيل المرتبط ${movedPaid}` : ''}`
      : undefined;

    // بند ١٧ (نسخة ٢، بعد مراجعة الدمج): التحصيل بيتحفظ في **نفس حفظة التعديل** — مش نداء كتابة
    // تاني. لو الحفظة فشلت ما بيتسجلش تحصيل، ولو نجحت الفاتورة والتحصيل بيتكتبوا مع بعض في معاملة
    // واحدة. النسخة الأولى كانت بتعمل `updateInvoice` وبعدها `addCollection` — نداءين، فحفظة تنجح
    // والتانية تفشل تسيب فاتورة معدّلة بلا تحصيل (أو تحصيل بلا تعديل).
    const collectionsBase = customerChanged ? collectionsAfterMove : (cur.collections || []);
    // PC-047: نفس قراءة تاريخ الدفع في مسار التعديل — قبل أي كتابة.
    const editPaidDateRead = readPaymentDate((raws as any)?.paidDate);
    if (payingNow > 0 && !editPaidDateRead.ok) { appAlert(editPaidDateRead.message); return false; }
    const editPaidDate = editPaidDateRead.ok ? editPaidDateRead.value : todayLocalDate();
    const paidNowCollection = payingNow > 0 ? {
      id: generateId(),
      customerId: (updates.customerId as string) || oldInv.customerId,
      customerName: nextCustomerName || oldInv.customerName,
      amount: payingNow,
      invoiceId: id,
      // PC-047: تاريخ التحصيل = يوم الدفع (الخانة في شاشة التعديل)، مش تاريخ الفاتورة المعدَّلة.
      date: editPaidDate,
      notes: `سداد مع تعديل الفاتورة ${oldInv.number}`,
      createdAt: new Date().toISOString()
    } : null;
    const collectionsForSave = paidNowCollection
      ? [...collectionsBase, paidNowCollection]
      : (customerChanged ? collectionsBase : null);

    // إذا لم تتغير البنود — تحديث بسيط للحقول الأخرى مع إعادة حساب الصافي لو تغيّر الخصم
    const descriptiveOnly = Array.isArray(updates.items) && !itemsReallyChanged
      && !discountReallyChanged && !customerChanged
      && String((updates as any).date || oldInv.date || '').slice(0, 10) === String(oldInv.date || '').slice(0, 10);
    if (!updates.items || descriptiveOnly) {
      if (descriptiveOnly) {
        const { items: _dropItems, ...restUpdates } = updates as any;
        updates = restUpdates;
      }
      let wanted = oldInv.discount;
      if (updates.discount != null) {
        const discRead = moneyAfterGuard(readMoney((updates as any).discount), 'الخصم');
        if (!discRead.ok) { appAlert(discRead.message); return false; }
        wanted = discRead.value;
      }
      if (wanted < 0) {
        appAlert('الخصم لا يمكن أن يكون سالباً');
        return false;
      }
      // AG-P4-a2/a3: الخصم يُقيَّد بالإجمالي، والحصص تُعاد ختمها على السطور مع كل تغيير للخصم
      // (لا مرتجع على هذه الفاتورة — وجود مرتجع يقفل الخصم أعلاه)
      const nextDiscount = Math.min(wanted, oldInv.subtotal);
      if (wanted > oldInv.subtotal) {
        if (!appConfirm(`الخصم ${wanted} أكبر من إجمالي البنود ${oldInv.subtotal}.\nهيتقيّد الخصم إلى ${nextDiscount} والإجمالي هيبقى صفر — أكمّل الحفظ كده؟ إلغاء = لا حفظ، عدّل الخصم أو البنود.`)) return false;
      }
      const restamp = allocateDiscountByLine(oldInv.items, nextDiscount);
      const itemsRestamped = normalizeCostFlagsOnItems(oldInv.items.map((it, i) => ({
        ...it, discountSharePi: restamp[i].sharePi,
        // تعديل وصفي: سطر سعره نص غير مقروء يفضل حرفياً ويتوسم priceUnreadable.
        ...(typeof (it as any).unitPrice === 'string' && !readUnitRate((it as any).unitPrice).ok ? { priceUnreadable: true } : {})
      })));
      assertDiscountSharesSum(itemsRestamped, nextDiscount);
      const nextTotal = Math.max(0, roundMoney(oldInv.subtotal - nextDiscount));
      // PC-063 (قرار ١٤ ديسمبر): تغيير تاريخ فاتورة موجود **بيعيد التخصيص** من جديد — مش بيسيب
      // التكلفة القديمة. مقاس المراجع: فاتورة ١٢/١٠ بتكلفة ٦٠ اتغيّر تاريخها لـ١٢/٠١، والتكلفة
      // فضلت ٦٠ (يعني طبقة وصلت في ١٢/١٠ فضلت مقيّمة لمستند في ١٢/٠١). الإعادة بتحترم ترتيب
      // التواريخ: المستند ما ياخدش تكلفة طبقة وصلت بعده.
      const dateChangedTo = String((updates as any).date || '').slice(0, 10);
      const dateChangedFrom = String(oldInv.date || '').slice(0, 10);
      let invoicesForSave = cur.invoices.map(i => i.id === id ? {
        ...i,
        ...updates,
        discount: nextDiscount,
        items: itemsRestamped,
        ...(itemsRestamped.some((it: any) => it && it.priceUnreadable === true) ? { priceUnreadable: true } : {}),
        total: nextTotal,
        updatedAt: new Date().toISOString()
      } : i);
      let layersForSave: any[] = (cur.inventoryLayers || []) as any[];
      if (dateChangedTo && dateChangedTo !== dateChangedFrom) {
        const pids = Array.from(new Set((oldInv.items || []).map((it: any) => String(it?.productId || '')).filter(Boolean)));
        let nextLayers: any[] = [...(cur.inventoryLayers || [])];
        for (const pid of pids) {
          const realloc = reallocateProductFifo({
            productId: pid,
            invoices: invoicesForSave,
            receipts: cur.stockReceipts || [],
            openingDocs: cur.openingInventoryDocs || [],
            returns: liveReturns(cur.returns),
            adjustments: cur.openingInventoryAdjustments || [],
            repReturns: cur.representativeReturns || [],
            layers: cur.inventoryLayers || []
          });
          // أمان (١٤ ديسمبر): إعادة التخصيص بتبني الأصل من **المستندات**. لو الصنف ده ملهوش مستندات
          // (نسخة قديمة/استيراد بطبقات بس)، إعادة البناء ممكن تطلع أقل من الرف — وساعتها منستبدلش
          // الطبقات، عشان ما نمسحش وحدات حقيقية. التخصيص بيتخطى بأمان بدل ما يخرب المخزون.
          const qtySum = (arr: any[]) => arr.filter(l => l && l.productId === pid).reduce((x: number, l: any) => x + (Number(l.quantity) || 0), 0);
          const beforeQty = qtySum(nextLayers);
          const afterQty = qtySum(realloc.layers as any[]);
          if (afterQty + 0.0001 < beforeQty) continue;
          nextLayers = [...nextLayers.filter(l => l.productId !== pid), ...realloc.layers];
          invoicesForSave = invoicesForSave.map(inv => {
            if (!(inv.items || []).some((it: any) => it && it.productId === pid)) return inv;
            const items = (inv.items || []).map((it: any, idx: number) => {
              if (!it || it.productId !== pid) return it;
              const lc = realloc.lineCosts.get(`${inv.id}#${idx}`);
              if (!lc) return it;
              // PC-063: الفرض الزمني على الفاتورة المنقولة تاريخها وحدها؛
              // باقي الفواتير ختمها ثابت رغم إعادة بناء الطبقات.
              return applyReallocatedLineCost(it, lc, inv.id === id);
            });
            return { ...inv, items };
          });
        }
        layersForSave = nextLayers;
      }
      const saved = await persist({
        ...cur,
        ...(collectionsForSave ? { collections: collectionsForSave } : {}),
        inventoryLayers: layersForSave as any,
        invoices: invoicesForSave
      }, { action: 'update', entity: 'invoice', entityId: id, kind: 'invoice-total', number: oldInv.number, from: Number(oldInv.total), ...(moveDetails ? { details: moveDetails } : {}), ...(payingNow > 0 ? { paidNote: `مسدد الآن: ${payingNow}` } : {}) });
      if (!saved.ok) return false;
      // AG-P2-N2: سطر التدقيق سافر مع الحمولة، والقاعدة كتبته في نفس المعاملة. التفاصيل (قبل ← بعد)
      // بُنيت هناك من القيمة المخزَّنة. ولا سطر لفاتورة لم يتغيّر: القاعدة تُسقط الوصف إذا لم يتغيّر صف.
      return true;
    }

    if (updates.items.length === 0 && (oldInv.items || []).length > 0) {
      appAlert('أضف صنفاً واحداً على الأقل للفاتورة');
      return false;
    }
    const nextDiscount = updates.discount != null ? updates.discount : oldInv.discount;
    if (nextDiscount < 0) {
      appAlert('الخصم لا يمكن أن يكون سالباً');
      return false;
    }

    // tip25-ج (أ-2، حكم المالك): سطر سعره المخزَّن نص غير مقروء.
    // يُعاد كما هو ← يُحفظ حرفياً (سعره وإجماليه وتكلفته) وباقي الفاتورة تُعدَّل.
    // يتغيّر إلى رقم مقروء ← إصلاح، ويُعاد حساب سطره.
    // غير ذلك (نص مختلف، أو كمية/خصم يفرض إعادة حساب) ← يُرفض ويُسمّى السطر.
    const storedItems: any[] = ((oldInv as any).items || []);
    const storedLineFor = (item: any, index: number): any => {
      const byId = item && item.id ? storedItems.find((o: any) => o && o.id === item.id) : undefined;
      if (byId) return byId;
      const byShape = storedItems.find((o: any) => o && item && o.productId === item.productId
        && Number(o.quantity) === Number(item.quantity) && o.unitPrice === item.unitPrice);
      return byShape || storedItems[index];
    };
    const isUnreadablePrice = (value: unknown): boolean =>
      typeof value === 'string' && !readUnitRate(value).ok;
    const preservedLineIndexes = new Set<number>();
    const preservedStoredLines = new Set<any>();
    const refusedPriceLines: string[] = [];
    (updates.items as any[]).forEach((item: any, index: number) => {
      const stored = storedLineFor(item, index);
      if (!stored || !isUnreadablePrice(stored.unitPrice)) return;
      const sameRaw = item.unitPrice === stored.unitPrice;
      const qtySame = Number(item.quantity) === Number(stored.quantity);
      const shareSame = Number(item.discountSharePi || 0) === Number(stored.discountSharePi || 0);
      const name = item.productName || stored.productName || 'صنف';
      if (sameRaw && qtySame && shareSame) {
        preservedLineIndexes.add(index);
        if (stored) preservedStoredLines.add(stored);
        return;
      }
      // سعر جديد مقروء = إصلاح مسموح: يُعاد حساب السطر من الرقم الجديد
      if (!sameRaw && readUnitRate(item.unitPrice).ok) return;
      refusedPriceLines.push(!sameRaw
        ? `السطر ${index + 1} (${name}): سعره المخزَّن «${stored.unitPrice}» غير مقروء، ولا يُستبدل بنص آخر غير مقروء — صحّح السعر برقم أولاً.`
        : `السطر ${index + 1} (${name}): سعره المخزَّن «${stored.unitPrice}» غير مقروء، وتغيير الكمية أو الخصم يحتاج إعادة حساب سطره — صحّح السعر برقم أولاً.`);
    });
    if (refusedPriceLines.length > 0) {
      appAlert(refusedPriceLines.join('\n'));
      return false;
    }

    // التحقق من صلاحية البنود وتجميع الكميات الجديدة
    const requestedQtyByProduct: Record<string, number> = {};
    for (const item of updates.items) {
      // AG-P2-tip25-ب: السالب يُقاس على المعدّل المقروء لا على النص كما وصل
      // نص غير مقروء مش «سالب»: السطر المحفوظ بيتحفظ حرفياً، والجديد بيترفض من حارس السعر فوق
      const priceRead = readUnitRate((item as any).unitPrice);
      if (!(item.quantity > 0) || (priceRead.ok && Number(priceRead.value) < 0)) {
        appAlert(`بيانات غير صالحة للصنف "${item.productName}"`);
        return false;
      }
      const product = cur.products.find(p => p.id === item.productId);
      if (!product) {
        appAlert(`صنف غير موجود: ${item.productName}`);
        return false;
      }
      requestedQtyByProduct[item.productId] = (requestedQtyByProduct[item.productId] || 0) + item.quantity;
    }

    // محاكاة المخزون: ابدأ من الحالي + أعد كميات الفاتورة القديمة
    const stockMap: Record<string, number> = {};
    for (const p of cur.products) stockMap[p.id] = p.currentStock;
    for (const item of oldInv.items) {
      stockMap[item.productId] = (stockMap[item.productId] || 0) + item.quantity;
    }
    // قرار المالك (١١/١٢): نفس سياسة الإضافة — التعديل اللي بيبيع أكتر من المخزون **مسموح**،
    // والمخزون بينزل للسالب (مش يفضل زي ما هو)، والصنف بيظهر «رصيد سالب — محتاج جرد».
    // التحذير (المتاح/المطلوب/الفرق) على شاشة التعديل قبل الحفظ عبر `stockShortageWarning`، مش رفض هنا.

    let products = [...cur.products];
    let layers: InventoryLayer[] = [...(cur.inventoryLayers || [])];
    const today = todayLocalDate();
    const newMovements: AppData['stockMovements'] = [];

    // عالي ٤ (تحقق 1.7.67): تعديل الفاتورة لا يعيد استهلاك الوحدات
    // القديمة من الرف الحالي — وحداتها بشرائحها المختومة كما هي،
    // والزيادة وحدها تُستهلك FIFO، والنقص وحده يرجع للرف (آخر
    // الشرائح أولاً). الإرجاع الكامل ثم الخصم الكامل كان يعيد تسعير
    // الوحدة القديمة بتكلفة الاستلام المعدَّلة (٦٠←٧٠) فيتحرك الربح.
    const matchedOldByNewIndex = new Map<number, any>();
    const keepQtyByOldItem = new Map<any, number>();
    {
      const queues = new Map<string, any[]>();
      for (const oldItem of oldInv.items || []) {
        if (preservedStoredLines.has(oldItem)) continue;
        const pid = String((oldItem as any)?.productId || '');
        if (!queues.has(pid)) queues.set(pid, []);
        (queues.get(pid) as any[]).push(oldItem);
      }
      (updates.items as any[]).forEach((item: any, idx: number) => {
        if (preservedLineIndexes.has(idx)) return;
        const queue = queues.get(String(item?.productId || ''));
        const oldItem = queue && queue.length ? queue.shift() : undefined;
        if (!oldItem) return;
        matchedOldByNewIndex.set(idx, oldItem);
        keepQtyByOldItem.set(oldItem,
          Math.min(Number(oldItem.quantity) || 0, Number(item.quantity) || 0));
      });
    }
    const splitStampedSegments = (item: any, keepQty: number) => {
      const kept: any[] = [];
      const excess: any[] = [];
      let left = keepQty;
      for (const seg of stampedLineSegments(item)) {
        if (left >= seg.quantity - 0.000001) {
          kept.push(seg);
          left = Math.round((left - seg.quantity) * 10000) / 10000;
        } else if (left > 0.000001) {
          kept.push({ ...seg, quantity: left, ...(seg.part ? { part: { ...seg.part, quantity: left } } : {}) });
          const rest = Math.round((seg.quantity - left) * 10000) / 10000;
          excess.push({ ...seg, quantity: rest, ...(seg.part ? { part: { ...seg.part, quantity: rest } } : {}) });
          left = 0;
        } else {
          excess.push(seg);
        }
      }
      return { kept, excess };
    };

    // 1) إرجاع النقص/السطور المحذوفة فقط للرف؛ الوحدات الباقية في
    // الفاتورة لا تخرج ولا تعود. حركات المخزون والرصيد كما كانا
    // (إرجاع قديم كامل ثم خصم جديد كامل) فدفتر الحركات لا يتغيّر.
    for (const item of oldInv.items) {
      if (preservedStoredLines.has(item)) continue;
      products = products.map(p => p.id === item.productId
        ? { ...p, currentStock: p.currentStock + item.quantity }
        : p);
      const keepQty = keepQtyByOldItem.get(item) || 0;
      const excessQty = Math.round(((Number(item.quantity) || 0) - keepQty) * 10000) / 10000;
      if (excessQty > 0.000001) {
        const { kept, excess } = splitStampedSegments(item, keepQty);
        const keptNonShortfall = kept.filter((sg: any) => !sg.shortfall)
          .reduce((sum: number, sg: any) => sum + sg.quantity, 0);
        // بند «الطبقات الشبحية»: وحدات العجز ما كانتش على الرف فلا ترجع طبقة.
        let restoreLeft = Math.max(0, Math.round(
          (restorableQuantityOf(item) - keptNonShortfall) * 10000) / 10000);
        const identityParts = excess.filter((sg: any) => sg.part && !sg.shortfall)
          .map((sg: any) => ({ ...sg.part, quantity: sg.quantity }));
        if (restoreLeft > 0.000001 && identityParts.length) {
          const res = restoreConsumedLayers(layers, identityParts, oldInv.number, restoreLeft, item.productId);
          layers = res.layers;
          restoreLeft = Math.round((restoreLeft - res.restored) * 10000) / 10000;
        }
        // سطر قديم برقم مختوم بلا شرائح: النقص يرجع طبقة بتكلفته
        // المختومة نفسها، لا مدموجاً في طبقة بتكلفة اليوم المعدَّلة.
        for (const sg of excess) {
          if (!(restoreLeft > 0.000001)) break;
          if (sg.part || sg.unknown || sg.estimated || sg.shortfall) continue;
          const take = Math.min(sg.quantity, restoreLeft);
          const part = {
            ...stampedSegmentToPart(item, { ...sg, quantity: take }, 0, oldInv.date),
            receiptId: oldestReceiptIdFor(cur.stockReceipts, item.productId)
          };
          const res = restoreConsumedLayers(layers, [part], oldInv.number, take, item.productId);
          layers = res.layers;
          restoreLeft = Math.round((restoreLeft - res.restored) * 10000) / 10000;
        }
        if (restoreLeft > 0.000001) {
          layers = restoreRemainderToOldestLayer(layers, item.productId, restoreLeft, item, oldInv.date, oldestReceiptIdFor(cur.stockReceipts, item.productId));
        }
      }
      newMovements.push({
        id: generateId(), productId: item.productId, productName: item.productName,
        type: 'in', quantity: item.quantity, reference: oldInv.number, date: oldInv.date || today,
        notes: 'تعديل فاتورة - إرجاع كمية قديمة'
      });
    }

    // 2) خصم الزيادة/السطور الجديدة فقط FIFO، والقديم بشرائحه.
    const priceByItemIndex: number[] = [];
    for (let i = 0; i < updates.items.length; i++) {
      if (preservedLineIndexes.has(i)) continue;
      const priceRead = moneyAfterGuard(readUnitRate((updates.items[i] as any).unitPrice), 'سعر الوحدة');
      if (!priceRead.ok) { appAlert(priceRead.message); return false; }
      priceByItemIndex[i] = roundRateValue(priceRead.value);
    }
    const newItems = updates.items.map((item, itemIndex) => {
      if (preservedLineIndexes.has(itemIndex)) {
        const stored = storedLineFor(item, itemIndex);
        return {
          ...stored,
          priceUnreadable: true
        };
      }
      const product = products.find(p => p.id === item.productId);
      const matchedOld = matchedOldByNewIndex.get(itemIndex);
      const newQty = Number(item.quantity) || 0;
      const oldQty = matchedOld ? (Number(matchedOld.quantity) || 0) : 0;
      const keepQty = matchedOld ? Math.min(oldQty, newQty) : 0;
      const deltaQty = Math.round((newQty - keepQty) * 10000) / 10000;
      const keptSegs = matchedOld ? splitStampedSegments(matchedOld, keepQty).kept : [];
      const priorLine = matchedOld
        || (oldInv.items || []).find((it: any) => it && it.productId === item.productId);
      const priorCost = priorLine ? restoreCostOf(priorLine) : { cost: 0, unknown: true };
      const sameDay = todayLocalDate() === oldInv.date;
      const priorShortfall = priorLine ? returnSegmentsForLine(priorLine, 0, oldInv.date).find(s => s.shortfall) : undefined;
      const priorEstimate = priorShortfall && priorShortfall.unitCost != null && priorShortfall.unitCost > 0 ? priorShortfall.unitCost : null;
      const todayPrice = Number(product?.purchasePrice) || 0;
      const cutoff = String((updates as any).date || oldInv.date || '').slice(0, 10);
      const availableQty = layers.filter((l: any) => l.productId === item.productId && Number(l.quantity) > 0
        && (!cutoff || String(l.availableFrom || l.date || '').slice(0, 10) <= cutoff))
        .reduce((s: number, l: any) => s + Number(l.quantity), 0);
      const deltaShortfallQty = Math.max(0, deltaQty - availableQty);
      // تقدير العجز الجديد وحده: سعر اليوم لو التعديل في يوم البيع،
      // وإلا تقدير/تكلفة السطر الأصلي — القديم المقدَّر لا يُعاد تسعيره.
      const fallbackCost = sameDay && deltaShortfallQty > 0.000001 && todayPrice > 0
        ? todayPrice
        : priorEstimate != null
          ? priorEstimate
          : (priorCost.unknown ? 0 : priorCost.cost);
      const consumed = deltaQty > 0.000001
        ? consumeFifoLayers(layers, item.productId, deltaQty, fallbackCost, { atSaleTime: true, notAfterDate: (updates as any).date || oldInv.date })
        : { layers, averageCost: 0, costUnknown: false, costEstimated: false, shortfall: 0, futureStockQty: 0, consumed: [] as any[] };
      layers = consumed.layers;
      products = products.map(p => p.id === item.productId
        ? { ...p, currentStock: p.currentStock - item.quantity }
        : p);
      newMovements.push({
        id: generateId(), productId: item.productId, productName: item.productName,
        type: 'out', quantity: item.quantity, reference: oldInv.number, date: updates.date || today,
        notes: 'تعديل فاتورة - كمية جديدة'
      });
      const {
        costAtSale: _prevCost, costUnknown: _prevUnknown, costEstimated: _prevEstimated,
        unknownQty: _prevUnknownQty, stockShortfall: _prevShortfall,
        consumedFutureStock: _prevFuture, consumedLayers: _prevParts,
        costKnownZero: _prevKnownZero,
        ...baseItem
      } = item as any;
      const pricedItem = {
        ...baseItem,
        quantity: newQty,
        unitPrice: priceByItemIndex[itemIndex],
        total: roundMoney(newQty * priceByItemIndex[itemIndex])
      };
      // كمية لم تتغيّر (سعر/وصف فقط): حقول التكلفة بحرفها من السطر
      // المخزَّن، لا إعادة بناء ولا شرائح ملصقة.
      if (matchedOld && Math.abs(newQty - oldQty) <= 0.000001) {
        const {
          costAtSale, costUnknown, costEstimated, unknownQty,
          stockShortfall, consumedFutureStock, consumedLayers, costKnownZero
        } = matchedOld as any;
        return {
          ...pricedItem,
          ...(costAtSale !== undefined ? { costAtSale } : {}),
          ...(costUnknown !== undefined ? { costUnknown } : {}),
          ...(costEstimated !== undefined ? { costEstimated } : {}),
          ...(unknownQty !== undefined ? { unknownQty } : {}),
          ...(stockShortfall !== undefined ? { stockShortfall } : {}),
          ...(consumedFutureStock !== undefined ? { consumedFutureStock } : {}),
          ...(consumedLayers !== undefined ? { consumedLayers } : {}),
          ...(costKnownZero !== undefined ? { costKnownZero } : {})
        };
      }
      const deltaSegs: any[] = (consumed.consumed || []).map((part: any) => {
        const future = part.futureStock === true;
        const known = !future && part.costUnknown !== true
          && (Number(part.unitCost) > 0 || part.costKnownZero === true);
        return {
          quantity: Number(part.quantity) || 0,
          unitCost: known ? Number(part.unitCost) || 0 : null,
          unknown: !known, estimated: false, shortfall: false, future, part
        };
      });
      if (consumed.shortfall > 0.000001) {
        deltaSegs.push({
          quantity: consumed.shortfall,
          unitCost: consumed.costEstimated && fallbackCost > 0 ? fallbackCost : null,
          unknown: !(consumed.costEstimated && fallbackCost > 0),
          estimated: consumed.costEstimated && fallbackCost > 0,
          shortfall: true, future: false
        });
      }
      const finalSegs = [...keptSegs, ...deltaSegs];
      const parts = finalSegs
        .filter((sg: any) => !sg.shortfall && (sg.part || !sg.unknown))
        .map((sg: any, i: number) => stampedSegmentToPart(pricedItem, sg, i, oldInv.date));
      return lineItemFromStampedSegments(pricedItem, finalSegs, parts);
    });

    const subtotal = roundMoney(newItems.reduce((s, i) => s + i.total, 0));
    // AG-P4-a2/a3: الخصم يُقيَّد بالإجمالي، والحصص تُعاد ختمها على السطور المعدَّلة
    const clampedRead = moneyAfterGuard(readMoney((nextDiscount as any)), 'الخصم');
    if (!clampedRead.ok) { appAlert(clampedRead.message); return false; }
    const clampedDiscount = Math.min(Math.max(0, clampedRead.value), subtotal);
    if (clampedDiscount < Number(nextDiscount)) {
      if (!appConfirm(`الخصم ${Number(nextDiscount)} أكبر من إجمالي البنود ${subtotal}.\nهيتقيّد الخصم إلى ${clampedDiscount} والإجمالي هيبقى صفر — أكمّل الحفظ كده؟ إلغاء = لا حفظ، عدّل الخصم أو البنود.`)) return false;
    }
    const restampItems = allocateDiscountByLine(newItems, clampedDiscount);
    let itemsWithShare = normalizeCostFlagsOnItems(newItems.map((it, i) => ({ ...it, discountSharePi: restampItems[i].sharePi })));
    // PC-112: نفس البوابة على مسار التعديل.
    {
      const belowCost = belowCostWarningText(itemsWithShare);
      if (belowCost && !appConfirm(belowCost)) return false;
    }
    assertDiscountSharesSum(itemsWithShare, clampedDiscount);
    const total = Math.max(0, roundMoney(subtotal - clampedDiscount));

    // PC-063 على مسار البنود كمان: تغيير التاريخ مع البنود يعيد التخصيص
    // الزمني للفاتورة المنقولة وحدها (قبل الطبقة ⇒ مجهول، بعدها ⇒ تكلفتها)؛
    // بلا تغيير تاريخ الوحدات القديمة مختومة بحرفها كما فوق.
    const itemsDateTo = String((updates as any).date || '').slice(0, 10);
    const itemsDateFrom = String(oldInv.date || '').slice(0, 10);
    let otherInvoicesForSave: any[] | null = null;
    if (itemsDateTo && itemsDateTo !== itemsDateFrom) {
      let invoicesForRealloc = cur.invoices.map(i => i.id === id
        ? { ...i, ...updates, items: itemsWithShare, subtotal, discount: clampedDiscount, total }
        : i);
      const pids = Array.from(new Set(itemsWithShare.map((it: any) => String(it?.productId || '')).filter(Boolean)));
      for (const pid of pids) {
        const realloc = reallocateProductFifo({
          productId: pid,
          invoices: invoicesForRealloc,
          receipts: cur.stockReceipts || [],
          openingDocs: cur.openingInventoryDocs || [],
          returns: liveReturns(cur.returns),
          adjustments: cur.openingInventoryAdjustments || [],
          repReturns: cur.representativeReturns || [],
          layers
        });
        const qtySum = (arr: any[]) => arr.filter(l => l && l.productId === pid).reduce((x: number, l: any) => x + (Number(l.quantity) || 0), 0);
        if (qtySum(realloc.layers as any[]) + 0.0001 < qtySum(layers)) continue;
        layers = [...layers.filter(l => l.productId !== pid), ...realloc.layers] as InventoryLayer[];
        invoicesForRealloc = invoicesForRealloc.map(inv => {
          if (!(inv.items || []).some((it: any) => it && it.productId === pid)) return inv;
          const items = (inv.items || []).map((it: any, idx: number) => {
            if (!it || it.productId !== pid) return it;
            const lc = realloc.lineCosts.get(`${inv.id}#${idx}`);
            if (!lc) return it;
            return applyReallocatedLineCost(it, lc, inv.id === id);
          });
          return { ...inv, items };
        });
      }
      const editedAfter = invoicesForRealloc.find(i => i.id === id);
      if (editedAfter) itemsWithShare = normalizeCostFlagsOnItems(editedAfter.items);
      otherInvoicesForSave = invoicesForRealloc;
    }

    const saved = await persist({
      ...cur,
      // TX-01: التحصيل المرتبط بالفاتورة بينتقل معاها في مسار تعديل الأصناف كمان، زي مسار
      // تعديل الحقول. الحوار بيوعد بالنقل، والوعد ده لازم يتحفظ في نفس الحفظة.
      ...(collectionsForSave ? { collections: collectionsForSave } : {}),
      products,
      inventoryLayers: layers,
      stockMovements: [...newMovements, ...(cur.stockMovements || [])],
      invoices: (otherInvoicesForSave || cur.invoices).map(i => i.id === id ? {
        ...i,
        ...updates,
        items: itemsWithShare,
        subtotal,
        discount: clampedDiscount,
        total,
        // tip25-ج: إجمالي فاتورة فيها سطر غير مقروء السعر يحمل الوسم نفسه
        ...(itemsWithShare.some((it: any) => it && it.priceUnreadable === true) ? { priceUnreadable: true } : {}),
        updatedAt: new Date().toISOString()
      } : i)
    }, { action: 'update', entity: 'invoice', entityId: id, kind: 'invoice-items', number: oldInv.number, from: Number(oldInv.total), ...(moveDetails ? { details: moveDetails } : {}), ...(payingNow > 0 ? { paidNote: `مسدد الآن: ${payingNow}` } : {}) });

    if (!saved.ok) return false;
    // AG-P2-N2: كما في مسار البيانات — السطر في الحمولة، والقاعدة تُسقطه إذا لم يتغيّر الصف.
    return true;
  };

  const deleteInvoice = async (id: string) => {
    const preInv = dataRef.current.invoices.find(i => i.id === id);
    if (!preInv) return;
    const hasUnlinkedDel = liveReturns(dataRef.current.returns)
      .some((r: any) => r.customerId === preInv.customerId && !r.invoiceId);
    if (!await ensureItemsOrRefuse(hasUnlinkedDel ? customerInvoiceIds(preInv.customerId) : [id])) return;
    const cur = dataRef.current;
    const invoice = cur.invoices.find(i => i.id === id);
    if (!invoice) return;

    // «قفل الفاتورة» (١٤ ديسمبر): المرتجع الملغي مش مرتبط فعليًا — الفاتورة لازم ترجع تتعدّل وتتمسح.
    // قبل كده كان أي مرتجع ملغي بيقفل الفاتورة للأبد: التعديل والحذف بيرفضوا، وحذف المرتجع ممنوع بالتصميم.
    const linkedReturns = liveReturns(cur.returns).filter(r => r.invoiceId === id);

    // فاتورة مصدر مرتجع غير مرتبط محمية زي المرتبطة: حذفها/تعديلها يسيب المرتجع يتيمًا.
    const unlinkedAttributed = (inv: any): boolean => {
      const unlinked = liveReturns(cur.returns).filter((ret: any) => ret.customerId === inv.customerId && !ret.invoiceId);
      if (!unlinked.length) return false;
      for (const pid of new Set((inv.items || []).map((i: any) => i.productId))) {
        const led = customerReturnLedgers(
          (cur.invoices || []).filter((i: any) => i.customerId === inv.customerId),
          unlinked, String(pid)).get(String(inv.id)) || {};
        if (Object.values(led).some((q) => Number(q) > 0.000001)) return true;
      }
      return false;
    };
    if (linkedReturns.length > 0 || unlinkedAttributed(invoice)) {
      // ١٥ ديسمبر (مقاس المشرف): الرسالة كانت بتقول «الغي المرتجع الأول» — والإلغاء اتشال بقرار
      // المالك ١٤ ديسمبر، وحذف المرتجع ممنوع، وتصفيره مرفوض. فالرسالة كانت بتلف في دايرة مسار
      // مش موجود. النص بقى يقول الحقيقة والمسارات المتاحة فعلاً.
      appAlert(`لا يمكن حذف الفاتورة ${invoice.number}: عليها ${linkedReturns.length === 1 ? 'مرتجع عميل ساري' : linkedReturns.length > 1 ? `${linkedReturns.length} مرتجعات عميل سارية` : 'مرتجع عميل غير مرتبط استهلك سطورها'}.\n`
        + 'احذف المرتجع الأول من «مرتجعات العملاء» بزر «حذف» (قرار المالك 2026-12-29 — الحذف بيتسجل في التدقيق وبيعكس المخزون ورصيد العميل)، أو عدّل كمية/قيمة المرتجع من نفس الشاشة، وبعدها احذف الفاتورة.');
      return;
    }

    // عالٍ ١+٩ (دمج 1.7.67): تحصيل/تسوية مربوطة تمنع حذف الفاتورة — لا يتيم
    // ولا رصيد مقلوب ولا تصدير يرفض البرنامج استيراده. مقاس: 1000−400=600 ثم
    // حذف ⇒ −400؛ ومسددة 1000 حُذفت ⇒ تحصيل يتيم ورصيد −1000.
    const deleteLinks = invoiceDeleteLinks(cur as any, invoice as any);
    if (deleteLinks.total > 0) {
      const parts: string[] = [];
      if (deleteLinks.collections.length) {
        parts.push(`${deleteLinks.collections.length} تحصيل مربوط بمجموع ${deleteLinks.collectionsTotal} (${deleteLinks.collections.map((c: any) => `تحصيل ${c.amount} بتاريخ ${c.date}`).join('، ')})`);
      }
      if (deleteLinks.settlements.length) {
        parts.push(`${deleteLinks.settlements.length} تسوية عميل مربوطة بمجموع ${deleteLinks.settlementsTotal} (${deleteLinks.settlements.map((x: any) => `تسوية ${x.amount} بتاريخ ${x.date}`).join('، ')})`);
      }
      appAlert(`لا يمكن حذف الفاتورة ${invoice.number}: عليها ${parts.join(' و')}.\n`
        + 'احذف التحصيل من «التحصيلات» و/أو التسوية من «العملاء» الأول (كل حذف بيرجّع رصيد العميل خطوة مسمّاة وبيتسجل في التدقيق)، وبعدها احذف الفاتورة. لم يُحذف شيء.');
      return;
    }
    const confirmMsg = '⚠️ حذف الفاتورة\n\nسيتم إعادة كميات الأصناف إلى المخزون وتسجيل حركة الإلغاء.\nهل أنت متأكد؟';
    if (!appConfirm(confirmMsg)) return;

    let products = [...cur.products];
    let layers: InventoryLayer[] = [...(cur.inventoryLayers || [])];
    const today = todayLocalDate();
    const cancelMovements: AppData['stockMovements'] = [];

    for (const item of invoice.items) {
      products = products.map(p =>
        p.id === item.productId
          ? { ...p, currentStock: p.currentStock + item.quantity }
          : p
      );
      // AG-P2-M81: الحذف تراجع — ترجع الطبقة بتكلفة سطرها وتاريخه، لا بسعر اليوم.
      // كسر المراجع (١٤ ديسمبر): بترجع **بهوية استلامها** (consumedLayers)، مش برقم الفاتورة —
      // رقم الفاتورة في `receiptId` كان بيخلّي الاستلام مالهوش طبقة مطابقة فيتضاف تاني كأصل
      // (مقاس: استلام ١٠×١٠٠ ← فاتورة ٤ ← حذف ⇒ الطبقات ١٠٠٠ وإعادة البناء ١٤٠٠).
      const restorableDelete = restorableQuantityOf(item);
      const deleteParts = (item as any).consumedLayers;
      if (restorableDelete > 0 && Array.isArray(deleteParts) && deleteParts.length > 0) {
        const res = restoreConsumedLayers(layers, deleteParts, invoice.number, restorableDelete, item.productId);
        layers = res.layers;
        const left = restorableDelete - res.restored;
        if (left > 0.000001) layers = restoreRemainderToOldestLayer(layers, item.productId, left, item, invoice.date, oldestReceiptIdFor(cur.stockReceipts, item.productId));
      } else if (restorableDelete > 0) {
        layers = restoreRemainderToOldestLayer(layers, item.productId, restorableDelete, item, invoice.date, oldestReceiptIdFor(cur.stockReceipts, item.productId));
      }
      cancelMovements.push({
        id: generateId(),
        productId: item.productId,
        productName: item.productName,
        type: 'in',
        quantity: item.quantity,
        reference: invoice.number,
        // PDF16 (١٣): الحركة العكسية بتاريخ المستند عشان تنعكس في فترته،
        // ويوم تنفيذ الحذف مكتوب في الملاحظة فمفيش حاجة مستخبية.
        date: invoice.date || today,
        notes: `إلغاء فاتورة - إعادة مخزون (مستند ${invoice.date || today}، اتنفذ الحذف ${today})`
      });
    }

    await persist({
      ...cur,
      invoices: cur.invoices.filter(i => i.id !== id),
      collections: cur.collections || [],
      products,
      inventoryLayers: layers,
      stockMovements: [...cancelMovements, ...(cur.stockMovements || [])]
    }, { action: 'delete', entity: 'invoice', entityId: id, details: `${invoice.number} | العميل: ${invoice.customerName} | معرّف العميل: ${invoice.customerId} | القيمة: ${invoice.total}` });

  };

  // Collections
  const addCollection = async (c: Omit<Collection, 'id' | 'createdAt'>, opts?: { overpayConfirmed?: boolean }): Promise<boolean> => {
    // ١٢ ديسمبر (قارئ F): تاريخ مطلوب — الحفظ بلا تاريخ كان بيكتب يوم UTC صامتاً.
    const dateCheck = checkDocumentDate(c.date, 'تاريخ التحصيل');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
    // تحصيل مستقبلي مرفوض مبكرًا قبل أي تأكيد/بوابة أخرى (PC-047): فلوس ما دخلتش.
    const earlyDateRead = readPaymentDate(c.date);
    if (!earlyDateRead.ok) { appAlert(earlyDateRead.message); return false; }
    const cur = dataRef.current;
    if (guardAmbiguousMoney([{ label: 'مبلغ التحصيل', raw: (c as any).amount }])) return false;
    const colLimit = paymentLimitViolation('مبلغ التحصيل', (c as any).amount);
    if (colLimit) { appAlert(colLimit.message); return false; }
    const customer = cur.customers.find(x => x.id === c.customerId);
    if (!customer) {
      appAlert('العميل المختار غير موجود');
      return false;
    }
    if (!await ensureItemsOrRefuse(customerInvoiceIds(c.customerId))) return false;
    // نص مش رقم ما بيتحوّلش: roundMoney('abc') = NaN، والرسالة القديمة كانت بتقول
    // «أكبر من صفر» وهي مش عارفة الرقم أصلاً. الرفض بيسمّي اللي اتكتب، وما بيتحفظش شيء.
    const amountRead = readMoney((c as any).amount);
    if (!amountRead.ok) {
      appAlert(`مبلغ التحصيل «${String((c as any).amount ?? '')}» غير مقروء — لازم رقم، وما اتحفظش شيء.`);
      return false;
    }
    const roundedAmount = Number(amountRead.value);
    if (!(roundedAmount > 0)) {
      appAlert('أدخل مبلغ تحصيل أكبر من صفر');
      return false;
    }
    // PC-051 (قرار ١٤ ديسمبر): تحصيل مربوط بفاتورة **مش بتاعة نفس العميل** كان بيمسح الربط
    // بصامت أو يربط غلط. البوابة هنا: الفاتورة لازم تخص نفس العميل، وإلا الرفض بالاسم.
    const linkedInvoiceId = String((c as any).invoiceId || '').trim();
    if (linkedInvoiceId) {
      const linked = (cur.invoices || []).find(i => i.id === linkedInvoiceId);
      if (!linked) {
        appAlert('الفاتورة المختارة غير موجودة — اختر فاتورة تانية أو اترك الخانة فاضية.');
        return false;
      }
      if (String(linked.customerId) !== String(c.customerId)) {
        appAlert(`الفاتورة ${linked.number} مش للعميل «${customer.name}» — التحصيل ما اتحفظش. اختار فاتورة من فواتير نفس العميل.`);
        return false;
      }
      // AGP-063 (مقاس المشرف ١٥ ديسمبر): خانة ربط التحصيل في الشاشة بتعرض الفواتير اللي عليها
      // متبقي بس، لكن الستور كان بيقبل ربط **أي** فاتورة للعميل — ومن مسار المزامنة تحديداً.
      // ربط تحصيل بفاتورة مسددة بالكامل بيعمل دفعة مزدوجة على نفس الفاتورة والرصيد بيقلّ مرتين.
      const remainingOnLinked = invoiceRemaining(linked, cur.collections || [], cur.returns || [], cur.customerSettlements || []).remaining;
      if (remainingOnLinked <= 0.005) {
        appAlert(`الفاتورة ${linked.number} مسددة بالكامل (المتبقي ${remainingOnLinked.toFixed(2)}) — التحصيل ما اتحفظش. سجّله دفعة على الحساب من غير ربط، أو اربطه بفاتورة عليها متبقي.`);
        return false;
      }
      // عالٍ ١٠: الزيادة عن متبقي الفاتورة (بعد التسويات المربوطة) تتقسم دائمًا:
      // المتبقي على الفاتورة والزيادة دفعة على الحساب — حتى لو الشاشة أكّدت
      // تجاوز رصيد العميل. قبلها overpayConfirmed كان يلغي التقسيم فيتحصّل
      // على الفاتورة أكثر من متبقيها (1000 على متبقي 600 بعد تسوية 400).
      if (roundedAmount > remainingOnLinked + 0.005) {
        const excess = roundMoney(roundedAmount - remainingOnLinked);
        if (!opts?.overpayConfirmed
          && !appConfirm(`المبلغ ${roundedAmount} أكبر من متبقي الفاتورة ${linked.number} (${roundMoney(remainingOnLinked)}).\nالزيادة ${excess} هتتسجل دفعة على الحساب. تحب تحفظ؟`)) return false;
        (c as any).__splitExcess = excess;
      }
    }
    // A-01 (مقاس ١٤ ديسمبر): بوابة «تحصيل أكبر من المستحق» كانت في **الشاشة** بس
    // (`Collections.tsx`)، فكل مسار تاني بينده `addCollection` — زي `collection.create` الجاي من
    // المزامنة — كان بيعدّي بلا سؤال. مقاس: عميل مديون ٦٠٠، تحصيل ١٠٠٠ اتحفظ بصفر تأكيدات
    // والرصيد بقى −٤٠٠. البوابة بقت هنا: النداء المباشر بيترفض، والشاشة اللي سألت فعلاً
    // بتبعت `overpayConfirmed` بعد تأكيد المستخدم — فالسلوك اللي شافه المستخدم ما اتغيّرش.
    if (!opts?.overpayConfirmed && !((c as any).__splitExcess > 0)) {
      const due = getCustomerBalance(customer, cur);
      // الرفض هنا **بس** لما فيه مستحق فعلي والمبلغ أكبر منه — ده اللي بيعمل رصيداً سالباً في صمت
      // من مسار ما بيسألش. عميل مالوش مستحق أصلاً ⇒ دفعة مقدمة، والورق بيسمّيها «رصيد دائن»،
      // والشاشة بتسأل عنها بنفسها. (تضييق مقصود: الحارس ده بيسدّ الثقب اللي في المزامنة،
      // ومش بيغيّر سلوك أي تحصيل عادي كان بيتحفظ قبل كده.)
      // AGP-062 (مقاس المشرف ١١:٢٣): عميل مستحقه **صفر** كان بيعدّي من مسار المزامنة بلا أي فحص
      // (١٠٠٠ اتحفظت بـalerts=[] وconfirms=[]). دفعة مقدمة مش غلط، بس لازم تكون **مقصودة**:
      // المسار اللي بيسأل (الشاشة) بيبعت `overpayConfirmed`، واللي ما بيسألش بيترفض بالاسم.
      if (due <= 0.004) {
        appAlert(`العميل «${customer.name}» مالوش مستحق (رصيده ${due.toFixed(2)}) — تحصيل ${roundedAmount.toFixed(2)} هيزوّد رصيده الدائن.\nسجّله من شاشة التحصيلات وأكّد إنه دفعة مقدمة.`);
        return false;
      }
      if (due > 0.004 && roundedAmount > due + 0.004) {
        const gate = collectionOverpayGate(roundedAmount, due, String((cur.settings && (cur.settings as any).currency) || 'ج.م'));
        if (gate) {
          appAlert((gate as any).message + '\n\nلو دفعة مقدمة مقصودة، سجّلها من شاشة التحصيلات وأكّد السؤال.');
          return false;
        }
      }
    }
    // PC-047 (مقاس المشرف على f82bb928f4f9): التحصيل **المستقل** كان بياخد تاريخه زي ما هو —
    // تحصيل بتاريخ بكرة اتحفظ واتقبل. الفحص واحد في كل مسار بيكتب تاريخ دفع/تحصيل: تاريخ مش
    // صالح أو مستقبلي ⇒ مفيش حفظ برسالة مسمّاة (نفس `readPaymentDate` بتاعة الفاتورة).
    const collectionDateRead = readPaymentDate(c.date);
    if (!collectionDateRead.ok) { appAlert(collectionDateRead.message); return false; }
    const splitExcess = Number((c as any).__splitExcess) || 0;
    const { __splitExcess: _dropSplit, ...collectionInput } = c as any;
    const collection: Collection = { ...collectionInput, date: collectionDateRead.value, amount: splitExcess > 0 ? roundMoney(roundedAmount - splitExcess) : roundedAmount, id: generateId(), createdAt: new Date().toISOString() };
    const extraCollections: Collection[] = splitExcess > 0 ? [{
      id: generateId(), customerId: c.customerId, customerName: c.customerName,
      amount: splitExcess, date: collectionDateRead.value,
      notes: 'زيادة دفع على الحساب', createdAt: new Date().toISOString()
    } as Collection] : [];
    // PC-105 (قرار ١٤ ديسمبر): سطر التحصيل كان بيقول العميل والمبلغ وبس — بلا رقم الفاتورة اللي
    // التحصيل اتربط بيها، فاللي بيقرا السجل ما يعرفش التحصيل ده على أنهي فاتورة.
    const collectionInvoiceNumber = (() => {
      const invId = String((collection as any).invoiceId || '');
      if (!invId) return 'على الحساب';
      const inv = (cur.invoices || []).find((i: any) => String(i.id) === invId);
      return inv ? String(inv.number || invId) : invId;
    })();
    const res = await persist({ ...cur, collections: [...cur.collections, collection, ...extraCollections] }, { action: 'create', entity: 'collection', entityId: collection.id, details: `العميل: ${customer.name} | المبلغ: ${roundedAmount} | الفاتورة: ${collectionInvoiceNumber}` });
    if (!res.ok) return false;

    return true;
  };




  const deleteCollection = async (id: string) => {
    const cur = dataRef.current;
    const target = cur.collections.find(c => c.id === id);
    // N2: حذف تحصيل يغطي ردًّا نقديًا قائمًا يترك صافي التحصيلات سالبًا — ممنوع مسمّى.
    if (target) {
      const custCollections = (cur.collections || []).filter(c => c.customerId === target.customerId)
        .reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
      const custRefunds = liveReturns(cur.returns || []).filter((r: any) => r.customerId === target.customerId)
        .reduce((sum: number, r: any) => sum + (Number(r.refundAmount) || 0), 0);
      if (custRefunds > 0 && custCollections - (Number(target.amount) || 0) < custRefunds - 0.005) {
        appAlert(`ما ينفعش حذف التحصيل ده (${target.amount}): العميل «${target.customerName}» اتردّ له نقدًا ${custRefunds} من تحصيلاته (${custCollections})، وحذف التحصيل يسيب الردّ بلا غطاء وصافي التحصيلات سالب. احذف/عدّل المرتجع صاحب الردّ الأول.`);
        return;
      }
    }
    // XLSX33-6: تحصيل مربوط بفاتورة — الحذف يعيد فتحها بمتبقيها، ويُقال ذلك
    // برقم الفاتورة والمتبقي قبل الحذف لا بعده.
    const linkedInv = target && (target as any).invoiceId
      ? (cur.invoices || []).find((i: any) => String(i.id) === String((target as any).invoiceId)) : null;
    const reopenNote = linkedInv
      ? `\nالتحصيل ده مربوط بالفاتورة ${linkedInv.number}: حذفُه هيرجّع الفاتورة مفتوحة بمتبقي ${roundMoney(invoiceRemaining(linkedInv, (cur.collections || []).filter((c: any) => c.id !== id), cur.returns || [], cur.customerSettlements || []).remaining)} بعد ما كانت مسددة/مغطاة بيه.`
      : '';
    if (!appConfirm(`⚠️ حذف التحصيل\n\nسيُعاد احتساب رصيد العميل.${reopenNote}\nهل أنت متأكد؟`)) return;
    await persist({ ...cur, collections: cur.collections.filter(c => c.id !== id) }, { action: 'delete', entity: 'collection', entityId: id, details: target ? `العميل: ${target.customerName} | معرّف العميل: ${target.customerId} | المبلغ: ${target.amount}` : '' });

  };

  // ── تسوية عميل (قرار المالك 2026-12-29) ─────────────────────────────
  // خصم من مديونية العميل فقط: لا تحصيل كاش، لا بيع/مرتجع/مصروف، ولا مساس
  // بالخزينة أو المخزون أو ربح فاتورة قديمة. الرصيد يتحرك من مصدر واحد
  // (`getCustomerBalance`) فتظهر التسوية في كل سطح يقرأ الرصيد.
  const settlementGate = (
    cur: AppData,
    customer: Customer,
    amountRaw: unknown,
    date: string,
    excludeSettlementId?: string,
    invoiceId?: string | null
  ): { amount: number; balanceBefore: number; balanceAfter: number } | null => {
    const dateCheck = checkDocumentDate(date, 'تاريخ التسوية');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return null; }
    // XLSX33-8: قاعدة تاريخ واحدة للتحصيل والتسوية — التسوية تخصم من الرصيد
    // فورًا زي التحصيل، فتاريخها المستقبلي مرفوض زي تاريخ التحصيل بالحرف.
    const settlementDateRead = readPaymentDate(date);
    if (!settlementDateRead.ok) {
      appAlert(settlementDateRead.message.replace('تاريخ الدفع', 'تاريخ التسوية'));
      return null;
    }
    if (guardAmbiguousMoney([{ label: 'مبلغ التسوية', raw: amountRaw }])) return null;
    const limit = paymentLimitViolation('مبلغ التسوية', amountRaw);
    if (limit) { appAlert(limit.message); return null; }
    const amountRead = moneyAfterGuard(readMoney(amountRaw), 'مبلغ التسوية');
    if (!amountRead.ok) { appAlert(amountRead.message); return null; }
    const amount = roundMoney(amountRead.value);
    if (!(amount > 0)) { appAlert('أدخل مبلغ تسوية أكبر من صفر — التسوية بصفر أو بالسالب ما بتتحفظش.'); return null; }
    // عالٍ ٢: بوابة ربط واحدة (وجود/ملكية/سقف متبقي) للإنشاء والتعديل.
    const linkProblem = settlementInvoiceLinkProblem({
      customerId: customer.id, customerName: customer.name, amount,
      invoiceId, excludeSettlementId, data: cur as any
    });
    if (linkProblem) { appAlert(linkProblem); return null; }
    // رصيد «قبل» عند التعديل يستبعد التسوية القديمة نفسها، فالمعاينة والحارس على الرقم الحقيقي.
    const slice = excludeSettlementId
      ? { ...cur, customerSettlements: (cur.customerSettlements || []).filter(x => x.id !== excludeSettlementId) }
      : cur;
    const balanceBefore = getCustomerBalance(customer, slice as any);
    return { amount, balanceBefore, balanceAfter: roundMoney(balanceBefore - amount) };
  };

  const addCustomerSettlement = async (
    input: Omit<CustomerSettlement, 'id' | 'createdAt' | 'updatedAt'>,
    opts?: { overBalanceConfirmed?: boolean }
  ): Promise<boolean> => {
    const cur = dataRef.current;
    const customer = (cur.customers || []).find(x => x.id === input.customerId);
    if (!customer) { appAlert('اختر العميل أولاً — التسوية ما بتتحفظش من غير عميل.'); return false; }
    const gate = settlementGate(cur, customer, (input as any).amount, input.date, undefined, input.invoiceId);
    if (!gate) return false;
    if (!opts?.overBalanceConfirmed) {
      const over = settlementOverBalanceMessage(customer.name, gate.balanceBefore, gate.amount, String((cur.settings as any)?.currency || 'ج.م'));
      if (over && !appConfirm(over)) return false;
    }
    const settlement: CustomerSettlement = {
      id: generateId(), customerId: customer.id, customerName: customer.name,
      amount: gate.amount,
      ...(input.invoiceId ? { invoiceId: input.invoiceId } : {}),
      ...(input.invoiceId ? { invoiceNumber: String((cur.invoices || []).find(i => String(i.id) === String(input.invoiceId))?.number || input.invoiceNumber || '') } : {}),
      date: input.date, notes: String(input.notes || ''),
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    };
    const res = await persist(
      { ...cur, customerSettlements: [...(cur.customerSettlements || []), settlement] },
      { action: 'create', entity: 'customer_settlement', entityId: settlement.id,
        details: `تسوية عميل | العميل: ${customer.name} | قبل: الرصيد ${gate.balanceBefore} | مبلغ التسوية ${gate.amount} | بعد: الرصيد ${gate.balanceAfter} | التاريخ ${settlement.date}${settlement.notes ? ' | ' + settlement.notes : ''}` }
    );
    return res.ok === true;
  };

  const updateCustomerSettlement = async (
    id: string,
    input: Partial<CustomerSettlement>,
    opts?: { overBalanceConfirmed?: boolean }
  ): Promise<boolean> => {
    const cur = dataRef.current;
    const old = (cur.customerSettlements || []).find(x => x.id === id);
    if (!old) { appAlert('التسوية المطلوب تعديلها غير موجودة — أعد تحميل الشاشة.'); return false; }
    const customer = (cur.customers || []).find(x => x.id === (input.customerId || old.customerId));
    if (!customer) { appAlert('اختر العميل أولاً — التسوية ما بتتحفظش من غير عميل.'); return false; }
    const nextDate = String(input.date || old.date);
    const gate = settlementGate(cur, customer, (input as any).amount ?? old.amount, nextDate, old.id, input.invoiceId !== undefined ? input.invoiceId : old.invoiceId);
    if (!gate) return false;
    if (!opts?.overBalanceConfirmed) {
      const over = settlementOverBalanceMessage(customer.name, gate.balanceBefore, gate.amount, String((cur.settings as any)?.currency || 'ج.م'));
      if (over && !appConfirm(over)) return false;
    }
    const next: CustomerSettlement = {
      ...old, customerId: customer.id, customerName: customer.name,
      amount: gate.amount,
      ...(input.invoiceId !== undefined ? { invoiceId: input.invoiceId || undefined } : {}),
      ...(() => {
        const nextInvoiceId = input.invoiceId !== undefined ? input.invoiceId : old.invoiceId;
        if (!nextInvoiceId) return { invoiceNumber: undefined };
        const inv = (cur.invoices || []).find(i => String(i.id) === String(nextInvoiceId));
        return { invoiceNumber: String(inv?.number || input.invoiceNumber || old.invoiceNumber || '') };
      })(),
      date: nextDate,
      notes: input.notes !== undefined ? String(input.notes || '') : old.notes,
      updatedAt: new Date().toISOString()
    };
    const res = await persist(
      { ...cur, customerSettlements: (cur.customerSettlements || []).map(x => x.id === id ? next : x) },
      { action: 'update', entity: 'customer_settlement', entityId: id,
        details: `تعديل تسوية عميل | العميل: ${customer.name} | قبل: مبلغ التسوية ${old.amount} بتاريخ ${old.date} والرصيد ${roundMoney(gate.balanceBefore - (Number(old.amount) || 0))} | بعد: مبلغ التسوية ${next.amount} بتاريخ ${next.date} والرصيد ${gate.balanceAfter}` }
    );
    return res.ok === true;
  };

  const deleteCustomerSettlement = async (id: string): Promise<boolean> => {
    const cur = dataRef.current;
    const target = (cur.customerSettlements || []).find(x => x.id === id);
    if (!target) return false;
    const customer = (cur.customers || []).find(x => x.id === target.customerId);
    const balanceBefore = customer ? getCustomerBalance(customer, cur as any) : 0;
    const balanceAfter = roundMoney(balanceBefore + (Number(target.amount) || 0));
    if (!appConfirm(`حذف تسوية العميل «${target.customerName}» بمبلغ ${target.amount} بتاريخ ${target.date}؟\nرصيده هيرجع من ${balanceBefore} إلى ${balanceAfter}.`)) return false;
    const res = await persist(
      { ...cur, customerSettlements: (cur.customerSettlements || []).filter(x => x.id !== id) },
      { action: 'delete', entity: 'customer_settlement', entityId: id,
        details: `حذف تسوية عميل | العميل: ${target.customerName} | قبل: مبلغ التسوية ${target.amount} بتاريخ ${target.date} والرصيد ${balanceBefore} | بعد: محذوفة والرصيد ${balanceAfter}` }
    );
    return res.ok === true;
  };

  // Returns - restore stock & FIFO layers + تكلفة من الفاتورة الأصلية + خصم نسبي
  const addReturn = async (
    r: Omit<Return, 'id' | 'createdAt' | 'totalCost'>,
    raws?: ReturnInputRaws,
    opts?: { replaceId?: string }
  ): Promise<boolean> => {
    // ١٢ ديسمبر (قارئ F): تاريخ مطلوب — الحفظ بلا تاريخ كان بيكتب يوم UTC صامتاً.
    const dateCheck = checkDocumentDate(r.date, 'تاريخ المرتجع');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
    const futureWarn = futureDateWarning(r.date, 'تاريخ المرتجع');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    const cur = dataRef.current;
    // قرار المالك (١٤ ديسمبر): «إلغاء المرتجع» اتشال، وبديله **تعديل المرتجع**. التعديل هو نفس
    // مسار الإنشاء بالبند الجديد، مع سحب أثر المرتجع القديم (كمية/طبقة/حركة) قبل تطبيق الجديد —
    // فالفرق هو اللي بيتحرك، مش الكل بيتعاد.
    const replacing = opts?.replaceId ? (cur.returns || []).find(x => x.id === opts.replaceId) : null;
    if (opts?.replaceId && !replacing) {
      appAlert('المرتجع المطلوب تعديله غير موجود — أعد تحميل الشاشة.');
      return false;
    }
    if (replacing && isCancelledReturn(replacing)) {
      // قرار المالك (١٦ ديسمبر): المرتجع الملغي يفضل مقفول للتعديل (تعديله إحياء له)، والرسالة
      // بكلام صاحب المحل — مش «نسخة قديمة» اللي هي كلام جوّه الكود.
      appAlert('المرتجع ده ملغي، فما ينفعش يتعدّل. لو محتاج تسجّل المرتجع من جديد، اعمله مستند جديد على نفس الفاتورة.');
      return false;
    }
    if (guardUnitRates(
      (((r as any).items || []) as any[]).flatMap((it: any, i: number) => [{ label: `سعر بند ${it.productName || i + 1}`, raw: it.unitPrice }])
    )) return false;
    if (guardAmbiguousMoney([
      ...(((r as any).items || []) as any[]).flatMap((it: any, i: number) => [
        { label: `إجمالي بند ${it.productName || i + 1}`, raw: it.total }
      ]),
      { label: 'إجمالي المرتجع', raw: (r as any).total },
      { label: 'المسترد', raw: raws?.refundAmount ?? (r as any).refundAmount }
    ])) return false;
    // قاعدة المالك: مرتجع بلا فاتورة قيمته يدوية مؤكدة — صفر/فراغ لا يُحفظ.
    if (!r.invoiceId) {
      const zeroUnlinked = (((r as any).items || []) as any[]).findIndex((it) => {
        const pr = readUnitRate(it.unitPrice);
        return isEmptyMoney(it.unitPrice) || (pr.ok && !(Number(pr.value) > 0));
      });
      if (zeroUnlinked >= 0) {
        appAlert(`قيمة بند «${(((r as any).items || [])[zeroUnlinked].productName) || zeroUnlinked + 1}» في مرتجع بلا فاتورة لازم صاحب المحل يدخلها يدويًا ويؤكدها بنفسه — الصفر أو الفراغ ما بيتحفظش.`);
        return false;
      }
    }
    const emptyReturnPrice = (((r as any).items || []) as any[]).findIndex((it) => isEmptyMoney(it.unitPrice));
    if (emptyReturnPrice >= 0) {
      appAlert(`سعر بند «${((r as any).items || [])[emptyReturnPrice].productName || emptyReturnPrice + 1}» مطلوب — اكتب 0 إذا كان مجانياً. الفراغ لا يُحفظ صفراً.`);
      return false;
    }
    // قرار ١٤ ديسمبر: الملاحظات الحرة ما بقتش تحمل حالة (إلغاء/كاش لم يُرَد). الوسوم دي أعمدة
    // صريحة، وكتابتها في النص بترفض الحفظ برسالة واضحة بدل ما تغيّر فلوس العميل في صمت.
    // ١٥ ديسمبر: الوسوم المحجوزة اللي **جت من المستند المحفوظ** مش كتابة موظف — النص الخام بيرجع
    // زي ما هو (أثر التدقيق)، والفحص بيمنع بس إن حد يكتب الوسم بإيده دلوقتي.
    const storedNotes = String(((cur.returns || []).find((x: any) => String(x.id) === String((r as any).id)) as any)?.notes || '');
    let freeNotes = String((r as any).notes || '');
    for (const line of storedNotes.split('\n')) {
      if (!line.includes('[ملغي') && !line.includes('[كاش لم يُرَد')) continue;
      freeNotes = freeNotes.split(line).join('');
    }
    if (freeNotes.includes('[ملغي') || freeNotes.includes('[كاش لم يُرَد')) {
      appAlert('الملاحظات دي فيها وسم محجوز («[ملغي» أو «[كاش لم يُرَد») — الوسوم دي بقت حالة على المستند نفسه، مش نص. اكتب ملاحظتك بكلامك، ولو محتاج تلغي مرتجع كلّمنا من شاشة المرتجعات.');
      return false;
    }
    const customer = cur.customers.find(c => c.id === r.customerId);
    if (!customer) {
      appAlert('العميل المختار غير موجود');
      return false;
    }
    // PC-109 (قرار ١٤ ديسمبر): نفس قاعدة PC-103 على المرتجعات — العميل الموقوف ما يتسجلش عليه
    // مستند جديد (ومرتجع جديد مستند). الشاشة بتحذّر وبتحوّله «نشط» بقرار صريح، والبوابة هنا كمان.
    if (customerIsStopped(customer)) {
      appAlert(
        `العميل «${customer.name}» موقوف — السبب: ${String((customer as any).notes || '').trim() || 'غير مذكور'}.\n`
        + 'ما ينفعش يتسجل عليه مرتجع جديد وهو موقوف. رجّعه «نشط» من شاشة العملاء لو القرار إنه يتعامل تاني، وبعدها سجّل المرتجع.'
      );
      return false;
    }
    {
      const custIds = new Set<string>([r.customerId]);
      if (replacing?.customerId) custIds.add(replacing.customerId);
      for (const cid of custIds) if (!await ensureItemsOrRefuse(customerInvoiceIds(cid))) return false;
    }
    if (!r.items || r.items.length === 0) {
      // ١٥ ديسمبر: في التعديل، «مفيش بنود» معناها تصفير المرتجع — مش «أضف صنفاً».
      appAlert(replacing
        ? 'مش ممكن تصفير المرتجع من نموذج التعديل.\nلو المرتجع كله غلط احذفه بزر «حذف» من قائمة «مرتجعات العملاء» (قرار المالك 2026-12-29)، أو عدّل الكمية أو القيمة لحد ما المرتجع يبقى صح.'
        : 'أضف صنفاً واحداً على الأقل للمرتجع');
      return false;
    }
    const refundRead = moneyAfterGuard(readMoney(r.refundAmount), 'المسترد');
    if (!refundRead.ok) {
      appAlert(refundRead.message);
      return false;
    }
    if (refundRead.value < 0) {
      appAlert('المبلغ المسترد لا يمكن أن يكون سالباً');
      return false;
    }
    for (const item of r.items) {
      // AG-P2-tip25-ب: السالب يُقاس على المعدّل المقروء لا على النص كما وصل
      // نص غير مقروء مش «سالب»: السطر المحفوظ بيتحفظ حرفياً، والجديد بيترفض من حارس السعر فوق
      const priceRead = readUnitRate((item as any).unitPrice);
      if (!(item.quantity > 0) || (priceRead.ok && Number(priceRead.value) < 0)) {
        // ١٥ ديسمبر: كمية صفر في مرتجع قائم معناها «امسحه» — والمرتجع ما بيتمسحش. الرسالة القديمة
        // «بيانات غير صالحة للصنف» مكانتش بتقول السبب ولا البديل.
        appAlert(!(item.quantity > 0)
          ? `كمية «${item.productName}» لازم تكون أكبر من صفر. لو عايز تصفّي المرتجع كله احذفه بزر «حذف» من قائمة «مرتجعات العملاء»، أو عدّل الكمية أو القيمة من «تعديل المرتجع».`
          : `سعر «${item.productName}» لا يمكن أن يكون سالباً.`);
        return false;
      }
      if (!cur.products.some(p => p.id === item.productId)) {
        appAlert(`صنف غير موجود: ${item.productName}`);
        return false;
      }
    }

    const invoice = r.invoiceId ? cur.invoices.find(i => i.id === r.invoiceId) : null;
    if (!r.invoiceId) {
      // «مرتجع بلا فاتورة» (مقاس ١٤ ديسمبر): السقف كان على مسار الفاتورة بس، فنفس الحركة
      // كانت بتترفض برسالة واضحة مع فاتورة، وتعدّي في صمت بلا فاتورة (مرتجع ٥ من مبيعة ٢).
      // السقف هنا: المتبقي من الكمية المسجّل بيعها للعميل. الزيادة بتتأكد صريحًا بالقيمة والأثر.
      const soldByProduct: Record<string, number> = {};
      for (const inv of (cur.invoices || []).filter(i => i.customerId === r.customerId)) {
        for (const it of (inv.items || [])) {
          soldByProduct[it.productId] = (soldByProduct[it.productId] || 0) + (Number(it.quantity) || 0);
        }
      }
      const returnedByProduct: Record<string, number> = {};
      for (const prev of liveReturns(cur.returns).filter(x => x.customerId === r.customerId && x.id !== replacing?.id)) {
        for (const it of (prev.items || [])) {
          returnedByProduct[it.productId] = (returnedByProduct[it.productId] || 0) + (Number(it.quantity) || 0);
        }
      }
      const over: string[] = [];
      const reqAgg: Record<string, number> = {};
      for (const item of r.items) reqAgg[item.productId] = (reqAgg[item.productId] || 0) + (Number(item.quantity) || 0);
      for (const [pid, reqQty] of Object.entries(reqAgg)) {
        const sold = soldByProduct[pid] || 0;
        const already = returnedByProduct[pid] || 0;
        const available = Math.max(0, sold - already);
        if (reqQty > available) {
          const pName = r.items.find(i => i.productId === pid)?.productName || pid;
          over.push(`${pName}: المطلوب ${reqQty} والمتاح ${available}`);
        }
      }
      if (over.length > 0) {
        const goOn = appConfirm(
          'الكمية المرتجعة أكبر من المتبقي من المسجّل بيعه لهذا العميل:\n' + over.join('\n')
          + '\n\nالمرتجع هيتسجّل كما هو، والمخزون هيزيد بالكمية دي، ورصيد العميل هيتخصم بقيمتها.\nهل تكمّل؟'
        );
        if (!goOn) return false;
      }
    }
    if (r.invoiceId) {
      if (!invoice) {
        appAlert('الفاتورة المرتبطة غير موجودة');
        return false;
      }
      if (invoice.customerId !== r.customerId) {
        appAlert('الفاتورة المختارة لا تخص هذا العميل');
        return false;
      }
      // «المرتجع الملغي مش بيحجز كمية» (مقاس): فاتورة وحدتين · رجّعت وحدة · لغيت المرتجع ⇒ محاولة
      // إرجاع الوحدتين كانت بترفض «المتاح للإرجاع 1»، والمخزون والرصيد بيفضلوا غلط. الملغي خارج الحساب.
      const previousReturns = liveReturns(cur.returns).filter(ret => ret.customerId === r.customerId && ret.id !== replacing?.id);
      const reqByProduct: Record<string, number> = {};
      for (const item of r.items) {
        reqByProduct[item.productId] = (reqByProduct[item.productId] || 0) + item.quantity;
      }
      for (const [productId, reqQty] of Object.entries(reqByProduct)) {
        const sold = invoice.items
          .filter(ii => ii.productId === productId)
          .reduce((s, ii) => s + ii.quantity, 0);
        // دفتر موحّد: غير المرتبط اللي استهلك سطور الفاتورة دي بيحجز كميتها زي المرتبط.
        const led = customerReturnLedgers(
          (cur.invoices || []).filter((i: any) => i.customerId === r.customerId),
          previousReturns, productId).get(String(invoice.id)) || {};
        const alreadyReturned = Object.entries(led).reduce((sum, [idx, q]) =>
          sum + (String(invoice.items[Number(idx)]?.productId || '') === productId ? Number(q) || 0 : 0), 0);
        const available = sold - alreadyReturned;
        if (reqQty > available) {
          const pName = r.items.find(i => i.productId === productId)?.productName || productId;
          appAlert(`لا يمكن إرجاع ${reqQty} من "${pName}". المتاح للإرجاع من الفاتورة ${invoice.number}: ${Math.max(0, available)}`);
          return false;
        }
      }
    }

    // AG-P4-c1 + tip25 (حكم المالك): تكلفة الوحدة المرتجعة هي تكلفة سطور الفاتورة التي استهلكها
    // المرتجع فعلاً. الاستهلاك بالترتيب لكل صنف، والسعر يُرجّح ترتيب السطور فقط — **لا يقرّر أبداً
    // إن كانت التكلفة معروفة**. لو ماافيش سطر متبقٍّ، أو السطور المستهلكة بلا costAtSale، فالبند
    // مجهول التكلفة ويُستبعد ويُسمّى. سعر شراء اليوم مش تكلفة بيع فات، في أي فرع ولأي سبب.
    if (invoice && String(r.date || '').slice(0, 10) < String(invoice.date || '').slice(0, 10)) {
      if (!appConfirm(`تاريخ المرتجع ${String(r.date).slice(0, 10)} قبل تاريخ الفاتورة ${invoice.number} (${String(invoice.date).slice(0, 10)}) — هيظهر قبلها في كشف العميل. تحب تحفظ؟`)) return false;
    }
    {
      // حكم المالك 2026-12-20: مرتجع عميل غير مرتبط بفاتورة لا يُحفظ بسعر فارغ
      // أو صفر أو مجهول — السعر من آخر فاتورة بيع للعميل معروضًا قبل الحفظ
      // للتأكيد/التعديل، وبلا فاتورة سابقة القيمة اليدوية إجبارية. الرفض هنا في
      // المتجر نفسه لا الشاشة فقط، فلا مسار (مزامنة/استيراد واجهة) يتجاوزه.
      if (!r.invoiceId) {
        const noPrice = (r.items || []).find((it: any) => {
          const pr = readUnitRate(it.unitPrice);
          return !pr.ok || !(Number(pr.value) > 0);
        });
        if (noPrice) {
          appAlert(`سعر وحدة «${noPrice.productName || ''}» مطلوب في المرتجع غير المرتبط بفاتورة — اكتب القيمة يدويًا، ولن يُحفظ المرتجع من دونها.`);
          return false;
        }
      }
      const zeroPrice = (r.items || []).filter((it: any) => {
        const pr = readUnitRate(it.unitPrice);
        return pr.ok && Number(pr.value) === 0;
      });
      if (zeroPrice.length > 0 && !appConfirm(`سعر ${zeroPrice.length} بند في المرتجع صفر (${zeroPrice.map((i: any) => i.productName).join('، ')}) — الكمية هترجع للمخزون من غير خصم من رصيد العميل. تحب تحفظ؟`)) return false;
      const retLimit = paymentLimitViolation('قيمة المرتجع', (r as any).total);
      if (retLimit) { appAlert(retLimit.message); return false; }
      const refundLimit = paymentLimitViolation('المسترد', (r as any).refundAmount);
      if (refundLimit) { appAlert(refundLimit.message); return false; }
      if (!replacing) {
        const sig = (items: any[]) => (items || []).map((it: any) => `${it.productId}:${Number(it.quantity) || 0}:${Number(it.unitPrice) || 0}`).sort().join('|');
        const twin = liveReturns(cur.returns).find((x: any) =>
          String(x.customerId) === String(r.customerId)
          && String(x.date || '').slice(0, 10) === String(r.date || '').slice(0, 10)
          && String(x.invoiceId || '') === String(r.invoiceId || '')
          && sig(x.items) === sig(r.items as any[]));
        if (twin && !appConfirm(`⚠️ فيه مرتجع مطابق للعميل بنفس اليوم وبنفس الأصناف (قيمته ${twin.total}). لو ده نفس المرتجع إلغِ، ولو مرتجع حقيقي تاني كمّل.`)) return false;
      }
    }
    const priorForCost = invoice
      ? { ...(customerReturnLedgers(
          (cur.invoices || []).filter((i: any) => i.customerId === r.customerId),
          liveReturns(cur.returns).filter(ret => ret.customerId === r.customerId && ret.id !== replacing?.id),
          r.items[0]?.productId || '').get(String(invoice.id)) || {}) }
      : {};
    const costLedger: Record<string, number> = { ...priorForCost };
    if (invoice) {
      for (const pid of new Set(r.items.map((i: any) => i.productId))) {
        const led = customerReturnLedgers(
          (cur.invoices || []).filter((i: any) => i.customerId === r.customerId),
          liveReturns(cur.returns).filter(ret => ret.customerId === r.customerId && ret.id !== replacing?.id),
          pid).get(String(invoice.id)) || {};
        for (const [idx, q] of Object.entries(led)) costLedger[idx] = Math.max(Number(costLedger[idx]) || 0, Number(q) || 0);
      }
    }
    const costPartsByItem: ReturnCostPart[][] = [];
    // tip31: التحقق قبل الـ`map` — الرفض بيرجع من الدالة نفسها (`return false`)، مش من الكولباك.
    const priceByIndex: number[] = [];
    for (let i = 0; i < r.items.length; i++) {
      const priceRead = moneyAfterGuard(readUnitRate((r.items[i] as any).unitPrice), 'سعر الوحدة في المرتجع');
      if (!priceRead.ok) { appAlert(priceRead.message); return false; }
      priceByIndex[i] = roundRateValue(priceRead.value);
    }
    if (!invoice) {
      // سقف سعر غير المرتبط: أعلى سعر بيع للصنف عند العميل نفسه (زي PC-013 للمرتبط).
      for (let i = 0; i < r.items.length; i++) {
        const pid = r.items[i].productId;
        const maxSale = (cur.invoices || []).filter((inv: any) => inv.customerId === r.customerId && inv.dataDamaged !== true && String(inv.date || '').slice(0, 10) <= String(r.date || '').slice(0, 10))
          .flatMap((inv: any) => inv.items || []).filter((it: any) => String(it.productId) === String(pid))
          .reduce((mx: number, it: any) => Math.max(mx, Number(it.unitPrice) || 0), 0);
        if (maxSale > 0 && priceByIndex[i] > maxSale + 1e-9) {
          appAlert(`سعر الوحدة في المرتجع (${roundMoney(priceByIndex[i])}) أكبر من أعلى سعر بيع للصنف عند العميل (${roundMoney(maxSale)}). عدّل السعر.`);
          return false;
        }
      }
    }
    if (replacing) {
      // تعديل مرتجع سابق فوق مرتجعات لاحقة لنفس العميل والصنف يعيد توزيع المصدر
      // فيتكلف نفس السطر مرتين — يُرفض لحد ما يتعدّل الأحدث أولًا، بدل رقم غلط.
      const changed = JSON.stringify((replacing.items || []).map((i: any) => [i.productId, i.quantity, i.unitPrice]))
        !== JSON.stringify(r.items.map((i: any) => [i.productId, i.quantity, Number(i.unitPrice) || 0]));
      if (changed) {
        const later = liveReturns(cur.returns).filter((ret: any) => ret.customerId === r.customerId
          && ret.id !== replacing.id
          && (String(ret.date || '') > String(replacing.date || '')
            || (String(ret.date || '') === String(replacing.date || '') && String(ret.createdAt || '') > String(replacing.createdAt || '')))
          && (ret.items || []).some((it: any) => r.items.some((ri: any) => ri.productId === it.productId)));
        if (later.length > 0) {
          appAlert('فيه مرتجع أحدث لنفس العميل والصنف، وتعديل المرتجع ده هيغيّر توزيع تكلفة الأحدث. عدّل المرتجع الأحدث أولًا، أو سجّل تصحيحًا جديدًا.');
          return false;
        }
      }
    }
    // بنود نفس المرتجع غير المرتبط تستهلك من دفتر العميل تراكميًا، لا كل بند من الصفر.
    const sameReturnPrior: any[] = [];
    const pricedItems = r.items.map((item, itemIndex) => {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const unitPrice = priceByIndex[itemIndex];
      // M1/M2: أجزاء المرتجع من `consumedLayers` بهويتها، باتفاقية مسمّاة:
      // العجز أولًا، ثم المجهول، ثم المعروف بترتيب استهلاكه الأصلي — تراكميًا
      // عبر المرتجعات الجزئية بدفتر سطر الفاتورة. المتوسط (٧٠ من ٦٠/٨٠) مات.
      let parts: ReturnCostPart[] = [];
      let left = qty;
      if (invoice) {
        const alloc = allocateReturnCostParts(invoice.items as any[], costLedger, item.productId, unitPrice, qty, String(invoice.date || ''));
        parts = alloc.parts;
        left = Math.max(0, Math.round((qty - alloc.allocated) * 10000) / 10000);
      } else {
        // حكم المالك 2026-12-20: بلا ربط فاتورة، التكلفة من سطور بيع العميل نفسه
        // المسجلة (بيع 5×300 بتكلفة 100 ومرتجع 2 ⇒ الربح 600)، لا «غير معروف».
        const alloc = allocateCustomerReturnCostParts(
          (cur.invoices || []).filter((i: any) => i.customerId === r.customerId),
          [...liveReturns(cur.returns).filter((ret: any) => ret.customerId === r.customerId && ret.id !== replacing?.id), ...sameReturnPrior],
          item.productId, unitPrice, qty, String(r.date || '')
        );
        parts = alloc.parts;
        left = Math.max(0, Math.round((qty - alloc.allocated) * 10000) / 10000);
        sameReturnPrior.push({ invoiceId: '', date: r.date, items: [{ productId: item.productId, quantity: qty, unitPrice }] });
      }
      if (left > 1e-9) {
        // كمية بلا سطر فاتورة: تكلفتها مجهولة إلا لو البند نفسه جايب تكلفته معه
        const carried = (item as any).costAtSale;
        if (carried !== null && carried !== undefined && Number.isFinite(Number(carried)) && Number(carried) > 0 && (item as any).costUnknown !== true) {
          parts.push({ quantity: left, unitCost: Number(carried), estimated: (item as any).costEstimated === true, date: String(r.date || '') });
        } else {
          parts.push({ quantity: left, unitCost: null, unknown: true, layerCostUnknown: true, estimated: (item as any).costEstimated === true, date: String(r.date || '') });
        }
      }
      const unknownCost = parts.some((part) => part.unknown === true);
      const valuedParts = parts.filter((part) => part.unitCost !== null && part.unknown !== true);
      const costAtSale = valuedParts.length > 0
        ? roundRateValue(valuedParts.reduce((sum, part) => sum + part.quantity * (part.unitCost as number), 0) / (qty || 1))
        : 0;
      const estQtyTotal = parts.filter((part) => part.estimated || part.shortfall).reduce((x, part) => x + part.quantity, 0);
      const shortfallQty = parts.filter((part) => part.shortfall).reduce((x, part) => x + part.quantity, 0);
      costPartsByItem[itemIndex] = parts;
      const { returnCostParts: _oldParts, restoredLayers: _oldRestored, stockShortfall: _oldShort, shortfallQty: _oldShortQty, ...baseItem } = item as any;
      return {
        ...baseItem,
        unitPrice,
        total: roundMoney(unitPrice * qty),
        ...(estQtyTotal > 0.000001 ? { costEstimated: true, unknownQty: Math.round(estQtyTotal * 10000) / 10000 } : { costEstimated: undefined, unknownQty: undefined }),
        ...(shortfallQty > 0.000001 ? { shortfallQty: Math.round(shortfallQty * 10000) / 10000 } : {}),
        // دفتر الأجزاء على بند المرتجع نفسه: إعادة التخصيص والتقييم وسحب الأثر
        // عند التعديل بيقروا منه، فالاتفاقية واحدة في كل سطح.
        returnCostParts: parts,
        costAtSale,
        // tip25: الوسم على نفس تعريف القارئ — صفر ليس تكلفة معروفة حتى لو كل الأجزاء قرأت صفراً
        ...(unknownCost || parts.length === 0 || !(costAtSale > 0) ? { costUnknown: true } : { costUnknown: undefined })
      };
    });

    // PC-108 (قرار ١٤ ديسمبر): القرش اللي بيضيع في المرتجعات الجزئية. فاتورة ١٠٠ لـ٣ وحدات
    // (٣٣٫٣٣ للوحدة) + ٣ مرتجعات وحدة وحدة ⇒ ٩٩٫٩٩، فالعميل بيفضل مدين بقرش. القاعدة: المرتجع
    // اللي **بيكمّل** كمية سطر الفاتورة بياخد الباقي الفعلي (قيمة السطر − اللي رجع قبله)، مش
    // سعر الوحدة. التصحيح محدود بفروق التقريب (≤ ٥ قروش) عشان ما يغيّرش أي رقم مقصود.
    if (invoice && !(Number(invoice.discount) > 0)) {
      const priorReturnsForRound = liveReturns(cur.returns).filter(ret => ret.invoiceId === invoice.id && ret.id !== replacing?.id);
      const priorQtyByProduct = new Map<string, number>();
      const priorValueByProduct = new Map<string, number>();
      for (const pr of priorReturnsForRound) {
        for (const it of ((pr.items || []) as any[])) {
          const pid = String(it?.productId || '');
          if (!pid) continue;
          priorQtyByProduct.set(pid, (priorQtyByProduct.get(pid) || 0) + (Number(it?.quantity) || 0));
          priorValueByProduct.set(pid, (priorValueByProduct.get(pid) || 0) + (Number(it?.total) || 0));
        }
      }
      for (const item of pricedItems as any[]) {
        const pid = String(item?.productId || '');
        if (!pid) continue;
        const lines = ((invoice.items || []) as any[]).filter((l) => l && l.productId === pid);
        const lineQty = lines.reduce((x, l) => x + (Number(l?.quantity) || 0), 0);
        const lineValue = lines.reduce((x, l) => x + (Number(l?.total) || 0) - (Number(l?.discountSharePi) || 0) / 100, 0);
        if (!(lineQty > 0)) continue;
        const doneQty = (priorQtyByProduct.get(pid) || 0) + (Number(item?.quantity) || 0);
        if (doneQty < lineQty - 1e-9) continue;
        const target = roundMoney(lineValue - (priorValueByProduct.get(pid) || 0));
        const diff = roundMoney(target - (Number(item?.total) || 0));
        if (Math.abs(diff) > 0.0001 && Math.abs(diff) <= 0.05) item.total = target;
      }
    }

    // PC-013 (قرار المالك ١٥ ديسمبر — السقفين مع بعض): المرتجع كان بيتقبل بأي سعر بند،
    // فمرتجع ١×٢٠٠٠ على فاتورة ١٠٠ كان بيعدّي ويطلع كاش من الدرج. سقفان:
    //  (أ) سعر وحدة المرتجع ≤ أعلى سعر وحدة لنفس الصنف في الفاتورة الأصلية.
    //  (ب) المسترد نقداً ≤ المحصَّل فعلاً على الفاتورة.
    if (invoice) {
      for (const item of pricedItems as any[]) {
        const pid = String(item?.productId || '');
        if (!pid) continue;
        const lines = ((invoice.items || []) as any[]).filter((l) => l && String(l.productId) === pid);
        if (!lines.length) {
          appAlert(`الصنف «${item.productName || pid}» مش موجود في الفاتورة ${invoice.number} — المرتجع المرتبط ما يرجّعش صنف ما اتباعش فيها.`);
          return false;
        }
        const maxLinePrice = lines.reduce((mx: number, l: any) => Math.max(mx, toAmount(l?.unitPrice)), 0);
        if (!(maxLinePrice > 0) && Number(item.unitPrice) > 0) {
          appAlert(`الصنف «${item.productName || pid}» سعره في الفاتورة صفر — ما ينفعش يرجع بسعر ${item.unitPrice}.`);
          return false;
        }
        const maxUnit = lines.reduce((mx: number, l: any) => Math.max(mx, Number(l?.unitPrice) || 0), 0);
        if (maxUnit > 0 && Number(item.unitPrice) > maxUnit + 1e-9) {
          appAlert(
            `سعر الوحدة في المرتجع (${roundMoney(Number(item.unitPrice))}) أكبر من سعرها في الفاتورة (${roundMoney(maxUnit)}).\n`
            + `أقصى قيمة للسطر: ${roundMoney(maxUnit * (Number(item.quantity) || 0))} — عدّل السعر أو الكمية.`
          );
          return false;
        }
      }
    }
    const grossTotal = roundMoney(pricedItems.reduce((s, i) => s + i.total, 0));
    let netTotal = grossTotal;
    if (!invoice) {
      // خصم فاتورة المصدر يصل للمرتجع غير المرتبط: القيمة صافية بنسبة خصم سطر المصدر.
      let net = 0;
      pricedItems.forEach((item: any, itemIndex: number) => {
        const parts = costPartsByItem[itemIndex] || [];
        let accounted = 0;
        for (const part of parts) {
          const srcInv = part.invoiceId ? (cur.invoices || []).find((i: any) => String(i.id) === String(part.invoiceId)) : null;
          const line = srcInv && part.invoiceLineIndex !== undefined ? srcInv.items[part.invoiceLineIndex] : null;
          if (srcInv && line && Number(srcInv.discount) > 0 && Number(line.quantity) > 0) {
            const lineNetUnit = (Number(line.total) - (Number(line.discountSharePi) || 0) / 100) / Number(line.quantity);
            const ratio = Number(line.unitPrice) > 0 ? lineNetUnit / Number(line.unitPrice) : 1;
            net += part.quantity * item.unitPrice * Math.min(1, Math.max(0, ratio));
          } else {
            net += part.quantity * item.unitPrice;
          }
          accounted += part.quantity;
        }
        if (accounted < item.quantity - 1e-9) net += (item.quantity - accounted) * item.unitPrice;
      });
      netTotal = Math.max(0, roundMoney(net));
    }
    if (invoice && (invoice.items || []).length > 0) {
      const priorByLine: Record<string, number> = {};
      for (const pid of new Set(pricedItems.map((i: any) => i.productId))) {
        const led = customerReturnLedgers(
          (cur.invoices || []).filter((i: any) => i.customerId === r.customerId),
          liveReturns(cur.returns).filter(ret => ret.customerId === r.customerId && ret.id !== replacing?.id),
          pid).get(String(invoice.id)) || {};
        for (const [idx, q] of Object.entries(led)) priorByLine[idx] = Math.max(Number(priorByLine[idx]) || 0, Number(q) || 0);
      }
      const { netPi } = netReturnTotalForInvoice(invoice.items, Number(invoice.discount) || 0, pricedItems, priorByLine);
      netTotal = Math.max(0, Math.round(netPi) / 100);
    }
    // D8 (1.7.53): إجمالي/خصم مرسل لا يطابق المحسوب من المصدر كان بيُستبدل صامتًا
    // (سطور 100 وإجمالي 90 وخصم يدوي 10 ⇒ محفوظ 100 وخصم 0 ورصيد العميل نقص 100).
    // الخصم مشتق من فاتورة المصدر وحده؛ أي رقم مرسل مختلف يُرفض بالاسم والرقمين،
    // ما عدا اتفاقية المزامنة (الإجمالي الخام = مجموع السطور) وتعديل مرتجع قائم
    // بقيمه المخزَّنة نفسها — ده بيطلب تأكيدًا مسمّى قبل ما الرقم يتغيّر.
    {
      const computedDiscount = roundMoney(Math.max(0, grossTotal - netTotal));
      const sentDiscount = (r as any).discount;
      const sentTotal = (r as any).total;
      const discountDiffers = sentDiscount !== undefined && sentDiscount !== null
        && Number.isFinite(Number(sentDiscount))
        && Math.abs(roundMoney(Number(sentDiscount)) - computedDiscount) > 0.005;
      // إجمالي مرسل = مجموع سطوره المرسلة اتفاقية مزامنة/قرش (PC-108: آخر
      // مرتجع جزئي بيتصحح قرشًا في المتجر، والمرسل قبل التصحيح) — مش خصم يدوي.
      const sentLinesGross = roundMoney((r.items || []).reduce((sum: number, it: any) => sum + (Number(it?.total) || 0), 0));
      const totalDiffers = sentTotal !== undefined && sentTotal !== null
        && Number.isFinite(Number(sentTotal))
        && Math.abs(roundMoney(Number(sentTotal)) - netTotal) > 0.005
        && Math.abs(roundMoney(Number(sentTotal)) - grossTotal) > 0.005
        && Math.abs(roundMoney(Number(sentTotal)) - sentLinesGross) > 0.005;
      if (discountDiffers || totalDiffers) {
        const unchangedStored = !!replacing
          && Math.abs(roundMoney(Number(sentTotal)) - roundMoney(Number(replacing.total) || 0)) <= 0.005
          && (sentDiscount === undefined || sentDiscount === null
            || Math.abs(roundMoney(Number(sentDiscount)) - roundMoney(Number((replacing as any).discount) || 0)) <= 0.005);
        const detail = `المرسل: إجمالي ${sentTotal ?? '—'} وخصم ${sentDiscount ?? '—'} — المحسوب من فاتورة المصدر: سطور ${grossTotal} وخصم ${computedDiscount} وإجمالي ${netTotal}`;
        if (unchangedStored) {
          if (!appConfirm(`قيمة المرتجع هتتغيّر عن المخزَّن (${replacing!.total}) لأن حساب المصدر اتغيّر.\n${detail}\nأحفظ بالقيمة المحسوبة؟ إلغاء = لا كتابة.`)) return false;
        } else {
          appAlert(`إجمالي/خصم المرتجع المرسل لا يطابق المحسوب من فاتورة المصدر — لم يُحفظ المرتجع.\n${detail}\nالخصم بييجي من خصم فاتورة المصدر وحده؛ عدّل الكمية أو سعر الوحدة لو عايز قيمة مختلفة.`);
          return false;
        }
      }
    }
    if (!invoice) {
      const netBought = roundMoney(
        (cur.invoices || []).filter(i => i.customerId === r.customerId).reduce((x, i) => x + (Number(i.total) || 0), 0)
        - liveReturns(cur.returns).filter(x => x.customerId === r.customerId && x.id !== replacing?.id)
            .reduce((x, ret) => x + (Number(ret.total) || 0), 0));
      if (netTotal > netBought + 0.005) {
        if (!appConfirm(`قيمة المرتجع ${netTotal} أكبر من صافي مشتريات العميل المسجلة (${netBought}) — رصيده هيبقى دائن بالفرق. تحب تحفظ؟`)) return false;
      }
    }

    const refundVal = refundRead.value;
    // (ب) مفيش كاش بيطلع من الدرج لفلوس ما دخلتش: المسترد ≤ المحصَّل على الفاتورة.
    if (invoice && refundVal > 0) {
      // المحصَّل من التحصيلات المربوطة بالفاتورة (تعريف الورق نفسه)، مش حقل `paidAmount` —
      // الحقل ده مش موجود على الفاتورة، فكان بيقرا صفر ويرفض كل مرتجع نقدي حقيقي.
      const collectedInfo = collectedOnInvoice(invoice.id, (cur.collections || []) as any[]);
      const freeCollected = roundMoney((cur.collections || [])
        .filter((c: any) => c && String(c.customerId) === String(invoice.customerId) && !c.invoiceId)
        .reduce((sum: number, c: any) => sum + (Number(c.amount) || 0), 0));
      // XLSX33-1: التحصيل الحر تجميع واحد مشترك بين فواتير العميل كلها.
      // السقف القديم جمع الحر كله لكل فاتورة وخصم مرتجعاتها هي بس، فكاش
      // اتصرف من الحر على فاتورة تانية (أو مرتجع بلا فاتورة) كان بيتصرف
      // تاني هنا. التخصيص زمنيًا: كل رد نقدي سابق يستهلك محصَّل فاتورته
      // المربوط أولًا ثم الحر، والمتبقي هنا = مربوط الفاتورة الباقي + الحر الباقي.
      const linkedByInvoice = new Map<string, number>();
      for (const c of (cur.collections || []) as any[]) {
        if (!c || String(c.customerId) !== String(invoice.customerId) || !c.invoiceId) continue;
        const k = String(c.invoiceId);
        linkedByInvoice.set(k, roundMoney((linkedByInvoice.get(k) || 0) + (Number(c.amount) || 0)));
      }
      let freeRemaining = freeCollected;
      const priorReturnsChrono = [...(cur.returns || [])]
        .filter((ret: any) => ret && String(ret.customerId) === String(invoice.customerId) && ret.id !== replacing?.id)
        .sort((a: any, b: any) => String(a.date || '').localeCompare(String(b.date || ''))
          || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      let priorCashRefunds = 0;
      for (const ret of priorReturnsChrono) {
        let cash = isCancelledReturn(ret) ? cashKeptOf(ret) : (Number(ret.refundAmount) || 0);
        if (!(cash > 0)) continue;
        if (String(ret.invoiceId || '') === String(invoice.id)) priorCashRefunds = roundMoney(priorCashRefunds + cash);
        const invKey = String(ret.invoiceId || '');
        if (invKey) {
          const linkedLeft = Math.max(0, linkedByInvoice.get(invKey) || 0);
          const fromLinked = Math.min(linkedLeft, cash);
          linkedByInvoice.set(invKey, roundMoney(linkedLeft - fromLinked));
          cash = roundMoney(cash - fromLinked);
        }
        if (cash > 0) freeRemaining = roundMoney(freeRemaining - cash);
      }
      const linkedLeft = roundMoney(Math.max(0, linkedByInvoice.get(String(invoice.id)) || 0));
      const freeLeft = roundMoney(Math.max(0, freeRemaining));
      const remainingCash = roundMoney(linkedLeft + freeLeft);
      if (refundVal > remainingCash + 0.005) {
        appAlert(
          `المبلغ المسترد نقداً (${refundVal}) أكبر من النقدية المتبقية المتاحة للرد (${remainingCash}).\n`
          + `المتاح = المتبقي من تحصيلات الفاتورة المربوطة بها (${linkedLeft}) + المتبقي من التحصيلات الحرة غير المربوطة بفاتورة (${freeLeft}). `
          + 'التحصيلات الحرة مشتركة بين فواتير العميل كلها، فاللي اتصرف منها كاش على مرتجعات سابقة مش متاح تاني.\n'
          + `المحصَّل المربوط بالفاتورة ${roundMoney(collectedInfo.total)} والتحصيلات الحرة ${freeCollected}${priorCashRefunds > 0 ? `، واترجّع من الفاتورة دي كاش ${priorCashRefunds} قبل كده` : ''}.\n`
          + 'الفرق يتحوّل رصيداً دائناً للعميل — ما ينفعش يطلع كاش من الدرج.'
          + (collectedInfo.unreadable > 0
            ? `\nفيه ${collectedInfo.unreadable} تحصيل على الفاتورة مبلغه غير مقروء ومش داخل الحساب — راجعه من شاشة التحصيلات.`
            : '')
        );
        return false;
      }
    }
    // 1.7.56: غير المرتبط بنفس سقف المرتبط — كاش لا يخرج لفلوس لم تدخل.
    // فاتورة ٢٤٠٠ وتحصيلات العميل ٠ ومرتجع غير مرتبط ٣٠٠ بمسترد ٣٠٠ كان
    // يعدّي، بينما المرتبط بنفس الأرقام يُرفض. السقف: كل تحصيلات العميل
    // المقروءة الموجبة ناقص كاش مرتجعاته السابقة (الملغي: المحتجز فقط).
    if (!invoice && refundVal > 0) {
      let unreadableCols = 0;
      const collectedAll = roundMoney((cur.collections || [])
        .filter((c: any) => c && String(c.customerId) === String(r.customerId))
        .reduce((sum: number, c: any) => {
          const amt = toAmount(c.amount);
          if (!(amt > 0)) { unreadableCols += 1; return sum; }
          return sum + amt;
        }, 0));
      const priorCash = roundMoney((cur.returns || [])
        .filter((ret: any) => ret && String(ret.customerId) === String(r.customerId) && ret.id !== replacing?.id)
        .reduce((sum: number, ret: any) => sum
          + (isCancelledReturn(ret) ? cashKeptOf(ret) : Math.max(0, Number(ret.refundAmount) || 0)), 0));
      const remainingCash = roundMoney(collectedAll - priorCash);
      if (refundVal > remainingCash + 0.005) {
        appAlert(
          `المبلغ المسترد نقداً (${refundVal}) أكبر من المحصَّل المتبقي من العميل (${remainingCash}).\n`
          + `المحصَّل من العميل ${collectedAll}${priorCash > 0 ? `، واترجّع منه كاش ${priorCash} قبل كده` : ''}.\n`
          + 'الفرق يتحوّل رصيداً دائناً للعميل — ما ينفعش يطلع كاش من الدرج.'
          + (unreadableCols > 0 ? `\nفيه ${unreadableCols} تحصيل مبلغه غير مقروء أو غير موجب ومش داخل الحساب — راجعه من شاشة التحصيلات.` : '')
        );
        return false;
      }
    }
    if (refundVal > netTotal) {
      appAlert(`المبلغ المسترد نقداً (${refundVal}) لا يمكن أن يتجاوز صافي قيمة المرتجع (${netTotal})`);
      return false;
    }

    const totalCost = roundMoney(pricedItems.reduce((s, i) => s + (i.costAtSale || 0) * i.quantity, 0));

    let cashNotReturnedNext = replacing ? cashKeptOf(replacing) : 0;
    if (replacing && refundVal < (Number(replacing.refundAmount) || 0) - 0.005) {
      const diff = roundMoney((Number(replacing.refundAmount) || 0) - refundVal);
      const cashBack = appConfirm(`المسترد هيقل ${diff}. العميل رجّع الكاش ده للمحل؟\n«موافق» = رجّعه. «إلغاء» = الكاش لسه مع العميل وهيتسجل «كاش لم يُرَد».`);
      if (!cashBack) cashNotReturnedNext = roundMoney(cashNotReturnedNext + diff);
    }
    // M3: الكاش المحتجز سقفه المسترد **الأصلي** قبل التعديل، مش قيمة المرتجع الحالية
    // ناقص مسترده الحالي (مرتجع ٤٠٠ اتعدّل لـ٢٠٠ ومسترده ٢٠٠ والعميل محتجز ٢٠٠ كان
    // بيتمسح عند الحفظ). الستور بيكتب الوسم المطابق للعمود صراحةً — وهو السقف
    // الممرَّر لقاعدة البيانات والقارئ معًا — وبيشيل أي وسم قديم بمبلغ مختلف.
    const notesWithoutCashMarker = String((r as any).notes || '')
      .split('\n').filter((line) => !/^\[كاش لم يُرَد:/.test(line.trim())).join('\n').trim();
    const ret: Return = {
      ...r,
      notes: cashNotReturnedNext > 0
        ? [notesWithoutCashMarker, cashKeptMarker(cashNotReturnedNext)].filter(Boolean).join('\n')
        : notesWithoutCashMarker,
      ...(replacing && (replacing as any).cancelled ? { cancelled: true, cancelReason: (replacing as any).cancelReason, cancelledAt: (replacing as any).cancelledAt } : {}),
      ...(cashNotReturnedNext > 0 ? { cashNotReturned: cashNotReturnedNext } : { cashNotReturned: undefined }),
      refundAmount: refundVal,
      // M36: خصم المرتجع (مرتبط أو غير مرتبط) مختوم على المستند وسطوره بالقروش،
      // فالسطور − الخصم = الإجمالي على كل سطح.
      discount: roundMoney(Math.max(0, grossTotal - netTotal)),
      items: (() => {
        // Piastre-exact largest-remainder allocation: shares sum to discount exactly.
        const discountPi = Math.round(Math.max(0, grossTotal - netTotal) * 100);
        const grossPi = Math.round(grossTotal * 100);
        const rawShares = pricedItems.map((it: any) => grossPi > 0 ? (Math.round((Number(it.total) || 0) * 100) / grossPi) * discountPi : 0);
        const shares = rawShares.map((x) => Math.floor(x));
        let remainder = discountPi - shares.reduce((a, b) => a + b, 0);
        const order = rawShares.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac);
        for (let k = 0; remainder > 0 && order.length; k = (k + 1) % order.length) { shares[order[k].i] += 1; remainder -= 1; }
        return pricedItems.map((it: any, i: number) => ({ ...it, discountSharePi: shares[i] || 0 }));
      })(),
      total: netTotal,
      totalCost,
      // tip25: وسم المرتجع على تعريف القارئ نفسه، لا على الوسم وحده
      // tip25 (حكم المالك، 10 ديسمبر): تعريف واحد — الوسم يُقرأ من isLineCostUnknown نفسه، لا من
      // تعبير مضمّن ثانٍ. المضمّن كان يقرأ «٨٠٠» و«1,200» مجهولة بينما القارئ يقرأهما 800 و1200.
      ...(pricedItems.some((i: any) => isLineCostUnknown(i)) ? { costUnknown: true } : {}),
      id: replacing ? replacing.id : generateId(),
      createdAt: replacing ? replacing.createdAt : new Date().toISOString(),
      ...(replacing ? { updatedAt: new Date().toISOString() } : {})
    };

    let products = [...cur.products];
    let layers: InventoryLayer[] = [...(cur.inventoryLayers || [])];
    const newMovements: AppData['stockMovements'] = [];
    // PC-065 (قرار ١٤ ديسمبر): المرتجع بيرجع الكمية **للطبقة الأصلية اللي اتستهلكت منها** —
    // نفس التكلفة ونفس التاريخ. طبقة جديدة بتاريخ المرتجع بتخلي أي بيع بعد كده يستهلك الطبقة
    // الأحدث الأول، فتقل تكلفة المبيعات ويتضخّم الربح.
    // AGP-168 (قرار المالك ١٦ ديسمبر): **المستند المُرحَّل ما يتعدّلش.** سطر الفاتورة للقراءة بس،
    // والمرتجع بيسجّل أثره في صفوفه هو. الكود كان بيشتغل على مرجع مباشر لأجزاء الطبقات بتاعة
    // الفاتورة وينقّص منها، فسطر البيع نفسه كان بيتغيّر في القاعدة بعد أي مرتجع (٣ لـ٢).
    // دلوقتي: بنشتغل على **نسخة**، و«المُرتد فعلاً» بيتجمّع من صفوف المرتجعات المرتبطة بالفاتورة
    // (بدون المرتجع اللي بيتعدّل)، والمتاح لكل طبقة = المستهلك − المُرتد. المجموع ما يتجاوزش
    // المستهلك، وأي كمية مالهاش متاح بتتسجّل في طبقة المرتجع بدل ما تتخصم من مستند البيع.
    // M1: كل جزء غير عجز يرجع **بهويته**: نفس الطبقة/الاستلام/التاريخ/التكلفة.
    // لو الطبقة الأصلية لسه فيها باقي، الجزء بيندمج فيها (٤×٦٠ مش طبقة جديدة بتاريخ
    // المرتجع)؛ ولو اتستهلكت كلها، شريحة جديدة بنفس الهوية وتاريخها الأصلي، متاحة
    // من تاريخ المرتجع (`availableFrom`) فبيع قبل الرجوع ما يستهلكهاش.
    const restorePartLayer = (productId: string, part: ReturnCostPart) => {
      const take = Math.round((Number(part.quantity) || 0) * 10000) / 10000;
      const unitCost = Number(part.unitCost) || 0;
      const layerUnknown = part.layerCostUnknown === true;
      const receiptId = String(part.receiptId || '') || `ret-${ret.id}`;
      const date = String(part.date || '') || String((invoice && invoice.date) || r.date || '');
      const returnAvail = String(r.date || date).slice(0, 10);
      const idx = layers.findIndex((l) => l.productId === productId
        // U01 وجه الدمج: لا دمج في طبقة متاحة قبل تاريخ الرجوع — الكمية الراجعة
        // تُفصل بطبقة متاحة من تاريخ المرتجع، والباقي القديم يبقى متاحاً كما كان.
        && String((l as any).availableFrom || l.date || '').slice(0, 10) === returnAvail
        && ((part.layerId && String(l.id) === String(part.layerId))
          || (String(l.receiptId || '') === receiptId
            && String(l.date || '').slice(0, 10) === date.slice(0, 10)
            && Math.abs(Number(l.unitCost || 0) - unitCost) < 0.005)));
      let layerId = '';
      if (idx >= 0) {
        layerId = String(layers[idx].id);
        layers = layers.map((l, i) => (i === idx
          ? { ...l, quantity: Math.round((Number(l.quantity || 0) + take) * 10000) / 10000 }
          : l));
      } else {
        const maxSeq = layers.reduce((m, l) => Math.max(m, Number(l.seq) || 0), 0);
        layerId = part.layerId && !layers.some((l) => String(l.id) === String(part.layerId))
          ? String(part.layerId) : generateId();
        layers = [...layers, {
          id: layerId,
          productId,
          quantity: take,
          unitCost,
          ...(layerUnknown ? { costUnknown: true } : {}),
          receiptId,
          date,
          seq: Number.isFinite(Number(part.seq)) && part.seq !== undefined ? Number(part.seq) : maxSeq + 1,
          availableFrom: String(r.date || date),
          createdAt: new Date().toISOString()
        } as InventoryLayer];
      }
      return {
        productId, quantity: take, unitCost, receiptId, layerId, date,
        ...(part.seq !== undefined ? { seq: Number(part.seq) } : {}),
        ...(layerUnknown ? { costUnknown: true } : {})
      };
    };
    // تعديل (قرار ١٤ ديسمبر): سحب أثر المرتجع القديم بالظبط — الكمية من المخزون، طبقة المرتجع
    // نفسها (`ret-<id>`) بنفس تكلفتها، وأي جزء منها اتباع بيتسحب FIFO (زي مسار الإلغاء القديم)،
    // وحركات المخزون القديمة بتتشال عشان تتحل محلها حركات التعديل.
    // AGP-268 (قرار المالك ١٦ ديسمبر): «إلغاء المرتجع = رجوع كامل». المرتجع الملغي بيخرج من حساب
    // المخزون والطبقات والكاش — سحب أثره القديم بيحصل هنا، وتطبيق أي بند جديد **ما بيحصلش**.
    // قبل كده الإلغاء كان بيسحب الأثر القديم ويعيد تطبيق نفس البنود، فالكمية وقيمة الرف كانوا
    // بيفضلوا على حالهم بعد الإلغاء (٨ و٨٠٠) بينما إعادة البناء والأوراكل بيقولوا ١٠ و١٠٠٠.
    const cancelling = (r as any).cancelled === true;
    if (cancelling && !replacing) {
      appAlert('الإلغاء بيتم على مرتجع مسجَّل — مش على مستند جديد.');
      return false;
    }
    if (replacing) {
      const retReceiptId = `ret-${replacing.id}`;
      for (const oldItem of (replacing.items || [])) {
        const qty = Math.max(0, Number(oldItem.quantity) || 0);
        if (qty <= 0) continue;
        const product = products.find(p => p.id === oldItem.productId);
        const hasSavedParts = Array.isArray((oldItem as any).restoredLayers);
        const savedParts = hasSavedParts ? (oldItem as any).restoredLayers : [];
        // M2: جزء العجز ما رجّعش طبقة، فسحب أثره ما يلمسش طبقات تانية. السحب
        // بمقدار اللي رجع طبقة فعلًا بس؛ مرتجع قديم بلا دفتر بياخد المسار القديم.
        let rem = hasSavedParts
          ? Math.round(savedParts.reduce((x: number, part: any) => x + (Number(part.quantity) || 0), 0) * 10000) / 10000
          : qty;
        for (const part of savedParts) {
          if (rem <= 1e-9) break;
          const want = Math.min(rem, Number(part.quantity) || 0);
          if (!(want > 0)) continue;
          const cloned = layers.map(l => ({ ...l }));
          let left = want;
          const matches = (layer: any, mode: number) => {
            if (layer.productId !== oldItem.productId || !(layer.quantity > 0)) return false;
            const sameCost = Math.abs(Number(layer.unitCost || 0) - Number(part.unitCost || 0)) < 0.005;
            if (mode === 0) return !!part.layerId && String(layer.id) === String(part.layerId);
            if (mode === 1) return sameCost && String(layer.receiptId || '') === String(part.receiptId || '')
              && (!part.date || String(layer.date || '').slice(0, 10) === String(part.date).slice(0, 10));
            return sameCost && (String(layer.receiptId || '') === retReceiptId
              || String(layer.receiptId || '') === String(part.receiptId || ''));
          };
          for (let mode = 0; mode < 3 && left > 1e-9; mode++) {
            for (const layer of cloned) {
              if (left <= 1e-9) break;
              if (!matches(layer, mode)) continue;
              const take = Math.min(layer.quantity, left);
              layer.quantity -= take;
              left -= take;
            }
          }
          layers = cloned.filter(l => l.quantity > 0.00001);
          rem = Math.round((rem - (want - left)) * 10000) / 10000;
        }
        if (rem > 1e-9) {
          const cloned = layers.map(l => ({ ...l }));
          for (const layer of cloned) {
            if (rem <= 1e-9) break;
            if (layer.receiptId === retReceiptId && layer.productId === oldItem.productId && layer.quantity > 0) {
              const take = Math.min(layer.quantity, rem);
              layer.quantity -= take;
              rem -= take;
            }
          }
          layers = cloned.filter(l => l.quantity > 0.00001);
        }
        if (rem > 1e-9) {
          layers = consumeFifoLayers(layers, oldItem.productId, rem, product?.purchasePrice || 0).layers;
        }
        products = products.map(p =>
          p.id === oldItem.productId ? { ...p, currentStock: p.currentStock - qty } : p
        );
      }
    }

    for (const item of (cancelling ? [] : pricedItems)) {
      products = products.map(p =>
        p.id === item.productId
          ? { ...p, currentStock: p.currentStock + item.quantity }
          : p
      );
      // الطبقة الراجعة لكل جزء بهويته الأصلية (M1) — لا متوسط الصنف ولا سعر اليوم.
      const parts = costPartsByItem[pricedItems.indexOf(item)] || [];
      const restoredParts: any[] = [];
      for (const part of parts) {
        if (part.quantity <= 0) continue;
        // M2: وحدة العجز مكانتش في طبقة أصلًا — رجوعها بينقّص المخزون السالب
        // وبيصحح ربح البيع، لكن ما بيخلقش قيمة رف من العدم.
        if (part.shortfall) continue;
        restoredParts.push(restorePartLayer(item.productId, part));
      }
      (item as any).restoredLayers = restoredParts;
      // الهوية على المستند المحفوظ نفسه — حذف/تعديل لاحق يقرأها من السطر،
      // لا من نسخة التسعير المؤقتة (كانت تضيع فلا يجد الحذف طبقاته).
      const retItem = (ret.items as any[])[pricedItems.indexOf(item)];
      if (retItem) retItem.restoredLayers = restoredParts;
      newMovements.push({
        id: generateId(),
        productId: item.productId,
        productName: item.productName,
        type: 'return_in',
        quantity: item.quantity,
        reference: ret.id,
        date: r.date,
        notes: 'مرتجع بيع'
      });
    }

    const beforeText = replacing
      ? `قبل: ${replacing.date} | ${(replacing.items || []).map((i: any) => `${i.productName} ${i.quantity}`).join('، ')} | الصافي ${replacing.total} | المسترد ${replacing.refundAmount || 0}`
      : '';
    const afterText = `بعد: ${ret.date} | ${(ret.items || []).map((i: any) => `${i.productName} ${i.quantity}`).join('، ')} | الصافي ${ret.total} | المسترد ${ret.refundAmount || 0}`;
    const saved = await persist({
      ...cur,
      returns: replacing
        ? (cur.returns || []).map(x => (x.id === replacing.id ? ret : x))
        : [...cur.returns, ret],
      products,
      inventoryLayers: layers,
      stockMovements: [
        ...newMovements,
        ...(cur.stockMovements || []).filter(m => !(replacing && m.reference === replacing.id))
      ]
    }, {
      action: replacing ? 'update_return' : 'create',
      entity: 'return',
      entityId: ret.id,
      details: replacing
        ? `تعديل مرتجع | العميل: ${replacing.customerName} ← ${ret.customerName} | ${beforeText} | ${afterText}`
        : `العميل: ${ret.customerName} | الصافي: ${ret.total}`
    });

    if (!saved.ok) return false;

    return true;
  };




  /**
   * تعديل مرتجع قائم (قرار المالك ١٤ ديسمبر) — بديل «إلغاء المرتجع» اللي اتشال نهائياً.
   * نفس مسار الإنشاء: التحقق والسقوف والتسعير وتكلفة FIFO وتوزيع الخصم كلهم يعدّوا، وبعدين
   * أثر المرتجع القديم بيتسحب (كمية/طبقة/حركة) والجديد بيتطبق — فالفرق هو اللي بيتحرك.
   * سطر التدقيق بيحمل قبل/بعد (التاريخ والبنود والصافي والمسترد) عشان مين ومتى وإيه اللي اتغيّر.
   */
  const updateReturn = async (
    id: string,
    r: Omit<Return, 'id' | 'createdAt' | 'totalCost'>,
    raws?: ReturnInputRaws
  ): Promise<boolean> => addReturn(r, raws, { replaceId: id });

  /**
   * حذف مرتجع عميل — قرار المالك 2026-12-29 (ينسخ منع 13/14 ديسمبر):
   * الحذف يعكس أثر المرتجع بالضبط: الكمية من المخزون، والطبقات الراجعة بهويتها
   * (`restoredLayers`)، وحركات المخزون، ورصيد العميل/المتبقي على الفاتورة/الربح
   * (كلها مشتقة من المرتجعات السارية فتنعكس بحذف المستند)، والمسترد النقدي يرجع
   * لرصيد العميل لأنه لم يعد مستردًا. سطر التدقيق يحمل قبل/بعد بالمبالغ.
   * يُرفض الحذف مسمّى لو البضاعة الراجعة اتباعت تاني (الطبقة الراجعة ناقصة) —
   * ساعتها التعديل أو تصحيح مسمّى هو المسار، لا حذف يخلق مخزونًا سالبًا صامتًا.
   * المرتجع الملغي القديم: أثره انعكس وقت الإلغاء، فحذفه إزالة سجل فقط بلا عكس
   * ثانٍ — إلا لو عليه كاش لم يُرَد (مديونية قائمة) فيُرفض حتى لا تختفي المديونية.
   */
  const deleteReturn = async (id: string): Promise<boolean> => {
    const cur = dataRef.current;
    const ret = (cur.returns || []).find(r => r.id === id);
    if (!ret) { appAlert('المرتجع المطلوب حذفه غير موجود — أعد تحميل الشاشة.'); return false; }
    const total = roundMoney(Number(ret.total) || 0);
    const refund = roundMoney(Math.max(0, Number(ret.refundAmount) || 0));
    const itemsText = (ret.items || []).map((i: any) => `${i.productName}×${Number(i.quantity) || 0}`).join('، ') || '—';
    const beforeText = `قبل: ${ret.date} | ${itemsText} | الصافي ${total} | المسترد ${refund}`;
    if (isCancelledReturn(ret)) {
      const kept = cashKeptOf(ret);
      if (kept > 0.005) {
        appAlert(`مش ممكن حذف المرتجع الملغي ده: عليه كاش لم يُرَد ${kept} لسه مديونية على العميل «${ret.customerName}» — حذف السجل هيمسح المديونية.\n`
          + 'سجّل تحصيل الكاش أو صحّحه الأول، وبعدها احذف السجل.');
        return false;
      }
      if (!appConfirm(`حذف سجل المرتجع الملغي للعميل «${ret.customerName}» بتاريخ ${ret.date} وقيمته ${total}؟\nأثره المحاسبي انعكس وقت الإلغاء، فالحذف هنا إزالة سجل فقط — المخزون والرصيد مش هيتغيّروا، وبيتسجل في التدقيق. هل أنت متأكد؟`)) return false;
      const savedCancelled = await persist({
        ...cur,
        returns: (cur.returns || []).filter(r => r.id !== id),
        stockMovements: (cur.stockMovements || []).filter(m => m.reference !== id)
      }, {
        action: 'delete_return', entity: 'return', entityId: id,
        details: `حذف سجل مرتجع ملغي (بلا عكس ثانٍ) | العميل: ${ret.customerName} | ${beforeText} | بعد: محذوف — الصافي 0 | المسترد 0`
      });
      return savedCancelled.ok === true;
    }
    const keptLive = cashKeptOf(ret);
    if (keptLive > 0.005) {
      appAlert(`مش ممكن حذف المرتجع ده: عليه كاش لم يُرَد ${keptLive} لسه مديونية على العميل «${ret.customerName}» — حذف المستند هيمسح المديونية.\n`
        + 'سجّل تحصيل الكاش أو صحّحه من «تعديل المرتجع» الأول، وبعدها احذف.');
      return false;
    }
    // مرتجع أحدث لنفس العميل والصنف تكلفته متوزعة بعد ده — حذفه يعيد توزيعها صامتًا.
    const later = liveReturns(cur.returns).filter((x: any) => x.customerId === ret.customerId && x.id !== ret.id
      && (String(x.date || '') > String(ret.date || '')
        || (String(x.date || '') === String(ret.date || '') && String(x.createdAt || '') > String(ret.createdAt || '')))
      && (x.items || []).some((it: any) => (ret.items || []).some((ri: any) => ri.productId === it.productId)));
    if (later.length > 0) {
      appAlert('فيه مرتجع أحدث لنفس العميل والصنف، وحذف المرتجع ده هيغيّر توزيع تكلفة الأحدث. احذف أو عدّل المرتجع الأحدث أولًا.');
      return false;
    }
    // فحص البضاعة الراجعة قبل أي تأكيد: المتاح في الطبقات الراجعة بهويتها.
    // جزء العجز (shortfall) ما رجّعش طبقة أصلًا فمش داخل الفحص ولا السحب.
    let layers: InventoryLayer[] = (cur.inventoryLayers || []).map(l => ({ ...l }));
    const retReceiptId = `ret-${ret.id}`;
    const shortages: string[] = [];
    const stockNeedByProduct: Record<string, number> = {};
    for (const item of (ret.items || [])) {
      const qty = Math.max(0, Number(item.quantity) || 0);
      if (qty <= 0) continue;
      const hasSavedParts = Array.isArray((item as any).restoredLayers);
      // مرتجع محفوظ قبل 1.7.61 بلا restoredLayers على السطر: أجزاء التكلفة
      // تحمل نفس الهوية (طبقة/استلام/تاريخ/تكلفة) عدا العجز فلا طبقة له.
      const costParts = Array.isArray((item as any).returnCostParts)
        ? (item as any).returnCostParts.filter((part: any) => !part.shortfall) : null;
      const savedParts = hasSavedParts ? (item as any).restoredLayers : (costParts || []);
      const hasParts = hasSavedParts || costParts !== null;
      const need = hasParts
        ? Math.round(savedParts.reduce((x: number, part: any) => x + (Number(part.quantity) || 0), 0) * 10000) / 10000
        : qty;
      if (need <= 1e-9) continue;
      stockNeedByProduct[item.productId] = (stockNeedByProduct[item.productId] || 0) + need;
      const prodNow = cur.products.find(x => x.id === item.productId);
      if (prodNow && Number(prodNow.currentStock) + 1e-9 < stockNeedByProduct[item.productId]) {
        shortages.push(`«${item.productName}»: المخزون الحالي ${prodNow.currentStock} أقل من البضاعة الراجعة ${stockNeedByProduct[item.productId]} — اتباعت تاني أو خرجت من المخزون`);
      }
      let rem = need;
      const takeFrom = (matches: (layer: any) => boolean) => {
        for (const layer of layers) {
          if (rem <= 1e-9) break;
          if (!matches(layer) || !(Number(layer.quantity) > 0)) continue;
          const take = Math.min(Number(layer.quantity), rem);
          layer.quantity = Math.round((Number(layer.quantity) - take) * 10000) / 10000;
          rem = Math.round((rem - take) * 10000) / 10000;
        }
      };
      if (hasParts) {
        for (const part of savedParts) {
          const want = Math.min(rem, Number(part.quantity) || 0);
          if (!(want > 0)) continue;
          const beforeRem = rem;
          rem = want;
          const sameCost = (layer: any) => Math.abs(Number(layer.unitCost || 0) - Number(part.unitCost || 0)) < 0.005;
          const retAvail = String(ret.date || '').slice(0, 10);
          const isReturnedSlice = (layer: any) => String(layer.availableFrom || '').slice(0, 10) === retAvail;
          takeFrom((layer: any) => layer.productId === item.productId && isReturnedSlice(layer) && sameCost(layer)
            && ((!!part.layerId && String(layer.id) === String(part.layerId))
              || (String(layer.receiptId || '') === String(part.receiptId || '')
                && (!part.date || String(layer.date || '').slice(0, 10) === String(part.date).slice(0, 10)))));
          if (rem > 1e-9) takeFrom((layer: any) => layer.productId === item.productId && !!part.layerId && String(layer.id) === String(part.layerId));
          if (rem > 1e-9) takeFrom((layer: any) => layer.productId === item.productId && sameCost(layer)
            && String(layer.receiptId || '') === String(part.receiptId || '')
            && (!part.date || String(layer.date || '').slice(0, 10) === String(part.date).slice(0, 10)));
          if (rem > 1e-9) takeFrom((layer: any) => layer.productId === item.productId && sameCost(layer)
            && (String(layer.receiptId || '') === retReceiptId || String(layer.receiptId || '') === String(part.receiptId || '')));
          rem = Math.round((beforeRem - (want - rem)) * 10000) / 10000;
        }
      } else {
        // مرتجع قديم بلا دفتر طبقات: طبقة المرتجع نفسها هي الهوية الوحيدة المعروفة.
        takeFrom((layer: any) => layer.productId === item.productId && String(layer.receiptId || '') === retReceiptId);
      }
      if (rem > 1e-9) {
        shortages.push(`«${item.productName}»: رجع ${need} والمتاح من بضاعته الراجعة ${Math.round((need - rem) * 10000) / 10000} — الناقص ${rem} اتباع تاني أو خرج من المخزون`);
      }
      layers = layers.filter(l => Number(l.quantity) > 0.00001);
    }
    if (shortages.length > 0) {
      appAlert('مش ممكن حذف المرتجع: البضاعة الراجعة مش كلها موجودة في المخزون.\n' + shortages.join('\n')
        + '\nالحذف هيعمل مخزون سالب أو يخصم من بضاعة تانية. عدّل المرتجع من «تعديل المرتجع» أو سجّل تصحيحًا مسمّى بدل الحذف.');
      return false;
    }
    if (!appConfirm(`حذف مرتجع العميل «${ret.customerName}» بتاريخ ${ret.date} وقيمته ${total}${refund > 0 ? ` (مسترد نقدي ${refund})` : ''}؟\nالكمية هتتخصم من المخزون ورصيد العميل هيرجع زي قبل المرتجع${refund > 0 ? ` — بشرط إن المسترد النقدي ${refund} رجع للمحل فعلًا؛ لو الكاش لسه مع العميل إلغِ وعدّل المرتجع بدل الحذف عشان يتسجل «كاش لم يُرَد»` : ''}. الحذف بيتسجل في التدقيق بقبل/بعد. هل أنت متأكد؟`)) return false;
    let products = [...cur.products];
    for (const item of (ret.items || [])) {
      const qty = Math.max(0, Number(item.quantity) || 0);
      if (qty <= 0) continue;
      products = products.map(p => p.id === item.productId
        ? { ...p, currentStock: Math.round((Number(p.currentStock) - qty) * 10000) / 10000 } : p);
    }
    const saved = await persist({
      ...cur,
      returns: (cur.returns || []).filter(r => r.id !== id),
      products,
      inventoryLayers: layers,
      stockMovements: (cur.stockMovements || []).filter(m => m.reference !== id)
    }, {
      action: 'delete_return', entity: 'return', entityId: id,
      details: `حذف مرتجع | العميل: ${ret.customerName} | ${beforeText} | بعد: محذوف — الصافي 0 | المسترد 0${refund > 0 ? ' (المسترد رجع للمحل بتأكيد الحذف)' : ''}`
    });
    return saved.ok === true;
  };

  // استلام بضاعة + طبقات FIFO + مبلغ مسدد اختياري
  /**
   * tip25 (خطوة 3): نص قيمة مستند استلام لسجل التدقيق — القيمة المشتقة من التعريف الواحد،
   * والمخزَّن مكتوب صريحاً لو كان مختلفاً (أو مجهولاً). سجل التدقيق ما بيكتبش رقماً العمود بيكدبه.
   */
  const receiptValueText = (rec: StockReceipt): string => {
    const derived = getStockReceiptValue(rec, dataRef.current.products || []);
    const stored = rec.totalValue;
    if (derived === null) return stored === null || stored === undefined ? 'غير مقروء' : `${stored} (سطور المستند بلا تكلفة — القيمة غير مقروءة)`;
    if (stored === null || stored === undefined) return `${derived} (المخزَّن غير مقروء)`;
    if (Math.abs(Number(stored) - derived) > 0.004) return `${derived} (المخزَّن ${stored})`;
    return String(derived);
  };

  /**
   * AG-P2-M70 (تقرير ١٢ ديسمبر): تأكيد صريح لتكلفة استلام = **صفر**. بيرجع false لو المحل ما أكّدش.
   * الرسالة بتسمّي الأسطر وبنتيجة الصفر على الربح: الصفر مش تكلفة معروفة، فالربح على بيع البضاعة
   * دي هيتعامل «غير معروف» لحد ما تتسجّل تكلفة حقيقية. مافيش رقم بيتغيّر: الصفر بيفضل صفر.
   */
  const confirmZeroReceiptCost = (items: any[]): boolean => {
    const zeroLines = (items || []).filter(it => {
      const r = readUnitRate(it?.unitCost);
      return r.ok && r.value !== null && Number(r.value) === 0;
    });
    if (zeroLines.length === 0) return true;
    const names = zeroLines.map((it, i) => String(it?.productName || '').trim() || `بند ${i + 1}`);
    const shown = names.slice(0, 5).join(' · ') + (names.length > 5 ? ' …' : '');
    return appConfirm(
      `تكلفة ${zeroLines.length} سطر صفر: ${shown}.\n`
      + 'البضاعة هتتخزن بتكلفة صفر صريحة معروفة (هدية/مجانية)، والربح على بيعها هيتحسب كاملاً بتكلفة صفر.\n'
      + 'لو البضاعة مجانية فعلاً كمّل، وإلا اكتب التكلفة الحقيقية.'
    );
  };

  const addStockReceipt = async (s: Omit<StockReceipt, 'id' | 'createdAt' | 'totalValue'>): Promise<boolean> => {
    // تسوية العجز وإعادة تخصيص الاستلام الرجعي تقرآن بنود كل الفواتير.
    if (!await ensureItemsOrRefuse()) return false;
    // ١٢ ديسمبر (قارئ F): تاريخ مطلوب — الحفظ بلا تاريخ كان بيكتب يوم UTC صامتاً.
    const dateCheck = checkDocumentDate(s.date, 'تاريخ الاستلام');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
    const futureWarn = futureDateWarning(s.date, 'تاريخ الاستلام');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    // AG-P2-A: نفس حارس كل المسارات — تكلفة الوحدة تُقرأ معدَّلاً قبل أي تحويل،
    // و«1.500» لا تصير 1.50 بصمت (كانت هنا Number() تسبق الحارس فلا يراه أحد).
    if (guardUnitRates(
      (((s as any).items || []) as any[]).flatMap((it: any, i: number) => [{ label: `تكلفة بند ${it.productName || i + 1}`, raw: it.unitCost }])
    )) return false;
    if (guardAmbiguousMoney([{ label: 'المدفوع', raw: (s as any).paidAmount }])) return false;
    const emptyReceiptCost = (((s as any).items || []) as any[]).findIndex((it) => isEmptyMoney(it.unitCost));
    if (emptyReceiptCost >= 0) {
      appAlert(`تكلفة وحدة «${((s as any).items || [])[emptyReceiptCost].productName || emptyReceiptCost + 1}» مطلوبة — اكتب 0 إذا كانت مجاناً. الفراغ لا يُحفظ صفراً.`);
      return false;
    }
    // AG-P2-M70 (تقرير ١٢ ديسمبر): الصفر في تكلفة الاستلام مش رقم مقاس — إما بضاعة مجانية فعلاً،
    // وإما خانة ما اتكتبتش. الكتابة بتطلب تأكيداً صريحاً **بيسمّي** البند وأثره على الربح:
    // الصفر مش تكلفة معروفة، فالربح على بيع البضاعة دي هيتعامل «غير معروف». بلا تأكيد ما فيش حفظ.
    if (!confirmZeroReceiptCost(((s as any).items || []) as any[])) return false;
    const cur = dataRef.current;
    // استلام بلا مندوب (مورد مباشر) مسموح إنشاءً؛ بمبلغ مسدد يترفض (الدفعة لازم تروح لمندوب)،
    // ومندوب مكتوب غير موجود يترفض بالاسم.
    if (String(s.representativeId || '').trim()) {
      if (!cur.representatives.some(r => r.id === s.representativeId)) { appAlert('المندوب غير موجود — لم يُحفظ الاستلام.'); return false; }
    } else if (Number((s as any).paidAmount) > 0) {
      appAlert('استلام بلا مندوب لا يقبل مبلغاً مسدداً — اختر المندوب أو صفّر المسدد. لم يُحفظ الاستلام.'); return false;
    }
    for (const it of s.items) {
      if (!cur.products.some(p => p.id === it.productId)) { appAlert('صنف غير موجود في الاستلام — لم يُحفظ.'); return false; }
      if (!(Number(it.quantity) > 0)) { appAlert('كمية الاستلام يجب أن تكون أكبر من صفر — لم يُحفظ.'); return false; }
    }
    // tip31: التحقق قبل الـ`map` — الرفض بيرجع من الدالة، مش من الكولباك.
    const costByItemIndex: number[] = [];
    for (let i = 0; i < s.items.length; i++) {
      const costRead = moneyAfterGuard(readUnitRate((s.items[i] as any).unitCost), 'تكلفة الوحدة');
      if (!costRead.ok) { appAlert(costRead.message); return false; }
      costByItemIndex[i] = roundRateValue(Math.max(0, costRead.value));
    }
    const itemsWithCost = s.items.map((item, itemIndex) => {
      const unitCost = costByItemIndex[itemIndex];
      // AG-P2-06: سعر الصنف قبل هذا الاستلام — حتى يعود إليه إذا حُذف الاستلام
      const before = cur.products.find(p => p.id === item.productId);
      return {
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        unitCost,
        // نص مخزَّن غير مقروء (صنف قديم «1,250») ⇒ مجهول، مش صفر ومش رمي: السطر بيتحفظ،
        // والسعر القديم ما بيرجعش لو اتحذف الاستلام — أحسن من صفر معلوم.
        previousPurchasePrice: (() => {
          if (!before) return undefined;
          const r = readUnitRate((before as any).purchasePrice);
          return r.ok && r.value !== null ? roundRateValue(Number(r.value)) : undefined;
        })()
      };
    });
    const totalValue = roundMoney(itemsWithCost.reduce((sum, i) => sum + roundMoney(i.quantity * i.unitCost), 0));
    // PDF16 (٤): سقوف الاستلام زي البيع — كمية/تكلفة/قيمة سطر/إجمالي.
    {
      const receiptLimit = stockDocumentLimitViolation({ items: itemsWithCost, totalValue }, 'فاتورة الاستلام');
      if (receiptLimit) { appAlert(receiptLimit.message); return false; }
      const paidLimit = paymentLimitViolation('المبلغ المسدد في الاستلام', (s as any).paidAmount);
      if (paidLimit) { appAlert(paidLimit.message); return false; }
    }
    // ١٥ ديسمبر (مقاس المراجع): استلام بـ`unitCost: 0` كان بيتخزن **بلا وسم** — القارئ يقول
    // «غير معروف» والسطر يطبع صفراً، يعني قارئين لحقل واحد بقاعدتين. الصفر = غير معروف (C-14)،
    // والوسم بيتحفظ على المستند وعلى السطر وقت الحفظ، مش يتستنتج وقت القراءة.
    // متوسط ١٤: الصفر المؤكد فوق هدية معروفة، لا مجهولة.
    const zeroCostLines: any[] = [];
    const paidRead = moneyAfterGuard(readMoney((s as any).paidAmount), 'المدفوع');
    if (!paidRead.ok) { appAlert(paidRead.message); return false; }
    const paidAmount = Math.max(0, paidRead.value);
    const overpaidExcess = paidAmount > totalValue + 0.005 ? roundMoney(paidAmount - totalValue) : 0;
    if (overpaidExcess > 0) {
      if (!appConfirm(`المدفوع ${paidAmount} أكبر من إجمالي الاستلام ${totalValue} — الزيادة ${overpaidExcess} هتبقى للمندوب عندك. تحب تحفظ؟`)) return false;
    }
    const receipt: StockReceipt = {
      ...s,
      items: itemsWithCost.map((i: any) => (Number(i.unitCost) === 0
        ? { ...i, costKnownZero: true, costUnknown: false } : i)),
      totalValue,
      paidAmount,
      id: generateId(),
      createdAt: new Date().toISOString(),
      ...(zeroCostLines.length ? { costUnknown: true, unknownLines: zeroCostLines.length } : {})
    };

    let products = [...cur.products];
    let layers = [...(cur.inventoryLayers || [])];
    let payments = [...(cur.payments || [])];
    const newMovements: AppData['stockMovements'] = [];

    // M-74: السعر من أحدث استلام بالتاريخ — استلام مضاف بتاريخ قديم ما بيغيّرش السعر الحالي.
    const receiptsAfterAdd = [...(cur.stockReceipts || []), receipt];
    const untaggedDeficitLeft: Record<string, number> = {};
    for (const item of itemsWithCost) {
      const latestCost = latestReceiptUnitCost(receiptsAfterAdd, item.productId);
      products = products.map(p =>
        p.id === item.productId
          ? {
              ...p,
              currentStock: p.currentStock + item.quantity,
              // AG-P2-M4: استلام بتكلفة 0 لا يمحو تكلفة معروفة — الصفر «لم تُكتب» لا «مجاناً».
              purchasePrice: latestCost !== undefined ? latestCost : p.purchasePrice // آخر سعر شراء للعرض
            }
          : p
      );
      // PC-070 (مقاس المدقق ١٤ ديسمبر): رصيد سالب −٤ ثم استلام ٦ كان بيسجّل طبقة ٦ والمخزون ٢ —
      // الوحدات اللي كانت «سالب» مش بضاعة جديدة على الرف، فهي مش طبقة. التسوية اللي تحت (PC-020)
      // بتغطي السالب **الموسوم** على فاتورة (`stockShortfall`)، ودي بتفضل زي ما هي. السالب اللي
      // **مش موسوم** على أي فاتورة ماله مستند، فالطبقة بتتسجل بالباقي بعد سدّه — مش بتخمين: الرصيد
      // نفسه هو الدليل. لو السالب كله موسوم ⇒ `untagged` = ٠ ⇒ الطبقة كاملة زي الأول (PC-020).
      const stockBefore = Number(((cur.products || []).find(p => p.id === item.productId) as any)?.currentStock ?? 0);
      const deficitBefore = Math.max(0, -stockBefore);
      const taggedShortfall = (cur.invoices || []).reduce((sumInv, inv) => sumInv
        + (inv.items || []).filter(it => it.productId === item.productId)
          .reduce((sumLine, it) => sumLine + Math.max(0, Number((it as any).stockShortfall) || 0), 0), 0);
      if (untaggedDeficitLeft[item.productId] === undefined) {
        untaggedDeficitLeft[item.productId] = Math.round(Math.max(0, deficitBefore - taggedShortfall) * 10000) / 10000;
      }
      const untaggedDeficit = Math.min(untaggedDeficitLeft[item.productId], Number(item.quantity) || 0);
      untaggedDeficitLeft[item.productId] = Math.round((untaggedDeficitLeft[item.productId] - untaggedDeficit) * 10000) / 10000;
      const layerQty = Math.max(0, Math.round((Number(item.quantity) - untaggedDeficit) * 10000) / 10000);
      // ١٥ ديسمبر (X-02، مقاس على الهاتف والكمبيوتر): الطبقة كانت بتتسجل `5@0` — التكلفة المجهولة
      // بتتخزن صفراً معروفاً، فأي بيع بيستهلكها بياخد تكلفة صفر والربح يطلع مبالغ فيه. الوسم بيتحفظ
      // على الطبقة زي ما بيتحفظ على سطر الاستلام، من نفس الحقيقة (unitCost = 0 ⇒ غير معروفة، C-14).
      const lineCostUnknown = (item as any).costUnknown === true;
      layers = pushInventoryLayer(layers, item.productId, layerQty, item.unitCost, receipt.id, s.date, lineCostUnknown, Number(item.unitCost) === 0);
      newMovements.push({
        id: generateId(),
        productId: item.productId,
        productName: item.productName,
        type: 'in',
        quantity: item.quantity,
        reference: receipt.id,
        date: s.date,
        notes: 'شراء/استلام من مندوب'
      });
    }

    // دفعة مربوطة بنفس الفاتورة عبر stockReceiptId إن وُجد مبلغ مسدد
    if (paidAmount > 0) {
      payments.push({
        id: generateId(),
        representativeId: s.representativeId,
        representativeName: s.representativeName,
        amount: paidAmount,
        stockReceiptId: receipt.id,
        date: s.date,
        // بند عرض (مقاس ١٤ ديسمبر): الملاحظة كانت بتطبع UUID الإيصال الداخلي على كشف المندوب
        // («سداد مع فاتورة استلام 8f3c…») — معرّف ما يشوفهوش المستخدم في أي شاشة. المرجع بقى
        // رقم الاستلام، وإلا التاريخ + المورد. الربط الفعلي بالـ`stockReceiptId` فوق.
        notes: 'سداد مع فاتورة استلام ' + (String((receipt as any).number || (receipt as any).receiptNumber || '').trim()
          || `${String(s.date || '').trim()} — ${String((s as any).supplierCompany || (s as any).representativeName || 'مورد').trim()}`),
        createdAt: new Date().toISOString()
      });
    }

    // «الاستلام بتاريخ أقدم بيسدّد العجز» (مقاس ١٤ ديسمبر): بيع من صفر سجّل `stockShortfall` على
    // سطر الفاتورة، والرصيد بقى −١. لما الاستلام يوصل بتاريخه الحقيقي (أقدم)، الطبقات بتبقى ٦
    // والرصيد ٥ — فالتقييم من الطبقات يقول ٦٦٠ وإعادة البناء ٥٥٠، وتلات شاشات بتختلف.
    // التسوية: الوحدة اللي كانت «عجز» بتتحوّل لاستهلاك عادي من الطبقة الجديدة (بتتخصم من الأقدم)،
    // والوسم على الفاتورة بيتقفل. بتتم **بمقدار العجز المسجَّل بس** — مش أي فرق بين الطبقات والرصيد،
    // عشان ما ناكلش طبقة استلام حقيقية (اللي كان بيكسر تعديل الاستلام).
    let settledInvoices = cur.invoices;
    // تسوية العجز مع استلام مستقبلي كمان (PC-020: بكرة بيسدّد عجز النهارده).
    for (const item of (receipt.items || [])) {
      // PC-020 (مقاس المدقق ١٤ ديسمبر): الاستلام بيسدّد العجز **في كل الحالات** — بتاريخ أقدم،
      // وفي نفس يوم البيع، وبعده. كان الشرط `s.date < inv.date` بيسيب استلام نفس اليوم/بعده
      // بيسدّد الرصيد بس ويسيب طبقة شبحية (الرف ٥ · المخزون ٠ · الأوراكل ٠) وسطر البيع مجهول.
      // الفرق إن الوحدة كانت «عجز» فبقت استهلاكاً عادياً من الطبقة الجديدة، والوسم بيتقفل.
      // الاستثناء الوحيد: فاتورة مستقبلية (تاريخها بعد النهارده) — مش بند من الواقع الحالي.
      const todayForSettle = todayLocalDate();
      const outstanding = (settledInvoices || [])
        .filter(inv => (inv.items || []).some(it => it.productId === item.productId && Number((it as any).stockShortfall || 0) > 0))
        .filter(inv => !String(inv.date || '') || String(inv.date) <= todayForSettle)
        .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
      let owed = outstanding.reduce((sum, inv) => sum
        + (inv.items || []).filter(it => it.productId === item.productId).reduce((x, it) => x + Number((it as any).stockShortfall || 0), 0), 0);
      if (!(owed > 0.000001)) continue;
      const layerQty = layers.filter(l => l.productId === item.productId).reduce((x, l) => x + (Number(l.quantity) || 0), 0);
      const stockNow = Number(products.find(p => p.id === item.productId)?.currentStock ?? 0);
      const excess = Math.round((layerQty - Math.max(0, stockNow)) * 10000) / 10000;
      const settleQty = Math.min(owed, Math.max(0, excess));
      if (!(settleQty > 0.000001)) continue;
      const settleRes = consumeFifoLayers(layers, item.productId, settleQty, 0);
      layers = settleRes.layers;
      // 1.7.56: الجزء المسدد يدخل consumedLayers بهويته (٥×١٠٠+٣×١٢٠=٨٦٠)،
      // لا قفل وسم فقط يترك ٣ مجهولة في splitLineCostParts.
      const eligible = new Set(outstanding.map(o => String(o.id)));
      const settled = settleShortfallParts(
        (settledInvoices || []).filter(inv => eligible.has(String(inv.id))),
        item.productId, settleRes.consumed);
      const settledById = new Map(settled.invoices.map(inv => [String(inv.id), inv]));
      settledInvoices = (settledInvoices || []).map(inv => settledById.get(String(inv.id)) || inv);
    }

    // س٥٠ (مقاس ١٤ ديسمبر): استلام **بتاريخ أقدم** من حركة موجودة كان بيضيف طبقته الجديدة،
    // لكن الفواتير القديمة فضلت مخصَّصة على الطبقات اللي كانت موجودة وقتها. مقاس: فاتورة ١
    // اتخصّصت لطبقة ١٣٩، وبعد استلام ٥×٨٣ بتاريخ ١٢/١٢ بقت الطبقات ١×٨٣ + ١×١٣٩ = ٢٢٢
    // والفيفو الصح ٢×١٣٩ = ٢٧٨. الحل: **إعادة تخصيص الصنف المتأثر وحده** من مستنداته بالترتيب
    // الزمني، وكتابة `costAtSale` وأجزاء الاستهلاك من جديد — فالفيفو بيتحسب على الطبقات النهارده.
    const backdatedPids = Array.from(new Set((receipt.items || [])
      .map(it => String(it.productId || ''))
      .filter(pid => pid && (
        (settledInvoices || []).some(inv => String(inv.date || '') > String(s.date || '')
          && (inv.items || []).some((it: any) => it.productId === pid))
        || (cur.representativeReturns || []).some((rr: any) => String(rr.date || '') > String(s.date || '')
          && (rr.items || []).some((it: any) => it.productId === pid))
      ))));
    for (const pid of backdatedPids) {
      const realloc = reallocateProductFifo({
        productId: pid,
        invoices: settledInvoices,
        receipts: [...(cur.stockReceipts || []), receipt],
        openingDocs: cur.openingInventoryDocs || [],
        // PC-017 (قرار ١٤ ديسمبر): المرتجع **الملغي** كان بيدخل إعادة التخصيص كداخل مخزون،
        // فالوحدة الملغية بترجع للرف بعد استلام رجعي (مقاس: رصيد ٦ · طبقات ٧=٦٨٠ · أوراكل ٥٨٠).
        // الملغي مش حركة مخزون سارية: بيتستبعد زي أي قارئ تاني (`liveReturns`).
        returns: liveReturns(cur.returns),
        adjustments: cur.openingInventoryAdjustments || [],
        repReturns: cur.representativeReturns || [],
        layers: cur.inventoryLayers || []
      });
      layers = [...layers.filter(l => l.productId !== pid), ...realloc.layers];
      settledInvoices = (settledInvoices || []).map(inv => {
        if (!(inv.items || []).some((it: any) => it.productId === pid)) return inv;
        const items = (inv.items || []).map((it: any, idx: number) => {
          if (it.productId !== pid) return it;
          const lc = realloc.lineCosts.get(`${inv.id}#${idx}`);
          if (!lc) return it;
          return applyReallocatedLineCost(it, lc);
        });
        return { ...inv, items };
      });
    }

    const repricedText = repricedInvoicesText(cur.invoices || [], settledInvoices || []);
    // M13: معاينة قبل الحفظ — الإلغاء ما بيكتبش حاجة، والتأكيد بيطبّق نفس الأرقام.
    if (repricedText && !appConfirm(`معاينة قبل الحفظ:\n${repricedText}\nالربح هيتغيّر بنفس مقدار فرق التكلفة بالعكس. أكمّل الحفظ؟`)) return false;
    const res = await persist({
      ...cur,
      stockReceipts: [...cur.stockReceipts, receipt],
      products,
      invoices: settledInvoices,
      stockMovements: [...newMovements, ...(cur.stockMovements || [])],
      inventoryLayers: layers,
      payments
    }, {
      action: 'create',
      entity: 'stockReceipt',
      entityId: receipt.id,
      // PC-072 (قرار ١٤ ديسمبر): إنشاء استلام بيغيّر سعر الصنف — سطر التدقيق لازم يقول تكلفة الوحدة
      // ومصدرها، مش الإجمالي بس.
      details: `المندوب: ${s.representativeName} | القيمة: ${totalValue}${paidAmount > 0 ? ` | مسدد: ${paidAmount}` : ''}`
        + ` | تكلفة الوحدة: ${((receipt.items || []) as any[]).map((it) => `${it?.productName || it?.productId || 'صنف'}=${Number(it?.unitCost) || 0}`).join('، ') || '—'}`
        + (itemsWithCost.some((it: any) => Number(it?.previousPurchasePrice || 0) !== Number(it?.unitCost || 0))
          ? ` | سعر الصنف: ${itemsWithCost.filter((it: any) => Number(it?.previousPurchasePrice || 0) !== Number(it?.unitCost || 0)).map((it: any) => `${it?.productName || it?.productId}=${Number(it?.previousPurchasePrice || 0)} ← ${Number(it?.unitCost) || 0}`).join('، ')}`
          : '')
        // قبول الزيادة موثق في التدقيق — التأكيد وحده بيضيع بعد الحفظ
        + (overpaidExcess > 0 ? ` | زيادة مدفوعة مقبولة بالتأكيد: ${overpaidExcess} (المدفوع ${paidAmount} أكبر من إجمالي الاستلام ${totalValue})` : '')
        // M6: الفواتير اللي تكلفتها اتحركت فعلًا بالاسم وقبل/بعد
        + (repricedText ? ` | ${repricedText}` : '')
    });
    if (!res.ok) return false;
    if (repricedText) setSaveNotice(repricedText);

    return true;
  };

  // Payments



  /**
   * PC-016 (قرار ١٤ ديسمبر): الاستلام المربوط بدفعة بيحمل `paidAmount` = مجموع دفعاته.
   * مقاس العيب: دفعة ١٠٠ اتعدّلت لـ٢٥٠ ⇒ `paidAmount` فضل ١٠٠، وحذفها سابه ١٠٠ كمان —
   * يعني الاستلام بيقول «مدفوع» ومفيش دفعة أصلاً. المصدر الواحد: صفوف الدفعات.
   * بنزامن الاستلامات المتأثرة بس (اللي ليها دفعات مربوطة، أو اللي الدفعة بتتعدّل/تتحذف منها)،
   * عشان الاستلام اللي `paidAmount` بتاعه مكتوب بالإيد من غير دفعة ما يتصفّرش.
   */
  const syncReceiptPaidAmounts = (data: AppData, receiptIds: Iterable<string>): AppData => {
    const ids = new Set(Array.from(receiptIds || []).map(String).filter(Boolean));
    if (ids.size === 0) return data;
    const sumByReceipt = new Map<string, number>();
    for (const pay of data.payments || []) {
      const rid = String((pay as any).stockReceiptId || '');
      if (!rid) continue;
      sumByReceipt.set(rid, (sumByReceipt.get(rid) || 0) + (Number(pay.amount) || 0));
    }
    return {
      ...data,
      stockReceipts: (data.stockReceipts || []).map((rec: any) => {
        if (!ids.has(String(rec.id))) return rec;
        const next = roundMoney(sumByReceipt.get(String(rec.id)) || 0);
        return Math.abs(Number(rec.paidAmount) - next) < 0.005 ? rec : { ...rec, paidAmount: next };
      })
    };
  };

  const addPayment = async (p: Omit<Payment, 'id' | 'createdAt'>): Promise<boolean> => {
    // PC-047 (مقاس المشرف): دفع المندوب فلوس داخلة زي تحصيل العميل — نفس القاعدة: تاريخ مش
    // صالح أو مستقبلي ⇒ مفيش حفظ، مش تحذير بس.
    // (١١:٢٤) نفس قاعدة التحصيل بالحرف: **الغياب مرفوض** برسالة مسمّاة — مفيش تاريخ صامت
    // لفلوس داخلة. التاريخ بيتقرا مرة واحدة (`readPaymentDate`) والمستقبلي مرفوض كمان.
    if (String((p as any).date ?? '').trim() === '') { appAlert('تاريخ الدفعة مطلوب — اكتب التاريخ قبل الحفظ.'); return false; }
    const payDateRead = readPaymentDate((p as any).date);
    if (!payDateRead.ok) { appAlert(payDateRead.message); return false; }
    p = { ...p, date: payDateRead.value } as any;
    // ١٢ ديسمبر (قارئ F): تاريخ مطلوب — الحفظ بلا تاريخ كان بيكتب يوم UTC صامتاً.
    const dateCheck = checkDocumentDate(p.date, 'تاريخ الدفعة');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
    const futureWarn = futureDateWarning(p.date, 'تاريخ الدفعة');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    if (guardAmbiguousMoney([{ label: 'مبلغ الدفعة', raw: (p as any).amount }])) return false;
    const payLimit = paymentLimitViolation('مبلغ الدفعة', (p as any).amount);
    if (payLimit) { appAlert(payLimit.message); return false; }
    const cur = dataRef.current;
    const rep = cur.representatives.find(x => x.id === p.representativeId);
    if (!rep) {
      appAlert('المندوب المختار غير موجود');
      return false;
    }
    // نص مش رقم ما بيتحوّلش: roundMoney('abc') = NaN، والرسالة القديمة كانت بتقول
    // «أكبر من صفر» وهي مش عارفة الرقم أصلاً. الرفض بيسمّي اللي اتكتب، وما بيتحفظش شيء.
    const amountRead = readMoney((p as any).amount);
    if (!amountRead.ok) {
      appAlert(`مبلغ الدفعة «${String((p as any).amount ?? '')}» غير مقروء — لازم رقم، وما اتحفظش شيء.`);
      return false;
    }
    const roundedAmount = Number(amountRead.value);
    if (!(roundedAmount > 0)) {
      appAlert('أدخل مبلغ دفعة أكبر من صفر');
      return false;
    }
    // PC-053 (قرار ١٤ ديسمبر): دفعة أكبر من رصيد المندوب كانت بتمر بصامت وتقلب الرصيد لصالحه.
    // التأكيد بالأرقام (نمط تحذيرات عبدالعظيم)، والرفض بيوقف الحفظ.
    if ((p as any).stockReceiptId) {
      const linkedReceipt = (cur.stockReceipts || []).find(r => r.id === (p as any).stockReceiptId);
      if (!linkedReceipt) { appAlert('فاتورة الاستلام المرتبطة غير موجودة — لم تُحفظ الدفعة.'); return false; }
      if (String(linkedReceipt.representativeId) !== String(p.representativeId)) {
        appAlert(`فاتورة الاستلام دي للمندوب «${linkedReceipt.representativeName}» — الدفعة ما تتربطش بيها على مندوب تاني.`);
        return false;
      }
    }
    {
      const twin = (cur.payments || []).find((x: any) =>
        String(x.representativeId) === String(p.representativeId)
        && String(x.date || '').slice(0, 10) === String(p.date).slice(0, 10)
        && Math.abs((Number(x.amount) || 0) - roundedAmount) < 0.005
        && String(x.stockReceiptId || '') === String((p as any).stockReceiptId || ''));
      if (twin && !appConfirm(`⚠️ فيه دفعة مطابقة للمندوب بنفس اليوم وبنفس المبلغ (${roundedAmount}). لو دي نفس الدفعة إلغِ، ولو دفعة حقيقية تانية كمّل.`)) return false;
    }
    const repBalanceRaw = getRepresentativeBalance(rep.id, cur).balance;
    const repBalance = Math.max(0, repBalanceRaw);
    // الحالة اللي المشرف قاسها: رصيد صفر (مفيش استلامات) ودفعة ٥٠٠٠ عدّت بصامت.
    if (roundedAmount > repBalance + 0.005) {
      const over = Math.round((roundedAmount - repBalance) * 100) / 100;
      // AGP-066 (مقاس المشرف ١١:٢٠): النص كان بيقول «عليه 100» و«هيبقى ليه 400» في نفس الجملة —
      // اتجاهين متضادين. الرصيد الموجب في `getRepresentativeBalance` معناه **المستحق للمندوب على
      // المحل**، فالرصيد بيتقال بالاتجاه الصح مرة واحدة، والزيادة تتقال إنها تبقى للمندوب عندنا.
      if (!appConfirm(
        (repBalanceRaw > 0.005
          ? `المستحق للمندوب ${rep.name} على المحل: ${repBalanceRaw.toFixed(2)}.\n`
          : repBalanceRaw < -0.005
            ? `المندوب ${rep.name} مدين للمحل بـ${Math.abs(repBalanceRaw).toFixed(2)} (رصيده سالب).\n`
            : `مفيش مستحق للمندوب ${rep.name} على المحل (رصيده صفر).\n`)
        + `وانت بتدفع ${roundedAmount.toFixed(2)} — الزيادة ${over.toFixed(2)} هتبقى للمندوب عندك (دفعة مقدمة).\nهل تكمّل؟`
      )) return false;
    }
    const payment: Payment = { ...p, amount: roundedAmount, id: generateId(), createdAt: new Date().toISOString() };
    const withPayment = { ...cur, payments: [...cur.payments, payment] };
    const res = await persist(syncReceiptPaidAmounts(withPayment, [(p as any).stockReceiptId || '']), { action: 'create', entity: 'payment', entityId: payment.id, details: `المندوب: ${rep.name} | المبلغ: ${roundedAmount}` });
    if (!res.ok) return false;

    return true;
  };

  const deletePayment = async (id: string, options?: { silent?: boolean }): Promise<boolean> => {
    const cur = dataRef.current;
    const target = cur.payments.find(p => p.id === id);
    if (!options?.silent && !appConfirm('⚠️ حذف دفعة المندوب\n\nسيُعاد احتساب رصيد المندوب.\nهل أنت متأكد؟')) return false;
    const afterDelete = { ...cur, payments: cur.payments.filter(p => p.id !== id) };
    // PC-016: الاستلام المربوط لازم يرجع للمجموع الصح — والحذف بيرجّعه صفر لو مفيش دفعات تانية.
    const saved = await persist(syncReceiptPaidAmounts(afterDelete, [(target as any)?.stockReceiptId || '']), { action: 'delete', entity: 'payment', entityId: id, details: target ? `المندوب: ${target.representativeName} | المبلغ: ${target.amount}` : '' });
    if (!saved.ok) return false;

    return true;
  };

  const deleteStockReceipt = async (id: string, options?: { silent?: boolean }): Promise<boolean> => {
    if (!await ensureItemsOrRefuse()) return false;
    const cur = dataRef.current;
    const receipt = (cur.stockReceipts || []).find(r => r.id === id);
    if (!receipt) return false;

    // تجميع الكميات لكل صنف قبل الحذف لمنع النقص عند تكرار نفس الصنف بأسعار مختلفة
    const qtyByProduct: Record<string, number> = {};
    for (const item of receipt.items) {
      qtyByProduct[item.productId] = (qtyByProduct[item.productId] || 0) + item.quantity;
    }
    for (const [productId, needed] of Object.entries(qtyByProduct)) {
      const product = cur.products.find(p => p.id === productId);
      if (product && product.currentStock < needed) {
        appAlert(`لا يمكن الحذف: مخزون "${product.name}" غير كافٍ (المتاح ${product.currentStock}، المطلوب خصمه ${needed}).`);
        return false;
      }
    }

    // tip25-ج (حكم المالك، 10 ديسمبر): حارس الحذف يقرأ طبقة الاستلام نفسها التي يقرأها التقييم،
    // لا currentStock. الرفض في حالتين: (i) طبقة الاستلام باقية فوق صفر وأقل من كميته — النقص
    // سيأكل دفعة أخرى بسعر آخر؛ (ii) رصيد الصنف المعدود ≠ مجموع طبقاته — حذف فوق انحراف قائم.
    // والمسموح لا يمرّ صامتاً: يقول كم وحدة سبق بيعها وكم تكلفتها المسجّلة الآن بعيدة عن تكلفة
    // الدفعات الباقية.
    const round2 = (v: number) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
    // tip30-٥ (حكم المالك، 10 ديسمبر): جملة السماح بتطبع فلوس، فتتطبع زي كل أسطح الفلوس في
    // البرنامج — منزلتين وعملة — والفرق بيتقال بالكلام (أقل/أعلى) بدل إشارة سالبة بلا معنى.
    // الكميات (وحدات، رصيد، طبقات) تفضل أرقام كمية بلا عملة.
    const guardCurrency = String((cur as any)?.settings?.currency || 'ج.م');
    const money = (v: number) => formatCurrency(Number(v) || 0, guardCurrency);
    // tip30-٧ (حكم المالك): الكميات في نفس الحوار بفلوس عربية — أرقام عربية وصيغة عدد عربية.
    // «2 فاتورة» مش عربي، و«4 وحدة» بأرقام لاتينية جنب «٤٨٠٫٠٠ ج.م» بيبان مش محترف.
    const arDigits = (n: number) => NF_AR_2DP.format(Number(n) || 0);
    const qtyPhrase = (n: number, forms: { one: string; two: string; few: string; many: string }) => {
      const value = Math.abs(Math.trunc(Number(n) || 0));
      const rest = value % 100;
      if (value === 1) return forms.one;
      if (value === 2) return forms.two;
      if (rest >= 3 && rest <= 10) return `${arDigits(value)} ${forms.few}`;
      return `${arDigits(value)} ${forms.many}`;
    };
    // الصياغة في lib عشان تتقاس بمُدخل حقيقي (GC5S): منزلتين وعملة، وبلا إشارة سالبة.
    const differencePhrase = (d: number) => layerDifferencePhrase(d, guardCurrency);
    const ownLayerQty = (productId: string) => (cur.inventoryLayers || [])
      .filter(l => l && l.productId === productId && l.receiptId === receipt.id)
      .reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
    const layerQty = (productId: string) => (cur.inventoryLayers || [])
      .filter(l => l && l.productId === productId)
      .reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
    const deleteRefusals: string[] = [];
    const soldEffects: string[] = [];
    let soldEffectsMoney = 0;
    let soldUnitsTotal = 0;
    for (const [productId, needed] of Object.entries(qtyByProduct)) {
      const product = cur.products.find(p => p.id === productId);
      const name = product?.name || productId;
      const own = ownLayerQty(productId);
      if (own > 0.00001 && own < needed - 0.00001) {
        deleteRefusals.push(`«${name}»: بقي من طبقة هذا الاستلام ${round2(own)} من ${round2(needed)} — الحذف سيأخذ النقص من دفعة أخرى بسعر آخر.`);
      }
      const counted = Number(product?.currentStock || 0);
      const sumLayers = layerQty(productId);
      if (Math.abs(counted - sumLayers) > 0.00001) {
        deleteRefusals.push(`«${name}»: الرصيد المعدود ${round2(counted)} ومجموع طبقاته ${round2(sumLayers)} — الفرق ${round2(counted - sumLayers)}.`);
      }
      const soldQty = needed - own;
      if (soldQty > 0.00001) {
        const receiptLine = (receipt.items || []).filter(i => i && i.productId === productId);
        const bookedCost = receiptLine.reduce((sum, i) => sum + (Number(i.quantity) || 0) * (Number(i.unitCost) || 0), 0);
        const soldBooked = receiptLine.reduce((sum, i) => {
          const qty = Number(i.quantity) || 0;
          if (qty <= 0) return sum;
          const soldHere = Math.min(qty, soldQty);
          return sum + soldHere * (Number(i.unitCost) || 0);
        }, 0);
        const surviving = (cur.inventoryLayers || []).filter(l => l && l.productId === productId && l.receiptId !== receipt.id);
        const survivingUnits = surviving.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
        const survivingKnown = surviving.every(l => (l as any).costUnknown !== true && Number(l.unitCost) > 0);
        const survivingAvg = survivingUnits > 0 && survivingKnown
          ? surviving.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitCost) || 0), 0) / survivingUnits
          : null;
        const soldUnitCost = soldQty > 0 ? soldBooked / soldQty : 0;
        soldEffects.push(survivingAvg == null
          ? `«${name}»: ${qtyPhrase(soldQty, { one: 'وحدة واحدة', two: 'وحدتان', few: 'وحدات', many: 'وحدة' })} سبق بيعها، تكلفتها المسجّلة ${money(soldBooked)} — وتكلفة الدفعات الباقية غير معروفة، فالفرق غير معروف.`
          : `«${name}»: ${qtyPhrase(soldQty, { one: 'وحدة واحدة', two: 'وحدتان', few: 'وحدات', many: 'وحدة' })} سبق بيعها، تكلفتها المسجّلة ${money(soldBooked)} (${money(soldUnitCost)} للوحدة)، وتكلفة الدفعات الباقية ${money(survivingAvg)} للوحدة — ${differencePhrase(soldQty * (soldUnitCost - survivingAvg))}.`);
        if (survivingAvg != null) soldEffectsMoney += soldQty * (soldUnitCost - survivingAvg);
        soldUnitsTotal += soldQty;
      }
    }
    if (deleteRefusals.length > 0) {
      appAlert(`لا يمكن حذف الاستلام:\n${deleteRefusals.join('\n')}`);
      return false;
    }

    // tip25-ج (حكم المالك): المسموح يتكلم دائماً — وغياب الأثر يُقال بالكلمات لا بالسكوت
    const soldEffectText = soldEffects.length > 0
      ? soldEffects.join(' | ')
      : 'لم تُبع أي وحدة من هذا الاستلام — لا أثر على تكلفة مبيعة';
    // tip30-٥ (حكم المالك): الحوار بيقول إيه اللي هيبقى مش مفهوم — عدد الفواتير المتأثرة،
    // المبلغ اللي هيبقى مش مفهوم، وإن الفرق هيتطبع على ورقة تكلفة المبيعات. القرار بعد كده
    // سجل تدقيق، مش عيب مستور.
    const affected = getReceiptAffectedInvoices(receipt, cur.invoices || [], cur.products || []);
    const unexplained = soldEffectsMoney;
    const unexplainedLine = affected.count > 0 || Math.abs(unexplained) >= 0.005
      ? `\n\nاللي هيبقى مش مفهوم بعد الحذف:\n`
        + (affected.count > 0
          ? `${qtyPhrase(affected.count, { one: 'فاتورة واحدة', two: 'فاتورتان', few: 'فواتير', many: 'فاتورة' })} باعت الصنف بعد الاستلام (${affected.numbers.slice(0, 8).join('، ')}${affected.numbers.length > 8 ? '…' : ''}) بتكلفة مسجّلة ${money(affected.amount)}. `
          : '')
        + (Math.abs(unexplained) >= 0.005
          ? `الفرق ${money(Math.abs(unexplained))} مش هيبقى مفهوم على ورقة تكلفة المبيعات (المعادلة الرباعية هتفضل مفتوحة بالفرق ده، ومطبوع عليها باسمه).`
          : 'المعادلة الرباعية هتفضل مقفولة.')
      : '';
    // tip30-٧: الرسالة سؤال قصير، والتفاصيل في detail — نافذة النظام مالهاش تمرير، والنص
    // الطويل بيتقص. القصير بيتقرا، والتفاصيل تحته بخط أصغر.
    const shortMessage = soldUnitsTotal > 0.00001
      ? `حذف استلام بضاعة؟ ${qtyPhrase(soldUnitsTotal, { one: 'وحدة واحدة', two: 'وحدتان', few: 'وحدات', many: 'وحدة' })} سبق بيعها — التفاصيل تحت`
      : 'حذف استلام بضاعة؟ مفيش وحدات اتباعت منه — التفاصيل تحت';
    const detailText = `سيتم خصم الكميات من المخزون وتعديل رصيد المندوب.\n\nما سيبقى على الوحدات المباعة:\n${soldEffectText}${unexplainedLine}`;
    if (!options?.silent && !appConfirmDanger(shortMessage, detailText)) return false;

    let products = [...cur.products];
    let layers = [...(cur.inventoryLayers || [])];
    let payments = [...(cur.payments || [])];
    const today = todayLocalDate();
    const cancelMovements: AppData['stockMovements'] = [];

    for (const item of receipt.items) {
      const product = products.find(p => p.id === item.productId);
      // اسحب أولاً من طبقات هذا الاستلام ثم من أقدم الطبقات المتبقية للحفاظ على توازن FIFO مع المخزون الفعلي
      let rem = item.quantity;
      const cloned = layers.map(l => ({ ...l }));
      for (const layer of cloned) {
        if (rem <= 0) break;
        if (layer.receiptId === receipt.id && layer.productId === item.productId && layer.quantity > 0) {
          const take = Math.min(layer.quantity, rem);
          layer.quantity -= take;
          rem -= take;
        }
      }
      layers = cloned.filter(l => l.quantity > 0.00001);
      if (rem > 0) {
        layers = consumeFifoLayers(layers, item.productId, rem, product?.purchasePrice || 0).layers;
      }

      // AG-P2-06: حذف الاستلام يعيد سعر الشراء الذي كان قبل هذا الاستلام، لا سعر الاستلام المحذوف.
      // المفضَّل السعر المخزَّن على البند وقت الاستلام، وإلا تكلفة أحدث طبقة متبقية.
      const priceBefore = (item as any).previousPurchasePrice;
      const remainingLayers = layers.filter(l => l.productId === item.productId);
      const fallbackPrice = remainingLayers.length
        ? remainingLayers[remainingLayers.length - 1].unitCost
        : undefined;
      const restoredPrice = typeof priceBefore === 'number' ? priceBefore : fallbackPrice;
      products = products.map(p =>
        p.id === item.productId
          ? {
              ...p,
              currentStock: p.currentStock - item.quantity,
              ...(restoredPrice !== undefined ? { purchasePrice: roundRateValue(restoredPrice) } : {})
            }
          : p
      );
      cancelMovements.push({
        id: generateId(),
        productId: item.productId,
        productName: item.productName,
        type: 'out',
        quantity: item.quantity,
        reference: receipt.id,
        date: receipt.date || today,
        notes: `إلغاء استلام من مندوب (مستند ${receipt.date || today}، اتنفذ الحذف ${today})`
      });
    }

    // إزالة دفعة مرتبطة بنفس الفاتورة.
    // ١١ ديسمبر (تحقق مستقل): الاحتياطي النصي كان بيطابق **أول ٨ حروف** من الـid + نفس المندوب،
    // فدفعة استلام تاني بتتطابق لو الاستلامين اشتغلوا بنفس البادئة — حماية نص مش مفتاح.
    // دلوقتي: المفتاح `stockReceiptId`، والاحتياطي النصي بيطلب **الـid كامل** (الدفعات الجديدة
    // بتكتبه كامل) + نفس المندوب. الدفعات القديمة اللي في ملاحظاتها ٨ حروف بس ما بتتطابقش
    // بالاحتياطي — تفضل مكانها وتُسمّى، لأن مسح دفعة مش بتاعتنا أسوأ من سيبها.
    const paymentBelongsToReceipt = (p: any) => {
      if (p.stockReceiptId === receipt.id) return true;
      if (!(receipt.paidAmount && receipt.paidAmount > 0)) return false;
      if (p.representativeId !== receipt.representativeId) return false;
      const notes = String(p.notes || '');
      return notes.includes('سداد مع فاتورة استلام ' + receipt.id);
    };
    payments = payments.filter((p) => !paymentBelongsToReceipt(p));

    const saved = await persist({
      ...cur,
      stockReceipts: cur.stockReceipts.filter(r => r.id !== id),
      products,
      stockMovements: [...cancelMovements, ...(cur.stockMovements || [])],
      inventoryLayers: layers,
      payments
    }, {
      action: 'delete',
      entity: 'stockReceipt',
      entityId: id,
      // tip25-ج (حكم المالك): الحذف المسموح يترك أثراً في سجل التدقيق بنفس جملة التأكيد،
      // فالمسار الصامت لا يغيّر أرقام المحل بلا سبب مكتوب.
      // tip25 (خطوة 3): سجل التدقيق يكتب القيمة المشتقة، ويكتب المخزَّن كمان لو مختلف
      details: `المندوب: ${receipt.representativeName} | القيمة: ${receiptValueText(receipt)}${soldEffectText ? ` | أثر الحذف على الوحدات المباعة: ${soldEffectText}` : ''}`
    });
    if (!saved.ok) return false;

    return true;
  };

  /** تعديل استلام: حماية الطبقات المستهلكة بالفعل + مزامنة المخزون و FIFO والدفعة المرتبطة */
  const updateStockReceipt = async (id: string, s: Omit<StockReceipt, 'id' | 'createdAt' | 'totalValue'>): Promise<boolean> => {
    {
      const old0 = (dataRef.current.stockReceipts || []).find(r => r.id === id);
      const dateMoves = old0 && String(s.date || '').slice(0, 10) !== String(old0.date || '').slice(0, 10);
      const linesMove = old0 && JSON.stringify((s.items || []).map((i: any) => [i.productId, Number(i.quantity), String(i.unitCost)]))
        !== JSON.stringify((old0.items || []).map((i: any) => [i.productId, Number(i.quantity), String(i.unitCost)]));
      if ((dateMoves || linesMove) && !await ensureItemsOrRefuse()) return false;
    }
    const cur0 = dataRef.current;
    const oldReceipt = (cur0.stockReceipts || []).find(r => r.id === id);
    const storedCostOf = (item: any, index: number): unknown => {
      const oldItems: any[] = (oldReceipt && (oldReceipt as any).items) || [];
      const match = oldItems.find((o: any) => o && item && o.productId === item.productId) || oldItems[index];
      return match ? match.unitCost : undefined;
    };
    if (guardUnitRates(
      (((s as any).items || []) as any[]).flatMap((it: any, i: number) => [{ label: `تكلفة بند ${it.productName || i + 1}`, raw: it.unitCost, storedRaw: storedCostOf(it, i) }])
    )) return false;
    if (guardAmbiguousMoney([
      ...(((s as any).items || []) as any[]).flatMap((it: any, i: number) => [{ label: `إجمالي بند ${it.productName || i + 1}`, raw: it.total }]),
      { label: 'إجمالي التوريد', raw: (s as any).totalValue }, { label: 'المدفوع', raw: (s as any).paidAmount }
    ])) return false;
    const emptyCostLine = (((s as any).items || []) as any[]).findIndex((it) => isEmptyMoney(it.unitCost) && !isUnchangedStoredText(it.unitCost, storedCostOf(it, 0)));
    if (emptyCostLine >= 0) {
      appAlert(`تكلفة وحدة «${((s as any).items || [])[emptyCostLine].productName || emptyCostLine + 1}» مطلوبة — اكتب 0 إذا كانت مجاناً. الفراغ لا يُحفظ صفراً.`);
      return false;
    }
    // AG-P2-M70: نفس تأكيد مسار الإنشاء — بابان على نفس البيانات بحكم واحد.
    if (!confirmZeroReceiptCost(((s as any).items || []) as any[])) return false;
    const cur = dataRef.current;
    const old = (cur.stockReceipts || []).find(r => r.id === id);
    if (!old) return false;
    // R-053: تعديل الاستلام كان بيقبل مندوباً غير موجود (الإنشاء بيبوّب والتعديل لا).
    if (String(s.representativeId || '').trim()) {
      if (!cur.representatives.some(r => r.id === s.representativeId)) { appAlert('المندوب غير موجود — لم يُحفظ تعديل الاستلام.'); return false; }
    } else if (String((old as any).representativeId || '').trim()) {
      appAlert('لا يمكن فك إسناد الاستلام عن مندوبه بالتعديل — لم يُحفظ تعديل الاستلام.'); return false;
    } else if (Number((s as any).paidAmount) > 0) {
      appAlert('استلام بلا مندوب لا يقبل مبلغاً مسدداً — لم يُحفظ تعديل الاستلام.'); return false;
    }
    // PC-060 (قرار ١٤ ديسمبر): نفس بوابة التاريخ على التعديل.
    {
      const dateCheck = checkDocumentDate((s as any).date, 'تاريخ الاستلام');
      if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
      const futureWarn = futureDateWarning((s as any).date, 'تاريخ الاستلام');
      if (futureWarn && !appConfirm(futureWarn)) return false;
    }
    if (!s.items || s.items.length === 0) {
      appAlert('أضف صنفاً واحداً على الأقل لفاتورة الاستلام');
      return false;
    }

    // tip31: التحقق قبل الـ`map` — النص المخزَّن غير المتغيّر يمرّ كما هو، والجديد يتقرا بحارس.
    const costByItemIndex: number[] = [];
    for (let i = 0; i < s.items.length; i++) {
      const it: any = s.items[i];
      if (isUnchangedStoredText(it.unitCost, storedCostOf(it, i))) continue;
      const costRead = moneyAfterGuard(readUnitRate(it.unitCost), 'تكلفة الوحدة');
      if (!costRead.ok) { appAlert(costRead.message); return false; }
      costByItemIndex[i] = roundRateValue(Math.max(0, costRead.value));
    }
    const itemsWithCost = s.items.map((item, index) => {
      const storedCost = storedCostOf(item, index);
      // تكلفة مخزَّنة نصاً تُعاد كما هي حرفياً؛ الجديدة تُقرأ معدَّلاً
      const unitCost = isUnchangedStoredText((item as any).unitCost, storedCost)
        ? (storedCost as any)
        : costByItemIndex[index];
      return { productId: item.productId, productName: item.productName, quantity: Number(item.quantity), unitCost,
        ...(Number(unitCost) === 0 ? { costKnownZero: true, costUnknown: false } : {}) };
    });

    for (const item of itemsWithCost) {
      if (!(item.quantity > 0) || item.unitCost < 0) {
        appAlert(`بيانات غير صالحة للصنف "${item.productName}"`);
        return false;
      }
    }

    // نحسب أثر التصحيح قبل أي تعديل على البيانات أو الطبقات.
    const oldQtyByProd: Record<string, number> = {};
    const remainingLayerByProd: Record<string, number> = {};
    const newQtyByProd: Record<string, number> = {};
    for (const item of old.items) {
      oldQtyByProd[item.productId] = (oldQtyByProd[item.productId] || 0) + item.quantity;
    }
    for (const l of cur.inventoryLayers || []) {
      if (l.receiptId === old.id) {
        remainingLayerByProd[l.productId] = (remainingLayerByProd[l.productId] || 0) + l.quantity;
      }
    }
    for (const item of itemsWithCost) {
      newQtyByProd[item.productId] = (newQtyByProd[item.productId] || 0) + item.quantity;
    }
    const consumedByProd: Record<string, number> = {};
    const layerRoomByProd: Record<string, number> = {};
    const warnings: string[] = [];
    const qtyText = (quantity: number) => String(Number(quantity.toFixed(4)));
    for (const [productId, oldQty] of Object.entries(oldQtyByProd)) {
      const remaining = remainingLayerByProd[productId] || 0;
      const consumedQty = Math.max(0, oldQty - remaining);
      consumedByProd[productId] = consumedQty;
      const nextQty = newQtyByProd[productId] || 0;
      const product = cur.products.find(p => p.id === productId);
      const before = Number(product?.currentStock || 0);
      const change = nextQty - oldQty;
      const after = before + change;
      if (change > 0.00001 && before < -0.00001) {
        // الزيادة تسد العجز أولاً؛ ما تتحولش كمية سدت بيع سابق إلى طبقة متاحة للبيع تاني.
        layerRoomByProd[productId] = remaining + Math.max(0, change + before);
      }
      if (change < -0.00001 && (nextQty < consumedQty - 0.00001 || after < -0.00001)) {
        warnings.push(`الصنف: «${product?.name || productId}» | الكمية اللي هتتشال: ${qtyText(-change)} | الكمية اللي اتباعت أو اتستهلكت: ${qtyText(consumedQty)} | الرصيد بعد التعديل: ${qtyText(after)}${after < -0.00001 ? ' (سالب)' : ''}`);
      }
    }
    // التحذير بيندمج في معاينة قبل الحفظ تحت — تأكيد واحد للأثر كله، مش تأكيدين.

    const totalValue = roundMoney(itemsWithCost.reduce((sum, i) => sum + i.quantity * i.unitCost, 0));
    // PDF16 (٤): نفس سقوف الإضافة على التعديل — التعديل ما يبقاش باب خلفي.
    {
      const receiptLimit = stockDocumentLimitViolation({ items: itemsWithCost, totalValue }, 'فاتورة الاستلام');
      if (receiptLimit) { appAlert(receiptLimit.message); return false; }
      const paidLimit = paymentLimitViolation('المبلغ المسدد في الاستلام', (s as any).paidAmount);
      if (paidLimit) { appAlert(paidLimit.message); return false; }
    }
    const nextPaidAmount = Math.max(0, roundMoney(Number((s as any).paidAmount != null ? (s as any).paidAmount : (old.paidAmount || 0))));
    if (nextPaidAmount > totalValue + 0.005) {
      if (!appConfirm(`المدفوع ${nextPaidAmount} أكبر من إجمالي الاستلام ${totalValue} — الزيادة ${roundMoney(nextPaidAmount - totalValue)} هتبقى للمندوب عندك. تحب تحفظ؟`)) return false;
    }
    let products = [...cur.products];
    let layers = [...(cur.inventoryLayers || [])].filter(l => l.receiptId !== old.id);

    for (const item of old.items) {
      products = products.map(p => p.id === item.productId ? { ...p, currentStock: p.currentStock - item.quantity } : p);
    }

    // توزيع الكمية المستهلكة سابقاً على البنود الجديدة بحيث تعكس inventoryLayers المتبقي الفعلي غير المباع فقط
    const remainingConsumedToSubtract = { ...consumedByProd };
    // M-74: بعد التعديل، السعر من أحدث استلام **المخزَّن بعد التعديل** — تعديل استلام قديم
    // ما بيكتبش سعره على الصنف لو فيه استلام أحدث منه.
    const receiptsAfterEdit = (cur.stockReceipts || []).map((r: any) => r.id === old.id
      ? { ...r, ...(s as any), date: (s as any).date, items: itemsWithCost }
      : r);
    for (const item of itemsWithCost) {
      // AG-P2-M4: استلام بتكلفة 0 لا يمحو تكلفة معروفة — الصفر هنا «لم تُكتب» لا «مجاناً».
      const latestCost = latestReceiptUnitCost(receiptsAfterEdit, item.productId);
      products = products.map(p => p.id === item.productId ? {
        ...p,
        currentStock: p.currentStock + item.quantity,
        purchasePrice: latestCost !== undefined ? latestCost : p.purchasePrice
      } : p);
      const toDeduct = Math.min(item.quantity, remainingConsumedToSubtract[item.productId] || 0);
      remainingConsumedToSubtract[item.productId] = Math.max(0, (remainingConsumedToSubtract[item.productId] || 0) - toDeduct);
      const candidateQty = item.quantity - toDeduct;
      const room = layerRoomByProd[item.productId];
      const unconsumedQty = room === undefined ? candidateQty : Math.min(candidateQty, room);
      if (room !== undefined) layerRoomByProd[item.productId] = Math.max(0, room - unconsumedQty);
      if (unconsumedQty > 0.00001) {
        // X-02 على مسار إعادة بناء الطبقات كمان (مش الاستلام الجديد بس): تعديل استلام تكلفته
        // غير معروفة كان بيرجّع الطبقة صفراً معروفاً حتى لو الوسم محفوظ على السطر.
        const rebuildCostUnknown = (item as any).costUnknown === true;
        layers = pushInventoryLayer(layers, item.productId, unconsumedQty, item.unitCost, old.id, s.date, rebuildCostUnknown, Number(item.unitCost) === 0);
      }
    }

    // تحديث أو إنشاء أو حذف الدفعة المرتبطة بالفاتورة
    let payments = [...(cur.payments || [])];
    // نفس قاعدة الحذف: `stockReceiptId` أو تطابق **كامل** على الـid + نفس المندوب.
    // D3-class (1.7.53): كل الدفعات المربوطة، لا أولها بس — تعديل استلام عليه
    // دفعتان مربوطتان كان بيكتب الإجمالي على الأولى ويسيب التانية، فيتضاعف
    // المدفوع في رصيد المندوب. الهدف مجموع واحد = nextPaidAmount: أول صف
    // بيحمل الإجمالي والباقي بيندمج فيه، والدمج مسمّى في معاينة قبل الحفظ.
    const isLinkedPay = (p: any) => p.stockReceiptId === old.id ||
      (old.paidAmount > 0 && String(p.representativeId ?? '') === String(old.representativeId ?? '') && String(p.notes || '').includes('سداد مع فاتورة استلام ' + old.id));
    const linkedPays = payments.filter(isLinkedPay);
    if (linkedPays.length > 1) {
      const linkedTotal = roundMoney(linkedPays.reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
      warnings.push(`الاستلام عليه ${linkedPays.length} دفعات مربوطة بمجموع ${linkedTotal} — هتندمج في صف دفعة واحد بمبلغ ${nextPaidAmount} (المجموع المحفوظ هو اللي بيحرّك رصيد المندوب).`);
    }
    if (nextPaidAmount > 0) {
      if (linkedPays.length > 0) {
        const keepId = linkedPays[0].id;
        payments = payments
          .filter(p => !isLinkedPay(p) || p.id === keepId)
          .map(p => p.id === keepId ? {
            ...p,
            representativeId: s.representativeId,
            representativeName: s.representativeName,
            amount: nextPaidAmount,
            stockReceiptId: old.id,
            date: s.date
          } : p);
      } else {
        payments.push({
          id: generateId(),
          representativeId: s.representativeId,
          representativeName: s.representativeName,
          amount: nextPaidAmount,
          stockReceiptId: old.id,
          date: s.date,
          notes: 'سداد مع فاتورة استلام ' + old.id,
          createdAt: new Date().toISOString()
        });
      }
    } else if (linkedPays.length > 0) {
      payments = payments.filter(p => !isLinkedPay(p));
    }

    const newReceipt: StockReceipt = {
      ...s,
      paidAmount: nextPaidAmount,
      items: itemsWithCost,
      totalValue,
      id: old.id,
      createdAt: old.createdAt
    };

    const today = todayLocalDate();
    const editMovements: AppData['stockMovements'] = [];
    for (const item of old.items) {
      editMovements.push({
        id: generateId(), productId: item.productId, productName: item.productName,
        type: 'out', quantity: item.quantity, reference: old.id, date: today,
        notes: 'تعديل استلام - إلغاء قديم'
      });
    }
    for (const item of itemsWithCost) {
      editMovements.push({
        id: generateId(), productId: item.productId, productName: item.productName,
        type: 'in', quantity: item.quantity, reference: old.id, date: s.date,
        notes: 'تعديل استلام - كمية جديدة'
      });
    }

    // PC-064 (قرار ١٤ ديسمبر): تعديل تكلفة استلام **مستهلك** كان بيغيّر طبقة الاستلام بس، وسطر
    // البيع اللي استهلك منها يفضل بتكلفته القديمة — فالفرق ما يوصلش للربح أبداً. القاعدة:
    // الأصناف اللي اتغيّرت تكلفتها (أو تاريخ الاستلام) بتتعاد تخصيصها، وتكلفة سطور البيع بتتكتب
    // من جديد من الطبقات المصححة، والفرق بيتقال بالرقم في سطر التدقيق.
    const costChangedPids = Array.from(new Set(itemsWithCost
      .filter((it) => {
        const before = (old.items || []).find((o: any) => o.productId === it.productId);
        return !before || Number(before.unitCost) !== Number(it.unitCost);
      })
      .map((it) => String(it.productId || ''))
      .filter(Boolean)));
    const receiptDateChanged = String(s.date || '').slice(0, 10) !== String(old.date || '').slice(0, 10);
    // A-02: تغيير الكمية وحده (تخفيض تحت المستهلك أو حذف سطر) كان بيعدّي بتأكيد ويسيب
    // تكلفة البيع «معروفة» بلا طبقات. الكمية المتغيّرة تطلق إعادة التخصيص زي التكلفة والتاريخ،
    // فالعجز يتوسم مجهولاً/تقديرياً على سطر البيع بدل ما يفضل معروفاً.
    const qtyChangedPids = Array.from(new Set([
      ...itemsWithCost.filter((it) => {
        const beforeQty = (old.items || []).filter((o: any) => o.productId === it.productId)
          .reduce((x: number, o: any) => x + (Number(o.quantity) || 0), 0);
        const afterQty = itemsWithCost.filter((o: any) => o.productId === it.productId)
          .reduce((x: number, o: any) => x + (Number(o.quantity) || 0), 0);
        return Math.abs(beforeQty - afterQty) > 0.000001;
      }).map((it) => String(it.productId || '')),
      ...(old.items || []).filter((o: any) => !itemsWithCost.some((it: any) => it.productId === o.productId))
        .map((o: any) => String(o.productId || ''))
    ].filter(Boolean)));
    let invoicesAfterCostEdit = cur.invoices;
    let returnsAfterCostEdit: any[] = cur.returns;
    let repReturnsAfterCostEdit: any[] = cur.representativeReturns;
    let costDeltaText = '';
    if (costChangedPids.length > 0 || receiptDateChanged || qtyChangedPids.length > 0) {
      const receiptsForRealloc = (cur.stockReceipts || []).map((r: any) => r.id === id ? newReceipt : r);
      const pids = Array.from(new Set([...costChangedPids, ...qtyChangedPids,
        ...(receiptDateChanged ? itemsWithCost.map((i) => String(i.productId || '')) : [])].filter(Boolean)));
      let nextLayers: any[] = [...layers];
      let nextInvoices: any[] = cur.invoices;
      const costBeforeByLine = new Map<string, number>();
      for (const inv of cur.invoices) {
        (inv.items || []).forEach((it: any, idx: number) => {
          if (it && pids.includes(String(it.productId || ''))) costBeforeByLine.set(`${inv.id}#${idx}`, Number(it.costAtSale) || 0);
        });
      }
      for (const pid of pids) {
        const realloc = reallocateProductFifo({
          productId: pid,
          invoices: nextInvoices,
          receipts: receiptsForRealloc,
          openingDocs: cur.openingInventoryDocs || [],
          returns: liveReturns(cur.returns),
          adjustments: cur.openingInventoryAdjustments || [],
          repReturns: cur.representativeReturns || [],
          layers: nextLayers
        });
        const qtySum = (arr: any[]) => arr.filter((l) => l && l.productId === pid).reduce((x: number, l: any) => x + (Number(l.quantity) || 0), 0);
        if (qtySum(realloc.layers as any[]) + 0.0001 < qtySum(nextLayers)) continue; // أمان: ما نمسحش وحدات حقيقية
        nextLayers = [...nextLayers.filter((l) => l.productId !== pid), ...realloc.layers];
        nextInvoices = nextInvoices.map((inv) => {
          if (!(inv.items || []).some((it: any) => it && it.productId === pid)) return inv;
          const items = (inv.items || []).map((it: any, idx: number) => {
            if (!it || it.productId !== pid) return it;
            const lc = realloc.lineCosts.get(`${inv.id}#${idx}`);
            if (!lc) return it;
            return applyReallocatedLineCost(it, lc);
          });
          return { ...inv, items };
        });
      }
      // الفرق يُحسب بعد إعادة تخصيص المرتجعات تحت، على التكلفة النهائية بالقرش.
      // PC-064ب (١٥ ديسمبر): المرتجع كان بيفضل بتكلفة الفاتورة **القديمة** بعد تصحيح الاستلام —
      // فالربح يطلع بالسالب (فاتورة ١٢٠ · مرتجع ١٠٠ · ربح −٢٠) والطبقات تفضل مختلطة.
      // المرتجع بيتسعّر من الفاتورة المصححة، والطبقات بتتبنى تاني بالتكلفة الجديدة.
      // ١٥ ديسمبر (B-NEW-1، مقاس): المسار ده كان بيبدأ من `liveReturns` — السارية بس — ويحفظها
      // مكان **كل** المرتجعات، و`db.cjs` بيعمل `DELETE FROM returns` قبل الإعادة ⇒ المستند الملغي
      // (بكاشه المحتجز ورصيد عميله) كان بيتشال نهائياً بلا أثر. تصحيح التكلفة مالوش علاقة بالإلغاء:
      // كل المرتجعات بتفضل، والملغي ما بيتلمسش.
      let nextReturns: any[] = cur.returns || [];
      let returnsChanged = false;
      let cancelledKept = 0;
      nextReturns = nextReturns.map((ret: any) => {
        if (isCancelledReturn(ret)) { cancelledKept += 1; return ret; }
        const inv = (nextInvoices || []).find((i: any) => String(i.id) === String(ret.invoiceId || ''));
        if (!inv) return ret;
        let itemChanged = false;
        const items = (ret.items || []).map((it: any) => {
          const pid = String(it?.productId || '');
          if (!pids.includes(pid)) return it;
          // نفس حكم مرتجع المندوب: سطر متوسّم «التكلفة غير معروفة» ما يتسعّرش تلقائياً —
          // إعادة التسعير مش بتخترع قيمة، والوسم غلّاب (حكم المالك ١١ ديسمبر).
          if ((it as any).costUnknown === true) return it;
          // عالي ٤: تكلفة مرتجع مختومة معروفة لا تُعاد كتابتها بتعديل استلام.
          if (hasKnownStampedCost(it)) return it;
          const lines = (inv.items || []).filter((l: any) => l && String(l.productId) === pid
            && l.costAtSale !== null && l.costAtSale !== undefined && Number.isFinite(Number(l.costAtSale)));
          if (!lines.length) return it;
          const qty = lines.reduce((sum: number, l: any) => sum + (Number(l.quantity) || 0), 0);
          const avg = qty > 0
            ? lines.reduce((sum: number, l: any) => sum + (Number(l.quantity) || 0) * Number(l.costAtSale), 0) / qty
            : Number(lines[0].costAtSale);
          if (Math.abs(Number(it.costAtSale) - avg) < 1e-9) return it;
          itemChanged = true;
          return { ...it, costAtSale: avg };
        });
        if (!itemChanged) return ret;
        returnsChanged = true;
        return { ...ret, items };
      });
      // مرتجع المندوب بيتسعّر من تكلفة الاستلام المصححة لنفس الصنف (البند ١-حالة B).
      const newCostByPid = new Map<string, number>();
      const oldCostByPid = new Map<string, number>();
      for (const it of itemsWithCost as any[]) {
        const pid = String(it?.productId || '');
        const c = Number(it?.unitCost);
        if (pid && Number.isFinite(c) && c > 0) newCostByPid.set(pid, c);
      }
      for (const it of (old.items || []) as any[]) {
        const pid = String(it?.productId || '');
        const c = Number(it?.unitCost);
        if (pid && Number.isFinite(c) && c > 0) oldCostByPid.set(pid, c);
      }
      let repReturnsChanged = false;
      // AGP-065 (B-NEW-5، مقاس المشرف ١١:٢٨): التعديل كان بيعيد تسعير **أي** مرتجع مندوب سطره
      // بسعر تكلفة الاستلام القديمة — حتى لو المرتجع ده اتصرف من استلام **تاني** لنفس الصنف بنفس
      // السعر. فتصحيح تكلفة استلام مندوب كان بيحرّك رصيد مندوب تاني بلا سبب. القاعدة: السطر
      // بيتسعّر بس لو المرتجع فعلاً استهلك وحدات من **الاستلام اللي بيتعدّل** (هوية الطبقة محفوظة
      // على السطر من AG-P2-M81). مرتجع قديم بلا هوية طبقات ما بيتلمسش — إعادة التسعير مش بتخترع.
      const consumedFromThisReceipt = (it: any): boolean => {
        const list = Array.isArray(it?.consumedLayers) ? it.consumedLayers : [];
        return list.some((l: any) => String(l?.receiptId || '') === String(old.id)
          || String(l?.id || '').startsWith(String(old.id) + '::'));
      };
      const nextRepReturns = (cur.representativeReturns || []).map((rr: any) => {
        let itemChanged = false;
        const items = (rr.items || []).map((it: any) => {
          const pid = String(it?.productId || '');
          if (!pids.includes(pid) || !newCostByPid.has(pid)) return it;
          if (!consumedFromThisReceipt(it)) return it;
          // ١٥ ديسمبر: نعيد تسعير السطر **بس** لو كان متسعّراً بتكلفة الاستلام القديمة — أي مرتجع
          // بسعر تاني (اتفاق، سعر بيع، تكلفة يدوية) ما يتلمسش. التعديل الأعمى كان بيحرّك رصيد
          // المندوب ١٨٠ بدل ٢٠ (مقاس على سكربت specials).
          // تكلفة مجهولة تفضل مجهولة (حكم المالك: «المرتجع القديم يفضل غير معروف لحد تعديل يدوي»)
          if ((it as any).costUnknown === true) return it;
          const oldCost = oldCostByPid.get(pid);
          if (oldCost === undefined || Math.abs(Number(it.unitPrice) - oldCost) > 1e-9) return it;
          const unit = newCostByPid.get(pid) as number;
          if (Math.abs(Number(it.unitPrice) - unit) < 1e-9) return it;
          itemChanged = true;
          return { ...it, unitPrice: unit, total: Math.round(unit * (Number(it.quantity) || 0) * 100) / 100 };
        });
        if (!itemChanged) return rr;
        repReturnsChanged = true;
        // `totalValue` هو اللي الكشف والشاشة بيقروا منه: من غيره الكشف كان بيطبع ٤٠٠ المخزَّنة
        // بينما السطور بقت ٤٨٠ — المحاسب بيشوف رقم والسطور بتقول رقم تاني.
        const total = items.reduce((sum: number, it: any) => sum + (Number(it.total) || 0), 0);
        const rounded = Math.round(total * 100) / 100;
        return { ...rr, items, total: rounded, totalValue: rounded };
      });
      if (returnsChanged || repReturnsChanged) {
        // الطبقات بتتبنى تاني والمرتجع بتكلفته الجديدة، وسطور البيع بتتحدّث من الطبقات الجديدة.
        for (const pid of pids) {
          const realloc2 = reallocateProductFifo({
            productId: pid,
            invoices: nextInvoices,
            receipts: receiptsForRealloc,
            openingDocs: cur.openingInventoryDocs || [],
            returns: nextReturns,
            adjustments: cur.openingInventoryAdjustments || [],
            repReturns: nextRepReturns,
            layers: nextLayers
          });
          const sumQty = (arr: any[]) => arr.filter((l) => l && l.productId === pid).reduce((x: number, l: any) => x + (Number(l.quantity) || 0), 0);
          if (sumQty(realloc2.layers as any[]) + 0.0001 < sumQty(nextLayers)) continue;
          nextLayers = [...nextLayers.filter((l) => l.productId !== pid), ...realloc2.layers];
          nextInvoices = nextInvoices.map((inv) => {
            if (!(inv.items || []).some((it: any) => it && it.productId === pid)) return inv;
            const items = (inv.items || []).map((it: any, idx: number) => {
              if (!it || it.productId !== pid) return it;
              const lc = realloc2.lineCosts.get(`${inv.id}#${idx}`);
              if (!lc) return it;
              return applyReallocatedLineCost(it, lc);
            });
            return { ...inv, items };
          });
        }
      }
      // الفرق اللي وصل للربح على التكلفة النهائية بعد كل إعادة تخصيص، بالقرش.
      let delta = 0;
      for (const inv of nextInvoices) {
        (inv.items || []).forEach((it: any, idx: number) => {
          const key = `${inv.id}#${idx}`;
          if (!costBeforeByLine.has(key)) return;
          delta += ((Number(it.costAtSale) || 0) - (costBeforeByLine.get(key) as number)) * (Number(it.quantity) || 0);
        });
      }
      delta = Math.round(delta * 100) / 100;
      layers = nextLayers as any;
      invoicesAfterCostEdit = nextInvoices;
      returnsAfterCostEdit = nextReturns;
      repReturnsAfterCostEdit = nextRepReturns;
      if (Math.abs(delta) >= 0.005) {
        costDeltaText = ` | فرق تكلفة المبيعات المرتبطة: ${delta > 0 ? '+' : ''}${Math.round(delta * 100) / 100}`;
      }
      if (cancelledKept > 0) {
        costDeltaText += ` | مرتجعات ملغية محفوظة زي ما هي: ${cancelledKept}`;
      }
    }

    const repricedText = repricedInvoicesText(cur.invoices || [], invoicesAfterCostEdit || []);
    // Named settlement adjustment when edited qty falls below what was sold:
    // a named stock movement (not a silent negative), named in preview + audit.
    const settlementLines: string[] = [];
    for (const [productId, oldQty] of Object.entries(oldQtyByProd)) {
      const consumedQty = consumedByProd[productId] || 0;
      const nextQty = newQtyByProd[productId] || 0;
      if (nextQty < consumedQty - 0.00001) {
        const product = cur.products.find((pp: any) => pp.id === productId);
        const shortQty = Math.round((consumedQty - nextQty) * 10000) / 10000;
        const stockAfter = Number(products.find((pp: any) => pp.id === productId)?.currentStock ?? 0);
        settlementLines.push(`تسوية جرد مسماة: «${product?.name || productId}» كمية مباعة بلا استلام يغطيها ${shortQty}، الرصيد بعد التعديل ${stockAfter}`);
        // لا حركة إضافية: زوج الإلغاء/الجديد فوق بيحمل صافي التغيير كله، وحركة تسوية
        // ثالثة كانت بتحسب العجز مرتين في دفتر الحركات.
      }
    }
    const settlementText = settlementLines.join('\n');
    // M13/M37: معاينة تعديل الاستلام (كمية/تكلفة) قبل الحفظ — إلغاء = بلا كتابة.
    if ((warnings.length || repricedText || costDeltaText || settlementText) && !appConfirm(`معاينة قبل الحفظ:${warnings.length ? '\nراجع أثر تعديل الاستلام قبل الحفظ:\n' + warnings.join('\n') + '\nالكمية اللي اتباعت مش هترجع للمخزون.' : ''}${repricedText ? '\n' + repricedText : ''}${costDeltaText}${settlementText ? '\n' + settlementText : ''}\nإلغاء = لا كتابة. أكمّل الحفظ؟`)) return false;
    const saved = await persist({
      ...cur,
      stockReceipts: cur.stockReceipts.map(r => r.id === id ? newReceipt : r),
      products,
      inventoryLayers: layers,
      invoices: invoicesAfterCostEdit,
      returns: returnsAfterCostEdit,
      representativeReturns: repReturnsAfterCostEdit,
      payments,
      stockMovements: [...editMovements, ...(cur.stockMovements || [])]
    }, {
      action: 'update',
      entity: 'stockReceipt',
      entityId: id,
      // PC-072 (قرار ١٤ ديسمبر): التدقيق كان بيقول الإجمالي بس (300 ← 475) ومفيهوش تكلفة الوحدة،
      // فمين قرا السطر ما يعرفش إن السعر اتغيّر 60→95. الوحدة بتتكتب قبل/بعد.
      details: `المندوب: ${s.representativeName} | (${old ? receiptValueText(old) : '—'} ← ${totalValue})`
        + ` | تكلفة الوحدة: ${(() => {
          const fmt = (rec: any) => ((rec?.items || []) as any[])
            .map((it) => `${it?.productName || it?.productId || 'صنف'}=${Number(it?.unitCost) || 0}`)
            .join('، ') || '—';
          return `${fmt(old)} ← ${fmt({ items: itemsWithCost })}`;
        })()}${costDeltaText}`
        + (nextPaidAmount > totalValue + 0.005
          ? ` | زيادة مدفوعة مقبولة بالتأكيد: ${roundMoney(nextPaidAmount - totalValue)} (المدفوع ${nextPaidAmount} أكبر من إجمالي الاستلام ${totalValue})`
          : '')
        + (repricedText ? ` | ${repricedText}` : '')
        + (settlementText ? ` | ${settlementText}` : '')
    });
    if (!saved.ok) return false;
    if (repricedText) setSaveNotice(repricedText);

    return true;
  };

  const updatePayment = async (id: string, p: Omit<Payment, 'id' | 'createdAt'>): Promise<boolean> => {
    // PC-047: نفس قاعدة الإضافة — تعديل الدفعة بتاريخ مستقبلي مرفوض.
    if (String((p as any).date ?? '').trim() === '') { appAlert('تاريخ الدفعة مطلوب — اكتب التاريخ قبل الحفظ.'); return false; }
    const payEditDateRead = readPaymentDate((p as any).date);
    if (!payEditDateRead.ok) { appAlert(payEditDateRead.message); return false; }
    p = { ...p, date: payEditDateRead.value } as any;
    if (guardAmbiguousMoney([{ label: 'مبلغ الدفعة', raw: (p as any).amount }])) return false;
    // PC-060 (قرار ١٤ ديسمبر): بوابة التاريخ على التعديل كمان، مش على الإنشاء بس.
    {
      const dateCheck = checkDocumentDate((p as any).date, 'تاريخ الدفعة');
      if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
      const futureWarn = futureDateWarning((p as any).date, 'تاريخ الدفعة');
      if (futureWarn && !appConfirm(futureWarn)) return false;
    }
    const cur = dataRef.current;
    // نص مش رقم ما بيتحوّلش: roundMoney('abc') = NaN، والرسالة القديمة كانت بتقول
    // «أكبر من صفر» وهي مش عارفة الرقم أصلاً. الرفض بيسمّي اللي اتكتب، وما بيتحفظش شيء.
    const amountRead = readMoney((p as any).amount);
    if (!amountRead.ok) {
      appAlert(`مبلغ الدفعة «${String((p as any).amount ?? '')}» غير مقروء — لازم رقم، وما اتحفظش شيء.`);
      return false;
    }
    const roundedAmount = Number(amountRead.value);
    if (!(roundedAmount > 0)) {
      appAlert('أدخل مبلغ دفعة أكبر من صفر');
      return false;
    }
    const old = cur.payments.find(x => x.id === id);
    // R-053: تعديل الدفعة كان بيقبل مندوباً غير موجود فيتحرك المبلغ لحساب وهمي.
    if (!cur.representatives.some(x => x.id === p.representativeId)) { appAlert('المندوب المختار غير موجود — لم يُحفظ تعديل الدفعة.'); return false; }
    // PC-016 (قرار ١٤ ديسمبر): دفعة مربوطة باستلام ما تتنقلش لمندوب تاني — كانت بتتنقل
    // والاستلام القديم يفضل بـ`paidAmount = 0`، فالفلوس تتحرك بين مندوبين بالبساطة دي.
    // الرفض بيقول طريق الحل (احذف الدفعة وسجّلها على المندوب الصح).
    if (old && old.stockReceiptId && p.representativeId && String(p.representativeId) !== String(old.representativeId)) {
      appAlert(
        `الدفعة دي مربوطة بفاتورة استلام للمندوب «${old.representativeName || ''}» — ما تتنقلش لمندوب تاني وهي مربوطة.\n`
        + 'احذف الدفعة وسجّلها من جديد على المندوب الصح (الاستلام هيتزامن مع المبلغ الجديد).'
      );
      return false;
    }
    const updLimit = paymentLimitViolation('مبلغ الدفعة', (p as any).amount);
    if (updLimit) { appAlert(updLimit.message); return false; }
    if ((p as any).stockReceiptId) {
      const linkedReceipt = (cur.stockReceipts || []).find(r => r.id === (p as any).stockReceiptId);
      if (!linkedReceipt) { appAlert('فاتورة الاستلام المرتبطة غير موجودة — لم يُحفظ التعديل.'); return false; }
      if (String(linkedReceipt.representativeId) !== String(p.representativeId)) {
        appAlert(`فاتورة الاستلام دي للمندوب «${linkedReceipt.representativeName}» — الدفعة ما تتربطش بيها على مندوب تاني.`);
        return false;
      }
    }
    {
      const repRow = cur.representatives.find(x => x.id === p.representativeId);
      const balBefore = getRepresentativeBalance(p.representativeId, cur).balance;
      const oldAmt = old && String(old.representativeId) === String(p.representativeId) ? Number(old.amount) || 0 : 0;
      const balAfter = roundMoney(balBefore + oldAmt - roundedAmount);
      if (balAfter < -0.005 && balBefore + oldAmt >= -0.005) {
        if (!appConfirm(`الدفعة ${roundedAmount} أكبر من المستحق للمندوب ${repRow?.name || ''} (${roundMoney(balBefore + oldAmt)}) — الزيادة ${roundMoney(-balAfter)} هتبقى للمندوب عندك. تحب تحفظ؟`)) return false;
      }
    }
    const afterUpdate = {
      ...cur,
      payments: cur.payments.map(x => x.id === id ? { ...x, ...p, amount: roundedAmount } : x)
    };
    // PC-016: الاستلام القديم والجديد الاتنين يتزامنوا — تعديل ١٠٠ ← ٢٥٠ كان بيسيب `paidAmount = 100`.
    const res = await persist(syncReceiptPaidAmounts(afterUpdate, [(old as any)?.stockReceiptId || '', (p as any).stockReceiptId || '']), { action: 'update', entity: 'payment', entityId: id, details: `المندوب: ${p.representativeName} | (${old?.amount ?? 0} ← ${roundedAmount})` });
    if (!res.ok) return false;

    return true;
  };

  // Representative Returns (مرتجعات المندوبين) - يخصم من رصيد المندوب والمخزون وطبقات FIFO
  const addRepresentativeReturn = async (
    r: Omit<RepresentativeReturn, 'id' | 'createdAt'>,
    opts?: { replaceId?: string }
  ): Promise<boolean> => {
    // ١٢ ديسمبر (قارئ F): تاريخ مطلوب — الحفظ بلا تاريخ كان بيكتب يوم UTC صامتاً.
    const dateCheck = checkDocumentDate(r.date, 'تاريخ مرتجع المندوب');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
    const futureWarn = futureDateWarning(r.date, 'تاريخ مرتجع المندوب');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    if (guardUnitRates(
      (((r as any).items || []) as any[]).flatMap((it: any, i: number) => [{ label: `سعر بند ${it.productName || i + 1}`, raw: it.unitPrice }])
    )) return false;
    if (guardAmbiguousMoney([
      ...(((r as any).items || []) as any[]).flatMap((it: any, i: number) => [{ label: `إجمالي بند ${it.productName || i + 1}`, raw: it.total }]),
      { label: 'إجمالي المرتجع', raw: (r as any).totalValue }, { label: 'المدفوع', raw: (r as any).paidAmount }
    ])) return false;
    const cur = dataRef.current;
    // تعديل مرتجع مندوب (قرار المالك 2026-12-29): نفس مسار الإنشاء، مع سحب أثر
    // المرتجع القديم (طبقاته بهويتها + كميته) قبل التسعير والتطبيق، فالفرق وحده يتحرك.
    const replacing = opts?.replaceId ? (cur.representativeReturns || []).find(x => x.id === opts.replaceId) : null;
    if (opts?.replaceId && !replacing) {
      appAlert('مرتجع المندوب المطلوب تعديله غير موجود — أعد تحميل الشاشة.');
      return false;
    }
    const rep = cur.representatives.find(x => x.id === r.representativeId);
    if (!rep) {
      appAlert('المندوب المختار غير موجود');
      return false;
    }
    // M8: الاسم من بيانات المندوب — المدخل قد لا يحمله، و«undefined» ممنوعة في أي رسالة
    const repName = String(rep.name || '').trim() || 'المندوب';
    if (!r.items || r.items.length === 0) {
      appAlert(replacing
        ? 'مش ممكن تصفير مرتجع المندوب من نموذج التعديل — لو المرتجع كله غلط احذفه بزر الحذف من القائمة، أو عدّل الكمية/التكلفة.'
        : 'أضف صنفاً واحداً على الأقل');
      return false;
    }
    const qtyByProduct: Record<string, number> = {};
    for (const item of r.items) {
      const repPriceRead = readUnitRate((item as any).unitPrice ?? 0);
      if (!(item.quantity > 0) || (repPriceRead.ok && Number(repPriceRead.value) < 0)) {
        appAlert(`بيانات غير صالحة للصنف "${item.productName}"`);
        return false;
      }
      const product = cur.products.find(p => p.id === item.productId);
      if (!product) {
        appAlert('صنف غير موجود: ' + item.productName);
        return false;
      }
      qtyByProduct[item.productId] = (qtyByProduct[item.productId] || 0) + item.quantity;
    }
    // قاعدة التعديل: طبقات/مخزون ما قبل المرتجع القديم — استعادة أجزائه المستهلكة
    // بهويتها (نفس مسار الحذف وبنفس سقف الفجوة) قبل التسعير، فلا طبقة يتيمة ولا
    // معرّف مكرر (فئة عيب 1.7.58/59)، والتسعير FIFO يرى الطبقات الراجعة.
    let baseLayers: InventoryLayer[] = [...(cur.inventoryLayers || [])];
    const restoredQtyByProduct: Record<string, number> = {};
    if (replacing) {
      const stockSoFar: Record<string, number> = {};
      for (const oldItem of (replacing.items || [])) {
        const oldQty = Number(oldItem.quantity) || 0;
        if (!(oldQty > 0)) continue;
        const prod = cur.products.find(x => x.id === oldItem.productId);
        const stockBefore = (stockSoFar[oldItem.productId] ?? (Number(prod?.currentStock) || 0));
        const targetQty = stockBefore + oldQty;
        const layerQtyNow = baseLayers.filter(l => l.productId === oldItem.productId).reduce((x, l) => x + Number(l.quantity), 0);
        const missingQty = Math.max(0, Math.min(oldQty, targetQty - layerQtyNow));
        const consumedParts = (oldItem as any).consumedLayers;
        let restored = 0;
        if (Array.isArray(consumedParts) && consumedParts.length > 0) {
          const res = restoreConsumedLayers(baseLayers, consumedParts, `rep-ret-${replacing.id}`, missingQty, oldItem.productId);
          baseLayers = res.layers;
          restored = res.restored;
        }
        const leftover = Math.max(0, missingQty - restored);
        if (leftover > 0.00001) {
          baseLayers = pushRestoredLayer(baseLayers, oldItem.productId, leftover, { ...oldItem, costAtSale: (Number((oldItem as any).unitPrice) > 0 ? Number((oldItem as any).unitPrice) : (oldItem as any).costAtSale) }, `rep-ret-${replacing.id}`, replacing.date);
        }
        stockSoFar[oldItem.productId] = targetQty;
        restoredQtyByProduct[oldItem.productId] = (restoredQtyByProduct[oldItem.productId] || 0) + oldQty;
      }
    }
    const effectiveStock = (productId: string) => {
      const prod = cur.products.find(x => x.id === productId);
      return (Number(prod?.currentStock) || 0) + (restoredQtyByProduct[productId] || 0);
    };
    // M38: مرتجع مندوب فوق المخزون يتحفظ بتحذير مسمّى (زي البيع فوق المخزون) — الرصيد
    // بيروح سالب وحركة المخزون بتتسمّى، مش رفض يجمّد خطأ إدخال حقيقي.
    const negativeStockNotes: string[] = [];
    for (const [productId, needed] of Object.entries(qtyByProduct)) {
      const product = cur.products.find(p => p.id === productId)!;
      const stockAvail = effectiveStock(productId);
      if (stockAvail < needed) {
        negativeStockNotes.push(`«${product.name}»: المخزون ${stockAvail} والمرتجع ${needed} — الرصيد بعد الحفظ ${stockAvail - needed} (سالب)`);
      }
    }
    if (negativeStockNotes.length && !appConfirm(`تحذير مخزون سالب:\n${negativeStockNotes.join('\n')}\nأحفظ المرتجع رغم ذلك؟`)) return false;

    // PC-014 (قرار عبدالعظيم ١٤ ديسمبر): **السقف = اللي المندوب استلمه** (مش المخزون)،
    // و**السعر = سعر طبقة الاستلام (FIFO) فقط** — مش سعر حر. كان مرتجع ١٠ من استلام ٥ بسعر ١٠٠
    // بيتحفظ بإجمالي ١٠٠٠ بلا سقف وبلا تأكيد.
    const receivedByProduct: Record<string, number> = {};
    const receivedTotalByProduct: Record<string, number> = {};
    for (const rec of (cur.stockReceipts || [])) {
      if (String((rec as any).representativeId || '') !== String(r.representativeId)) continue;
      const afterReturnDate = String((rec as any).date || '').slice(0, 10) > String(r.date || '').slice(0, 10);
      for (const it of ((rec as any).items || [])) {
        receivedTotalByProduct[it.productId] = (receivedTotalByProduct[it.productId] || 0) + (Number(it.quantity) || 0);
        if (!afterReturnDate) receivedByProduct[it.productId] = (receivedByProduct[it.productId] || 0) + (Number(it.quantity) || 0);
      }
    }
    for (const doc of (cur.openingInventoryDocs || [])) {
      if (!isOpeningDocApproved(doc)) continue;
      const afterReturnDate = String((doc as any).date || (doc as any).openingDate || '').slice(0, 10) > String(r.date || '').slice(0, 10);
      for (const it of ((doc as any).items || [])) {
        if (String(it.representativeId || '') !== String(r.representativeId)) continue;
        receivedTotalByProduct[it.productId] = (receivedTotalByProduct[it.productId] || 0) + (Number(it.quantity) || 0);
        if (!afterReturnDate) receivedByProduct[it.productId] = (receivedByProduct[it.productId] || 0) + (Number(it.quantity) || 0);
      }
    }
    const returnedByProduct: Record<string, number> = {};
    const returnedTotalByProduct: Record<string, number> = {};
    for (const rr of (cur.representativeReturns || [])) {
      if (replacing && String((rr as any).id || '') === String(replacing.id)) continue;
      if (String((rr as any).representativeId || '') !== String(r.representativeId)) continue;
      const afterReturnDate = String((rr as any).date || '').slice(0, 10) > String(r.date || '').slice(0, 10);
      for (const it of ((rr as any).items || [])) {
        returnedTotalByProduct[it.productId] = (returnedTotalByProduct[it.productId] || 0) + (Number(it.quantity) || 0);
        if (!afterReturnDate) returnedByProduct[it.productId] = (returnedByProduct[it.productId] || 0) + (Number(it.quantity) || 0);
      }
    }
    for (const [pid, needed] of Object.entries(qtyByProduct)) {
      const received = receivedByProduct[pid] || 0;
      const already = returnedByProduct[pid] || 0;
      // عالي ٣ (دمج 1.7.67): السقف على المجموع الكلي كمان، مش لحد تاريخ
      // المرتجع بس — مرتجع رجعي بتاريخ بين الاستلام ومرتجع لاحق كان بيعدّي
      // لأن اللاحق خارج الحساب: مستلم ١٠ ومرتجعان ١٠+١٠ والمخزون −١٠.
      // المتاح = الأصغر من (لحد التاريخ) و(المجموع الكلي).
      const available = Math.max(0, Math.min(
        received - already,
        (receivedTotalByProduct[pid] || 0) - (returnedTotalByProduct[pid] || 0)
      ));
      // 1.7.56: استلام صفر سقفُه صفر — مرتجع لمندوب لم يستلم الصنف كان
      // يعدّي بلا سقف (شرط received>0) فينقص دينه ببضاعة لم تأتِ منه.
      if (needed > available + 0.000001) {
        const pName = r.items.find(i => i.productId === pid)?.productName || pid;
        const alreadyTotal = returnedTotalByProduct[pid] || 0;
        appAlert(`المندوب ${repName} استلم ${received} من «${pName}»${already > 0 ? ` وارتجع ${already}` : ''}${alreadyTotal > already ? ` (وإجمالي مرتجعاته ${alreadyTotal} بمرتجعات بعد تاريخ هذا المرتجع)` : ''} — المطلوب ${needed}. المتاح للارتجاع ${available}.`);
        return false;
      }
    }
    {
      const twin = (cur.representativeReturns || []).find((x: any) =>
        (!replacing || String(x.id || '') !== String(replacing.id))
        && String(x.representativeId) === String(r.representativeId)
        && String(x.date || '').slice(0, 10) === String(r.date || '').slice(0, 10)
        && (x.items || []).length === (r.items || []).length
        && (r.items || []).every((it: any) => (x.items || []).some((xi: any) => xi.productId === it.productId && Number(xi.quantity) === Number(it.quantity))));
      if (twin && !appConfirm(`⚠️ فيه مرتجع مندوب مطابق بنفس اليوم وبنفس الأصناف (قيمته ${twin.totalValue}). لو ده نفس المرتجع إلغِ، ولو مرتجع حقيقي تاني كمّل.`)) return false;
    }
    const pricedReturn = priceRepReturnByFifo(
      r.items.map((i:any) => ({ ...i, manualUnitCost: Number(readUnitRate((i as any).manualUnitCost ?? 0).value) || 0 })),
      repKnownLayers({ ...cur, inventoryLayers: baseLayers }, r.representativeId, r.date), { notAfterDate: r.date });
    const repReturnItems: any[] = [];
    let unknownLines = 0;
    let unknownQuantity = 0;
    for (let idx = 0; idx < r.items.length; idx++) {
      const i = r.items[idx]; const line = pricedReturn.lines[idx];
      if (line.unknown) {
        appAlert(`تكلفة ${line.unknownQty} وحدة من «${i.productName || ''}» غير معروفة — اكتب تكلفتها يدويًا قبل الحفظ، ولن يُحفظ المرتجع بفراغ أو صفر.`);
        return false;
      }
      repReturnItems.push({ ...i, quantity: line.quantity, unitPrice: line.unitPrice, total: line.total,
        manualUnitCost: line.manualUnitCost, unknownQty: line.unknownQty, priceSource: line.priceSource });
    }
    const totalValue = roundMoney(repReturnItems.reduce((sum, it) => sum + (Number(it.total) || 0), 0));
    const retId = replacing ? replacing.id : generateId();
    let products = cur.products.map(prod => restoredQtyByProduct[prod.id]
      ? { ...prod, currentStock: Math.round((Number(prod.currentStock) + restoredQtyByProduct[prod.id]) * 10000) / 10000 } : prod);
    let layers = [...baseLayers];
    const newMovements: AppData['stockMovements'] = [];
    const repReturns = [...(cur.representativeReturns || [])];

    for (let idx = 0; idx < r.items.length; idx++) {
      const item = r.items[idx];
      const product = products.find(p => p.id === item.productId);
      const line = pricedReturn.lines[idx];
      const consumedParts:any[] = [...(line.consumedParts||[])];
      for (const part of consumedParts) {
        layers = layers.map((l:any)=>String(l.id)===String(part.layerId)?{...l,quantity:Math.round(((Number(l.quantity)||0)-part.quantity)*1e6)/1e6}:l).filter((l:any)=>Number(l.quantity)>0.000001);
      }
      let unknownLeft = Number(line.unknownQty)||0;
      if (unknownLeft>0) {
        const knownIds=new Set(repKnownLayers({ ...cur, inventoryLayers: baseLayers },r.representativeId,r.date).filter((l:any)=>l.costUnknown!==true).map((l:any)=>String(l.id)));
        for (const l of [...layers].filter((x:any)=>x.productId===item.productId && !knownIds.has(String(x.id))).sort((a:any,b:any)=>String(a.date||'').localeCompare(String(b.date||'')))) {
          if(unknownLeft<=0)break; const take=Math.min(unknownLeft,Number(l.quantity)||0); if(take<=0)continue;
          consumedParts.push({layerId:String(l.id),productId:String(item.productId),quantity:take,unitCost:(l.costUnknown===true?line.manualUnitCost:(Number(l.unitCost)||0)),costUnknown:false,date:l.date,...(typeof l.seq==='number'?{seq:l.seq}:{}),receiptId:l.receiptId,manualCost:true});
          layers=layers.map((x:any)=>x.id===l.id?{...x,quantity:Math.round(((Number(x.quantity)||0)-take)*1e6)/1e6}:x).filter((x:any)=>Number(x.quantity)>0.000001);
          unknownLeft=Math.round((unknownLeft-take)*1e6)/1e6;
        }
        if(unknownLeft>0) consumedParts.push({layerId:'manual:'+retId+':'+String(item.productId),productId:String(item.productId),quantity:unknownLeft,unitCost:line.manualUnitCost,costUnknown:false,date:r.date,manualCost:true});
      }
      const consumed={consumed:consumedParts};
      // AG-P2-M81: **الأجزاء اللي اتخصمت من الطبقات بتتحفظ على سطر المرتجع بهويتها** (id الطبقة،
      // الكمية، التكلفة، التاريخ، الترتيب). قبل كده كانت الهوية تُرمى، فحذف المرتجع كان بيرجّع
      // الكمية بقيمة مجهولة (مفيش `costAtSale` على السطر) أو بمتوسط/سعر بيع — مش بنفس الوحدات.
      if (consumed.consumed.length > 0) {
        repReturnItems[idx] = { ...repReturnItems[idx], consumedLayers: consumed.consumed };
      }
      products = products.map(p =>
        p.id === item.productId
          ? { ...p, currentStock: p.currentStock - item.quantity }
          : p
      );
      newMovements.push({
        id: generateId(),
        productId: item.productId,
        productName: item.productName,
        type: 'return_out',
        quantity: item.quantity,
        reference: retId,
        date: r.date,
        notes: 'مرتجع إلى مندوب: ' + repName + (negativeStockNotes.length ? ' — مخزون سالب بعد المرتجع (مؤكد)' : '')
      });
    }

    const ret: RepresentativeReturn = {
      ...r, representativeName: repName, items: repReturnItems, totalValue, id: retId,
      createdAt: replacing ? replacing.createdAt : new Date().toISOString(),
      ...(replacing ? { updatedAt: new Date().toISOString() } : {}),
      // الوسم على المستند نفسه — الكشف والورق بيقروا منه بدل ما يخمّنوا من السطور.
      ...(unknownLines > 0 ? { costUnknown: true, unknownLines, unknownQuantity } : {})
    };

    const saved = await persist({
      ...cur,
      representativeReturns: replacing
        ? repReturns.map(x => (x.id === replacing.id ? ret : x))
        : [...repReturns, ret],
      products,
      inventoryLayers: layers,
      stockMovements: [...newMovements, ...(cur.stockMovements || []).filter(m => !(replacing && m.reference === replacing.id))]
    }, replacing
      ? { action: 'update_representative_return', entity: 'representativeReturn', entityId: ret.id,
          details: `تعديل مرتجع مندوب | المندوب: ${replacing.representativeName} ← ${repName} | قبل: ${replacing.date} | ${(replacing.items || []).map((i: any) => `${i.productName}×${Number(i.quantity) || 0}`).join('، ')} | القيمة ${getRepresentativeReturnValue(replacing, cur.products) ?? 'غير معروفة'} | بعد: ${ret.date} | ${(ret.items || []).map((i: any) => `${i.productName}×${Number(i.quantity) || 0}`).join('، ')} | القيمة ${totalValue}` }
      : { action: 'create', entity: 'representativeReturn', entityId: ret.id, details: `المندوب: ${repName} | القيمة: ${totalValue}` });
    if (!saved.ok) return false;

    if (unknownLines > 0) {
      // رسالة وقت الحفظ بتسمّي العدد والأثر والإجراء — مش صمت.
      appAlert(`${unknownQuantity} وحدة رجعت بتكلفة غير معروفة — قيمتها مش داخلة في حساب المندوب.`
        + ' عرّف سعر الشراء للصنف من شاشة الأصناف.');
    }
    return true;
  };

  /** تعديل مرتجع مندوب قائم — نفس مسار الإنشاء مع استبدال الأثر القديم بالضبط. */
  const updateRepresentativeReturn = async (
    id: string,
    r: Omit<RepresentativeReturn, 'id' | 'createdAt'>
  ): Promise<boolean> => addRepresentativeReturn(r, { replaceId: id });

  const deleteRepresentativeReturn = async (id: string): Promise<boolean> => {
    const cur = dataRef.current;
    const ret = (cur.representativeReturns || []).find(r => r.id === id);
    if (!ret) return false;
    if (!appConfirm(`حذف مرتجع المندوب «${ret.representativeName}» بتاريخ ${ret.date} وقيمته ${getRepresentativeReturnValue(ret, cur.products) ?? 'غير معروفة'} — الكميات هترجع للمخزون ورصيد المندوب هيزيد بالقيمة. هل أنت متأكد؟`)) return false;

    let products = [...cur.products];
    let layers = [...(cur.inventoryLayers || [])];
    const today = todayLocalDate();
    const cancelMovements: AppData['stockMovements'] = [];

    for (const item of ret.items) {
      const product = products.find(p => p.id === item.productId);
      products = products.map(p =>
        p.id === item.productId
          ? { ...p, currentStock: p.currentStock + item.quantity }
          : p
      );
      // AG-P2-M81: البضاعة ترجع بتكلفة سطرها وقت خروجها (`costAtSale`) وبتاريخه.
      // لا متوسط طبقات (تكلفة بضاعة أخرى) ولا سعر شراء اليوم (يعيد تقييم تاريخ)،
      // ومجهولة ⇒ الكمية ترجع والقيمة لا تُختلق: طبقة موسومة `costUnknown` تُعدّ وتُسمّى.
      // الطبقات لا تسبق العدّ: لو الطبقات القائمة تحمل أصلاً وحدات هذا الصنف، تُستكمل الفجوة فقط
      // حتى يتساوى مجموع الطبقات مع الرصيد، فلا تُقيَّم نفس الوحدة مرتين.
      // AG-P2-M81: الرصيد بعد الإضافة لا قبله — قراءته قبلها كانت تجعل الفجوة صفراً دائماً
      // (الرصيد القديم 0، الطبقات 0 ⇒ min(qty, 0) = 0)، فترجع الوحدات بلا طبقة وبلا قيمة.
      const targetQty = (Number(product?.currentStock) || 0) + (Number(item.quantity) || 0);
      const layerQtyNow = layers.filter(l => l.productId === item.productId).reduce((s, l) => s + Number(l.quantity), 0);
      const missingQty = Math.max(0, Math.min(Number(item.quantity) || 0, targetQty - layerQtyNow));
      // AG-P2-M81 (تقرير ١٢ ديسمبر): المرتجع الجديد محفوظ عليه **الأجزاء اللي اتخصمت من الطبقات**
      // بهويتها، فالترجيع بيعيد نفس الوحدات: نفس الطبقة ونفس التكلفة ونفس التاريخ — مش تقدير.
      // المرتجع القديم (قبل الحفظ) ما لوش أجزاء محفوظة، فبيفضل على السلوك القديم المسمّى.
      const consumedParts = (item as any).consumedLayers;
      let restored = 0;
      if (Array.isArray(consumedParts) && consumedParts.length > 0) {
        const res = restoreConsumedLayers(layers, consumedParts, `rep-ret-${ret.id}`, missingQty, item.productId);
        layers = res.layers;
        restored = res.restored;
      }
      const leftover = Math.max(0, missingQty - restored);
      if (leftover > 0.00001) {
        layers = pushRestoredLayer(layers, item.productId, leftover, { ...item, costAtSale: (Number((item as any).unitPrice) > 0 ? Number((item as any).unitPrice) : (item as any).costAtSale) }, `rep-ret-${ret.id}`, ret.date);
      }
      cancelMovements.push({
        id: generateId(),
        productId: item.productId,
        productName: item.productName,
        type: 'in',
        quantity: item.quantity,
        reference: ret.id,
        date: ret.date || today,
        notes: `إلغاء مرتجع مندوب - إعادة مخزون (مستند ${ret.date || today}، اتنفذ الحذف ${today})`
      });
    }

    const savedRepRet = await persist({
      ...cur,
      representativeReturns: (cur.representativeReturns || []).filter(r => r.id !== id),
      products,
      inventoryLayers: layers,
      stockMovements: [...cancelMovements, ...(cur.stockMovements || [])]
    }, {
      action: 'delete',
      entity: 'representativeReturn',
      entityId: id,
      // PC-058 (قرار ١٤ ديسمبر): سطر الحذف كان بالاسم بس — بلا قيمة ولا كمية ولا تكلفة، فاللي
      // بيقرا السجل ما يعرفش إيه اللي اتمسح. القاعدة: كل حذف/تعديل يحمل الأرقام اللي اتغيّرت.
      details: (() => {
        const items = ((ret as any).items || []) as any[];
        const qty = items.reduce((x, it) => x + (Number(it?.quantity) || 0), 0);
        const value = getRepresentativeReturnValue(ret, cur.products) ?? 0;
        // (١٤ ديسمبر) المرتجع بيخزّن سعر الطبقة في `unitPrice` — كان السطر بيقول «التكلفة: 0».
        const costs = items.map((it) => `${it?.productName || it?.productId || 'صنف'}=${Number(it?.unitCost ?? it?.unitPrice) || 0}`).join('، ');
        return `حذف مرتجع مندوب | ${ret.representativeName} | قبل: القيمة ${Math.round(value * 100) / 100} | بعد: محذوف — القيمة 0 | الكمية: ${Math.round(qty * 10000) / 10000}`
          + ` | سطور: ${items.map((it) => `${it?.productName || it?.productId || 'صنف'}×${Number(it?.quantity) || 0}`).join('، ') || '—'}`
          + (costs ? ` | التكلفة: ${costs}` : '');
      })()
    });
    return savedRepRet.ok === true;
  };

  // Opening Inventory (بضاعة أول المدة)
  // ملاحظة: الـref ده **مش** الحارس الفعلي — `withMutationLock` بيسلسل النداءات فما بيتزامنش
  // نداءان أصلاً. الحماية الحقيقية هي فحص الحالة تحت. سايبه لأنه مش بيضر وممكن يفيد لو التسلسل اتشال.
  const addExpense = async (e: Omit<Expense, 'id' | 'createdAt' | 'updatedAt'>): Promise<boolean> => {
    const dateCheck = checkDocumentDate(e.date, 'تاريخ المصروف');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
    const futureWarn = futureDateWarning(e.date, 'تاريخ المصروف');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    if (guardAmbiguousMoney([{ label: 'مبلغ المصروف', raw: (e as any).amount }])) return false;
    const expLimit = paymentLimitViolation('مبلغ المصروف', (e as any).amount);
    if (expLimit) { appAlert(expLimit.message); return false; }
    const amountRead = moneyAfterGuard(readMoney((e as any).amount), 'مبلغ المصروف');
    if (!amountRead.ok) { appAlert(amountRead.message); return false; }
    if (!(amountRead.value > 0)) { appAlert('أدخل مبلغ مصروف أكبر من صفر'); return false; }
    if (!String(e.category || '').trim()) { appAlert('اختر فئة المصروف'); return false; }
    const cur = dataRef.current;
    const expense: Expense = {
      ...e, amount: roundMoney(amountRead.value), id: generateId(),
      createdAt: new Date().toISOString()
    };
    const res = await persist(
      { ...cur, expenses: [...(cur.expenses || []), expense] },
      { action: 'create', entity: 'expense', entityId: expense.id, details: `${expense.category} | ${expense.amount} | ${expense.date}` }
    );
    return res.ok === true;
  };

  const updateExpense = async (id: string, e: Partial<Expense>): Promise<boolean> => {
    const cur = dataRef.current;
    const old = (cur.expenses || []).find(x => x.id === id);
    if (!old) return false;
    const next: Expense = { ...old, ...e, id: old.id, createdAt: old.createdAt, updatedAt: new Date().toISOString() };
    const dateCheck = checkDocumentDate(next.date, 'تاريخ المصروف');
    if (!dateCheck.ok) { appAlert(dateCheck.message); return false; }
    const futureWarn = futureDateWarning(next.date, 'تاريخ المصروف');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    if (guardAmbiguousMoney([{ label: 'مبلغ المصروف', raw: (e as any).amount ?? old.amount }])) return false;
    const expLimit = paymentLimitViolation('مبلغ المصروف', (next as any).amount);
    if (expLimit) { appAlert(expLimit.message); return false; }
    if (!String(next.category || '').trim()) { appAlert('اختر فئة المصروف'); return false; }
    const amountRead = moneyAfterGuard(readMoney((next as any).amount), 'مبلغ المصروف');
    if (!amountRead.ok) { appAlert(amountRead.message); return false; }
    if (!(amountRead.value > 0)) { appAlert('أدخل مبلغ مصروف أكبر من صفر'); return false; }
    next.amount = roundMoney(amountRead.value);
    const res = await persist(
      { ...cur, expenses: (cur.expenses || []).map(x => x.id === id ? next : x) },
      { action: 'update', entity: 'expense', entityId: id, details: `${old.category} ${old.amount} ← ${next.category} ${next.amount}` }
    );
    return res.ok === true;
  };

  const deleteExpense = async (id: string): Promise<boolean> => {
    const cur = dataRef.current;
    const target = (cur.expenses || []).find(x => x.id === id);
    if (!target) return false;
    if (!appConfirm(`حذف مصروف «${target.category}» بمبلغ ${target.amount} بتاريخ ${target.date} — صافي الربح هيزيد بالمبلغ. هل أنت متأكد؟`)) return false;
    const res = await persist(
      { ...cur, expenses: (cur.expenses || []).filter(x => x.id !== id) },
      { action: 'delete', entity: 'expense', entityId: id, details: `${target.category} | ${target.amount} | ${target.date}` }
    );
    return res.ok === true;
  };

  const openingCommitLockRef = useRef(false);

  const addQuickProducts: AppContextType['addQuickProducts'] = (items, raws) => {
    // AG-P2-D3c: الإضافة السريعة تمرّ على نفس حارس المال — النص الغامض يُرفض بقراءتيه ولا يُضاف صنف
    // قانون واحد للأسعار: نفس الحارس ونفس القارئ اللي بيستخدموا إنشاء الصنف وتعديله (readUnitRate).
    if (guardUnitRates((items || []).flatMap((item, i) => [
      { label: `سعر شراء ${item.name || i + 1}`, raw: (raws && raws[i] && raws[i].purchasePrice) ?? (item as any).purchasePrice },
      { label: `سعر بيع ${item.name || i + 1}`, raw: (raws && raws[i] && raws[i].salePrice) ?? (item as any).salePrice }
    ]))) return [];
    const now = new Date().toISOString();
    // tip31: التحقق قبل الـ`map` — الرفض بيرجع من الدالة، مش من الكولباك.
    const priceByIndex: number[] = [];
    const saleByIndex: number[] = [];
    for (let i = 0; i < items.length; i++) {
      const pr = moneyAfterGuard(readUnitRate((items[i] as any).purchasePrice), 'سعر الشراء');
      if (!pr.ok) { appAlert(pr.message); return []; }
      priceByIndex[i] = roundRateValue(pr.value);
      const sr = moneyAfterGuard(readUnitRate((items[i] as any).salePrice), 'سعر البيع');
      if (!sr.ok) { appAlert(sr.message); return []; }
      saleByIndex[i] = roundRateValue(sr.value);
    }
    const created: Product[] = items.map((item, index) => ({
      id: generateId(),
      name: item.name.trim(),
      tradeName: '',
      activeIngredient: '',
      concentration: '',
      company: (item.company || '').trim(),
      unit: (item.unit || 'عبوة').trim() || 'عبوة',
      purchasePrice: priceByIndex[index],
      salePrice: saleByIndex[index],
      minStock: 0,
      currentStock: 0,
      category: 'insecticide',
      notes: 'أُضيف عبر جرد بضاعة أول المدة',
      createdAt: now,
      updatedAt: now
    }));
    if (created.length === 0) return [];
    const current = loadData();
    const nextData: AppData = {
      ...current,
      products: [...current.products, ...created]
    };
    persist(nextData, { action: 'create', entity: 'product', entityId: created.map(p => p.id).join(','), details: `إضافة سريعة (${created.length} صنف)` });

    return created;
  };

  const acknowledgeOpeningCosts: AppContextType['acknowledgeOpeningCosts'] = async () => {
    const current = loadData();
    const at = new Date().toISOString();
    const nextData: AppData = {
      ...current,
      settings: { ...current.settings, openingCostSelfEntryAckAt: at }
    };
    const res = await persist(nextData, {
      action: 'update',
      entity: 'settings',
      entityId: 'settings',
      details: `إقرار المالك: يدخل تكاليف بضاعة أول المدة بنفسه بلا كلمة سر أرباح (${at})`
    });
    return !!res.ok;
  };

  const saveOpeningDraft = (doc: OpeningInventoryDocument): OpeningInventoryDocument => {
    const current = loadData();
    const existing = current.openingInventoryDocs || [];
    const existingRecord = existing.find(d => d.id === doc.id);
    if (existingRecord && isOpeningDocApproved(existingRecord)) {
      throw new Error('لا يمكن تعديل مستند بضاعة أول المدة بعد اعتماده');
    }
    const totals = recalcOpeningDocTotals(doc.items || []);
    const updated: OpeningInventoryDocument = {
      ...doc,
      ...totals,
      status: 'draft',
      updatedAt: new Date().toISOString()
    };
    const exists = existing.some(d => d.id === updated.id);
    const nextDocs = exists
      ? existing.map(d => (d.id === updated.id ? updated : d))
      : [updated, ...existing];
    persist({ ...current, openingInventoryDocs: nextDocs });
    return updated;
  };

  const deleteOpeningDraft = (id: string) => {
    const current = loadData();
    const target = (current.openingInventoryDocs || []).find(d => d.id === id);
    if (!target || isOpeningDocApproved(target)) return;
    persist({
      ...current,
      openingInventoryDocs: (current.openingInventoryDocs || []).filter(d => d.id !== id)
    }, { action: 'delete', entity: 'openingInventoryDraft', entityId: id, details: target.docNumber });

  };

  const approveOpeningInventory: AppContextType['approveOpeningInventory'] = async (doc, approverName) => {
    if (openingCommitLockRef.current) {
      return { ok: false, error: 'جارٍ تنفيذ الاعتماد بالفعل، يرجى الانتظار...' };
    }
    // الحماية الفعلية من الضغط المزدوج: الحالة نفسها، مش الـref. `withMutationLock` بيسلسل
    // النداءات فالتاني بيبدأ بعد ما الأول خلص — فلو الأول اعتمد، التاني لازم يلاقي الحالة دي.
    // (الفحص في الشاشة بيقرا `data` وقت الرسم، وده بيبقى قديماً في الضغطة التانية.)
    if ((dataRef.current.openingInventoryDocs || []).some((d: any) => d && isOpeningDocApproved(d))) {
      return { ok: false, error: 'تم اعتماد مستند بضاعة أول المدة مسبقاً. استخدم خيار التسوية أو إضافة دفعة إضافية.' };
    }
    // م8: تكلفة الوحدة معدَّل لا مبلغ — تُقرأ بأربع خانات (readUnitRate) لا بقرشين، وإلا ضاع نصف قرش
    // في كل وحدة. والفحص يمرّ على نفس حارس كل مسار كتابة (`guardUnitRates`) لا نسخة خامسة منه،
    // ويجمّع كل الأسطر الغامضة في تنبيه واحد لأن المستند بيتقرا كله مرة واحدة.
    const docItems: any[] = (doc as any).items || [];
    if (guardUnitRates(docItems
      .map((it: any, i: number) => ({ label: `السطر ${i + 1} (${(it && it.productName) || 'صنف'})`, raw: it && it.unitCost }))
      .filter((f: { raw: unknown }) => !(f.raw === null || f.raw === undefined || f.raw === '' || typeof f.raw === 'number')),
      true
    )) {
      // الحارس أظهر تنبيه واحداً بكل الأسطر الغامضة/غير المقروءة قبل أي كتابة.
      return { ok: false, error: 'تكلفة وحدة غامضة أو غير مقروءة — صحّحها قبل الاعتماد.' };
    }
    openingCommitLockRef.current = true;
    const prevSnapshot = loadData();
    try {
      const normalizedDoc: any = {
        ...doc,
        items: docItems.map((it: any) => {
          if (!it || typeof it !== 'object') return it;
          if (it.unitCost === null || it.unitCost === undefined || it.unitCost === '') return it;
          const value = typeof it.unitCost === 'number' ? it.unitCost : moneyAfterGuard(readUnitRate(it.unitCost));
          return { ...it, unitCost: Math.round((Number(value) + Number.EPSILON) * 10000) / 10000 };
        })
      };
      const result = applyOpeningInventoryToData(prevSnapshot, normalizedDoc, approverName || 'مدير النظام');
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      // M4: النسخة المرجعية تتزامن فوراً زي persist — عملية تالية مباشرة (دفعة للمندوب)
      // لازم تشوف مستند أول المدة ودَينه، لا حالة ما قبل الاعتماد.
      dataRef.current = result.nextData;
      setData(result.nextData);
      const flushRes = await flushToSqlite(result.nextData);
      if (!flushRes.success) {
        // استرجاع الحالة السابقة بالكامل عند فشل قاعدة البيانات (ضمان الذرية)
        saveData(prevSnapshot);
        dataRef.current = prevSnapshot;
        setData(prevSnapshot);
        return { ok: false, error: flushRes.error || 'فشل الحفظ في قاعدة البيانات — تم التراجع عن العملية بالكامل' };
      }
      return { ok: true, doc: result.approvedDoc };
    } finally {
      openingCommitLockRef.current = false;
    }
  };

  const addOpeningAdjustment: AppContextType['addOpeningAdjustment'] = async (input) => {
    if (openingCommitLockRef.current) {
      return { ok: false, error: 'جارٍ تنفيذ عملية مخزنية أخرى، يرجى الانتظار...' };
    }
    // PC-071 (قرار ١٤ ديسمبر): التسوية بتاريخ فاضي كانت بتتحفظ (`ok:true` و`date:""`)،
    // بينما تعديل الاستلام وأول المدة بيرفضوا. البوابة واحدة على الثلاثة.
    const adjDateCheck = documentDateCheckIfProvided(String((input as any).date ?? ''), 'تاريخ التسوية');
    if (!adjDateCheck.ok) return { ok: false, error: adjDateCheck.message };
    // PDF16 (٣): تسوية أول المدة بنفس سقوف المستند — فرق كمية/تكلفة فوق السقف يُرفض.
    {
      const adjLimit = stockDocumentLimitViolation({
        items: (((input as any).lines || []) as any[]).map((l: any) => ({
          productName: l.productName || l.productId, quantity: l.deltaQuantity, unitCost: l.unitCost
        }))
      }, 'تسوية بضاعة أول المدة');
      if (adjLimit) return { ok: false, error: adjLimit.message };
    }
    openingCommitLockRef.current = true;
    const prevSnapshot = loadData();
    try {
      const result = applyOpeningAdjustmentToData(prevSnapshot, input);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      dataRef.current = result.nextData;
      setData(result.nextData);
      const flushRes = await flushToSqlite(result.nextData);
      if (!flushRes.success) {
        saveData(prevSnapshot);
        dataRef.current = prevSnapshot;
        setData(prevSnapshot);
        return { ok: false, error: flushRes.error || 'فشل حفظ التسوية في قاعدة البيانات — تم التراجع بالكامل' };
      }
      return { ok: true, adjustment: result.adjustment };
    } finally {
      openingCommitLockRef.current = false;
    }
  };

  // Settings & Password Auth
  const verifyProfitPassword = async (password: string): Promise<{ valid: boolean; hasPassword: boolean }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.authVerifyProfitPassword) {
      const res = await window.electronAPI.authVerifyProfitPassword(password);
      return { valid: !!res?.valid, hasPassword: !!res?.hasPassword };
    }
    const cur = dataRef.current;
    // قرار المالك (١٤ ديسمبر): مفيش كلمة افتراضية — مفيش مخزَّن = تعيين إجباري، ومفيش كلمة بتفتح.
    const check = checkProfitPassword(password, cur.settings.profitPassword);
    return { valid: check.valid, hasPassword: check.hasPassword };
  };

  const setProfitPassword = async (oldPassword: string, newPassword: string): Promise<{ success: boolean; error?: string }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.authSetProfitPassword) {
      const res = await window.electronAPI.authSetProfitPassword(oldPassword, newPassword);
      if (res?.success) {
        const latest = loadData();
        const next = {
          ...latest,
          settings: { ...latest.settings, profitPassword: '', hasProfitPassword: true }
        };
        const normalized = setRestoredDataInMemory(next);
        dataRef.current = { ...normalized };
        setData(dataRef.current);
      }
      return res;
    }
    const cur = dataRef.current;
    const storedPwd = String(cur.settings.profitPassword || '').trim();
    const setupNeeded = !cur.settings.hasProfitPassword || !storedPwd || isLegacyDefaultStored(storedPwd);
    if (!setupNeeded && oldPassword !== cur.settings.profitPassword) {
      return { success: false, error: 'كلمة المرور الحالية غير صحيحة' };
    }
    const newCheck = validateNewProfitPassword(newPassword);
    if (!newCheck.ok) {
      return { success: false, error: newCheck.message };
    }
    persist({
      ...cur,
      settings: { ...cur.settings, profitPassword: newPassword, hasProfitPassword: true }
    });
    return { success: true };
  };

  const regenerateProfitRecoveryCode = async (password: string): Promise<any> => {
    if (typeof window !== 'undefined' && window.electronAPI?.authRegenerateProfitRecovery) {
      return window.electronAPI.authRegenerateProfitRecovery(password);
    }
    return { success: false, error: 'كود الاسترداد متاح في نسخة الكمبيوتر فقط' };
  };
  const resetProfitPasswordWithRecoveryCode = async (code: string, newPassword: string): Promise<any> => {
    if (typeof window !== 'undefined' && window.electronAPI?.authResetProfitRecoveryCode) {
      const res = await window.electronAPI.authResetProfitRecoveryCode(code, newPassword);
      if (res?.success) {
        const latest = loadData();
        const normalized = setRestoredDataInMemory({ ...latest, settings: { ...latest.settings, profitPassword: '', hasProfitPassword: true } });
        dataRef.current = { ...normalized }; setData(dataRef.current);
      }
      return res;
    }
    return { success: false, error: 'الاسترداد متاح في نسخة الكمبيوتر فقط' };
  };
  const resetProfitPasswordWithDeveloperCode = async (token: string, newPassword: string): Promise<any> => {
    if (typeof window !== 'undefined' && window.electronAPI?.authResetProfitDeveloperCode) {
      const res = await window.electronAPI.authResetProfitDeveloperCode(token, newPassword);
      if (res?.success) {
        const latest = loadData();
        const normalized = setRestoredDataInMemory({ ...latest, settings: { ...latest.settings, profitPassword: '', hasProfitPassword: true } });
        dataRef.current = { ...normalized }; setData(dataRef.current);
      }
      return res;
    }
    return { success: false, error: 'الاسترداد متاح في نسخة الكمبيوتر فقط' };
  };
  const getProfitRecoveryDeviceCode = async (): Promise<any> => {
    if (typeof window !== 'undefined' && window.electronAPI?.authProfitRecoveryDevice) {
      return window.electronAPI.authProfitRecoveryDevice();
    }
    return { success: false };
  };

  const clearAllData = async (password: string): Promise<boolean> => {
    const cur = dataRef.current;
    // قرار ١٤ ديسمبر: المسح محتاج كلمة حقيقية عيّنها المحل — الافتراضية القديمة مش كلمة.
    const hasPwd = !!cur.settings.hasProfitPassword;
    if (!hasPwd) {
      appAlert('عيّن كلمة مرور الأرباح من صفحة الأرباح أولاً — مفيش كلمة افتراضية');
      return false;
    }
    const authRes = await verifyProfitPassword(password);
    if (!authRes.hasPassword) {
      appAlert('عيّن كلمة مرور الأرباح من صفحة الأرباح أولاً');
      return false;
    }
    if (!authRes.valid) {
      appAlert('كلمة مرور الأرباح غير صحيحة');
      return false;
    }
    // A10: نص صادق — نسخة أمان باسمها هي طريق الرجوع الوحيد، والتفعيل يفضل.
    if (!appConfirm('سيتم حذف جميع البيانات — العملاء والأصناف والفواتير وكل الحركات وسجل التدقيق، واسم المحل وشعاره وكلمة سر الأرباح وفئات المصروفات وحالة الإشعارات. التفعيل هيفضل زي ما هو.\nقبل الحذف هتتعمل نسخة أمان كاملة باسم pre-clear-all-…agpbackup في مجلد نسخ الأمان، وهي طريق الرجوع الوحيد.\nهل أنت متأكد؟')) return false;
    if (!appConfirm('تأكيد أخير: حذف كل البيانات ما عدا التفعيل، والرجوع من نسخة الأمان pre-clear-all-…agpbackup بس.')) return false;
    const deleteAutoBackups = appConfirm('أحذف كمان النسخ الاحتياطية التلقائية القديمة من الجهاز؟ (نسخة ما قبل المسح هتفضل وهي طريق الرجوع)');
    const clearLocalState = () => {
      try {
        // كل مفاتيح التخزين المحلي تتمسح ما عدا علامة ساعة التجربة (سلامة التجربة).
        const keep = new Set(['agri-trial-high-water-ms']);
        const keys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && !keep.has(k)) keys.push(k);
        }
        const keepDark = localStorage.getItem('darkMode');
        keys.forEach((k) => localStorage.removeItem(k));
        if (keepDark !== null) localStorage.setItem('darkMode', keepDark);
      } catch { /* التخزين غير متاح */ }
      // سمة الجهاز لا تُزامن كاختيار؛ الصريح المحفوظ وحده يخرج.
      syncUiPreferencesNow(darkMode);
    };

    if (typeof window !== 'undefined' && window.electronAPI?.authClearAllData) {
      const res = await window.electronAPI.authClearAllData(password, { deleteAutoBackups });
      if (!res?.success || !res.data) {
        appAlert(res?.error || 'تعذّر حذف البيانات');
        return false;
      }
      clearLocalState();
      const normalized = setRestoredDataInMemory(res.data);
      dataRef.current = { ...normalized };
      setData(dataRef.current);
      // AG-P1-M09: يُقال للمحل أين نسخة ما قبل المسح، فهي طريقه الوحيد للرجوع
      appAlert(
        'تم حذف جميع البيانات' +
        (res.safetyCopyPath ? `\n\nنسخة كاملة من بياناتك قبل الحذف محفوظة في:\n${res.safetyCopyPath}\nوهي طريق الرجوع الوحيد.` : '') +
        // PC-031 (جولة ب): لو تشفير النسخة مش كامل على الجهاز ده، المحل يعرف بالحرف
        // بدل ما يفتكر إنها محمية. للنقل لجهاز تاني: تصدير نسخة بكلمة سر.
        ((res as any).safetyCopyWarning ? `\n\n⚠️ ${String((res as any).safetyCopyWarning)}` : '') +
        ((res as any).remainingBackupsNote ? `\n\n${String((res as any).remainingBackupsNote)}` : '')
      );
      return true;
    }

    const latestCur = dataRef.current;
    // A10 (ويب): الهوية تتصفّر زي سطح المكتب، والتفعيل والتجربة بس يفضلوا.
    const keepSettings = { ...latestCur.settings, name: '', phone: '', address: '', logo: '', profitPassword: '', hasProfitPassword: false, invoicePaperSize: '' };
    const keepLicense = { ...latestCur.license };
    const keepTrial = latestCur.trialStart;
    const empty = {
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
      expenses: [],
      stockMovements: [],
      openingInventoryDocs: [],
      openingInventoryAdjustments: [],
      settings: keepSettings,
      license: keepLicense,
      auditLogs: [],
      trialStart: keepTrial
    };
    clearLocalState();
    persist(empty as any);
    appAlert('تم حذف جميع البيانات ما عدا التفعيل');
    return true;
  };

  const updateSettings = (s: Partial<CompanySettings>) => {
    const cur = dataRef.current;
    const { profitPassword: _ignorePlaintext, ...safeUpdates } = s;
    persist({ ...cur, settings: { ...cur.settings, ...safeUpdates } });
  };

  // License sync stub — التفعيل الحقيقي عبر activateLicenseSecure (Ed25519 في Electron)
  const activateLicense = (_code: string, _machineId: string): boolean => {
    return false;
  };

  /** تفعيل عبر التوقيع الرقمي (Ed25519) داخل العملية الرئيسية لـ Electron */
  const activateLicenseSecure = async (code: string, machineId: string): Promise<{ ok: boolean; message: string; state?: string; canWrite?: boolean }> => {
    if (typeof window !== 'undefined' && (window as any).electronAPI?.licenseValidate) {
      const result = await (window as any).electronAPI.licenseValidate(code, machineId);
      if (result.valid) {
        const cur = dataRef.current;
        const mappedType: 'permanent' | 'yearly' | 'temporary' =
          result.type === 'yearly'
            ? 'yearly'
            : result.type === 'temporary'
              ? 'temporary'
              : 'permanent';
        persist({
          ...cur,
          license: {
            activated: true,
            type: mappedType,
            machineId,
            activatedAt: new Date().toISOString(),
            expiresAt: result.expiresAt,
            licenseCode: code.replace(/\s+/g, '')
          }
        });
        // بند HPQW: الحكم من آلة الحالة اللي رجعت مع الرد، مش `true` مكتوبة بإيد.
        setLicenseValid(result.state === 'valid');
        setTrialDaysLeft(getTrialDaysLeft());
        return { ok: true, message: result.message };
      }
      // A5: الرفض ما يمسّش حكم المحل — الرد بيحمل حكم الصف المخزَّن (state)، فمحل دافع
      // يفضل valid وشارة التجربة ما تشتغلش بسبب كود غلط. غياب state = الحكم القديم يفضل.
      if (typeof result.state === 'string' && result.state) {
        setLicenseValid(result.state === 'valid');
      }
      setTrialDaysLeft(getTrialDaysLeft());
      return { ok: false, message: result.message || 'كود غير صالح', state: result.state, canWrite: result.canWrite };
    }
    // Fallback
    const ok = activateLicense(code, machineId);
    return { ok, message: ok ? 'تم التفعيل' : 'كود غير صالح' };
  };

  const toggleDarkMode = () => setDarkMode(d => {
    try { localStorage.setItem('darkMode', String(!d)); } catch { /* ignore */ }
    return !d;
  });
  const setDarkModeExplicit = (val: boolean) => {
    try { localStorage.setItem('darkMode', String(!!val)); } catch { /* ignore */ }
    setDarkMode(!!val);
  };
  const applyRestoredState = (restoredRaw: any, restoredDarkMode?: boolean | null, dateOpts?: { acceptFuture?: boolean }) => {
    // قرار ١٤ ديسمبر: تواريخ الاستعادة بتتطبّع في `setRestoredDataInMemory` — والمستقبلي بيتحفظ
    // بتأكيد المحل الصريح بس (الشاشة بتسأل قبل النداء ده).
    const normalized = setRestoredDataInMemory(restoredRaw, dateOpts || {});
    dataRef.current = { ...normalized };
    setData(dataRef.current);
    setTrialDaysLeft(getTrialDaysLeft());
    setLicenseValid(isLicenseValid());
    if (typeof restoredDarkMode === 'boolean') {
      try { localStorage.setItem('darkMode', String(restoredDarkMode)); } catch { /* ignore */ }
      setDarkMode(restoredDarkMode);
    } else if (restoredDarkMode === null) {
      // النسخة بلا اختيار صريح: متابعة جهاز الاستعادة، ومسح اختيار سابق.
      try { localStorage.removeItem('darkMode'); } catch { /* ignore */ }
      try { setDarkMode(!!window.matchMedia?.('(prefers-color-scheme: dark)').matches); }
      catch { setDarkMode(false); }
    }
    // ٤٢(ج): إعداد النسخ التلقائي مش جزء من البيانات المستعادة، فبعد أي استعادة بنقرا حالته
    // الحقيقية من العملية الرئيسية ونقولها. بنقول بس — الإعداد نفسه ما بيتغيّرش.
    setRestoreBackupNotice(null);
    void (async () => {
      try {
        const cfg = await window.electronAPI?.backupConfigGet?.();
        if (!cfg) return;
        const notice = restoreBackupNotice({
          autoBackupEnabled: cfg.enabled === true,
          lastBackupAt: cfg.lastBackupAt || cfg.lastBackupDate || ''
        });
        setRestoreBackupNotice(notice ? { text: notice.text, autoOff: notice.autoOff } : null);
      } catch { /* لافتة مش عرض حياة — فشل قراءة الإعداد ما يوقفش الاستعادة */ }
    })();
  };
  const dismissMigrationNotice = async () => {
    try {
      await window.electronAPI?.dbDismissMigrationNotice?.();
    } catch { /* ignore */ }
    const cur = dataRef.current;
    if (cur.migrationNotice) {
      const { migrationNotice: _removed, ...rest } = cur;
      const next = setRestoredDataInMemory(rest);
      dataRef.current = { ...next };
      setData(dataRef.current);
    }
  };
  const retrySaveStorage = async (): Promise<boolean> => {
    const res = await flushToSqlite();
    if (res.success) setSaveError(null);
    return res.success;
  };
  const dismissSaveError = () => setSaveError(null);
  const dismissSaveNotice = () => setSaveNotice(null);
  // إقرار إشعار عدّاد الفواتير: يمسح الحقل ثم ملف الإشعار — لا شيء غيره يمحو الملف.
  const acknowledgeInvoiceSeqNotice = useCallback(async () => {
    setInvoiceSeqNotice(null);
    try { await acknowledgeInvoiceSeqWarning(); } catch { /* ignore */ }
  }, []);
  const storageMode = getStorageMode();

  // AG-P2-M19/N1: الحركات تُنفَّذ واحدة بعد الأخرى. حركتان تبدآن في نفس اللحظة (دبل كليك، أو فاتورة
  // ثم عميل قبل أن تُؤكَّد الأولى) كانتا تقرآن نفس الحالة قبل وصول أي حفظ، فتُبنى الحمولة الثانية على
  // أساس قديم ويُكتب الأخير وحده — فيضيع ما قبله بصمت. الطابور لا يغيّر عدد الكتابات ولا زمنها.
  const writeGate = useRef(createWriteGate()).current;
  const legacyWrites = useRef(new Map<string, Promise<unknown>>()).current;
  const serialized = <T extends (...args: any[]) => any>(fn: T): T => ((...args: any[]) => {
    const execute = () => withMutationLock(() => fn(...args));
    const request = writeRequest();
    if (request) return writeGate(fn.name, request, execute);
    // Legacy untagged calls have no intent identity, so they get the net only
    // where a duplicate creates a second record. Updates, deletes and approvals
    // already carry their own state guards, and those must keep reporting the
    // real outcome to the screen instead of borrowing the first call's answer.
    if (!/^add[A-Z]/.test(fn.name)) return execute();
    let key: string;
    try { key = `${fn.name}|${JSON.stringify(args)}`; } catch { return execute(); }
    const existing = legacyWrites.get(key);
    if (existing) return existing;
    const task = execute().finally(() => { if (legacyWrites.get(key) === task) legacyWrites.delete(key); });
    legacyWrites.set(key, task);
    return task;
  }) as unknown as T;

  // ── ربط الموبايل: تطبيق طابور العمليات ────────────────────────────────
  // السيرفر ما بيكتبش في جداول الشغل (ورقة التصميم §2): بيحط العملية في الطابور، وهنا بنطبّقها
  // بنفس دوال البرنامج ونحفظ. العملية ما بتتعلمش «اتطبقت» غير لما الحفظ ينجح.
  const syncApplyRef = useRef<(op: any) => Promise<boolean>>(async () => false);
  syncApplyRef.current = async (op: any) => {
    const kind = String(op && op.kind ? op.kind : '');
    // PC-003 (قرار ١٤ ديسمبر): عملية المزامنة الواحدة تتطبّق **مرة واحدة**. كان الجهاز لو قفل بين
    // التطبيق و`syncMarkApplied`، العملية تفضل pending وتتطبّق تاني في أول دورة بعد التشغيل —
    // مقاس: تحصيل ٢٠٠ بقى تحصيلين ٢٠٠+٢٠٠ بلا تنبيه، ونفس الشيء للفاتورة (خصم مخزون مضاعف)
    // وللمرتجع (رد مخزون وتخفيض مديونية مضاعف). الوسم `syncOpId` بيتكتب **على المستند نفسه**،
    // فأي `opId` موجود على مستند بيتجاهل بهدوء وبيتسجل سطر في سجل التشغيل.
    const opId = String(op && op.opId ? op.opId : '');
    if (opId) {
      const cur0 = dataRef.current;
      // PC-003 (١٥ ديسمبر): الوسم بقى على المنتج والعميل كذلك، والفحص بيشملهما.
      const already = [...(cur0.invoices || []), ...(cur0.returns || []), ...(cur0.collections || []),
        ...(cur0.products || []), ...(cur0.customers || [])]
        .some((d: any) => String(d && d.syncOpId ? d.syncOpId : '') === opId);
      const ledger = (cur0 as any).appliedSyncOpIds;
      if (Array.isArray(ledger) && ledger.map(String).includes(opId)) return true; // R-002 سجل العمليات المطبقة
      if (already) {
        console.info('[sync] عملية مكررة اتجاهلت (نفس opId موجود على مستند):', opId, kind);
        return true;
      }
    }
    const tag = <T extends object>(obj: T): T => (opId ? ({ ...(obj as any), syncOpId: opId } as T) : obj);
    if (kind === 'invoice.create') {
      const input = syncInvoiceInput(op);
      const applied = await withMutationLock(() => {
        pendingInvoiceNumberRef.current = op && op.invoiceNumber ? String(op.invoiceNumber) : '';
        return addInvoice(tag(input.invoice), input.paidAmount);
      });
      // متوسط ٣١: تحذير الخصم المقصوص يظهر مقروءاً بعد الحفظ، لا يضيع.
      if (applied && input.discountWarning) setSaveNotice(input.discountWarning);
      return applied;
    }
    if (kind === 'return.create') return withMutationLock(() => addReturn(tag(syncReturnInput(op)) as any));
    if (kind === 'collection.create') return withMutationLock(() => addCollection(tag(syncCollectionInput(op)) as any));
    if (kind === 'product.update') {
      const p = (op && op.payload) || {};
      // ملاحظة قبل التسليم (٣٠ ديسمبر): عملية قديمة في الطابور حاملة
      // currentStock مختلف مع حقل مشروع كانت بتترفض كلها وتفضل في
      // الطابور. حقول الصدى المحمية تُنزع هنا كمان (الرصيد ما يتكتبش
      // من تعديل أبداً) والمشروع يتطبق. تعديل الشاشة المباشر لسه مرفوض.
      const { currentStock: _cs, id: _pid, createdAt: _ca, updatedAt: _ua, ...fields } = (p.fields || {}) as any;
      return serialized(updateProduct)(String(p.productId || ''), { ...fields, ...(opId ? { syncOpId: opId } : {}) } as any);
    }
    if (kind === 'customer.update') {
      const p = (op && op.payload) || {};
      const { id: _cid, createdAt: _cca, updatedAt: _cua, ...fields } = (p.fields || {}) as any;
      return serialized(updateCustomer)(String(p.customerId || ''), { ...fields, ...(opId ? { syncOpId: opId } : {}) } as any);
    }
    return false;
  };

  /**
   * خطاف اختبار (قرار ١٤ ديسمبر): تشغيل دورة تطبيق الطابور من الهيكل بلا Electron.
   * حلقة `drain` تحت مربوطة بـ`window.electronAPI.syncPendingOps`، فالهيكل ما بيوصلهاش
   * والعمليات بتفضل في الطابور (تحصيلات = ٠). الخطاف ده بينادي نفس `syncApplyRef` بنفس الترتيب،
   * فالتطبيق والوسم والفلتر المكرر هم نفس الكود بالحرف. متاح في وضع الاختبار بس.
   */
  const applyQueuedSyncOpsForTest = async (ops: any[]) => {
    const results: { opId: string; ok: boolean }[] = [];
    for (const op of Array.isArray(ops) ? ops : []) {
      let ok = false;
      try { ok = await syncApplyRef.current(op); } catch { ok = false; }
      results.push({ opId: String((op && op.opId) || ''), ok });
    }
    return results;
  };

  useEffect(() => {
    const api = typeof window !== 'undefined' ? (window as any).electronAPI : null;
    if (!api || !api.syncPendingOps || !storageReady) return;
    let stopped = false;
    let running = false;
    const drain = async () => {
      if (running || stopped) return;
      running = true;
      try {
        const res = await api.syncPendingOps();
        const ops = res && Array.isArray(res.ops) ? res.ops : [];
        for (const op of ops) {
          if (stopped) break;
          let ok = false;
          try { ok = await syncApplyRef.current(op); } catch { ok = false; }
          try { await api.syncMarkApplied([op.opId], ok ? null : 'apply_failed'); } catch { /* الطابور بيفضل pending */ }
          if (!ok) setSaveNotice(syncFailureMessage(String(op && op.kind ? op.kind : '')));
        }
      } catch { /* الحفظ نفسه بيبلّغ عن فشله */ }
      finally { running = false; }
    };
    const unsub = api.onSyncEvent
      ? api.onSyncEvent((event: any) => {
          if (event && (event.kind === 'ops-pending' || event.kind === 'server-started')) drain();
        })
      : null;
    const timer = setInterval(drain, 15000);
    drain();
    return () => { stopped = true; if (unsub) unsub(); clearInterval(timer); };
  }, [storageReady]);

  return (
    <AppContext.Provider value={{
      data, refresh,
      resolveMoneyMark: serialized(resolveMoneyMark), addCustomer: serialized(addCustomer), updateCustomer: serialized(updateCustomer), deleteCustomer: serialized(deleteCustomer), restoreRepresentative: serialized(restoreRepresentative), reassignOpeningLines: serialized(reassignOpeningLines),
      addRepresentative: serialized(addRepresentative), updateRepresentative: serialized(updateRepresentative), deleteRepresentative: serialized(deleteRepresentative),
      addProduct: serialized(addProduct), updateProduct: serialized(updateProduct), deleteProduct: serialized(deleteProduct), assignUnknownLayer: serialized(assignUnknownLayer),
      addInvoice: serialized(addInvoice), updateInvoice: serialized(updateInvoice), markInvoicePrinted: serialized(markInvoicePrinted), deleteInvoice: serialized(deleteInvoice),
      addCollection: serialized(addCollection), deleteCollection: serialized(deleteCollection),
      addCustomerSettlement: serialized(addCustomerSettlement), updateCustomerSettlement: serialized(updateCustomerSettlement), deleteCustomerSettlement: serialized(deleteCustomerSettlement),
      addReturn: serialized(addReturn), deleteReturn: serialized(deleteReturn), updateReturn: serialized(updateReturn),
      addStockReceipt: serialized(addStockReceipt), deleteStockReceipt: serialized(deleteStockReceipt), updateStockReceipt: serialized(updateStockReceipt),
      applySyncOp: (op: any) => syncApplyRef.current(op),
      // خطاف الهيكل — في وضع الإنتاج بيتشال من القيمة (undefined) عشان ما يبقاش باباً في نسخة البيع
      applyQueuedSyncOps: process.env.NODE_ENV === 'production' ? undefined : applyQueuedSyncOpsForTest,
      setDialogSeam: process.env.NODE_ENV === 'production' ? undefined : __setDialogSeamForTest, addPayment: serialized(addPayment), deletePayment: serialized(deletePayment), updatePayment: serialized(updatePayment),
      addRepresentativeReturn: serialized(addRepresentativeReturn), updateRepresentativeReturn: serialized(updateRepresentativeReturn), deleteRepresentativeReturn: serialized(deleteRepresentativeReturn),
      addExpense: serialized(addExpense), updateExpense: serialized(updateExpense), deleteExpense: serialized(deleteExpense),
      saveOpeningDraft: serialized(saveOpeningDraft), deleteOpeningDraft: serialized(deleteOpeningDraft), approveOpeningInventory: serialized(approveOpeningInventory), addOpeningAdjustment: serialized(addOpeningAdjustment), addQuickProducts: serialized(addQuickProducts),
      updateSettings: serialized(updateSettings), verifyProfitPassword, setProfitPassword: serialized(setProfitPassword), regenerateProfitRecoveryCode, resetProfitPasswordWithRecoveryCode, resetProfitPasswordWithDeveloperCode, getProfitRecoveryDeviceCode, acknowledgeOpeningCosts, clearAllData: serialized(clearAllData),
      trialDaysLeft, licenseValid, activateLicense, activateLicenseSecure: serialized(activateLicenseSecure),
      storageReady, storageError, saveError, saveErrorRetryable, saveNotice, invoiceSeqNotice, acknowledgeInvoiceSeqNotice, retryLoadStorage: performStorageLoad, retrySaveStorage, dismissSaveError, dismissSaveNotice, storageMode,
      applyRestoredState, dismissMigrationNotice,
      restoreBackupNotice: restoreBackupNoticeState, dismissRestoreBackupNotice,
      darkMode, toggleDarkMode, setDarkModeExplicit
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
