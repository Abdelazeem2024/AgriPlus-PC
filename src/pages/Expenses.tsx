import { useWriteForm } from '../lib/useWriteForm';
import { Pager, usePaged } from '../components/Pager';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useMemo, useState } from 'react';
import { Plus, Search, Trash2, Pencil, Receipt } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { formatCurrency, formatDate, includesArabic, todayLocalDate } from '../lib/utils';
import { appAlert } from '../lib/dialogs';
import SearchSelect from '../components/SearchSelect';
import NumberInput from '../components/NumberInput';
import { readMoney, ambiguousMoneyMessage, unreadableMoneyMessage } from '../lib/amounts';
import { EXPENSE_CATEGORIES, expensesInPeriod, totalExpenses } from '../lib/expenses';
import { liveReturns } from '../lib/returnCancel';
import { cashKeptOf } from '../lib/returnCancel';
import type { Expense } from '../types';
import { amountProblemMessage } from '../lib/fieldTexts';
import { countPhrase } from '../lib/arabicCount';
import { notifyUiPreferencesChanged } from '../lib/uiPreferencesSync';

export default function Expenses() {
  const submitWrite = useWriteForm();
  const { data, addExpense, updateExpense, deleteExpense } = useApp();
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(false);
  useUnsavedWork(show);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState(0);
  const [amountRaw, setAmountRaw] = useState<string | null>(null);
  const [date, setDate] = useState(todayLocalDate);
  const [notes, setNotes] = useState('');
  const [representativeId, setRepresentativeId] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const NEW_CATEGORY = '__new_category__';
  const [customCategories, setCustomCategories] = useState<string[]>(() => {
    try { const raw = JSON.parse(localStorage.getItem('agri-expense-custom-categories') || '[]'); return Array.isArray(raw) ? raw.map(String) : []; }
    catch { return []; }
  });
  const allCategories = Array.from(new Set([...EXPENSE_CATEGORIES, ...customCategories, ...(data.expenses || []).map(e => String(e.category || '').trim()).filter(Boolean)]));
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const period = useMemo(
    () => totalExpenses(data.expenses || [], fromDate || undefined, toDate || undefined),
    [data.expenses, fromDate, toDate]
  );
  const list = expensesInPeriod(data.expenses || [], fromDate || undefined, toDate || undefined)
    .filter(e => includesArabic(e.category, search) || includesArabic(e.notes, search) || includesArabic(e.representativeName, search))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const paged = usePaged(list, search);

  const today = todayLocalDate();
  const cashToday = useMemo(() => {
    const collections = (data.collections || [])
      .filter(c => String(c.date || '').slice(0, 10) === today)
      .reduce((x, c) => x + (Number(c.amount) || 0), 0);
    const refunds = liveReturns(data.returns)
      .filter(r => String(r.date || '').slice(0, 10) === today)
      .reduce((x, r) => x + (Number(r.refundAmount) || 0), 0);
    const kept = (data.returns || [])
      .filter(r => String((r as any).cancelledAt || '').slice(0, 10) === today)
      .reduce((x, r) => x + cashKeptOf(r), 0);
    const expenses = (data.expenses || [])
      .filter(e => String(e.date || '').slice(0, 10) === today)
      .reduce((x, e) => x + (Number(e.amount) || 0), 0);
    const repPayments = (data.payments || [])
      .filter(p => String(p.date || '').slice(0, 10) === today)
      .reduce((x, p) => x + (Number(p.amount) || 0), 0);
    return { collections, refunds: refunds + kept, expenses, repPayments, net: collections - refunds - kept - expenses - repPayments };
  }, [data, today]);

  const openNew = (addItem = false) => {
    setEditing(null); setCategory(addItem ? NEW_CATEGORY : EXPENSE_CATEGORIES[0]); setNewCategory('');
    setAmount(0); setAmountRaw(null);
    setDate(todayLocalDate()); setNotes(''); setRepresentativeId(''); setShow(true);
  };
  const openEdit = (e: Expense) => {
    setEditing(e); setCategory(e.category); setAmount(Number(e.amount) || 0); setAmountRaw(null);
    setDate(String(e.date).slice(0, 10)); setNotes(e.notes || ''); setRepresentativeId(e.representativeId || ''); setNewCategory(''); setShow(true);
  };

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    return submitWrite('submitExpense', async (write) => {
      const amountRead = readMoney(amountRaw ?? String(amount));
      if (amountRead.ambiguous) { appAlert(ambiguousMoneyMessage(amountRead.raw, amountRead.ambiguous)); return; }
      if (!amountRead.ok) { appAlert(unreadableMoneyMessage('مبلغ المصروف', amountRead.raw)); return; }
      if (!(Number(amountRead.value) > 0)) { appAlert(amountProblemMessage('مبلغ المصروف', Number(amountRead.value))); return; }
      let finalCategory = category;
      if (category === NEW_CATEGORY) {
        finalCategory = newCategory.trim().replace(/\s+/g, ' ');
        if (!finalCategory) { appAlert('اكتب اسم الصنف الجديد'); return; }
        if (finalCategory.length > 60) { appAlert('اسم الصنف طويل — ٦٠ حرفًا كحد أقصى'); return; }
        if (finalCategory === NEW_CATEGORY) { appAlert('اختر اسمًا آخر للصنف'); return; }
        const existing = allCategories.find(c => c.trim().toLowerCase() === finalCategory.toLowerCase());
        if (existing) finalCategory = existing;
        else {
          const next = [...customCategories, finalCategory].slice(-500); // B4: نفس حد الأرشيف والكاش
          setCustomCategories(next);
          try { localStorage.setItem('agri-expense-custom-categories', JSON.stringify(next)); notifyUiPreferencesChanged(); } catch { /* الصنف يبقى في المصروف نفسه */ }
        }
      }
      const rep = data.representatives.find(r => r.id === representativeId);
      if (finalCategory === 'عمولة مندوب' && !rep) { appAlert('اختر المندوب لعمولة المندوب'); return; }
      const payload = {
        category: finalCategory, amount: amountRead.value as any, date, notes,
        ...(finalCategory === 'عمولة مندوب' && rep ? { representativeId: rep.id, representativeName: rep.name } : { representativeId: '', representativeName: '' })
      };
      const ok = await write(() => editing ? updateExpense(editing.id, payload) : addExpense(payload));
      if (!ok) return;
      setShow(false); setEditing(null);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">المصروفات</h2>
          <p className="text-sm text-slate-500">
            {countPhrase(list.length, { zero: 'لا مصروفات', one: 'مصروف واحد', two: 'مصروفان', few: 'مصروفات', many: 'مصروفاً' })} — الإجمالي {formatCurrency(period.total)}
            {period.unreadable > 0 ? ` (${period.unreadable} مبلغ غير مقروء مستبعد)` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => openNew(true)} data-add-expense-item="1" className="flex items-center gap-2 bg-surface border border-slate-300 dark:border-slate-600 px-4 py-2.5 rounded-xl font-medium">
            <Plus className="w-4 h-4" /> إضافة صنف
          </button>
          <button onClick={() => openNew()} className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
            <Plus className="w-4 h-4" /> تسجيل مصروف
          </button>
        </div>
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 p-4">
        <h3 className="font-bold flex items-center gap-2"><Receipt className="w-4 h-4 text-teal-500" /> خزنة اليوم</h3>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-3 text-sm">
          <div>تحصيلات<div className="font-bold tabular-nums">{formatCurrency(cashToday.collections)}</div></div>
          <div>مستردات<div className="font-bold tabular-nums">{formatCurrency(cashToday.refunds)}</div></div>
          <div>مصروفات<div className="font-bold tabular-nums">{formatCurrency(cashToday.expenses)}</div></div>
          <div>دفعات مندوبين<div className="font-bold tabular-nums">{formatCurrency(cashToday.repPayments)}</div></div>
          <div>الصافي<div className="font-bold tabular-nums">{formatCurrency(cashToday.net)}</div></div>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative max-w-md flex-1">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث..."
            autoComplete="off"
            className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm" />
        </div>
        <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)}
          className="px-3 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-sm" />
        <input type="date" value={toDate} onChange={e => setToDate(e.target.value)}
          className="px-3 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-sm" />
      </div>

      {period.byCategory.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {period.byCategory.map(c => (
            <span key={c.category} className="text-xs bg-slate-100 dark:bg-slate-700 rounded-full px-3 py-1">
              {c.category}: <b className="tabular-nums">{formatCurrency(c.total)}</b>
            </span>
          ))}
        </div>
      )}

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-slate-500 border-b border-slate-100 dark:border-slate-700">
              <th className="p-4 text-right">التاريخ</th>
              <th className="p-4 text-right">الفئة</th>
              <th className="p-4 text-right">المبلغ</th>
              <th className="p-4 text-right">المندوب</th>
              <th className="p-4 text-right">ملاحظات</th>
              <th className="p-4"></th>
            </tr>
          </thead>
          <tbody>
            {paged.pageRows.map(e => (
              <tr key={e.id} className="border-b border-slate-50 dark:border-slate-800">
                <td className="p-4">{formatDate(e.date)}</td>
                <td className="p-4 font-medium">{e.category}</td>
                <td className="p-4 font-bold tabular-nums">{formatCurrency(Number(e.amount) || 0)}</td>
                <td className="p-4">{e.representativeName || '—'}</td>
                <td className="p-4 text-slate-500">{e.notes || '—'}</td>
                <td className="p-4 whitespace-nowrap">
                  <button onClick={() => openEdit(e)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700">
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button onClick={() => submitWrite('deleteExpense:' + e.id, async write => write(() => deleteExpense(e.id)))} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30">
                    <Trash2 className="w-4 h-4 text-danger" />
                  </button>
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr><td colSpan={6} className="p-6 text-center text-slate-400">لا مصروفات</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Pager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />
      {show && (
        <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4" onClick={() => setShow(false)}>
          <form onClick={e => e.stopPropagation()} onSubmit={submit} className="bg-surface rounded-2xl p-6 w-full max-w-md shadow-xl space-y-4">
            <h3 className="text-lg font-bold">{editing ? 'تعديل مصروف' : 'تسجيل مصروف'}</h3>
            <select value={category} onChange={e => setCategory(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none">
              {allCategories.map(c => <option key={c} value={c}>{c}</option>)}
              <option value={NEW_CATEGORY}>إضافة صنف جديد…</option>
            </select>
            {category === NEW_CATEGORY && (
              <input autoFocus value={newCategory} onChange={e => setNewCategory(e.target.value)}
                placeholder="اسم الصنف الجديد" maxLength={60} data-new-expense-category="1"
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            )}
            {(category === 'عمولة مندوب' || (category === NEW_CATEGORY && newCategory.trim() === 'عمولة مندوب')) && (
              <SearchSelect
                value={representativeId}
                display={data.representatives.find(r => r.id === representativeId)?.name || ''}
                placeholder="ابحث عن المندوب..."
                options={data.representatives.map(r => ({ id: r.id, label: r.name }))}
                onQueryChange={() => setRepresentativeId('')}
                onPick={(id) => setRepresentativeId(id)}
              />
            )}
            <NumberInput min={0} showStored value={amount} onChange={setAmount} onRawText={setAmountRaw}
              fieldLabel="مبلغ المصروف" placeholder="المبلغ"
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary tabular-nums" />
            <input type="date" value={date} onChange={e => setDate(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
            <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="ملاحظات" rows={2}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
            <div className="flex gap-3">
              <button type="submit" className="flex-1 bg-accent-bg text-white py-2.5 rounded-xl font-medium">حفظ</button>
              <button type="button" onClick={() => setShow(false)} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl">إلغاء</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
