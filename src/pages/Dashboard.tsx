import { Users, UserCheck, Package, TrendingUp, Wallet, RotateCcw, AlertTriangle, FileText, Sparkles, ArrowLeft } from 'lucide-react';
import { liveReturns } from '../lib/returnCancel';
import { useApp } from '../store/AppContext';
import { formatCurrency, formatDate, todayLocalDate } from '../lib/utils';
import { sumAmounts } from '../lib/amounts';
import { getNetCollections, netCollectionsWarning, getCustomerBalance, getProfitSummary, collectCustomerUnreadableAmounts, sumMoneyRows, invoiceHasUnreadableAmount, returnHasUnreadableAmount, countInvoiceUnreadableFields, countReturnUnreadableFields, collectUnreadableAmounts, namedExclusionLines, getRepresentativeBalance } from '../lib/accounting';
import { totalExpenses } from '../lib/expenses';
import { cashKeptOf } from '../lib/returnCancel';
import { whyCustomerBalance } from '../lib/whyBalance';
import { Link } from 'react-router-dom';
import { SAVING_STOPPED_NOTICE, savingStopped } from '../lib/licenseUi';
import { moneyMarkNodes } from '../components/MoneyMarkList';
import { useEffect, useState } from 'react';
import { allMoneyMarks } from '../lib/moneyMarks';

export default function Dashboard() {
  const { data, resolveMoneyMark, trialDaysLeft } = useApp();

  // ص8: فشل النسخ التلقائي كان بيتكتب في اللوج وبس — المحل يمشي شهور بلا نسخة وهو مش دايري.
  // الحالة بتتخزَّن في إعداد النسخ (backup.cjs) والداشبورد بيقراها من نفس القناة اللي الإعدادات بتقراها.
  const [backupFailure, setBackupFailure] = useState<{ at: string; reason: string } | null>(null);
  const [neverBackedUp, setNeverBackedUp] = useState(false);
  useEffect(() => {
    let alive = true;
    try {
      const api = (window as any).electronAPI;
      if (!api?.backupConfigGet) return;
      Promise.resolve(api.backupConfigGet()).then((cfg: any) => {
        if (!alive || !cfg) return;
        if (cfg.lastBackupOk === false) setBackupFailure({ at: String(cfg.lastBackupAt || ''), reason: String(cfg.lastError || '') });
        // «مفيش نسخة ولا مرة» كانت سكوت كامل: محل بقاله شهور بيفتح البرنامج ومفيش نسخة ولا كلمة.
        // السكوت أسوأ من الفشل — الفشل على الأقل بيصرخ. حالة أولى، بلون أقل إلحاحاً.
        else if (cfg.lastBackupOk !== true && !cfg.lastBackupAt) setNeverBackedUp(true);
      }).catch(() => { /* الشاشة مش بتقع لو القناة مش موجودة */ });
    } catch { /* ignore */ }
    return () => { alive = false; };
  }, []);

  // AG-P2 (tip24): كل إجمالي فلوس على الشاشة يمرّ على قارئ واحد. السجل اللي فيه مبلغ غير مقروء
  // يُستبعد ويُعدّ (سجلات وحقول) ويُسمّى تحت البطاقات — مش reduce خام بيطلع «ليس رقمًا».
  const salesScope = sumMoneyRows(data.invoices, i => i.total, invoiceHasUnreadableAmount, countInvoiceUnreadableFields);
  // tip24: المستبعد بيتسمّى مش بيتعدّ — نفس الدالة اللي التقارير والكشف بيستخدموها.
  const salesExcludedNames = namedExclusionLines(
    salesScope.excluded, (inv) => `فاتورة ${inv.number || inv.id}`,
    (inv) => collectUnreadableAmounts([inv], [], {})
  );
  const totalCollections = getNetCollections(data.collections, data.returns);
  const returnsScope = sumMoneyRows(liveReturns(data.returns), r => r.total, returnHasUnreadableAmount, countReturnUnreadableFields);
  const returnsExcludedNames = namedExclusionLines(
    returnsScope.excluded, (ret) => `مرتجع ${ret.id}`,
    (ret) => collectUnreadableAmounts([], [ret], {})
  );
  const totalSales = salesScope.value;
  const totalReturns = returnsScope.value;
  // أرقام اليوم المحلي: نفس قارئ المبالغ، مفلترة بتاريخ المستند
  const todayKey = todayLocalDate();
  const todaySales = sumMoneyRows(
    (data.invoices || []).filter((i) => String(i.date || '').slice(0, 10) === todayKey),
    (i) => i.total, invoiceHasUnreadableAmount, countInvoiceUnreadableFields
  ).value;
  const todayCollectionsGross = sumAmounts(
    (data.collections || []).filter((c: { date?: string }) => String(c.date || '').slice(0, 10) === todayKey),
    (c: { amount?: unknown }) => c.amount
  );
  const todayRefunds = liveReturns(data.returns)
    .filter((r: any) => String(r.date || '').slice(0, 10) === todayKey)
    .reduce((x: number, r: any) => x + (Number(r.refundAmount) || 0), 0)
    + (data.returns || [])
      .filter((r: any) => String(r.cancelledAt || '').slice(0, 10) === todayKey)
      .reduce((x: number, r: any) => x + cashKeptOf(r), 0);
  const todayCollections = Math.round((todayCollectionsGross - todayRefunds) * 100) / 100;
  const expensesAll = totalExpenses(data.expenses || []);
  const profitAll = getProfitSummary(data.invoices, data.returns, data.products, expensesAll.total);
  // PC-111 (قرار ١٤ ديسمبر): الترتيب والوسم. السالب الأول (مش الأقل رقم عشوائياً)،
  // والصنف اللي رصيده أقل من صفر بيتوسم «رصيد سالب — محتاج جرد» لأنه مش «منخفض»، هو عجز.
  const lowStock = data.products
    .filter(p => Number(p.currentStock) <= Number(p.minStock))
    .sort((a, b) => Number(a.currentStock) - Number(b.currentStock));

  const cards = [
    { label: 'العملاء', value: data.customers.length, icon: Users, color: 'bg-blue-500' },
    { label: 'المندوبين', value: data.representatives.length, icon: UserCheck, color: 'bg-indigo-500' },
    { label: 'الأصناف', value: data.products.length, icon: Package, color: 'bg-emerald-500' },
    { label: 'إجمالي المبيعات', value: formatCurrency(totalSales), icon: TrendingUp, color: 'bg-green-600' },
    { label: 'صافي التحصيلات', value: formatCurrency(totalCollections), icon: Wallet, color: 'bg-teal-500', ...(netCollectionsWarning(totalCollections) ? { note: netCollectionsWarning(totalCollections) } : {}) },
    { label: 'إجمالي المرتجعات', value: formatCurrency(totalReturns), icon: RotateCcw, color: 'bg-orange-500' },
    { label: 'المصروفات', value: formatCurrency(expensesAll.total), icon: Wallet, color: 'bg-rose-500' },
    { label: 'صافي الربح بعد المصروفات', value: formatCurrency(profitAll.netProfit), icon: TrendingUp, color: 'bg-violet-600' }
  ];

  const recentInvoices = [...data.invoices].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);

  // AG-P2-F (د3): بطاقة المديونية — الرقم نفسه الذي في قائمة العملاء وكشف الحساب:
  // مجموع أرصدة العملاء الموجبة، ولكل عميل تفصيل «لماذا هذا الرقم؟» يجمع رصيده بالضبط.
  const debtorRows = data.customers
    .map(c => ({ customer: c, balance: getCustomerBalance(c, data) }))
    .filter(r => r.balance > 0)
    .sort((a, b) => b.balance - a.balance);
  const totalDebt = Math.round(debtorRows.reduce((s, r) => s + r.balance, 0) * 100) / 100;
  // M4: المستحق للمندوبين على المحل (يشمل بضاعة أول المدة باسمهم) من نفس دالة الرصيد.
  const repPayableRows = data.representatives
    .map(r => ({ rep: r, ...getRepresentativeBalance(r.id, data) }))
    .filter(r => r.balance > 0)
    .sort((a, b) => b.balance - a.balance);
  const totalRepPayables = Math.round(repPayableRows.reduce((s, r) => s + r.balance, 0) * 100) / 100;
  const repUnknownOpeningLines = repPayableRows.reduce((s, r) => s + r.unknownOpeningLines, 0);
  // AG-P2: الرصيد استبعد صفوفاً مبالغها غير مقروءة، فالبطاقة تقول كم استبعدت ونطاقها
  const debtUnreadable = data.customers.reduce((acc, c) => {
    const u = collectCustomerUnreadableAmounts(c, data);
    return {
      total: acc.total + u.total,
      invoices: acc.invoices + u.invoices,
      collections: acc.collections + u.collections,
      returns: acc.returns + u.returns
    };
  }, { total: 0, invoices: 0, collections: 0, returns: 0 });

  return (
    <div className="space-y-6">
      {/* عدّاد التجربة أعلى الشاشة الرئيسية بالنص المطلوب حرفياً، بينقص يومياً من trialDaysLeft. */}
      {!data.license?.activated && trialDaysLeft > 0 && (
        <div data-trial-countdown="1" className="text-center text-sm font-bold bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 rounded-2xl px-4 py-2">
          {`متبقي ${trialDaysLeft} يوم تجريبي`}
        </div>
      )}
      {(() => {
        const marks = allMoneyMarks(data);
        if (marks.length === 0) return null;
        return (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-2">
            <h3 className="font-bold text-amber-800 dark:text-amber-300">مبالغ تحتمل قراءتين ({marks.length})</h3>
            <span className="text-xs text-amber-700 dark:text-amber-400">اختر القيمة الصحيحة مرة واحدة ويختفي الوسم</span>
            {moneyMarkNodes(marks, resolveMoneyMark)}
          </div>
        );
      })()}

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 p-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="font-bold flex items-center gap-2"><Wallet className="w-4 h-4 text-red-500" /> المديونية</h3>
          <div className="text-sm text-slate-500">
            {debtorRows.length} عميل عليهم رصيد — الإجمالي <span className="font-bold text-red-500 dark:text-red-400 tabular-nums">{formatCurrency(totalDebt)}</span>
          </div>
        </div>
        {debtUnreadable.total > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-2">
            {debtUnreadable.total} مبلغ غير مقروء مستبعد من الإجمالي أعلاه (نطاقه: أرصدة العملاء — {debtUnreadable.invoices} فاتورة، {debtUnreadable.collections} تحصيل، {debtUnreadable.returns} مرتجع). لم يُحسب صفراً؛ صحّح المبلغ ليعود للرصيد.
          </p>
        )}
        {debtorRows.length === 0 ? (
          <p className="text-sm text-slate-400 mt-2">لا أحد عليه رصيد</p>
        ) : (
          <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-700">
            {debtorRows.slice(0, 8).map(r => {
              const why = whyCustomerBalance(r.customer, data);
              return (
                <div key={r.customer.id} className="py-1.5">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <Link to={`/customers/${r.customer.id}/statement`} className="font-medium text-secondary">{r.customer.name}</Link>
                    <span className="font-bold tabular-nums text-red-500 dark:text-red-400">{formatCurrency(r.balance)}</span>
                  </div>
                  <details className="text-[11px] text-slate-500">
                    <summary className="cursor-pointer">لماذا هذا الرقم؟</summary>
                    <div className="mt-1 pr-2 tabular-nums">
                      {why.lines.map(l => (
                        <div key={l.label} className="flex justify-between gap-2">
                          <span>{l.sign === '-' ? '− ' : '+ '}{l.label}</span>
                          <span>{formatCurrency(l.amount)}</span>
                        </div>
                      ))}
                      <div className="flex justify-between gap-2 font-bold text-slate-700 dark:text-slate-200">
                        <span>الرصيد</span><span>{formatCurrency(why.total)}</span>
                      </div>
                      <div className="text-[10px]">{why.formula}</div>
                    </div>
                  </details>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 p-4" data-rep-payables="1">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="font-bold flex items-center gap-2"><UserCheck className="w-4 h-4 text-orange-500" /> المستحق للمندوبين على المحل</h3>
          <div className="text-sm text-slate-500">
            {repPayableRows.length} مندوب لهم رصيد — الإجمالي <span className="font-bold text-orange-600 dark:text-orange-400 tabular-nums">{formatCurrency(totalRepPayables)}</span>
          </div>
        </div>
        {repUnknownOpeningLines > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-2">
            الرقم مش شامل {repUnknownOpeningLines} سطر بضاعة أول مدة بتكلفة غير معروفة.
          </p>
        )}
        {repPayableRows.length === 0 ? (
          <p className="text-sm text-slate-400 mt-2">لا مستحق لمندوب على المحل</p>
        ) : (
          <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-700">
            {repPayableRows.slice(0, 8).map(r => (
              <div key={r.rep.id} className="py-1.5 flex items-center justify-between gap-2 text-sm">
                <Link to={`/representatives/${r.rep.id}/statement`} className="font-medium text-secondary">{r.rep.name}</Link>
                <span className="font-bold tabular-nums text-orange-600 dark:text-orange-400">{formatCurrency(r.balance)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div>
        <h2 className="text-2xl font-bold text-slate-800 dark:text-white">لوحة التحكم</h2>
        {/* تدقيق مستقل (١.٧.٣٦): كان العنوان بيقول «نشاطك اليوم» والبطاقات بتحسب كل الفترة
            (مقيس: ١٧٠٠ بدل ١٥٧٠ لما فيه فاتورة قديمة). العنوان بقى صادقاً، وأرقام اليوم بقت
            سطراً مستقلاً محسوباً بتاريخ اليوم المحلي. */}
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1" data-dashboard-today="1">
          اليوم ({todayLocalDate()}): مبيعات {formatCurrency(todaySales)} · صافي تحصيلات {formatCurrency(todayCollections)} (إجمالي {formatCurrency(todayCollectionsGross)} − مستردات {formatCurrency(todayRefunds)})
        </p>
      </div>

      {/* زر/بطاقة الدخول للمساعد الذكي — نقطة الدخول الرئيسية له في البرنامج */}
      <Link
        to="/ai-assistant"
        className="group relative overflow-hidden rounded-2xl bg-gradient-to-l from-slate-900 via-emerald-900 to-slate-900 p-5 flex items-center justify-between shadow-lg hover:shadow-emerald-900/30 transition-shadow"
      >
        <div className="absolute -left-6 -top-6 w-32 h-32 rounded-full bg-emerald-500/10 blur-2xl" />
        <div className="relative flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-400 to-accent-bg flex items-center justify-center shadow-md shrink-0">
            <Sparkles className="w-6 h-6 text-white" />
          </div>
          <div>
            <p className="font-bold text-white">اسأل مساعد Agri Plus الذكي</p>
            <p className="text-xs text-emerald-200/80 mt-0.5">أرباح، مديونيات، مخزون، مبيعات — بجملة عادية بالعربي</p>
          </div>
        </div>
        <ArrowLeft className="relative w-5 h-5 text-emerald-200/60 group-hover:-translate-x-1 transition-transform shrink-0" />
      </Link>

      {neverBackedUp && !backupFailure && (
        <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-600 rounded-2xl p-3" data-backup-never="1">
          <p className="text-slate-700 dark:text-slate-200 text-sm">
            مفيش نسخة أمان — الإعدادات ← النسخ الاحتياطي.
          </p>
        </div>
      )}

      {backupFailure && (
        <div className="tint-amber bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-2xl p-4" data-backup-failure="1">
          <p className="text-amber-800 dark:text-amber-200 font-bold">
            آخر نسخة أمان فشلت — {formatDate(String(backupFailure.at).slice(0, 10))}{backupFailure.reason ? ` — ${backupFailure.reason}` : ''}
          </p>
          <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
            آخر نسخة تلقائية لم تكتمل — اعمل نسخة يدوية من الإعدادات.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((c, i) => (
          <div key={i} className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 flex items-center gap-4">
            <div className={`w-12 h-12 rounded-xl ${c.color} flex items-center justify-center text-white shrink-0`}>
              <c.icon className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm text-slate-500 dark:text-slate-400">{c.label}</p>
              <p className="text-xl font-bold text-slate-800 dark:text-white">{c.value}</p>
              {/* قرار عبدالعظيم ١٤ ديسمبر: الصافي السالب بيظهر برسالته، مش مقصوص عند صفر. */}
              {(c as any).note && <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">{(c as any).note}</p>}
            </div>
          </div>
        ))}
      </div>

      {(salesScope.excludedRecords > 0 || returnsScope.excludedRecords > 0) && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {salesScope.excludedRecords > 0 && (
            <span>{salesScope.excludedRecords} فاتورة مستبعدة من «إجمالي المبيعات» ({salesScope.excludedFields} حقل مبلغ غير مقروء): {salesExcludedNames.join(' · ')}. </span>
          )}
          {returnsScope.excludedRecords > 0 && (
            <span>{returnsScope.excludedRecords} مرتجع مستبعد من «إجمالي المرتجعات» ({returnsScope.excludedFields} حقل مبلغ غير مقروء): {returnsExcludedNames.join(' · ')}. </span>
          )}
          لم تُحسب صفراً؛ صحّح المبلغ ليعود للإجمالي.
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Low stock alerts */}
        <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700">
          <div className="flex items-center gap-2 mb-4">
            <AlertTriangle className="w-5 h-5 text-amber-500" />
            <h3 className="font-bold text-slate-800 dark:text-white">تنبيهات المخزون</h3>
          </div>
          {lowStock.length === 0 ? (
            <p className="text-sm text-slate-500">لا توجد تنبيهات حالياً</p>
          ) : (
            <ul className="space-y-2">
              {lowStock.slice(0, 6).map(p => (
                <li key={p.id} className="flex justify-between text-sm py-2 border-b border-slate-100 dark:border-slate-700 last:border-0" {...(Number(p.currentStock) < 0 ? { 'data-negative-stock': '1' } : {})}>
                  <span className="font-medium">{p.name}</span>
                  <span className="text-danger font-bold">
                    {p.currentStock} {p.unit}
                    {Number(p.currentStock) < 0 && (
                      <span className="block text-[10px] font-bold text-red-700 dark:text-red-300">رصيد سالب — محتاج جرد</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Recent invoices */}
        <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-secondary" />
              <h3 className="font-bold text-slate-800 dark:text-white">آخر الفواتير</h3>
            </div>
            <Link to="/invoices" className="text-sm text-secondary hover:underline">عرض الكل</Link>
          </div>
          {recentInvoices.length === 0 ? (
            <p className="text-sm text-slate-500">لا توجد فواتير بعد</p>
          ) : (
            <ul className="space-y-2">
              {recentInvoices.map(inv => (
                <li key={inv.id} className="flex justify-between text-sm py-2 border-b border-slate-100 dark:border-slate-700 last:border-0">
                  <div>
                    <span className="font-medium">{inv.number}</span>
                    <span className="text-slate-400 mr-2">• {inv.customerName}</span>
                  </div>
                  <div className="text-left">
                    <span className="font-bold text-secondary">{formatCurrency(inv.total)}</span>
                    <p className="text-xs text-slate-400">{formatDate(inv.date)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { to: '/customers', label: 'إضافة عميل', color: 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300' },
          { to: '/invoices/new', label: 'فاتورة جديدة', color: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' },
          { to: '/products', label: 'إضافة صنف', color: 'bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300' },
          { to: '/reports', label: 'التقارير', color: 'bg-orange-50 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300' }
        ].map(a => (
          // بند 27 (قرار 22:31): اختصار «فاتورة جديدة» بيفتح شاشة كتابة — بيتعطّل بنفس السبب.
          a.to === '/invoices/new' && savingStopped(data.license) ? (
            <div
              key={a.to}
              data-saving-stopped="dashboard"
              title={SAVING_STOPPED_NOTICE}
              className={`rounded-xl p-4 text-center font-medium text-sm opacity-50 cursor-not-allowed ${a.color}`}
            >
              {a.label} — الحفظ متوقف
            </div>
          ) : (
            <Link key={a.to} to={a.to} className={`rounded-xl p-4 text-center font-medium text-sm ${a.color} hover:opacity-80 transition-opacity`}>
              {a.label}
            </Link>
          )
        ))}
      </div>
    </div>
  );
}
