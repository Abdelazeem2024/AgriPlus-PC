import { useWriteForm } from '../lib/useWriteForm';
import { Pager, usePaged } from '../components/Pager';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useState, lazy, Suspense } from 'react';
import { Plus, Search, Trash2, PackagePlus, Edit2 } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { formatCurrency, formatDate, includesArabic, todayLocalDate } from '../lib/utils';
// tip25 (بند V): قيمة الفاتورة من تعريف واحد يقرأ منه الكشف والمساعد، لا من totalValue مباشرة
import { getStockReceiptValueBreakdown } from '../lib/accounting';
import { appAlert, appConfirm } from '../lib/dialogs';
import SearchSelect from '../components/SearchSelect';
import NumberInput from '../components/NumberInput';
import { useProfitUnlock } from '../components/ProfitGate';
import { quantityProblemMessage, priceProblemMessage } from '../lib/fieldTexts';
import {
  readRate,
  readUnitRate,
  readMoney,
  ambiguousRateMessage,
  rateProblemMessage,
  ambiguousMoneyMessage,
  unreadableMoneyMessage
} from '../lib/amounts';

const OpeningInventoryModal = lazy(() => import('../components/OpeningInventoryModal'));

type Line = { productId: string; productName: string; quantity: number; unitCost: number; costPending?: boolean };

export default function StockReceipts() {
  const submitWrite = useWriteForm();
  const { data, addStockReceipt, updateStockReceipt, deleteStockReceipt } = useApp();
  const profitGate = useProfitUnlock();
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showOpeningModal, setShowOpeningModal] = useState(false);
  useUnsavedWork(show || showOpeningModal);
  const [repId, setRepId] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [notes, setNotes] = useState('');
  const [paidAmount, setPaidAmount] = useState(0);
  const [items, setItems] = useState<Line[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [qty, setQty] = useState(1);
  const [unitCost, setUnitCost] = useState(0);
  // ٣٩: النص كما كتبه المستخدم — الحارس بيقراه هو، مش الرقم اللي المتصفح طلّعه.
  const [qtyRaw, setQtyRaw] = useState<string | null>(null);
  const [unitCostRaw, setUnitCostRaw] = useState<string | null>(null);
  // tip31: نص الخانة الموسومة لكل سطر — الخانة لازم تكون موصولة بالقارئ زي أي خانة فلوس
  const [pendingCostRaw, setPendingCostRaw] = useState<Record<number, string>>({});
  const [paidRaw, setPaidRaw] = useState<string | null>(null);

  const list = (data.stockReceipts || [])
    .filter(r => includesArabic(r.representativeName, search) || includesArabic(r.notes, search))
    .sort((a, b) => b.date.localeCompare(a.date));
  const paged = usePaged(list, search);

  const linesTotal = items.reduce((s, i) => s + i.quantity * i.unitCost, 0);

  const addLine = () => {
    const product = data.products.find(p => p.id === selectedProductId);
    if (!product) {
      appAlert('اختر صنفاً من نتائج البحث');
      return;
    }
    // النص الغامض بيوقف قبل الرقم: «1.500» عبوات مش رقم، والحارس مش هيفهمها من الرقم المقطوع.
    const qtyRead = readRate(qtyRaw ?? String(qty));
    if (qtyRead.ambiguous) {
      appAlert(ambiguousRateMessage(qtyRead.raw, qtyRead.ambiguous, 'عدد العبوات'));
      return;
    }
    if (!qtyRead.ok) {
      appAlert(rateProblemMessage(qtyRead, 'عدد العبوات'));
      return;
    }
    const costRead = readRate(unitCostRaw ?? String(unitCost));
    if (costRead.ambiguous) {
      appAlert(ambiguousRateMessage(costRead.raw, costRead.ambiguous, 'سعر شراء العبوة'));
      return;
    }
    if (!costRead.ok) {
      appAlert(rateProblemMessage(costRead, 'سعر شراء العبوة'));
      return;
    }
    if (qty <= 0) {
      appAlert(quantityProblemMessage('عدد العبوات', qty));
      return;
    }
    if (unitCost < 0) {
      appAlert(priceProblemMessage('سعر الشراء', unitCost));
      return;
    }
    // AG-P2-M73 (تقرير ١٢ ديسمبر): خانة التكلفة بتبدأ فاضية (الخانة بتعرض الصفر فراغاً)،
    // و«فاضية» مش صفر. قبل كده إضافة سطر من غير ما تلمس الخانة كانت بتحفظ التكلفة **صفر**:
    // فاتورة شراء بإجمالي 0.00 وطبقة تكلفتها صفر، والربح على بيعها «غير معروف» بلا سبب مسمّى.
    // نفس قاعدة الحفظ بالحرف (`addStockReceipt`/`updateStockReceipt`): الفراغ يُرفض، والصفر
    // اللي بيكتبه المحل بيده يعدّي.
    const costText = String(unitCostRaw ?? '').trim();
    // (١٤ ديسمبر، محاكاة دورة محل): الخانة بتتعبأ تلقائياً من سعر شراء الصنف، و`unitCostRaw`
    // بيفضل `null` في الحالة دي — فكانت «إضافة» بترفض السطر برسالة «التكلفة مطلوبة» والرقم
    // ظاهر على الشاشة. الفراغ الحقيقي = مفيش نص من المحل **و** القيمة المعروضة صفر.
    if (costText === '' && !(Number(unitCost) > 0)) {
      appAlert(`سعر شراء «${product.name}» مطلوب — اكتب التكلفة، أو اكتب 0 صريحاً لو البضاعة مجانية. الفراغ لا يُحفظ صفراً.`);
      return;
    }
    const existing = items.find(i => i.productId === product.id && i.unitCost === unitCost);
    if (existing) {
      setItems(items.map(i =>
        i.productId === product.id && i.unitCost === unitCost
          ? { ...i, quantity: i.quantity + qty }
          : i
      ));
    } else {
      setItems([...items, { productId: product.id, productName: product.name, quantity: qty, unitCost }]);
    }
    setSelectedProductId('');
    setProductSearch('');
    setQty(1);
    setUnitCost(0);
    setQtyRaw(null);
    setUnitCostRaw(null);
  };

  const reset = () => {
    setEditingId(null);
    setRepId('');
    setDate(todayLocalDate());
    setNotes('');
    setPaidAmount(0);
    setItems([]);
    setProductSearch('');
    setSelectedProductId('');
    setQty(1);
    setUnitCost(0);
    setQtyRaw(null);
    setUnitCostRaw(null);
    setPaidRaw(null);
  };

  const openEdit = (r: (typeof list)[number]) => {
    setEditingId(r.id);
    setRepId(r.representativeId);
    setDate(r.date);
    setNotes(r.notes || '');
    setPaidAmount(r.paidAmount || 0);
    setItems(
      // tip31: `i.unitCost || 0` كان بيحمّل التكلفة غير المقروءة صفراً في الفورم، والحفظ بيكتبها.
      // السطر المجهول بيتحمّل موسوماً `costPending` — بيتعرض «غير معروفة» وبيمنع الحفظ لحد ما تتكتب.
      (r.items || []).map(i => {
        const raw: any = (i as any).unitCost;
        const known = raw !== null && raw !== undefined && String(raw).trim() !== '' && Number.isFinite(Number(raw));
        return {
          productId: i.productId,
          productName: i.productName,
          quantity: i.quantity,
          unitCost: known ? Number(raw) : 0,
          ...(known ? {} : { costPending: true })
        };
      })
    );
    setProductSearch('');
    setSelectedProductId('');
    setQty(1);
    setUnitCost(0);
    setQtyRaw(null);
    setUnitCostRaw(null);
    setPaidRaw(null);
    setShow(true);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('submit', async (write) => {
    const pendingCost = items.filter(i => i.costPending === true);
    // نص مكتوب في خانة السطر الموسوم: يتقرا بالقارئ — الغامض بيتسمّى، مش بيتجاهل
    for (const [idxStr, raw] of Object.entries(pendingCostRaw)) {
      const idx = Number(idxStr);
      if (!items[idx] || items[idx].costPending !== true || !raw || raw.trim() === '') continue;
      const read = readUnitRate(raw);
      if (read.ambiguous) { appAlert(ambiguousRateMessage(raw, read.ambiguous, `تكلفة ${items[idx].productName}`)); return; }
      if (!read.ok || read.value === null) { appAlert(rateProblemMessage(read, `تكلفة ${items[idx].productName}`)); return; }
      items[idx] = { ...items[idx], unitCost: read.value, costPending: false };
    }
    if (items.filter(i => i.costPending === true).length > 0) {
      appAlert(`${pendingCost.length} سطر تكلفته غير معروفة (${pendingCost.slice(0, 5).map(i => i.productName).join(' · ')}) — اكتب التكلفة قبل الحفظ. الصفر ما بيتكتبش مكان قراية فاشلة.`);
      return;
    }
    const rep = data.representatives.find(r => r.id === repId);
    if (!rep) {
      appAlert('اختر المندوب');
      return;
    }
    const paidRead = readMoney(paidRaw ?? String(paidAmount));
    if (paidRead.ambiguous) {
      appAlert(ambiguousMoneyMessage(paidRead.raw, paidRead.ambiguous));
      return;
    }
    if (!paidRead.ok) {
      appAlert(unreadableMoneyMessage('المبلغ المسدد', paidRead.raw));
      return;
    }
    if (paidAmount < 0) {
      appAlert('المبلغ المسدد لا يمكن أن يكون سالباً');
      return;
    }
    if (items.length === 0 && paidAmount <= 0) {
      appAlert('أدخل أصنافاً أو مبلغاً مسدداً على الأقل');
      return;
    }
    if (items.length === 0 && paidAmount > 0) {
      // PC-107: النص القديم كان بيسأل «هل تريد الاستمرار؟» والمنتج بيرفض الحفظ بعدها —
      // وعد بحاجة مش بتحصل. النص بقى يقول اللي بيحصل فعلاً.
      appAlert('لا يمكن حفظ استلام بدون أصناف. أضف صنفاً واحداً على الأقل ثم احفظ.');
      return;
    }
    if (items.length > 0 && paidAmount <= 0) {
      if (!appConfirm('أنت لم تدخل مبلغاً مسدداً.\nهل تريد الاستمرار؟')) return;
    }
    if (editingId) {
      const ok = await write(() => updateStockReceipt(editingId, {
        representativeId: repId,
        representativeName: rep.name,
        items,
        date,
        notes,
        paidAmount
      } as any));
      if (!ok) return;
    } else {
      const ok = await write(() => addStockReceipt({
        representativeId: repId,
        representativeName: rep.name,
        items,
        date,
        notes,
        paidAmount
      } as any));
      if (!ok) return;
    }
    setShow(false);
    reset();
  });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-2xl font-bold">فواتير الشراء (استلام ودفع)</h2>
          {profitGate.bar}
          <p className="text-sm text-slate-500">استلام أصناف من المندوب + تسجيل المبلغ المسدد في نفس الفاتورة</p>
        </div>
        {/* حاوية الإجراءات في الجهة اليسرى الفعلية: اتجاه LTR يضمن أن زر "بضاعة أول المدة" في أقصى أعلى يسار الشاشة */}
        <div className="flex items-center gap-2.5 shrink-0" style={{ direction: 'ltr' }}>
          <button
            type="button"
            style={{ direction: 'rtl' }}
            onClick={() => setShowOpeningModal(true)}
            data-testid="opening-inventory-button"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border border-emerald-500/75 bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.22)] hover:shadow-[0_0_16px_rgba(16,185,129,0.4)] hover:bg-emerald-500/20 transition-all"
          >
            <PackagePlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>بضاعة أول المدة</span>
          </button>

          <button
            type="button"
            style={{ direction: 'rtl' }}
            onClick={() => { reset(); setShow(true); }}
            className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" /> فاتورة شراء جديدة
          </button>
        </div>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث باسم المندوب..."
          autoComplete="off"
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm" />
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-4">المندوب</th>
              <th className="text-right p-4">التاريخ</th>
              <th className="text-right p-4">الأصناف</th>
              <th className="text-right p-4">إجمالي الفاتورة</th>
              <th className="text-right p-4">المسدد</th>
              <th className="text-right p-4">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-slate-400">لا توجد فواتير شراء</td></tr>
            ) : paged.pageRows.map(r => (
              <tr key={r.id} className="border-t border-slate-100 dark:border-slate-700">
                <td className="p-4 font-medium"><span className="flex items-center gap-2"><PackagePlus className="w-4 h-4 text-secondary" />{r.representativeName}</span></td>
                <td className="p-4">{formatDate(r.date)}</td>
                <td className="p-4 text-xs max-w-[220px]">
                  {/* tip25 (حكم المالك): «2×0» على سطر تكلفته مجهولة صفرٌ كاذب في نفس الصف الذي يقول
                      «خارج القيمة»؛ يُكتب «بلا تكلفة». والصفر الذي كتبه المحل بيده يفضل صفراً. */}
                  {r.items.map(i => {
                    // «بلا تكلفة» للحقل الغائب أو الموسوم فقط — لا نصٍّ كتبه المحل ولا صفرٍ كتبه بيده.
                    const rawCost: any = (i as any).unitCost;
                    const absent = (i as any).costUnknown === true || rawCost === null || rawCost === undefined || String(rawCost).trim() === '';
                    return `${i.productName} (${i.quantity}×${!profitGate.unlocked ? 'مقفول' : absent ? 'بلا تكلفة' : rawCost})`;
                  }).join('، ')}
                </td>
                <td className="p-4 font-bold">
                  {(() => {
                    // tip25 (بند V): فاتورة v1 مستعادة ما فيهاش totalValue — قيمتها في سطورها.
                    // القراءة المباشرة كانت بتطبع 0.00 لمستند الملف بيقيّمه 14,000.
                    const v = (r as any).dataDamaged === true
                      ? { value: null, source: 'damaged', unknownLines: 0, unknownNames: [], linesValue: 0, excluded: true, mismatch: 0 }
                      : getStockReceiptValueBreakdown(r as any, data.products || []);
                    // tip25 (حكم المالك 17:17): مستند فيه سطر مجهول قيمته مجهولة كلها — يُعرض
                    // «غير مقروء» مش مجموع جزئي ولا صفراً.
                    return (
                      <>
                        <span>{!profitGate.unlocked ? 'مقفول' : v.value === null ? 'غير مقروء' : formatCurrency(v.value)}</span>
                        {(v.source === 'damaged' || (r as any).dataDamaged === true) && (
                          <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300" data-receipt-damaged="1">
                            بنود المستند لا تُقرأ — القيمة غير معروفة، ولا تدخل حساب الأرباح ولا رصيد المندوب
                          </span>
                        )}
                        {v.source === 'unknown' && (
                          <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300" data-receipt-unknown-lines="1">
                            {v.unknownLines} سطر بتكلفة غير معروفة، فقيمة المستند غير مقروءة{v.unknownNames.length ? ` — ${v.unknownNames.join('، ')}` : ''}
                          </span>
                        )}
                        {v.source === 'stored' && v.mismatch !== 0 && (
                          <span className="block text-[10px] font-normal text-amber-700 dark:text-amber-300" data-receipt-total-mismatch="1">
                            إجمالي المستند المخزَّن {formatCurrency(v.value || 0)} يخالف مجموع سطوره {formatCurrency(v.linesValue)} بفرق {formatCurrency(v.mismatch)} — الرصيد على المخزَّن، راجع المستند
                          </span>
                        )}
                        {v.source === 'stored' && v.unknownLines > 0 && (
                          <span className="block text-[10px] font-normal text-slate-500 dark:text-slate-400" data-receipt-gap-note="1">
                            ملاحظة: {v.unknownLines} سطر بلا تكلفة{v.unknownNames.length ? ` (${v.unknownNames.join('، ')})` : ''} — القيمة من إجمالي المستند المخزَّن
                          </span>
                        )}
                      </>
                    );
                  })()}
                </td>
                <td className="p-4 text-green-600">{formatCurrency(r.paidAmount || 0)}</td>
                <td className="p-4 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEdit(r)}
                    title="تعديل فاتورة الشراء"
                    className="p-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30"
                  >
                    <Edit2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() => { void submitWrite('deleteStockReceipt:' + r.id, async write => write(() => deleteStockReceipt(r.id))); }}
                    title="حذف فاتورة الشراء"
                    className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30"
                  >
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
        <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4 overflow-y-auto" onClick={() => setShow(false)}>
          <form onClick={e => e.stopPropagation()} onSubmit={submit} className="bg-surface rounded-2xl p-6 w-full max-w-2xl shadow-xl space-y-4 my-6">
            <h3 className="text-lg font-bold">{editingId ? 'تعديل فاتورة شراء' : 'فاتورة شراء جديدة (استلام + دفع)'}</h3>

            <SearchSelect
              value={repId}
              display={data.representatives.find(r => r.id === repId)?.name || ''}
              placeholder="ابحث عن اسم المندوب..."
              options={data.representatives.map(r => ({ id: r.id, label: r.name, sub: r.company }))}
              onQueryChange={() => setRepId('')}
              onPick={(id) => setRepId(id)}
            />

            <input type="date" lang="ar-EG" value={date} onChange={e => setDate(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />

            <div className="border border-slate-200 dark:border-slate-600 rounded-xl p-4 space-y-3">
              <p className="text-sm font-medium">إضافة أصناف للفاتورة</p>
              <div className="relative">
                <SearchSelect
                  value={selectedProductId}
                  display={productSearch}
                  placeholder="ابحث عن اسم الصنف..."
                  options={data.products.map(p => ({ id: p.id, label: p.name, sub: p.company }))}
                  onQueryChange={q => { setProductSearch(q); setSelectedProductId(''); }}
                  onPick={(id, label) => {
                    const product = data.products.find(p => p.id === id);
                    setSelectedProductId(id);
                    setProductSearch(label);
                    setUnitCost(product?.purchasePrice || 0);
                    setUnitCostRaw(null);
                  }}
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <NumberInput decimals={4} min={0} value={qty} onChange={setQty} onRawText={setQtyRaw}
                  fieldLabel="عدد العبوات" placeholder="عدد العبوات"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none tabular-nums" />
                <NumberInput decimals={4} min={0} value={unitCost} onChange={setUnitCost} onRawText={setUnitCostRaw}
                  fieldLabel="سعر شراء العبوة" placeholder="سعر شراء العبوة"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none tabular-nums" />
                <button type="button" onClick={addLine} className="bg-accent-bg text-white rounded-xl text-sm font-medium flex items-center justify-center gap-1">
                  <Plus className="w-4 h-4" /> إضافة
                </button>
              </div>

              {items.length > 0 && (
                <table className="w-full text-sm mt-2">
                  <thead className="bg-slate-50 dark:bg-slate-800">
                    <tr>
                      <th className="text-right p-2">الصنف</th>
                      <th className="text-right p-2">العدد</th>
                      <th className="text-right p-2">سعر الشراء</th>
                      <th className="text-right p-2">الإجمالي</th>
                      <th className="p-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((i, idx) => (
                      <tr key={idx} className="border-t border-slate-100 dark:border-slate-700">
                        <td className="p-2">{i.productName}</td>
                        <td className="p-2">{i.quantity}</td>
                        <td className="p-2">
                          {i.costPending ? (
                            <span className="flex items-center gap-1.5">
                              <span className="text-[11px] text-amber-700 dark:text-amber-300">غير معروفة — اكتبها</span>
                              <NumberInput
                                decimals={4}
                                min={0}
                                value={0}
                                fieldLabel={`تكلفة ${i.productName}`}
                                onRawText={raw => setPendingCostRaw(prev => ({ ...prev, [idx]: raw }))}
                                onChange={v => setItems(items.map((x, j) => j === idx ? { ...x, unitCost: v, costPending: false } : x))}
                                className="w-24 px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-transparent outline-none"
                              />
                            </span>
                          ) : profitGate.unlocked ? formatCurrency(i.unitCost) : 'مقفول'}
                        </td>
                        <td className="p-2 font-medium">{profitGate.unlocked ? formatCurrency(i.quantity * i.unitCost) : 'مقفول'}</td>
                        <td className="p-2">
                          <button type="button" onClick={() => setItems(items.filter((_, j) => j !== idx))} className="text-danger text-xs">حذف</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-bold border-t">
                      <td className="p-2" colSpan={3}>إجمالي الأصناف</td>
                      <td className="p-2 text-secondary">{profitGate.unlocked ? formatCurrency(linesTotal) : 'مقفول'}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>

            {/* خانة مبلغ مش معدَّل: بدون decimals — الافتراضي readMoney (قرشين). */}
            <NumberInput min={0} showStored value={paidAmount} onChange={setPaidAmount} onRawText={setPaidRaw}
              fieldLabel="المبلغ المسدد للمندوب" placeholder="المبلغ المسدد للمندوب (اختياري)"
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary tabular-nums" />

            <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="ملاحظات"
              rows={2} className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />

            <div className="flex gap-3">
              <button type="submit" className="flex-1 bg-accent-bg text-white py-2.5 rounded-xl font-medium">
                {editingId ? 'حفظ التعديلات' : 'حفظ الفاتورة'}
              </button>
              <button type="button" onClick={() => { setShow(false); reset(); }} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl">إلغاء</button>
            </div>
          </form>
        </div>
      )}

      {showOpeningModal && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center">
              <div className="bg-surface rounded-2xl px-6 py-4 text-sm font-medium shadow-xl border border-slate-200 dark:border-slate-700">
                جارٍ فتح شاشة بضاعة أول المدة...
              </div>
            </div>
          }
        >
          <OpeningInventoryModal onClose={() => setShowOpeningModal(false)} />
        </Suspense>
      )}
    </div>
  );
}
