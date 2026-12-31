import { useWriteForm } from '../lib/useWriteForm';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../store/AppContext';
import { sumAmounts } from '../lib/amounts';
// TX-05: مفتاح اليوم المحلي للتدقيق — نفس المفتاح للفلتر وللعرض (سطر 01:30 القاهرة كان بيقع في اليوم السابق).
import { formatCurrency, formatDate, todayLocalDate, arabicCountPhrase, auditLogInRange, localDateKey, shopCurrency } from '../lib/utils';
import { getNetCollections, netCollectionsWarning, getProfitSummary, getPurchasesSummary, getOpeningStockSummary, getInventoryValuation, getUnknownCostSaleLines, getStockLayerDrift, getOpeningDocUnitsWithoutLayers, getPeriodValuationBasis, getInventoryValuationAsOf, sumMoneyRows, invoiceHasUnreadableAmount, returnHasUnreadableAmount, countInvoiceUnreadableFields, countReturnUnreadableFields, getRepresentativeReturnValue, getReturnCost, getOpeningDocsValueInPeriod, collectUnreadableAmounts, namedExclusionLines, stockStateLabel, isKnownUnitCost, buildStockReportRows, explainedShortfallByProduct, stockShortfallSummary, getRepresentativeBalance, documentTotalMismatches, documentMismatchDetail, unreadableCollections, settlementHasUnreadableAmount, countSettlementUnreadableFields } from '../lib/accounting';
import { totalExpenses, expensesInPeriod } from '../lib/expenses';
import { Download, FileSpreadsheet, FileText, Calendar, X, History, ShieldCheck, ChevronLeft, ChevronRight } from 'lucide-react';
import { exportToJSONAsync, exportJsonFileAsync, flushToSqlite } from '../db/storage';
import { collectUiPreferences } from '../lib/uiPreferencesSync';
import { appAlert, appConfirm } from '../lib/dialogs';
import { requireFlushedBefore } from '../lib/flushGate';
import MoneyMarksPanel from '../components/MoneyMarksPanel';
import { useProfitUnlock } from '../components/ProfitGate';
import { repIdFromLine } from '../lib/representativeAudit';
import { openingLineValue } from '../lib/openingInventory';
import { toAmount, moneyCellText, readMoney } from '../lib/amounts';
import { buildCostSheet } from '../lib/booksSheet';
import { isInvertedPeriod, INVERTED_PERIOD_MESSAGE } from '../lib/periodRange';
import { liveReturns } from '../lib/returnCancel';
import { exportExcel } from '../lib/excelExport';
import { customerDebtsReport, collectionsReport, customerReturnsReport, representativeBalancesReport, type ReportTable } from '../lib/reportRows';

async function exportPdf(
  title: string,
  headers: string[],
  rows: (string | number)[][],
  fileName: string,
  companyName?: string,
  companyPhone?: string,
  companyAddress?: string,
  companyLogo?: string,
  notes?: string[],
  footerNote?: string,
  extra?: { orientation?: 'portrait' | 'landscape'; colWidths?: number[]; firstColumnEmphasis?: boolean; identityLine?: string; totalsStartIndex?: number; totalsRowIndex?: number; currency?: string; subtitle?: string }
) {
  const { exportArabicTablePdf } = await import('../lib/pdf');
  await exportArabicTablePdf({
    title,
    headers,
    rows,
    fileName,
    companyName,
    companyPhone,
    companyAddress,
    companyLogo,
    notes,
    footerNote,
    orientation: extra?.orientation,
    colWidths: extra?.colWidths,
    firstColumnEmphasis: extra?.firstColumnEmphasis,
    identityLine: extra?.identityLine,
    totalsStartIndex: extra?.totalsStartIndex,
    totalsRowIndex: extra?.totalsRowIndex,
    currency: extra?.currency,
    subtitle: extra?.subtitle
  });
}

// متوسط ٢٠/٢١: طباعة وواتساب لأي جدول تقرير من نفس صفوفه.
async function printTable(title: string, headers: string[], rows: (string | number)[][],
  company: { name?: string; phone?: string; address?: string; logo?: string }, notes?: string[], subtitle?: string) {
  const { printRtlReport } = await import('../lib/pdf');
  await printRtlReport({ title, headers, rows, companyName: company.name, companyPhone: company.phone,
    companyAddress: company.address, companyLogo: company.logo, notes, subtitle });
}
async function shareTableWhatsapp(title: string, headers: string[], rows: (string | number)[][],
  fileName: string, company: { name?: string; phone?: string; address?: string; logo?: string },
  notes?: string[], subtitle?: string) {
  const { shareReportPdfWhatsapp } = await import('../lib/pdf');
  await shareReportPdfWhatsapp({ title, headers, rows, companyName: company.name, companyPhone: company.phone,
    companyAddress: company.address, companyLogo: company.logo, notes, subtitle }, fileName);
}

export default function Reports() {
  const submitWrite = useWriteForm();
  const { data, darkMode, restoreRepresentative, reassignOpeningLines, verifyProfitPassword } = useApp();
  const companyName = data.settings?.name;
  const companyPhone = data.settings?.phone;
  const companyAddress = data.settings?.address;
  const companyLogo = data.settings?.logo;
  const currency = shopCurrency(data.settings);

  // فلتر الفترة الزمنية — يؤثر على كل التقارير المعروضة في هذه الصفحة (فيما عدا
  // تقرير المخزون الحالي، لأنه لقطة لحظية للرصيد الحالي وليس حركة زمنية)
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const hasDateFilter = !!(fromDate || toDate);
  // ١٢ ديسمبر (قارئ G): «من» بعد «إلى» = فلتر مقلوب ⇒ تنبيه صريح بدل أصفار تبدو كأنها الحقيقة.
  const periodInverted = isInvertedPeriod(fromDate, toDate);
  const periodLabel = hasDateFilter
    ? `الفترة: ${fromDate ? formatDate(fromDate) : 'البداية'} — ${toDate ? formatDate(toDate) : 'اليوم'}`
    : 'كل الفترات';

  const inRange = (d: string) => (!fromDate || d >= fromDate) && (!toDate || d <= toDate);

  const filteredInvoices = useMemo(() => data.invoices.filter(i => inRange(i.date)), [data.invoices, fromDate, toDate]);
  const filteredCollections = useMemo(() => data.collections.filter(c => inRange(c.date)), [data.collections, fromDate, toDate]);
  const filteredSettlements = useMemo(() => (data.customerSettlements || []).filter(s => inRange(s.date)), [data.customerSettlements, fromDate, toDate]);
  const filteredReturns = useMemo(() => data.returns.filter(r => inRange(r.date)), [data.returns, fromDate, toDate]);
  // «المرتجع الملغي» (مقاس): قايمة الفترة الخام كانت بتدخل كل أرقام الورق، فمرتجع ملغي كان لسه
  // بيخصم من المرتجعات ومن التحصيل ومن قيمة البضاعة الراجعة للمخزون. الأرقام من السارية وحدها،
  // والقايمة الخام فاضلة لعرض السجل.
  const livePeriodReturns = useMemo(() => liveReturns(filteredReturns), [filteredReturns]);
  const filteredRepReturns = useMemo(() => (data.representativeReturns || []).filter(r => inRange(r.date)), [data.representativeReturns, fromDate, toDate]);
  const filteredMovements = useMemo(() => (data.stockMovements || []).filter(m => inRange(m.date)), [data.stockMovements, fromDate, toDate]);
  // TX-05: يوم التدقيق محلي (نفس مفتاح العرض) — `.slice(0,10)` على UTC كان بيسقط عملية 01:30 من فلتر يومها.
  const filteredAuditLogs = useMemo(() => (data.auditLogs || []).filter(a => auditLogInRange(a, fromDate, toDate)), [data.auditLogs, fromDate, toDate]);

  const PAGE_SIZE = 50;
  // AG-P2-ص9ب: الشاشة بتحمّل 500 سطر تدقيق كحد أقصى (electron/db.cjs) — السجل بيقول الحد ده
  // صراحةً بدل ما يوهم المحل إنه شاف الكتاب كله.
  const AUDIT_LOAD_CAP = 500;
  const [activeLogTab, setActiveLogTab] = useState<'none' | 'movements' | 'audit'>('none');
  const [logPage, setLogPage] = useState(0);
  const [logLoading, setLogLoading] = useState(false);
  const [movementPageRows, setMovementPageRows] = useState<any[]>([]);
  const [movementTotalCount, setMovementTotalCount] = useState(0);
  const [movementFromDb, setMovementFromDb] = useState(false);
  const [auditPageRows, setAuditPageRows] = useState<any[]>([]);
  const [auditTotalCount, setAuditTotalCount] = useState(0);
  const [auditFromDb, setAuditFromDb] = useState(false);
  // AG-P2-ص9ب: نتيجة فحص العلاقات المرجعية كما تراها القاعدة، وفعل الإصلاح على اليتيم
  const [integrity, setIntegrity] = useState<any>(null);
  const [integrityBusy, setIntegrityBusy] = useState(false);
  const [repairNote, setRepairNote] = useState('');

  useEffect(() => {
    setLogPage(0);
  }, [fromDate, toDate, activeLogTab]);

  useEffect(() => {
    let cancelled = false;
    if (activeLogTab === 'movements') {
      const api = window.electronAPI;
      if (api?.aiQueryStockMovements) {
        setLogLoading(true);
        api.aiQueryStockMovements({
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          limit: PAGE_SIZE,
          offset: logPage * PAGE_SIZE
        }).then(res => {
          if (cancelled) return;
          if (res?.success && Array.isArray(res.rows)) {
            setMovementPageRows(res.rows);
            setMovementTotalCount(Number(res.totalCount ?? res.rows.length));
            setMovementFromDb(true);
          } else {
            const ordered = filteredMovements.slice().reverse();
            setMovementPageRows(ordered.slice(logPage * PAGE_SIZE, (logPage + 1) * PAGE_SIZE));
            setMovementTotalCount(ordered.length);
            setMovementFromDb(false);
          }
        }).catch(() => {
          if (cancelled) return;
          const ordered = filteredMovements.slice().reverse();
          setMovementPageRows(ordered.slice(logPage * PAGE_SIZE, (logPage + 1) * PAGE_SIZE));
          setMovementTotalCount(ordered.length);
          setMovementFromDb(false);
        }).finally(() => { if (!cancelled) setLogLoading(false); });
      } else {
        const ordered = filteredMovements.slice().reverse();
        setMovementPageRows(ordered.slice(logPage * PAGE_SIZE, (logPage + 1) * PAGE_SIZE));
        setMovementTotalCount(ordered.length);
        setMovementFromDb(false);
      }
    } else if (activeLogTab === 'audit') {
      const api = window.electronAPI;
      if (api?.aiQueryAuditLogs) {
        setLogLoading(true);
        api.aiQueryAuditLogs({
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          limit: PAGE_SIZE,
          offset: logPage * PAGE_SIZE
        }).then(res => {
          if (cancelled) return;
          if (res?.success && Array.isArray(res.rows)) {
            setAuditPageRows(res.rows);
            setAuditTotalCount(Number(res.totalCount ?? res.rows.length));
            setAuditFromDb(true);
          } else {
            const ordered = filteredAuditLogs.slice().reverse();
            setAuditPageRows(ordered.slice(logPage * PAGE_SIZE, (logPage + 1) * PAGE_SIZE));
            setAuditTotalCount(ordered.length);
            setAuditFromDb(false);
          }
        }).catch(() => {
          if (cancelled) return;
          const ordered = filteredAuditLogs.slice().reverse();
          setAuditPageRows(ordered.slice(logPage * PAGE_SIZE, (logPage + 1) * PAGE_SIZE));
          setAuditTotalCount(ordered.length);
          setAuditFromDb(false);
        }).finally(() => { if (!cancelled) setLogLoading(false); });
      } else {
        const ordered = filteredAuditLogs.slice().reverse();
        setAuditPageRows(ordered.slice(logPage * PAGE_SIZE, (logPage + 1) * PAGE_SIZE));
        setAuditTotalCount(ordered.length);
        setAuditFromDb(false);
      }
    }
    return () => { cancelled = true; };
  }, [activeLogTab, logPage, fromDate, toDate, filteredMovements, filteredAuditLogs]);

  // AG-P2-ص9ب: سطور أول المدة اللي صاحبها مش موجود، وفعلها الوحيد: إعادة المندوب من سطر حذفه.
  // سطر مندوب اتحذف قبل الإصلاح ده مفيش سطر حذف يحمله، فالسطر بيقول الحقيقة وطريق الخروج الوحيد
  // (نسخة احتياطية قبل الحذف) بدل ما المحل يفضل واقف مش عارف يعمل إيه.
  const runIntegrity = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.dbIntegrityReport) { setIntegrity(null); return; }
    setIntegrityBusy(true);
    try {
      const res = await api.dbIntegrityReport();
      setIntegrity(res?.success ? res : { success: false, error: res?.error || 'تعذّر الفحص' });
    } catch (e: any) {
      setIntegrity({ success: false, error: String(e?.message || e) });
    } finally {
      setIntegrityBusy(false);
    }
  }, []);

  useEffect(() => { runIntegrity(); }, [runIntegrity]);

  // AG-P2-ص9ب: الأيتام من البيانات نفسها — كل سطر يشير إلى مندوب غير موجود، مجمّع على المندوب،
  // بالوحدات والقيمة وعدد السطور والمستندات. عينة الفحص خمسة سطور فقط، والإصلاح لازم يشوف الكل.
  const openingOrphans = useMemo(() => {
    const repIds = new Set((data.representatives || []).map((r: any) => String(r.id)));
    const map = new Map<string, { repId: string; repName: string; lines: number; units: number; value: number; unknown: number; docs: string[] }>();
    for (const d of data.openingInventoryDocs || []) {
      for (const it of (d as any).items || []) {
        const rid = String(it?.representativeId || '').trim();
        if (!rid || repIds.has(rid)) continue;
        const e = map.get(rid) || { repId: rid, repName: String(it?.representativeName || ''), lines: 0, units: 0, value: 0, unknown: 0, docs: [] as string[] };
        e.lines += 1;
        e.units += toAmount(it.quantity);
        // التكلفة المجهولة مش صفر: تتعدّ وتُسمّى، وما تدخلش في القيمة المعروضة.
        // القارئ واحد (openingLineValue) — التعبير المحلي ده كان بيقول 0.00 لسطر فيه 150 بوسم.
        const lineCost = openingLineValue(it);
        if (lineCost.value != null) e.value += toAmount(it.quantity) * lineCost.value;
        else e.unknown += 1;
        const dn = String((d as any).docNumber || (d as any).id || '');
        if (dn && !e.docs.includes(dn)) e.docs.push(dn);
        map.set(rid, e);
      }
    }
    return [...map.values()];
  }, [data.representatives, data.openingInventoryDocs]);

  const deleteLineFor = useCallback((repId: string) => (data.auditLogs || []).find(
    (l: any) => l.action === 'delete' && l.entity === 'representative'
      && (String(l.entityId || '') === repId || repIdFromLine(l.details) === repId)
  ), [data.auditLogs]);

  const [reassignTarget, setReassignTarget] = useState<Record<string, string>>({});

  const reassignLines = (repId: string, repName: string) => submitWrite('reassignLines:' + repId, async write => {
    const target = reassignTarget[repId] || '';
    if (!target) {
      setRepairNote('اختر المندوب اللي هيستلم البضاعة الأول.');
      return;
    }
    setRepairNote('جارٍ نقل أسطر أول المدة...');
    const ok = await write(() => reassignOpeningLines(repId, target));
    setRepairNote(ok
      ? `انتقلت أسطر ${repName || repId} (${repId}) إلى المندوب ${target} — البضاعة غيّرت صاحبها، وقيمتها زي ما هي.`
      : `لم يتم النقل من ${repId} إلى ${target}.`);
    await runIntegrity();
  });

  const restoreRep = (repId: string, hint?: { name?: string; docNumber?: string }) => submitWrite('restoreRep:' + repId, async write => {
    setRepairNote('جارٍ إعادة المندوب...');
    const ok = await write(() => restoreRepresentative(repId, hint));
    setRepairNote(ok
      ? `أُعيد المندوب ${repId} بمعرّفه من سطر حذفه — بلا رصيد مكتوب: دَين أول المدة ييجي من سطر مستند أول المدة.`
      : `لم يُعَد المندوب ${repId} — راجع سطر الحذف في السجل.`);
    await runIntegrity();
  });

  // AG-P2-بند5/س5: أرقام الدفاتر على صفحة واحدة، كل رقم من مصدره الوحيد (لا حساب في الشاشة):
  // بضاعة أول المدة (رأس مال في المخزون، ومنها ما هو مستحق لمندوب)، وتكلفة المبيعات من ملخص الربح
  // نفسه، وتقييم المخزون من الطبقات نفسها.
  const openingStock = useMemo(() => getOpeningStockSummary(data), [data.openingInventoryDocs]);
  // M4: إجمالي المستحق للمندوبين على المحل من نفس دالة الرصيد (تشمل بضاعة أول المدة باسمهم).
  const repPayables = useMemo(() => {
    const rows = (data.representatives || []).map((r: any) => getRepresentativeBalance(r.id, data));
    return {
      total: Math.round(rows.reduce((s, b) => s + Math.max(0, b.balance), 0) * 100) / 100,
      count: rows.filter(b => b.balance > 0).length,
      unknownOpeningLines: rows.reduce((s, b) => s + b.unknownOpeningLines, 0),
      partialCount: rows.filter((b: any) => b.partial).length,
      mismatchCount: rows.reduce((s, b: any) => s + ((b.documentMismatches || []).length), 0)
    };
  }, [data]);
  const periodExpenses = useMemo(() => totalExpenses(data.expenses || [], fromDate || undefined, toDate || undefined), [data.expenses, fromDate, toDate]);
  const valuation = useMemo(() => {
    // PC-111 (قرار ١٤ ديسمبر): لازم الأصناف كمان — صنف عليه كمية وصفر طبقات كان بيختفي من
    // التقييم بلا تسمية. النداء ده كان من غير products فالقاعدة ما كانتش بتشتغل على الشاشة.
    const v = getInventoryValuation(data.inventoryLayers || [], data.products || []);
    // الورقة بتسمّي الطبقة المستبعدة باسم صنفها، لا بعددها وحده
    const unknownLayerNames = v.unknownLayerProductIds
      .map((id) => (data.products || []).find((p) => p.id === id)?.name || '')
      .filter(Boolean);
    return { ...v, unknownLayerNames };
  }, [data.inventoryLayers, data.products]);
  // PC-111: الأصناف اللي رصيدها أقل من صفر — تسمّى بالاسم على شاشة تقرير المخزون،
  // مش تندس تحت «منخفض» في الورقة.
  const negativeStockProducts = useMemo(
    () => (data.products || []).filter((p: any) => Number(p.currentStock) < 0),
    [data.products]
  );
  // tip25 (بند E): رصيد الصنف وكميات طبقاته مصدران لنفس الحقيقة. الفرق يُقاس ويُسمّى صنفاً صنفاً
  // على الشاشة وفي الورقة المطبوعة، بدل أن يرى المحل رقماً هنا ورقماً في التكلفة بلا أن يدري.
  const stockDrift = useMemo(
    () => getStockLayerDrift(data.products || [], data.inventoryLayers || [], {
      docUnitsByProduct: getOpeningDocUnitsWithoutLayers(data.openingInventoryDocs || [], data.inventoryLayers || [], data.products || []),
      explainedShortfallByProduct: explainedShortfallByProduct(data.invoices || [], data.returns || [])
    }),
    [data.products, data.inventoryLayers, data.openingInventoryDocs, data.invoices, data.returns]
  );
  // AG-P2-س5: الورقة نفسها — نفس الأرقام ونفس المصادر، بس على ورق بنطاقه المطبوع
  // tip30-٣ (حكم المالك، 10 ديسمبر): الورق بيطبع فواتير الفترة بس. كان العنوان بيتطبع من
  // fromDate/toDate والرقم من ملخص على كل الفواتير — ورقة عنوانها ديسمبر وجواها نوفمبر.
  // الورق بقى بياخد ملخص الفترة نفسها اللي اسمه مطبوع فوقه، والشاشة زي ما هي.
  const periodProfitSummary = useMemo(
    () => getProfitSummary(filteredInvoices, livePeriodReturns, data.products, periodExpenses.total),
    [filteredInvoices, livePeriodReturns, data.products, periodExpenses.total]
  );
  const unknownSaleLines = useMemo(
    () => getUnknownCostSaleLines(filteredInvoices, livePeriodReturns, data.products),
    [filteredInvoices, livePeriodReturns, data.products]
  );
  // tip30-٤: المشتريات بنفس نطاق الورقة — استلامات الفترة، والاستلام المحذوف مش في القائمة.
  const periodReceipts = useMemo(
    () => (data.stockReceipts || []).filter((r: any) => inRange(r.date)),
    [data.stockReceipts, fromDate, toDate]
  );
  const purchases = useMemo(
    () => getPurchasesSummary(periodReceipts, data.products),
    [periodReceipts, data.products]
  );
  // tip30-٦ (حكم المالك، 11 ديسمبر): المعادلة الرباعية تتقفل على الفترة. كان اتنين من الأربعة
  // مقصوصين على الفترة واتنين لأ، فأي فلتر كان بيطبع فرق كاذب (ديسمبر −1000، سبتمبر −760).
  // بفلتر: أول المدة = تقييم المخزون في بداية الفترة، آخر المخزون = تقييمه في آخرها، بإعادة بناء
  // من الطبقات المؤرخة (getInventoryValuationAsOf). بلا فلتر: أول المدة = بضاعة أول المدة المسجّلة
  // والتقييم الحالي — كل الفترة المسجّلة، وده اللي بيخلي بضاعة أول المدة تدخل من بابها.
  const basisInfo = useMemo(
    () => getPeriodValuationBasis({
      layers: data.inventoryLayers || [], invoices: data.invoices || [], products: data.products || [], receipts: data.stockReceipts || [], openingDocs: data.openingInventoryDocs || [],
      returns: data.returns || [], repReturns: data.representativeReturns || [],
      adjustments: data.openingInventoryAdjustments || [],
      fromDate, toDate
    }),
    [fromDate, toDate, data.inventoryLayers, data.invoices, data.products, data.stockReceipts, data.openingInventoryDocs, data.returns, data.openingInventoryAdjustments]
  );
  const periodBasis = basisInfo.rebuilt ? { start: basisInfo.opening, end: basisInfo.closing } : null;
  const sheetOpening = periodBasis
    ? { value: periodBasis.start ? periodBasis.start.value : 0, units: 0, lines: 0, heldByRepsValue: 0, unknownLines: periodBasis.start ? periodBasis.start.unknownLayers : 0 }
    : openingStock;
  const sheetClosing = periodBasis
    ? (periodBasis.end
      ? { ...valuation, value: periodBasis.end.value, unknownLayers: periodBasis.end.unknownLayers, layers: periodBasis.end.layers }
      : valuation)
    : valuation;
  // tip30-٦: المرتجعات اللي رجعت للمخزون في نفس نطاق الورق — الطرف اللي بيخلي المعادلة تقفل
  const periodReturnsToStock = useMemo(() => {
    let value = 0; let count = 0; let unknownCount = 0;
    for (const r of livePeriodReturns || []) {
      if (returnHasUnreadableAmount(r)) continue;
      if ((r as any).dataDamaged === true) continue;
      const detail = getReturnCost(r, data.products || []);
      if (detail.unknown) { unknownCount += 1; continue; }
      value += detail.cost;
      count += 1;
    }
    return { value: Math.round(value * 100) / 100, count, unknownCount };
  }, [livePeriodReturns, data.products]);
  // PC-067 (مقاس ١٥ ديسمبر): مرتجعات المندوبين وتسويات الجرد بتغيّر المخزون بقيمة، وكانوا بره
  // المعادلة الرباعية — فالورقة تطبع «فرق قائم — السبب مش معروف» وفيه مستند مسمّى في نفس الشاشة.
  const periodRepReturnsToStock = useMemo(() => {
    let value = 0; let count = 0; let unknownCount = 0;
    for (const r of filteredRepReturns || []) {
      const v = getRepresentativeReturnValue(r, data.products || []);
      if (v === null) { unknownCount += 1; continue; }
      value += v; count += 1;
    }
    return { value: Math.round(value * 100) / 100, count, unknownCount };
  }, [filteredRepReturns, data.products]);
  const periodInventoryAdjustments = useMemo(() => {
    let value = 0; let count = 0; let unknownCount = 0;
    for (const adj of (data.openingInventoryAdjustments || [])) {
      const day = localDateKey(String((adj as any).date || (adj as any).createdAt || ''));
      if (fromDate && day && day < fromDate) continue;
      if (toDate && day && day > toDate) continue;
      count += 1;
      for (const it of ((adj as any).items || [])) {
        const delta = Number(it && it.deltaQuantity);
        const cost = Number(it && it.unitCost);
        if ((it && it.costUnknown === true) || !Number.isFinite(cost) || !Number.isFinite(delta)) { unknownCount += 1; continue; }
        value += delta * cost;
      }
    }
    return { value: Math.round(value * 100) / 100, count, unknownCount };
  }, [data.openingInventoryAdjustments, fromDate, toDate]);
  // tip30-١١: مستند أول مدة تاريخه جوه الفترة = وارد الفترة، مش أول مدة
  const openingDocsInPeriod = useMemo(
    () => getOpeningDocsValueInPeriod(data.openingInventoryDocs || [], fromDate, toDate),
    [data.openingInventoryDocs, fromDate, toDate]
  );
  // tip30-١٢: تكلفة الدفعات (FIFO) للفترة — عشان سطر الفرق يسمّي سببه لما يكون معروف
  const periodFifoCost = useMemo(() => {
    if (basisInfo.rebuilt) {
      const start = basisInfo.opening ? basisInfo.opening.fifoCostOfSales : 0;
      const end = basisInfo.closing ? basisInfo.closing.fifoCostOfSales : 0;
      return Math.round((end - start) * 100) / 100;
    }
    // بلا فلتر: تكلفة الدفعات لكل الفترة المسجّلة — عشان سطر الفرق يسمّي سببه هنا كمان
    const all = getInventoryValuationAsOf({
      layers: data.inventoryLayers || [], invoices: data.invoices || [], products: data.products || [],
      receipts: data.stockReceipts || [], openingDocs: data.openingInventoryDocs || [],
      returns: data.returns || [], repReturns: data.representativeReturns || [],
      date: '', boundary: 'end'
    });
    return Math.round(all.fifoCostOfSales * 100) / 100;
  }, [basisInfo, data.inventoryLayers, data.invoices, data.products, data.stockReceipts, data.openingInventoryDocs, data.returns]);
  // tip30-١٤: الاستلامات المحذوفة في نطاق الورق — من سجل التدقيق نفسه، مش من الذاكرة
  const deletedReceipts = useMemo(() => {
    const rows: Array<{ label: string; date: string; details: string }> = [];
    for (const log of data.auditLogs || []) {
      if (String((log as any).action || '') !== 'delete') continue;
      if (!/stockReceipt/i.test(String((log as any).entity || ''))) continue;
      // TX-05: نفس مفتاح اليوم المحلي المستخدم في الفلتر.
      const day = localDateKey(String((log as any).timestamp || ''));
      if (fromDate && day && day < fromDate) continue;
      if (toDate && day && day > toDate) continue;
      rows.push({ label: String((log as any).entityId || 'استلام'), date: day, details: String((log as any).details || '') });
    }
    return rows;
  }, [data.auditLogs, fromDate, toDate]);
  const costSheet = useMemo(() => buildCostSheet({
    fromDate, toDate, costOfSales: toAmount(periodProfitSummary.cost), expenses: periodExpenses, returnsToStock: periodReturnsToStock,
    repReturnsToStock: periodRepReturnsToStock, inventoryAdjustments: periodInventoryAdjustments,
    fifoCostOfSales: periodFifoCost,
    // M7: عجز الفترة الصافي — سبب مسمّى لفرق المعادلة بمقداره فقط
    stockShortfall: stockShortfallSummary(filteredInvoices, livePeriodReturns),
    deletedReceipts,
    valuation: sheetClosing, openingStock: sheetOpening,
    purchases: { ...purchases, openingDocsInPeriod }, unknownSaleLines, stockDrift,
    basis: { rebuilt: !!periodBasis, addedBackSalesAtStart: periodBasis?.start?.addedBackSales, addedBackSalesAtEnd: periodBasis?.end?.addedBackSales }
  }), [fromDate, toDate, periodProfitSummary, periodExpenses, sheetClosing, sheetOpening, purchases, openingDocsInPeriod, periodFifoCost, deletedReceipts, periodReturnsToStock, periodRepReturnsToStock, periodInventoryAdjustments, unknownSaleLines, stockDrift, periodBasis, filteredInvoices, livePeriodReturns]);
  // النطاق على الورق نفسه: أول صفوف الورقة، مش حاشية على الشاشة
  // الفترة والاستثناءات بتتطبع في بلوك فوق الجدول، والجدول بيفضل للبنود اللي لها مبلغ.
  // ولا اسم الملف بيتطبع على الورق: التذييل بيقول «اتعمل في ...» مش اسم التنزيل.
  // ١٢ ديسمبر (قارئ M): ورقة «تكلفة المبيعات وتقييم المخزون» كانت بتتطبع من التقارير بلا كلمة سر —
  // أي موظف يقرا التكلفة والربح. القفل بقى هنا زي صفحة الأرباح، بس بالنص جوه الصفحة (مش نافذة منبثقة).
  const [costSheetAskPassword, setCostSheetAskPassword] = useState(false);
  const [costSheetUnlocked, setCostSheetUnlocked] = useState(false);
  const [costSheetPassword, setCostSheetPassword] = useState('');
  const [costSheetPasswordError, setCostSheetPasswordError] = useState('');
  const hasProfitPassword = !!(data.settings?.hasProfitPassword || String(data.settings?.profitPassword || '').trim());
  const profitGate = useProfitUnlock();
  // No password set is a setup state, never open: cost/profit stay masked until set+unlocked.
  const profitVisible = costSheetUnlocked || profitGate.unlocked;
  const openCostSheet = () => {
    if (!profitVisible) {
      setCostSheetPasswordError('');
      setCostSheetAskPassword(true);
      return;
    }
    printCostSheet();
  };
  const submitCostSheetPassword = async () => {
    const res = await verifyProfitPassword(costSheetPassword);
    if (!res || !res.valid) {
      setCostSheetPasswordError('كلمة السر غلط — الورقة ما اتطبعتش.');
      return;
    }
    setCostSheetUnlocked(true);
    setCostSheetAskPassword(false);
    setCostSheetPassword('');
    printCostSheet();
  };
  const printCostSheet = () => submitWrite('oldReportPdf:costSheet', async () => { await exportPdf(costSheet.title, costSheet.headers,
    costSheet.rows,
    '', companyName, companyPhone, companyAddress, companyLogo,
    costSheet.scope); });

  // AG-P2 (tip24): إجماليات الصفحة تمرّ على قارئ واحد — السجل غير المقروء يُستبعد ويُعدّ ويُسمّى،
  // بدل reduce خام يحوّل الإجمالي إلى «ليس رقمًا» أو يلزق نصاً في رقم.
  const salesScope = sumMoneyRows(filteredInvoices, i => i.total, invoiceHasUnreadableAmount, countInvoiceUnreadableFields);
  const returnsScope = sumMoneyRows(livePeriodReturns, r => r.total, returnHasUnreadableAmount, countReturnUnreadableFields);
  // tip24/المصدر الواحد (قرار المالك، ١٢ ديسمبر): إجمالي المبيعات **من getProfitSummary نفسها** —
  // مش جمع تاني جنبها. الإيراد شامل الفاتورة التالفة (البيع حصل ومبلغها مخزَّن ومقروء)، وتكلفتها
  // هي اللي مجهولة، والربح المؤكد بيستبعدها. الرقم واحد على الشاشة والورق والإكسل والمساعد.
  const totalSales = periodProfitSummary.sales;
  // صافي التحصيلات بعد خصم أي مبالغ استُرِدَّت نقداً للعملاء عند مرتجعاتهم — من المرتجعات المقروءة وحدها
  const totalRefundsToCustomers = sumMoneyRows(
    livePeriodReturns, r => r.refundAmount, returnHasUnreadableAmount, countReturnUnreadableFields
  ).value;
  // «كاش لم يُرَد» (مقاس ١٤ ديسمبر، سطح رابع): القايمة اللي بتوصل `getNetCollections` لازم تشمل
  // المرتجع الملغي كمان، وإلا خصم الكاش بيتوه — كانت التقارير ٣٠٠ ولوحة التحكم ١٥٠ لنفس الفترة.
  const totalCollections = getNetCollections(filteredCollections, filteredReturns);
  // تسويات العملاء: خصم من المديونية بلا كاش — بند مستقل، لا داخل التحصيلات ولا الخزينة.
  const settlementsScope = sumMoneyRows(filteredSettlements, s => s.amount, settlementHasUnreadableAmount, countSettlementUnreadableFields);
  const totalSettlements = settlementsScope.value;
  // البند 8: تحصيلات بقيت بلا فاتورة (حُذفت فاتورتها) — المال حقيقي ولا يُستَرجع تلقائياً، فيُسمّى
  // عدده ومبلغه صراحةً بدل أن يختفي من التقرير.
  // 1.7.56 (سرعة): خريطة فواتير بالمعرّف مرة واحدة — البحث الخطي داخل كل تحصيل
  // كان تربيعيًا (٥٠ ألف تحصيل مرتبط ≈ ٤٨ ثانية تجميد). النتيجة نفسها حرفيًا.
  const invoiceById = useMemo(
    () => new Map((data.invoices || []).map(i => [i.id, i])),
    [data.invoices]
  );
  const orphanCollections = useMemo(
    () => (data.collections || []).filter(c => c.invoiceId && !invoiceById.has(c.invoiceId)),
    [data.collections, invoiceById]
  );
  // جمع مبلغ عبر المصدر الواحد: `Number(c.amount || 0)` على نص غير مقروء بيرجّع NaN فيلوّث الإجمالي
  const orphanCollectionsTotal = sumAmounts(orphanCollections, c => (c as any).amount);
  // AG-P2-M71b: تحصيل مسجّل على عميل غير عميل فاتورته — الحالة التي كان يتركها نقل الفاتورة وحده.
  // يُسمّى بالفاتورة والمبلغ والعميلين حتى يعرف المحل أي فاتورة ناقصة وبكم.
  const misplacedCollections = useMemo(
    () => (data.collections || [])
      .map(c => ({ c, inv: c.invoiceId ? invoiceById.get(c.invoiceId) : undefined }))
      .filter(x => !!x.inv && x.inv.customerId !== x.c.customerId),
    [data.collections, invoiceById]
  );
  const misplacedTotal = misplacedCollections.reduce((s, x) => s + toAmount(x.c.amount), 0);
  const totalReturns = returnsScope.value;
  // tip25 (خطوة 1): مجموع مرتجعات المندوبين من التعريف الواحد، لا من totalValue خام
  const repReturnValues = filteredRepReturns.map(r => getRepresentativeReturnValue(r, data.products));
  const totalRepReturns = repReturnValues.reduce((s: number, v) => s + (typeof v === 'number' ? v : 0), 0);
  const unknownRepReturns = repReturnValues.filter(v => typeof v !== 'number').length;

  // تصدير JSON هنا كامل حرفي غير مشفر (يشمل التكاليف والأسرار) — الاسم
  // والتنبيه يقولان ذلك صراحة، لا «بدون تكاليف» كما كان مكتوبًا كذبًا.
  const handleExportJSONInner = async () => {
    const go = appConfirm(
      'تحذير: ملف JSON كامل غير مشفر يشمل كل شيء — التكاليف والأرباح وكود التفعيل وكلمة سر البرنامج وتوكنات الربط. أي حد ياخد الملف يقدر يقرأها. متأكد؟'
    );
    if (!go) return;
    const defaultName = `agri-plus-full-${todayLocalDate()}.json`;
    const gate = await requireFlushedBefore('التصدير', flushToSqlite);
    if (!gate.ok) { appAlert(gate.message); return; }
    const fileRes = await exportJsonFileAsync('full', collectUiPreferences(darkMode), defaultName);
    if (fileRes) {
      if (fileRes.canceled) return;
      if (!fileRes.success) { appAlert('فشل تصدير JSON: ' + (fileRes.error || 'سبب غير معروف')); return; }
      appAlert(`✓ نجح التصدير: ملف JSON الكامل غير المشفر (يشمل التكاليف) ونجح فحص بصمات أقسامه بعد إعادة قراءته\nالمسار: ${fileRes.filePath}\nفواتير: ${fileRes.sectionCounts?.invoices || 0}`);
      return;
    }
    if ((data.invoices?.length || 0) > 20000) {
      appAlert('عدد الفواتير كبير على مسار المتصفح (بيحمل الملف كله في الذاكرة). استخدم نسخة سطح المكتب: التصدير هناك بالتدفق وبلا سقف عملي.');
      return;
    }
    const json = await exportToJSONAsync('full', collectUiPreferences(darkMode));
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJSON = () => submitWrite('reportExportJSON', async () => { await handleExportJSONInner(); });

  // AG-P2 (tip24): خانات الفلوس على الورق بتمرّ على نفس قارئ الشاشة — النص غير المقروء يظهر
  // «150-200» بين علامتين بدل ما يتطبع كأنه رقم، وبلوك الملاحظات بيقول المستبعد.
  // P5: صفوف الورق بتاريخ منسق، وصفوف الإكسل بالتاريخ الخام — مش صف مشترك.
  const salesRows = filteredInvoices.map(inv => [
    inv.number, inv.customerName, formatDate(inv.date),
    moneyCellText(inv.subtotal, currency), moneyCellText(inv.discount, currency), moneyCellText(inv.total, currency)
  ]);
  const salesExcelRows = filteredInvoices.map(inv => [
    inv.number, inv.customerName, String(inv.date || '').slice(0, 10),
    moneyCellText(inv.subtotal, currency), moneyCellText(inv.discount, currency), moneyCellText(inv.total, currency)
  ]);
  // tip24 (حكم المالك، 11 ديسمبر): المستبعد بيتسمّى — «INV-BAD — الصافي: «غير مخزون»» — مش
  // عدّ بس. الاسم من نفس السجلات اللي اتستبعدت (`excluded`)، فأول ٣ و«وN غيرهم».
  const salesExcludedNames = namedExclusionLines(
    salesScope.excluded, (inv) => `فاتورة ${inv.number || inv.id}`,
    (inv) => collectUnreadableAmounts([inv], [], {})
  );
  const returnsExcludedNames = namedExclusionLines(
    returnsScope.excluded, (ret) => `مرتجع ${ret.id}`,
    (ret) => collectUnreadableAmounts([], [ret], {})
  );
  // نفس تعريف شاشة الأرباح: التالف = `dataDamaged` (بنوده لا تُقرأ)، مش المبلغ غير المقروء.
  const damagedInvoiceRows = filteredInvoices.filter((inv: any) => inv && inv.dataDamaged === true);

  const salesExclusionNotes = (() => {
    const notes: string[] = [];
    if (salesScope.excludedRecords > 0) {
      notes.push(...salesExcludedNames);
      notes.push(`${salesScope.excludedRecords} فاتورة مستبعدة من إجمالي المبيعات (${salesScope.excludedFields} حقل مبلغ غير مقروء) — مبالغها معروضة بنصها المخزَّن، لم تُحسب صفراً.`);
    }
    if (returnsScope.excludedRecords > 0) {
      notes.push(...returnsExcludedNames);
      notes.push(`${returnsScope.excludedRecords} مرتجع مستبعد من إجمالي المرتجعات (${returnsScope.excludedFields} حقل مبلغ غير مقروء).`);
    }
    // ملاحظة تالتة (١٢ ديسمبر، قرار المالك): الفواتير **التالفة** (بنودها لا تُقرأ) إيرادها
    // **داخل** إجمالي المبيعات — البيع حصل ومبلغها مخزَّن ومقروء، والتلف في البنود فبيأثر على
    // التكلفة والربح، مش على الإيراد. الملاحظة القديمة كانت بتقول «مستبعدة … مبالغها غير محسوبة»
    // والكود بيحسبها — وعد بيكدب على الرقم. دلوقتي بتقول الحقيقة: داخلة بكام، وربحها غير معروف.
    if (damagedInvoiceRows.length > 0) {
      notes.push(...namedExclusionLines(
        damagedInvoiceRows, (inv: any) => `فاتورة ${inv.number || inv.id}`,
        (inv: any) => collectUnreadableAmounts([inv], [], {})
      ));
      notes.push(`${damagedInvoiceRows.length} فاتورة بنودها لا تُقرأ — إيرادها ${formatCurrency(periodProfitSummary.damagedSales)} داخل إجمالي المبيعات (البيع حصل ومبلغها مخزَّن ومقروء)، وتكلفتها غير معروفة، فربحها خارج الربح المؤكد.`);
    }
    return notes;
  })();

  const exportSalesExcelInner = async () => {
    await exportExcel(
      [['رقم الفاتورة', 'العميل', 'التاريخ', 'المجموع', 'الخصم', 'الصافي'], ...salesExcelRows,
        // ١١ ديسمبر: SUM في الإكسل بتتخطى النص **بصامت**، فمحاسب عنده فاتورة مستبعدة هيجمع
      // ويطلع إجمالي ناقص بلا كلمة. سطور الاستبعاد بتنزل في آخر الورقة — جزء من الإصلاح مش تحسين.
      ...(salesExclusionNotes.length ? [[], ...salesExclusionNotes.map((n) => [n])] : [])],
      'المبيعات',
      `تقرير-المبيعات-${todayLocalDate()}.xlsx`,
      { currency, moneyColumns: [3, 4, 5] }
    );
  };

  const exportSalesPdfInner = async () => {
    await exportPdf(
      'تقرير المبيعات',
      ['رقم الفاتورة', 'العميل', 'التاريخ', 'المجموع', 'الخصم', 'الصافي'],
      salesRows,
      `تقرير-المبيعات-${todayLocalDate()}.pdf`,
      companyName,
      companyPhone,
      companyAddress,
      companyLogo,
      salesExclusionNotes,
      undefined,
      { currency, subtitle: periodLabel, identityLine: `تقرير المبيعات — ${periodLabel}` }
    );
  };

  // قرار ١١ ديسمبر (HWCSE): سعر شراء غائب (NULL في القاعدة) بيتقال «غير معروف» — مش ٠ ومش خلية فاضية.
  // الصنف اللي تكلفته مش مسجّلة هو مجهول، ورقم صفر مكانها بيقول للمحل إنه ببلاش.
  // PC-111 (قرار ١٤ ديسمبر): أعمدة الورقة بقت في `buildStockReportRows` — نفس مصدر التقييم،
  // وفيها كمية الطبقات وقيمتها والكمية اللي تكلفتها مش معروفة.
  const stockReport = useMemo(
    () => buildStockReportRows(data.products || [], data.inventoryLayers || []),
    [data.products, data.inventoryLayers]
  );

  const maskedStockRows = () => profitVisible ? stockReport.rows : stockReport.rows.map(r => r.map((v, ci) => [4, 8, 11].includes(ci) ? 'مقفول' : v));
  const exportStockExcelInner = async () => {
    await exportExcel(
      [stockReport.headers, ...maskedStockRows()],
      'المخزون',
      `تقرير-المخزون-${todayLocalDate()}.xlsx`,
      { currency, moneyColumns: [4, 5, 8, 11] }
    );
  };

  // P6: المخزون PDF أفقي (12 عمود) بعرض أعمدة موصول، والفلوس بعملة المحل على الورق.
  const exportStockPdfInner = async () => {
    const moneyCols = new Set([4, 5, 8, 11]);
    const rows = maskedStockRows().map(r => r.map((v, ci) =>
      moneyCols.has(ci) && typeof v === 'number' ? formatCurrency(v, currency) : v));
    await exportPdf(
      'تقرير المخزون',
      stockReport.headers,
      rows,
      `تقرير-المخزون-${todayLocalDate()}.pdf`,
      companyName, companyPhone, companyAddress, companyLogo,
      undefined, undefined,
      {
        currency, orientation: 'landscape', firstColumnEmphasis: true,
        colWidths: [22, 14, 9, 9, 10, 10, 9, 11, 12, 12, 12, 12],
        identityLine: `تقرير المخزون — ${formatDate(todayLocalDate())}`,
        subtitle: formatDate(todayLocalDate())
      }
    );
  };

  const MOVEMENT_TYPE_LABELS: Record<string, string> = {
    in: 'توريد / دخول',
    out: 'صرف / بيع',
    return_in: 'مرتجع عميل',
    return_out: 'مرتجع لمندوب',
    adjust: 'تسوية مخزون'
  };

  const loadAllMovementsRowsForExport = async (): Promise<(string | number)[][]> => {
    let rowsSource = filteredMovements;
    let complete = false;
    const api = window.electronAPI;
    if (api?.aiQueryStockMovements) {
      try {
        const res = await api.aiQueryStockMovements({
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          exportAll: true
        });
        if (res?.success && Array.isArray(res.rows)) {
          // U-162: سقف المليون لا يمر صامتًا — مقارنة بالإجمالي الحقيقي وإعلان/رفض عند القطع.
          if (res.truncated || (Number(res.totalCount) > res.rows.length)) {
            appAlert(res.truncationNotice || `التصدير مقطوع: ${res.rows.length} من أصل ${res.totalCount} حركة — ضيّق الفترة ثم صدّر.`);
            throw new Error('movements export truncated');
          }
          rowsSource = res.rows;
          complete = true;
        }
      } catch { /* يُفحص أدناه: لا يُصدَّر ملف ناقص بصمت */ }
    }
    // AG-P1-38: القراءة الكاملة لم تنجح والنافذة في الذاكرة مقطوعة (سقف 10,000) — يُرفض التصدير
    // ويُقال السبب، بدل ملف يبدو كاملاً وينقصه آلاف الحركات.
    if (!complete && (data as any).stockMovementsTruncated) {
      appAlert(
        `لا يمكن تصدير حركة المخزون كاملة الآن: الشاشة تحمل ${data.stockMovements.length} حركة من أصل ${(data as any).stockMovementsTotal}، ` +
        'والقراءة الكاملة من قاعدة البيانات لم تنجح. أعد المحاولة، وإن تكرر الخطأ أعد تشغيل البرنامج.'
      );
      throw new Error('movements export incomplete');
    }
    return rowsSource.map(m => [
      m.date, m.productName, (MOVEMENT_TYPE_LABELS[m.type] || m.type) + (Number(m.quantity) < 0 ? ' — حركة سالبة (خصم من المخزون)' : ''), m.quantity, m.reference, m.notes
    ]);
  };

  const exportMovementsExcelInner = async () => {
    let allRows: (string | number)[][];
    try { allRows = await loadAllMovementsRowsForExport(); } catch { return; }
    await exportExcel(
      [['التاريخ', 'الصنف', 'النوع', 'الكمية', 'المرجع', 'ملاحظات'],
       ...allRows.map(r => [String(r[0] || '').slice(0, 10), ...r.slice(1)])],
      'حركة المخزون',
      `حركة-المخزون-${todayLocalDate()}.xlsx`,
      { currency }
    );
  };

  const exportMovementsPdfInner = async () => {
    let allRows: (string | number)[][];
    try { allRows = await loadAllMovementsRowsForExport(); } catch { return; }
    await exportPdf(
      'كشف حركة المخزون',
      ['التاريخ', 'الصنف', 'النوع', 'الكمية', 'المرجع', 'ملاحظات'],
      allRows.map(r => [formatDate(String(r[0] || '')), ...r.slice(1)]),
      `حركة-المخزون-${todayLocalDate()}.pdf`,
      companyName,
      companyPhone,
      companyAddress,
      companyLogo,
      undefined, undefined,
      { currency, subtitle: periodLabel, identityLine: `كشف حركة المخزون — ${periodLabel}` }
    );
  };

  const repReturnsExcelRows = filteredRepReturns.map(r => [
    String(r.date || '').slice(0, 10), r.representativeName,
    r.items.map(i => `${i.productName} (${i.quantity})`).join('، '),
    // tip25 (خطوة 1): نفس التعريف في التصدير، عشان الورق ما يخالفش الشاشة
    profitVisible ? (() => { const v = getRepresentativeReturnValue(r, data.products); return v === null ? 'غير مقروء' : v; })() : 'مقفول', r.notes || ''
  ]);

  const expenseRows = () => expensesInPeriod(data.expenses || [], fromDate || undefined, toDate || undefined);
  const exportExpensesExcelInner = async () => {
    const rows = expenseRows();
    await exportExcel(
      [['التاريخ', 'الفئة', 'المبلغ', 'المندوب', 'ملاحظات'],
       ...rows.map(e => {
         const read = readMoney(e.amount);
         return [String(e.date).slice(0, 10), e.category,
           read.ok && read.value != null ? read.value : `«${String(e.amount)}» (غير مقروء)`,
           e.representativeName || '', e.notes || ''];
       }),
       ['', 'الإجمالي', periodExpenses.total, '', ''],
       ...(profitVisible ? [['', 'صافي الربح بعد المصروفات', periodProfitSummary.netProfit, '', '']] : [])],
      'المصروفات', `تقرير-المصروفات-${todayLocalDate()}.xlsx`,
      { currency, moneyColumns: [2] }
    );
  };

  // P6: المصروفات PDF كمان، بتاريخ منسق وفلوس بعملة المحل وإجماليات ما تنقسمش.
  const exportExpensesPdfInner = async () => {
    const rows = expenseRows();
    const paperRows: (string | number)[][] = rows.map(e => [
      formatDate(String(e.date || '')), e.category, moneyCellText(e.amount, currency),
      e.representativeName || '', e.notes || ''
    ]);
    const totalsStartIndex = paperRows.length;
    paperRows.push(['', 'الإجمالي', formatCurrency(periodExpenses.total, currency), '', '']);
    if (profitVisible) paperRows.push(['', 'صافي الربح بعد المصروفات', formatCurrency(periodProfitSummary.netProfit, currency), '', '']);
    await exportPdf(
      'تقرير المصروفات',
      ['التاريخ', 'الفئة', 'المبلغ', 'المندوب', 'ملاحظات'],
      paperRows,
      `تقرير-المصروفات-${todayLocalDate()}.pdf`,
      companyName, companyPhone, companyAddress, companyLogo,
      periodExpenses.unreadable > 0 ? [`${periodExpenses.unreadable} مصروف مبلغه غير مقروء — مستبعد من الإجمالي وموسوم في الصف.`] : undefined,
      undefined,
      { currency, subtitle: periodLabel, identityLine: `تقرير المصروفات — ${periodLabel}`,
        totalsStartIndex, totalsRowIndex: paperRows.length - 1 }
    );
  };
  const exportRepReturnsExcelInner = async () => {
    await exportExcel(
      [['التاريخ', 'المندوب', 'الأصناف', 'القيمة', 'ملاحظات'], ...repReturnsExcelRows],
      'مرتجعات المندوبين',
      `مرتجعات-المندوبين-${todayLocalDate()}.xlsx`,
      { currency, moneyColumns: [3] }
    );
  };

  const settlementRows = filteredSettlements.map(s => {
    const read = readMoney(s.amount);
    return [
      String(s.date || '').slice(0, 10), s.customerName,
      read.ok && read.value != null ? read.value : `«${String(s.amount)}» (غير مقروء)`,
      s.notes || ''
    ] as (string | number)[];
  });
  const settlementExclusionNotes = settlementsScope.excludedRecords > 0
    ? [`${settlementsScope.excludedRecords} تسوية عميل مبلغها غير مقروء — مستبعدة من الإجمالي وموسومة في الصف، ولم تُحسب صفراً.`]
    : [];
  const exportSettlementsExcelInner = async () => {
    await exportExcel(
      [['التاريخ', 'العميل', 'مبلغ التسوية', 'ملاحظات'], ...settlementRows,
       ['', 'الإجمالي', totalSettlements, 'خصم من المديونية — ليست تحصيلاً نقدياً'],
       ...(settlementExclusionNotes.length ? [[], ...settlementExclusionNotes.map(n => [n])] : [])],
      'تسويات العملاء', `تقرير-تسويات-العملاء-${todayLocalDate()}.xlsx`,
      { currency, moneyColumns: [2] }
    );
  };
  const exportSettlementsPdfInner = async () => {
    const paperRows: (string | number)[][] = settlementRows.map(r => [
      formatDate(String(r[0] || '')), r[1],
      typeof r[2] === 'number' ? formatCurrency(r[2], currency) : r[2], r[3]
    ]);
    const totalsStartIndex = paperRows.length;
    paperRows.push(['', 'الإجمالي', formatCurrency(totalSettlements, currency), 'خصم من المديونية — ليست تحصيلاً نقدياً']);
    await exportPdf(
      'تقرير تسويات العملاء',
      ['التاريخ', 'العميل', 'مبلغ التسوية', 'ملاحظات'],
      paperRows,
      `تقرير-تسويات-العملاء-${todayLocalDate()}.pdf`,
      companyName, companyPhone, companyAddress, companyLogo,
      settlementExclusionNotes.length ? settlementExclusionNotes : undefined,
      undefined,
      { currency, subtitle: periodLabel, identityLine: `تقرير تسويات العملاء — ${periodLabel}`,
        totalsStartIndex, totalsRowIndex: paperRows.length - 1 }
    );
  };
  const exportRepReturnsPdfInner = async () => {
    const paperRows = repReturnsExcelRows.map(r => [
      formatDate(String(r[0] || '')), r[1], r[2],
      typeof r[3] === 'number' ? formatCurrency(r[3], currency) : r[3], r[4]
    ]);
    await exportPdf(
      'تقرير مرتجعات المندوبين',
      ['التاريخ', 'المندوب', 'الأصناف', 'القيمة', 'ملاحظات'],
      paperRows,
      `مرتجعات-المندوبين-${todayLocalDate()}.pdf`,
      companyName,
      companyPhone,
      companyAddress,
      companyLogo,
      undefined, undefined,
      { currency, subtitle: periodLabel, identityLine: `تقرير مرتجعات المندوبين — ${periodLabel}` }
    );
  };

  // ضغط متكرر: كل أزرار Excel/PDF القديمة ببوابة واحدة لكل تقرير —
  // الضغطة الثانية أثناء الحفظ/الحوار لا تفتح تصديرًا ثانيًا.
  const exportSalesExcel = () => submitWrite('oldReportExcel:exportSalesExcel', async () => { await exportSalesExcelInner(); });
  const exportSalesPdf = () => submitWrite('oldReportPdf:exportSalesPdf', async () => { await exportSalesPdfInner(); });
  const exportStockExcel = () => submitWrite('oldReportExcel:exportStockExcel', async () => { await exportStockExcelInner(); });
  const exportStockPdf = () => submitWrite('oldReportPdf:exportStockPdf', async () => { await exportStockPdfInner(); });
  const exportMovementsExcel = () => submitWrite('oldReportExcel:exportMovementsExcel', async () => { await exportMovementsExcelInner(); });
  const exportMovementsPdf = () => submitWrite('oldReportPdf:exportMovementsPdf', async () => { await exportMovementsPdfInner(); });
  const exportExpensesExcel = () => submitWrite('oldReportExcel:exportExpensesExcel', async () => { await exportExpensesExcelInner(); });
  const exportExpensesPdf = () => submitWrite('oldReportPdf:exportExpensesPdf', async () => { await exportExpensesPdfInner(); });
  const exportRepReturnsExcel = () => submitWrite('oldReportExcel:exportRepReturnsExcel', async () => { await exportRepReturnsExcelInner(); });
  const exportRepReturnsPdf = () => submitWrite('oldReportPdf:exportRepReturnsPdf', async () => { await exportRepReturnsPdfInner(); });
  const exportSettlementsExcel = () => submitWrite('oldReportExcel:exportSettlementsExcel', async () => { await exportSettlementsExcelInner(); });
  const exportSettlementsPdf = () => submitWrite('oldReportPdf:exportSettlementsPdf', async () => { await exportSettlementsPdfInner(); });

  // متوسط ٢١: التقارير الأربعة الناقصة — Excel/PDF/طباعة/واتساب من صفوف واحدة.
  const company = { name: companyName, phone: companyPhone, address: companyAddress, logo: companyLogo };
  const extraReports: { def: ReportTable; file: string; moneyColumns: number[]; subtitle?: string }[] = [
    { def: customerDebtsReport(data), file: `مديونيات-العملاء-${todayLocalDate()}`, moneyColumns: [2] },
    { def: collectionsReport(data, fromDate || undefined, toDate || undefined), file: `تقرير-التحصيلات-${todayLocalDate()}`, moneyColumns: [3], subtitle: periodLabel },
    { def: customerReturnsReport(data, fromDate || undefined, toDate || undefined), file: `مرتجعات-العملاء-${todayLocalDate()}`, moneyColumns: [3, 4], subtitle: periodLabel },
    { def: representativeBalancesReport(data), file: `أرصدة-المندوبين-${todayLocalDate()}`, moneyColumns: [2, 3, 4, 5, 6] }
  ];
  const extraReportCard = ({ def, file, moneyColumns, subtitle }: typeof extraReports[number]) => (
    <div key={def.title} className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 space-y-3">
      <h3 className="font-bold flex items-center gap-2"><FileText className="w-5 h-5 text-secondary" /> {def.title}</h3>
      <p className="text-xs text-slate-500">{def.count} سجل — الإجمالي {formatCurrency(def.total)}</p>
      {def.notes.map((n, i) => <p key={i} className="text-xs text-amber-700 dark:text-amber-400">{n}</p>)}
      <div className="flex gap-2 flex-wrap">
        <button onClick={() => submitWrite('reportExcel:' + def.title, async () => {
          await exportExcel([def.headers, ...def.rows], def.title, `${file}.xlsx`, { currency, moneyColumns });
        })} className="flex-1 flex items-center justify-center gap-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 py-2 rounded-xl text-sm">
          <FileSpreadsheet className="w-4 h-4" /> Excel
        </button>
        <button onClick={() => submitWrite('reportPdf:' + def.title, async () => {
          await exportPdf(def.title, def.headers, def.rows, `${file}.pdf`, companyName, companyPhone,
            companyAddress, companyLogo, def.notes.length ? def.notes : undefined, undefined,
            { currency, subtitle, identityLine: `${def.title}${subtitle ? ' — ' + subtitle : ''}` });
        })} className="flex-1 flex items-center justify-center gap-1 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 py-2 rounded-xl text-sm">PDF</button>
        <button onClick={() => submitWrite('reportPrint:' + def.title, async () => {
          await printTable(def.title, def.headers, def.rows, company, def.notes.length ? def.notes : undefined, subtitle);
        })} className="flex-1 flex items-center justify-center gap-1 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 py-2 rounded-xl text-sm">طباعة</button>
        <button onClick={() => submitWrite('reportWhatsapp:' + def.title, async () => {
          await shareTableWhatsapp(def.title, def.headers, def.rows, `${file}.pdf`, company,
            def.notes.length ? def.notes : undefined, subtitle);
        })} className="flex-1 flex items-center justify-center gap-1 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 py-2 rounded-xl text-sm">واتساب</button>
      </div>
    </div>
  );

  const printWhatsappRow = (key: string, title: string, headers: string[],
    getRows: () => (string | number)[][] | Promise<(string | number)[][]>, file: string, notes?: string[]) => (
    <div className="flex gap-2">
      <button onClick={() => submitWrite('print:' + key, async () => {
        await printTable(title, headers, await getRows(), company, notes, periodLabel);
      })} className="flex-1 flex items-center justify-center gap-1 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 py-2 rounded-xl text-sm">طباعة</button>
      <button onClick={() => submitWrite('whatsapp:' + key, async () => {
        await shareTableWhatsapp(title, headers, await getRows(), file, company, notes, periodLabel);
      })} className="flex-1 flex items-center justify-center gap-1 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 py-2 rounded-xl text-sm">واتساب</button>
    </div>
  );
  return (
    <div className="space-y-6">
      {(data as any).invoiceItemsReady === false && <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-sm">جاري تحميل بنود الفواتير — أرقام التكلفة والربح تكتمل بعد لحظات.</div>}
      <MoneyMarksPanel />
      {profitGate.bar}
      {misplacedCollections.length > 0 && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 rounded-2xl p-4 space-y-2">
          <h3 className="font-bold text-red-800 dark:text-red-200">
            تحصيلات على عميل آخر: {misplacedCollections.length} بقيمة {formatCurrency(misplacedTotal)}
          </h3>
          <p className="text-xs text-red-800 dark:text-red-200">
            تحصيل مسجّل باسم عميل، وفاتورته باسم عميل آخر — الفاتورة ناقصة بهذا المبلغ حتى يُراجع يدوياً.
          </p>
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className="text-right p-2">الفاتورة</th>
                <th className="text-right p-2">عميل الفاتورة</th>
                <th className="text-right p-2">عميل التحصيل</th>
                <th className="text-right p-2">المبلغ</th>
              </tr>
            </thead>
            <tbody>
              {misplacedCollections.map(({ c, inv }) => (
                <tr key={c.id} className="border-t border-red-200 dark:border-red-700">
                  <td className="p-2 font-semibold">{inv?.number}</td>
                  <td className="p-2">{inv?.customerName}</td>
                  <td className="p-2">{c.customerName}</td>
                  <td className="p-2 font-bold">{formatCurrency(c.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {orphanCollections.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-2xl p-4 space-y-2">
          <h3 className="font-bold text-amber-800 dark:text-amber-200">
            تحصيلات بلا فاتورة: {orphanCollections.length} بقيمة {formatCurrency(orphanCollectionsTotal)}
          </h3>
          <p className="text-xs text-amber-800 dark:text-amber-200">
            هذه مبالغ قُبضت فعلاً من العملاء ثم حُذفت فاتورتها، وهي غير قابلة للاسترجاع تلقائياً — تُراجع يدوياً ولا تُحذف من الأرصدة.
          </p>
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className="text-right p-2">التاريخ</th>
                <th className="text-right p-2">العميل</th>
                <th className="text-right p-2">المبلغ</th>
                <th className="text-right p-2">الفاتورة المحذوفة</th>
              </tr>
            </thead>
            <tbody>
              {orphanCollections.map(c => (
                <tr key={c.id} className="border-t border-amber-200 dark:border-amber-700">
                  <td className="p-2">{formatDate(c.date)}</td>
                  <td className="p-2">{c.customerName}</td>
                  <td className="p-2 font-bold">{formatCurrency(c.amount)}</td>
                  <td className="p-2 text-slate-500">{c.invoiceId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl font-bold">التقارير</h2>
          
        </div>
        <button onClick={handleExportJSON} className="flex items-center gap-2 bg-slate-800 text-white px-4 py-2.5 rounded-xl text-sm hover:bg-slate-700">
          <Download className="w-4 h-4" /> تصدير JSON كامل غير مشفر (يشمل التكاليف)
        </button>
      </div>

      {/* فلتر الفترة الزمنية — يؤثر على كل التقارير أسفل هذا الشريط */}
      <div className="bg-surface rounded-2xl p-4 shadow-soft border border-slate-100 dark:border-slate-700 flex items-center gap-3 flex-wrap">
        <span className="flex items-center gap-2 text-sm font-bold text-slate-600 dark:text-slate-300 shrink-0">
          <Calendar className="w-4 h-4 text-secondary" /> الفترة الزمنية
        </span>
        <div className="flex items-center gap-2">
          <label className="text-xs text-slate-400">من</label>
          <input type="date" lang="ar-EG" value={fromDate} onChange={e => setFromDate(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary" />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-slate-400">إلى</label>
          <input type="date" lang="ar-EG" value={toDate} onChange={e => setToDate(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary" />
        </div>
        {hasDateFilter && (
          <button
            type="button"
            onClick={() => { setFromDate(''); setToDate(''); }}
            className="flex items-center gap-1 text-xs text-red-500 hover:text-red-600 mr-auto"
          >
            <X className="w-3.5 h-3.5" /> إلغاء الفلتر (عرض كل الفترات)
          </button>
        )}
        {periodInverted && (
          <div className="w-full mt-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 text-xs font-medium">
            {INVERTED_PERIOD_MESSAGE}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {[
          { label: 'إجمالي المبيعات', value: formatCurrency(totalSales) },
          { label: 'إجمالي التحصيلات (صافي)', value: formatCurrency(totalCollections), ...(netCollectionsWarning(totalCollections) ? { note: netCollectionsWarning(totalCollections) } : {}) },
          { label: 'تسويات العملاء (خصم من المديونية — مش تحصيل)', value: formatCurrency(totalSettlements), ...(settlementsScope.excludedRecords ? { note: `${settlementsScope.excludedRecords} تسوية مبلغها غير مقروء مستبعدة من الإجمالي — لم تُحسب صفراً.` } : {}) },
          { label: 'قيمة مرتجعات العملاء', value: formatCurrency(totalReturns) },
          { label: 'مسترد نقداً للعملاء', value: formatCurrency(totalRefundsToCustomers) },
          { label: 'قيمة مرتجعات المندوبين', value: formatCurrency(totalRepReturns) }
        ].map((c, i) => (
          <div key={i} className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700">
            <p className="text-sm text-slate-500">{c.label}</p>
            <p className="text-xl font-bold mt-1">{c.value}</p>
            {/* قرار عبدالعظيم ١٤ ديسمبر: صافي التحصيلات السالب بيظهر برسالته، مش مقصوص عند صفر. */}
            {(c as any).note && <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">{(c as any).note}</p>}
          </div>
        ))}
      </div>

      {(salesScope.excludedRecords > 0 || returnsScope.excludedRecords > 0) && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {salesScope.excludedRecords > 0 && (
            <span>{salesScope.excludedRecords} فاتورة مستبعدة من «إجمالي المبيعات» ({salesScope.excludedFields} حقل مبلغ غير مقروء): {salesExcludedNames.join(' · ')}. </span>
          )}
          {returnsScope.excludedRecords > 0 && (
            <span>{returnsScope.excludedRecords} مرتجع مستبعد من إجماليات المرتجعات ({returnsScope.excludedFields} حقل مبلغ غير مقروء): {returnsExcludedNames.join(' · ')}. </span>
          )}
          لم تُحسب صفراً؛ صحّح المبلغ ليعود للإجمالي.
        </p>
      )}

      {(() => { const mm = documentTotalMismatches(data); const uc = unreadableCollections(filteredCollections);
        if (!mm.length && !uc.count) return null;
        return (<div className="text-xs text-amber-700 dark:text-amber-400 space-y-1">
          {mm.slice(0, 10).map((m, i) => <p key={i} data-document-mismatch="reports">⚠️ {m.label}: {documentMismatchDetail(m)} — راجع المستند، لم يُغيَّر الرقم.</p>)}
          {mm.length > 10 && <p>و{mm.length - 10} مستند آخر إجماليه لا يطابق سطوره.</p>}
          {uc.count > 0 && <p>⚠️ {uc.count} تحصيل مبلغه غير مقروء مستبعد من الإجمالي (جزئي): {uc.names.join(' · ')}</p>}
        </div>); })()}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 space-y-3">
          <h3 className="font-bold flex items-center gap-2"><FileText className="w-5 h-5 text-secondary" /> تقرير المبيعات</h3>
          <p className="text-xs text-slate-500">{filteredInvoices.length} فاتورة</p>
          <div className="flex gap-2">
            <button onClick={exportSalesExcel} className="flex-1 flex items-center justify-center gap-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 py-2 rounded-xl text-sm">
              <FileSpreadsheet className="w-4 h-4" /> Excel
            </button>
            <button onClick={exportSalesPdf} className="flex-1 flex items-center justify-center gap-1 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 py-2 rounded-xl text-sm">
              PDF
            </button>
          </div>
          {printWhatsappRow('sales', 'تقرير المبيعات', ['رقم الفاتورة', 'العميل', 'التاريخ', 'المجموع', 'الخصم', 'الصافي'], () => salesRows, `تقرير-المبيعات-${todayLocalDate()}.pdf`, salesExclusionNotes)}
        </div>

        <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 space-y-3">
          <h3 className="font-bold flex items-center gap-2"><FileText className="w-5 h-5 text-rose-500" /> تقرير المصروفات</h3>
          <p className="text-xs text-slate-500">
            {periodExpenses.count} مصروف — الإجمالي {formatCurrency(periodExpenses.total)}
            {periodExpenses.unreadable > 0 ? ` (${periodExpenses.unreadable} غير مقروء مستبعد)` : ''}
          </p>
          {periodExpenses.byCategory.map(c => (
            <p key={c.category} className="text-xs flex justify-between"><span>{c.category}</span><b className="tabular-nums">{formatCurrency(c.total)}</b></p>
          ))}
          {profitVisible ? (
          <p className="text-xs flex justify-between border-t border-slate-100 dark:border-slate-700 pt-2">
            <span>صافي الربح بعد المصروفات</span><b className="tabular-nums">{formatCurrency(periodProfitSummary.netProfit)}</b>
          </p>) : (
          <button type="button" onClick={openCostSheet} className="text-xs underline text-slate-500">صافي الربح مقفول — افتح بكلمة سر الأرباح</button>)}
          <div className="flex gap-2">
            <button onClick={exportExpensesExcel} className="flex-1 flex items-center justify-center gap-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 py-2 rounded-xl text-sm">
              <FileSpreadsheet className="w-4 h-4" /> Excel
            </button>
            <button onClick={exportExpensesPdf} className="flex-1 flex items-center justify-center gap-1 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 py-2 rounded-xl text-sm">
              PDF
            </button>
          </div>
          {printWhatsappRow('expenses', 'تقرير المصروفات', ['التاريخ', 'الفئة', 'المبلغ', 'المندوب', 'ملاحظات'], () => expenseRows().map(e => [formatDate(String(e.date || '')), e.category, moneyCellText(e.amount, currency), e.representativeName || '', e.notes || '']), `تقرير-المصروفات-${todayLocalDate()}.pdf`)}
        </div>

        <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 space-y-3">
          <h3 className="font-bold flex items-center gap-2"><FileSpreadsheet className="w-5 h-5 text-secondary" /> تقرير المخزون</h3>
          <p className="text-xs text-slate-500">{data.products.length} صنف</p>
          {negativeStockProducts.length > 0 && (
            <p className="text-xs text-red-700 dark:text-red-300" data-inventory-finding="negative-stock">
              {negativeStockProducts.length} صنف برصيد سالب (كمية أقل من صفر): {negativeStockProducts.map(p => `${p.name} (${p.currentStock})`).join('، ')}
            </p>
          )}
          <div className="flex gap-2">
            <button onClick={exportStockExcel} className="flex-1 flex items-center justify-center gap-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 py-2 rounded-xl text-sm">
              <FileSpreadsheet className="w-4 h-4" /> Excel
            </button>
            <button onClick={exportStockPdf} className="flex-1 flex items-center justify-center gap-1 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 py-2 rounded-xl text-sm">
              PDF
            </button>
          </div>
          {printWhatsappRow('stock', 'تقرير المخزون', stockReport.headers, () => maskedStockRows(), `تقرير-المخزون-${todayLocalDate()}.pdf`)}
        </div>

        <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 space-y-3">
          <h3 className="font-bold flex items-center gap-2"><FileText className="w-5 h-5 text-secondary" /> حركة المخزون</h3>
          <p className="text-xs text-slate-500" data-movement-count-label="1">
            المحمّل في الشاشة ضمن الفترة: {filteredMovements.length} حركة
            {' · '}إجمالي الكتاب: {(data as any).stockMovementsTotal ?? data.stockMovements.length} حركة
            {(data as any).stockMovementsTruncated ? ' (الشاشة تحمل آخر 10,000 — العدد المحمّل مقطوع، والإجمالي من القاعدة)' : ''}
          </p>
          <div className="flex gap-2">
            <button onClick={exportMovementsExcel} className="flex-1 flex items-center justify-center gap-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 py-2 rounded-xl text-sm">
              Excel
            </button>
            <button onClick={exportMovementsPdf} className="flex-1 flex items-center justify-center gap-1 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 py-2 rounded-xl text-sm">
              PDF
            </button>
          </div>
          {printWhatsappRow('movements', 'كشف حركة المخزون', ['التاريخ', 'الصنف', 'النوع', 'الكمية', 'المرجع', 'ملاحظات'], async () => (await loadAllMovementsRowsForExport()).map(r => [formatDate(String(r[0] || '')), ...r.slice(1)]), `حركة-المخزون-${todayLocalDate()}.pdf`)}
          <button
            type="button"
            onClick={() => setActiveLogTab(prev => prev === 'movements' ? 'none' : 'movements')}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-600 text-xs font-semibold hover:border-secondary text-slate-700 dark:text-slate-200"
          >
            <History className="w-3.5 h-3.5 text-secondary" />
            {activeLogTab === 'movements' ? 'إخفاء السجل الكامل' : 'عرض السجل الكامل بالصفحات'}
          </button>
        </div>

        <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 space-y-3">
          <h3 className="font-bold flex items-center gap-2"><FileText className="w-5 h-5 text-teal-600" /> تسويات العملاء</h3>
          <p className="text-xs text-slate-500">
            {filteredSettlements.length} تسوية — الإجمالي {formatCurrency(totalSettlements)} (خصم من المديونية، مش تحصيل)
            {settlementsScope.excludedRecords > 0 ? ` (${settlementsScope.excludedRecords} غير مقروءة مستبعدة)` : ''}
          </p>
          <div className="flex gap-2">
            <button onClick={exportSettlementsExcel} className="flex-1 flex items-center justify-center gap-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 py-2 rounded-xl text-sm">
              <FileSpreadsheet className="w-4 h-4" /> Excel
            </button>
            <button onClick={exportSettlementsPdf} className="flex-1 flex items-center justify-center gap-1 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 py-2 rounded-xl text-sm">
              PDF
            </button>
          </div>
          {printWhatsappRow('settlements', 'تقرير تسويات العملاء', ['التاريخ', 'العميل', 'مبلغ التسوية', 'ملاحظات'], () => settlementRows.map(r => [formatDate(String(r[0] || '')), r[1], typeof r[2] === 'number' ? formatCurrency(r[2], currency) : r[2], r[3]]), `تقرير-تسويات-العملاء-${todayLocalDate()}.pdf`, settlementExclusionNotes)}
        </div>

        {extraReports.map(extraReportCard)}
        <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 space-y-3">
          <h3 className="font-bold flex items-center gap-2"><FileText className="w-5 h-5 text-orange-500" /> مرتجعات المندوبين</h3>
          <p className="text-xs text-slate-500">{filteredRepReturns.length} مرتجع</p>
          <div className="flex gap-2">
            <button onClick={exportRepReturnsExcel} className="flex-1 flex items-center justify-center gap-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 py-2 rounded-xl text-sm">
              Excel
            </button>
            <button onClick={exportRepReturnsPdf} className="flex-1 flex items-center justify-center gap-1 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 py-2 rounded-xl text-sm">
              PDF
            </button>
          </div>
          {printWhatsappRow('repReturns', 'تقرير مرتجعات المندوبين', ['التاريخ', 'المندوب', 'الأصناف', 'القيمة', 'ملاحظات'], () => repReturnsExcelRows.map(r => [formatDate(String(r[0] || '')), r[1], r[2], typeof r[3] === 'number' ? formatCurrency(r[3], currency) : r[3], r[4]]), `مرتجعات-المندوبين-${todayLocalDate()}.pdf`)}
          <div className="rounded-xl border border-slate-200 dark:border-slate-600 p-3 space-y-1 text-xs" data-books-sheet="1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="font-semibold text-slate-700 dark:text-slate-200">{costSheet.title}</p>
              <button type="button" onClick={openCostSheet} className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:border-secondary">
                طباعة / PDF
              </button>
            </div>
            {costSheetAskPassword && (
              <div className="flex flex-wrap items-center gap-2 px-1 py-2" data-cost-sheet-lock="1">
                <span className="text-[11px] text-slate-500">كلمة سر الأرباح مطلوبة قبل طباعة الورقة:</span>
                <input type="password" value={costSheetPassword} onChange={(e) => setCostSheetPassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submitCostSheetPassword(); } }}
                  className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-xs w-32" />
                <button type="button" onClick={() => void submitCostSheetPassword()}
                  className="px-3 py-1 rounded-lg bg-accent-bg text-white text-xs">فتح الورقة</button>
                {costSheetPasswordError && <span className="text-[11px] text-red-600 dark:text-red-400">{costSheetPasswordError}</span>}
              </div>
            )}
            {costSheet.scope.map((line, i) => (
              <p key={i} className="text-[11px] text-slate-500" data-cost-sheet-scope="1">{line}</p>
            ))}
            <p className="text-slate-700 dark:text-slate-200">
              بضاعة أول المدة (رأس المال في المخزون): <span className="font-mono" dir="ltr">{(profitVisible ? formatCurrency(openingStock.value, currency) : 'مقفول')}</span> — {openingStock.units} وحدة في {arabicCountPhrase(openingStock.lines, { one: 'سطر واحد', two: 'سطران', few: 'سطور', many: 'سطر' })}
              {openingStock.heldByRepsValue > 0
                ? ` | منها باسم مندوبين: ${(profitVisible ? formatCurrency(openingStock.heldByRepsValue, currency) : 'مقفول')} (${openingStock.heldByRepsUnits} وحدة) — دَين على المحل لهم قبل المدفوعات والمرتجعات`
                : ' | كلها في المخزن'}
              {openingStock.unknownLines ? ` | ${openingStock.unknownLines} سطر بتكلفة غير معروفة خارج القيمة` : ''}
            </p>
            <p className="text-slate-700 dark:text-slate-200" data-rep-payables="1">
              إجمالي المستحق للمندوبين على المحل: <span className="font-mono" dir="ltr">{(profitVisible ? formatCurrency(repPayables.total, currency) : 'مقفول')}</span> ({repPayables.count} مندوب)
              {repPayables.unknownOpeningLines ? ` | ${repPayables.unknownOpeningLines} سطر أول مدة بتكلفة غير معروفة خارج الرقم` : ''}
              {(repPayables as any).partialCount ? ` | الرقم جزئي: ${(repPayables as any).partialCount} مندوب عنده مستند/افتتاحي/دفعة غير مقروءة` : ''}
              {(repPayables as any).mismatchCount ? ` | ${(repPayables as any).mismatchCount} مستند إجماليه لا يطابق سطوره` : ''}
            </p>
            <p className="text-slate-700 dark:text-slate-200">
              {/* tip30-٣: نفس الفلتر = نفس الرقم. السطر ده كان بيطبع ملخص كل الفترة جنب ورقة
                  مطبوعة بنطاق الفترة — الرقم على الشاشة لازم يقرأ من نفس مصدر الورقة. */}
              تكلفة المبيعات: <span className="font-mono" dir="ltr">{(profitVisible ? formatCurrency(toAmount(periodProfitSummary.cost), currency) : 'مقفول')}</span>
              {' | '}تقييم المخزون (من الطبقات): <span className="font-mono" dir="ltr">{(profitVisible ? formatCurrency(valuation.value, currency) : 'مقفول')}</span>
              {valuation.unknownLayers
                ? ` | ${valuation.unknownLayers} طبقة/صنف بتكلفة غير معروفة خارج التقييم${valuation.unknownLayerNames.length ? `: ${valuation.unknownLayerNames.join('، ')}` : ''}`
                : ` | ${arabicCountPhrase(valuation.layers, { one: 'طبقة واحدة', two: 'طبقتان', few: 'طبقات', many: 'طبقة' })} مقيّمة، لا مستبعد`}
              {(valuation as any).futureDatedQuantity > 0
                ? ` | ${(valuation as any).futureDatedQuantity} وحدة بطبقات مستقبلية التاريخ مستبعدة من التقييم`
                : ''}
            </p>
          </div>
          {(stockDrift.products > 0 || (stockDrift.orphanLayers || []).length > 0) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 p-3 space-y-2 text-xs" data-integrity-finding="stock-vs-layers">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                رصيد الصنف لا يطابق مجموع كميات طبقاته ({stockDrift.products} صنف، فرق إجمالي <span className="font-mono" dir="ltr">{stockDrift.totalDifference}</span> وحدة)
              </p>
              <p className="text-amber-800 dark:text-amber-300">
                الرصيد المعروض على شاشة الأصناف والتقييم المبني على الطبقات بيقروا من مصدرين؛ الفرق ده هو المسافة بينهم. النطاق: أصناف رصيدها الحالي لا يساوي مجموع كميات طبقات المخزون المسجّلة.
              </p>
              <div className="space-y-1">
                {(stockDrift.orphanLayers || []).length > 0 && (
                  <p className="text-amber-800 dark:text-amber-300">
                    {stockDrift.orphanLayers.length} طبقة لصنف غير موجود في الأصناف، بكمية {stockDrift.orphanQuantity} — {stockDrift.orphanLayers.slice(0, 8).map(o => o.productId).join('، ')}
                  </p>
                )}
                {stockDrift.rows.slice(0, 20).map((r) => (
                  <div key={r.productId} className="flex items-center justify-between gap-2 border-t border-amber-200/70 dark:border-amber-800 pt-1 first:border-0 first:pt-0">
                    <span className="text-slate-700 dark:text-slate-200">{r.name}</span>
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300" dir="ltr">
                      stock {r.currentStock} / layers {r.layerQuantity} / diff {r.difference}
                    </span>
                  </div>
                ))}
                {stockDrift.rows.length > 20 && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">و{stockDrift.rows.length - 20} صنفاً آخر في الورقة المطبوعة.</p>
                )}
              </div>
            </div>
          )}
          {integrityBusy && (
            <p className="text-[11px] text-slate-400">جارٍ فحص العلاقات المرجعية...</p>
          )}
          {/* tip30-علاقات: الفحص كان بيتخطى المستند غير المقروء ويقول «سليمة». النطاق بقى معلن:
              كام مستند اتفحص فعلاً، وكام مش مقروء فمش مقيس — بالاسم. */}
          {!integrityBusy && integrity?.success && (integrity.relationsUnmeasured?.length || 0) > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 p-3 space-y-1 text-xs" data-integrity-finding="relations-unmeasured">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                فحص العلاقات: اتفحص {Number(integrity.relationsCheckedDocs || 0)} مستند (أول المدة وفواتير ومرتجعات) — و{integrity.relationsUnmeasured.length} مستند مش مقروء فمش مقيس
              </p>
              <p className="text-amber-900 dark:text-amber-200">
                {integrity.relationsUnmeasured.slice(0, 6).map((u: any) => String(u?.docNumber || u?.id || 'مستند')).join('، ')}
                {integrity.relationsUnmeasured.length > 6 ? ` و${integrity.relationsUnmeasured.length - 6} غيرها` : ''}
                {' — '}بنودهم تالفة، فمينفعش نقول عنهم سليمة ولا مكسورة.
              </p>
            </div>
          )}
          {!integrityBusy && integrity?.success && (integrity.relationsUnmeasured?.length || 0) === 0 && Number(integrity.relationsCheckedDocs || 0) > 0 && (
            <p className="text-[11px] text-slate-400" data-integrity-scope="relations">
              فحص العلاقات: سليمة في {Number(integrity.relationsCheckedDocs)} مستند (أول المدة وفواتير ومرتجعات).
            </p>
          )}
          {openingOrphans.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 p-3 space-y-3 text-xs" data-integrity-finding="opening-stock-orphan">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                بضاعة أول المدة باسم مندوب مش موجود — دَينها مش داخل إجمالي المستحق حتى يرجع صاحبها أو تتنقل ({openingOrphans.length} مندوب)
              </p>
              {openingOrphans.map((o) => {
                const line = deleteLineFor(o.repId);
                return (
                  <div key={o.repId} className="space-y-1 border-t border-amber-200/70 dark:border-amber-800 pt-2 first:border-0 first:pt-0">
                    <div className="text-slate-700 dark:text-slate-200">
                      {o.repName ? `«${o.repName}» ` : ''}<span className="font-mono">{o.repId}</span>
                      {' — '}{o.lines} سطر في {o.docs.length} مستند | {o.units} وحدة | قيمة السطور المعروفة {formatCurrency(o.value, currency)}
                      {o.unknown ? ` — منها ${o.unknown} سطر بتكلفة غير معروفة` : ''}
                      {o.docs.length ? ` | ${o.docs.join('، ')}` : ''}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-600 bg-surface text-slate-700 dark:text-slate-200"
                        value={reassignTarget[o.repId] || ''}
                        onChange={(e) => setReassignTarget(prev => ({ ...prev, [o.repId]: e.target.value }))}
                      >
                        <option value="">اختر المندوب المستلم...</option>
                        {(data.representatives || []).map((r: any) => (
                          <option key={r.id} value={r.id}>{r.name}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => reassignLines(o.repId, o.repName)}
                        className="px-3 py-1 rounded-lg border border-amber-300 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40"
                      >
                        نقل السطور إلى المندوب المختار
                      </button>
                      {line ? (
                        <button
                          type="button"
                          onClick={() => restoreRep(o.repId, { name: o.repName || undefined, docNumber: o.docs[0] })}
                          className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          أو أعِد المندوب من سطر حذفه
                        </button>
                      ) : (
                        <span className="text-[11px] text-amber-900 dark:text-amber-200">
                          لا سطر حذف له (حذف قبل هذا الإصدار) — النقل هو الطريق اللي بيشتغل دايماً.
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {repairNote && (
            <p className="text-xs rounded-xl bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-700 dark:text-slate-200" data-repair-note="1">{repairNote}</p>
          )}
          <button
            type="button"
            onClick={() => setActiveLogTab(prev => prev === 'audit' ? 'none' : 'audit')}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-600 text-xs font-semibold hover:border-secondary text-slate-700 dark:text-slate-200"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-secondary" />
            {activeLogTab === 'audit' ? 'إخفاء سجل التدقيق' : 'عرض سجل التدقيق الكامل'}
          </button>
        </div>
      </div>

      {activeLogTab === 'movements' && (
        <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="font-bold flex items-center gap-2">
              <History className="w-4 h-4 text-secondary" />
              سجل حركة المخزون — إجمالي الفترة: {movementTotalCount} حركة
              {' '}({movementFromDb ? 'من قاعدة البيانات' : 'من المحمّل في الشاشة'})
              {' · '}إجمالي الكتاب: {(data as any).stockMovementsTotal ?? data.stockMovements.length} حركة
            </h3>
            <button
              type="button"
              onClick={() => setActiveLogTab('none')}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white"
            >
              إغلاق
            </button>
          </div>
          {logLoading ? (
            <p className="text-sm text-slate-400 py-6 text-center">جارٍ تحميل السجل...</p>
          ) : movementPageRows.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">لا توجد حركات مخزون ضمن الفترة المحددة</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800">
                  <tr>
                    <th className="text-right p-2.5">التاريخ</th>
                    <th className="text-right p-2.5">الصنف</th>
                    <th className="text-right p-2.5">النوع</th>
                    <th className="text-right p-2.5">الكمية</th>
                    <th className="text-right p-2.5">المرجع</th>
                    <th className="text-right p-2.5">ملاحظات</th>
                  </tr>
                </thead>
                <tbody>
                  {movementPageRows.map((m, idx) => (
                    <tr key={m.id || idx} className="border-t border-slate-100 dark:border-slate-700">
                      <td className="p-2.5">{formatDate(m.date)}</td>
                      <td className="p-2.5 font-medium">{m.productName}</td>
                      <td className="p-2.5">{MOVEMENT_TYPE_LABELS[m.type] || m.type}{Number(m.quantity) < 0 && <span className="block text-[10px] font-bold text-red-600 dark:text-red-400" data-negative-movement="1">حركة سالبة — خصم من المخزون</span>}</td>
                      <td className="p-2.5 font-bold">{m.quantity}</td>
                      <td className="p-2.5 text-slate-500">{m.reference}</td>
                      <td className="p-2.5 text-slate-500">{m.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center justify-between pt-2 text-xs">
            <span className="text-slate-500">
              {(data as any).stockMovementsTruncated
                ? `الشاشة تحمل آخر 10,000 حركة من أصل ${(data as any).stockMovementsTotal} — الأقدم في التقارير والتصدير الكامل. `
                : ''}
              صفحة {logPage + 1} من {Math.max(1, Math.ceil(movementTotalCount / PAGE_SIZE))}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={logPage === 0 || logLoading}
                onClick={() => setLogPage(p => Math.max(0, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" /> السابق
              </button>
              <button
                type="button"
                disabled={(logPage + 1) * PAGE_SIZE >= movementTotalCount || logLoading}
                onClick={() => setLogPage(p => p + 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 disabled:opacity-40"
              >
                التالي <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {activeLogTab === 'audit' && (
        <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-secondary" />
              سجل التدقيق الكامل ({auditTotalCount})
            </h3>
            <p className="text-[11px] text-slate-500 w-full">
              يعرض {auditPageRows.length} من {auditTotalCount} سطر
              {auditFromDb
                ? ' — العدد من قاعدة البيانات'
                : (data.auditLogsTotal && data.auditLogsTotal > auditTotalCount)
                  ? ` — والكتاب فيه ${data.auditLogsTotal} سطر: الشاشة بتحمّل ${AUDIT_LOAD_CAP} سطر كحد أقصى، فده اللي محمّل مش الكتاب كله`
                  : ' — من البيانات المحمّلة في الشاشة'}
            </p>
            <button
              type="button"
              onClick={() => setActiveLogTab('none')}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white"
            >
              إغلاق
            </button>
          </div>
          {logLoading ? (
            <p className="text-sm text-slate-400 py-6 text-center">جارٍ تحميل السجل...</p>
          ) : auditPageRows.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">لا توجد سجلات تدقيق ضمن الفترة المحددة</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800">
                  <tr>
                    <th className="text-right p-2.5">الوقت</th>
                    <th className="text-right p-2.5">الإجراء</th>
                    <th className="text-right p-2.5">الكيان</th>
                    <th className="text-right p-2.5">التفاصيل</th>
                  </tr>
                </thead>
                <tbody>
                  {auditPageRows.map((a, idx) => (
                    <tr key={a.id || idx} className="border-t border-slate-100 dark:border-slate-700">
                      <td className="p-2.5 font-mono text-[11px]">{(a.timestamp || '').slice(0, 19).replace('T', ' ')}</td>
                      <td className="p-2.5 font-medium">{a.action}</td>
                      <td className="p-2.5">{a.entity}</td>
                      <td className="p-2.5 text-slate-600 dark:text-slate-300">{a.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center justify-between pt-2 text-xs">
            <span className="text-slate-500">
              صفحة {logPage + 1} من {Math.max(1, Math.ceil(auditTotalCount / PAGE_SIZE))}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={logPage === 0 || logLoading}
                onClick={() => setLogPage(p => Math.max(0, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" /> السابق
              </button>
              <button
                type="button"
                disabled={(logPage + 1) * PAGE_SIZE >= auditTotalCount || logLoading}
                onClick={() => setLogPage(p => p + 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 disabled:opacity-40"
              >
                التالي <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700">
        <h3 className="font-bold mb-4">{hasDateFilter ? 'الفواتير ضمن الفترة المحددة' : 'آخر الفواتير'}</h3>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-3">الرقم</th>
              <th className="text-right p-3">العميل</th>
              <th className="text-right p-3">التاريخ</th>
              <th className="text-right p-3">المبلغ</th>
            </tr>
          </thead>
          <tbody>
            {(hasDateFilter ? filteredInvoices.slice().reverse() : filteredInvoices.slice(-10).reverse()).map(inv => (
              <tr key={inv.id} className="border-t border-slate-100 dark:border-slate-700">
                <td className="p-3">{inv.number}</td>
                <td className="p-3">{inv.customerName}</td>
                <td className="p-3">{formatDate(inv.date)}</td>
                <td className="p-3 font-medium">{formatCurrency(inv.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {filteredInvoices.length === 0 && <p className="text-center text-slate-400 py-6">لا توجد بيانات ضمن الفترة المحددة</p>}
      </div>
    </div>
  );
}
