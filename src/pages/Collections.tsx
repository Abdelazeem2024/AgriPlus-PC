import { useWriteForm } from '../lib/useWriteForm';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useState } from 'react';
import { Plus, Search, Trash2, Wallet } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { customerIsStopped } from '../lib/customerRisk';
import { formatCurrency, formatDate, includesArabic, todayLocalDate } from '../lib/utils';
import { appAlert, appConfirm } from '../lib/dialogs';
import { collectedOnInvoice, invoiceRemaining } from '../lib/accounting';
import { liveReturns } from '../lib/returnCancel';
import SearchSelect from '../components/SearchSelect';
import { Pager, usePaged } from '../components/Pager';
import NumberInput from '../components/NumberInput';
import { readMoney, sumAmounts, ambiguousMoneyMessage, unreadableMoneyMessage } from '../lib/amounts';
import { collectionOverpayGate } from '../lib/collectionGate';
import { getCustomerBalance } from '../lib/accounting';
import { readPaymentDate } from '../lib/paymentDate';
import { amountProblemMessage } from '../lib/fieldTexts';

export default function Collections() {
  const submitWrite = useWriteForm();
  const { data, addCollection, deleteCollection } = useApp();
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(false);
  useUnsavedWork(show);
  const [customerId, setCustomerId] = useState('');
  // PC-008 (قرار ١٤ ديسمبر): التحصيل من الشاشة دي كان بيتحفظ بـ`invoiceId` فاضي دايماً،
  // فالفاتورة كانت تطبع «مدفوع 0.00» والفلوس اتقبضت. الخانة بقت موجودة (اختيارية).
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState(0);
  // ٣٩: النص كما كتبه المحل — بيروح للمتجر كنص، وحارسه (`guardAmbiguousMoney`) بيسمّي الغموض.
  const [amountRaw, setAmountRaw] = useState<string | null>(null);
  const [date, setDate] = useState(todayLocalDate);
  const [notes, setNotes] = useState('');

  const list = data.collections
    .filter(c => includesArabic(c.customerName, search) || includesArabic(c.notes, search))
    .sort((a, b) => b.date.localeCompare(a.date));
  const paged = usePaged(list, search);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('submit', async (write) => {
    const customer = data.customers.find(c => c.id === customerId);
    // «1.500» مش مبلغ — يتسأل عنه قبل أي استخدام، مش يتحول ١٫٥
    const amountRead = readMoney(amountRaw ?? String(amount));
    if (amountRead.ambiguous) {
      appAlert(ambiguousMoneyMessage(amountRead.raw, amountRead.ambiguous));
      return;
    }
    if (!amountRead.ok) {
      appAlert(unreadableMoneyMessage('مبلغ التحصيل', amountRead.raw));
      return;
    }
    if (!customer || amount <= 0) {
      appAlert(!customer ? 'اختر عميلاً الأول' : amountProblemMessage('مبلغ التحصيل', amount));
      return;
    }
    // N2-03: التاريخ يُفحص قبل أي سؤال تأكيد — مستقبلي كان بيتسأل «هل تكمّل؟» وبعدين يترفض قاطعاً.
    const dateRead = readPaymentDate(date);
    if (!dateRead.ok) { appAlert(dateRead.message); return; }
    // ١٢ ديسمبر (قارئ B): تحصيل أكبر من المستحق ما بيتحفظش بصامت — بيتقال بالرقمين.
    // N1: سقف واحد وسؤال واحد — تأكيد تجاوز المستحق يغطي عدم الربط، لا سؤالان لنفس الحفظ.
    const overpay = collectionOverpayGate(Number(amountRead.value) || 0, getCustomerBalance(customer, data), data.settings.currency);
    // عالٍ ١٠: متبقي الفاتورة المربوطة بعد تسوياتها — فاتورة 1000 عليها تسوية
    // 400 متبقيها 600 لا 1000، وتحصيل أكبر منها يتسمّى ويتقسم (600 فاتورة +
    // الزيادة على الحساب) بسؤال واحد مع تجاوز الرصيد لا سؤالين.
    const linkedInvoice = invoiceId ? data.invoices.find(i => i.id === invoiceId) : null;
    const linkedRemaining = linkedInvoice
      ? invoiceRemaining(linkedInvoice, data.collections || [], data.returns || [], data.customerSettlements || []).remaining
      : null;
    const amountValue = Number(amountRead.value) || 0;
    const linkedExcessNote = linkedInvoice && linkedRemaining !== null && amountValue > linkedRemaining + 0.005
      ? `المبلغ ${formatCurrency(amountValue)} أكبر من متبقي الفاتورة ${linkedInvoice.number} (${formatCurrency(linkedRemaining)} بعد التسويات المربوطة بها). الزيادة ${formatCurrency(amountValue - linkedRemaining)} هتتسجل دفعة على الحساب، والفاتورة تتسجل بمتبقيها بس.\n`
      : '';
    if (overpay) {
      if (overpay.kind === 'alert') { appAlert(overpay.message); return; }
      if (!appConfirm(linkedExcessNote + (invoiceId ? '' : `التحصيل ده مش مربوط بفاتورة — هيتسجل دفعة على الحساب للعميل «${customer.name}».\n`) + overpay.message)) return;
    } else if (linkedExcessNote) {
      if (!appConfirm(linkedExcessNote + 'تحب تحفظ؟')) return;
    } else if (!invoiceId && !appConfirm(`التحصيل ده مش مربوط بفاتورة — هيتسجل دفعة على الحساب للعميل «${customer.name}». تحب تحفظ؟`)) return;
    // AG-P1-13: لا تُغلق النافذة ولا تُفرَّغ الحقول إلا بعد قبول الحفظ
    const ok = await write(() => addCollection({
      customerId,
      customerName: customer.name,
      // النص الخام لو المستخدم كتبه (`??` مش `||`: الفراغ يفضل فراغ والمتجر يرفضه)
      // الرقم المقروء لو النص سليم (المتجر بيقرا بـreadMoney ويكتب بـroundMoney —
      // roundMoney على نص فيه فاصلة بيرجّع NaN)، والنص الخام لو غامض عشان الحارس يسمّيه.
      amount: (amountRead.ok ? amountRead.value : amountRaw) as any,
      date: dateRead.value,
      invoiceId: invoiceId || '',
      notes
    }, { overpayConfirmed: true }));
    if (!ok) return;
    setShow(false);
    setCustomerId('');
    setInvoiceId('');
    setAmount(0);
    setNotes('');
  });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">التحصيلات</h2>
          <p className="text-sm text-slate-500">{list.length} تحصيل{search ? ' (نتيجة البحث)' : ''} — الإجمالي {formatCurrency(sumAmounts(list, c => c.amount))}</p>
        </div>
        <button onClick={() => { setCustomerId(''); setAmount(0); setAmountRaw(null); setDate(todayLocalDate()); setNotes(''); setShow(true); }} className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
          <Plus className="w-4 h-4" /> تسجيل تحصيل
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث..."
          autoComplete="off"
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm" />
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-4">العميل</th>
              <th className="text-right p-4">التاريخ</th>
              <th className="text-right p-4">المبلغ</th>
              <th className="text-right p-4">ملاحظات</th>
              <th className="text-right p-4">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-slate-400">لا توجد تحصيلات</td></tr>
            ) : paged.pageRows.map(c => (
              <tr key={c.id} className="border-t border-slate-100 dark:border-slate-700">
                <td className="p-4 font-medium flex items-center gap-2"><Wallet className="w-4 h-4 text-secondary" />{c.customerName}</td>
                <td className="p-4">{formatDate(c.date)}</td>
                <td className="p-4 font-bold text-secondary">{formatCurrency(c.amount)}</td>
                <td className="p-4 text-slate-500">{c.notes || '—'}</td>
                <td className="p-4">
                  <button onClick={() => submitWrite('deleteCollection:' + c.id, async write => write(() => deleteCollection(c.id)))} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30">
                    <Trash2 className="w-4 h-4 text-danger" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Pager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />

      {show && (
        <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4" onClick={() => setShow(false)}>
          <form onClick={e => e.stopPropagation()} onSubmit={submit} className="bg-surface rounded-2xl p-6 w-full max-w-md shadow-xl space-y-4">
            <h3 className="text-lg font-bold">تسجيل تحصيل</h3>
            <SearchSelect
              value={customerId}
              display={data.customers.find(c => c.id === customerId)?.name || ''}
              placeholder="ابحث عن العميل..."
              options={data.customers.map(c => ({ id: c.id, label: c.name, sub: customerIsStopped(c) ? 'موقوف — تحصيل فقط' : c.phone }))}
              onQueryChange={() => { setCustomerId(''); setInvoiceId(''); }}
              onPick={(id) => { setCustomerId(id); setInvoiceId(''); }}
            />
            {customerId && (
              <div>
                <label className="text-sm font-medium mb-1 block">ربط بفاتورة (اختياري)</label>
                <SearchSelect
                  value={invoiceId}
                  display={data.invoices.find(i => i.id === invoiceId)?.number || ''}
                  placeholder="ابحث برقم الفاتورة..."
                  // AGP-063 (مقاس المشرف ١١:٢٢): كانت بتعرض **كل** فواتير العميل، فالمسددة
                  // بالكامل بتظهر وتتقبل الربط. الخيارات = اللي لسه عليه متبقي (نفس حساب الورق).
                  options={data.invoices
                    .filter(i => i.customerId === customerId)
                    .map(i => ({ inv: i, remaining: invoiceRemaining(i, data.collections || [], data.returns || [], data.customerSettlements || []).remaining }))
                    .filter(x => x.remaining > 0.005)
                    .map(x => ({ id: x.inv.id, label: x.inv.number, sub: `${formatCurrency(x.remaining)} متبقي` }))}
                  onQueryChange={() => setInvoiceId('')}
                  onPick={(id) => setInvoiceId(id)}
                />
                <p className="text-[11px] text-slate-400 mt-1">لو ربطته بفاتورة، الفاتورة هتطبع المبلغ ده مدفوعاً والمتبقي بعد المرتجعات.</p>
              </div>
            )}
            {/* خانة مبلغ: بدون decimals — الافتراضي readMoney (قرشين) */}
            <NumberInput min={0} showStored value={amount} onChange={setAmount} onRawText={setAmountRaw}
              fieldLabel="مبلغ التحصيل" placeholder="المبلغ"
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary tabular-nums" />
            <input type="date" lang="ar-EG" value={date} onChange={e => setDate(e.target.value)}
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
