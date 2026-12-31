import { useWriteForm } from '../lib/useWriteForm';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { damagedInvoicesNotice, damagedReturnsNotice } from '../lib/arabicCount';
import { useState, useMemo, useRef, useEffect } from 'react';
import { Lock, KeyRound, Search, X } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { formatCurrency, formatDate, includesArabic } from '../lib/utils';
import { profitCards, customerRowProfit } from '../lib/profitCards';
import { getInvoiceCost, getReturnCost, getProfitSummary, getCustomerProfitRows, getDamagedDocumentsValue, isLineCostUnknown, isLineCostEstimated, hasUnknownCostPart, invoiceHasUnreadableAmount, returnHasUnreadableAmount, documentTotalMismatches, documentMismatchNoteText } from '../lib/accounting';
import { totalExpenses } from '../lib/expenses';
import { toAmount, moneyCellText } from '../lib/amounts';
import { unreadableFieldLabel } from '../lib/moneyMarks';
import { appAlert } from '../lib/dialogs';
import { createIdleLock, PROFIT_IDLE_TICK_MS } from '../lib/idleLock';
import { isInvertedPeriod, INVERTED_PERIOD_MESSAGE } from '../lib/periodRange';
import { liveReturns } from '../lib/returnCancel';
import { validateNewProfitPassword } from '../lib/profitPassword';
import { RecoveryCodeReveal, ForgotProfitPassword } from '../components/ProfitRecovery';

/**
 * حكم قائمة بحث العميل: نفس حكم خلية الجدول — عميل عنده بند تكلفته غير معروفة ما بيتعرضش
 * برقم صافي كأن كل حاجة معروفة. القائمة بتقول «غير معروف» وبتعدّ البنود، والخلية بتقول نفس الحكاية.
 */
/**
 * tip30-مب-د: ربح كل مرتجع مربوط بفاتورة، مجمّعاً بالفاتورة.
 * مرتجع تكلفته غير معروفة **ما يدخلش أي رقم** (كان `total - 0` = إجمالي المرتجع يتخصم من ربح
 * الفاتورة، فيطلع رقم غلط على الشاشة). بيترجع في `unknownRows` باسمه ومبلغه ليُعرض سطر منفصل
 * تحت الجدول، و`map` يفضل مجموع المرتجعات المعروفة بس — فالخانة تفضل رقم ومطابقة البطاقة تفضل قايمة.
 */
/**
 * tip30-مب-هـ: علامة «غير معروف» على صف الفاتورة لازم تشمل **كل** سبب بيخلي ربح الصف غير معروف،
 * مش البنود بس. المرتجع المرتبط المجهول بيستبعد من رقم الربح (فمافيش رقم يتخصم)، فلو الصف
 * فضل يقرأ ربحاً كامل والبطاقة وصف العميل بيقولوا «غير معروف»، الشاشة بتناقض نفسها.
 * صف ربحي بيعتمد على تكلفة مجهولة يقرأ «غير معروف» ويتعدّ ويتسمّى — مش رقم.
 */
export function invoiceRowShowsUnknown(input: { unknownLines: number; unreadableAmount: boolean; linkedUnknownReturns: number; dataDamaged?: boolean; estimatedLines?: number }): boolean {
  // tip31: فاتورة `dataDamaged` بلا بنود تكلفتها غير معروفة — نفس المدخل اللي خلية التكلفة
  // بتستخدمه. من غيره الصف يقول «التكلفة غير معروفة» والربح 400.00 · 100% في نفس السطر.
  // M-75: السطر المقدَّر كمان بيمنع رقم مؤكد — التقدير مش تأكيد.
  return (input.unknownLines || 0) > 0 || (input.estimatedLines || 0) > 0 || input.unreadableAmount === true || (input.linkedUnknownReturns || 0) > 0 || input.dataDamaged === true;
}

/** سبب «غير معروف» تحت رقم الربح — كل سبب باسمه، عشان الصف ما يخالفش البانل اللي تحته. */
export function invoiceRowUnknownReason(input: { unknownLines: number; unreadableAmount: boolean; linkedUnknownReturns: number; dataDamaged?: boolean; estimatedLines?: number }): string {
  // tip30-كتّاب-صامتون (٣): كان بيرجع بدري على `unreadableAmount`، ففاتورة مبلغها غير مقروء
  // **وعندها** مرتجع مرتبط مجهول بتسمّي الأول وتسكت عن التاني — تحذير بيسمّي واحدة من اتنين.
  const parts: string[] = [];
  if (input.unreadableAmount) parts.push('مبلغ الفاتورة غير مقروء — مستبعدة من الأرباح');
  if (input.dataDamaged === true) parts.push('مستند بنوده لا تُقرأ — تكلفته غير معروفة');
  if ((input.unknownLines || 0) > 0) parts.push(`${input.unknownLines} بند تكلفته غير معروفة`);
  if ((input.estimatedLines || 0) > 0) parts.push(`${input.estimatedLines} بند بتكلفة مقدَّرة (مش مؤكدة)`);
  if ((input.linkedUnknownReturns || 0) > 0) parts.push(`${input.linkedUnknownReturns} مرتجع مرتبط تكلفته غير معروفة`);
  return parts.join(' + ');
}

export function returnProfitByInvoice(
  returns: { id?: string; invoiceId?: string; customerId?: string; customerName?: string; date?: string; total?: any; items?: any[]; totalCost?: any; costUnknown?: boolean }[],
  products: any[]
): { map: Record<string, number>; unknownByInvoiceId: Record<string, number>; unknownRows: { id: string; label: string; amount: number; amountText?: string }[] } {
  const map: Record<string, number> = {};
  const unknownByInvoiceId: Record<string, number> = {};
  const unknownRows: { id: string; label: string; amount: number; amountText?: string }[] = [];
  // «المرتجع الملغي»: الملغي ما بيقلّلش ربح فاتورته ولا بيتسمّى كمرتجع مجهول التكلفة.
  for (const r of liveReturns(returns)) {
    if (!r.invoiceId) continue;
    const detail = getReturnCost(r as any, products);
    // tip31-شرط٢: مرتجع **إجماليه** غير مقروء كان بيدخل الصف كأنه صفر إيراد، فتتكسب تكلفته
    // بالعكس (٩٠٠ − ٢٠٠ − (−٢٠٠) = ٩٠٠ = المبيعات، ونسبة ١٠٠٪). القاعدة: إيراد مجهول ما
    // يتحسبش صفراً ولا تتكسب تكلفته. الحكم هنا واحد مع البطاقة: الصف يبقى «غير معروف».
    if (returnHasUnreadableAmount(r as any) || detail.unknown) {
      unknownByInvoiceId[r.invoiceId] = (unknownByInvoiceId[r.invoiceId] || 0) + 1;
      // شرط ٢: السطر بيسجّل **النص المخزَّن** مش `toAmount` — السطر اللي فوقه بيوعد إنه ما حسبش
      // صفراً، فما ينفعش يطبع `0.00` في نفس السطر.
      unknownRows.push({
        id: String(r.id || ''),
        label: `مرتجع${r.customerName ? ' — ' + r.customerName : ''}${r.date ? ' — ' + formatDate(r.date) : ''}`,
        amount: toAmount(r.total),
        amountText: moneyCellText(r.total)
      });
      continue;
    }
    // A1: مرتجع مختلط — ربح الجزء المعروف بس، والمجهول يتسمّى على الصف.
    const rProfit = (toAmount(r.total) - (detail.unknownAmount || 0)) - detail.cost;
    map[r.invoiceId] = (map[r.invoiceId] || 0) + rProfit;
    if ((detail.unknownAmount || 0) > 0.004) {
      unknownByInvoiceId[r.invoiceId] = (unknownByInvoiceId[r.invoiceId] || 0) + 1;
      unknownRows.push({
        id: String(r.id || ''),
        label: `مرتجع${r.customerName ? ' — ' + r.customerName : ''}${r.date ? ' — ' + formatDate(r.date) : ''} (جزء منه مجهول التكلفة)`,
        amount: detail.unknownAmount,
        amountText: formatCurrency(detail.unknownAmount)
      });
    }
  }
  return { map, unknownByInvoiceId, unknownRows };
}

/**
 * AG-P2-M75: بنود الصف اللي **مش مؤكدة** — المجهولة والمقدَّرة. الصف بيدخل قراره بيهم الاتنين،
 * وإلا عميل كل مبيعاته بتكلفة مقدَّرة يطلع رقم مؤكد مش مؤكد.
 */
function rowNotConfirmed(row: { unknownCostLines?: number; estimatedCostLines?: number }): number {
  return (Number(row?.unknownCostLines) || 0) + (Number(row?.estimatedCostLines) || 0);
}

export function customerSuggestionValue(row: { knownProfit: number; unknownCostLines: number; estimatedCostLines?: number }): {
  kind: 'unknown' | 'known';
  value: number;
  unknownLines: number;
} {
  // AG-P2-M75: التقدير مش مؤكد — بيدخل قرار القائمة زي المجهول.
  const unknownLines = (Number(row?.unknownCostLines) || 0) + (Number(row?.estimatedCostLines) || 0);
  if (unknownLines > 0) return { kind: 'unknown', value: Number(row?.knownProfit) || 0, unknownLines };
  return { kind: 'known', value: Number(row?.knownProfit) || 0, unknownLines: 0 };
}

export default function Profits() {
  const submitWrite = useWriteForm();
  const { data, verifyProfitPassword, setProfitPassword, regenerateProfitRecoveryCode } = useApp();
  const [recoveryReveal, setRecoveryReveal] = useState('');
  const [unlocked, setUnlocked] = useState(false);

  // AGP-156: قفل الخمول. الشاشة كانت بتقفل عند الخروج بس — محل يسيب الجهاز على صفحة الأرباح
  // يفضل مكشوف. القفل بعد ٥ دقايق بلا نشاط، والعدّاد بيرجع من أوله مع أي نشاط.
  useEffect(() => {
    if (!unlocked) return undefined;
    const lock = createIdleLock({
      onLock: () => {
        setUnlocked(false);
        setPassword('');
        setShowChange(false);
        appAlert('صفحة الأرباح اتقفلت لعدم النشاط — ادخل بكلمة المرور تاني.');
      }
    });
    const onActivity = () => lock.noteActivity();
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll', 'mousemove'];
    for (const name of events) window.addEventListener(name, onActivity, true);
    const timer = setInterval(() => lock.tick(), PROFIT_IDLE_TICK_MS);
    return () => {
      clearInterval(timer);
      for (const name of events) window.removeEventListener(name, onActivity, true);
    };
  }, [unlocked]);
  const [password, setPassword] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [customerQuery, setCustomerQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  // قرار المالك (١٤ ديسمبر): مفيش كلمة سر افتراضية. أول فتح = تعيين إجباري بكلمة يختارها المحل.
  // `hasProfitPassword` بترجع false لو مفيش كلمة مخزَّنة أو المخزَّنة هي الافتراضي القديم (ترحيل).
  // ١٥ ديسمبر: صفحة الأرباح كانت بتقرا `hasProfitPassword` لوحدها، و`Reports` بتقبل الاتنين
  // (`hasProfitPassword || profitPassword`) — صفحتين لنفس السر بيقروا حقلين مختلفين = باب خلفي
  // محتمل بعد أي تغيير في التخزين. المصدر بقى واحد: نفس التعبير في الاتنين.
  const hasProfitPasswordStored = !!(data.settings.hasProfitPassword || String((data.settings as any).profitPassword || '').trim());
  const needsSetup = !hasProfitPasswordStored;
  const [setupPass, setSetupPass] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');

  // تغيير كلمة المرور
  const [showChange, setShowChange] = useState(false);
  const [oldPass, setOldPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newConfirm, setNewConfirm] = useState('');
  useUnsavedWork(Boolean(setupPass || setupConfirm || oldPass || newPass || newConfirm));

  const handleSetup = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('handleSetup', async (write) => {
    const setupCheck = validateNewProfitPassword(setupPass, setupConfirm);
    if (!setupCheck.ok) {
      appAlert(setupCheck.message || 'كلمة المرور غير صالحة');
      return;
    }
    const res = await write(() => setProfitPassword('', setupPass));
    if (!res.success) {
      appAlert(res.error || 'تعذّر حفظ كلمة المرور');
      return;
    }
    if ((res as any).recoveryCode) setRecoveryReveal(String((res as any).recoveryCode));
    setUnlocked(true);
    setSetupPass('');
    setSetupConfirm('');
  });
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const authRes = await verifyProfitPassword(password);
    if (authRes.valid) {
      setUnlocked(true);
      setPassword('');
    } else {
      appAlert('كلمة المرور غير صحيحة');
    }
  };

  const handleChangePassword = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('handleChangePassword', async (write) => {
    const changeCheck = validateNewProfitPassword(newPass, newConfirm);
    if (!changeCheck.ok) {
      appAlert(changeCheck.message || 'كلمة المرور غير صالحة');
      return;
    }
    const res = await write(() => setProfitPassword(oldPass, newPass));
    if (!res.success) {
      appAlert(res.error || 'كلمة المرور الحالية غير صحيحة');
      return;
    }
    if ((res as any).recoveryCode) setRecoveryReveal(String((res as any).recoveryCode));
    else appAlert('تم تغيير كلمة المرور بنجاح');
    setShowChange(false);
    setOldPass('');
    setNewPass('');
    setNewConfirm('');
  });
  };

  // ١٢ ديسمبر (قارئ G): فلتر مقلوب ⇒ تنبيه، مش أصفار.
  const periodInverted = isInvertedPeriod(fromDate, toDate);
  const filteredInvoices = data.invoices.filter(inv => {
    if (fromDate && inv.date < fromDate) return false;
    if (toDate && inv.date > toDate) return false;
    return true;
  });
  const filteredReturns = data.returns.filter(r => (!fromDate || r.date >= fromDate) && (!toDate || r.date <= toDate));

  // AG-P1-15: الفاتورة التي لا تُقرأ بنودها لا تُحتسب في الأرباح ولا في التكلفة (بنودها صفر، فكانت
  // تظهر ربحاً كاملاً بلا تكلفة). تُستثنى ويُقال عددها بصراحة بدل أن تُحسب خطأً.
  const damagedInvoices = filteredInvoices.filter((inv: any) => inv && inv.dataDamaged === true);
  // tip30-٢: المبلغ من نفس قائمة المستندات المعروضة — مش من ملخص بيقرأ السليمة بس.
  const damagedDocumentValue = getDamagedDocumentsValue(damagedInvoices);
  const healthyInvoices = filteredInvoices.filter((inv: any) => !(inv && inv.dataDamaged === true));

  // قرار المالك (١٢ ديسمبر): **قائمة واحدة** لشاشة الأرباح وشاشة التقارير — كل فواتير الفترة،
  // والتالفة منها إيرادها **داخل** المبيعات (البيع حصل ومبلغها مخزَّن ومقروء) وتكلفتها هي المجهولة.
  // كان الملخص بياخد `healthyInvoices` فيطلع 1,000.00 هنا و1,500.00 في التقارير لنفس الفترة.
  const periodExpenses = totalExpenses(data.expenses || [], fromDate || undefined, toDate || undefined);
  const { sales, cost, discounts, returnsTotal, returnsCost, netProfit, knownNetProfit, expenses: expensesTotal, unknownCostLines, unknownCostSales, unknownCostReturns, estimatedCostLines, estimatedCostSales, zeroCostLines, zeroCostStamped, zeroCostUnstamped, zeroCostSales, zeroCostNames, damagedSales, damagedCount, damagedReturnCount, damagedReturnNumbers, damagedReturnValue, unreadableAmountCount, unreadableAmounts, unreadableExcludedInvoices, unreadableExcludedReturns, unreadableExcludedRecords, unreadableScope, knownNetSales, estimatedCostTotal, estimatedCostSalesValue, estimatedCostReturnsValue, measuredCost, measuredReturnsCost } = getProfitSummary(
    filteredInvoices,
    filteredReturns,
    data.products,
    periodExpenses.total
  );
  // المبيعات المعروفة التكلفة وحدها — مقام نسبة الربح. (M-75: المقدَّرة مش معروفة، فبتخرج كمان.)
  const knownSales = Math.max(0, knownNetSales ?? (sales - returnsTotal));
  // tip25 (حكم المالك): العدّ والمبلغ يغطيان نفس المجموعة. العدّ يشمل بنود البيع وبنود
  // المرتجع، فالبطاقة تذكر المبلغين معاً — وإلا قرأ المحل «1 بند … مبيعاتها 0.00» لبند
  // مرتجع قيمته 400.00، أي بند قيمته صفر. (الحقلان منفصلان في getProfitSummary.)
  const unknownCostAmountsText = [
    unknownCostSales > 0 ? `مبيعاتها ${formatCurrency(unknownCostSales)}` : '',
    unknownCostReturns > 0 ? `مرتجعاتها ${formatCurrency(unknownCostReturns)}` : ''
  ].filter(Boolean).join('، ');

  // ربح كل مرتجع (القيمة المُعادة مطروحاً منها تكلفتها) — يُستخدم لخصمه من ربح الفاتورة المرتبطة به.
  // tip30-مب-د: مرتجع تكلفته غير معروفة ما بيتحسبش `total - 0` (كان بيرجّع إجمالي المرتجع كأنه
  // ربح، فيتخصم من ربح الفاتورة ويطلع رقم غلط على الشاشة). بيتعدّ ويُسمّى، وربح الفاتورة يبقى مجهولاً.
  const returnProfitByInvoiceId = useMemo(
    () => returnProfitByInvoice(filteredReturns, data.products),
    [filteredReturns, data.products]
  );

  // tip30-١ (حكم المالك، 10 ديسمبر): صف العميل والبطاقة من دالة واحدة في accounting.ts — الصف مش
  // بيحسب تاني. قبل كده المرتجع المجهول إجماليه كان بيدخل الصف بصفر وتتكسب تكلفته، فيطلع ربح
  // العميل ٧٠٠٫٠٠ مقابل ٥٠٠٫٠٠ في البطاقة (الفرق = تكلفة المرتجع). المدخلات نفسها اللي البطاقة
  // بتقرأها (فواتير سليمة ومرتجعات الفترة)، ومجموع الصفوف بيساوي رقم البطاقة بالبناء.
  const customerProfitSummary = useMemo(
    () => getCustomerProfitRows(filteredInvoices, filteredReturns, data.products),
    [filteredInvoices, filteredReturns, data.products]
  );

  const customerPhoneById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of data.customers) {
      map[c.id] = c.phone || '';
    }
    return map;
  }, [data.customers]);

  const trimmedQuery = customerQuery.trim();

  const filteredCustomerProfit = useMemo(() => {
    if (!trimmedQuery) return customerProfitSummary;
    return customerProfitSummary.filter(c =>
      includesArabic(c.customerName, trimmedQuery) ||
      includesArabic(customerPhoneById[c.customerId], trimmedQuery)
    );
  }, [customerProfitSummary, customerPhoneById, trimmedQuery]);

  const filteredProfitInvoices = useMemo(() => {
    if (!trimmedQuery) return filteredInvoices;
    return filteredInvoices.filter(inv =>
      includesArabic(inv.customerName, trimmedQuery) ||
      includesArabic(customerPhoneById[inv.customerId], trimmedQuery) ||
      includesArabic(inv.number, trimmedQuery)
    );
  }, [filteredInvoices, customerPhoneById, trimmedQuery]);

  const customerSuggestions = useMemo(() => {
    if (!trimmedQuery) return [];
    return filteredCustomerProfit.slice(0, 6);
  }, [filteredCustomerProfit, trimmedQuery]);

  // إعداد أول مرة (قرار المالك ١٤ ديسمبر): تعيين **إجباري** بكلمة يختارها المحل + تأكيد.
  // مفيش كلمة افتراضية تفتح الصفحة، والتغيير بعد كده من جوّه الصفحة عن طريق «تغيير كلمة السر».
  if (recoveryReveal) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="w-full max-w-md">
          <RecoveryCodeReveal code={recoveryReveal} onDone={() => setRecoveryReveal('')} />
        </div>
      </div>
    );
  }

  if (needsSetup) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <form onSubmit={handleSetup} className="bg-surface rounded-2xl p-8 shadow-soft border border-slate-100 dark:border-slate-700 w-full max-w-md space-y-4">
          <div className="text-center">
            <KeyRound className="w-12 h-12 text-secondary mx-auto mb-3" />
            <h2 className="text-xl font-bold">تعيين كلمة مرور الأرباح</h2>
            <p className="text-sm text-slate-500 mt-2">أول فتح — عيّن كلمة مرور لحماية صفحة الأرباح (٤ أحرف على الأقل)</p>
          </div>
          <input type="password" value={setupPass} onChange={e => setSetupPass(e.target.value)}
            placeholder="كلمة المرور الجديدة" required
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
          <input type="password" value={setupConfirm} onChange={e => setSetupConfirm(e.target.value)}
            placeholder="تأكيد كلمة المرور" required
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
          <button type="submit" className="w-full bg-accent-bg text-white py-2.5 rounded-xl font-medium">حفظ</button>
        </form>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <form onSubmit={handleUnlock} className="bg-surface rounded-2xl p-8 shadow-soft border border-slate-100 dark:border-slate-700 w-full max-w-sm space-y-4">
          <div className="text-center">
            <Lock className="w-12 h-12 text-secondary mx-auto mb-3" />
            <h2 className="text-xl font-bold">صفحة الأرباح</h2>
            <p className="text-sm text-slate-500 mt-1">أدخل كلمة المرور للمتابعة</p>
          </div>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)}
            placeholder="كلمة المرور" required autoFocus
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
          <button type="submit" className="w-full bg-accent-bg text-white py-2.5 rounded-xl font-medium">دخول</button>
          <ForgotProfitPassword onRecovered={(code) => { if (code) setRecoveryReveal(code); setUnlocked(true); }} />
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {(data as any).invoiceItemsReady === false && <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-sm">جاري تحميل بنود الفواتير — أرقام الربح تكتمل بعد لحظات.</div>}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl font-bold">الأرباح</h2>
          <p className="text-sm text-slate-500">تكلفة FIFO من فواتير الشراء − المبيعات</p>
        </div>
        <button onClick={() => setShowChange(true)} className="text-sm px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800">
          تغيير كلمة السر
        </button>
      </div>

      <div className="flex flex-wrap gap-3 items-end">
        <div className="flex-1 min-w-[260px] max-w-md relative" ref={searchBoxRef}>
          <label className="text-xs text-slate-500 block mb-1">بحث ذكي عن عميل (في جدولَي العملاء والفواتير)</label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={customerQuery}
              onChange={e => { setCustomerQuery(e.target.value); setSearchFocused(true); }}
              onFocus={() => setSearchFocused(true)}
              placeholder="ابحث باسم العميل أو رقم الهاتف أو رقم الفاتورة..."
              autoComplete="off"
              className="w-full pr-9 pl-9 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary text-sm"
            />
            {customerQuery && (
              <button
                type="button"
                onClick={() => { setCustomerQuery(''); setSearchFocused(false); }}
                title="مسح البحث"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {searchFocused && trimmedQuery && customerSuggestions.length > 0 && (
            <div className="absolute top-full mt-1 w-full bg-surface border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-30 overflow-hidden max-h-60 overflow-y-auto">
              {customerSuggestions.map(c => (
                <button
                  key={c.customerId || c.customerName}
                  type="button"
                  onMouseDown={e => {
                    e.preventDefault();
                    setCustomerQuery(c.customerName);
                    setSearchFocused(false);
                  }}
                  className="w-full px-3.5 py-2 text-right text-sm hover:bg-slate-50 dark:hover:bg-slate-800 border-b border-slate-100 dark:border-slate-800 last:border-b-0 flex items-center justify-between gap-2"
                >
                  <span className="truncate">
                    <span className="font-medium">{c.customerName}</span>
                    {customerPhoneById[c.customerId] && (
                      <span className="text-xs text-slate-400 mr-2 font-mono">{customerPhoneById[c.customerId]}</span>
                    )}
                  </span>
                  {/* حكم المالك: قائمة البحث والخلية بيقولوا نفس الحكم — بند مجهول بيتسمّى
                      بعلامة وعدّاد، مش رقم صافي بيتحسب كأن كل حاجة معروفة. */}
                  {customerSuggestionValue(c).kind === 'unknown' ? (
                    <span className="text-xs font-bold shrink-0 text-amber-700 dark:text-amber-400 text-left" data-customer-suggestion-profit="unknown">
                      غير معروف
                      <span className="block text-[10px] font-normal text-slate-400">
                        {customerSuggestionValue(c).unknownLines} بند تكلفته غير معروفة
                      </span>
                    </span>
                  ) : (
                    <span className={`text-xs font-bold shrink-0 ${c.knownProfit >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`} data-customer-suggestion-profit="known">
                      {formatCurrency(customerSuggestionValue(c).value)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          <label className="text-xs text-slate-500 block mb-1">من تاريخ</label>
          <input type="date" lang="ar-EG" value={fromDate} onChange={e => setFromDate(e.target.value)}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
        </div>
        <div>
          <label className="text-xs text-slate-500 block mb-1">إلى تاريخ</label>
          <input type="date" lang="ar-EG" value={toDate} onChange={e => setToDate(e.target.value)}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
        </div>
        {(fromDate || toDate || customerQuery) && (
          <button onClick={() => { setFromDate(''); setToDate(''); setCustomerQuery(''); }} className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm">مسح الكل</button>
        )}
      </div>
      {periodInverted && (
        <div className="px-4 py-2 rounded-xl bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 text-xs font-medium">
          {INVERTED_PERIOD_MESSAGE}
        </div>
      )}

      {/* ⚠️ تصحيح (١١ ديسمبر، مقيس): كان مكتوب هنا «حكم المالك: الوسم بيقول نفس العدد ونفس السبب
          ونفس المبلغ اللي الورقة بتطبعه» — **والورقة ما بتطبعش كده.** كشف الحسابات في `Reports.tsx`
          (سطور ٤٢١-٤٣٠) بيطلّع ملاحظة استبعاد **للمبالغ غير المقروءة بس** (`salesScope.excludedRecords`
          من `invoiceHasUnreadableAmount`)، **والفاتورة التالفة (بنودها لا تُقرأ) مالهاش ملاحظة على الورق
          أصلاً**. يعني على الورق: صفر استبعاد مسمّى، وعلى الشاشة: «بنود لا تُقرأ: ١ — INV-6». الفرق
          مسجّل ومرفوع؛ والوسم هنا بيعرض اللي الشاشة بتعرفه بصدق، مش بيدّعي مطابقة مش موجودة. */}
      {damagedInvoices.length > 0 && (
        <div className="tint-amber bg-amber-50 dark:bg-amber-950/70 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 text-sm text-amber-900 dark:text-amber-200">
          {/* النص جوه <p> زي أخواته في نفس الصفحة: قاعدة .dark p بتفرض اللون الفاتح، ولو النص
              عقدة عارية كان هياخد لون الصبغة، فتبقى الصفحة فيها بلوكين كهرمانيين بلونين نص. */}
          <p className="leading-relaxed">
            {damagedInvoicesNotice(damagedInvoices.length)}
            <span className="block text-xs mt-1">
              إجماليها {formatCurrency(damagedDocumentValue)} — إيرادها وتكلفتها خارج الربح المعروف،
              والتكلفة مش محسوبة من بنود لا تُقرأ.
            </span>
          </p>
        </div>
      )}

      {/* ٤٢ (١١ ديسمبر): المرتجع التالف كان بيتعدّ في «بنود تكلفتها غير معروفة» وبيسكت عن قيمته —
          الشاشة كانت بتسمّي الفاتورة بس. نفس الوسم، بنفس العدد والمبلغ. */}
      {damagedReturnCount > 0 && (
        <div className="tint-amber bg-amber-50 dark:bg-amber-950/70 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 text-sm text-amber-900 dark:text-amber-200">
          <p className="leading-relaxed">
            {damagedReturnsNotice(damagedReturnCount)}
            <span className="block text-xs mt-1">
              إجماليها {formatCurrency(damagedReturnValue)} — قيمتها المعكوسة وتكلفتها خارج الربح المعروف،
              والتكلفة مش محسوبة من بنود لا تُقرأ.
              {damagedReturnNumbers.length > 0 && (
                <span className="block mt-0.5">المرتجعات: {damagedReturnNumbers.join(' · ')}</span>
              )}
            </span>
          </p>
        </div>
      )}

      {/* D2 (1.7.53): علم اختلاف الإجمالي على صفحة الأرباح كمان — الربح محسوب
          على المخزَّن، والفرق مسمّى هنا زي التقارير واللوحة والعملاء والكشف. */}
      {(() => {
        const mm = documentTotalMismatches({ invoices: filteredInvoices, returns: filteredReturns });
        return mm.length > 0 ? (
          <p className="text-xs text-amber-700 dark:text-amber-400" data-document-mismatch="profits">{documentMismatchNoteText(mm)}</p>
        ) : null;
      })()}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* ٠٨: التكلفة والربح بيقولا «غير معروف» لما مفيش ولا بند تكلفته معروفة — الصفر رقم
            معقول فالمحل ما بيشكّش فيه، والمقصود «مش عارف». الحكم كله في `profitCards`. */}
        {(() => {
          const cards = profitCards({
            sales,
            cost,
            knownSales,
            // البطاقة كانت بتعرض `netProfit` لما مفيش بنود مجهولة، و`knownNetProfit` لما فيه.
            // TX-04: `netProfit` بقى هو الربح المؤكد نفسه — مفيش اختيار بين رقمين هنا.
            knownNetProfit,
            // D4: بسط الهامش إجمالي قبل المصروفات (مثال الشيت 600/900=67%)،
            // والصافي بعدها (500) نسبته مسمّاة منفصلة في سطر الكرت.
            knownGrossProfit: Math.round((knownNetProfit + expensesTotal) * 100) / 100,
            expenses: expensesTotal,
            unknownCostLines,
            unknownCostSales,
            unknownCostReturns,
            // M-75: التقدير بيدخل قرار «الرقم مقاس ولا لأ» باسمه
            estimatedCostLines,
            estimatedCostSales,
            // tip33: العدّادات محسوبة خلاص فوق — توصيل مش حساب جديد.
            unreadableExcludedInvoices,
            unreadableExcludedReturns,
            unreadableFields: unreadableAmountCount,
          });
          const tone = (t: string, normal: string) =>
            t === 'unknown' ? 'text-amber-600 dark:text-amber-400' : t === 'partial' ? 'text-slate-700 dark:text-slate-200' : normal;
          return [
            {
              label: cards.sales.label, value: cards.sales.value,
              // tip31: أي رقم في الكارت مش داخل في الجدول، الملاحظة بتسمّيه. المستند التالف
              // إيراده خارج الربح المعروف، لكنه مطبوع في الجدول — فالكارت أقل من مجموع الصفوف
              // بفرقه، والملاحظة كانت بتقول «0 سجل مستبعد».
              note: damagedInvoices.length > 0
                ? [cards.sales.note, `منها ${damagedInvoices.map((i: any) => i.number || i.id).join(' · ')} — ${formatCurrency(damagedDocumentValue)} إيرادها داخل الإجمالي (البيع حصل ومبلغها مخزَّن)، وربحها غير معروف (بنودها لا تُقرأ)`].filter(Boolean).join(' — ')
                : cards.sales.note,
              color: tone(cards.sales.tone, 'text-green-600 dark:text-green-400')
            },
            // D6: المقاسة والتقديرية منفصلتان بالرقم على الكرت نفسه، مجموعهما الإجمالي.
            { label: cards.cost.label, value: cards.cost.value, note: [cards.cost.note, (estimatedCostSalesValue || 0) > 0 ? `مقاسة ${formatCurrency(measuredCost || 0)} · تقديرية ${formatCurrency(estimatedCostSalesValue || 0)} لسطور بيعت من غير طبقة` : ''].filter(Boolean).join(' — '), color: tone(cards.cost.tone, 'text-orange-600 dark:text-orange-400') },
            { label: 'الخصومات', value: formatCurrency(discounts), note: '', color: 'text-slate-600 dark:text-slate-300' },
            {
              label: 'قيمة المرتجعات',
              // tip33: مرتجع مبلغه غير مقروء بيخرج من الإجمالي — الرقم يبقى «متبقي معروف» بعلامة عليه.
              value: unreadableExcludedReturns > 0 ? formatCurrency(returnsTotal) + '+' : formatCurrency(returnsTotal),
              note: unreadableExcludedReturns > 0 ? `${unreadableExcludedReturns} مرتجع مبلغه غير مقروء — مش داخل` : '',
              color: unreadableExcludedReturns > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-red-500 dark:text-red-400'
            },
            {
              label: 'تكلفة المرتجعات (معكوسة)',
              // tip31: مرتجعات كلها مجهولة كانت بتطبع 0.00 بلا كلمة — نفس شكل كارت التكلفة
              // اللي جنبه بيقول «غير معروف». الصفر هنا مش رقم، هو «مش عارف».
              // صفر هنا معناه «مفيش تكلفة معروفة» لما فيه مرتجع مستبعد أو مجهول — مش رقم.
              value: returnsCost === 0 && unknownCostReturns > 0 ? 'غير معروف'
                : returnsCost === 0 && unreadableExcludedReturns > 0 ? 'غير معروف'
                : unreadableExcludedReturns > 0 ? formatCurrency(returnsCost) + '+' : formatCurrency(returnsCost),
              note: [
                unknownCostReturns > 0
                  ? `${formatCurrency(unknownCostReturns)} مرتجعات تكلفتها غير معروفة — مش داخلة في الرقم`
                  : '',
                // D6: تقديرية المرتجعات كانت مخفية جوه الإجمالي — مقاسة/تقديرية بالرقم.
                (estimatedCostReturnsValue || 0) > 0
                  ? `مقاسة ${formatCurrency(measuredReturnsCost || 0)} · تقديرية ${formatCurrency(estimatedCostReturnsValue || 0)}`
                  : ''
              ].filter(Boolean).join(' — '),
              color: returnsCost === 0 && (unknownCostReturns > 0 || unreadableExcludedReturns > 0) ? 'text-amber-600 dark:text-amber-400' : 'text-blue-600 dark:text-blue-400'
            },
            { label: 'المصروفات', value: formatCurrency(expensesTotal), note: periodExpenses.unreadable > 0 ? `${periodExpenses.unreadable} مبلغ غير مقروء مستبعد` : 'مخصومة من صافي الربح', color: 'text-rose-600 dark:text-rose-400' },
            { label: cards.profit.label, value: cards.profit.value, note: [cards.profit.note, 'بعد خصم المصروفات'].filter(Boolean).join(' — '), color: tone(cards.profit.tone, cards.profit.value !== 'غير معروف' && (unknownCostLines > 0 ? knownNetProfit : netProfit) >= 0 ? 'text-secondary' : 'text-red-500 dark:text-red-400') },
            { label: cards.ratio.label, value: cards.ratio.value, note: cards.ratio.note, color: tone(cards.ratio.tone, 'text-slate-700 dark:text-slate-200') }
          ];
        })().map((c, i) => (
          <div key={i} className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700">
            <p className="text-sm text-slate-500">{c.label}</p>
            <p className={`text-xl font-bold mt-1 ${c.color}`}>{c.value}</p>
            {c.note && <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1 leading-relaxed">{c.note}</p>}
          </div>
        ))}
      </div>

      {/* العدّاد بيتعرض لما يكون فيه **أي** استبعاد — مش لما يكون فيه مبلغ غير مقروء بس.
          كان الشرط `unreadableAmountCount > 0` لوحده: محل عنده فاتورة بنودها لا تُقرأ (ومفيش مبلغ غير
          مقروء) كان يشوف الكارت بيقول «خارج الإجمالي» **وبلا عدّاد ولا سبب تحته** — نفس التناقض اللي
          التودو بيوصفه، من الباب التاني. عرض بس: مفيش أي رقم اتغيّر. */}
      {(unreadableAmountCount > 0 || damagedInvoices.length > 0 || damagedReturnCount > 0) && (
        <div className="tint-amber bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-2xl p-4">
          <p className="text-amber-800 dark:text-amber-200 font-bold">
            {/* tip31: عدّادين مسمّيين جنب بعض، مجموعهم = اللي النطاق المعلَن بيقوله. عدّاد واحد
                بنطاق أوسع منه بيتعارض مع الكارت اللي بيسمّي INV-6 على نفس الشاشة. */}
            مستبعد بسبب مبلغ غير مقروء: {unreadableExcludedRecords} · ومستبعد بسبب بنود لا تُقرأ: {damagedInvoices.length + damagedReturnCount}
            {(damagedInvoices.length > 0 || damagedReturnCount > 0) ? ` (${[
              ...damagedInvoices.map((i: any) => `${i.number || i.id} — ${formatCurrency(i.total)}`),
              ...(damagedReturnNumbers || []).map((n: any) => `مرتجع ${n} — ${formatCurrency(damagedReturnValue)}`)
            ].join(' · ')})` : ''}
            {' '}— من المبيعات والأرباح كله (إيراده وتكلفته)، وفيه {unreadableAmountCount} حقل مبلغ لا يُقرأ
          </p>
          <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
            من ناحية المبلغ غير المقروء بس: {unreadableExcludedInvoices} فاتورة و{unreadableExcludedReturns} مرتجع خرجوا من الإجمالي، و{unreadableAmountCount} حقل هو الشغل المطلوب لتصحيحه (حقل مبلغ واحد = قرار واحد) — المستندات اللي بنودها لا تُقرأ محسوبة في العدّاد اللي فوق، مش هنا. النطاق: {unreadableScope}. لم يُحسب أي منها صفراً، ولم تُعدّ تكلفة سجل مستبعد على إيراد صفر.
          </p>
          <ul className="text-amber-700 dark:text-amber-400 text-xs mt-1 space-y-0.5">
            {(unreadableAmounts || []).map((u: any) => {
              const rec = u.table === 'invoices'
                ? (healthyInvoices.find((i: any) => String(i.id) === String(u.id)) as any)
                : u.table === 'returns'
                  ? (filteredReturns.find((r: any) => String(r.id) === String(u.id)) as any)
                  : undefined;
              const recordLabel = u.table === 'invoices'
                ? `فاتورة ${rec?.number || u.id}${rec?.customerName ? ' — ' + rec.customerName : ''}`
                : u.table === 'products'
                  ? `صنف ${(data.products.find((p: any) => String(p.id) === String(u.id)) as any)?.name || String(u.id).slice(0, 8)}`
                  : `مرتجع${rec?.customerName ? ' — ' + rec.customerName : ''} ${String(u.id).slice(0, 8)}`;
              return (
                <li key={u.table + u.id + u.field} data-unreadable-field={`${u.table}:${u.id}:${u.field}`}>
                  {recordLabel} — {unreadableFieldLabel(u.field)}: النص المخزَّن «{u.raw}»
                </li>
              );
            })}
          </ul>
          <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
            الأرقام فوق من السجلات المقروءة وحدها. صحّح المبلغ من شاشة تعديل الفاتورة ليعود السجل للأرباح.
          </p>
        </div>
      )}
      {unknownCostLines > 0 && (
        <div className="tint-amber rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 text-sm">
          <p className="font-bold text-amber-800 dark:text-amber-300">
            {unknownCostLines} بند بتكلفة غير معروفة{unknownCostAmountsText ? ' — ' + unknownCostAmountsText : ''}
          </p>
          <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
            الربح على هذه البنود غير معروف، ولا يُعرض ربحاً كاملاً. أدخل تكلفة الصنف (أو بضاعة أول المدة) ليُحسب.
          </p>
          {/* AG-P2-M70 (تقرير ١٢ ديسمبر): عدّاد الصفر — من نفس قوائم الربح، وبقارئ واحد.
              البند اللي تكلفته المخزَّنة صفر بيدخل الحساب كأنه ربح كامل لو حد قرا الصفر تكلفة؛
              هنا بيتسمّى بالعدد والاسم والمبلغ، ويعرف المحل إن الصفر مش رقم اتقاس. */}
          {zeroCostLines > 0 && (
            <p className="text-amber-700 dark:text-amber-400 text-xs mt-1" data-zero-cost-counter={zeroCostLines}>
              منها {zeroCostLines} بند تكلفته المخزَّنة صفر — مبيعاتها {formatCurrency(zeroCostSales)}
              {zeroCostNames.length > 0
                ? ` (${zeroCostNames.slice(0, 5).join(' · ')}${zeroCostNames.length > 5 ? ' …' : ''})`
                : ''}
              {zeroCostUnstamped > 0
                ? ` — منها ${zeroCostUnstamped} بلا وسم «غير معروفة»: صفر مخزَّن يقراه أي قارئ بسيط تكلفةً معروفة، فيطلع الربح كامل`
                : ''}
              .
            </p>
          )}
        </div>
      )}
      {/* AG-P2-M75: التقدير مش جهل — بيتسمّى باسمه ومعه مبيعاته، والربح المؤكد فوق مستبعده. */}
      {estimatedCostLines > 0 && (
        <div className="tint-amber rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 text-sm">
          <p className="font-bold text-amber-800 dark:text-amber-300" data-estimated-cost-counter={estimatedCostLines}>
            مقاس: {formatCurrency(measuredCost || 0)} تكلفة بيع مؤكدة و{formatCurrency(measuredReturnsCost || 0)} تكلفة مرتجعات مؤكدة — مقدَّر: {estimatedCostLines} بند بتكلفة مقدَّرة ({formatCurrency(estimatedCostTotal || 0)}: بيع {formatCurrency(estimatedCostSalesValue || 0)} ومرتجعات {formatCurrency(estimatedCostReturnsValue || 0)}) مبيعاتها {formatCurrency(estimatedCostSales)}
          </p>
          <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
            الكمية دي ملهاش فاتورة شراء مسجّلة، فاتقيّمت بسعر الشراء وقت البيع. الرقم ظاهر على الفاتورة،
            ومش داخل «الربح المؤكد» لحد ما تسجّل تكلفتها الحقيقية (فاتورة شراء أو بضاعة أول المدة).
          </p>
        </div>
      )}

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-x-auto">
        <div className="flex items-center justify-between p-4 pb-2 flex-wrap gap-2">
          <h3 className="font-bold">الربح حسب العميل — قبل مصروفات المحل (بعد خصم المرتجعات)</h3>
          <span className="text-xs text-slate-400">
            {trimmedQuery ? `${filteredCustomerProfit.length} من أصل ${customerProfitSummary.length} عميل` : `${customerProfitSummary.length} عميل`}
          </span>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-3">العميل</th>
              <th className="text-right p-3">المبيعات</th>
              <th className="text-right p-3">قيمة المرتجعات</th>
              <th className="text-right p-3">ربح العميل قبل مصروفات المحل</th>
            </tr>
          </thead>
          <tbody>
            {filteredCustomerProfit.length === 0 ? (
              <tr><td colSpan={4} className="p-8 text-center text-slate-400">{trimmedQuery ? `لا توجد نتائج للبحث "${trimmedQuery}"` : 'لا توجد بيانات في الفترة'}</td></tr>
            ) : filteredCustomerProfit.map(c => (
              <tr key={c.customerId || c.customerName} className="border-t border-slate-100 dark:border-slate-700">
                <td className="p-3">
                  <span>{c.customerName}</span>
                  {customerPhoneById[c.customerId] && (
                    <span className="block text-[11px] text-slate-400 font-mono">{customerPhoneById[c.customerId]}</span>
                  )}
                </td>
                <td className="p-3">{formatCurrency(c.sales)}</td>
                <td className={`p-3 ${c.returns > 0 ? 'text-red-500 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>
                  {/* «مفيش مرتجعات» = صفر مقاس، مش «مش معروف» — والكارت فوق بيقول 0.00. كان هنا «—»
                      فنفس المقياس بيطلع بشكلين على نفس الشاشة. */}
                  {c.returns > 0 ? formatCurrency(-c.returns) : formatCurrency(0)}
                  {/* tip30-١: المرتجع المجهول إجماليه خارج الصف كله، ومسمّى على صف عميله —
                      نفس وسم البطاقة، بدل ما يختفي أو يزوّد الربح بتكلفته. */}
                  {c.excludedUnreadableReturns > 0 && (
                    <span className="block text-[10px] text-amber-700 dark:text-amber-400" data-row-excluded-returns={c.excludedUnreadableReturns}>
                      {c.excludedUnreadableReturns} مرتجع مجهول الإجمالي — خارج الصف
                    </span>
                  )}
                </td>
                <td className="p-3">
                  {rowNotConfirmed(c) > 0 ? (
                    <>
                      {/* ٤٢ (١١ ديسمبر): الكارت فوق بيقول «الربح المؤكد 100.00» والصف كان بيقول
                          «غير معروف» لنفس العميل ونفس المبيعات — جوابين على شاشة واحدة. الحكم
                          بقى من دالة واحدة (`customerRowProfit`): مفيش بند معروف ⇒ «غير معروف»،
                          خليط ⇒ «الربح المؤكد X». */}
                      <span className={`font-bold ${customerRowProfit(c).kind === 'unknown' ? 'text-amber-700 dark:text-amber-400' : 'text-amber-700 dark:text-amber-400'}`}>
                        {customerRowProfit(c).text}
                      </span>
                      {/* الاسم اللي البند كان بيتنادى بيه في البناء المسلَّم («بند تكلفته غير معروفة»)
                          ما اتغيّرش في الدمج: الحارس `tip24` بيمسك الاسم ده. الزيادة الوحيدة إن
                          الصف بيقول كمان قد إيه مبيعات واقعة برّه. */}
                      <span className="block text-[10px] text-slate-400">
                        {c.unknownCostLines} بند تكلفته غير معروفة — مبيعاتها {formatCurrency(c.unknownCostSales)}
                        {c.estimatedCostLines > 0
                          ? ` · ${c.estimatedCostLines} بند بتكلفة مقدَّرة — مبيعاتها ${formatCurrency(c.estimatedCostSales)}`
                          : ''}
                      </span>
                    </>
                  ) : c.excludedUnreadableInvoices > 0 ? (
                    <>
                      <span className="font-bold text-amber-700 dark:text-amber-400">غير معروف</span>
                      <span className="block text-[10px] text-slate-400">
                        {c.excludedUnreadableInvoices} فاتورة مستبعدة — مبلغ غير مقروء
                      </span>
                    </>
                  ) : (
                    <span className={`font-bold ${c.knownProfit >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}>
                      {formatCurrency(c.knownProfit)}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-x-auto">
        <div className="flex items-center justify-between p-4 pb-2 flex-wrap gap-2">
          <h3 className="font-bold">الربح حسب الفاتورة</h3>
          <span className="text-xs text-slate-400">
            {trimmedQuery ? `${filteredProfitInvoices.length} من أصل ${filteredInvoices.length} فاتورة` : `${filteredInvoices.length} فاتورة`}
          </span>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-3">الفاتورة</th>
              <th className="text-right p-3">العميل</th>
              <th className="text-right p-3">التاريخ</th>
              <th className="text-right p-3">المبيعات</th>
              <th className="text-right p-3">التكلفة</th>
              <th className="text-right p-3">الربح</th>
              <th className="text-right p-3">نسبة الربح</th>
            </tr>
          </thead>
          <tbody>
            {filteredProfitInvoices.length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center text-slate-400">{trimmedQuery ? `لا توجد فواتير مطابقة للبحث "${trimmedQuery}"` : 'لا توجد فواتير في الفترة'}</td></tr>
            ) : filteredProfitInvoices.map(inv => {
              const invCost = getInvoiceCost(inv, data.products);
              const linkedReturnProfit = returnProfitByInvoiceId.map[inv.id] || 0;
              const linkedUnknownReturns = returnProfitByInvoiceId.unknownByInvoiceId[inv.id] || 0;
              // AG-P2 (tip24): نفس اختبار البند المجهول اللي البطاقة بتستخدمه — لا نسخة تانية من الشرط
              const unknownLines = (inv.items || []).filter((it: any) =>
                hasUnknownCostPart(it, 'sale')
              ).length;
              // AG-P2-M75: السطر المقدَّر بيمنع رقم مؤكد على الصف زي المجهول بالظبط
              const estimatedLines = (inv.items || []).filter((it: any) => isLineCostEstimated(it)).length;
              const unreadableAmount = invoiceHasUnreadableAmount(inv);
              const invProfit = (toAmount(inv.total) - invCost) - linkedReturnProfit;
              // المرتجع المجهول مش بيدخل رقم الربح، لكنه **بيحوّل الصف لـ«غير معروف»**: صف يقرأ
              // ربحاً كامل والبطاقة والعميل بيقولوا مجهول = تناقض على نفس الشاشة.
              const rowInput = { unknownLines, unreadableAmount, linkedUnknownReturns, dataDamaged: (inv as any).dataDamaged === true, estimatedLines };
              const unknown = invoiceRowShowsUnknown(rowInput);
              // تكلفة الفاتورة نفسها: بلا بند مجهول وبلا مبلغ غير مقروء ⇒ معروفة، ولو الربح مجهول
              const costUnknown = unknownLines > 0 || unreadableAmount || (inv as any).dataDamaged === true;
              return (
                <tr key={inv.id} className="border-t border-slate-100 dark:border-slate-700">
                  <td className="p-3 font-mono text-xs">{inv.number}</td>
                  <td className="p-3">{inv.customerName}</td>
                  <td className="p-3">{formatDate(inv.date)}</td>
                  <td className="p-3">{moneyCellText(inv.total)}</td>
                  <td className="p-3">
                    {/* شرط ٢ (١١ ديسمبر): «غير معروفة» على تكلفة معروفة بيعلّم المحل إنه ما يقدرش
                        يعتمد على الشاشة في حاجة هو عارفها. المرتجع المجهول بيجهّل **الربح**،
                        مش تكلفة الفاتورة — فالمعلومة المعروفة تفضل معروضة. */}
                    {costUnknown
                      ? <span className="text-amber-700 dark:text-amber-400">غير معروفة</span>
                      : formatCurrency(invCost)}
                  </td>
                  <td className="p-3">
                    {unknown ? (
                      <>
                        <span className="font-bold text-amber-700 dark:text-amber-400">غير معروف</span>
                        <span className="block text-[10px] text-slate-400">
                          {invoiceRowUnknownReason(rowInput)}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className={`font-bold ${invProfit >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}>
                          {formatCurrency(invProfit)}
                        </span>
                        {linkedReturnProfit !== 0 && (
                          <span className="block text-[10px] font-normal text-slate-400">(بعد خصم مرتجع بقيمة ربح {formatCurrency(linkedReturnProfit)})</span>
                        )}
                      </>
                    )}
                  </td>
                  {/* AG-P2-M4: فاتورة فيها بند بتكلفة غير معروفة لا تُعطي نسبة — «—» لا 100% */}
                  <td className="p-3 text-slate-600 dark:text-slate-300">
                    {unknown || !(toAmount(inv.total) > 0) ? '—' : Math.round((invProfit / toAmount(inv.total)) * 100) + '%'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {returnProfitByInvoiceId.unknownRows.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 p-3">
            <p className="text-amber-800 dark:text-amber-300 text-xs font-semibold">
              مرتجعات مرتبطة بفواتير وتكلفتها غير معروفة — مستبعدة من أرقام الربح أعلاه ولم تُحسب صفراً:
            </p>
            <ul className="mt-1 space-y-0.5">
              {returnProfitByInvoiceId.unknownRows.map(r => (
                <li key={r.id} className="text-amber-800 dark:text-amber-300 text-xs">
                  {r.label} — {r.amountText || 'الإجمالي غير مخزَّن'}
                </li>
              ))}
            </ul>
            <p className="text-amber-700 dark:text-amber-400 text-[11px] mt-1">
              القيمة متخزّنة على المرتجع؛ أول ما تتسجّل تكلفته يرجع يدخل في ربح الفاتورة.
            </p>
          </div>
        )}
      </div>

      {showChange && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setShowChange(false)}>
          <form onClick={e => e.stopPropagation()} onSubmit={handleChangePassword}
            className="bg-surface rounded-2xl p-6 w-full max-w-md shadow-xl space-y-4 border border-slate-200 dark:border-slate-600">
            <h3 className="text-lg font-bold">تغيير كلمة مرور الأرباح</h3>
            <input type="password" value={oldPass} onChange={e => setOldPass(e.target.value)}
              placeholder="كلمة المرور الحالية" required
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <input type="password" value={newPass} onChange={e => setNewPass(e.target.value)}
              placeholder="كلمة المرور الجديدة" required
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <input type="password" value={newConfirm} onChange={e => setNewConfirm(e.target.value)}
              placeholder="تأكيد كلمة المرور الجديدة" required
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <button type="button" className="w-full text-xs font-bold underline"
              onClick={async () => {
                const res = await regenerateProfitRecoveryCode(oldPass);
                if (!res?.success) { appAlert(res?.error || 'اكتب كلمة المرور الحالية أولاً'); return; }
                setShowChange(false); setOldPass('');
                if (res.recoveryCode) setRecoveryReveal(String(res.recoveryCode));
              }}>
              إعادة توليد كود الاسترداد (القديم يبطل فورًا)
            </button>
            <div className="flex gap-3">
              <button type="submit" className="flex-1 bg-accent-bg text-white py-2.5 rounded-xl font-medium">حفظ</button>
              <button type="button" onClick={() => setShowChange(false)} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl">إلغاء</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
