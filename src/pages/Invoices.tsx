import { useWriteForm } from '../lib/useWriteForm';
import { useState } from 'react';
import { Plus, Search, Trash2, FileText, Pencil, Printer, Download } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { formatCurrency, formatDate, todayLocalDate, includesArabic } from '../lib/utils';
import { Link } from 'react-router-dom';
import { allMoneyMarks } from '../lib/moneyMarks';
import { moneyMarkNodes } from '../components/MoneyMarkList';
import { getInvoiceUnreadablePriceLines } from '../lib/accounting';
import { SAVING_STOPPED_NOTICE, savingStopped } from '../lib/licenseUi';
import { appAlert } from '../lib/dialogs';
import { printInvoiceSheet, exportInvoiceSheetPdf, shareInvoiceWhatsapp } from '../lib/invoicePrint';
import { Pager, usePaged } from '../components/Pager';
import { ensureInvoiceItems } from '../db/storage';

export default function Invoices() {
  const submitWrite = useWriteForm();
  const { data, deleteInvoice, resolveMoneyMark, markInvoicePrinted } = useApp();
  const [search, setSearch] = useState('');

  // المرحلة 4 · بند 14: الورقة بتتبني في `invoicePrint.ts` (بترفض برسالة مسمّاة لو الفاتورة
  // فيها سطر مبلغه مش رقم)، والمقاس بيتحدد هناك في مكان واحد. الشاشة بتنادي وخلاص.
  // قرار المالك (١١/١٢): بعد نجاح الطبع بنختم وقت الطبع — فتعديل بعده يبان على الورق
  // («نسخة معدّلة — استبدل القديمة»). الختم ما بيحصلش لو الطبع فشل.
  const handlePrintInvoice = (inv: (typeof data.invoices)[number]) => submitWrite('markPrinted:' + inv.id, async write => {
    try { await ensureInvoiceItems([inv.id], data); } catch (e: any) { appAlert(String(e?.message || e)); return; }
    const res = await printInvoiceSheet(inv, data);
    if (res?.ok) await write(() => markInvoicePrinted(inv.id));
    return res;
  });
  const handleWhatsappInvoice = (inv: (typeof data.invoices)[number]) => submitWrite('whatsappInvoice:' + inv.id, async write => {
    try { await ensureInvoiceItems([inv.id], data); } catch (e: any) { appAlert(String(e?.message || e)); return; }
    const res: any = await shareInvoiceWhatsapp(inv, data);
    if (res?.ok) await write(() => markInvoicePrinted(inv.id));
    return res;
  });
  const handleExportInvoicePdf = (inv: (typeof data.invoices)[number]) => submitWrite('markPrintedPdf:' + inv.id, async write => {
    try { await ensureInvoiceItems([inv.id], data); } catch (e: any) { appAlert(String(e?.message || e)); return; }
    const res: any = await exportInvoiceSheetPdf(inv, data);
    if (!res || res.ok !== false) await write(() => markInvoicePrinted(inv.id));
    return res;
  });

  const filtered = data.invoices.filter(i =>
    includesArabic(i.number, search) || includesArabic(i.customerName, search)
  ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const paged = usePaged(filtered, search);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">فواتير البيع</h2>
          <p className="text-sm text-slate-500">{data.invoices.length} فاتورة</p>
        </div>
        {/* بند 27 (قرار 22:31): المدخل بيفتح شاشة كتابة، فلازم يقول إن الحفظ متوقف قبلها. */}
        {savingStopped(data.license) ? (
          <span
            data-saving-stopped="invoices"
            title={SAVING_STOPPED_NOTICE}
            aria-disabled="true"
            className="flex items-center gap-2 bg-slate-200 dark:bg-slate-800 text-slate-500 px-4 py-2.5 rounded-xl font-medium cursor-not-allowed"
          >
            <Plus className="w-4 h-4" /> فاتورة جديدة
          </span>
        ) : (
          <Link to="/invoices/new" className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
            <Plus className="w-4 h-4" /> فاتورة جديدة
          </Link>
        )}
      </div>

      {savingStopped(data.license) && (
        <p data-saving-stopped-notice="invoices" className="text-sm text-red-800 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl px-3 py-2">
          {SAVING_STOPPED_NOTICE}
        </p>
      )}

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث برقم الفاتورة أو العميل..."
          autoComplete="off"
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm" />
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-4 font-medium">رقم الفاتورة</th>
              <th className="text-right p-4 font-medium">العميل</th>
              <th className="text-right p-4 font-medium">التاريخ</th>
              <th className="text-right p-4 font-medium">الإجمالي</th>
              <th className="text-right p-4 font-medium">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-slate-400">لا توجد فواتير</td></tr>
            ) : paged.pageRows.map(inv => (
              <tr key={inv.id} className="border-t border-slate-100 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <td className="p-4 font-medium flex items-center gap-2"><FileText className="w-4 h-4 text-secondary" />{inv.number}{(inv as any).dataDamaged && (<span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 font-bold">بنودها لا تُقرأ</span>)}{getInvoiceUnreadablePriceLines(inv).count > 0 && (<span title="سطر بسعر غير مقروء — القيمة غير معروفة" className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 font-bold">سطر بسعر غير مقروء — القيمة غير معروفة ({getInvoiceUnreadablePriceLines(inv).count})</span>)}{Array.isArray((data as any).duplicateNumberIds) && (data as any).duplicateNumberIds.includes(inv.id) && (
                  <span
                    title={`رقم مكرر: الفاتورة رقم «${inv.number}» للعميل ${inv.customerName} بتاريخ ${formatDate(inv.date)}. أضف ملاحظة تميّزها عن التوأم (رقم الورق مثلاً) من شاشة التعديل، حتى تطابقها بالسجل الورقي.`}
                    className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 font-bold"
                  >رقم مكرر</span>
                )}</td>
                <td className="p-4">{inv.customerName}</td>
                <td className="p-4">{formatDate(inv.date)}{String(inv.date || '').slice(0, 10) > todayLocalDate() && (<span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200 font-bold mr-2">مستقبلي</span>)}</td>
                <td className="p-4 font-bold text-secondary">
                  {formatCurrency(inv.total)}
                  {/* AG-P2-mark-cross-surface: نفس المصدر ونفس العارض — لا حساب خاص بالقائمة */}
                  {moneyMarkNodes(allMoneyMarks(data).filter(m => m.table === 'invoices' && String(m.id) === String(inv.id)), resolveMoneyMark)}
                </td>
                <td className="p-4">
                  <div className="flex gap-2">
                    <button onClick={() => handlePrintInvoice(inv)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700" title="طباعة الفاتورة">
                      <Printer className="w-4 h-4 text-slate-500" />
                    </button>
                    <button onClick={() => handleExportInvoicePdf(inv)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700" title="تصدير PDF">
                      <Download className="w-4 h-4 text-slate-500" />
                    </button>
                    <button onClick={() => handleWhatsappInvoice(inv)} className="p-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold" title="واتساب: حفظ PDF مسمّى ثم فتح واتساب للإرفاق">
                      واتساب
                    </button>
                    <Link to={`/invoices/${inv.id}/edit`} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700" title="تعديل">
                      <Pencil className="w-4 h-4 text-slate-500" />
                    </Link>
                    <button onClick={() => submitWrite('deleteInvoice:' + inv.id, async write => write(() => deleteInvoice(inv.id)))} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30" title="حذف">
                      <Trash2 className="w-4 h-4 text-danger" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />
    </div>
  );
}
