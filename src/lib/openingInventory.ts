import type { AppData } from '../db/storage';
import type {
  InventoryLayer,
  OpeningEntryMode,
  OpeningInventoryAdjustment,
  OpeningInventoryAdjustmentItem,
  OpeningInventoryDocument,
  OpeningInventoryItem,
  OpeningInventorySourceGroup,
  Product,
  Representative,
  StockMovement
} from '../types';
import { consumeFifoLayers, pushInventoryLayer, settleShortfallParts, isOpeningDocApproved, type ConsumedLayerPart } from './accounting';
import { formatCurrency, generateId, normalizeArabic, todayLocalDate, roundMoney, roundRate4, getCurrentShopCurrency } from './utils';
import { readRate, rateProblemMessage } from './amounts';
import { readOpeningLineCost, openingLineValue } from './lineCost';
import { readImportDate } from './importDates';
import { stockDocumentLimitViolation, MAX_LINE_QUANTITY, MAX_LINE_VALUE } from './limits';
import { requireFlushedBefore } from './flushGate';
import { appAlert } from './dialogs';
import { buildExcelSheetData } from './excelExport';

// قارئ واحد للمال: التعريفات نفسها في amounts.ts و lineCost.ts، والمستوردين القدامى بيلاقوها هنا.
import { formatRateReadings } from './amounts';
export { readRate, rateProblemMessage } from './amounts';
export { readOpeningLineCost, openingLineValue } from './lineCost';
export type { RateReadReason } from './amounts';
export type { OpeningLineCost } from './lineCost';

export { roundMoney };
export { isOpeningDocApproved } from './accounting';

export function roundQty(n: number): number {
  // AG-P2-M84: قاعدة واحدة للتقريب (نصف بعيد عن الصفر) — من `utils`.
  return roundRate4(Number(n));
}

export function generateOpeningDocNumber(): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const r = Math.floor(Math.random() * 9000 + 1000);
  return `OPN-${y}${m}${d}-${r}`;
}

export function recalcOpeningDocTotals(items: OpeningInventoryItem[]) {
  let totalQuantity = 0;
  let totalValuedAmount = 0;
  let unknownCostCount = 0;

  for (const item of items) {
    // مراجعة القارئ C (١١ ديسمبر): كان هنا قصّ للكمية عند الصفر، فسطر «-5» كان يدخل الإجمالي
    // صفراً بصامت — نفس عيلة القصّ اللي بنقفلها. الإجمالي بيجمع اللي في السطور حرفياً، والسالب بيسمّيه
    // التحقق (خطأ «الكمية يجب أن تكون أكبر من صفر» بيمنع الاعتماد، فالسطر لازم يتصلّح).
    const qty = Number.isFinite(item.quantity) ? item.quantity : 0;
    totalQuantity += qty;
    // نفس الدالة اللي بيعرض بيها الجدول: تكلفة ناقصة = مجهولة عند التلاتة (الجدول، الإجمالي، التحقق).
    const lineValue = openingLineValue(item);
    if (lineValue.value == null) unknownCostCount++;
    else totalValuedAmount += qty * lineValue.value;
  }

  return {
    itemCount: items.length,
    totalQuantity: roundQty(totalQuantity),
    totalValuedAmount: roundMoney(totalValuedAmount),
    unknownCostCount
  };
}

export function createEmptyOpeningDocument(createdBy = 'مدير النظام', entryMode: OpeningEntryMode = 'manual'): OpeningInventoryDocument {
  const nowIso = new Date().toISOString();
  return {
    id: generateId(),
    docNumber: generateOpeningDocNumber(),
    openingDate: todayLocalDate(),
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy,
    status: 'draft',
    entryMode,
    groups: [],
    items: [],
    itemCount: 0,
    totalQuantity: 0,
    totalValuedAmount: 0,
    unknownCostCount: 0,
    notes: ''
  };
}

export interface OpeningContextState {
  mode: 'first_time' | 'pre_used_store' | 'already_established';
  alreadyEstablished: boolean;
  approvedDocs: OpeningInventoryDocument[];
  draftDocs: OpeningInventoryDocument[];
  hasExistingActivity: boolean;
  existingSummary: {
    invoiceCount: number;
    stockReceiptCount: number;
    stockMovementCount: number;
    productsWithStockCount: number;
    earliestActivityDate: string | null;
  };
  warnings: string[];
}

export function detectOpeningContextState(data: Pick<
  AppData,
  'products' | 'invoices' | 'stockReceipts' | 'stockMovements' | 'openingInventoryDocs'
> & { oldestActivityDate?: string | null }): OpeningContextState {
  const docs = data.openingInventoryDocs || [];
  const approvedDocs = docs.filter(d => isOpeningDocApproved(d));
  const draftDocs = docs.filter(d => d.status === 'draft');

  const invoiceCount = (data.invoices || []).length;
  const stockReceiptCount = (data.stockReceipts || []).length;
  const stockMovementCount = (data.stockMovements || []).length;
  const productsWithStockCount = (data.products || []).filter(p => (p.currentStock || 0) > 0).length;

  const allDates = [
    ...(data.invoices || []).map(i => i.date),
    ...(data.stockReceipts || []).map(r => r.date),
    ...(data.stockMovements || []).map(m => m.date)
  ].filter(Boolean).sort();

  // U10: أقدم نشاط القاعدة (MIN) يغلب القائمة المقصوصة في الذاكرة.
  const dbOldest = typeof data.oldestActivityDate === 'string' && data.oldestActivityDate
    ? data.oldestActivityDate.slice(0, 10) : null;
  const earliestActivityDate = [dbOldest, allDates[0] || null].filter(Boolean).sort()[0] || null;
  const hasExistingActivity =
    invoiceCount > 0 || stockReceiptCount > 0 || stockMovementCount > 0 || productsWithStockCount > 0;

  const alreadyEstablished = approvedDocs.length > 0;
  let mode: OpeningContextState['mode'] = 'first_time';
  if (alreadyEstablished) {
    mode = 'already_established';
  } else if (hasExistingActivity) {
    mode = 'pre_used_store';
  }

  const warnings: string[] = [];
  if (mode === 'pre_used_store') {
    warnings.push(
      `البرنامج يحتوي بالفعل على نشاط سابق (${invoiceCount} فاتورة بيع، ${stockReceiptCount} فاتورة شراء، و${productsWithStockCount} صنف برصيد حالي أكبر من صفر${earliestActivityDate ? ` — أقدم تاريخ مسجّل: ${earliestActivityDate}` : ''}).`
    );
    warnings.push(
      'تأكد من تسجيل البضاعة الموجودة فعلياً على الأرفف حالياً ولم تُسجَّل في فواتير الشراء السابقة، حتى لا يتكرر احتساب الكميات مرتين.'
    );
  }

  return {
    mode,
    alreadyEstablished,
    approvedDocs,
    draftDocs,
    hasExistingActivity,
    existingSummary: {
      invoiceCount,
      stockReceiptCount,
      stockMovementCount,
      productsWithStockCount,
      earliestActivityDate
    },
    warnings
  };
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  rowIndex?: number;
  productId?: string;
  productName?: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  duplicateGroups: { key: string; productName: string; unitCost: number | null; rowIndices: number[]; totalQty: number }[];
  multiCostProducts: { productId: string; productName: string; costs: number[] }[];
}

export function validateOpeningDocument(
  doc: OpeningInventoryDocument,
  products: Product[],
  context?: {
    existingDocs?: OpeningInventoryDocument[];
    earliestActivityDate?: string | null;
  }
): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const productMap = new Map(products.map(p => [p.id, p]));

  if (!doc.openingDate || !/^\d{4}-\d{2}-\d{2}$/.test(doc.openingDate)) {
    errors.push({
      severity: 'error',
      code: 'INVALID_DATE',
      message: 'تاريخ بداية النشاط / الرصيد الافتتاحي غير صالح.'
    });
  }

  // ١٥ ديسمبر (مقاس البوّاب على الهاتف): مستند أول المدة بتاريخ مستقبلي كان بيعدي بصفر تحذير.
  // التاريخ المستقبلي بيتقال بالاسم ويطلب تأكيداً — مش يعدي صامتاً.
  if (doc.openingDate && /^\d{4}-\d{2}-\d{2}$/.test(doc.openingDate) && doc.openingDate > todayLocalDate()) {
    warnings.push({
      severity: 'warning',
      code: 'FUTURE_DATE',
      message: `تاريخ بضاعة أول المدة (${doc.openingDate}) في المستقبل — النهارده ${todayLocalDate()}. المخزون والتكلفة دول مش في المحل قبل التاريخ ده، ومش محسوبين في تقييم النهارده. متأكد إنك عايز تعتمده بالتاريخ ده؟`
    });
  }

  if (!doc.items || doc.items.length === 0) {
    errors.push({
      severity: 'error',
      code: 'EMPTY_ITEMS',
      message: 'أضف صنفاً واحداً على الأقل قبل اعتماد بضاعة أول المدة.'
    });
  }

  const alreadyApproved = doc.status === 'approved'
    || (context?.existingDocs || []).some((d) => String(d.id) !== String(doc.id) && isOpeningDocApproved(d));
  if (alreadyApproved) {
    errors.push({
      severity: 'error',
      code: 'ALREADY_ESTABLISHED',
      message: 'تم اعتماد مستند بضاعة أول المدة مسبقاً. استخدم خيار التسوية أو إضافة دفعة إضافية.'
    });
  }

  if (
    context?.earliestActivityDate &&
    doc.openingDate &&
    doc.openingDate > context.earliestActivityDate
  ) {
    warnings.push({
      severity: 'warning',
      code: 'OPENING_DATE_AFTER_ACTIVITY',
      message: `تاريخ بضاعة أول المدة (${doc.openingDate}) أحدث من أقدم حركة مسجلة بالبرنامج (${context.earliestActivityDate}). يفضّل أن يطابق التاريخ الفعلي لبداية الجرد.`
    });
  }

  const dupBuckets = new Map<string, { productName: string; unitCost: number | null; rowIndices: number[]; totalQty: number }>();
  const costsByProduct = new Map<string, Set<number>>();

  (doc.items || []).forEach((item, idx) => {
    const product = productMap.get(item.productId);
    const label = item.productName || product?.name || `سطر ${idx + 1}`;

    if (!item.productId || !product) {
      errors.push({
        severity: 'error',
        code: 'UNKNOWN_PRODUCT',
        rowIndex: idx,
        productId: item.productId,
        productName: label,
        message: `السطر ${idx + 1}: الصنف "${label}" غير مسجل في قائمة الأصناف.`
      });
    }

    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      errors.push({
        severity: 'error',
        code: 'INVALID_QTY',
        rowIndex: idx,
        productId: item.productId,
        productName: label,
        message: `السطر ${idx + 1} (${label}): الكمية يجب أن تكون أكبر من صفر.`
      });
    }

    const lineCost = readOpeningLineCost(item);
    if (lineCost.kind === 'number') {
      if (item.productId) {
        if (!costsByProduct.has(item.productId)) costsByProduct.set(item.productId, new Set());
        costsByProduct.get(item.productId)!.add(lineCost.value);
      }
    } else if (lineCost.kind === 'unknown') {
      // حكم المالك (10 ديسمبر): البند بلا تكلفة **يُعتمد**. منعه كان بيسيب المحل بين رقم مخترَع
      // وصفر. الوسم مش تسامح — الوسم هو الطريقة الوحيدة اللي القيمة تفضل مجهولة ومسمّاة.
      // حكم المالك (11 ديسمبر): الوسم غلاب. لو فيه رقم مكتوب جنبه، الرقم **مش** تكلفة —
      // بيتحفظ على السطر ويرجع أول ما الوسم يتمسح، والرسالة تقول للمالك يعمل إيه.
      if (lineCost.storedValue != null) {
        warnings.push({
          severity: 'warning',
          code: 'COST_FLAG_IGNORED',
          rowIndex: idx,
          productId: item.productId,
          productName: label,
          message: `السطر ${idx + 1} (${label}): التكلفة ${lineCost.storedValue} والسطر متوسّم غير معروفة — امسح الوسم أو صحّح التكلفة. القيمة متخزّنة على السطر ومش محسوبة في التقييم ولا الربح.`
        });
      } else {
        warnings.push({
          severity: 'warning',
          code: 'UNKNOWN_COST',
          rowIndex: idx,
          productId: item.productId,
          productName: label,
          message: `السطر ${idx + 1} (${label}): التكلفة غير معروفة — الكمية تُحسب، والقيمة تُستبعد من تقييم المخزون ومن الربح المعروف، والبند يُسمّى في المستند والحركة والسجل وملخص أول المدة.`
        });
      }
    } else if (lineCost.kind === 'contradiction') {
      // فاضي ومتوسّم «معروفة»: التناقض نفسه هو الرسالة، مش «سعر غير صالح».
      errors.push({
        severity: 'error',
        code: 'COST_FLAG_CONTRADICTION',
        rowIndex: idx,
        productId: item.productId,
        productName: label,
        message: `السطر ${idx + 1} (${label}): السطر متوسّم إن تكلفته معروفة ومفيش تكلفة — اكتب التكلفة، أو علّم «التكلفة غير معروفة» إن كنت لا تعرفها.`
      });
    } else if (lineCost.kind === 'zero') {
      // AG-P2-M70: الصفر المكتوب مش تكلفة معروفة — يُرفض ويُسمّى.
      // لو الوسم معلَّم أصلاً، الرسالة ما تقترحش تعليمه تاني — تقول امسح الصفر.
      errors.push({
        severity: 'error',
        code: 'ZERO_COST',
        rowIndex: idx,
        productId: item.productId,
        productName: label,
        message: lineCost.flagIgnored
          ? `السطر ${idx + 1} (${label}): سعر التكلفة صفر والسطر متوسّم «غير معروفة» — امسح الصفر أو اكتب التكلفة الحقيقية.`
          : `السطر ${idx + 1} (${label}): سعر التكلفة صفر — اكتب التكلفة الحقيقية، أو علّم «التكلفة غير معروفة» إن كنت لا تعرفها.`
      });
    } else if (lineCost.kind === 'negative') {
      errors.push({
        severity: 'error',
        code: 'NEGATIVE_COST',
        rowIndex: idx,
        productId: item.productId,
        productName: label,
        message: `السطر ${idx + 1} (${label}): سعر التكلفة لا يمكن أن يكون سالباً — «${lineCost.raw}» سالب.`
      });
    } else if (lineCost.kind === 'ambiguous') {
      errors.push({
        severity: 'error',
        code: 'AMBIGUOUS_COST',
        rowIndex: idx,
        productId: item.productId,
        productName: label,
        message: `السطر ${idx + 1} (${label}): «${lineCost.raw}» يحتمل ${formatRateReadings(lineCost.options)} — أيّهما تقصد؟`
      });
    } else {
      // نص أو مدى («150-200»): الرسالة بتسمّي المشكلة نفسها، ما تقولش «صفر».
      errors.push({
        severity: 'error',
        code: 'INVALID_COST_TEXT',
        rowIndex: idx,
        productId: item.productId,
        productName: label,
        message: `السطر ${idx + 1} (${label}): التكلفة لازم رقم واحد — «${lineCost.raw}» مش رقم. اكتب رقم واحد، أو علّم «التكلفة غير معروفة» إن كنت لا تعرفها.`
      });
    }

    if (item.productId) {
      const costKey = openingLineValue(item).value == null ? 'unknown' : String(openingLineValue(item).value);
      const key = `${item.productId}|${costKey}|${(item.batchNumber || '').trim()}|${(item.expiryDate || '').trim()}|${normalizeArabic(item.supplierCompany || '')}|${item.representativeId || normalizeArabic(item.representativeName || '')}`;
      const b = dupBuckets.get(key) || {
        productName: label,
        unitCost: openingLineValue(item).value,
        rowIndices: [],
        totalQty: 0
      };
      b.rowIndices.push(idx);
      b.totalQty += Number.isFinite(item.quantity) ? item.quantity : 0;
      dupBuckets.set(key, b);
    }
  });

  // PDF16 (٣): سقوف أول المدة زي البيع/الاستلام — كمية/تكلفة/قيمة سطر/إجمالي
  // المستند أخطاء تمنع الاعتماد، بالرقم والسقف. السطر المجهول التكلفة كميته
  // محروسة وقيمته لا تُختلق.
  {
    const limitItems = (doc.items || []).map((item) => ({
      productName: item.productName,
      quantity: item.quantity,
      unitCost: openingLineValue(item).value ?? undefined
    }));
    const limit = stockDocumentLimitViolation({ items: limitItems }, 'مستند بضاعة أول المدة');
    if (limit) {
      errors.push({ severity: 'error', code: 'OVER_LIMIT', message: limit.message });
    }
  }

  const duplicateGroups = Array.from(dupBuckets.entries())
    .filter(([, g]) => g.rowIndices.length > 1)
    .map(([key, g]) => ({ key, ...g }));

  for (const dup of duplicateGroups) {
    // PDF16 (٣): الدمج نفسه ممكن يعدّي السقف (سطرين كل واحد تحت السقف ومجموعهم
    // فوقه) — التحذير بيقول المجموع وإن الدمج هيترفض، مش «ادمج براحتك».
    const mergedValue = dup.unitCost == null ? null : dup.totalQty * dup.unitCost;
    const mergeOverCap = dup.totalQty > MAX_LINE_QUANTITY
      || (mergedValue !== null && Math.abs(mergedValue) > MAX_LINE_VALUE);
    warnings.push({
      severity: 'warning',
      code: mergeOverCap ? 'DUPLICATE_MERGE_OVER_LIMIT' : 'DUPLICATE_ROW',
      productName: dup.productName,
      message: mergeOverCap
        ? `تنبيه تكرار: الصنف "${dup.productName}" مكرر ${dup.rowIndices.length} مرات (الأسطر: ${dup.rowIndices.map(i => i + 1).join('، ')}) ومجموع كميته بعد الدمج ${dup.totalQty}${mergedValue !== null ? ` وقيمته ${Math.round(mergedValue * 100) / 100}` : ''} — الدمج هيعدّي السقف المسموح (كمية ${MAX_LINE_QUANTITY} / قيمة سطر ${MAX_LINE_VALUE}) فهيترفض. سيبهم منفصلين أو قلّل الكمية.`
        : `تنبيه تكرار محتمل: الصنف "${dup.productName}" مكرر ${dup.rowIndices.length} مرات بنفس التكلفة والمصدر (الأسطر: ${dup.rowIndices.map(i => i + 1).join('، ')}). يمكنك دمجهما أو تركهما منفصلين.`
    });
  }

  const multiCostProducts: ValidationResult['multiCostProducts'] = [];
  for (const [productId, costSet] of costsByProduct.entries()) {
    if (costSet.size > 1) {
      const prod = productMap.get(productId);
      multiCostProducts.push({
        productId,
        productName: prod?.name || productId,
        costs: Array.from(costSet).sort((a, b) => a - b)
      });
    }
  }

  // tip25 (حكم المالك): canApproveFinancial كانت بتتحسب هنا وما كانش بيقراها أي مكان في المشروع —
  // علامة محدش بيقراها كذبة مستنية، فاتمسحت. الاعتماد صار على `valid` وحده.
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    duplicateGroups,
    multiCostProducts
  };
}

export function mergeDuplicateOpeningRows(items: OpeningInventoryItem[]): OpeningInventoryItem[] {
  const merged = new Map<string, OpeningInventoryItem>();
  for (const item of items) {
    const costKey = openingLineValue(item).value == null ? 'unknown' : String(openingLineValue(item).value);
    const key = `${item.productId}|${costKey}|${(item.batchNumber || '').trim()}|${(item.expiryDate || '').trim()}|${normalizeArabic(item.supplierCompany || '')}|${item.representativeId || normalizeArabic(item.representativeName || '')}`;
    const existing = merged.get(key);
    if (existing) {
      existing.quantity = roundQty(existing.quantity + item.quantity);
      if (item.notes && !existing.notes?.includes(item.notes)) {
        existing.notes = [existing.notes, item.notes].filter(Boolean).join(' | ');
      }
    } else {
      merged.set(key, { ...item });
    }
  }
  return Array.from(merged.values());
}


/** خليّة تكلفة السطر في التصدير — من نفس قارئ السطر، والمجهول بيتسمّى بدل ما يتكتب صفراً. */
function exportUnitCell(item: any): string | number {
  const line = openingLineValue(item);
  return line.value == null ? 'غير معروفة' : roundMoney(line.value);
}
function exportLineCell(item: any): string | number {
  const line = openingLineValue(item);
  return line.value == null ? 'غير معروفة' : roundMoney(item.quantity * line.value);
}

/** معدَّل بأربع خانات عشرية (سعر أو تكلفة وحدة) */
export function roundRate(value: number): number {
  return roundRate4(Number(value));
}

/**
 * حكم واحد لتكلفة سطر أول المدة — تقرأه الشاشة والتحقق والكتابة، فلا يختلف قارئان على نفس السطر.
 * (حكم المالك، 10 ديسمبر):
 *  - رقم مقروء > 0  → الرقم. لو الوسم قال «مجهول»، الرقم بيكسب والوسم بيتشال — مفيش صفر مكان رقم مكتوب.
 *  - فاضي بلا وسم (أو بوسم مجهول) → مجهول: يُعتمد بتحذير ويُسمّى، وقيمته تُستبعد.
 *  - فاضي بوسم «معروفة» (false) → تناقض يُسمّى برسالته.
 *  - صفر مكتوب → مرفوض؛ الصفر المكتوب مش مجهول.
 *  - نص مشوَّش أو مدى («150-200») → مرفوض برسالة تقول إن التكلفة لازم رقم واحد، وعمره ما يرجع ZERO_COST.
 *  - نص غامض («1.500») → مرفوض بقراءتيه.
 */
export function buildOpeningPrintRows(
  doc: OpeningInventoryDocument,
  hideCosts: boolean,
  currency: string
): (string | number)[][] {
  const totals = recalcOpeningDocTotals(doc.items);
  const rows: (string | number)[][] = doc.items.map((item, idx) => {
    const line = openingLineValue(item);
    const unitShown = line.value == null ? 'غير معروفة' : roundMoney(line.value);
    const lineShown = line.value == null ? 'غير معروفة' : roundMoney(item.quantity * line.value);
    return [
      idx + 1,
      item.productName,
      item.unit,
      item.quantity,
      hideCosts ? 'محمي' : unitShown,
      hideCosts ? 'محمي' : lineShown,
      item.supplierCompany || 'غير محدد',
      item.representativeName || 'غير محدد'
    ];
  });
  // ١١ ديسمبر (كسر المدقق على tip35): الإجمالي في صف المجهول هو **الإجمالي المعروف**، والكمية
  // اللي جنبه هي كمية كل السطور — مش كمية القيمة. رقمين جنب بعض بلا تسمية بيقروا سعر وحدة
  // (١٬٠٠٠ ÷ ١٥)، والقارئ ما عندهوش طريقة يعرف إن ١٥ دي مش كمية الألف. التسمية على الخانة.
  rows.push([
    '',
    totals.unknownCostCount > 0 ? 'الإجمالي المعروف' : 'الإجمالي',
    `${doc.items.length} بند`,
    totals.unknownCostCount > 0 ? `${totals.totalQuantity} (كل الكمية)` : totals.totalQuantity,
    '',
    hideCosts ? 'محمي' : formatCurrency(totals.totalValuedAmount, currency),
    '',
    ''
  ]);
  return rows;
}

export function applyOpeningInventoryToData(
  prevData: AppData,
  draftDoc: OpeningInventoryDocument,
  approverName = 'مدير النظام'
): { ok: true; nextData: AppData; approvedDoc: OpeningInventoryDocument } | { ok: false; error: string } {
  // النص الغامض والمشوَّش بيتحاكم في `validateOpeningDocument` بقارئ واحد (`readOpeningLineCost`)،
  // فما فيش فحص تاني هنا يفوت حكم أو يسبقه برسالة مختلفة.
  const ctxState = detectOpeningContextState(prevData);
  const validation = validateOpeningDocument(draftDoc, prevData.products, {
    existingDocs: prevData.openingInventoryDocs,
    earliestActivityDate: ctxState.existingSummary.earliestActivityDate
  });

  if (!validation.valid) {
    return {
      ok: false,
      error: validation.errors[0]?.message || 'تعذّر اعتماد بضاعة أول المدة بسبب أخطاء في البيانات.'
    };
  }

  const nowIso = new Date().toISOString();
  const normalizedItems: OpeningInventoryItem[] = draftDoc.items.map(item => ({
    ...item,
    quantity: roundQty(item.quantity),
    // معدَّل: أربع خانات لا قرشين — تقريب تكلفة الوحدة لقرش يضيّع نصف قرش في كل وحدة.
    // الوسم غلاب (حكم المالك 11 ديسمبر)، والرقم المكتوب جنبه **ما يضيعش عند الكتابة**:
    // بيتخزن على السطر مع الوسم، ومش بيدخل تقييم ولا ربح، ويرجع أول ما الوسم يتمسح.
    ...(() => {
      const c = readOpeningLineCost(item);
      if (c.kind === 'number') return { unitCost: c.value, costUnknown: false };
      if (c.kind === 'unknown') return { unitCost: c.storedValue ?? null, costUnknown: true };
      return { unitCost: null, costUnknown: true };
    })(),
    supplierCompany: (item.supplierCompany || 'غير محدد').trim() || 'غير محدد',
    representativeName: (item.representativeName || 'غير محدد').trim() || 'غير محدد'
  }));

  const totals = recalcOpeningDocTotals(normalizedItems);
  const approvedDoc: OpeningInventoryDocument = {
    ...draftDoc,
    status: 'approved',
    approvedAt: nowIso,
    updatedAt: nowIso,
    approvedBy: approverName || draftDoc.createdBy || 'مدير النظام',
    items: normalizedItems,
    ...totals
  };

  // تجميع الزيادة وتحديث آخر سعر شراء موجب لكل صنف
  const qtyByProduct = new Map<string, number>();
  const lastPositiveCostByProduct = new Map<string, number>();
  for (const item of normalizedItems) {
    qtyByProduct.set(item.productId, roundQty((qtyByProduct.get(item.productId) || 0) + item.quantity));
    const lineValue = openingLineValue(item);
    if (lineValue.value != null && lineValue.value > 0) {
      lastPositiveCostByProduct.set(item.productId, lineValue.value);
    }
  }

  const nextProducts = prevData.products.map(p => {
    const added = qtyByProduct.get(p.id);
    if (!added) return p;
    const updatedCost = lastPositiveCostByProduct.get(p.id);
    return {
      ...p,
      currentStock: roundQty((p.currentStock || 0) + added),
      purchasePrice: updatedCost != null ? updatedCost : p.purchasePrice,
      updatedAt: nowIso
    };
  });

  let nextLayers: InventoryLayer[] = [...(prevData.inventoryLayers || [])];
  const newMovements: StockMovement[] = [];

  for (const item of normalizedItems) {
    // الوسم غلاب: سطر موسوم «غير معروفة» ما يبنيش طبقة بسعر مخزَّن جنبه — الطبقة مجهولة،
    // والرقم يفضل على السطر في المستند عشان يرجع أول ما الوسم يتمسح.
    const unitCost = item.costUnknown === true ? 0 : Number(item.unitCost || 0);
    // كل دفعة تحصل على طبقة FIFO مستقلة بسعر تكلفتها وتاريخ أول المدة
    nextLayers = pushInventoryLayer(
      nextLayers,
      item.productId,
      item.quantity,
      unitCost,
      `opening:${approvedDoc.id}`,
      approvedDoc.openingDate,
      // التكلفة المجهولة تفضل مجهولة على الطبقة بدل ما تتسطّح صفراً وتُعدّ «مقيّمة»
      item.costUnknown === true,
      Number(unitCost) === 0 && ((item as any).costKnownZero === true || item.costUnknown === false)
    );

    const detailParts = [
      'رصيد افتتاحي – بضاعة أول المدة',
      item.supplierCompany && item.supplierCompany !== 'غير محدد' ? `شركة: ${item.supplierCompany}` : '',
      item.representativeName && item.representativeName !== 'غير محدد' ? `مندوب: ${item.representativeName}` : '',
      item.batchNumber ? `تشغيلة: ${item.batchNumber}` : '',
      item.expiryDate ? `صلاحية: ${item.expiryDate}` : '',
      // tip25 (بند D): الصفر لا يُكتب تكلفة على مستند تكلفته غير معروفة — يُقال بالكلام.
      `التكلفة: ${item.costUnknown === true ? 'غير معروفة' : unitCost}`,
      item.notes || ''
    ].filter(Boolean);

    newMovements.push({
      id: generateId(),
      productId: item.productId,
      productName: item.productName,
      type: 'in',
      quantity: item.quantity,
      reference: approvedDoc.docNumber,
      date: approvedDoc.openingDate,
      notes: detailParts.join(' | ')
    });
  }

  // 1.7.56: اعتماد أول مدة يغطي عجز بيع سابق (٥×١٠٠ + عجز٣ ثم +١٠×١٢٠)
  // بنفس حكم الاستلام: الجزء المسدد يدخل consumedLayers (التكلفة ٨٦٠)،
  // والطبقة الجديدة تنقص بمقدار ما غطّى السالب/العجز فلا طبقة شبحية.
  let nextInvoices: any[] = prevData.invoices || [];
  for (const pid of qtyByProduct.keys()) {
    const added = qtyByProduct.get(pid) || 0;
    const prevStock = Number((prevData.products || []).find((x: any) => x.id === pid)?.currentStock) || 0;
    const deficitBefore = Math.max(0, -prevStock);
    const tagged = nextInvoices.reduce((sum: number, inv: any) => sum
      + (inv.items || []).filter((it: any) => it.productId === pid)
        .reduce((x: number, it: any) => x + Math.max(0, Number(it.stockShortfall) || 0), 0), 0);
    const settleQty = Math.min(added, tagged);
    const reduction = Math.min(added, Math.max(Math.min(deficitBefore, added), settleQty));
    if (!(reduction > 0.000001)) continue;
    let reduceLeft = reduction;
    let partLeft = settleQty;
    const parts: ConsumedLayerPart[] = [];
    nextLayers = nextLayers.map((l: any) => {
      if (!(reduceLeft > 0.000001) || l.productId !== pid || String(l.receiptId || '') !== `opening:${approvedDoc.id}`) return l;
      const take = Math.min(Number(l.quantity) || 0, reduceLeft);
      reduceLeft = Math.round((reduceLeft - take) * 10000) / 10000;
      const partQty = Math.min(take, partLeft);
      if (partQty > 0.000001) {
        partLeft = Math.round((partLeft - partQty) * 10000) / 10000;
        parts.push({
          layerId: String(l.id), productId: pid, quantity: partQty,
          unitCost: Number(l.unitCost) || 0, costUnknown: l.costUnknown === true || !(Number(l.unitCost) > 0),
          date: String(l.date || approvedDoc.openingDate || ''),
          ...(typeof l.seq === 'number' ? { seq: l.seq } : {}),
          receiptId: String(l.receiptId || '')
        });
      }
      return { ...l, quantity: Math.round(((Number(l.quantity) || 0) - take) * 10000) / 10000 };
    }).filter((l: any) => (Number(l.quantity) || 0) > 0.000001);
    if (parts.length) nextInvoices = settleShortfallParts(nextInvoices, pid, parts).invoices;
  }

  const existingDocs = prevData.openingInventoryDocs || [];
  const docExists = existingDocs.some(d => d.id === approvedDoc.id);
  const nextDocs = docExists
    ? existingDocs.map(d => (d.id === approvedDoc.id ? approvedDoc : d))
    : [approvedDoc, ...existingDocs];

  const auditEntry = {
    id: generateId(),
    action: 'approve',
    entity: 'openingInventory',
    entityId: approvedDoc.id,
    details: `${approvedDoc.docNumber} | ${approvedDoc.itemCount} بند | إجمالي الكمية: ${approvedDoc.totalQuantity} | المعتمد: ${approvedDoc.approvedBy}`
      + (totals.unknownCostCount > 0
        ? ` | ${totals.unknownCostCount} بند بتكلفة غير معروفة خارج قيمة المستند (${totals.totalValuedAmount.toFixed(2)} هي القيمة المعروفة)`
        : ' | كل البنود بتكلفة معروفة'),
    timestamp: nowIso
  };

  return {
    ok: true,
    approvedDoc,
    nextData: {
      ...prevData,
      products: nextProducts,
      invoices: nextInvoices,
      inventoryLayers: nextLayers,
      stockMovements: [...newMovements, ...(prevData.stockMovements || [])],
      openingInventoryDocs: nextDocs,
      auditLogs: [auditEntry, ...(prevData.auditLogs || [])].slice(0, 500)
    }
  };
}

export interface ApplyOpeningAdjustmentInput {
  docId: string;
  adjustmentType: 'extra_batch' | 'reconciliation';
  reason: string;
  adjustedBy: string;
  date: string;
  notes?: string;
  lines: {
    productId: string;
    deltaQuantity: number;
    unitCost: number;
    /** tip25: «التكلفة غير معروفة» — تُكتب على الطبقة بوسم، ولا تُكتب صفراً كأنها معروفة */
    costUnknown?: boolean;
    batchNumber?: string;
    expiryDate?: string;
    notes?: string;
  }[];
}

export function applyOpeningAdjustmentToData(
  prevData: AppData,
  input: ApplyOpeningAdjustmentInput
): { ok: true; nextData: AppData; adjustment: OpeningInventoryAdjustment } | { ok: false; error: string } {
  const doc = (prevData.openingInventoryDocs || []).find(
    d => d.id === input.docId && isOpeningDocApproved(d)
  );
  if (!doc) {
    return { ok: false, error: 'مستند بضاعة أول المدة المعتمد غير موجود.' };
  }
  if (!input.reason || !input.reason.trim()) {
    return { ok: false, error: 'أدخل سبب التسوية أو إضافة الدفعة للتوثيق المحاسبي.' };
  }
  if (!input.lines || input.lines.length === 0) {
    return { ok: false, error: 'أضف صنفاً واحداً على الأقل للتسوية.' };
  }

  const nowIso = new Date().toISOString();
  const stockByProduct = new Map<string, number>();
  const productById = new Map<string, Product>();
  for (const p of prevData.products) {
    stockByProduct.set(p.id, p.currentStock || 0);
    productById.set(p.id, p);
  }

  const adjItems: OpeningInventoryAdjustmentItem[] = [];
  for (const line of input.lines) {
    const product = productById.get(line.productId);
    if (!product) {
      return { ok: false, error: 'أحد الأصناف المختارة غير موجود.' };
    }
    if (!Number.isFinite(line.deltaQuantity) || line.deltaQuantity === 0) {
      return { ok: false, error: `كمية التعديل للصنف "${product.name}" يجب ألا تساوي صفراً.` };
    }
    // tip25 (حكم المالك): باب التسوية كان يكتب تكلفة صفر بوسم «معروفة» بينما باب الاعتماد يرفض
    // نفس الصفر بـ ZERO_COST — بابان على نفس البيانات بحكمين. هنا نفس حكم باب الاعتماد:
    // الصفر بلا وسم يُرفض، والوسم يُسجَّل على الطبقة بدل ادّعاء تكلفة معروفة.
    // tip25 (حكم المالك): باب التسوية كان يكتب تكلفة صفر بوسم «معروفة» بينما باب الاعتماد يرفض
    // نفس الصفر بـ ZERO_COST — بابان على نفس البيانات بحكمين. هنا نفس حكم باب الاعتماد:
    // الصفر بلا وسم يُرفض، والوسم يُسجَّل على الطبقة بدل ادّعاء تكلفة معروفة.
    let lineCostUnknown = false;
    let lineUnitCost = 0;
    if (line.deltaQuantity > 0) {
      if ((line as any).costUnknown === true) {
        lineCostUnknown = true;
      } else {
        const rawCost: unknown = (line as any).unitCost;
        if (rawCost === null || rawCost === undefined || rawCost === '') {
          return { ok: false, error: `السطر (${product.name}): سعر التكلفة مطلوب — اكتب التكلفة الحقيقية، أو علّم «التكلفة غير معروفة» إن كنت لا تعرفها.` };
        }
        const costRead = readRate(rawCost);
        if (costRead.ambiguous) {
          return {
            ok: false,
            error: `السطر (${product.name}): «${costRead.raw}» يحتمل ${formatRateReadings(costRead.ambiguous)} — أيّهما تقصد؟`
          };
        }
        if (!costRead.ok) {
          return { ok: false, error: `السطر (${product.name}): ${rateProblemMessage(costRead, 'تكلفة الوحدة')}` };
        }
        if (costRead.value === null || !Number.isFinite(costRead.value) || costRead.value < 0) {
          return { ok: false, error: `السطر (${product.name}): سعر التكلفة لا يمكن أن يكون سالباً — «${String(rawCost)}» سالب.` };
        }
        if (costRead.value === 0) {
          return { ok: false, error: `السطر (${product.name}): سعر التكلفة صفر — اكتب التكلفة الحقيقية، أو علّم «التكلفة غير معروفة» إن كنت لا تعرفها.` };
        }
        lineUnitCost = roundRate(costRead.value);
      }
    }
    const prevStock = stockByProduct.get(product.id) ?? 0;
    const newStock = roundQty(prevStock + line.deltaQuantity);
    if (newStock < 0) {
      return {
        ok: false,
        error: `لا يمكن تنفيذ التسوية للصنف "${product.name}": الرصيد سيصبح سالباً (${newStock}).`
      };
    }
    stockByProduct.set(product.id, newStock);
    adjItems.push({
      productId: product.id,
      productName: product.name,
      unit: product.unit || 'عبوة',
      previousStock: prevStock,
      deltaQuantity: roundQty(line.deltaQuantity),
      newStock,
      unitCost: lineCostUnknown ? 0 : roundRate(lineUnitCost),
      ...(lineCostUnknown ? { costUnknown: true } : {}),
      batchNumber: line.batchNumber,
      expiryDate: line.expiryDate,
      notes: line.notes
    });
  }

  let nextLayers: InventoryLayer[] = [...(prevData.inventoryLayers || [])];
  let nextInvoices: any[] = prevData.invoices || [];
  const newMovements: StockMovement[] = [];
  const adjId = generateId();

  // إذا كانت إضافة دفعة افتتاحية إضافية، نضيفها أيضاً إلى قائمة بنود المستند أو نربطها بالتسويات
  const lastPositiveCost = new Map<string, number>();

  for (const item of adjItems) {
    const prod = productById.get(item.productId)!;
    if (item.deltaQuantity > 0) {
      const deficitBefore = Math.max(0, -(Number(item.previousStock) || 0));
      // 1.7.56: دفعة إضافية +١٠×١٢٠ فوق عجز ٣ من بيع ٨ (٥×١٠٠) تسدّد العجز
      // كالاستلام: ٣×١٢٠ تدخل consumedLayers (تكلفة ٨٦٠/ربح ١٥٤٠/مجهول ٠)
      // والطبقة الباقية ٧ فقط — لا عجز مفتوح ولا طبقة شبحية.
      const tagged = nextInvoices.reduce((sum: number, inv: any) => sum
        + (inv.items || []).filter((it: any) => it.productId === item.productId)
          .reduce((x: number, it: any) => x + Math.max(0, Number(it.stockShortfall) || 0), 0), 0);
      const settleQty = Math.min(item.deltaQuantity, tagged);
      const reduction = Math.min(item.deltaQuantity, Math.max(Math.min(deficitBefore, item.deltaQuantity), settleQty));
      const beforeIds = new Set(nextLayers.map((l: any) => String(l.id)));
      nextLayers = pushInventoryLayer(
        nextLayers,
        item.productId,
        item.deltaQuantity,
        item.unitCost,
        `opening-adj:${adjId}`,
        input.date,
        // المجهولة تفضل مجهولة على الطبقة، زي باب الاعتماد بالظبط
        (item as any).costUnknown === true,
        Number(item.unitCost) === 0 && ((item as any).costKnownZero === true || (item as any).costUnknown === false)
      );
      const newLayer: any = nextLayers.find((l: any) => !beforeIds.has(String(l.id)));
      if (newLayer && reduction > 0.000001) {
        const remainQty = Math.round((item.deltaQuantity - reduction) * 10000) / 10000;
        nextLayers = remainQty > 0.000001
          ? nextLayers.map((l: any) => String(l.id) === String(newLayer.id) ? { ...l, quantity: remainQty } : l)
          : nextLayers.filter((l: any) => String(l.id) !== String(newLayer.id));
      }
      if (newLayer && settleQty > 0.000001) {
        nextInvoices = settleShortfallParts(nextInvoices, item.productId, [{
          layerId: String(newLayer.id), productId: item.productId, quantity: settleQty,
          unitCost: Number(item.unitCost) || 0,
          costUnknown: (item as any).costUnknown === true || (!(Number(item.unitCost) > 0) && !((item as any).costKnownZero === true || (item as any).costUnknown === false)),
          date: String(input.date || ''),
          ...(typeof newLayer.seq === 'number' ? { seq: newLayer.seq } : {}),
          receiptId: `opening-adj:${adjId}`
        }]).invoices;
      }
      const adjValue = openingLineValue(item);
      if (adjValue.value != null && adjValue.value > 0) lastPositiveCost.set(item.productId, adjValue.value);
    } else {
      const decrease = Math.abs(item.deltaQuantity);
      const consumed = consumeFifoLayers(
        nextLayers,
        item.productId,
        decrease,
        prod.purchasePrice || 0
      );
      nextLayers = consumed.layers;
      // تدقيق مستقل (١.٧.٣٤): تسوية النقص كانت بتتسجّل **بتكلفة صفر** في سجل التسوية
      // (القراءة كانت لسطور الزيادة بس)، فمستند جرد بيقول إن اللي نقص مالوش قيمة. التقييم
      // نفسه كان صح (الطبقات بتتستهلك بتكلفتها)، اللي كان غلط هو السجل اللي المحاسب بيقراه.
      // دلوقتي التكلفة المقاسة من الطبقات اللي اتخصمت بتتكتب، والمجهولة تتحوّل وسم «غير معروفة».
      if (consumed.costUnknown) {
        (item as any).costUnknown = true;
        item.unitCost = 0;
      } else {
        item.unitCost = roundRate(Number(consumed.averageCost) || 0);
      }
    }

    const prefix = input.adjustmentType === 'extra_batch' ? 'دفعة افتتاحية إضافية' : 'تسوية فرق جرد';
    newMovements.push({
      id: generateId(),
      productId: item.productId,
      productName: item.productName,
      type: 'adjust',
      quantity: item.deltaQuantity,
      reference: doc.docNumber,
      date: input.date,
      notes: [
        `${prefix}: ${input.reason}`,
        // tip25 (بند D): الكمية المضافة تقول تكلفتها، أو تقول إنها غير معروفة — لا صفر ولا سكوت
        item.deltaQuantity > 0 ? `التكلفة: ${(item as any).costUnknown === true ? 'غير معروفة' : item.unitCost}` : '',
        // تدقيق مستقل: النقص يقوله بالتكلفة المسجّلة من الطبقات، أو يقول إنها غير معروفة
        item.deltaQuantity < 0 ? `تكلفة النقص: ${(item as any).costUnknown === true ? 'غير معروفة' : item.unitCost}` : '',
        item.batchNumber ? `تشغيلة: ${item.batchNumber}` : '',
        item.notes || ''
      ].filter(Boolean).join(' | ')
    });
  }

  const nextProducts = prevData.products.map(p => {
    const updatedStock = stockByProduct.get(p.id);
    if (updatedStock == null || updatedStock === p.currentStock) return p;
    const cost = lastPositiveCost.get(p.id);
    return {
      ...p,
      currentStock: updatedStock,
      purchasePrice: cost != null ? cost : p.purchasePrice,
      updatedAt: nowIso
    };
  });

  const adjustment: OpeningInventoryAdjustment = {
    id: adjId,
    docId: doc.id,
    docNumber: doc.docNumber,
    adjustmentType: input.adjustmentType,
    reason: input.reason.trim(),
    adjustedBy: input.adjustedBy.trim() || 'مدير النظام',
    date: input.date,
    createdAt: nowIso,
    items: adjItems,
    notes: input.notes || ''
  };

  const auditEntry = {
    id: generateId(),
    action: input.adjustmentType === 'extra_batch' ? 'opening_extra_batch' : 'opening_reconcile',
    entity: 'openingInventory',
    entityId: doc.id,
    details: `${doc.docNumber} | ${input.reason.trim()} | ${adjItems.map(i => `${i.productName}: ${i.deltaQuantity > 0 ? '+' : ''}${i.deltaQuantity}`).join('، ')}`
      + (() => {
        const unknownAdded = adjItems.filter(i => i.deltaQuantity > 0 && (i as any).costUnknown === true);
        if (unknownAdded.length === 0) return '';
        return ` | ${unknownAdded.length} بند مضاف بتكلفة غير معروفة خارج القيمة: ${unknownAdded.map(i => i.productName).join('، ')}`;
      })(),
    timestamp: nowIso
  };

  return {
    ok: true,
    adjustment,
    nextData: {
      ...prevData,
      products: nextProducts,
      invoices: nextInvoices,
      inventoryLayers: nextLayers,
      stockMovements: [...newMovements, ...(prevData.stockMovements || [])],
      openingInventoryAdjustments: [adjustment, ...(prevData.openingInventoryAdjustments || [])],
      auditLogs: [auditEntry, ...(prevData.auditLogs || [])].slice(0, 500)
    }
  };
}

// ── استيراد الجداول (Excel / CSV / لصق مباشر) ─────────────────────────

export interface UnmatchedImportRow {
  rowNumber: number;
  rawName: string;
  unit: string;
  quantity: number;
  unitCost: number | null;
  costUnknown: boolean;
  supplierCompany: string;
  representativeName: string;
  batchNumber?: string;
  expiryDate?: string;
  notes?: string;
}

/**
 * PC-081 (قرار ١٤ ديسمبر): صفّين لنفس الصنف غير المسجّل (دفعتين/صلاحيتين مختلفتين) كانوا
 * بيتحوّلوا لسطر واحد — التكرار بيتشال للتسمية قبل الإنشاء وبيفضل مشيل معاه كمية الصف التاني.
 * القاعدة: **الاسم يتكرر مرة واحدة في إنشاء الصنف، وكل صف بيفضل سطر مستقل بكميته ودفعته**.
 */
export function planUnmatchedRowImport(rows: UnmatchedImportRow[]): {
  toCreate: { name: string; company: string; unit: string; purchasePrice: number }[];
  priced: UnmatchedImportRow[];
  pendingPrice: UnmatchedImportRow[];
} {
  const seen = new Set<string>();
  const toCreate: { name: string; company: string; unit: string; purchasePrice: number }[] = [];
  const priced: UnmatchedImportRow[] = [];
  const pendingPrice: UnmatchedImportRow[] = [];
  for (const r of rows || []) {
    const value = openingLineValue(r).value;
    if (value == null) { pendingPrice.push(r); continue; }
    priced.push(r);
    const key = normalizeArabic(r.rawName);
    if (seen.has(key)) continue;
    seen.add(key);
    toCreate.push({
      name: r.rawName,
      company: r.supplierCompany && r.supplierCompany !== 'غير محدد' ? r.supplierCompany : '',
      unit: r.unit || 'عبوة',
      purchasePrice: value
    });
  }
  return { toCreate, priced, pendingPrice };
}

/** سطر مستند أول المدة لكل صف مستورد — صف واحد = سطر واحد، بلا لمّ ولا إسقاط. */
export function buildOpeningItemsFromUnmatchedRows(
  priced: UnmatchedImportRow[],
  createdProducts: Product[],
  representatives: Representative[]
): OpeningInventoryItem[] {
  const byNorm = new Map((createdProducts || []).map(p => [normalizeArabic(p.name), p]));
  const out: OpeningInventoryItem[] = [];
  for (const r of priced || []) {
    const prod = byNorm.get(normalizeArabic(r.rawName));
    if (!prod) continue;
    const rep = (representatives || []).find(x => normalizeArabic(x.name) === normalizeArabic(r.representativeName));
    out.push({
      id: generateId(),
      productId: prod.id,
      productName: prod.name,
      unit: r.unit || prod.unit || 'عبوة',
      quantity: r.quantity,
      unitCost: r.unitCost as number,
      costUnknown: r.costUnknown,
      supplierCompany: r.supplierCompany || prod.company || 'غير محدد',
      representativeId: rep?.id,
      representativeName: rep ? rep.name : (r.representativeName || 'غير محدد'),
      batchNumber: r.batchNumber,
      expiryDate: r.expiryDate,
      notes: r.notes
    });
  }
  return out;
}

export interface SpreadsheetImportReport {
  items: OpeningInventoryItem[];
  groups: OpeningInventorySourceGroup[];
  unmatchedRows: UnmatchedImportRow[];
  invalidRows: { rowNumber: number; rawName: string; reason: string }[];
  /** قرار ١٤ ديسمبر: تحذيرات تواريخ (مستقبلي/قديم جدًا) — بتتعرض للمحل، والصف بيفضل. */
  dateWarnings?: { rowNumber: number; rawName: string; field: string; kind: 'future' | 'ancient'; raw: string; value: string }[];
  totalRowsRead: number;
}

/**
 * PC-081 (قرار ١٤ ديسمبر): تاريخ الصلاحية بيوصل من Excel كرقم تسلسلي (45292) أو بصيغ مختلفة،
 * وكان بيتخزن زي ما هو — فالورق يطبع «صلاحية: 45292». القاعدة: الرقم التسلسلي بيتحوّل لتاريخ
 * ميلادي حقيقي، و`dd/mm/yyyy` و`ISO` بيتوحّدوا على `YYYY-MM-DD`. التاريخ المستحيل (شهر ١٣،
 * يوم ٤٥) بيرجع كما هو عشان ما يتحوّلش لتاريخ غلط بصامت — الشاشة بتعرضه للمحل زي ما هو.
 */
export function normalizeExpiryDateCell(raw: unknown): string | undefined {
  const text = String(raw ?? '').trim();
  if (!text) return undefined;
  const read = readImportDate(text);
  // المستحيل بيرجع زي ما هو هنا لأن الرفض بيحصل في صف الاستيراد نفسه (invalidRows) —
  // الدالة دي للعرض بس، والصف ما بيتخزنش أصلاً.
  return read.ok ? read.value : text;
}

function mapColumnKey(header: string): string {
  const h = normalizeArabic(String(header || ''));
  if (!h) return '';
  if (h.includes('اسم الصنف') || h === 'الصنف' || h === 'اسم' || h === 'product' || h === 'name' || h === 'item') return 'productName';
  if (h.includes('كود') || h === 'code' || h === 'sku' || h === 'id') return 'productCode';
  if (h.includes('وحده') || h === 'unit') return 'unit';
  if (h.includes('كميه') || h.includes('عدد') || h === 'qty' || h === 'quantity') return 'quantity';
  if (h.includes('غير معروف') || h.includes('unknown')) return 'costUnknown';
  if (h.includes('تكلفه') || h.includes('شراء') || h.includes('سعر') || h === 'cost' || h === 'unitcost' || h === 'price') return 'unitCost';
  if (h.includes('شركه') || h.includes('مورد') || h === 'company' || h === 'supplier') return 'supplierCompany';
  if (h.includes('مندوب') || h === 'rep' || h === 'representative') return 'representativeName';
  if (h.includes('تشغيل') || h.includes('لوط') || h === 'batch' || h === 'lot') return 'batchNumber';
  if (h.includes('صلاحيه') || h.includes('انتهاء') || h === 'expiry' || h === 'exp') return 'expiryDate';
  if (h.includes('ملاحظ') || h === 'notes' || h === 'note') return 'notes';
  return '';
}

function parseBoolFlag(v: unknown): boolean {
  const s = normalizeArabic(String(v ?? ''));
  return s === 'نعم' || s === 'yes' || s === 'true' || s === '1' || s === 'غير معروفه' || s === 'مجهوله';
}

/**
 * خلية الكمية في الاستيراد: نفس قانون الأرقام اللي في الخانة (بند «الفاصلة»، ١١ ديسمبر) —
 * مفيش قارئ رابع. قبل كده كانت الفاصلة بتتشال قبل القراءة، فـ«1,5» تبقى 15 و«1.500» تبقى 1.5
 * بصامت، والكمية تدخل المخزون غلط.
 *
 * آلاف صريحة «1,500» ⇒ 1500 بلا سؤال · «1.500» ⇒ صف مرفوض بقراءتيه · «1,5» ⇒ 1.5 ·
 * غير مقروء ⇒ صف مرفوض بسبب مسمّى — ولا صفر ولا تخمين.
 */
function readQuantityCell(v: unknown): { ok: true; value: number } | { ok: false; reason: string } {
  if (typeof v === 'number') {
    return Number.isFinite(v) ? { ok: true, value: v } : { ok: false, reason: 'الكمية مش رقم' };
  }
  const text = String(v ?? '').trim();
  if (text === '') return { ok: false, reason: 'الكمية مفقودة أو أقل من أو تساوي صفر' };
  const read = readRate(text);
  if (read.ambiguous) {
    // فاصلة آلاف صريحة: «1,500» = 1500 بلا سؤال (نفس حكم المال في readMoney).
    if (/^-?\d{1,3}(?:,\d{3})+$/.test(text)) {
      const [a, b] = read.ambiguous;
      return { ok: true, value: Math.abs(a) >= Math.abs(b) ? a : b };
    }
    return {
      ok: false,
      reason: `الكمية «${text}» تحتمل قراءتين: ${formatRateReadings(read.ambiguous)} — اكتبها بوضوح (فاصلة آلاف أو نقطة عشرية).`
    };
  }
  if (!read.ok) {
    const why = read.reason === 'spaced' ? 'فيه مسافة جوه الرقم — ده رقمين مش رقم واحد'
      : read.reason === 'grouping' ? 'فواصل الآلاف فيه مش مظبوطة'
        : read.reason === 'trailing' ? 'آخره فاصلة من غير أرقام'
          : 'مش رقم';
    return { ok: false, reason: `الكمية «${text}» ${why} — صحّحها في الشيت.` };
  }
  // `ok` بلا رقم مش كمية: ما بنبعتش `null` كأنها صفر.
  if (read.value === null) return { ok: false, reason: `الكمية «${text}» مش رقم — صحّحها في الشيت.` };
  return { ok: true, value: read.value };
}

export function buildImportFromRawRows(
  rawRows: Record<string, unknown>[],
  products: Product[],
  representatives: Representative[]
): SpreadsheetImportReport {
  const productByNormName = new Map<string, Product>();
  const productById = new Map<string, Product>();
  for (const p of products) {
    productByNormName.set(normalizeArabic(p.name), p);
    if (p.tradeName) productByNormName.set(normalizeArabic(p.tradeName), p);
    productById.set(p.id, p);
  }

  const repByNormName = new Map<string, Representative>();
  for (const r of representatives) {
    repByNormName.set(normalizeArabic(r.name), r);
  }
  const productNameNorms = new Set(productByNormName.keys());
  const repNameNorms = new Set(repByNormName.keys());
  const knownCompanyNorms = new Set<string>();
  for (const p of products) if (p.company) knownCompanyNorms.add(normalizeArabic(p.company));
  for (const r of representatives) if ((r as any).company) knownCompanyNorms.add(normalizeArabic((r as any).company));

  const items: OpeningInventoryItem[] = [];
  const unmatchedRows: UnmatchedImportRow[] = [];
  const invalidRows: { rowNumber: number; rawName: string; reason: string }[] = [];
  const dateWarnings: { rowNumber: number; rawName: string; field: string; kind: 'future' | 'ancient'; raw: string; value: string }[] = [];
  const groupMap = new Map<string, OpeningInventorySourceGroup>();

  rawRows.forEach((raw, i) => {
    const rowNumber = i + 2;
    const mapped: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(raw)) {
      const target = mapColumnKey(k);
      if (target) mapped[target] = val;
    }

    const rawName = resolveLegacyCsvEscape(
      decodeCsvFormulaEscape(String(mapped.productName ?? '').trim()),
      productNameNorms);
    const rawCode = (() => {
      const code = decodeCsvFormulaEscape(String(mapped.productCode ?? '').trim());
      const candidate = legacyCsvEscapeCandidate(code);
      return candidate && !productById.has(code) && productById.has(candidate) ? candidate : code;
    })();
    if (!rawName && !rawCode) return;

    const qtyRead = readQuantityCell(mapped.quantity);
    if (!qtyRead.ok) {
      invalidRows.push({ rowNumber, rawName: rawName || rawCode, reason: qtyRead.reason });
      return;
    }
    const qty = qtyRead.value;
    if (qty <= 0) {
      invalidRows.push({
        rowNumber,
        rawName: rawName || rawCode,
        reason: 'الكمية مفقودة أو أقل من أو تساوي صفر'
      });
      return;
    }

    // نفس الأشكال الستة اللي في المستند، بنفس الترتيب — مفيش قانون تاني للاستيراد.
    // رقم مقروء غير صفر في الخلية بيكسب الوسم (ويُقال للمالك عند المراجعة)، والخلية الفاضية مجهولة،
    // والصفر والنص المشوَّش صفوف مرفوضة برسالتها.
    const explicitUnknown = parseBoolFlag(mapped.costUnknown);
    const rawCostCell = String(mapped.unitCost ?? '').trim();
    const rawCostText = normalizeArabic(rawCostCell);
    const textSaysUnknown = rawCostText.includes('غير معروف') || rawCostText === '?' || rawCostText === '-';
    const cellBlank = rawCostCell === '';
    // سلّم واحد: نفس readOpeningLineCost اللي الشاشة والتحقق بيمروا عليه — مفيش قانون تاني للاستيراد.
    const cellCost = textSaysUnknown
      ? ({ kind: 'unknown' } as const)
      : readOpeningLineCost({ unitCost: cellBlank ? null : rawCostCell, costUnknown: cellBlank ? true : explicitUnknown });
    let costUnknown = false;
    let parsedCost: number | null = null;
    if (cellCost.kind === 'unknown') {
      costUnknown = true;
      // الوسم غلاب، لكن الرقم المكتوب في الخلية **ما يترماش**: بيتحفظ على السطر ويرجع أول ما
      // الوسم يتمسح، والرسالة عند المراجعة تقول للمالك «امسح الوسم أو صحّح التكلفة».
      if ('storedValue' in cellCost && cellCost.storedValue != null) parsedCost = cellCost.storedValue;
    } else if (cellCost.kind === 'contradiction') {
      invalidRows.push({
        rowNumber,
        rawName: rawName || rawCode,
        reason: 'الخلية فاضية والسطر متوسّم إن تكلفته معروفة — اكتب التكلفة، أو سيب الخلية فاضية لو التكلفة غير معروفة'
      });
      return;
    } else if (cellCost.kind === 'zero') {
      invalidRows.push({
        rowNumber,
        rawName: rawName || rawCode,
        reason: 'سعر التكلفة صفر — اكتب التكلفة الحقيقية، أو سيب الخلية فاضية لو التكلفة غير معروفة'
      });
      return;
    } else if (cellCost.kind === 'negative') {
      invalidRows.push({
        rowNumber,
        rawName: rawName || rawCode,
        reason: `سعر التكلفة لا يمكن أن يكون سالباً — «${cellCost.raw}» سالب`
      });
      return;
    } else if (cellCost.kind === 'ambiguous') {
      invalidRows.push({
        rowNumber,
        rawName: rawName || rawCode,
        reason: `سعر التكلفة «${cellCost.raw}» يحتمل ${formatRateReadings(cellCost.options)} — اكتبه بوضوح في الملف وأعد الاستيراد`
      });
      return;
    } else if (cellCost.kind === 'invalid') {
      invalidRows.push({
        rowNumber,
        rawName: rawName || rawCode,
        reason: `${rateProblemMessage({ ok: false, raw: rawCostCell, reason: cellCost.reason }, 'تكلفة السطر')} أو سيب الخلية فاضية لو التكلفة غير معروفة`
      });
      return;
    } else {
      // رقم مقروء غير صفر: هو التكلفة. الوسم لو موجود بيفضل على السطر عشان التحقق يسمّيه
      // (COST_FLAG_IGNORED) — والقارئ الواحد بيعتمد الرقم وبيشيل الوسم عند الكتابة.
      parsedCost = roundRate(cellCost.value);
      costUnknown = explicitUnknown;
    }

    const supplierCompany = resolveLegacyCsvEscape(
      decodeCsvFormulaEscape(String(mapped.supplierCompany ?? '').trim()), knownCompanyNorms) || 'غير محدد';
    const repRaw = resolveLegacyCsvEscape(
      decodeCsvFormulaEscape(String(mapped.representativeName ?? '').trim()),
      repNameNorms) || 'غير محدد';
    const matchedRep = repRaw !== 'غير محدد' ? repByNormName.get(normalizeArabic(repRaw)) : undefined;
    const batchNumber = decodeCsvFormulaEscape(String(mapped.batchNumber ?? '').trim()) || undefined;
    // PC-081 (قرار ١٤ ديسمبر): خلية الصلاحية بتتطبّع هنا — والمستحيل **يرفض الصف** ببيان
    // (رقم الصف + اللي كتبه المستخدم)، مش بيتخزن زي ما هو.
    const expiryRaw = String(mapped.expiryDate ?? '').trim();
    let expiryDate: string | undefined;
    if (expiryRaw) {
      const expiryRead = readImportDate(expiryRaw);
      if (!expiryRead.ok) {
        invalidRows.push({
          rowNumber,
          rawName: rawName || rawCode,
          reason: `تاريخ الصلاحية «${expiryRaw}» غير صالح (${expiryRead.reason === 'impossible' ? 'تاريخ مستحيل' : 'مش تاريخ مقروء'}) — صحّحه في الملف وأعد الاستيراد`
        });
        return;
      }
      expiryDate = expiryRead.value;
      if (expiryRead.future || expiryRead.ancient) {
        dateWarnings.push({
          rowNumber,
          rawName: rawName || rawCode,
          field: 'تاريخ الصلاحية',
          kind: expiryRead.future ? 'future' : 'ancient',
          raw: expiryRaw,
          value: expiryRead.value
        });
      }
    }
    const notes = decodeCsvFormulaEscape(String(mapped.notes ?? '').trim()) || undefined;

    const matchedProduct =
      (rawCode && productById.get(rawCode)) ||
      (rawName && productByNormName.get(normalizeArabic(rawName))) ||
      undefined;

    if (!matchedProduct) {
      unmatchedRows.push({
        rowNumber,
        rawName: rawName || rawCode,
        unit: decodeCsvFormulaEscape(String(mapped.unit ?? '').trim()) || 'عبوة',
        quantity: roundQty(qty),
        unitCost: parsedCost == null ? null : parsedCost,
        costUnknown,
        supplierCompany,
        representativeName: matchedRep ? matchedRep.name : repRaw,
        batchNumber,
        expiryDate,
        notes
      });
      return;
    }

    // R-073: وحدة مختلفة عن وحدة الصنف المسجلة تُرفض بالاسم — لا تحويل صامت للكمية/التكلفة.
    const importedUnit = (() => {
      const unit = decodeCsvFormulaEscape(String(mapped.unit ?? '').trim());
      const candidate = legacyCsvEscapeCandidate(unit);
      return candidate && matchedProduct.unit
        && normalizeArabic(unit) !== normalizeArabic(matchedProduct.unit)
        && normalizeArabic(candidate) === normalizeArabic(matchedProduct.unit)
        ? candidate : unit;
    })();
    if (importedUnit && matchedProduct.unit && normalizeArabic(importedUnit) !== normalizeArabic(matchedProduct.unit)) {
      invalidRows.push({
        rowNumber,
        rawName: rawName || rawCode,
        reason: `الوحدة «${importedUnit}» مختلفة عن وحدة الصنف المسجلة «${matchedProduct.unit}» — صحّح الوحدة في الملف أو عدّل وحدة الصنف أولاً`
      });
      return;
    }

    const effectiveCompany =
      supplierCompany !== 'غير محدد'
        ? supplierCompany
        : (matchedProduct.company || matchedRep?.company || 'غير محدد');
    const effectiveRepName = matchedRep ? matchedRep.name : repRaw;
    const groupKey = `${normalizeArabic(effectiveCompany)}|${matchedRep?.id || normalizeArabic(effectiveRepName)}`;
    let group = groupMap.get(groupKey);
    if (!group) {
      group = {
        id: generateId(),
        supplierCompany: effectiveCompany,
        representativeId: matchedRep?.id,
        representativeName: effectiveRepName
      };
      groupMap.set(groupKey, group);
    }

    items.push({
      id: generateId(),
      productId: matchedProduct.id,
      productCode: rawCode || undefined,
      productName: matchedProduct.name,
      unit: importedUnit || matchedProduct.unit || 'عبوة',
      quantity: roundQty(qty),
      unitCost: parsedCost == null ? null : parsedCost,
      costUnknown,
      supplierCompany: group.supplierCompany,
      representativeId: group.representativeId,
      representativeName: group.representativeName,
      batchNumber,
      expiryDate,
      notes,
      sourceGroupId: group.id
    });
  });

  return {
    items,
    groups: Array.from(groupMap.values()),
    unmatchedRows,
    invalidRows,
    dateWarnings,
    totalRowsRead: rawRows.length
  };
}

export function parseCsvOrTsvText(
  text: string,
  products: Product[],
  representatives: Representative[]
): SpreadsheetImportReport {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { items: [], groups: [], unmatchedRows: [], invalidRows: [], totalRowsRead: 0 };
  }

  const first = lines[0];
  const delimiter = first.includes('\t') ? '\t' : (first.includes(';') && !first.includes(',')) ? ';' : ',';
  const splitRow = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = !inQuotes;
      } else if (ch === delimiter && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const firstCols = splitRow(first);
  const hasHeader = firstCols.some(c => mapColumnKey(c) !== '');
  const headers = hasHeader
    ? firstCols
    : ['اسم الصنف', 'الوحدة', 'الكمية', 'سعر التكلفة', 'الشركة', 'المندوب', 'ملاحظات'];
  const dataLines = hasHeader ? lines.slice(1) : lines;
  // PDF16 (٣): اللصق كان بلا سقف صفوف (الملف محروس بـ١٠ آلاف واللصق لأ) —
  // نفس السقف ونفس الرسالة، قبل بناء أي صف.
  if (dataLines.length > MAX_OPENING_IMPORT_ROWS) {
    throw new Error(`عدد الصفوف الملصقة (${dataLines.length}) يتجاوز الحد الأقصى المسموح به في المستند الواحد (${MAX_OPENING_IMPORT_ROWS} صف) — قسّم اللصق على مستندين`);
  }

  const rawRows: Record<string, unknown>[] = dataLines.map(line => {
    const cols = splitRow(line);
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });

  return buildImportFromRawRows(rawRows, products, representatives);
}

export const MAX_OPENING_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_OPENING_IMPORT_ROWS = 10000;

export async function importOpeningSpreadsheet(
  input: File | ArrayBuffer,
  products: Product[],
  representatives: Representative[]
): Promise<SpreadsheetImportReport> {
  const declaredSize = input instanceof ArrayBuffer ? input.byteLength : Number((input as { size?: number })?.size || 0);
  if (declaredSize > MAX_OPENING_IMPORT_BYTES) {
    throw new Error(`حجم الملف (${(declaredSize / (1024 * 1024)).toFixed(1)} MB) يتجاوز الحد الأقصى المسموح به (10 MB)`);
  }
  const buf = input instanceof ArrayBuffer ? input : await input.arrayBuffer();
  if (buf.byteLength > MAX_OPENING_IMPORT_BYTES) {
    throw new Error('حجم الملف يتجاوز الحد الأقصى المسموح به (10 MB)');
  }
  const XLSX = await import('xlsx');
  // AGP-050 (مقاس ١٥ ديسمبر): السقف كان بيتفحص **بعد** ما الملف يتفك كامل في الذاكرة
  // (`XLSX.read` ثم `sheet_to_json` على كل الصفوف) — ملف ٩ ميجا بـ١٠٠ ألف صف كان بيفضل
  // ثانية كاملة و٢٦٠ ميجا رام في واجهة البرنامج عشان يترفض في الآخر. دلوقتي الفك نفسه
  // بيتحدد بـ`sheetRows` عند صف واحد فوق الحد: صف زيادة كفاية للحكم، وباقي الملف ما بيتحمّلش.
  // (+٢ لأن أول صف بيتقرا رؤوس أعمدة — فالمطلوب صف رأس + الحد + صف زيادة.)
  const ROW_PROBE = MAX_OPENING_IMPORT_ROWS + 2;
  const wb = XLSX.read(buf, { type: 'array', sheetRows: ROW_PROBE });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    return { items: [], groups: [], unmatchedRows: [], invalidRows: [], totalRowsRead: 0 };
  }
  const sheet = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  if (rawRows.length > MAX_OPENING_IMPORT_ROWS) {
    throw new Error(`عدد الصفوف يتجاوز الحد الأقصى المسموح به في المستند الواحد (${MAX_OPENING_IMPORT_ROWS} صف) — قسّم الملف على مستندين`);
  }
  return buildImportFromRawRows(rawRows, products, representatives);
}

/**
 * AGP-042 (مقاس المشرف ١١:٣١): نموذج الاستيراد كان بيكتب **أسعار الشراء الحقيقية** لأصناف المحل
 * في الصفوف النموذجية — فاللي إيده مش على الأرباح بينزّل ملف فيه تكاليفه الحقيقية. لما الأرباح
 * مقفولة النموذج بيستخدم أمثلة عامة (مش أصناف المحل)، وبيرجع لأصناف المحل لما تتفتح الأرباح.
 */
export function buildOpeningTemplateRows(
  products: Product[] = [],
  hideFinancials = false
): { headers: string[]; rows: (string | number)[][] } {
  const headers = [
    'اسم الصنف',
    'الوحدة',
    'الكمية',
    'سعر التكلفة',
    'التكلفة غير معروفة',
    'الشركة',
    'المندوب',
    'رقم التشغيلة',
    'تاريخ الصلاحية',
    'ملاحظات'
  ];
  const genericRows: (string | number)[][] = [
    ['اميداكلوبرايد 35%', 'عبوة', 20, 120, 'لا', 'شركة أ', 'غير محدد', 'B-101', '2027-06-01', 'جرد افتتاحي'],
    ['مانكوزيب 80%', 'كيلو', 15, 95, 'لا', 'شركة ب', 'أحمد علي', '', '', '']
  ];
  if (hideFinancials || products.length === 0) return { headers, rows: genericRows };
  const rows = products.slice(0, 3).map((p, idx) => [
    p.name,
    p.unit || 'عبوة',
    (idx + 1) * 10,
    p.purchasePrice > 0 ? p.purchasePrice : 100,
    'لا',
    p.company || 'غير محدد',
    'غير محدد',
    '',
    '',
    'مثال من أصنافك'
  ]);
  return { headers, rows };
}

/** منخفض ٣٦: كل ورقة Excel لأول المدة تمر بمحوّل التواريخ الواحد —
 * تاريخ المستند والصلاحية والتسوية خلايا تاريخ حقيقية dd/mm/yyyy،
 * لا نص ISO يقرأه Excel بلوكال الجهاز. أعمدة التاريخ مسماة صراحة
 * فلا يتحول اسم صنف أو رقم تشغيلة يشبه تاريخًا. */
export function buildOpeningTemplateSheetData(products: Product[] = [], hideFinancials = false) {
  const { headers, rows } = buildOpeningTemplateRows(products, hideFinancials);
  return buildExcelSheetData([headers, ...rows], { dateColumns: [8] });
}

function sheetFromExcelData(XLSX: any, data: ReturnType<typeof buildExcelSheetData>) {
  const ws = XLSX.utils.aoa_to_sheet(data.aoa);
  for (const cell of data.moneyCells) {
    const addr = XLSX.utils.encode_cell(cell);
    if (ws[addr]) ws[addr].z = data.moneyFormat;
  }
  for (const cell of data.dateCells) {
    const addr = XLSX.utils.encode_cell(cell);
    if (ws[addr]) ws[addr].z = cell.format;
  }
  return ws;
}

export async function downloadOpeningTemplateXlsx(products: Product[] = [], hideFinancials = false): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = sheetFromExcelData(XLSX, buildOpeningTemplateSheetData(products, hideFinancials));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'بضاعة أول المدة');
  XLSX.writeFile(wb, `نموذج-بضاعة-أول-المدة-${todayLocalDate()}.xlsx`);
}


/** XLSX33-9 (تحقق 1.7.63): خلية CSV تبدأ بـ = + - @ (أو تاب/مسافة/فاصلة
 * علوية قبلها) يفسرها Excel معادلة — تُهرَّب بعلامة فاصلة علوية + مسافة
 * صفرية العرض فتظهر نصًا في Excel، والعلامة نفسها غير ملتبسة: الاستيراد
 * يشيلها ويرجع النص حرفيًا، والاسم الحرفي اللي بيبدأ بفاصلة علوية
 * («'=مبيد») بيتهرَّب هو كمان فلا يلتبس بالمهرب. الأرقام الحقيقية
 * (ومنها السالبة) لا تُمس. */
const CSV_FORMULA_START = /^['\u200B\t\r ]*[=+\-@]/;
const CSV_ESCAPE_MARKER = "'\u200B";
export function csvSafeCell(c: unknown): string {
  if (typeof c === 'number') return String(c);
  const text = String(c ?? '');
  const guarded = CSV_FORMULA_START.test(text) && !/^-?\d+(\.\d+)?$/.test(text.trim())
    ? CSV_ESCAPE_MARKER + text : text;
  return `"${guarded.replace(/"/g, '""')}"`;
}

/** فك علامة الهروب بتاعتنا وحدها — أي نص آخر يفضل حرفيًا. */
export function decodeCsvFormulaEscape(text: string): string {
  const t = String(text ?? '');
  if (t.startsWith(CSV_ESCAPE_MARKER) && CSV_FORMULA_START.test(t.slice(CSV_ESCAPE_MARKER.length))) {
    return t.slice(CSV_ESCAPE_MARKER.length);
  }
  // نسخ من Excel: الفاصلة العلوية بتتاكل ويفضل الحرف الصفري وحده.
  if (t.startsWith('\u200B') && CSV_FORMULA_START.test(t.slice(1))) return t.slice(1);
  return t;
}

/** ملفات 1.7.63 القديمة هرَّبت بفاصلة علوية وحدها — فكّها ملتبس مع اسم
 * حرفي بيبدأ بها، فلا تُفك إلا بالمطابقة: النص الحرفي غير معروف
 * والمفكوك معروف. عند معرفة الاثنين الحرفي يكسب ولا تخمين. */
function legacyCsvEscapeCandidate(text: string): string | null {
  if (!/^'[\t ]*[=+\-@]/.test(text)) return null;
  const stripped = text.slice(1);
  if (/^-?\d+(\.\d+)?$/.test(stripped.trim())) return null;
  return stripped;
}
function resolveLegacyCsvEscape(text: string, knownNorms: Set<string>): string {
  const candidate = legacyCsvEscapeCandidate(text);
  if (!candidate) return text;
  if (knownNorms.has(normalizeArabic(text))) return text;
  return knownNorms.has(normalizeArabic(candidate)) ? candidate : text;
}

export function downloadOpeningTemplateCsv(products: Product[] = [], hideFinancials = false): void {
  const { headers, rows } = buildOpeningTemplateRows(products, hideFinancials);
  const sample = rows[0];
  const csv = '\uFEFF' + [headers, sample].map(r => r.map(csvSafeCell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `نموذج-بضاعة-أول-المدة-${todayLocalDate()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function buildOpeningDocExcelSheets(
  doc: OpeningInventoryDocument,
  adjustments: OpeningInventoryAdjustment[] = [],
  hideFinancials = false
) {
  const headers = [
    'رقم المستند', 'التاريخ', 'اسم الصنف', 'الوحدة', 'الكمية',
    'سعر التكلفة', 'إجمالي التكلفة', 'الشركة', 'المندوب',
    'رقم التشغيلة', 'تاريخ الصلاحية', 'ملاحظات'
  ];
  const rows = doc.items.map(item => [
    doc.docNumber,
    doc.openingDate,
    item.productName,
    item.unit,
    item.quantity,
    hideFinancials ? 'محمي' : exportUnitCell(item),
    hideFinancials ? 'محمي' : exportLineCell(item),
    item.supplierCompany || 'غير محدد',
    item.representativeName || 'غير محدد',
    item.batchNumber || '',
    item.expiryDate || '',
    item.notes || ''
  ]);
  const sheets = [{
    name: 'بضاعة أول المدة',
    // P13: خلايا الفلوس أرقام خام بتنسيق عملة المحل، مش نص.
    data: buildExcelSheetData([headers, ...rows], {
      currency: getCurrentShopCurrency(), moneyColumns: [5, 6], dateColumns: [1, 10]
    })
  }];
  if (adjustments.length > 0) {
    const adjHeaders = ['التاريخ', 'نوع التسوية', 'السبب', 'القائم بالتعديل', 'الصنف', 'الرصيد السابق', 'التعديل', 'الرصيد الجديد', 'التكلفة'];
    const adjRows: (string | number)[][] = [];
    for (const adj of adjustments) {
      for (const line of adj.items) {
        adjRows.push([
          adj.date,
          adj.adjustmentType === 'extra_batch' ? 'دفعة افتتاحية إضافية' : 'تسوية فرق جرد',
          adj.reason,
          adj.adjustedBy,
          line.productName,
          line.previousStock,
          line.deltaQuantity,
          line.newStock,
          hideFinancials ? 'محمي' : line.unitCost
        ]);
      }
    }
    sheets.push({
      name: 'التسويات والدفعات الإضافية',
      data: buildExcelSheetData([adjHeaders, ...adjRows], {
        currency: getCurrentShopCurrency(), moneyColumns: [8], dateColumns: [0]
      })
    });
  }
  return sheets;
}

export async function exportOpeningDocToExcel(
  doc: OpeningInventoryDocument,
  adjustments: OpeningInventoryAdjustment[] = [],
  hideFinancials = false
): Promise<void> {
  const gate = await requireFlushedBefore('التصدير');
  if (!gate.ok) { appAlert(gate.message); return; }
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  for (const sheet of buildOpeningDocExcelSheets(doc, adjustments, hideFinancials)) {
    XLSX.utils.book_append_sheet(wb, sheetFromExcelData(XLSX, sheet.data), sheet.name);
  }
  XLSX.writeFile(wb, `بضاعة-أول-المدة-${doc.docNumber}-${todayLocalDate()}.xlsx`);
}

export async function exportOpeningDocToCsv(doc: OpeningInventoryDocument, hideFinancials = false): Promise<void> {
  const gate = await requireFlushedBefore('التصدير');
  if (!gate.ok) { appAlert(gate.message); return; }
  const headers = [
    'اسم الصنف',
    'الوحدة',
    'الكمية',
    'سعر التكلفة',
    'إجمالي التكلفة',
    'الشركة',
    'المندوب',
    'رقم التشغيلة',
    'تاريخ الصلاحية',
    'ملاحظات'
  ];
  const rows = doc.items.map(item => [
    item.productName,
    item.unit,
    item.quantity,
    hideFinancials ? 'محمي' : exportUnitCell(item),
    hideFinancials ? 'محمي' : exportLineCell(item),
    item.supplierCompany || 'غير محدد',
    item.representativeName || 'غير محدد',
    item.batchNumber || '',
    item.expiryDate || '',
    item.notes || ''
  ]);
  const csv = '\uFEFF' + [headers, ...rows]
    .map(r => r.map(csvSafeCell).join(','))
    .join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `بضاعة-أول-المدة-${doc.docNumber}-${todayLocalDate()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
