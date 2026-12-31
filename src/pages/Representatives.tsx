import { useWriteForm } from '../lib/useWriteForm';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Pencil, Trash2, FileText, Phone } from 'lucide-react';
import { useApp } from '../store/AppContext';
import type { Representative } from '../types';
import { formatCurrency, includesArabic } from '../lib/utils';
import { getRepresentativeBalance, documentMismatchDetail } from '../lib/accounting';
import { appAlert } from '../lib/dialogs';
import NumberInput from '../components/NumberInput';

export default function Representatives() {
  const submitWrite = useWriteForm();
  const { data, addRepresentative, updateRepresentative, deleteRepresentative } = useApp();
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  useUnsavedWork(showForm);
  const [editing, setEditing] = useState<Representative | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', company: '', openingBalance: 0, openingBalanceDate: '' });
  const [openingBalanceRaw, setOpeningBalanceRaw] = useState('');

  const filtered = data.representatives.filter(r =>
    includesArabic(r.name, search) || includesArabic(r.phone, search) || includesArabic(r.company, search)
  );

  const openAdd = () => {
    setEditing(null);
    setForm({ name: '', phone: '', company: '', openingBalance: 0, openingBalanceDate: '' });
    setShowForm(true);
  };

  const openEdit = (r: Representative) => {
    setEditing(r);
    setForm({ name: r.name, phone: r.phone, company: r.company || '', openingBalance: Number((r as any).openingBalance) || 0, openingBalanceDate: String((r as any).openingBalanceDate || '') });
    setShowForm(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('handleSubmit', async (write) => {
    if (!form.name.trim()) {
      appAlert('أدخل اسم المندوب');
      return;
    }
    // AG-P1-13: الرفض يُبقي النموذج مفتوحاً بما فيه
    const ok = editing
      ? await write(() => updateRepresentative(editing.id, { ...form, openingBalance: (openingBalanceRaw.trim() ? openingBalanceRaw : form.openingBalance) as any, region: editing.region || '', notes: editing.notes || '' }))
      : await write(() => addRepresentative({ ...form, openingBalance: (openingBalanceRaw.trim() ? openingBalanceRaw : form.openingBalance) as any, region: '', notes: '' }));
    if (!ok) return;
    setShowForm(false);
  });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">المندوبون</h2>
          <p className="text-sm text-slate-500">{data.representatives.length} مندوب</p>
        </div>
        <button onClick={openAdd} className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
          <Plus className="w-4 h-4" /> إضافة مندوب
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالاسم أو الهاتف أو الشركة..."
          autoComplete="off"
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm" />
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-4 font-medium">الاسم</th>
              <th className="text-right p-4 font-medium">الهاتف</th>
              <th className="text-right p-4 font-medium">الشركة</th>
              <th className="text-right p-4 font-medium">الرصيد</th>
              <th className="text-right p-4 font-medium">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-slate-400">لا يوجد مندوبون</td></tr>
            ) : filtered.map(r => {
              const bal = getRepresentativeBalance(r.id, data);
              return (
                <tr key={r.id} className="border-t border-slate-100 dark:border-slate-700">
                  <td className="p-4 font-medium">{r.name}</td>
                  <td className="p-4"><span className="flex items-center gap-1"><Phone className="w-3.5 h-3.5 text-slate-400" />{r.phone || '—'}</span></td>
                  <td className="p-4">{r.company || '—'}</td>
                  <td className={`p-4 font-bold ${bal.balance > 0 ? 'text-orange-600' : 'text-slate-500'}`}>
                    {formatCurrency(bal.balance)}
                    {/* ١١ ديسمبر: الرقم واللون بلا كلمة اتجاه — «3,800» بالبرتقالي مش بتقول مين مدين لمين.
                        حكم المالك 11:26: المندوب مندوب الشركة اللي المحل بيشتري منها ⇒ موجب = له عند المحل. */}
                    <span className="block text-[10px] font-normal text-slate-500 dark:text-slate-400" data-rep-direction="1">
                      {bal.balance > 0 ? 'له عند المحل' : bal.balance < 0 ? 'عليه للمحل' : 'مسدد'}
                    </span>
                    {((bal as any).unknownPayments > 0) && (
                      <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300">
                        الحكم مش محسوم — {(bal as any).unknownPayments} دفعة مبلغها غير مقروء
                      </span>
                    )}
                    {(bal.unknownReceipts > 0 || bal.unknownReturns > 0) && (
                      <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300" data-rep-unknown-docs="1">
                        الرصيد مش شامل {bal.unknownReceipts + bal.unknownReturns} مستند قيمته غير مقروءة ({bal.unknownReceipts} استلام، {bal.unknownReturns} مرتجع)
                      </span>
                    )}
                    {(bal as any).unknownOpeningBalance && (
                      <span className="block text-[11px] text-amber-600 dark:text-amber-400">
                        رصيد افتتاحي غير مقروء «{(bal as any).openingBalanceRaw}» — الرصيد جزئي ومش شامل الافتتاحي
                      </span>
                    )}
                    {(bal as any).documentMismatches?.length > 0 && (
                      <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300" data-rep-mismatch="1">
                        اختلاف إجمالي مستند: {(bal as any).documentMismatches.map((m: any) => `${m.label}: ${documentMismatchDetail(m)}`).join('؛ ')}
                      </span>
                    )}
                    {bal.unknownOpeningLines > 0 && (
                      <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300" data-rep-unknown-opening="1">
                        الرصيد مش شامل {bal.unknownOpeningLines} سطر بضاعة أول مدة بتكلفة غير معروفة
                      </span>
                    )}
                  </td>
                  <td className="p-4">
                    <div className="flex gap-2">
                      <Link to={`/representatives/${r.id}/statement`} title="كشف حساب" className="p-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30">
                        <FileText className="w-4 h-4 text-blue-500" />
                      </Link>
                      <button onClick={() => openEdit(r)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"><Pencil className="w-4 h-4 text-slate-500" /></button>
                      <button onClick={() => submitWrite('deleteRepresentative:' + r.id, async write => write(() => deleteRepresentative(r.id)))} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30"><Trash2 className="w-4 h-4 text-danger" /></button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4" onClick={() => setShowForm(false)}>
          <form onClick={e => e.stopPropagation()} onSubmit={handleSubmit} className="bg-surface rounded-2xl p-6 w-full max-w-md shadow-xl space-y-4">
            <h3 className="text-lg font-bold">{editing ? 'تعديل مندوب' : 'إضافة مندوب'}</h3>
            <input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
              placeholder="اسم المندوب" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })}
              placeholder="رقم الهاتف" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <input value={form.company} onChange={e => setForm({ ...form, company: e.target.value })}
              placeholder="اسم الشركة" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <label className="text-sm block">الرصيد الافتتاحي
              <NumberInput showStored value={form.openingBalance} onChange={v => setForm({ ...form, openingBalance: v })} onRawText={setOpeningBalanceRaw}
                fieldLabel="الرصيد الافتتاحي للمندوب" placeholder="0"
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary mt-1" />
            </label>
            <label className="text-sm block">تاريخ السريان
              <input type="date" lang="ar-EG" value={form.openingBalanceDate} onChange={e => setForm({ ...form, openingBalanceDate: e.target.value })}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none mt-1" />
            </label>
            <div className="flex gap-3">
              <button type="submit" className="flex-1 bg-accent-bg text-white py-2.5 rounded-xl font-medium">حفظ</button>
              <button type="button" onClick={() => setShowForm(false)} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl">إلغاء</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
