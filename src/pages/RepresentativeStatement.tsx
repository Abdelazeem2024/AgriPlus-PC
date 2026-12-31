import { useMemo, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowRight, FileText, Printer, FileDown } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { formatCurrency, formatDate, formatPhone, shopCurrency, todayLocalDate } from '../lib/utils';
import { getStockReceiptValue, getStockReceiptValueBreakdown, getRepresentativeReturnValueBreakdown, statementDirectionLabel, isOpeningDocApproved } from '../lib/accounting';
import { printRtlReport, exportReportPdf, shareReportPdfWhatsapp } from '../lib/pdf';
import { useWriteForm } from '../lib/useWriteForm';
import { buildRepresentativeStatement } from '../lib/representativeStatement';
import { appAlert } from '../lib/dialogs';
import { readUnitRate, readMoney } from '../lib/amounts';
import { visibleNotes } from '../lib/returnCancel';

/**
 * كشف حساب مندوب محاسبي كامل (صفحة مستقلة)
 * مدين (مستحق للمندوب على المحل) = بضاعة أول المدة باسمه + البضاعة المستلمة
 * دائن = المرتجعات + المدفوعات
 * الرصيد = الافتتاحي + أول المدة + المستلم − المرتجعات − المدفوعات
 */
export default function RepresentativeStatement() {
  const submitWrite = useWriteForm();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data } = useApp();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const rep = data.representatives.find(r => r.id === id);

  // AG-P2-03/M4: تفصيل بضاعة أول المدة باسم هذا المندوب — دَين على المحل له داخل رصيده
  // وكشفه (سطر مدين في buildRepresentativeStatement)؛ التفصيل هنا للعرض فقط لا حساب ثانٍ.
  // البنود التي بلا مندوب (اسم «غير محدد») لا تُحمَّل على أحد.
  const repOpeningLines = useMemo(() => {
    if (!rep) return [] as Array<{ id: string; productName: string; quantity: number; unitCost: number | null; docNumber: string; openingDate: string }>;
    const out: Array<{ id: string; productName: string; quantity: number; unitCost: number | null; docNumber: string; openingDate: string }> = [];
    for (const doc of (data.openingInventoryDocs || [])) {
      if (!isOpeningDocApproved(doc)) continue;
      for (const it of ((doc as any).items || [])) {
        if (it.representativeId !== rep.id) continue;
        out.push({
          id: String(it.id || out.length),
          productName: String(it.productName || ''),
          quantity: Number(it.quantity || 0),
          // ١١ ديسمبر (مراجعة المدقق): `Number(it.unitCost || 0)` كانت تقرا «غير معروف» صفراً،
          // فالكشف اللي بيروح للمندوب يقول إن بضاعته بقيمة ٠. المجهول بيتسمّى، وما بيتحسبش.
          unitCost: (it.costUnknown === true ? null : (readUnitRate(it.unitCost).ok ? readUnitRate(it.unitCost).value : null)),
          docNumber: String((doc as any).docNumber || ''),
          openingDate: String((doc as any).openingDate || '')
        });
      }
    }
    return out;
  }, [data.openingInventoryDocs, rep]);
  const repOpeningQty = repOpeningLines.reduce((sum, l) => sum + l.quantity, 0);
  const repOpeningValue = repOpeningLines.reduce((sum, l) => sum + (l.unitCost == null ? 0 : l.quantity * l.unitCost), 0);
  const repOpeningUnknownLines = repOpeningLines.filter(l => l.unitCost == null).length;

  const statement = useMemo(() => buildRepresentativeStatement(rep, data, fromDate, toDate), [rep, data, fromDate, toDate]);

  if (!rep) {
    return (
      <div className="text-center py-20">
        <p className="text-slate-500 mb-4">المندوب غير موجود</p>
        <Link to="/representatives" className="text-secondary hover:underline">العودة للمندوبين</Link>
      </div>
    );
  }

  const buildReportOptions = () => {
    if (!statement) return null;
    return {
      title: `كشف حساب مندوب — ${rep.name}`,
      companyName: data.settings?.name,
      companyPhone: data.settings?.phone,
      companyAddress: data.settings?.address,
      companyLogo: data.settings?.logo,
      subtitle: `المندوب: ${rep.name}${rep.phone ? ' — ' + formatPhone(rep.phone) : ''}`,
      currency: shopCurrency(data.settings),
      headers: ['التاريخ', 'النوع', 'المرجع', 'مدين', 'دائن', 'الرصيد', 'ملاحظات'],
      // PC-055/M4: الورق يطابق الشاشة بالحرف: رصيد ما قبل الفترة أولاً، وسطر «بضاعة أول
      // المدة» مدين داخل سطور الكشف نفسها (دَين على المحل) — لا سطر جانبي مكرر.
      rows: [
        ...(Number(statement.openingBalance) !== 0 ? [[
          '',
          'رصيد ما قبل الفترة',
          '',
          Number(statement.openingBalance) > 0 ? formatCurrency(Number(statement.openingBalance)) : '',
          Number(statement.openingBalance) < 0 ? formatCurrency(Math.abs(Number(statement.openingBalance))) : '',
          formatCurrency(Number(statement.openingBalance)),
          'رصيد افتتاحي محسوب من الحركة السابقة للفترة'
        ]] : []),
        ...statement.rows.map(r => [
          formatDate(r.date), r.type, r.ref,
          r.debit === null ? 'غير معروف' : (r.debit ? formatCurrency(r.debit) : ''),
          r.credit === null ? 'غير معروف' : (r.credit ? formatCurrency(r.credit) : ''),
          (r.debit === null || r.credit === null) ? `بعد مستند غير معروف (${formatCurrency(r.balance)})` : formatCurrency(r.balance),
          visibleNotes(r) || ''
        ])
      ],
      balanceSummary: {
        // العنوان يتبع إشارة الرصيد: موجب ⇒ المحل مدين للمندوب، سالب ⇒ المحل دفع زيادة
        // فالمستحق له على المندوب. ورقة عنوانها «المديونية على المحل» ورقمها -300 ما بتقولش
        // مين مدين لمين. (حكم المالك، 11 ديسمبر 11:24:57 —
        // wamid.HBgMMjAxMDYxNDM5MjM1FQIAEhggQUMyRTEwRUY1QkIwQkM4QTUwNDc1NTY1MURDQzE0MjkA:
        // «لو طلع موجب العميل مدين / المندوب دائن»)
        label: statementDirectionLabel(statement.balance, rep.name, statement.unknownRows),
        totalDebit: statement.totalDebit,
        totalCredit: statement.totalCredit,
        // العنوان بيسمّي الاتجاه، فالرقم في الصندوق مقدار موجب بلا سالب. عمود الرصيد
        // التراكمي في الجدول يفضل بالإشارات — ده دفتر، مش صندوق ملخص. (حكم المالك، 11 ديسمبر 11:26:01 —
        // wamid.HBgMMjAxMDYxNDM5MjM1FQIAEhggQUMzOEFFOTFFNjYwQzQ4QTY0NkVBNDREMEY2Q0FCNTUA:
        // «المندوب هنا مش بيستلم بضاعه من المحل / المندوب هنا يقصد به مندوب الشركات التي اشتريت منها»)
        // ص1/دفعة المندوب: الرصيد المجهول ما يتطبعش كرقم جزئي — «غير معروف» بنفس نص الشاشة.
        remaining: statement.unknownRows > 0 ? statement.remainingText : Math.abs(statement.balance),
        debitLabel: 'إجمالي أول المدة + بضاعة مستلمة',
        creditLabel: 'إجمالي مرتجعات + مدفوعات',
        // tip31: نفس حكم الشاشة على الورق — الحكم اللي بيظهر على شاشة واحدة مش حكم.
        // ولما فيه مجهول، الخانة نفسها ما تقولش «الحالي»: الرقم للمعروف بس.
        // الصفر: «مسدد» على الورق زي الشاشة — بلا ملاحظة نطاق، لأن مفيش رقم محسوب أصلاً.
        // حكم المالك (١١ ديسمبر، ١٧:١٩): لما **كل** المستندات مجهولة الرصيد المعروف بيطلع صفر،
        // وكان الشرط بيرمي الملاحظة في الحالة دي بالذات — ورقة «مش محسوم» بلا سطر يقول ليه.
        // الملاحظة بقت مربوطة بوجود المجهول وحده، مش بالرصيد.
        ...(statement.unknownRows > 0 ? {
          scopeNote: `مش محسوم — فيه ${statement.unknownRows} مستند قيمته غير معروفة، والأرقام دي للمعروف بس`,
          remainingLabel: 'المتبقي المعروف'
        } : {})
      }
    };
  };

  const handlePrint = () => submitWrite('repStatementPrint', async () => {
    const opts = buildReportOptions();
    if (opts) await printRtlReport(opts);
  });
  const handleExportPdf = () => submitWrite('repStatementPdf', async () => {
    const opts = buildReportOptions();
    if (opts) await exportReportPdf(opts, `كشف-حساب-مندوب-${rep.name}-${todayLocalDate()}.pdf`);
  });
  const handleWhatsapp = () => submitWrite('repStatementWhatsapp', async () => {
    const opts = buildReportOptions();
    if (opts) await shareReportPdfWhatsapp(opts, `كشف-حساب-مندوب-${rep.name}-${todayLocalDate()}.pdf`, rep.phone);
  });

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate('/representatives')} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800">
          <ArrowRight className="w-5 h-5" />
        </button>
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <FileText className="w-6 h-6 text-secondary" />
            كشف حساب مندوب
          </h2>
          <p className="text-sm text-slate-500">{rep.name} — {rep.phone} — {rep.region || 'بدون منطقة'}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-end">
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
        {(fromDate || toDate) && (
          <button onClick={() => { setFromDate(''); setToDate(''); }}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm">مسح الفلتر</button>
        )}
        <button onClick={handlePrint}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-sm hover:bg-slate-700">
          <Printer className="w-4 h-4" /> طباعة
        </button>
        <button
          onClick={handleExportPdf}
          className="mr-auto flex items-center gap-2 px-4 py-2 rounded-xl bg-accent-bg text-white text-sm hover:bg-emerald-600"
        >
          <FileDown className="w-4 h-4" /> تصدير PDF
        </button>
        <button onClick={handleWhatsapp}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm hover:bg-emerald-700">
          واتساب
        </button>
      </div>

      {statement && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700">
              <p className="text-sm text-slate-500">بضاعة أول المدة + مستلمة (مستحق للمندوب)</p>
              <p className="text-xl font-bold text-orange-600 mt-1">{formatCurrency(statement.totalDebit)}</p>
              {statement.unknownRows > 0 && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1 leading-relaxed" data-statement-unknown-receipts="1">
                  الرقم ده مش شامل {statement.unknownRows} مستند قيمته غير معروفة — موجود في الكشف باسمه وعلامته «غير معروف»
                </p>
              )}
            </div>
            <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700">
              <p className="text-sm text-slate-500">مرتجعات + مدفوعات (لصالح المندوب)</p>
              <p className="text-xl font-bold text-green-600 mt-1">{formatCurrency(statement.totalCredit)}</p>
              {statement.unknownCredit > 0 && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1 leading-relaxed" data-statement-unknown-credit="1">
                  الرقم ده مش شامل {statement.unknownCredit} مستند قيمته غير معروفة — موجود في الكشف باسمه وعلامته «غير معروف»
                </p>
              )}
            </div>
            <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700">
              <p className="text-sm text-slate-500">الرصيد المتبقي</p>
              <p className={`text-xl font-bold mt-1 ${statement.balance > 0 ? 'text-orange-600' : statement.balance < 0 ? 'text-blue-600' : 'text-slate-500'}`}>
                {/* (١٤ ديسمبر) الرقم بإشارته — مفيش Math.abs — زي الهاتف. */}
                {statement.unknownRows > 0 ? 'غير معروف' : formatCurrency(statement.balance)}
              </p>
              {/* tip31: الرصيد والحكم ما يتقالوش محسومين وفيه مستند مجهول. الرقم يفضل (المعروف)،
                  والحكم بيقول إنه مش محسوم — بدل ما يقول «مسدد» على مستند مش مقروء. */}
              <p className={`text-xs mt-1 ${statement.unknownRows > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-slate-400'}`} data-statement-verdict={statement.unknownRows > 0 ? 'unsettled' : 'settled'}>
                {statement.verdictText}
              </p>
              {/* (١٤ ديسمبر) «دفعة زيادة» بيان مش رقم في الرصيد. */}
              {(statement as any).overpaid && (
                <p className="text-xs mt-1 text-blue-700 dark:text-blue-300" data-overpaid-note="1">
                  دفعة زيادة: {formatCurrency((statement as any).overpaid.amount)}
                  {(statement as any).overpaid.date ? ` بتاريخ ${formatDate((statement as any).overpaid.date)}` : ''} — مش داخلة في الرصيد.
                </p>
              )}
            </div>
          </div>

          {repOpeningLines.length > 0 && (
            <div className="bg-surface rounded-2xl p-5 shadow-soft border border-slate-100 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="font-bold">بضاعة أول المدة باسمه — دَين على المحل له</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  الإجمالي: <span className="font-bold">{repOpeningQty}</span> وحدة بقيمة <span className="font-bold">{repOpeningValue}</span>
                  {repOpeningUnknownLines > 0 && (
                    <span className="text-amber-700 dark:text-amber-300"> (و{repOpeningUnknownLines} سطر بتكلفة غير معروفة، مش محسوب)</span>
                  )}
                </p>
              </div>
              <p className="text-xs text-slate-500">
                مسجّلة في مستند {repOpeningLines[0].docNumber || '—'} بتاريخ {repOpeningLines[0].openingDate || '—'} — داخلة في رصيده وكشفه، والمدفوعات والمرتجعات تنقصها.
              </p>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800">
                  <tr>
                    <th className="text-right p-2.5 font-medium">الصنف</th>
                    <th className="text-right p-2.5 font-medium">الكمية</th>
                    <th className="text-right p-2.5 font-medium">تكلفة الوحدة</th>
                    <th className="text-right p-2.5 font-medium">القيمة</th>
                  </tr>
                </thead>
                <tbody>
                  {repOpeningLines.map(l => (
                    <tr key={l.id} className="border-t border-slate-100 dark:border-slate-700">
                      <td className="p-2.5">{l.productName}</td>
                      <td className="p-2.5 font-bold">{l.quantity}</td>
                      <td className="p-2.5">{l.unitCost == null ? 'غير معروف' : l.unitCost}</td>
                      <td className="p-2.5 font-bold">{l.unitCost == null ? 'غير معروف' : l.quantity * l.unitCost}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800">
                <tr>
                  <th className="text-right p-3 font-medium">التاريخ</th>
                  <th className="text-right p-3 font-medium">النوع</th>
                  <th className="text-right p-3 font-medium">المرجع</th>
                  <th className="text-right p-3 font-medium">مدين</th>
                  <th className="text-right p-3 font-medium">دائن</th>
                  <th className="text-right p-3 font-medium">الرصيد</th>
                  <th className="text-right p-3 font-medium">ملاحظات</th>
                </tr>
              </thead>
              <tbody>
                {Number(statement.openingBalance) !== 0 && (
                  <tr className="border-t border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
                    <td className="p-3"></td>
                    <td className="p-3 font-medium">رصيد ما قبل الفترة</td>
                    <td className="p-3"></td>
                    <td className="p-3">{Number(statement.openingBalance) > 0 ? formatCurrency(Number(statement.openingBalance)) : ''}</td>
                    <td className="p-3">{Number(statement.openingBalance) < 0 ? formatCurrency(Math.abs(Number(statement.openingBalance))) : ''}</td>
                    <td className="p-3 font-bold">{formatCurrency(Number(statement.openingBalance))}</td>
                    <td className="p-3 text-slate-500">رصيد افتتاحي</td>
                  </tr>
                )}
                {statement.rows.length === 0 ? (
                  <tr><td colSpan={7} className="p-8 text-center text-slate-400">لا توجد حركات في هذه الفترة</td></tr>
                ) : statement.rows.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100 dark:border-slate-700">
                    <td className="p-3">{formatDate(r.date)}</td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        r.type === 'استلام بضاعة' ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300' :
                        r.type === 'مرتجع بضاعة' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' :
                        'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                      }`}>{r.type}</span>
                    </td>
                    <td className="p-3 font-mono text-xs">{r.ref}</td>
                    <td className="p-3 text-orange-600 font-medium">{r.debit === null ? 'غير معروف' : (r.debit ? formatCurrency(r.debit) : '—')}</td>
                    <td className="p-3 text-green-600 font-medium">{r.credit === null ? 'غير معروف' : (r.credit ? formatCurrency(r.credit) : '—')}</td>
                    <td className={`p-3 font-bold ${r.balance > 0 ? 'text-orange-600' : r.balance < 0 ? 'text-blue-600' : ''}`}>
                      {formatCurrency(r.balance)}
                    </td>
                    <td className="p-3 text-xs text-slate-500 max-w-[200px] truncate">{visibleNotes(r) || '—'}</td>
                  </tr>
                ))}
              </tbody>
              {statement.rows.length > 0 && (
                <tfoot className="bg-slate-50 dark:bg-slate-800 font-bold">
                  <tr>
                    <td className="p-3" colSpan={3}>الإجمالي</td>
                    <td className="p-3 text-orange-600">{formatCurrency(statement.totalDebit)}</td>
                    <td className="p-3 text-green-600">{formatCurrency(statement.totalCredit)}</td>
                    <td className="p-3">{formatCurrency(statement.balance)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <p className="text-xs text-slate-400 text-center">
            
          </p>
        </>
      )}
    </div>
  );
}
