import { useWriteForm } from '../lib/useWriteForm';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { Link } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { Plus, Search, Pencil, Trash2, Phone, MapPin, FileText } from 'lucide-react';
import { useApp } from '../store/AppContext';
import type { Customer } from '../types';
import { formatCurrency, includesArabic } from '../lib/utils';
// فحص التكرار بيقارن الأسماء والأرقام بعد التطبيع (عربي/أرقام هندية/مسافات)
import { deepNormalizeArabic, toWesternDigits } from '../lib/ai/arabicNormalizer';
import { getCustomerBalanceMap, collectCustomerUnreadableAmounts, documentTotalMismatches, documentMismatchNoteText } from '../lib/accounting';
import { moneyMarkNodes } from '../components/MoneyMarkList';
import { allMoneyMarks } from '../lib/moneyMarks';
import NumberInput from '../components/NumberInput';
import { Pager, usePaged } from '../components/Pager';
import { readMoney } from '../lib/amounts';
import { appAlert, appConfirm } from '../lib/dialogs';
import CustomerSettlementModal from '../components/CustomerSettlementModal';

export default function Customers() {
  const submitWrite = useWriteForm();
  const { data, addCustomer, updateCustomer, deleteCustomer, resolveMoneyMark } = useApp();
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showSettlement, setShowSettlement] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState<{ name: string; phone: string; address: string; region: string; notes: string; status: 'active' | 'inactive'; openingBalance: number; openingBalanceDate: string }>({ name: '', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, openingBalanceDate: '' });
  // ٣٩: الرصيد الافتتاحي بيتبعت للمتجر كنص كما كتبه المحل — `addCustomer`/`updateCustomer`
  // بيحرسوه بـ`guardAmbiguousMoney` وبيرفضوا الفراغ («الفراغ لا يُحفظ صفراً»).
  const [openingBalanceRaw, setOpeningBalanceRaw] = useState<string | null>(null);
  useUnsavedWork(showForm || showSettlement);

  const filtered = data.customers.filter(c =>
    includesArabic(c.name, search) || includesArabic(c.phone, search) || includesArabic(c.region, search)
  );
  const paged = usePaged(filtered, search);
  const balanceMap = useMemo(() => getCustomerBalanceMap(data.customers, data), [data]);
  // D2 (1.7.53): علم اختلاف الإجمالي جنب رصيد العميل نفسه — الرصيد على المخزَّن والفرق مسمّى.
  const mismatchByCustomer = useMemo(() => {
    const ownerOf = new Map<string, string>();
    for (const inv of data.invoices || []) ownerOf.set('invoice:' + String(inv.id), String(inv.customerId));
    for (const ret of data.returns || []) ownerOf.set('return:' + String(ret.id), String(ret.customerId));
    const byCustomer = new Map<string, ReturnType<typeof documentTotalMismatches>>();
    for (const m of documentTotalMismatches({ invoices: data.invoices, returns: data.returns })) {
      const cid = ownerOf.get(m.kind + ':' + m.id);
      if (!cid) continue;
      if (!byCustomer.has(cid)) byCustomer.set(cid, []);
      byCustomer.get(cid)!.push(m);
    }
    return byCustomer;
  }, [data]);

  const openAdd = () => {
    setEditing(null);
    setForm({ name: '', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, openingBalanceDate: '' });
    setShowForm(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setForm({ name: c.name, phone: c.phone, address: c.address, region: c.region, notes: c.notes, status: c.status, openingBalance: (c as any).openingBalance ?? '', openingBalanceDate: String((c as any).openingBalanceDate || '') });
    setShowForm(true);
  };

  /**
   * فحص التكرار: نفس العميل مرتين بيسيب رصيده متفرّق على حسابين، وده رقم بيغيّر قرار المحل.
   * بنسأل قبل الحفظ (اسم متطابق، أو نفس رقم الهاتف) — والسؤال بيسمّي العميل الموجود.
   * التعديل على عميل موجود ما بيسألش عن نفسه.
   */
  const findDuplicate = (): { reason: string; name: string } | null => {
    const normName = (v: string) => deepNormalizeArabic(v || '').replace(/\s+/g, ' ').trim();
    const normPhone = (v: string) => toWesternDigits(String(v || '')).replace(/\D/g, '');
    const myName = normName(form.name);
    const myPhone = normPhone(form.phone);
    for (const c of data.customers) {
      if (editing && c.id === editing.id) continue;
      const sameName = myName.length > 0 && normName(c.name) === myName;
      const samePhone = myPhone.length >= 7 && normPhone(c.phone) === myPhone;
      if (sameName || samePhone) {
        return {
          reason: samePhone ? `نفس رقم الهاتف (${form.phone})` : 'نفس الاسم',
          name: c.name
        };
      }
    }
    return null;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('handleSubmit', async (write) => {
    if (!form.name.trim()) return;
    const dup = findDuplicate();
    if (dup) {
      const proceed = appConfirm(
        `فيه عميل مسجّل بنفس البيانات: «${dup.name}» — ${dup.reason}.\n` +
        'لو حفظت، رصيده هيبقى متفرّق على حسابين. تحب تكمّل وتضيف عميل تاني بنفس البيانات؟'
      );
      if (!proceed) return;
    }
    // AG-P1-13: الشاشة تنتظر نتيجة الحفظ ولا تُغلق النموذج إلا إذا قُبل — الرفض يبقي ما كتبه العامل
    // النص بيتبعت للمتجر بس لما الرقم ما يحملهوش (غامض/غير مقروء) — عشان سطر التدقيق
    // ما يقولش «الرصيد اتغيّر» وهو ما اتغيّرش. الغامض بيتبعت كنص والمتجر بيسمّيه.
    const balanceRead = readMoney(openingBalanceRaw ?? form.openingBalance);
    const payload = { ...form, openingBalance: (balanceRead.ok ? form.openingBalance : openingBalanceRaw) as any };
    // حفظ بلا سكوت: لو الحارس رمى، المحل يشوف كلمة بدل ما يقعد يستنى حفظ ما حصلش
    let ok = false;
    try {
      ok = editing ? await write(() => updateCustomer(editing.id, payload)) : await write(() => addCustomer(payload));
    } catch (e) {
      appAlert(`تعذّر الحفظ: ${String((e as any)?.message || e)}` + '\nلم يُحفظ شيء.');
    }
    if (!ok) return;
    setShowForm(false);
  });
  };

  const handleDelete = (id: string) => {
    submitWrite('deleteCustomer:' + id, async write => write(() => deleteCustomer(id)));
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">العملاء</h2>
          <p className="text-sm text-slate-500">{data.customers.length} عميل</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowSettlement(true)} className="flex items-center gap-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 px-4 py-2.5 rounded-xl font-medium hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
            تسوية عميل
          </button>
          <button onClick={openAdd} className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600 transition-colors">
            <Plus className="w-4 h-4" /> إضافة عميل
          </button>
        </div>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="بحث بالاسم أو الهاتف أو المنطقة..."
          autoComplete="off"
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm"
        />
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="text-right p-4 font-medium">الاسم</th>
              <th className="text-right p-4 font-medium">الهاتف</th>
              <th className="text-right p-4 font-medium">المنطقة</th>
              <th className="text-right p-4 font-medium">الرصيد</th>
              <th className="text-right p-4 font-medium">الحالة</th>
              <th className="text-right p-4 font-medium">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-slate-400">لا يوجد عملاء</td></tr>
            ) : paged.pageRows.map(c => {
              const balance = balanceMap.get(String(c.id)) ?? 0;
              const unreadable = collectCustomerUnreadableAmounts(c, data);
              return (
              <tr key={c.id} className="border-t border-slate-100 dark:border-slate-700 customer-row transition-colors duration-100">
                <td className="p-4 font-medium">{c.name}</td>
                <td className="p-4"><div className="flex items-center gap-1"><Phone className="w-3.5 h-3.5 text-slate-400" />{c.phone}</div></td>
                <td className="p-4"><div className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-slate-400" />{c.region || '—'}</div></td>
                <td className="p-4 font-bold">
                  {moneyMarkNodes(allMoneyMarks(data).filter(m => m.table === 'customers' && String(m.id) === String(c.id)), resolveMoneyMark)}
                  {unreadable.total > 0 && (
                    <div className="text-[11px] font-normal text-amber-700 dark:text-amber-400 mt-0.5">
                      {unreadable.total} مبلغ لا يُقرأ مستبعد من رصيده ({unreadable.invoices} فاتورة، {unreadable.collections} تحصيل، {unreadable.settlements} تسوية عميل، {unreadable.returns} مرتجع) — لم يُحسب صفراً. النطاق: رصيد هذا العميل وحده.
                      <ul className="mt-0.5 space-y-0.5">
                        {unreadable.rows.map(r => (
                          <li key={r.table + r.id} data-unreadable-row={`${r.table}:${r.id}`}>
                            {r.label} — النص المخزَّن «{r.raw}»
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {(mismatchByCustomer.get(String(c.id)) || []).length > 0 && (
                    <div className="text-[11px] font-normal text-amber-700 dark:text-amber-400 mt-0.5" data-document-mismatch="customers">
                      {documentMismatchNoteText(mismatchByCustomer.get(String(c.id)) || [])}
                    </div>
                  )}
                  {balance > 0 ? (
                    <span className="text-red-500 dark:text-red-400">{formatCurrency(balance)} عليه</span>
                  ) : balance < 0 ? (
                    <span className="text-emerald-600 dark:text-emerald-400">{formatCurrency(Math.abs(balance))} له</span>
                  ) : (
                    <span className="text-slate-400">متزن</span>
                  )}
                </td>
                <td className="p-4">
                  <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${c.status === 'active' ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-100'}`}>
                    {c.status === 'active' ? 'نشط' : 'متوقف'}
                  </span>
                </td>
                <td className="p-4">
                  <div className="flex gap-2">
                    <Link to={`/customers/${c.id}/statement`} title="كشف حساب" className="p-1.5 rounded-lg customer-action-blue transition-colors duration-100">
                      <FileText className="w-4 h-4 text-blue-500" />
                    </Link>
                    <button onClick={() => openEdit(c)} className="p-1.5 rounded-lg customer-action-neutral transition-colors duration-100"><Pencil className="w-4 h-4 text-slate-500" /></button>
                    <button onClick={() => handleDelete(c.id)} className="p-1.5 rounded-lg customer-action-red transition-colors duration-100"><Trash2 className="w-4 h-4 text-danger" /></button>
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Pager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />

      {showSettlement && <CustomerSettlementModal onClose={() => setShowSettlement(false)} />}

      {showForm && (
        <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4" onClick={() => setShowForm(false)}>
          <form onClick={e => e.stopPropagation()} onSubmit={handleSubmit} className="bg-surface rounded-2xl p-6 w-full max-w-md shadow-xl space-y-4">
            <h3 className="text-lg font-bold">{editing ? 'تعديل عميل' : 'إضافة عميل جديد'}</h3>
            <input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="اسم العميل *" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="رقم الهاتف" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <input value={form.region} onChange={e => setForm({ ...form, region: e.target.value })} placeholder="المنطقة" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="ملاحظات" rows={2} className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <div className="pt-1 border-t border-slate-100 dark:border-slate-700 space-y-3">
              <input value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} placeholder="العنوان (اختياري)" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
              <div>
                <label className="text-xs text-slate-500 block mb-1">رصيد افتتاحي / مديونية سابقة (موجب = عليه، سالب = له)</label>
                {/* مبلغ، ويقبل السالب (سالب = له) — فمفيش حد أدنى بيقصّ الرقم */}
                <NumberInput showStored value={readMoney(form.openingBalance).value ?? 0}
                  initialText={typeof form.openingBalance === 'string' ? form.openingBalance : undefined}
                  onChange={v => setForm({ ...form, openingBalance: v })}
                  onRawText={setOpeningBalanceRaw}
                  fieldLabel="الرصيد الافتتاحي" placeholder="0"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary tabular-nums" />
              </div>
              {/* PC-049: الرصيد الافتاحي بلا تاريخ بيخلي المحاسب يشك في الرقم — الخانة دي
                  بتأرّخ سطر «رصيد افتتاحي» في كشف الحساب. */}
              <div>
                <label className="text-xs text-slate-500 block mb-1">تاريخ سريان الرصيد الافتتاحي</label>
                <input type="date" lang="ar-EG" value={form.openingBalanceDate || ''}
                  onChange={e => setForm({ ...form, openingBalanceDate: e.target.value })}
                  data-opening-balance-date="1"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
                {!form.openingBalanceDate && (
                  <span className="text-[11px] text-slate-400">بلا تاريخ — الكشف هيقول «تاريخ السريان غير محدد»</span>
                )}
              </div>
              {editing && (
                <div>
                  <label className="text-xs text-slate-500 block mb-1">حالة العميل</label>
                  <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value as 'active' | 'inactive' })}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-surface outline-none focus:ring-2 focus:ring-secondary">
                    <option value="active">نشط</option>
                    <option value="inactive">غير نشط (متوقف)</option>
                  </select>
                </div>
              )}
            </div>
            <div className="flex gap-3 pt-2">
              <button type="submit" className="flex-1 bg-accent-bg text-white py-2.5 rounded-xl font-medium hover:bg-emerald-600">حفظ</button>
              <button type="button" onClick={() => setShowForm(false)} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl font-medium">إلغاء</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
