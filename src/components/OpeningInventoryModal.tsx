import { useWriteForm } from '../lib/useWriteForm';
import { useState, useMemo, useEffect } from 'react';

// عرض فقط: نص الخانة المقفولة على سطر تكلفته مجهولة. مسارات الطباعة ليها دالة واحدة
// (`buildOpeningPrintRows`) ومحروس إنها ما تبنيش نصها بنفسها — فالخانة ليها اسمها هنا.
const unknownCostFieldText = (costUnknown?: boolean) => (costUnknown ? 'غير معروفة' : undefined);
import {
  X,
  PackagePlus,
  Plus,
  Trash2,
  Upload,
  Download,
  ClipboardPaste,
  FileSpreadsheet,
  Printer,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Unlock,
  Layers,
  Building2,
  Search,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  ArrowRight,
  Sparkles,
  Check
} from 'lucide-react';
import { useApp } from '../store/AppContext';
import type {
  OpeningEntryMode,
  OpeningInventoryDocument,
  OpeningInventoryItem,
  OpeningInventorySourceGroup,
  Product
} from '../types';
import SearchSelect from './SearchSelect';
import {
  createEmptyOpeningDocument,
  detectOpeningContextState,
  downloadOpeningTemplateCsv,
  downloadOpeningTemplateXlsx,
  exportOpeningDocToCsv,
  exportOpeningDocToExcel,
  importOpeningSpreadsheet,
  mergeDuplicateOpeningRows,
  parseCsvOrTsvText,
  planUnmatchedRowImport,
  buildOpeningItemsFromUnmatchedRows,
  recalcOpeningDocTotals,
  openingLineValue,
  buildOpeningPrintRows,
  roundMoney,
  roundQty,
  roundRate,
  readRate,
  rateProblemMessage,
  validateOpeningDocument,
  isOpeningDocApproved,
  type SpreadsheetImportReport
} from '../lib/openingInventory';
import { formatCurrency, formatDate, includesArabic, normalizeArabic, todayLocalDate } from '../lib/utils';
import { generateId } from '../lib/utils';
import { appAlert, appConfirm } from '../lib/dialogs';
import NumberInput from './NumberInput';
import { ambiguousRateMessage, toAmount } from '../lib/amounts';

interface Props {
  onClose: () => void;
  /**
   * tip25 (بند D): وصلة اختبار صغيرة — تفتح المودال على شاشة/خطوة/مسوّدة محددة عشان يُقاس ما يراه
   * المحل (زر الاعتماد شغّال؟ التحذير ظاهر؟) على DOM حقيقي. الافتراضي بلا تمريرها هو السلوك نفسه بالحرف.
   */
  /**
   * وصلة قياس للتطوير والاختبار بس. `vite build` بيستبدل `process.env.NODE_ENV` بـ"production"،
   * فالشرط تحت بيبقى `false` والوصلة بتتشال من الحزمة (متحقَّق: بناء production مش فيه `testSeam`).
   */
  testSeam?: { screen?: 'landing' | 'wizard' | 'approved' | 'adjustment'; step?: 1 | 2 | 3 | 4; draft?: OpeningInventoryDocument; financialUnlocked?: boolean; ownerCostAck?: boolean };
}

type ScreenMode =
  | 'landing'
  | 'wizard'
  | 'approved'
  | 'adjustment';

type WizardStep = 1 | 2 | 3 | 4;

const PAGE_SIZE = 50;

export default function OpeningInventoryModal(props: Props) {
  const submitWrite = useWriteForm();
  const { onClose } = props;
  // ١١ ديسمبر (مراجعة القارئ C): الوصلة كانت مكتوبة «يُزال قبل نسخة البيع» وسايبة باباً في
  // نسخة البيع. بقت مقفولة على وضع الإنتاج — ومن غير أي تغيير في الاختبارات (NODE_ENV=test).
  // القراءة من `props` جوه الفرع الميّت عن قصد: كده الاسم نفسه بيتشال من الحزمة، مش بس الأثر.
  const testSeam = process.env.NODE_ENV === 'production' ? undefined : props.testSeam;
  const {
    data,
    saveOpeningDraft,
    deleteOpeningDraft,
    approveOpeningInventory,
    addOpeningAdjustment,
    addQuickProducts,
    verifyProfitPassword,
    setProfitPassword,
    acknowledgeOpeningCosts
  } = useApp();

  const contextState = useMemo(() => detectOpeningContextState(data), [data]);
  const hasPassword = Boolean(
    data.settings?.hasProfitPassword ||
      (data.settings?.profitPassword && data.settings.profitPassword.trim() !== '')
  );
  const [financialUnlocked, setFinancialUnlocked] = useState(Boolean(testSeam?.financialUnlocked)); // R-141: التكاليف مقفولة افتراضيًا
  // AGP-075 (قرار المالك 15 ديسمبر): بلا كلمة سر أرباح، الشاشة ما بتشتغلش قبل قرار صريح من المالك -
  // يا يضبط كلمة سر الأرباح، يا يقرّ إنه بيدخل المخزون بنفسه. الإقرار بيتسجّل في سطر التدقيق،
  // والتكاليف بتفضل مكشوفة في الشاشة دي بس (باقي الشاشات بتقفل بكلمة السر زي ما هي).
  const [ownerCostAck, setOwnerCostAck] = useState(Boolean(testSeam?.ownerCostAck)); // R-141: الإقرار للجلسة فقط، لا فتح دائم
  const [gateChoice, setGateChoice] = useState<'ask' | 'password'>('ask');
  const [gatePassword, setGatePassword] = useState('');
  const [gatePassword2, setGatePassword2] = useState('');
  const [gateError, setGateError] = useState('');
  const [gateBusy, setGateBusy] = useState(false);
  const [showHeaderUnlock, setShowHeaderUnlock] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');

  const [screen, setScreen] = useState<ScreenMode>(() =>
    testSeam?.screen ? testSeam.screen : (contextState.alreadyEstablished ? 'approved' : 'landing')
  );
  const [step, setStep] = useState<WizardStep>(testSeam?.step || 1);

  const [draft, setDraft] = useState<OpeningInventoryDocument>(() => {
    if (testSeam?.draft) return testSeam.draft;
    if (contextState.draftDocs.length > 0) {
      return contextState.draftDocs[0];
    }
    return createEmptyOpeningDocument('مدير النظام', 'manual');
  });

  // حالة خطوة إضافة بند سريع
  const [activeCompany, setActiveCompany] = useState('غير محدد');
  const [activeRepId, setActiveRepId] = useState('');
  const [activeRepName, setActiveRepName] = useState('غير محدد');

  const [selProductId, setSelProductId] = useState('');
  const [selProductQuery, setSelProductQuery] = useState('');
  const [addQty, setAddQty] = useState<number>(1);
  const [addUnitCost, setAddUnitCost] = useState<string>('');
  // ٣٩ (الجردة): الخانات بقت `NumberInput` — النص كما كتبه المستخدم بيتبلّغ لوحده،
  // والقيمة الرقمية مرآة بتتزامن معاه. القارئ هو `readRate`، مفيش قارئ رابع.
  const [addQtyRaw, setAddQtyRaw] = useState<string | null>(null);
  const [addCostValue, setAddCostValue] = useState<number>(0);
  const [addCostUnknown, setAddCostUnknown] = useState(false);
  const [addBatch, setAddBatch] = useState('');
  const [addExpiry, setAddExpiry] = useState('');
  const [addNotes, setAddNotes] = useState('');
  const [showAdvancedCols, setShowAdvancedCols] = useState(false);

  // إضافة صنف غير مسجل سريعاً
  const [showQuickProductForm, setShowQuickProductForm] = useState(false);
  const [quickProdName, setQuickProdName] = useState('');
  const [quickProdCompany, setQuickProdCompany] = useState('');
  const [quickProdUnit, setQuickProdUnit] = useState('عبوة');
  const [quickProdSalePrice, setQuickProdSalePrice] = useState<string>('');
  const [quickProdSalePriceValue, setQuickProdSalePriceValue] = useState<number>(0);

  // استيراد / لصق
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [importReport, setImportReport] = useState<SpreadsheetImportReport | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  // فلاتر وترقيم الصفحات في الجدول
  const [tableSearch, setTableSearch] = useState('');
  const [filterGroupKey, setFilterGroupKey] = useState('all');
  const [onlyUnknownCost, setOnlyUnknownCost] = useState(false);
  const [page, setPage] = useState(1);

  // حالة الاعتماد والتسويات
  const [approving, setApproving] = useState(false);
  const [approvalPassword, setApprovalPassword] = useState('');
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // عرض المعتمد + التسويات
  const approvedDoc = contextState.approvedDocs[0] || null;
  // حكم المالك (10 ديسمبر): كارت المستند المعتمد يقرا recalc زي أي قارئ، والحقل المخزَّن يفضل
  // سجل تاريخي (ما يتمسحش وما يتكتبش عليه). لو اختلفوا، الشاشة تسمّي الاختلاف بنصه.
  const approvedTotals = useMemo(
    () => (approvedDoc ? recalcOpeningDocTotals(approvedDoc.items || []) : null),
    [approvedDoc]
  );
  const [approvedTab, setApprovedTab] = useState<'items' | 'adjustments' | 'movements'>('items');
  const [approvedSearch, setApprovedSearch] = useState('');
  const [approvedCompanyFilter, setApprovedCompanyFilter] = useState('all');

  // نموذج التسوية / إضافة دفعة
  const [adjType, setAdjType] = useState<'extra_batch' | 'reconciliation'>('extra_batch');
  const [adjDate, setAdjDate] = useState(todayLocalDate);
  const [adjBy, setAdjBy] = useState('مدير النظام');
  const [adjReason, setAdjReason] = useState('');
  const [adjProdId, setAdjProdId] = useState('');
  const [adjProdQuery, setAdjProdQuery] = useState('');
  const [adjInputQty, setAdjInputQty] = useState<number>(1);
  const [adjActualPhysicalStock, setAdjActualPhysicalStock] = useState<number>(0);
  const [adjUnitCost, setAdjUnitCost] = useState<string>('');
  const [adjQtyRaw, setAdjQtyRaw] = useState<string | null>(null);
  const [adjCostValue, setAdjCostValue] = useState<number>(0);
  // ٣ (مراجعة صاحب المحل): خانات سطور المسودة بتسلّم نصها الخام كمان، زي خانة الإضافة.
  // قبل كده النص الغامض في سطر كان بيسيب المخزَّن قديم والصندوق يعرض جديد، والحماية الوحيدة
  // إن الخانة بتمنع الحفظ — يعني تصليح تكاليف فاتورة قديمة كان هيقف عند كل سطر غامض.
  const [rowRaws, setRowRaws] = useState<Record<string, string>>({});
  const setRowRaw = (key: string, raw: string) => setRowRaws((m) => ({ ...m, [key]: raw }));
  const firstUnreadableRow = () => {
    for (const item of draft.items) {
      for (const [suffix, label] of [['qty', 'الكمية'], ['cost', 'التكلفة']] as const) {
        const raw = rowRaws[`${item.id}:${suffix}`];
        if (raw == null || raw.trim() === '') continue;
        const r = readRate(raw);
        if (r.ambiguous || !r.ok) return { item, label, r };
      }
    }
    return null;
  };
  // tip25: «التكلفة غير معروفة» — الباب يرفض الصفر بلا وسم، فالوسم لازم يكون في الشاشة
  const [adjCostUnknown, setAdjCostUnknown] = useState<boolean>(false);
  const [adjBatch, setAdjBatch] = useState('');
  const [adjExpiry, setAdjExpiry] = useState('');
  const [adjLines, setAdjLines] = useState<Array<{
    productId: string;
    productName: string;
    unit: string;
    previousStock: number;
    deltaQuantity: number;
    newStock: number;
    unitCost: number;
    batchNumber?: string;
    expiryDate?: string;
  }>>([]);
  const [adjPassword, setAdjPassword] = useState('');
  const [adjSubmitting, setAdjSubmitting] = useState(false);

  // مزامنة تلقائية لحفظ المسودة عند تغير البنود أو الترويسة في وضع المعالج
  useEffect(() => {
    if (screen !== 'wizard' || draft.status === 'approved') return;
    if (draft.items.length === 0 && !draft.notes?.trim()) return;
    const timer = setTimeout(() => {
      saveOpeningDraft(draft);
    }, 350);
    return () => clearTimeout(timer);
  }, [draft, screen]);

  const draftTotals = useMemo(() => recalcOpeningDocTotals(draft.items), [draft.items]);
  // ٤٢ (١١ ديسمبر، القارئ B): الأخضر معناه «مفيش حاجة واقفة». مسودة مستعادة فيها سطر بكمية سالبة
  // كانت بتعرض إجمالي الكميات **أخضر** وبعده الاعتماد يرفض «الكمية يجب أن تكون أكبر من صفر».
  // الأخضر على رقم في مسودة هتترفض = الأخضر بيكدب. فالحالة بقت من نفس تحقق الاعتماد.

  const validation = useMemo(
    () =>
      validateOpeningDocument(draft, data.products, {
        existingDocs: data.openingInventoryDocs,
        earliestActivityDate: contextState.existingSummary.earliestActivityDate
      }),
    [draft, data.products, data.openingInventoryDocs, contextState.existingSummary.earliestActivityDate]
  );

  // تجميع المصادر (الشركة والمندوب) لعرض الشرائح المختصرة
  const sourceGroupStats = useMemo(() => {
    const map = new Map<string, { key: string; company: string; repName: string; count: number; totalQty: number }>();
    for (const item of draft.items) {
      const comp = (item.supplierCompany || 'غير محدد').trim() || 'غير محدد';
      const rep = (item.representativeName || 'غير محدد').trim() || 'غير محدد';
      const key = `${comp}|||${rep}`;
      const cur = map.get(key) || { key, company: comp, repName: rep, count: 0, totalQty: 0 };
      cur.count += 1;
      cur.totalQty = roundQty(cur.totalQty + item.quantity);
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [draft.items]);

  const filteredDraftItems = useMemo(() => {
    return draft.items
      .map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) => {
        if (onlyUnknownCost && !item.costUnknown) return false;
        if (filterGroupKey !== 'all') {
          const comp = (item.supplierCompany || 'غير محدد').trim() || 'غير محدد';
          const rep = (item.representativeName || 'غير محدد').trim() || 'غير محدد';
          if (`${comp}|||${rep}` !== filterGroupKey) return false;
        }
        if (tableSearch.trim()) {
          return (
            includesArabic(item.productName, tableSearch) ||
            includesArabic(item.supplierCompany, tableSearch) ||
            includesArabic(item.representativeName, tableSearch) ||
            includesArabic(item.batchNumber, tableSearch) ||
            includesArabic(item.notes, tableSearch)
          );
        }
        return true;
      });
  }, [draft.items, onlyUnknownCost, filterGroupKey, tableSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredDraftItems.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedDraftItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredDraftItems.slice(start, start + PAGE_SIZE);
  }, [filteredDraftItems, safePage]);

  const productOptions = useMemo(
    () =>
      data.products.map(p => ({
        id: p.id,
        label: p.name,
        sub: [p.activeIngredient, p.company, p.unit].filter(Boolean).join(' • ')
      })),
    [data.products]
  );

  const repOptions = useMemo(
    () => [
      { id: '__none__', label: 'غير محدد', sub: 'بدون ربط بمندوب' },
      ...data.representatives.map(r => ({
        id: r.id,
        label: r.name,
        sub: r.company || 'مندوب'
      }))
    ],
    [data.representatives]
  );

  const uniqueCompanies = useMemo(() => {
    const set = new Set<string>(['غير محدد']);
    for (const r of data.representatives) if (r.company?.trim()) set.add(r.company.trim());
    for (const p of data.products) if (p.company?.trim()) set.add(p.company.trim());
    for (const g of draft.groups) if (g.supplierCompany?.trim()) set.add(g.supplierCompany.trim());
    return Array.from(set);
  }, [data.representatives, data.products, draft.groups]);

  const unlockFinancials = async () => {
    if (!hasPassword || (await verifyProfitPassword(passwordInput)).valid) {
      setFinancialUnlocked(true);
      setPasswordInput('');
    } else {
      appAlert('كلمة مرور الأرباح غير صحيحة');
    }
  };

  const startNewEstablishment = (mode: OpeningEntryMode) => {
    const fresh = createEmptyOpeningDocument('مدير النظام', mode);
    setDraft(fresh);
    setImportReport(null);
    setStatusMessage(null);
    setStep(mode === 'import' ? 2 : 1);
    setScreen('wizard');
  };

  const continueSavedDraft = () => {
    if (contextState.draftDocs[0]) {
      setDraft(contextState.draftDocs[0]);
    }
    setStatusMessage(null);
    setStep(2);
    setScreen('wizard');
  };

  const updateDraftItems = (nextItems: OpeningInventoryItem[], nextGroups?: OpeningInventorySourceGroup[]) => {
    setDraft(prev => {
      const totals = recalcOpeningDocTotals(nextItems);
      return {
        ...prev,
        groups: nextGroups ?? prev.groups,
        items: nextItems,
        ...totals,
        updatedAt: new Date().toISOString()
      };
    });
  };

  const handleAddRow = () => {
    const product = data.products.find(p => p.id === selProductId);
    if (!product) {
      appAlert('اختر صنفاً من القائمة أولاً (أو أضف صنفاً جديداً سريعاً)');
      return;
    }
    // النص الغامض بيوقف قبل الرقم: «1.500» مش كمية، والقراءتين هما اللي يتعرضوا.
    const qtyRead = readRate(addQtyRaw ?? String(addQty));
    if (qtyRead.ambiguous) {
      appAlert(ambiguousRateMessage(qtyRead.raw, qtyRead.ambiguous, 'كمية السطر الجديد'));
      return;
    }
    if (!qtyRead.ok) {
      appAlert(rateProblemMessage(qtyRead, 'كمية السطر الجديد'));
      return;
    }
    if (!Number.isFinite(addQty) || addQty <= 0) {
      appAlert('أدخل كمية صحيحة أكبر من صفر');
      return;
    }
    // AG-P2-02/D3b: تكلفة الوحدة معدَّل — الفراغ غير صالح، والنص الغامض يُرفض بالقراءتين
    const costRead = addCostUnknown ? null : readRate(addUnitCost);
    if (!addCostUnknown && costRead && costRead.ambiguous) {
      appAlert(ambiguousRateMessage(costRead.raw, costRead.ambiguous, 'تكلفة وحدة السطر الجديد'));
      return;
    }
    if (!addCostUnknown && costRead && !costRead.ok) {
      // رقم غير مقروء: الرسالة بتسمّي السبب (مسافة جوه الرقم، فواصل آلاف مش مظبوطة، نص)
      // — مش «أدخل تكلفة» اللي بتسيب المالك يكتب نفس الحاجة تاني.
      appAlert(rateProblemMessage(costRead, 'تكلفة وحدة السطر الجديد'));
      return;
    }
    const parsedCost = addCostUnknown ? null : (costRead ? costRead.value : null);
    if (!addCostUnknown && (addUnitCost.trim() === '' || parsedCost === null || !Number.isFinite(parsedCost))) {
      appAlert('أدخل تكلفة الوحدة أو اختر "التكلفة غير معروفة"');
      return;
    }
    if (!addCostUnknown && (parsedCost as number) < 0) {
      appAlert(`سعر التكلفة لا يمكن أن يكون سالباً — «${addUnitCost}» سالب.`);
      return;
    }

    const effectiveCompany =
      activeCompany && activeCompany !== 'غير محدد'
        ? activeCompany
        : (product.company || 'غير محدد');
    const effectiveRepId = activeRepId && activeRepId !== '__none__' ? activeRepId : undefined;
    const effectiveRepName = effectiveRepId ? activeRepName : 'غير محدد';

    const existingGroup = draft.groups.find(
      g =>
        normalizeArabic(g.supplierCompany) === normalizeArabic(effectiveCompany) &&
        (g.representativeId || '') === (effectiveRepId || '') &&
        normalizeArabic(g.representativeName) === normalizeArabic(effectiveRepName)
    );
    const group: OpeningInventorySourceGroup = existingGroup || {
      id: generateId(),
      supplierCompany: effectiveCompany,
      representativeId: effectiveRepId,
      representativeName: effectiveRepName
    };

    const newItem: OpeningInventoryItem = {
      id: generateId(),
      productId: product.id,
      productName: product.name,
      unit: product.unit || 'عبوة',
      quantity: roundQty(addQty),
      unitCost: addCostUnknown ? null : roundRate(parsedCost as number),
      costUnknown: addCostUnknown,
      supplierCompany: group.supplierCompany,
      representativeId: group.representativeId,
      representativeName: group.representativeName,
      batchNumber: addBatch.trim() || undefined,
      expiryDate: addExpiry || undefined,
      notes: addNotes.trim() || undefined,
      sourceGroupId: group.id
    };

    const nextGroups = existingGroup ? draft.groups : [...draft.groups, group];
    updateDraftItems([...draft.items, newItem], nextGroups);

    setSelProductId('');
    setSelProductQuery('');
    setAddQty(1);
    setAddUnitCost('');
    setAddQtyRaw(null);
    setAddCostValue(0);
    setAddCostUnknown(false);
    setAddBatch('');
    setAddExpiry('');
    setAddNotes('');
    setPage(Math.ceil((draft.items.length + 1) / PAGE_SIZE));
  };

  const handleQuickCreateProduct = () => submitWrite('handleQuickCreateProduct', async write => {
    if (!quickProdName.trim()) {
      appAlert('أدخل اسم الصنف');
      return;
    }
    const existing = data.products.find(
      p => normalizeArabic(p.name) === normalizeArabic(quickProdName)
    );
    if (existing) {
      setSelProductId(existing.id);
      setSelProductQuery(existing.name);
      setShowQuickProductForm(false);
      return;
    }
    // AG-P2-02: سعر البيع مطلوب — الفراغ ليس صفراً، والنص الغامض يُرفض بالقراءتين
    const rawSale = String(quickProdSalePrice).trim();
    if (rawSale === '') {
      appAlert('أدخل سعر بيع الصنف — اكتب 0 إذا كان مجانياً. الفراغ لا يُحفظ صفراً.');
      return;
    }
    const saleRead = readRate(rawSale);
    if (saleRead.ambiguous) {
      appAlert(ambiguousRateMessage(saleRead.raw, saleRead.ambiguous, 'سعر بيع الصنف الجديد'));
      return;
    }
    if (!saleRead.ok) {
      appAlert(rateProblemMessage(saleRead, 'سعر بيع الصنف الجديد'));
      return;
    }
    if (saleRead.value === null) {
      appAlert(rateProblemMessage(saleRead, 'سعر بيع الصنف الجديد'));
      return;
    }
    if (saleRead.value < 0) {
      appAlert(`سعر البيع لا يمكن أن يكون سالباً — «${rawSale}» سالب.`);
      return;
    }
    const saleRate = saleRead.value;
    const [created] = await write(() => addQuickProducts([
      {
        name: quickProdName.trim(),
        company: quickProdCompany.trim(),
        unit: quickProdUnit.trim() || 'عبوة',
        salePrice: roundRate(saleRate)
      }
    ]));
    if (created) {
      setSelProductId(created.id);
      setSelProductQuery(created.name);
      setQuickProdName('');
      setQuickProdCompany('');
      setQuickProdUnit('عبوة');
      setQuickProdSalePrice('');
      setQuickProdSalePriceValue(0);
      setShowQuickProductForm(false);
    }
  });


  const importFingerprint = (items: any[]) => (items || [])
    .map((i: any) => `${i.productId || i.productName}|${Number(i.quantity) || 0}|${i.unitCost ?? ''}|${i.representativeId || ''}`)
    .sort().join(';');
  const applyImport = (report: any) => {
    if (!report.items.length) return;
    const fp = importFingerprint(report.items);
    const draftFp = importFingerprint(draft.items as any[]);
    if (fp && draftFp.includes(fp.split(';')[0]) && importFingerprint(draft.items.slice(-report.items.length) as any[]) === fp) {
      if (!appConfirm('الملف ده اتستورد قبل كده ونفس سطوره موجودة في المسودة — الاستيراد تاني هيضاعف الكميات. تحب تستبدل السطور القديمة بالجديدة بدل الإضافة؟')) return;
      updateDraftItems([...draft.items.slice(0, -report.items.length), ...report.items], draft.groups);
      return;
    }
    updateDraftItems([...draft.items, ...report.items], [...draft.groups, ...report.groups]);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportBusy(true);
    try {
      const report = await importOpeningSpreadsheet(file, data.products, data.representatives);
      setImportReport(report);
      applyImport(report);
    } catch (err: any) {
      appAlert('تعذر قراءة الملف: ' + (err?.message || 'صيغة غير صالحة'));
    } finally {
      setImportBusy(false);
    }
  };

  const handlePasteImport = () => {
    if (!pasteText.trim()) {
      appAlert('الصق البيانات من Excel أو CSV أولاً');
      return;
    }
    try {
      const report = parseCsvOrTsvText(pasteText, data.products, data.representatives);
      setImportReport(report);
      applyImport(report);
      setShowPasteBox(false);
      setPasteText('');
    } catch (err: any) {
      // PDF16 (٣): سقف صفوف اللصق يظهر بالاسم بدل ما يوقع الشاشة.
      appAlert(err?.message || 'تعذر قراءة البيانات الملصقة');
    }
  };

  const handleCreateUnmatchedProductsAndAdd = () => submitWrite('handleCreateUnmatchedProductsAndAdd', async write => {
    if (!importReport || importReport.unmatchedRows.length === 0) return;
    // PC-081 (قرار ١٤ ديسمبر): الاسم بيتكرر مرة واحدة في إنشاء الصنف، وكل صف بيفضل سطر مستقل.
    // قبل كده الصفوف المتكررة كانت بتتشال كلها من السطور كمان، فكمية الصف التاني بتضيع بصامت.
    // tip31 (حكم (٢)): السطر اللي تكلفته غير مقروءة **ما بيعملش صنفاً بسعر صفر**.
    const plan = planUnmatchedRowImport(importReport.unmatchedRows);
    const createdProducts = plan.toCreate.length > 0 ? await write(() => addQuickProducts(plan.toCreate)) : [];
    const addedItems = buildOpeningItemsFromUnmatchedRows(plan.priced, createdProducts, data.representatives);
    updateDraftItems([...draft.items, ...addedItems]);
    // السطور اللي سعرها غير مقروء تفضل في التقرير باسمها — مش بتختفي ومش بتتحوّل صفراً
    setImportReport({ ...importReport, unmatchedRows: plan.pendingPrice });
    if (plan.pendingPrice.length > 0) {
      const names = plan.pendingPrice.slice(0, 5).map(r => r.rawName).join(' · ');
      appAlert(`${plan.pendingPrice.length} سطر مستني سعر شراء (${names}${plan.pendingPrice.length > 5 ? ' …' : ''}) — ما اتعملهمش أصناف ولا دخلوا المستند. اكتب سعر الشراء في الملف وأعد الاستيراد، أو أضفهم بإيدك.`);
    }
  });

  // Enter في خانة سطر = اعتماد الخانة زي الخروج منها (الـ`onBlur` هو اللي بيطبّع ويكمّل) —
  // مش إضافة سطر جديد ومش حفظ. (مراجعة صاحب المحل، ١١ ديسمبر: Enter كان موصول في خانات
  // الإضافة بس، وخانات السطور ما كانش ليها `onKeyDown` خالص.)
  const commitRowCell = (e: { key: string; preventDefault: () => void; currentTarget?: unknown }) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const el = e.currentTarget as HTMLInputElement | undefined;
    if (el && typeof el.blur === 'function') el.blur();
  };

  const handleUpdateRow = (originalIndex: number, patch: Partial<OpeningInventoryItem>) => {
    const next = draft.items.map((item, idx) => (idx === originalIndex ? { ...item, ...patch } : item));
    updateDraftItems(next);
  };

  const handleRemoveRow = (originalIndex: number) => {
    const next = draft.items.filter((_, idx) => idx !== originalIndex);
    updateDraftItems(next);
  };

  const handleMergeDuplicates = () => {
    const merged = mergeDuplicateOpeningRows(draft.items);
    // PDF16 (٣): دمج يعدّي سقف الكمية/قيمة السطر يُرفض والسطور تفضل منفصلة —
    // نفس تحقق الاعتماد، قبل ما الدمج يلمس المسودة.
    const mergedValidation = validateOpeningDocument(
      { ...draft, items: merged }, data.products,
      { existingDocs: data.openingInventoryDocs, earliestActivityDate: contextState.existingSummary.earliestActivityDate }
    );
    const overLimit = mergedValidation.errors.find(e => e.code === 'OVER_LIMIT');
    if (overLimit) {
      appAlert(`الدمج اترفض: ${overLimit.message}\nالسطور فضلت منفصلة كما هي — قلّل الكمية أو سيبهم منفصلين.`);
      return;
    }
    updateDraftItems(merged);
    setStatusMessage({ type: 'ok', text: `تم دمج البنود المتطابقة — عدد البنود الآن ${merged.length}.` });
  };

  const handleApprove = () => submitWrite('handleApprove', async (write) => {
    if (approving) return;
    const badRow = firstUnreadableRow();
    if (badRow) {
      const why = badRow.r.ambiguous
        ? ambiguousRateMessage(badRow.r.raw, badRow.r.ambiguous, badRow.label)
        : rateProblemMessage(badRow.r, badRow.label);
      appAlert(`السطر «${badRow.item.productName}» — ${why}`);
      return;
    }
    if (!validation.valid) {
      appAlert(validation.errors[0]?.message || 'أكمل تصحيح الأخطاء أولاً');
      return;
    }
    if (hasPassword && !(await verifyProfitPassword(approvalPassword)).valid) {
      appAlert('كلمة مرور الأرباح غير صحيحة — مطلوبة لاعتماد التقييم المالي للمخزون');
      return;
    }
    setApproving(true);
    setStatusMessage(null);
    try {
      const res = await write(() => approveOpeningInventory(draft, draft.createdBy || 'مدير النظام'));
      if (!res.ok) {
        setStatusMessage({ type: 'err', text: res.error || 'فشل الاعتماد' });
        return;
      }
      setApprovalPassword('');
      setFinancialUnlocked(true);
      setStatusMessage({
        type: 'ok',
        text: `تم اعتماد مستند بضاعة أول المدة (${res.doc?.docNumber}) وتحديث أرصدة المخزون وطبقات التكلفة بنجاح.`
      });
      setScreen('approved');
    } finally {
      setApproving(false);
    }
  });

  const handlePrintOrPdf = (docToPrint: OpeningInventoryDocument, asPdf: boolean) => submitWrite('openingPrintOrPdf:' + docToPrint.id + ':' + (asPdf ? 'pdf' : 'print'), async () => {
    const { printRtlReport, exportReportPdf } = await import('../lib/pdf');
    const hideCosts = !financialUnlocked; // R-141
    // صفوف الكشف بتتبني في buildOpeningPrintRows — نفس القارئ اللي الشاشة بتقرا بيه.
    const rows = buildOpeningPrintRows(docToPrint, hideCosts, data.settings.currency);

    const opts = {
      title: `كشف بضاعة أول المدة — ${docToPrint.docNumber}`,
      subtitle: `تاريخ الجرد: ${formatDate(docToPrint.openingDate)} | الحالة: ${isOpeningDocApproved(docToPrint) ? 'معتمد' : 'مسودة'}`,
      currency: data.settings.currency,
      companyName: data.settings.name,
      companyPhone: data.settings.phone,
      companyAddress: data.settings.address,
      companyLogo: data.settings.logo,
      headers: ['#', 'الصنف', 'الوحدة', 'الكمية', 'سعر التكلفة', 'الإجمالي', 'الشركة', 'المندوب'],
      rows,
      totalsRowIndex: rows.length - 1,
      totalsStartIndex: rows.length - 1,
      footerNote: `أُعد بواسطة: ${docToPrint.createdBy || 'مدير النظام'}${docToPrint.approvedBy ? ` | اعتمد بواسطة: ${docToPrint.approvedBy}` : ''}`
    };

    if (asPdf) {
      await exportReportPdf(opts, `بضاعة-أول-المدة-${docToPrint.docNumber}-${todayLocalDate()}.pdf`);
    } else {
      await printRtlReport(opts);
    }
  });

  // التسويات اللاحقة
  const selectedAdjProduct = data.products.find(p => p.id === adjProdId);
  const computedAdjDelta = useMemo(() => {
    if (!selectedAdjProduct) return 0;
    if (adjType === 'extra_batch') return roundQty(adjInputQty);
    return roundQty(adjActualPhysicalStock - (selectedAdjProduct.currentStock || 0));
  }, [selectedAdjProduct, adjType, adjInputQty, adjActualPhysicalStock]);

  const handleAddAdjLine = () => {
    if (!selectedAdjProduct) {
      appAlert('اختر الصنف');
      return;
    }
    // نفس القانون: نص غامض في خانة الكمية يتقال بقراءتيه، مش «الفرق صفر».
    if (adjQtyRaw !== null && adjQtyRaw.trim() !== '') {
      const adjQtyRead = readRate(adjQtyRaw);
      if (adjQtyRead.ambiguous) {
        appAlert(ambiguousRateMessage(adjQtyRead.raw, adjQtyRead.ambiguous, adjType === 'extra_batch' ? 'الكمية المضافة في التسوية' : 'الرصيد الفعلي الصحيح'));
        return;
      }
      if (!adjQtyRead.ok) {
        appAlert(rateProblemMessage(adjQtyRead, adjType === 'extra_batch' ? 'الكمية المضافة في التسوية' : 'الرصيد الفعلي الصحيح'));
        return;
      }
    }
    if (!Number.isFinite(computedAdjDelta) || computedAdjDelta === 0) {
      appAlert('فرق الكمية يساوي صفر — لا يوجد تغيير لتسجيله');
      return;
    }
    const newStock = roundQty((selectedAdjProduct.currentStock || 0) + computedAdjDelta);
    if (newStock < 0) {
      appAlert(`لا يمكن أن يصبح المخزون سالباً (${newStock})`);
      return;
    }
    // §18: نص التكلفة يُقرأ مرة واحدة ويُفحص غموضه قبل أي استخدام — لا `readRate(...).value` في تعبير.
    // والفحص يقع على أي نص مكتوب لا على الزيادة وحدها: سطر بالنقصان كان يمرّ بلا سؤال ويُخزَّن 1.25.
    const adjCostText = String(adjUnitCost).trim();
    if (computedAdjDelta > 0 && !adjCostUnknown && adjCostText === '') {
      appAlert('أدخل تكلفة الوحدة، أو علّم «التكلفة غير معروفة» إن كنت لا تعرفها. الفراغ لا يُحفظ صفراً.');
      return;
    }
    let adjCostValue = 0;
    if (!adjCostUnknown && adjCostText !== '') {
      const costRead = readRate(adjCostText);
      if (costRead.ambiguous) {
        appAlert(ambiguousRateMessage(costRead.raw, costRead.ambiguous, 'تكلفة التسوية'));
        return;
      }
      if (!costRead.ok) {
        appAlert(rateProblemMessage(costRead, 'تكلفة التسوية'));
        return;
      }
      if (costRead.value === null || !Number.isFinite(costRead.value) || costRead.value < 0) {
        appAlert(`سعر التكلفة لا يمكن أن يكون سالباً — «${adjCostText}» سالب.`);
        return;
      }
      // tip25 (حكم المالك): الصفر ليس تكلفة معروفة — نفس حكم باب الاعتماد (ZERO_COST)
      if (computedAdjDelta > 0 && costRead.value === 0) {
        appAlert('سعر التكلفة صفر — اكتب التكلفة الحقيقية، أو علّم «التكلفة غير معروفة» إن كنت لا تعرفها.');
        return;
      }
      adjCostValue = roundRate(costRead.value);
    }
    setAdjLines(prev => [
      ...prev,
      {
        productId: selectedAdjProduct.id,
        productName: selectedAdjProduct.name,
        unit: selectedAdjProduct.unit || 'عبوة',
        previousStock: selectedAdjProduct.currentStock || 0,
        deltaQuantity: computedAdjDelta,
        newStock,
        unitCost: computedAdjDelta > 0 && adjCostUnknown ? 0 : adjCostValue,
        ...(computedAdjDelta > 0 && adjCostUnknown ? { costUnknown: true } : {}),
        batchNumber: adjBatch.trim() || undefined,
        expiryDate: adjExpiry || undefined
      }
    ]);
    setAdjProdId('');
    setAdjProdQuery('');
    setAdjInputQty(1);
    setAdjUnitCost('');
    setAdjQtyRaw(null);
    setAdjCostValue(0);
    setAdjCostUnknown(false);
    setAdjBatch('');
    setAdjExpiry('');
  };

  const handleSubmitAdjustment = () => submitWrite('handleSubmitAdjustment', async (write) => {
    if (!approvedDoc || adjSubmitting) return;
    if (adjLines.length === 0) {
      appAlert('أضف بنداً واحداً على الأقل للتسوية');
      return;
    }
    if (!adjReason.trim()) {
      appAlert('أدخل سبب التسوية أو الإضافة للتوثيق');
      return;
    }
    if (hasPassword && !(await verifyProfitPassword(adjPassword)).valid) {
      appAlert('كلمة مرور الأرباح غير صحيحة — مطلوبة لتعديل الرصيد المعتمد');
      return;
    }
    setAdjSubmitting(true);
    try {
      const res = await write(() => addOpeningAdjustment({
        docId: approvedDoc.id,
        adjustmentType: adjType,
        reason: adjReason,
        adjustedBy: adjBy,
        date: adjDate,
        lines: adjLines.map(l => ({
          productId: l.productId,
          deltaQuantity: l.deltaQuantity,
          unitCost: l.unitCost,
          ...((l as any).costUnknown === true ? { costUnknown: true } : {}),
          batchNumber: l.batchNumber,
          expiryDate: l.expiryDate
        }))
      }));
      if (!res.ok) {
        appAlert(res.error || 'فشلت التسوية');
        return;
      }
      setAdjLines([]);
      setAdjReason('');
      setAdjPassword('');
      setStatusMessage({ type: 'ok', text: 'تم تنفيذ التسوية وتحديث أرصدة المخزون وطبقات التكلفة بنجاح.' });
      setScreen('approved');
    } finally {
      setAdjSubmitting(false);
    }
  });

  const approvedCompanyOptions = useMemo(() => {
    if (!approvedDoc) return [];
    const set = new Set<string>();
    for (const it of approvedDoc.items) set.add(it.supplierCompany || 'غير محدد');
    return Array.from(set);
  }, [approvedDoc]);

  const filteredApprovedItems = useMemo(() => {
    if (!approvedDoc) return [];
    return approvedDoc.items.filter(it => {
      if (approvedCompanyFilter !== 'all' && (it.supplierCompany || 'غير محدد') !== approvedCompanyFilter) return false;
      if (approvedSearch.trim()) {
        return (
          includesArabic(it.productName, approvedSearch) ||
          includesArabic(it.supplierCompany, approvedSearch) ||
          includesArabic(it.representativeName, approvedSearch) ||
          includesArabic(it.batchNumber, approvedSearch)
        );
      }
      return true;
    });
  }, [approvedDoc, approvedCompanyFilter, approvedSearch]);

  const relatedAdjustments = useMemo(
    () => (data.openingInventoryAdjustments || []).filter(a => a.docId === approvedDoc?.id),
    [data.openingInventoryAdjustments, approvedDoc?.id]
  );

  const relatedMovements = useMemo(
    () =>
      approvedDoc
        ? (data.stockMovements || []).filter(m => m.reference === approvedDoc.docNumber)
        : [],
    [data.stockMovements, approvedDoc]
  );

  // AGP-075: البوابة - شاشة أول المدة ما بتفتحش قبل قرار المالك لما مفيش كلمة سر أرباح.
  if (!hasPassword && !ownerCostAck) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
        onClick={onClose}
      >
        <div
          className="bg-surface text-slate-900 dark:text-slate-100 w-full max-w-xl rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-6 space-y-4"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            </div>
            <div>
              <h3 className="text-lg font-bold">قبل ما تبدأ: تكاليف أول المدة</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">الشاشة دي فيها أسعار شراء - اختر الأول</p>
            </div>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            مفيش كلمة سر أرباح متظبطة على البرنامج، يعني أي حد يفتح الجهاز يشوف التكاليف.
            اضبط كلمة سر الأرباح (المسار الطبيعي)، أو أقرّ إنك المالك وبتدخل المخزون بنفسك دلوقتي -
            والإقرار بيتسجّل في سجل التدقيق.
          </p>
          {gateChoice === 'ask' ? (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => { setGateChoice('password'); setGateError(''); }}
                className="w-full px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700"
              >
                اضبط كلمة سر الأرباح
              </button>
              <button
                type="button"
                disabled={gateBusy}
                onClick={async () => {
                  setGateBusy(true);
                  const ok = await acknowledgeOpeningCosts();
                  setGateBusy(false);
                  if (ok) setOwnerCostAck(true);
                  if (!ok) { setGateError('تعذّر تسجيل الإقرار - المحاولة ما اتسجلتش، جرّب تاني.'); return; }
                  setFinancialUnlocked(true);
                }}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                أنا المالك وبدخل المخزون بنفسي دلوقتي
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="block text-xs text-slate-500 dark:text-slate-400">كلمة سر الأرباح الجديدة (٤ أحرف على الأقل)</label>
              <input
                type="password"
                value={gatePassword}
                onChange={e => setGatePassword(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm"
              />
              <label className="block text-xs text-slate-500 dark:text-slate-400">تأكيد كلمة السر</label>
              <input
                type="password"
                value={gatePassword2}
                onChange={e => setGatePassword2(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={gateBusy}
                  onClick={async () => {
                    if (gatePassword !== gatePassword2) { setGateError('كلمتا السر مش زي بعض.'); return; }
                    setGateBusy(true);
                    const res = await setProfitPassword('', gatePassword);
                    setGateBusy(false);
                    if (!res.success) { setGateError(res.error || 'تعذّر حفظ كلمة المرور'); return; }
                    setGateError('');
                    setGatePassword(''); setGatePassword2('');
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700"
                >
                  احفظ كلمة السر
                </button>
                <button
                  type="button"
                  onClick={() => { setGateChoice('ask'); setGateError(''); }}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-sm"
                >
                  رجوع
                </button>
              </div>
            </div>
          )}
          {gateError && <p className="text-xs text-rose-600 dark:text-rose-400">{gateError}</p>}
          <button
            type="button"
            onClick={onClose}
            className="w-full px-4 py-2 rounded-xl text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            إغلاق
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-surface text-slate-900 dark:text-slate-100 w-full max-w-6xl rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col max-h-[92vh] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* ترويسة النافذة */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <PackagePlus className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold truncate">بضاعة أول المدة — تأسيس المخزون الافتتاحي</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                بضاعة بداية النشاط — المسجّلة باسم مندوب دَين على المحل له
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasPassword && (
              <button
                type="button"
                onClick={() => {
                  if (financialUnlocked) {
                    setFinancialUnlocked(false);
                    setShowHeaderUnlock(false);
                  } else {
                    setShowHeaderUnlock(v => !v);
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                {financialUnlocked ? <Unlock className="w-3.5 h-3.5 text-emerald-500" /> : <Lock className="w-3.5 h-3.5 text-amber-500" />}
                <span>{financialUnlocked ? 'التكلفة ظاهرة' : 'إظهار التكلفة'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-2 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* شريط إدخال كلمة المرور لإظهار قيم التكلفة */}
        {!financialUnlocked && showHeaderUnlock && (
          <div className="px-6 py-2.5 border-b border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-900/20 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
              <Lock className="w-4 h-4 shrink-0" />
              <span>أدخل كلمة مرور الأرباح لإظهار أسعار التكلفة والإجماليات:</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                value={passwordInput}
                onChange={e => setPasswordInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    unlockFinancials();
                  }
                }}
                placeholder="كلمة مرور الأرباح"
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-surface text-xs outline-none"
              />
              <button
                type="button"
                onClick={unlockFinancials}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
              >
                فتح
              </button>
              <button
                type="button"
                onClick={() => setShowHeaderUnlock(false)}
                className="px-2 py-1.5 rounded-lg text-xs text-slate-500"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}

        {/* شريط الحالة إن وجد */}
        {statusMessage && (
          <div
            className={`px-6 py-2.5 text-sm flex items-center justify-between border-b ${
              statusMessage.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                : 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
            }`}
          >
            <span>{statusMessage.text}</span>
            <button type="button" onClick={() => setStatusMessage(null)} className="text-xs underline">
              إخفاء
            </button>
          </div>
        )}

        {/* المحتوى الداخلي */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* ── الشاشة 1: شاشة الترحيب / الحالة المسبقة ── */}
          {screen === 'landing' && (
            <div className="space-y-6 max-w-4xl mx-auto">
              {contextState.mode === 'pre_used_store' && (
                <div className="rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-5 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-5 h-5 shrink-0" />
                    <span>تنبيه ذكي: البرنامج يحتوي بالفعل على مبيعات أو فواتير شراء سابقة</span>
                  </div>
                  {contextState.warnings.map((w, i) => (
                    <p key={i} className="text-sm text-amber-800/90 dark:text-amber-200 leading-relaxed">
                      • {w}
                    </p>
                  ))}
                </div>
              )}

              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <Sparkles className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-xl font-bold">مرحباً بك في تأسيس بضاعة أول المدة</h4>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">أصناف وكميات المخزن قبل بدء العمل:</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2">
                  {[
                    { num: '1', title: 'اختر طريقة الإدخال', desc: 'يدوي سريع، استيراد Excel/CSV، أو حسب الشركة والمندوب' },
                    { num: '2', title: 'سجّل الكمية والتكلفة', desc: 'مع دعم تعدد الدفعات بتكاليف مختلفة لكل صنف' },
                    { num: '3', title: 'راجع الأخطاء والتكرار', desc: 'تنبيه تلقائي للتكرارات والكميات الخاطئة قبل الترحيل' },
                    { num: '4', title: 'اعتمد الرصيد نهائياً', desc: 'يُضاف للمخزون وطبقات التكلفة، وباسم مندوب يُحسب دَينًا على المحل له' }
                  ].map(s => (
                    <div
                      key={s.num}
                      className="rounded-xl p-4 bg-surface border border-slate-200 dark:border-slate-700 space-y-1.5"
                    >
                      <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white text-sm font-bold flex items-center justify-center">
                        {s.num}
                      </div>
                      <p className="font-bold text-sm">{s.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{s.desc}</p>
                    </div>
                  ))}
                </div>
              </div>

              {contextState.draftDocs.length > 0 && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-4 flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <p className="font-bold text-sm">لديك مسودة محفوظة تلقائياً ({contextState.draftDocs[0].docNumber})</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      تحتوي على {contextState.draftDocs[0].itemCount} بند بإجمالي كمية {contextState.draftDocs[0].totalQuantity} — آخر تحديث {formatDate(contextState.draftDocs[0].updatedAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => submitWrite('deleteDraft', async write => {
                        if (appConfirm('هل تريد حذف المسودة الحالية والبدء من جديد؟')) {
                          await write(() => deleteOpeningDraft(contextState.draftDocs[0].id));
                        }
                      })}
                      className="px-3 py-2 rounded-xl text-xs border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                    >
                      حذف المسودة
                    </button>
                    <button
                      type="button"
                      onClick={continueSavedDraft}
                      className="px-4 py-2 rounded-xl text-sm font-medium bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      متابعة المسودة المحفوظة
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <button
                  type="button"
                  onClick={() => startNewEstablishment('manual')}
                  className="text-right p-5 rounded-2xl border border-slate-200 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors space-y-2 bg-surface"
                >
                  <Plus className="w-6 h-6 text-emerald-600" />
                  <p className="font-bold">بدء إدخال يدوي سريع</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    اختر الأصناف واحداً تلو الآخر أو الصق جدولك مباشرة من Excel.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => startNewEstablishment('import')}
                  className="text-right p-5 rounded-2xl border border-slate-200 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors space-y-2 bg-surface"
                >
                  <FileSpreadsheet className="w-6 h-6 text-emerald-600" />
                  <p className="font-bold">استيراد من ملف Excel / CSV</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    مثالي لمئات الأصناف: حمّل النموذج، ارفعه، ثم راجع واعتمد.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => startNewEstablishment('grouped')}
                  className="text-right p-5 rounded-2xl border border-slate-200 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors space-y-2 bg-surface"
                >
                  <Building2 className="w-6 h-6 text-emerald-600" />
                  <p className="font-bold">التسجيل حسب الشركة والمندوب</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    رتّب الجرد بمجموعات الشركات والمندوبين — بضاعة المندوب دَين على المحل له.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* ── الشاشة 2: معالج التأسيس من 4 خطوات ── */}
          {screen === 'wizard' && (
            <div className="space-y-5">
              {/* شريط الخطوات الأربع */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {[
                  { id: 1 as WizardStep, label: '1. البيانات الأساسية' },
                  { id: 2 as WizardStep, label: '2. إدخال الأصناف والكميات' },
                  { id: 3 as WizardStep, label: '3. المراجعة والتحقق' },
                  { id: 4 as WizardStep, label: '4. الاعتماد النهائي' }
                ].map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStep(item.id)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-colors border ${
                      step === item.id
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : step > item.id
                          ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* الخطوة 1: بيانات المستند الأساسية */}
              {step === 1 && (
                <div className="max-w-3xl space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-500 mb-1">رقم المستند المرجعي</label>
                      <input
                        readOnly
                        value={draft.docNumber}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-500 mb-1">تاريخ الجرد / بداية النشاط *</label>
                      <input
                        type="date" lang="ar-EG"
                        value={draft.openingDate}
                        onChange={e => setDraft(prev => ({ ...prev, openingDate: e.target.value }))}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-500 mb-1">اسم القائم بالجرد / المستخدم</label>
                      <input
                        value={draft.createdBy}
                        onChange={e => setDraft(prev => ({ ...prev, createdBy: e.target.value }))}
                        placeholder="مدير النظام"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-2">أسلوب الإدخال المفضل</label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {([
                        { id: 'manual', title: 'إدخال يدوي سريع', desc: 'جدول مباشر + لصق من Excel' },
                        { id: 'import', title: 'استيراد Excel / CSV', desc: 'رفع ملف جاهز لمئات الأصناف' },
                        { id: 'grouped', title: 'حسب الشركة والمندوب', desc: 'تجميع الكميات حسب المورد' }
                      ] as const).map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDraft(prev => ({ ...prev, entryMode: opt.id }))}
                          className={`p-3.5 rounded-xl border text-right transition-colors ${
                            draft.entryMode === opt.id
                              ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20'
                              : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
                          }`}
                        >
                          <p className="font-bold text-sm">{opt.title}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{opt.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">ملاحظات عامة على الجرد الافتتاحي</label>
                    <textarea
                      rows={2}
                      value={draft.notes || ''}
                      onChange={e => setDraft(prev => ({ ...prev, notes: e.target.value }))}
                      placeholder="مثال: جرد مخزن البداية قبل انطلاق العمل على البرنامج"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
                    />

                  {/* حكم المالك (10 ديسمبر): تكلفة أول المدة ممكن تكون مجهولة، والتسوية بعد كده
                      بتطلب اختياراً صريحاً — المالك بيقابل الشاشتين، فالفرق ما يتكتشفش بالغلط. */}
                  <p data-opening-cost-note="1" className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    تكلفة بضاعة أول المدة ممكن تكون غير معروفة: سطر من غير تكلفة مسموح، بيتوسم على المستند، وقيمته بتستبعد من تقييم المخزون ومن الربح المعروف. أي إضافة أو تسوية بعد كده بتطلب اختياراً صريحاً لكل بند — تكلفة مكتوبة أو «التكلفة غير معروفة» — والخانة الفاضية ما بتتحفظش هناك.
                  </p>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setScreen('landing')}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm"
                    >
                      رجوع
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center gap-2"
                    >
                      <span>التالي: إدخال الأصناف</span>
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* الخطوة 2: شاشة الإدخال والجدول السريع والاستيراد */}
              {step === 2 && (
                <div className="space-y-4">
                  {/* شريط الملخص السريع + أزرار الأدوات */}
                  <div className="flex items-center justify-between flex-wrap gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50">
                    <div className="flex items-center flex-wrap gap-5 text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">عدد البنود: </span>
                        <span className="font-bold text-sm tabular-nums">{draftTotals.itemCount}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">إجمالي الكميات: </span>
                        <span className={`font-bold text-sm tabular-nums ${validation.errors.length > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {draftTotals.totalQuantity}
                          {validation.errors.length > 0 ? ` (فيه ${validation.errors.length} سطر هيمنع الاعتماد)` : ''}
                        </span>
                      </div>
                      <div>
                        {/* حكم المالك (10 ديسمبر): رقم «٠٫٠٠» تحت عنوان «إجمالي التكلفة» بيقرأ كأن البضاعة
                            ما لهاش تكلفة. الاسم نفسه بيقول «المعروفة» لما فيه بند مجهول — مش حاشية تحته. */}
                        <span className="text-slate-500 dark:text-slate-400">
                          {draftTotals.unknownCostCount > 0 ? 'إجمالي التكلفة المعروفة: ' : 'إجمالي التكلفة: '}
                        </span>
                        <span className="font-bold text-sm tabular-nums">
                          {!financialUnlocked
                            ? 'محمي بكلمة مرور'
                            : formatCurrency(draftTotals.totalValuedAmount, data.settings.currency)}
                        </span>
                      </div>
                      {draftTotals.unknownCostCount > 0 && (
                        <span className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-medium">
                          {draftTotals.unknownCostCount} بند بتكلفة غير معروفة
                        </span>
                      )}
                    </div>

                    <div className="flex items-center flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => downloadOpeningTemplateXlsx(data.products, !financialUnlocked)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <Download className="w-3.5 h-3.5" /> نموذج Excel
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadOpeningTemplateCsv(data.products, !financialUnlocked)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <Download className="w-3.5 h-3.5" /> نموذج CSV
                      </button>
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer font-medium">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{importBusy ? 'جارٍ القراءة...' : 'استيراد Excel / CSV'}</span>
                        <input
                          type="file"
                          accept=".xlsx,.xls,.csv"
                          onChange={handleFileUpload}
                          disabled={importBusy}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowPasteBox(v => !v)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <ClipboardPaste className="w-3.5 h-3.5" /> لصق من Excel
                      </button>
                    </div>
                  </div>

                  {/* صندوق اللصق المباشر */}
                  {showPasteBox && (
                    <div className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50/30 dark:bg-emerald-950/20 space-y-3">
                      <p className="text-xs font-bold">
                        انسخ الصفوف من Excel والصقها هنا (الأعمدة: اسم الصنف | الوحدة | الكمية | سعر التكلفة | الشركة | المندوب | ملاحظات)
                      </p>
                      <textarea
                        rows={4}
                        value={pasteText}
                        onChange={e => setPasteText(e.target.value)}
                        placeholder={`اسم الصنف\tالوحدة\tالكمية\tسعر التكلفة\tالشركة\tالمندوب\nاميداكلوبرايد 35%\tعبوة\t25\t110\tشركة النيل\tغير محدد`}
                        className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface text-xs font-mono outline-none"
                      />
                      <div className="flex gap-2 justify-end">
                        <button
                          type="button"
                          onClick={() => setShowPasteBox(false)}
                          className="px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700"
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          onClick={handlePasteImport}
                          className="px-4 py-1.5 rounded-lg text-xs bg-emerald-600 text-white font-medium"
                        >
                          قراءة الصفوف وإضافتها للمراجعة
                        </button>
                      </div>
                    </div>
                  )}

                  {/* نتائج الاستيراد إن وجدت */}
                  {importReport && (
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold">
                          ملخص الاستيراد: تم قراءة {importReport.totalRowsRead} صف — تم التعرف على {importReport.items.length} صنف، غير مسجل {importReport.unmatchedRows.length}، صفوف مرفوضة {importReport.invalidRows.length}
                        </span>
                        <button type="button" onClick={() => setImportReport(null)} className="text-slate-400 hover:text-slate-600">
                          إغلاق
                        </button>
                      </div>

                      {importReport.unmatchedRows.length > 0 && (
                        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 space-y-2">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <span className="font-bold text-amber-800 dark:text-amber-300">
                              يوجد {importReport.unmatchedRows.length} صف لأصناف غير مسجلة في قاعدة البيانات:
                            </span>
                            <button
                              type="button"
                              onClick={handleCreateUnmatchedProductsAndAdd}
                              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium"
                            >
                              إنشاء هذه الأصناف تلقائياً وإضافتها للجرد
                            </button>
                          </div>
                          <p className="text-amber-700 dark:text-amber-300/90">
                            {importReport.unmatchedRows.slice(0, 6).map(r => `${r.rawName} (${r.quantity})`).join('، ')}
                            {importReport.unmatchedRows.length > 6 ? ` ... و${importReport.unmatchedRows.length - 6} أخرى` : ''}
                          </p>
                        </div>
                      )}

                      {importReport.invalidRows.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300" data-invalid-rows="1">
                          صفوف مستبعدة: {importReport.invalidRows.slice(0, 5).map(r => `صف ${r.rowNumber} (${r.rawName}): ${r.reason}`).join(' | ')}
                        </div>
                      )}
                      {/* قرار ١٤ ديسمبر: التواريخ المستقبلية والقديمة جدًا بتتعرض قبل الاعتماد — مش بتعدّي بصامت */}
                      {(importReport.dateWarnings || []).length > 0 && (
                        <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-[11px]" data-date-warnings="1">
                          {(importReport.dateWarnings || []).slice(0, 5).map(w => (
                            <p key={`${w.rowNumber}-${w.field}`}>
                              صف {w.rowNumber} ({w.rawName}): {w.kind === 'future' ? 'التاريخ في المستقبل' : 'تاريخ قديم جدًا — أكّد إنه صح'} — {w.field} «{w.raw}» ⇒ {w.value}
                            </p>
                          ))}
                          {(importReport.dateWarnings || []).length > 5 ? <p>و{(importReport.dateWarnings || []).length - 5} سطر كمان</p> : null}
                        </div>
                      )}
                    </div>
                  )}

                  {/* اختيار الشركة والمندوب النشطين (يدعم الإدخال المجمع أو تحديد المصدر أو "غير محدد") */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3 bg-surface">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <p className="text-xs font-bold flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <Building2 className="w-4 h-4 text-emerald-600" />
                        <span>مصدر البضاعة (باسم مندوب = دَين على المحل له)</span>
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowAdvancedCols(v => !v)}
                        className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>{showAdvancedCols ? 'إخفاء رقم التشغيلة والصلاحية' : 'إظهار رقم التشغيلة وتاريخ الصلاحية'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">الشركة الموردة</label>
                        <input
                          list="opening-companies-list"
                          value={activeCompany}
                          onChange={e => setActiveCompany(e.target.value)}
                          placeholder="اسم الشركة أو غير محدد"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
                        />
                        <datalist id="opening-companies-list">
                          {uniqueCompanies.map(c => (
                            <option key={c} value={c} />
                          ))}
                        </datalist>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">المندوب (اختياري أو غير محدد)</label>
                        <SearchSelect
                          value={activeRepId}
                          display={activeRepName}
                          options={repOptions}
                          placeholder="ابحث عن مندوب أو اختر غير محدد..."
                          onQueryChange={q => {
                            setActiveRepId('');
                            setActiveRepName(q || 'غير محدد');
                          }}
                          onPick={(id, label) => {
                            setActiveRepId(id);
                            setActiveRepName(label);
                            const rep = data.representatives.find(r => r.id === id);
                            if (rep?.company) setActiveCompany(rep.company);
                          }}
                        />
                      </div>
                    </div>

                    {/* شريط إضافة الصنف */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-700/70 space-y-2.5">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="text-xs font-bold">إضافة صنف إلى الجدول</span>
                        <button
                          type="button"
                          onClick={() => setShowQuickProductForm(v => !v)}
                          className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" /> إضافة صنف جديد غير مسجل بالبرنامج
                        </button>
                      </div>

                      {showQuickProductForm && (
                        <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/20 grid grid-cols-1 sm:grid-cols-6 gap-2 items-end">
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] text-slate-500 mb-1">اسم الصنف الجديد *</label>
                            <input
                              value={quickProdName}
                              onChange={e => setQuickProdName(e.target.value)}
                              placeholder="اسم الصنف"
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">الشركة</label>
                            <input
                              value={quickProdCompany}
                              onChange={e => setQuickProdCompany(e.target.value)}
                              placeholder="الشركة"
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">الوحدة</label>
                            <input
                              value={quickProdUnit}
                              onChange={e => setQuickProdUnit(e.target.value)}
                              placeholder="عبوة"
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">سعر البيع *</label>
                            <NumberInput
                              decimals={4}
                              min={0}
                              step={0.0001}
                              value={quickProdSalePriceValue}
                              onChange={setQuickProdSalePriceValue}
                              onRawText={setQuickProdSalePrice}
                              fieldLabel="سعر بيع الصنف الجديد"
                              placeholder="0.00"
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface text-xs tabular-nums"
                            />
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={handleQuickCreateProduct}
                              className="flex-1 bg-emerald-600 text-white py-2 rounded-lg text-xs font-medium"
                            >
                              حفظ الصنف
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowQuickProductForm(false)}
                              className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                            >
                              ×
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-start">
                        <div className="md:col-span-5">
                          <SearchSelect
                            value={selProductId}
                            display={selProductQuery}
                            options={productOptions}
                            placeholder="ابحث عن الصنف بالاسم أو المادة الفعالة..."
                            onQueryChange={q => {
                              setSelProductQuery(q);
                              setSelProductId('');
                            }}
                            onPick={(id, label) => {
                              const p = data.products.find(x => x.id === id);
                              setSelProductId(id);
                              setSelProductQuery(label);
                              if (p?.purchasePrice && p.purchasePrice > 0 && !addCostUnknown) {
                                setAddUnitCost(String(p.purchasePrice));
                                setAddCostValue(p.purchasePrice);
                              }
                            }}
                          />
                        </div>

                        <div className="md:col-span-2">
                          <NumberInput
                            decimals={4}
                            min={0}
                            value={addQty}
                            onChange={setAddQty}
                            onRawText={setAddQtyRaw}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddRow();
                              }
                            }}
                            fieldLabel="كمية السطر الجديد"
                            placeholder="الكمية"
                            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary tabular-nums"
                          />
                        </div>

                        <div className="md:col-span-3 space-y-1">
                          <NumberInput
                            decimals={4}
                            min={0}
                            disabled={addCostUnknown}
                            value={addCostValue}
                            onChange={setAddCostValue}
                            onRawText={setAddUnitCost}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddRow();
                              }
                            }}
                            fieldLabel="تكلفة وحدة السطر الجديد"
                            placeholder={addCostUnknown ? 'التكلفة غير معروفة' : 'سعر تكلفة الوحدة'}
                            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary disabled:opacity-50 tabular-nums"
                          />
                          <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={addCostUnknown}
                              onChange={e => setAddCostUnknown(e.target.checked)}
                              className="rounded border-slate-300"
                            />
                            <span>
                              التكلفة غير معروفة
                              <span className="block text-[10px] text-amber-700 dark:text-amber-300">
                                هتُحسب الكمية، وتُستبعد القيمة من الربح المعروف، وستُسمّى في المستند والسجل
                              </span>
                            </span>
                          </label>
                        </div>

                        <div className="md:col-span-2">
                          <button
                            type="button"
                            onClick={handleAddRow}
                            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-1"
                          >
                            <Plus className="w-4 h-4" />
                            <span>إضافة</span>
                          </button>
                        </div>
                      </div>

                      {showAdvancedCols && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                          <input
                            value={addBatch}
                            onChange={e => setAddBatch(e.target.value)}
                            placeholder="رقم التشغيلة / اللوط (اختياري)"
                            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-xs outline-none"
                          />
                          <input
                            type="date" lang="ar-EG"
                            value={addExpiry}
                            onChange={e => setAddExpiry(e.target.value)}
                            title="تاريخ الصلاحية (اختياري)"
                            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-xs outline-none"
                          />
                          <input
                            value={addNotes}
                            onChange={e => setAddNotes(e.target.value)}
                            placeholder="ملاحظة على الدفعة (اختياري)"
                            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-xs outline-none"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* فلترة والبحث داخل الجدول + التجميعة حسب الشركة/المندوب */}
                  {draft.items.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="relative flex-1 min-w-[200px] max-w-sm">
                          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                          <input
                            value={tableSearch}
                            onChange={e => {
                              setTableSearch(e.target.value);
                              setPage(1);
                            }}
                            placeholder="ابحث داخل الجدول بالصنف أو الشركة..."
                            className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-xs outline-none"
                          />
                        </div>

                        <div className="flex items-center flex-wrap gap-2">
                          <select
                            value={filterGroupKey}
                            onChange={e => {
                              setFilterGroupKey(e.target.value);
                              setPage(1);
                            }}
                            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface text-xs outline-none"
                          >
                            <option value="all">كل الشركات والمندوبين ({draft.items.length})</option>
                            {sourceGroupStats.map(g => (
                              <option key={g.key} value={g.key}>
                                {g.company} — {g.repName} ({g.count})
                              </option>
                            ))}
                          </select>

                          {draftTotals.unknownCostCount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setOnlyUnknownCost(v => !v);
                                setPage(1);
                              }}
                              className={`px-3 py-2 rounded-xl text-xs font-medium border ${
                                onlyUnknownCost
                                  ? 'bg-amber-600 text-white border-amber-600'
                                  : 'bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              }`}
                            >
                              بدون تكلفة ({draftTotals.unknownCostCount})
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-800">
                            <tr>
                              <th className="p-2.5 text-right">#</th>
                              <th className="p-2.5 text-right">الصنف</th>
                              <th className="p-2.5 text-right">الوحدة</th>
                              <th className="p-2.5 text-right">الكمية</th>
                              <th className="p-2.5 text-right">سعر التكلفة</th>
                              <th className="p-2.5 text-right">الإجمالي</th>
                              <th className="p-2.5 text-right">الشركة</th>
                              <th className="p-2.5 text-right">المندوب</th>
                              {showAdvancedCols && <th className="p-2.5 text-right">تشغيلة / صلاحية</th>}
                              <th className="p-2.5 text-center">حذف</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pagedDraftItems.map(({ item, originalIndex }) => {
                              // نفس دالة الإجمالي اللي recalcOpeningDocTotals بيستخدمها — الشاشة والدفتر
                              // ما يقدروش يختلفوا لأنهم بيقروا حكم واحد، مش تعبيرين متطابقين.
                              const lineValue = openingLineValue(item);
                              const lineTotal = lineValue.value == null ? null : roundMoney(item.quantity * lineValue.value);
                              return (
                                <tr
                                  key={item.id}
                                  className={`border-t border-slate-100 dark:border-slate-700 ${
                                    lineTotal == null ? 'bg-amber-50/40 dark:bg-amber-950/15' : ''
                                  }`}
                                >
                                  <td className="p-2.5 tabular-nums text-slate-400">{originalIndex + 1}</td>
                                  <td className="p-2.5 font-medium">{item.productName}</td>
                                  <td className="p-2.5 text-slate-500">{item.unit}</td>
                                  <td className="p-2.5">
                                    <NumberInput
                                      decimals={4}
                                      min={0}
                                      value={item.quantity}
                                      onChange={q =>
                                        handleUpdateRow(originalIndex, { quantity: q })
                                      }
                                      onRawText={t => setRowRaw(`${item.id}:qty`, t)}
                                      onKeyDown={commitRowCell}
                                      fieldLabel={`كمية «${item.productName}»`}
                                      className="w-20 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent tabular-nums"
                                    />
                                  </td>
                                  <td className="p-2.5">
                                    <div className="flex items-center gap-1.5">
                                      <NumberInput
                                        decimals={4}
                                        min={0}
                                        disabled={item.costUnknown}
                                        initialText={unknownCostFieldText(item.costUnknown)}
                                        value={item.unitCost ?? 0}
                                        onChange={v =>
                                          handleUpdateRow(originalIndex, { costUnknown: false, unitCost: v })
                                        }
                                        onEmpty={() =>
                                          handleUpdateRow(originalIndex, { costUnknown: false, unitCost: null })
                                        }
                                        onRawText={t => setRowRaw(`${item.id}:cost`, t)}
                                        onKeyDown={commitRowCell}
                                        fieldLabel={`تكلفة «${item.productName}»`}
                                        placeholder="غير معروفة"
                                        className="w-24 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent disabled:opacity-50 tabular-nums"
                                      />
                                      <button
                                        type="button"
                                        title={item.costUnknown ? 'الرقم اتمسح — اكتبه تاني' : 'تعيين التكلفة غير معروفة (الرقم المكتوب يتمسح)'}
                                        onClick={() =>
                                          // حكم المالك: الضغطة تصريح صريح إنه ما يعرفش التكلفة، فالرقم يروح.
                                          // ورفع الوسم ما بيرجّعش رقم قديم صامتاً: الخانة تفضل فاضية والمكتوب في التلميح.
                                          handleUpdateRow(originalIndex, { costUnknown: !item.costUnknown, unitCost: null })
                                        }
                                        className={`px-2 py-1 rounded-lg border text-[10px] ${
                                          item.costUnknown
                                            ? 'bg-amber-600 text-white border-amber-600'
                                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                                        }`}
                                      >
                                        ؟
                                      </button>
                                    </div>
                                  </td>
                                  <td className="p-2.5 font-bold tabular-nums">
                                    {!financialUnlocked
                                      ? 'محمي'
                                      : lineTotal == null
                                        ? 'غير معروفة'
                                        : formatCurrency(lineTotal, data.settings.currency)}
                                  </td>
                                  <td className="p-2.5">{item.supplierCompany || 'غير محدد'}</td>
                                  <td className="p-2.5">{item.representativeName || 'غير محدد'}</td>
                                  {showAdvancedCols && (
                                    <td className="p-2.5 text-[11px] text-slate-500">
                                      {[item.batchNumber, item.expiryDate].filter(Boolean).join(' / ') || '—'}
                                    </td>
                                  )}
                                  <td className="p-2.5 text-center">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveRow(originalIndex)}
                                      className="p-1 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30 text-danger"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {totalPages > 1 && (
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500">
                            صفحة {safePage} من {totalPages} (إجمالي {filteredDraftItems.length} بند)
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={safePage <= 1}
                              onClick={() => setPage(p => Math.max(1, p - 1))}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                            >
                              السابق
                            </button>
                            <button
                              type="button"
                              disabled={safePage >= totalPages}
                              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                            >
                              التالي
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm flex items-center gap-1.5"
                    >
                      <ChevronRight className="w-4 h-4" /> السابق
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => submitWrite('saveDraft', async write => {
                          // ٣: المسودة ما تتكتبش وفيها سطر نصه غامض — الصندوق بيعرض حاجة والمخزَّن حاجة.
                          const badDraftRow = firstUnreadableRow();
                          if (badDraftRow) {
                            const why = badDraftRow.r.ambiguous
                              ? ambiguousRateMessage(badDraftRow.r.raw, badDraftRow.r.ambiguous, badDraftRow.label)
                              : rateProblemMessage(badDraftRow.r, badDraftRow.label);
                            appAlert(`السطر «${badDraftRow.item.productName}» — ${why}`);
                            return;
                          }
                          await write(() => saveOpeningDraft(draft));
                          setStatusMessage({ type: 'ok', text: 'تم حفظ المسودة بنجاح — يمكنك إغلاق الشاشة والعودة لاحقاً.' });
                        })}
                        className="px-4 py-2 rounded-xl border border-emerald-500 text-emerald-700 dark:text-emerald-300 text-sm font-medium"
                      >
                        حفظ مسودة
                      </button>
                      <button
                        type="button"
                        onClick={() => setStep(3)}
                        className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center gap-1.5"
                      >
                        <span>التالي: المراجعة والتدقيق</span>
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* الخطوة 3: المراجعة واكتشاف التكرار والأخطاء */}
              {step === 3 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700">
                      <p className="text-xs text-slate-500">إجمالي البنود</p>
                      <p className="text-xl font-bold tabular-nums mt-1">{draftTotals.itemCount}</p>
                    </div>
                    <div className={`p-4 rounded-xl border ${validation.errors.length > 0 ? 'border-amber-300 dark:border-amber-700' : 'border-slate-200 dark:border-slate-700'}`}>
                      <p className="text-xs text-slate-500">إجمالي الكميات</p>
                      <p className={`text-xl font-bold tabular-nums mt-1 ${validation.errors.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{draftTotals.totalQuantity}</p>
                      {validation.errors.length > 0 && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">
                          فيه {validation.errors.length} سطر هيمنع الاعتماد — الرقم ده مش نهائي
                        </p>
                      )}
                    </div>
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700">
                      <p className="text-xs text-slate-500">
                        {draftTotals.unknownCostCount > 0 ? 'القيمة الإجمالية بالتكلفة المعروفة' : 'القيمة الإجمالية بالتكلفة'}
                      </p>
                      <p className="text-lg font-bold tabular-nums mt-1">
                        {!financialUnlocked
                          ? 'محمي بكلمة مرور'
                          : formatCurrency(draftTotals.totalValuedAmount, data.settings.currency)}
                      </p>
                    </div>
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700">
                      <p className="text-xs text-slate-500">بنود بتكلفة غير معروفة</p>
                      <p className={`text-xl font-bold tabular-nums mt-1 ${draftTotals.unknownCostCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                        {draftTotals.unknownCostCount}
                      </p>
                    </div>
                  </div>

                  {/* tip25 (حكم المالك): البند المجهول يُعتمد — التحذير بيشرح الأثر جنب زر شغّال،
                      مش خطأ بيمنع الاعتماد ويترك المحل يخترع رقماً أو صفراً. */}
                  {validation.warnings.length > 0 && (
                    <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 space-y-2" data-opening-warning="1">
                      <p className="font-bold text-sm text-amber-800 dark:text-amber-200 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4" />
                        <span>تنبيهات لا تمنع الاعتماد ({validation.warnings.length}):</span>
                      </p>
                      <ul className="space-y-1.5 text-xs text-amber-800 dark:text-amber-300">
                        {validation.warnings.slice(0, 10).map((w, i) => (
                          <li key={i}>• {w.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* الأخطاء المانعة للاعتماد */}
                  {validation.errors.length > 0 && (
                    <div className="p-4 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 space-y-2">
                      <p className="font-bold text-sm text-red-700 dark:text-red-300 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4" />
                        <span>يلزم استكمال أو تصحيح التالي قبل الاعتماد ({validation.errors.length}):</span>
                      </p>
                      <ul className="space-y-1.5 text-xs text-red-700 dark:text-red-300">
                        {validation.errors.slice(0, 10).map((err, i) => (
                          <li key={i} className="flex items-center justify-between flex-wrap gap-2">
                            <span>• {err.message}</span>
                            {/* ١١ ديسمبر: كان هنا `NumberInput` لخانة التكلفة، بشرط إن الخطأ يكون
                                بوسم «التكلفة غير معروفة» — والوسم ده بيتحط في التحذيرات بس
                                (openingInventory.ts)، مش في الأخطاء، فالخانة ما كانتش بتترسم أبداً
                                في أي حالة. الحالة بتتغطى بالتحذير اللي بيسمّي السطر، وبخانة
                                التكلفة في جدول الخطوة ٢ (وفيها زر «تعيين التكلفة غير معروفة»). */}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* ١١ ديسمبر (todo-01M9HB4XQ): التحذير كان بيظهر **مرتين** على نفس الخطوة —
                      مرة تحت «تنبيهات لا تمنع الاعتماد» فوق ومرة هنا، من نفس `validation.warnings`.
                      التكرار بيعلم المحل يتخطى القسم، فالقسم ده بقى لزر الدمج بس ومش بيعيد التحذيرات. */}
                  {validation.duplicateGroups.length > 0 && (
                    <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 space-y-2">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <p className="font-bold text-sm text-amber-800 dark:text-amber-300">
                          {validation.duplicateGroups.length} مجموعة بنود متطابقة
                        </p>
                        <button
                          type="button"
                          onClick={handleMergeDuplicates}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
                        >
                          دمج البنود المتطابقة تلقائياً
                        </button>
                      </div>
                    </div>
                  )}

                  {/* تأكيد الدفعات متعددة التكاليف */}
                  {validation.multiCostProducts.length > 0 && (
                    <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-1.5 text-xs">
                      <p className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                        <Layers className="w-4 h-4" />
                        <span>أصناف بدفعات متعددة بتكاليف مختلفة (ستُحفظ كل دفعة بطبقة FIFO مستقلة):</span>
                      </p>
                      {validation.multiCostProducts.map(m => (
                        <p key={m.productId} className="text-slate-600 dark:text-slate-300">
                          • {m.productName}: التكاليف المسجلة ({m.costs.join(' ، ')})
                        </p>
                      ))}
                    </div>
                  )}

                  {validation.valid && (
                    <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300 text-sm flex items-center gap-2">
                      <CheckCircle2 className="w-5 h-5 shrink-0" />
                      <span>جميع البنود مكتملة وجاهزة للاعتماد النهائي!</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between flex-wrap gap-3 pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setStep(2)}
                        className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm flex items-center gap-1.5"
                      >
                        <ChevronRight className="w-4 h-4" /> تعديل البنود
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintOrPdf(draft, false)}
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs flex items-center gap-1.5"
                      >
                        <Printer className="w-4 h-4" /> طباعة مسودة للمراجعة
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={!validation.valid}
                      onClick={() => setStep(4)}
                      className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold flex items-center gap-1.5"
                    >
                      <span>التالي: تأكيد الاعتماد</span>
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* الخطوة 4: الاعتماد النهائي */}
              {step === 4 && (
                <div className="max-w-2xl mx-auto space-y-5">
                  {/* tip25 (حكم المالك): التحذير جنب زر الاعتماد نفسه — مش في خطوة سابقة بس،
                      عشان اللي بيضغط الزر يشوف الأثر في اللحظة اللي بيقرر فيها. */}
                  {validation.warnings.length > 0 && (
                    <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 space-y-2" data-opening-warning="1">
                      <p className="font-bold text-sm text-amber-800 dark:text-amber-200 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4" />
                        <span>تنبيهات لا تمنع الاعتماد ({validation.warnings.length}):</span>
                      </p>
                      <ul className="space-y-1.5 text-xs text-amber-800 dark:text-amber-300">
                        {validation.warnings.slice(0, 10).map((w, i) => (
                          <li key={i}>• {w.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="p-6 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-4">
                    <h4 className="text-lg font-bold">ملخص الاعتماد النهائي للمخزون الافتتاحي</h4>
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div className="p-3 rounded-xl bg-surface border border-slate-200 dark:border-slate-700">
                        <span className="text-xs text-slate-500 block">رقم المستند</span>
                        <span className="font-bold font-mono">{draft.docNumber}</span>
                      </div>
                      <div className="p-3 rounded-xl bg-surface border border-slate-200 dark:border-slate-700">
                        <span className="text-xs text-slate-500 block">تاريخ الجرد</span>
                        <span className="font-bold">{draft.openingDate}</span>
                      </div>
                      <div className="p-3 rounded-xl bg-surface border border-slate-200 dark:border-slate-700">
                        <span className="text-xs text-slate-500 block">عدد البنود / إجمالي الكمية</span>
                        <span className="font-bold tabular-nums">{draftTotals.itemCount} بند — {draftTotals.totalQuantity} وحدة</span>
                        {validation.errors.length > 0 && (
                          <span className="block text-[11px] text-amber-700 dark:text-amber-400 mt-1">
                            فيه {validation.errors.length} سطر هيمنع الاعتماد — الرقم ده مش نهائي
                          </span>
                        )}
                      </div>
                      <div className="p-3 rounded-xl bg-surface border border-slate-200 dark:border-slate-700">
                        <span className="text-xs text-slate-500 block">
                          {draftTotals.unknownCostCount > 0 ? 'القيمة بالتكلفة المعروفة' : 'القيمة بالتكلفة'}
                        </span>
                        <span className="font-bold tabular-nums">
                          {!financialUnlocked
                            ? 'محمي بكلمة مرور'
                            : formatCurrency(draftTotals.totalValuedAmount, data.settings.currency)}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1 leading-relaxed">
                      <p>عند الضغط على زر الاعتماد سيقوم البرنامج بالآتي تلقائياً في عملية واحدة آمنة:</p>
                      <p>• إضافة الكميات المعتمدة إلى رصيد كل صنف في المخزون.</p>
                      <p>• إنشاء طبقات تكلفة FIFO منفصلة لكل دفعة لحساب أرباح المبيعات بدقة.</p>
                      <p>• تسجيل حركة مخزنية مرجعية بعنوان &quot;رصيد افتتاحي – بضاعة أول المدة&quot;.</p>
                      <p>• لن يتم إنشاء فاتورة شراء؛ والبضاعة المسجّلة باسم مندوب تُحسب دَينًا على المحل له في رصيده وكشفه.</p>
                    </div>

                    {hasPassword && (
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                          أدخل كلمة مرور الأرباح للتأكيد النهائي *
                        </label>
                        <input
                          type="password"
                          value={approvalPassword}
                          onChange={e => setApprovalPassword(e.target.value)}
                          placeholder="كلمة مرور الأرباح"
                          className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface text-sm outline-none focus:ring-2 focus:ring-secondary"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm flex items-center gap-1.5"
                    >
                      <ChevronRight className="w-4 h-4" /> رجوع للمراجعة
                    </button>
                    <button
                      type="button"
                      disabled={approving || !validation.valid}
                      onClick={handleApprove}
                      className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm flex items-center gap-2 shadow-lg"
                    >
                      <Check className="w-4 h-4" />
                      <span>{approving ? 'جارٍ الاعتماد والحفظ...' : 'اعتماد بضاعة أول المدة نهائياً'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── الشاشة 3: سجل المستند المعتمد + التقارير والتصدير ── */}
          {screen === 'approved' && approvedDoc && (
            <div className="space-y-5">
              {/* بطاقة الملخص المعتمد */}
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-5 flex items-center justify-between flex-wrap gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                    <h4 className="font-bold text-lg">تم تأسيس واعتماد بضاعة أول المدة</h4>
                    <span className="px-2.5 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 text-xs font-mono">
                      {approvedDoc.docNumber}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    تاريخ الجرد: {approvedDoc.openingDate} | القائم بالإدخال: {approvedDoc.createdBy || '—'} | المعتمد: {approvedDoc.approvedBy || '—'}
                    {approvedDoc.approvedAt ? ` (${formatDate(approvedDoc.approvedAt)})` : ''}
                  </p>
                </div>

                <div className="flex items-center flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => exportOpeningDocToExcel(approvedDoc, relatedAdjustments, !financialUnlocked)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => exportOpeningDocToCsv(approvedDoc, !financialUnlocked)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    <Download className="w-3.5 h-3.5" /> CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePrintOrPdf(approvedDoc, false)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    <Printer className="w-3.5 h-3.5" /> طباعة
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePrintOrPdf(approvedDoc, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    <FileText className="w-3.5 h-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setScreen('adjustment')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" /> تسوية / إضافة دفعة
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700">
                  <p className="text-xs text-slate-500">بنود المستند المعتمد</p>
                  <p className="text-xl font-bold tabular-nums mt-1">{approvedDoc.itemCount}</p>
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700">
                  <p className="text-xs text-slate-500">إجمالي الكميات التأسيسية</p>
                  <p className="text-xl font-bold text-emerald-600 tabular-nums mt-1">{approvedDoc.totalQuantity}</p>
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700" data-approved-value-card="1">
                  <p className="text-xs text-slate-500">
                    {approvedTotals && approvedTotals.unknownCostCount > 0
                      ? 'إجمالي قيمة بضاعة أول المدة المعروفة'
                      : 'إجمالي قيمة بضاعة أول المدة'}
                  </p>
                  <p className="text-lg font-bold tabular-nums mt-1">
                    {!financialUnlocked ? (
                      <button type="button" onClick={unlockFinancials} className="text-xs text-amber-600 underline">
                        أدخل كلمة المرور للعرض
                      </button>
                    ) : (
                      formatCurrency(approvedTotals ? approvedTotals.totalValuedAmount : 0, data.settings.currency)
                    )}
                  </p>
                  {approvedTotals &&
                    !(!financialUnlocked) &&
                    Math.abs(toAmount(approvedDoc.totalValuedAmount) - approvedTotals.totalValuedAmount) > 0.004 && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 leading-relaxed" data-approved-value-diff="1">
                        الإجمالي المخزَّن عند الاعتماد كان {formatCurrency(toAmount(approvedDoc.totalValuedAmount), data.settings.currency)}،
                        والإجمالي المحسوب من السطور {formatCurrency(approvedTotals.totalValuedAmount, data.settings.currency)}.
                        المخزَّن سجل تاريخي ما اتغيّرش، والمعروض هو المحسوب من السطور.
                      </p>
                    )}
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700">
                  <p className="text-xs text-slate-500">التسويات والدفعات اللاحقة</p>
                  <p className="text-xl font-bold tabular-nums mt-1">{relatedAdjustments.length}</p>
                </div>
              </div>

              {!financialUnlocked && (
                <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-900/20 flex items-center gap-2 flex-wrap">
                  <Lock className="w-4 h-4 text-amber-600" />
                  <span className="text-xs">أسعار التكلفة والإجمالي المالي محمية بكلمة مرور الأرباح:</span>
                  <input
                    type="password"
                    value={passwordInput}
                    onChange={e => setPasswordInput(e.target.value)}
                    placeholder="كلمة مرور الأرباح"
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-surface text-xs"
                  />
                  <button
                    type="button"
                    onClick={unlockFinancials}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium"
                  >
                    فتح
                  </button>
                </div>
              )}

              {/* تبويبات مراجعة المستند */}
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-2">
                {[
                  { id: 'items' as const, label: `تفاصيل الأصناف (${approvedDoc.items.length})` },
                  { id: 'adjustments' as const, label: `التسويات والدفعات اللاحقة (${relatedAdjustments.length})` },
                  { id: 'movements' as const, label: `حركات المخزون المرتبطة (${relatedMovements.length})` }
                ].map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setApprovedTab(tab.id)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold ${
                      approvedTab === tab.id
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {approvedTab === 'items' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                      <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                      <input
                        value={approvedSearch}
                        onChange={e => setApprovedSearch(e.target.value)}
                        placeholder="بحث بالصنف أو الشركة أو المندوب..."
                        className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-xs outline-none"
                      />
                    </div>
                    <select
                      value={approvedCompanyFilter}
                      onChange={e => setApprovedCompanyFilter(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface text-xs"
                    >
                      <option value="all">كل الشركات</option>
                      {approvedCompanyOptions.map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-x-auto max-h-[38vh]">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                        <tr>
                          <th className="p-3 text-right">#</th>
                          <th className="p-3 text-right">الصنف</th>
                          <th className="p-3 text-right">الكمية الافتتاحية</th>
                          <th className="p-3 text-right">التكلفة</th>
                          <th className="p-3 text-right">الإجمالي</th>
                          <th className="p-3 text-right">الشركة</th>
                          <th className="p-3 text-right">المندوب</th>
                          <th className="p-3 text-right">ملاحظات</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredApprovedItems.map((it, idx) => (
                          <tr key={it.id} className="border-t border-slate-100 dark:border-slate-700">
                            <td className="p-3 text-slate-400 tabular-nums">{idx + 1}</td>
                            <td className="p-3 font-medium">{it.productName}</td>
                            <td className="p-3 font-bold tabular-nums">{it.quantity} {it.unit}</td>
                            <td className="p-3 tabular-nums">
                              {!financialUnlocked
                                ? 'محمي'
                                : (openingLineValue(it).value == null ? 'غير معروفة' : formatCurrency(roundMoney(openingLineValue(it).value as number), data.settings.currency))}
                            </td>
                            <td className="p-3 font-bold tabular-nums">
                              {!financialUnlocked
                                ? 'محمي'
                                : (openingLineValue(it).value == null ? 'غير معروفة' : formatCurrency(roundMoney(it.quantity * (openingLineValue(it).value as number)), data.settings.currency))}
                            </td>
                            <td className="p-3">{it.supplierCompany || 'غير محدد'}</td>
                            <td className="p-3">{it.representativeName || 'غير محدد'}</td>
                            <td className="p-3 text-slate-500">
                              {[it.batchNumber ? `تشغيلة: ${it.batchNumber}` : '', it.expiryDate ? `صلاحية: ${it.expiryDate}` : '', it.notes].filter(Boolean).join(' | ') || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {approvedTab === 'adjustments' && (
                <div className="space-y-3">
                  {relatedAdjustments.length === 0 ? (
                    <p className="text-sm text-slate-500 py-8 text-center">لم تُسجّل أي تسويات أو دفعات إضافية بعد الاعتماد.</p>
                  ) : (
                    relatedAdjustments.map(adj => (
                      <div key={adj.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="font-bold">
                            {adj.adjustmentType === 'extra_batch' ? 'إضافة دفعة افتتاحية لاحقة' : 'تسوية فرق جرد'} — {adj.date}
                          </span>
                          <span className="text-slate-500">القائم بالتعديل: {adj.adjustedBy}</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">السبب: {adj.reason}</p>
                        <div className="space-y-1">
                          {adj.items.map((line, i) => (
                            <p key={i} className="tabular-nums text-slate-500 dark:text-slate-400">
                              • {line.productName}: من {line.previousStock} ← إلى {line.newStock} (الفرق: {line.deltaQuantity > 0 ? '+' : ''}{line.deltaQuantity})
                            </p>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {approvedTab === 'movements' && (
                <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-x-auto max-h-[38vh]">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                      <tr>
                        <th className="p-3 text-right">الصنف</th>
                        <th className="p-3 text-right">النوع</th>
                        <th className="p-3 text-right">الكمية</th>
                        <th className="p-3 text-right">التاريخ</th>
                        <th className="p-3 text-right">التفاصيل</th>
                      </tr>
                    </thead>
                    <tbody>
                      {relatedMovements.map(m => (
                        <tr key={m.id} className="border-t border-slate-100 dark:border-slate-700">
                          <td className="p-3 font-medium">{m.productName}</td>
                          <td className="p-3">{m.type === 'in' ? 'رصيد افتتاحي' : 'تسوية'}</td>
                          <td className="p-3 font-bold tabular-nums">{m.quantity}</td>
                          <td className="p-3">{m.date}</td>
                          <td className="p-3 text-slate-500">{m.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ── الشاشة 4: تسوية فرق جرد / إضافة دفعة افتتاحية لاحقة ── */}
          {screen === 'adjustment' && approvedDoc && (
            <div className="max-w-4xl mx-auto space-y-5">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setScreen('approved')}
                  className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-emerald-600"
                >
                  <ArrowRight className="w-4 h-4" /> العودة لسجل بضاعة أول المدة
                </button>
                <span className="text-xs font-mono text-slate-400">مرجع المستند: {approvedDoc.docNumber}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setAdjType('extra_batch')}
                  className={`p-4 rounded-xl border text-right ${
                    adjType === 'extra_batch'
                      ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-900/20'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <p className="font-bold text-sm">إضافة دفعة افتتاحية منسية</p>
                  <p className="text-xs text-slate-500 mt-0.5">إضافة أصناف أو كميات لم تدخل في الجرد الأول بتكلفتها</p>
                </button>
                <button
                  type="button"
                  onClick={() => setAdjType('reconciliation')}
                  className={`p-4 rounded-xl border text-right ${
                    adjType === 'reconciliation'
                      ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-900/20'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <p className="font-bold text-sm">تسوية فرق جرد (مطابقة الرصيد الفعلي)</p>
                  <p className="text-xs text-slate-500 mt-0.5">تصحيح زيادة أو عجز بين الرصيد الدفتري والفعلي</p>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">التاريخ</label>
                  <input
                    type="date" lang="ar-EG"
                    value={adjDate}
                    onChange={e => setAdjDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">القائم بالتعديل</label>
                  <input
                    value={adjBy}
                    onChange={e => setAdjBy(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">السبب (إلزامي) *</label>
                  <input
                    value={adjReason}
                    onChange={e => setAdjReason(e.target.value)}
                    placeholder="مثال: جرد رف إضافي / تصحيح خطأ عد"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                  />
                </div>
              </div>

              {/* إضافة بند للتسوية */}
              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
                <p className="text-xs font-bold">اختر الصنف ومعاينة قبل وبعد التعديل</p>
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                  <div className="md:col-span-5">
                    <SearchSelect
                      value={adjProdId}
                      display={adjProdQuery}
                      options={productOptions}
                      placeholder="ابحث عن الصنف..."
                      onQueryChange={q => {
                        setAdjProdQuery(q);
                        setAdjProdId('');
                      }}
                      onPick={(id, label) => {
                        const prod = data.products.find(x => x.id === id);
                        setAdjProdId(id);
                        setAdjProdQuery(label);
                        setAdjActualPhysicalStock(prod?.currentStock || 0);
                        setAdjUnitCost(prod?.purchasePrice != null ? String(prod.purchasePrice) : '');
                        setAdjCostValue(prod?.purchasePrice ?? 0);
                      }}
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] text-slate-500 mb-1">
                      {adjType === 'extra_batch' ? 'الكمية المضافة (+)' : 'الرصيد الفعلي الصحيح'}
                    </label>
                    <NumberInput
                      decimals={4}
                      min={0}
                      value={adjType === 'extra_batch' ? adjInputQty : adjActualPhysicalStock}
                      onChange={v =>
                        adjType === 'extra_batch'
                          ? setAdjInputQty(v)
                          : setAdjActualPhysicalStock(v)
                      }
                      onRawText={setAdjQtyRaw}
                      fieldLabel={adjType === 'extra_batch' ? 'الكمية المضافة في التسوية' : 'الرصيد الفعلي الصحيح'}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm tabular-nums"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] text-slate-500 mb-1">التكلفة</label>
                    <NumberInput
                      decimals={4}
                      min={0}
                      value={adjCostValue}
                      onChange={setAdjCostValue}
                      onRawText={setAdjUnitCost}
                      disabled={adjCostUnknown}
                      fieldLabel="تكلفة التسوية"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm tabular-nums disabled:opacity-50"
                    />
                    <label className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                      <input
                        type="checkbox"
                        checked={adjCostUnknown}
                        onChange={e => setAdjCostUnknown(e.target.checked)}
                      />
                      التكلفة غير معروفة
                    </label>
                  </div>
                  <div className="md:col-span-2">
                    <button
                      type="button"
                      onClick={handleAddAdjLine}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                    >
                      إدراج
                    </button>
                  </div>
                </div>

                {selectedAdjProduct && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs flex items-center gap-6 flex-wrap tabular-nums">
                    <span>الرصيد الحالي: <strong>{selectedAdjProduct.currentStock}</strong></span>
                    <span>الفرق: <strong className={computedAdjDelta >= 0 ? 'text-emerald-600' : 'text-red-600'}>{computedAdjDelta > 0 ? `+${computedAdjDelta}` : computedAdjDelta}</strong></span>
                    <span>الرصيد بعد التسوية: <strong>{roundQty((selectedAdjProduct.currentStock || 0) + computedAdjDelta)}</strong></span>
                  </div>
                )}

                {adjLines.length > 0 && (
                  <table className="w-full text-xs border-t border-slate-200 dark:border-slate-700 mt-2">
                    <thead className="bg-slate-50 dark:bg-slate-800">
                      <tr>
                        <th className="p-2 text-right">الصنف</th>
                        <th className="p-2 text-right">الرصيد السابق</th>
                        <th className="p-2 text-right">الفرق</th>
                        <th className="p-2 text-right">الرصيد الجديد</th>
                        <th className="p-2 text-right">التكلفة</th>
                        <th className="p-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {adjLines.map((l, idx) => (
                        <tr key={idx} className="border-t border-slate-100 dark:border-slate-700">
                          <td className="p-2 font-medium">{l.productName}</td>
                          <td className="p-2 tabular-nums">{l.previousStock}</td>
                          <td className={`p-2 font-bold tabular-nums ${l.deltaQuantity >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                            {l.deltaQuantity > 0 ? `+${l.deltaQuantity}` : l.deltaQuantity}
                          </td>
                          <td className="p-2 font-bold tabular-nums">{l.newStock}</td>
                          <td className="p-2 tabular-nums">{l.unitCost}</td>
                          <td className="p-2">
                            <button
                              type="button"
                              onClick={() => setAdjLines(prev => prev.filter((_, j) => j !== idx))}
                              className="text-danger text-xs"
                            >
                              حذف
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {hasPassword && (
                <div>
                  <label className="block text-xs text-slate-500 mb-1">كلمة مرور الأرباح للتأكيد *</label>
                  <input
                    type="password"
                    value={adjPassword}
                    onChange={e => setAdjPassword(e.target.value)}
                    placeholder="كلمة مرور الأرباح"
                    className="w-full max-w-xs px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setScreen('approved')}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={adjSubmitting || adjLines.length === 0}
                  onClick={handleSubmitAdjustment}
                  className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm"
                >
                  {adjSubmitting ? 'جارٍ الحفظ...' : 'تأكيد وتنفيذ التسوية'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
