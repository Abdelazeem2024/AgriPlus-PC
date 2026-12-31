import { useMemo, useState } from 'react';
import { liveReturns, cashKeptOf, cashKeptRowDate, isCancelledReturn } from '../lib/returnCancel';
import { useParams, Link } from 'react-router-dom';
import { ArrowRight, Printer, FileDown } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { formatCurrency, formatDate, shopCurrency, todayLocalDate } from '../lib/utils';
import { printRtlReport, exportReportPdf, shareReportPdfWhatsapp } from '../lib/pdf';
import { useWriteForm } from '../lib/useWriteForm';
import { appAlert } from '../lib/dialogs';
import { moneyMarkNodes } from '../components/MoneyMarkList';
import { allMoneyMarks } from '../lib/moneyMarks';
import { whyCustomerBalance } from '../lib/whyBalance';
import { orphanDocumentsForCustomer, orphanCustomerWarning, creditBalanceCause, collectCustomerUnreadableAmounts, invoiceHasUnreadableAmount, returnHasUnreadableAmount, collectionHasUnreadableAmount, settlementHasUnreadableAmount, sumMoneyRows, countInvoiceUnreadableFields, countReturnUnreadableFields, countCollectionUnreadableFields, countSettlementUnreadableFields, documentTotalMismatches, documentMismatchNoteText } from '../lib/accounting';
import { toAmount } from '../lib/amounts';

type Mode = 'summary' | 'detailed';

export default function CustomerStatement() {
  const submitWrite = useWriteForm();
  const { id } = useParams();
  const { data, resolveMoneyMark } = useApp();
  const [mode, setMode] = useState<Mode>('summary');
  const customer = data.customers.find(c => c.id === id);

  const statementUnreadable = useMemo(
    () => (customer ? collectCustomerUnreadableAmounts(customer, data) : { total: 0, invoices: 0, collections: 0, settlements: 0, returns: 0, openingBalanceUnreadable: false, rows: [] as any[] }),
    [customer, data]
  );

  // ١٥ ديسمبر: مستندات باسم العميل بمعرّف مش موجود — بتتسمّى، مش تتحسب صفراً كأنه حقيقة
  const orphanText = useMemo(
    () => (customer ? orphanCustomerWarning(orphanDocumentsForCustomer(customer, data) as any) : null),
    [customer, data]
  );

  // D2 (1.7.53): علم اختلاف الإجمالي على كشف العميل شاشةً وورقًا — رصيده على
  // المخزَّن، والفرق مسمّى بدل ما يظهر في التقارير بس.
  const customerMismatchText = useMemo(
    () => (customer ? documentMismatchNoteText(documentTotalMismatches({
      invoices: (data.invoices || []).filter(i => String(i.customerId) === String(customer.id)),
      returns: (data.returns || []).filter(r => String(r.customerId) === String(customer.id))
    })) : ''),
    [customer, data]
  );

  const statement = useMemo(() => {
    if (!customer) return { rows: [] as any[], balance: 0, opening: 0 };

    const opening = toAmount(customer.openingBalance);
    type Row = {
      date: string;
      desc: string;
      debit: number;
      credit: number;
      detail?: string;
      sort: string;
      /** tip25: صف مرتجع بنوده لا تُقرأ — يُعلَّم على الكشف، فلا يُقرأ إجماليه كأنه مقيّم */
      damaged?: boolean;
      /**
       * tip24/الورق: الصف اللي مبلغه مخزَّن كنص غير مقروء ما بيتشالش من الكشف — بيتطبع بنصه
       * المخزَّن بين علامتين، ورقمه في اسمه. الورقة اللي بتقول «فيه سجل مستبعد» وتسيب مكانه
       * فاضي بتوصل للعميل وما حدش يعرف هي أنهي فاتورة.
       */
      rawDebit?: string;
      rawCredit?: string;
      excluded?: boolean;
    };
    const rows: Row[] = [];

    if (opening !== 0) {
      // PC-049 (قرار ١٤ ديسمبر): سطر «رصيد افتتاحي» بلا تاريخ هو اللي بيخلي المحاسب يشك في الرقم.
      // السطر بقى بيتأرّخ بتاريخ السريان المحفوظ على العميل، ولو مش محدد بيقولها بالحرف.
      const openingDate = String((customer as any).openingBalanceDate || '').trim();
      rows.push({
        date: openingDate,
        desc: openingDate ? 'رصيد افتتاحي' : 'رصيد افتتاحي — تاريخ السريان غير محدد',
        debit: opening > 0 ? opening : 0,
        credit: opening < 0 ? Math.abs(opening) : 0,
        sort: openingDate ? openingDate + '0' : '0'
      });
    }

    // AG-P2: صف فيه مبلغ غير مقروء لا يدخل الرصيد بصفر — يُستبعد ويُسمّى تحت الرصيد
    for (const inv of data.invoices.filter(i => i.customerId === customer.id)) {
      const itemsDetail = inv.items.map(it => `${it.productName} (${it.quantity}×${it.unitPrice})`).join(' — ');
      const unreadable = invoiceHasUnreadableAmount(inv);
      rows.push({
        date: inv.date,
        // PC-101 (قرار ١٤ ديسمبر): الكشف كان بيعرض الصافي ٢٥٠ بلا أي ذكر للخصم ٥٠، فاللي بيقرا
        // ما يوصلش ٣٠٠ − ٥٠. السطر بقى يقول المعادلة كاملة لما فيه خصم.
        desc: (mode === 'detailed' ? `فاتورة ${inv.number}` : `فاتورة بيع ${inv.number}`)
          + (toAmount(inv.discount) > 0 && !unreadable
            ? ` — ${formatCurrency(toAmount(inv.subtotal))} − خصم ${formatCurrency(toAmount(inv.discount))} = ${formatCurrency(toAmount(inv.total))}`
            : '')
          + (unreadable ? ' — مبلغها غير مقروء' : ''),
        debit: unreadable ? 0 : inv.total,
        credit: 0,
        detail: unreadable
          ? 'المبلغ المخزَّن غير مقروء — الصف مطبوع بنصه ولم يُحسب صفراً'
          : (mode === 'detailed' ? `الأصناف: ${itemsDetail} | إجمالي: ${formatCurrency(toAmount(inv.total))}` : undefined),
        sort: inv.date + inv.createdAt,
        ...(unreadable ? { rawDebit: String(inv.total), excluded: true } : {})
      });
    }

    for (const col of data.collections.filter(c => c.customerId === customer.id)) {
      const unreadable = collectionHasUnreadableAmount(col);
      rows.push({
        date: col.date,
        desc: 'تحصيل' + (col.notes ? ` — ${col.notes}` : '') + (unreadable ? ' — مبلغه غير مقروء' : ''),
        debit: 0,
        credit: unreadable ? 0 : col.amount,
        sort: col.date + (col.createdAt || ''),
        ...(unreadable ? { rawCredit: String(col.amount), excluded: true } : {})
      });
    }

    for (const st of (data.customerSettlements || []).filter(s => s.customerId === customer.id)) {
      const unreadable = settlementHasUnreadableAmount(st);
      rows.push({
        date: st.date,
        desc: 'تسوية عميل' + (st.notes ? ` — ${st.notes}` : '') + (unreadable ? ' — مبلغها غير مقروء' : ''),
        debit: 0,
        credit: unreadable ? 0 : st.amount,
        detail: mode === 'detailed' ? 'خصم من المديونية — ليست تحصيلاً نقدياً' : undefined,
        sort: st.date + (st.createdAt || ''),
        ...(unreadable ? { rawCredit: String(st.amount), excluded: true } : {})
      });
    }

    for (const ret of liveReturns(data.returns).filter(r => r.customerId === customer.id)) {
      const itemsDetail = ret.items.map(it => `${it.productName} (${it.quantity})`).join(' — ');
      const unreadableReturn = returnHasUnreadableAmount(ret);
      // tip25 (حكم المالك): مرتجع بنوده ما اتقرأتش مستند تكلفته غير معروفة — الكشف بيسمّيه،
      // وإلا قرأ العميل (والمحل) 450 كأنها قيمة مقيّمة.
      const damaged = (ret as any).dataDamaged === true;
      rows.push({
        date: ret.date,
        // قرار ١٤ ديسمبر (D4): سطرين واضحين — خصم على الحساب، وكاش خارج للعميل — عشان الأرقام تتقاطع.
        desc: (mode === 'detailed' ? 'خصم على الحساب (مرتجع)' : 'خصم على الحساب — مرتجع مبيعات') + (Number((ret as any).discount) > 0 ? ` — خصم المرتجع −${formatCurrency(Number((ret as any).discount))}` : '') + (damaged ? ' — بنودها لا تُقرأ، تكلفتها غير معروفة' : '') + (unreadableReturn ? ' — مبلغه غير مقروء' : ''),
        debit: 0,
        credit: unreadableReturn ? 0 : ret.total,
        detail: mode === 'detailed' ? (damaged ? `${itemsDetail ? itemsDetail + ' | ' : ''}البنود غير مقروءة — القيمة المخزَّنة هي الإجمالي فقط` : itemsDetail) : undefined,
        sort: ret.date + (ret.createdAt || ''),
        ...(damaged ? { damaged: true } : {}),
        ...(unreadableReturn ? { rawCredit: String(ret.total), excluded: true } : {})
      });
      // إن كان قد استُرِدَّ مبلغ نقدي فعلياً مع هذا المرتجع (كان العميل دفع جزءاً
      // من ثمن البضاعة المرتجعة)، نسجّله كسطر منفصل يعيد الرصيد لصورته الصحيحة
      // بدل ترك رصيد سالب وهمي يوحي بأن للعميل رصيداً دائناً لدى المحل
      if (ret.refundAmount) {
        rows.push({
          date: ret.date,
          desc: 'كاش أُعيد للعميل نقداً' + (unreadableReturn ? ' — مرتجعه مستبعد (مبلغه غير مقروء)' : ''),
          debit: unreadableReturn ? 0 : ret.refundAmount,
          ...(unreadableReturn ? { rawDebit: String(ret.refundAmount), excluded: true } : {}),
          credit: 0,
          detail: mode === 'detailed' ? 'مبلغ نقدي أُعيد للعميل عند هذا المرتجع' : undefined,
          sort: ret.date + (ret.createdAt || '') + '_z' // بعد سطر المرتجع نفسه مباشرة
        });
      }
    }

    // بند ٣ (مقاس ١٤ ديسمبر): الكاش اللي فضل مع العميل بعد إلغاء مرتجع ما كانش بيظهر في الكشف
    // خالص — الجدول يقول ٥٠٠ والدالة وورقة الفاتورة يقولوا ٦٥٠. السطر بقى مدين مسمّى.
    for (const ret of (data.returns || []).filter((r: any) => String(r.customerId) === String(customer.id))) {
      const kept = cashKeptOf(ret);
      if (kept <= 0) continue;
      // PC-050: السطر بيتأرخ بتاريخ **الإلغاء** مش تاريخ المرتجع — الكاش اتحتجز وقت الإلغاء،
      // وسطر في الشهر الغلط بيخلي رصيد الشهرين غلط.
      const keptDate = cashKeptRowDate(ret);
      rows.push({
        date: keptDate,
        desc: 'كاش اتدفع ولم يُرَد (كاش محتجز من مرتجع معدّل)',
        debit: kept,
        credit: 0,
        detail: mode === 'detailed' ? 'مبلغ نقدي خرج مع مرتجع اتلغى والعميل ما رجّعوش — مديونية عليه' : undefined,
        sort: keptDate + (ret.createdAt || '') + '_k'
      });
    }

    rows.sort((a, b) => a.sort.localeCompare(b.sort));
    let balance = 0;
    const withBalance = rows.map(r => {
      balance += r.debit - r.credit;
      return { ...r, balance };
    });

    return { rows: withBalance, balance, opening };
  }, [customer, data, mode]);

  // ١٢ ديسمبر (قارئ L): الرصيد الدائن بيتسمّى سببه — تحصيل مربوط بفاتورة اتشالت، أو تحصيل أكبر.
  const creditCause = useMemo(() => creditBalanceCause({
    balance: (statement as any)?.balance ?? 0,
    collections: (data.collections || []).filter((c: any) => c.customerId === id),
    customerSettlements: (data.customerSettlements || []).filter((s: any) => s.customerId === id),
    invoices: (data.invoices || []).filter((i: any) => i.customerId === id),
    returns: liveReturns(data.returns).filter((r: any) => r.customerId === id)
  }), [data, id, statement]);


  // ملخص المديونية لبطاقة كشف الحساب المطبوع: كم أخذ (فواتير + افتتاحي مدين)، كم دفع (تحصيلات + افتتاحي دائن)،
  // كم أرجع (مرتجعات)، كم استُرِدّ له نقداً، والمتبقي عليه فعلياً — نفس رصيد الجدول دائماً
  const totals = useMemo(() => {
    if (!customer) return { totalDebit: 0, totalCredit: 0, totalReturns: 0, totalRefunds: 0, totalSettlements: 0, cashKept: 0, hasOpeningCredit: false, excludedRecords: 0, excludedFields: 0 };
    // AG-P2 (tip24): إجماليات الكشف المطبوع تمرّ على نفس قارئ الشاشة — سجل غير مقروء يُستبعد
    // ويُعدّ ويُسمّى، بدل reduce خام يلزق النص في رقم («0150-200100»).
    const invoiceScope = sumMoneyRows(
      data.invoices.filter(i => i.customerId === customer.id), i => i.total, invoiceHasUnreadableAmount, countInvoiceUnreadableFields
    );
    const opening = toAmount(customer.openingBalance);
    const openingPositive = opening > 0 ? opening : 0;
    const openingNegative = opening < 0 ? Math.abs(opening) : 0;
    const collectionScope = sumMoneyRows(
      data.collections.filter(c => c.customerId === customer.id), c => c.amount, collectionHasUnreadableAmount, countCollectionUnreadableFields
    );
    const settlementScope = sumMoneyRows(
      (data.customerSettlements || []).filter(s => s.customerId === customer.id), s => s.amount, settlementHasUnreadableAmount, countSettlementUnreadableFields
    );
    const customerReturns = liveReturns(data.returns).filter(r => r.customerId === customer.id);
    const returnScope = sumMoneyRows(customerReturns, r => r.total, returnHasUnreadableAmount, countReturnUnreadableFields);
    const refundScope = sumMoneyRows(customerReturns, r => r.refundAmount, returnHasUnreadableAmount, countReturnUnreadableFields);
    return {
      totalDebit: invoiceScope.value + openingPositive,
      totalCredit: collectionScope.value + openingNegative,
      totalReturns: returnScope.value,
      totalRefunds: refundScope.value,
      totalSettlements: settlementScope.value,
      // PC-050: الكاش اللي فضل مع العميل بعد إلغاء مرتجع كان غايب من إجماليات الملخص — العميل
      // بيقرا «المتبقي» بلا مكوّن يفسّره.
      cashKept: Math.round(((data.returns || []).filter((r: any) => String(r.customerId) === customer.id).reduce((sum: number, r: any) => sum + cashKeptOf(r), 0)) * 100) / 100,
      hasOpeningCredit: openingNegative > 0,
      excludedRecords: invoiceScope.excludedRecords + collectionScope.excludedRecords + settlementScope.excludedRecords + returnScope.excludedRecords,
      excludedFields: invoiceScope.excludedFields + collectionScope.excludedFields + settlementScope.excludedFields + returnScope.excludedFields
    };
  }, [customer, data]);

  if (!customer) {
    return (
      <div className="p-6">
        <p>العميل غير موجود</p>
        <Link to="/customers" className="text-secondary">عودة</Link>
      </div>
    );
  }

  // عمود «الرصيد» في الجدول: السالب رصيد للعميل عند المحل، مش دين عليه. الرقم بيتطبع مطلق
  // وجنبه الكلمة — رقم سالب عريان في عمود محاسبي العميل بيقراه على إنه هو المدين.
  const balanceCell = (value: number) => (value < -0.005
    ? `${formatCurrency(Math.abs(value))} دائن`
    : formatCurrency(value));

  const buildReportOptions = () => {
    // ١٢ ديسمبر (تدقيق عدائي): الكشف كان بيطبع «-30.00» عريانة تحت عنوان «إجمالي المديونية
    // على العميل». العميل بيقرا سالب تحت عنوان بيقول إنه مدين — الرصيد السالب معناه إن **المحل**
    // مدين له، مش العكس. الخانة بقت تسمّى نفسها: «رصيد دائن للعميل» والرقم بيطبع مطلقه، والعنوان
    // بيتبع إشارة الرصيد زي كشف المندوب. مع مستند مجهول ما بنحكمش على الإشارة أصلاً («مش محسوم»).
    const customerHasCredit = statementUnreadable.total === 0 && statement.balance < -0.005;
    const balanceSummary = {
      label: customerHasCredit
        ? `رصيد دائن للعميل: ${customer.name}`
        : `إجمالي المديونية على العميل: ${customer.name}`,
      totalDebit: totals.totalDebit,
      totalCredit: totals.totalCredit,
      totalReturns: totals.totalReturns,
      totalRefunds: totals.totalRefunds,
      ...(totals.totalSettlements > 0 ? { totalSettlements: totals.totalSettlements } : {}),
      ...(totals.cashKept > 0 ? { cashKept: totals.cashKept } : {}),
      // قرار (١١ ديسمبر): الورق اللي بيخرج للعميل ما يحملش رقم جزئي. العميل اللي شاف ٨٠٠ بيدفع
      // ٨٠٠، والفاتورة المجهولة بتضيع. نفس اللي كشف المندوب بيعمله — الكشف الداخلي ممكن يفضل
      // بالرقم الجزئي مع التسمية، أما اللي بيخرج من المحل فيبقى قاطع أو يقول إنه مش قاطع.
      remaining: statementUnreadable.total > 0 ? 'غير معروف' : statement.balance,
      debitLabel: 'إجمالي ما أخذ (فواتير)',
      creditLabel: totals.hasOpeningCredit ? 'التحصيلات والرصيد الدائن' : 'إجمالي ما دفع (تحصيلات)',
      // tip31: نفس حكم كشف المندوب على كشف العميل — لما فيه مستند مجهول، الخانة ما تقولش
      // «الرصيد الحالي»: الرقم للمعروف بس، والتحفّظ يتولّد من نفس الداتا.
      ...(statementUnreadable.total > 0 ? {
        scopeNote: `مش محسوم — فيه ${statementUnreadable.total} مستند قيمته غير معروفة، والأرقام دي للمعروف بس`,
        remainingLabel: 'المتبقي المعروف'
      } : {}),
      ...(customerHasCredit ? {
        remaining: Math.abs(statement.balance),
        remainingLabel: 'رصيد دائن للعميل',
        // السبب على الورق نفسه — مش رقم دائن بلا تفسير.
        ...(creditCause.text ? { scopeNote: creditCause.text } : {})
      } : {})
    };
    // AG-P2 (tip24): الورقة تقول ما استبعدته — **باسمه**، مش بعدد. العميل بيستلم ورقة فيها
    // «500.00» وملاحظة إن فيه سجل مستبعد وما حدش يعرف هي أنهي فاتورة. الاسم من نفس القايمة
    // اللي بتولّد العدّ (`collectCustomerUnreadableAmounts`)، والصف نفسه مطبوع فوق بنصه.
    const invoiceNumberById = new Map(data.invoices.map(i => [String(i.id), String(i.number || i.id)]));
    const fieldLabel = (table: string) => (table === 'collections' || table === 'customerSettlements' ? 'المبلغ' : 'الإجمالي');
    const namedExclusions = statementUnreadable.rows.map(r => {
      const name = r.table === 'invoices' ? (invoiceNumberById.get(r.id) || r.id) : r.id;
      return `${r.label} ${name} — ${fieldLabel(r.table)}: «${r.raw}»`;
    });
    if (statementUnreadable.openingBalanceUnreadable) {
      namedExclusions.unshift(`رصيد افتتاحي — «${String((customer as any).openingBalance)}»`);
    }
    const shownExclusions = namedExclusions.slice(0, 3);
    const hiddenExclusions = namedExclusions.length - shownExclusions.length;
    const exclusionNotes = [
      ...(totals.excludedRecords > 0
        ? [
            ...shownExclusions,
            ...(hiddenExclusions > 0 ? [`و${hiddenExclusions} غيرهم`] : []),
            `${totals.excludedRecords} سجل مستبعد من إجماليات الكشف (${totals.excludedFields} حقل مبلغ غير مقروء) — صفوفه مطبوعة بنصها المخزَّن ولم تُحسب صفراً.`
          ]
        : []),
      ...(customerMismatchText ? [customerMismatchText] : [])
    ];
    const printNotes = exclusionNotes.length > 0 ? exclusionNotes : undefined;
    if (mode === 'summary') {
      return {
        title: `كشف حساب — ${customer.name} (إجمالي)`,
        companyName: data.settings?.name,
        companyPhone: data.settings?.phone,
        companyAddress: data.settings?.address,
        companyLogo: data.settings?.logo,
        subtitle: `العميل: ${customer.name}`,
        headers: ['التاريخ', 'البيان', 'مدين', 'دائن', 'الرصيد'],
        rows: statement.rows.map(r => [
          r.date ? formatDate(r.date) : '—',
          r.desc,
          r.rawDebit ? `«${r.rawDebit}»` : (r.debit ? formatCurrency(r.debit) : ''),
          r.rawCredit ? `«${r.rawCredit}»` : (r.credit ? formatCurrency(r.credit) : ''),
          r.excluded ? `بعد مستند غير معروف (${formatCurrency(r.balance)})` : balanceCell(r.balance)
        ]),
        balanceSummary,
        currency: shopCurrency(data.settings),
        notes: printNotes
      };
    }
    return {
      title: `كشف حساب تفصيلي — ${customer.name}`,
      companyName: data.settings?.name,
      companyPhone: data.settings?.phone,
      companyAddress: data.settings?.address,
      companyLogo: data.settings?.logo,
      subtitle: `العميل: ${customer.name}`,
      headers: ['التاريخ', 'البيان', 'التفاصيل / الأصناف', 'مدين', 'دائن', 'الرصيد'],
      rows: statement.rows.map(r => [
        r.date ? formatDate(r.date) : '—',
        r.desc,
        r.detail || '—',
        r.rawDebit ? `«${r.rawDebit}»` : (r.debit ? formatCurrency(r.debit) : ''),
        r.rawCredit ? `«${r.rawCredit}»` : (r.credit ? formatCurrency(r.credit) : ''),
        r.excluded ? `بعد مستند غير معروف (${formatCurrency(r.balance)})` : balanceCell(r.balance)
      ]),
      balanceSummary,
      currency: shopCurrency(data.settings),
      notes: printNotes
    };
  };

  const handlePrint = () => submitWrite('statementPrint', async () => { await printRtlReport(buildReportOptions()); });
  const handleExportPdf = () => submitWrite('statementPdf', async () => {
    await exportReportPdf(buildReportOptions(), `كشف-حساب-${customer.name}-${todayLocalDate()}.pdf`);
  });
  const handleWhatsapp = () => submitWrite('statementWhatsapp', async () => {
    await shareReportPdfWhatsapp(buildReportOptions(), `كشف-حساب-${customer.name}-${todayLocalDate()}.pdf`, customer.phone);
  });

  return (
    <div className="space-y-6">
      {orphanText ? (
        <div data-testid="orphan-customer-warning" className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 p-3 text-sm text-amber-900 dark:text-amber-200">
          <strong>مستندات معرّف عميلها مش موجود:</strong> {orphanText}
        </div>
      ) : null}
      {customerMismatchText ? (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-document-mismatch="customer-statement">{customerMismatchText}</p>
      ) : null}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <Link to="/customers" className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800">
            <ArrowRight className="w-5 h-5" />
          </Link>
          <div>
            <h2 className="text-2xl font-bold">كشف حساب: {customer.name}</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">{customer.phone}</p>
            {moneyMarkNodes(allMoneyMarks(data).filter(m => {
              // AG-P2 mark-cross-surface: الكشف يعرض وسم العميل ووسم كل مستند يظهر عليه —
              // فاتورته وتحصيله ومرتجعه — من نفس المصدر ونفس العارض، بلا نسخة خاصة بالكشف.
              if (m.table === 'customers') return String(m.id) === String(customer.id);
              if (m.table === 'invoices') return data.invoices.some(i => String(i.id) === String(m.id) && String(i.customerId) === String(customer.id));
              if (m.table === 'collections') return (data.collections || []).some(c => String(c.id) === String(m.id) && String(c.customerId) === String(customer.id));
              if (m.table === 'customerSettlements') return (data.customerSettlements || []).some(s => String(s.id) === String(m.id) && String(s.customerId) === String(customer.id));
              if (m.table === 'returns') return (data.returns || []).some(r => String(r.id) === String(m.id) && String(r.customerId) === String(customer.id));
              return false;
            }), resolveMoneyMark)}
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-secondary font-bold">لماذا هذا الرقم؟</summary>
              {(() => {
                const why = whyCustomerBalance(customer, data);
                return (
                  <div className="mt-1 rounded-xl border border-slate-200 dark:border-slate-700 p-2 space-y-0.5">
                    {why.lines.map(l => (
                      <div key={l.label} className="flex justify-between gap-3 tabular-nums">
                        <span>{l.sign === '-' ? '− ' : '+ '}{l.label}</span>
                        <span>{formatCurrency(l.amount)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between gap-3 font-bold border-t border-slate-200 dark:border-slate-700 pt-1 tabular-nums">
                      <span>{why.total < -0.005 ? 'رصيد دائن للعميل' : 'الرصيد'}</span><span>{balanceCell(why.total)}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">{why.formula}</div>
                  </div>
                );
              })()}
            </details>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex bg-slate-100 dark:bg-slate-800 rounded-xl p-1 text-sm">
            <button
              type="button"
              onClick={() => setMode('summary')}
              className={`px-3 py-1.5 rounded-lg transition-colors ${mode === 'summary' ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm font-medium' : 'text-slate-500 dark:text-slate-300'}`}
            >
              إجمالي
            </button>
            <button
              type="button"
              onClick={() => setMode('detailed')}
              className={`px-3 py-1.5 rounded-lg transition-colors ${mode === 'detailed' ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm font-medium' : 'text-slate-500 dark:text-slate-300'}`}
            >
              تفصيلي
            </button>
          </div>
          <button onClick={handlePrint} className="flex items-center gap-2 bg-slate-800 dark:bg-slate-700 text-white px-4 py-2 rounded-xl text-sm hover:bg-slate-700">
            <Printer className="w-4 h-4" /> طباعة
          </button>
          <button onClick={handleExportPdf} className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2 rounded-xl text-sm hover:bg-emerald-600">
            <FileDown className="w-4 h-4" /> تصدير PDF
          </button>
          <button onClick={handleWhatsapp} className="flex items-center gap-2 bg-emerald-600 text-white px-4 py-2 rounded-xl text-sm hover:bg-emerald-700">
            واتساب
          </button>
        </div>
      </div>

      <div className="bg-surface rounded-2xl p-4 border border-slate-100 dark:border-slate-700 flex justify-between items-center">
        {/* نفس تسمية الورق من نفس المصدر: مع مستند مجهول الرقم للمعروف بس. */}
        <span className="text-slate-500 dark:text-slate-400">{statementUnreadable.total > 0 ? 'المتبقي المعروف' : (statement.balance < -0.005 ? 'رصيد دائن للعميل' : 'الرصيد الحالي')}</span>
        <span className={`text-xl font-bold ${statement.balance > 0 ? 'text-orange-500' : 'text-secondary'}`}>
          {formatCurrency(statement.balance < -0.005 ? Math.abs(statement.balance) : statement.balance)}
        </span>
      </div>

      {statementUnreadable.total > 0 && (
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-2xl p-4">
          <p className="text-amber-800 dark:text-amber-200 font-bold">
            مش محسوم — فيه {statementUnreadable.total} مستند قيمته غير معروفة، والأرقام دي للمعروف بس
          </p>
          <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
            النطاق: رصيد هذا العميل وحده — {statementUnreadable.invoices} فاتورة، {statementUnreadable.collections} تحصيل، {statementUnreadable.settlements} تسوية عميل، {statementUnreadable.returns} مرتجع
            {statementUnreadable.openingBalanceUnreadable ? '، ورصيد افتتاحي غير مقروء' : ''}.
          </p>
          <ul className="text-amber-700 dark:text-amber-400 text-xs mt-1 space-y-0.5">
            {statementUnreadable.rows.map(r => (
              <li key={r.table + r.id}>{r.label} — النص المخزَّن «{r.raw}»</li>
            ))}
          </ul>
        </div>
      )}

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-3">التاريخ</th>
              <th className="text-right p-3">البيان</th>
              {mode === 'detailed' && <th className="text-right p-3">التفاصيل</th>}
              <th className="text-right p-3">مدين</th>
              <th className="text-right p-3">دائن</th>
              <th className="text-right p-3">الرصيد</th>
            </tr>
          </thead>
          <tbody>
            {statement.rows.length === 0 ? (
              <tr><td colSpan={mode === 'detailed' ? 6 : 5} className="p-8 text-center text-slate-400">لا توجد حركات</td></tr>
            ) : statement.rows.map((r, i) => (
              <tr key={i} className="border-t border-slate-100 dark:border-slate-700">
                <td className="p-3 whitespace-nowrap">{r.date ? formatDate(r.date) : '—'}</td>
                <td className="p-3 font-medium">
                  {r.desc}
                  {(r as any).damaged === true && (
                    <span className="ms-2 text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 font-bold" data-damaged-return="1">بنودها لا تُقرأ</span>
                  )}
                </td>
                {mode === 'detailed' && <td className="p-3 text-xs text-slate-500 dark:text-slate-400 max-w-xs">{r.detail || '—'}</td>}
                <td className="p-3 text-orange-600 dark:text-orange-400">{r.rawDebit ? `«${r.rawDebit}»` : (r.debit ? formatCurrency(r.debit) : '')}</td>
                <td className="p-3 text-green-600 dark:text-green-400">{r.rawCredit ? `«${r.rawCredit}»` : (r.credit ? formatCurrency(r.credit) : '')}</td>
                <td className="p-3 font-bold">{r.excluded ? `بعد مستند غير معروف (${formatCurrency(r.balance)})` : balanceCell(r.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
