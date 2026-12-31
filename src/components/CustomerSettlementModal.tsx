import { useMemo, useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { useWriteForm } from '../lib/useWriteForm';
import SearchSelect from './SearchSelect';
import NumberInput from './NumberInput';
import { formatCurrency, formatDate, todayLocalDate } from '../lib/utils';
import { getCustomerBalance, getCustomerBalanceMap } from '../lib/accounting';
import { readMoney, ambiguousMoneyMessage, unreadableMoneyMessage } from '../lib/amounts';
import { settlementOverBalanceMessage, settlementBalancePreview } from '../lib/customerSettlement';
import { appAlert, appConfirm } from '../lib/dialogs';
import type { CustomerSettlement } from '../types';

/**
 * تسوية عميل (قرار المالك 2026-12-29): زر «تسوية عميل» أعلى صفحة العملاء.
 * بحث ذكي بالتطبيع العربي واختيار صريح (لا اختيار تلقائي عند تشابه الأسماء)،
 * مبلغ وتاريخ، ومعاينة الرصيد قبل/بعد قبل الحفظ. التسوية خصم من المديونية
 * فقط — ليست تحصيلاً نقدياً.
 */
export default function CustomerSettlementModal({ onClose }: { onClose: () => void }) {
  const submitWrite = useWriteForm();
  const { data, addCustomerSettlement, updateCustomerSettlement, deleteCustomerSettlement } = useApp();
  const [customerId, setCustomerId] = useState('');
  const [amount, setAmount] = useState(0);
  const [amountRaw, setAmountRaw] = useState<string | null>(null);
  const [date, setDate] = useState(todayLocalDate);
  const [notes, setNotes] = useState('');
  const [editing, setEditing] = useState<CustomerSettlement | null>(null);

  const balanceMap = useMemo(() => getCustomerBalanceMap(data.customers, data), [data]);
  const customer = data.customers.find(c => c.id === customerId) || null;
  // عند التعديل الرصيد «قبل» يستبعد التسوية القديمة — نفس حكم المتجر.
  const balanceBefore = customer
    ? getCustomerBalance(customer, editing
      ? { ...data, customerSettlements: (data.customerSettlements || []).filter(s => s.id !== editing.id) }
      : data)
    : 0;
  const amountRead = readMoney(amountRaw ?? String(amount));
  const previewAmount = amountRead.ok ? Number(amountRead.value) : 0;
  const preview = settlementBalancePreview(balanceBefore, previewAmount);

  const settlements = useMemo(
    () => [...(data.customerSettlements || [])].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt))),
    [data.customerSettlements]
  );

  const resetForm = () => {
    setEditing(null); setCustomerId(''); setAmount(0); setAmountRaw(null);
    setDate(todayLocalDate()); setNotes('');
  };

  const openEdit = (s: CustomerSettlement) => {
    setEditing(s); setCustomerId(s.customerId);
    setAmount(Number(s.amount) || 0); setAmountRaw(null);
    setDate(String(s.date || todayLocalDate())); setNotes(String(s.notes || ''));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('customerSettlement', async (write) => {
      if (!customer) { appAlert('اختر العميل أولاً من نتائج البحث — التسوية ما بتتحفظش من غير عميل.'); return; }
      if (amountRead.ambiguous) { appAlert(ambiguousMoneyMessage(amountRead.raw, amountRead.ambiguous)); return; }
      if (!amountRead.ok) { appAlert(unreadableMoneyMessage('مبلغ التسوية', amountRead.raw)); return; }
      if (!(Number(amountRead.value) > 0)) { appAlert('أدخل مبلغ تسوية أكبر من صفر — التسوية بصفر أو بالسالب ما بتتحفظش.'); return; }
      if (!date) { appAlert('اختر تاريخ التسوية.'); return; }
      const over = settlementOverBalanceMessage(customer.name, balanceBefore, Number(amountRead.value), data.settings.currency);
      if (over && !appConfirm(over)) return;
      const payload = {
        customerId: customer.id, customerName: customer.name,
        amount: Number(amountRead.value), date, notes
      };
      const ok = editing
        ? await write(() => updateCustomerSettlement(editing.id, payload, { overBalanceConfirmed: true }))
        : await write(() => addCustomerSettlement(payload, { overBalanceConfirmed: true }));
      if (!ok) return;
      resetForm();
    });
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-surface rounded-2xl p-6 w-full max-w-lg shadow-xl space-y-4 max-h-[90vh] overflow-y-auto" data-customer-settlement-modal="1">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">{editing ? 'تعديل تسوية عميل' : 'تسوية عميل'}</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"><X className="w-4 h-4" /></button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">خصم من مديونية العميل فقط — مش تحصيل نقدي، ومش بيأثر على الخزينة أو المخزون.</p>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="text-xs text-slate-500 block mb-1">العميل *</label>
            <SearchSelect
              value={customerId}
              display={customer?.name || ''}
              placeholder="ابحث عن العميل بالاسم أو الهاتف..."
              options={data.customers.map(c => ({
                id: c.id, label: c.name,
                sub: [c.phone, c.region, `الرصيد ${formatCurrency(balanceMap.get(String(c.id)) ?? 0)}`].filter(Boolean).join(' · ')
              }))}
              onQueryChange={() => setCustomerId('')}
              onPick={(id) => setCustomerId(id)}
            />
            {!customer && <span className="text-[11px] text-slate-400">اختر العميل بنفسك من النتائج — مفيش اختيار تلقائي لو الأسماء متشابهة.</span>}
          </div>
          <div>
            <label className="text-xs text-slate-500 block mb-1">مبلغ التسوية *</label>
            <NumberInput value={amount} onChange={setAmount} onRawText={setAmountRaw}
              fieldLabel="مبلغ التسوية" placeholder="0"
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary tabular-nums" />
          </div>
          <div>
            <label className="text-xs text-slate-500 block mb-1">تاريخ التسوية *</label>
            <input type="date" lang="ar-EG" value={date} onChange={e => setDate(e.target.value)} required
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
          </div>
          <input value={notes} onChange={e => setNotes(e.target.value)} placeholder="ملاحظات (اختياري)"
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
          {customer && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-sm tabular-nums" data-settlement-preview="1">
              <div className="flex justify-between"><span>رصيد «{customer.name}» قبل التسوية</span><strong>{formatCurrency(preview.before)}</strong></div>
              <div className="flex justify-between"><span>مبلغ التسوية</span><strong>{formatCurrency(previewAmount)}</strong></div>
              <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-1 mt-1">
                <span>الرصيد بعد التسوية</span>
                <strong>{preview.after < 0 ? `${formatCurrency(Math.abs(preview.after))} لصالحه` : formatCurrency(preview.after)}</strong>
              </div>
            </div>
          )}
          <div className="flex gap-3 pt-1">
            <button type="submit" className="flex-1 bg-accent-bg text-white py-2.5 rounded-xl font-medium hover:bg-emerald-600">حفظ</button>
            {editing
              ? <button type="button" onClick={resetForm} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl font-medium">إلغاء التعديل</button>
              : <button type="button" onClick={onClose} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl font-medium">إلغاء</button>}
          </div>
        </form>

        {settlements.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-700">
            <h4 className="text-sm font-bold mb-2">تسويات مسجلة ({settlements.length})</h4>
            <div className="space-y-1">
              {settlements.map(s => (
                <div key={s.id} className="flex items-center justify-between gap-2 text-sm rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800">
                  <span className="min-w-0">
                    <span className="font-medium">{s.customerName}</span>
                    <span className="text-slate-500 dark:text-slate-400"> · {formatDate(s.date)} · </span>
                    <strong className="tabular-nums">{formatCurrency(Number(s.amount) || 0)}</strong>
                    {s.notes ? <span className="text-slate-500 dark:text-slate-400"> · {s.notes}</span> : null}
                  </span>
                  <span className="flex gap-1 shrink-0">
                    <button type="button" title="تعديل التسوية" onClick={() => openEdit(s)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"><Pencil className="w-4 h-4 text-slate-500" /></button>
                    <button type="button" title="حذف التسوية" onClick={() => submitWrite('deleteCustomerSettlement:' + s.id, async write => { const ok = await write(() => deleteCustomerSettlement(s.id)); if (ok && editing?.id === s.id) resetForm(); })} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30"><Trash2 className="w-4 h-4 text-danger" /></button>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
