import { MIN_QUANTITY } from '../lib/quantity';
import { useWriteForm } from '../lib/useWriteForm';
import { Pager, usePaged } from '../components/Pager';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useState } from 'react';
import { Plus, Search, Trash2, RotateCcw, Pencil } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { getRepresentativeReturnValue } from '../lib/accounting';
import { priceRepReturnByFifo, repKnownLayers } from '../lib/repReturnPricing';
import { formatCurrency, formatDate, includesArabic, todayLocalDate, invoiceDateOnSave } from '../lib/utils';
import { appAlert } from '../lib/dialogs';
import SearchSelect from '../components/SearchSelect';
import NumberInput, { readFieldMoney, fieldTextHint } from '../components/NumberInput';
import { visibleNotes } from '../lib/returnCancel';
import { useProfitUnlock } from '../components/ProfitGate';
import { quantityProblemMessage, priceProblemMessage } from '../lib/fieldTexts';

/**
 * مرتجعات المندوبين:
 * عند إرجاع جزء من البضاعة المستلمة من مندوب الشركة،
 * يتم خصم الكمية من المخزون وخصم القيمة من رصيد المندوب.
 */
export default function RepresentativeReturns() {
  const submitWrite = useWriteForm();
  const { data, addRepresentativeReturn, updateRepresentativeReturn, deleteRepresentativeReturn } = useApp();
  const profitGate = useProfitUnlock();
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState('');
  useUnsavedWork(showForm);

  // Form state
  const [repId, setRepId] = useState('');
  const [date, setDate] = useState(todayLocalDate());
  // نفس عيب الفاتورة: التاريخ بيتقرا وقت الفتح، والرقم/المستند وقت الحفظ — فيوم فايت لو الشاشة
  // فاضلة مفتوحة. لو الموظف ما لمسش الخانة، التاريخ هو يوم الحفظ.
  const [dateEdited, setDateEdited] = useState(false);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<{ productId: string; productName: string; quantity: number; unitPrice: number; manualUnitCost: number }[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [qty, setQty] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  // النص كما كتبه المستخدم — بيروح للجارد عشان يسأل بدل ما الخانة تخمّن.
  const [qtyRaw, setQtyRaw] = useState<string | null>(null);
  const [unitPriceRaw, setUnitPriceRaw] = useState<string | null>(null);

  const returnsList = (data.representativeReturns || []).filter(r =>
    includesArabic(r.representativeName, search) || includesArabic(r.notes, search)
  ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const paged = usePaged(returnsList, search);

  const handlePickProduct = (id: string, label: string) => {
    setSelectedProductId(id);
    setProductSearch(label);
    // لا سعر شراء اليوم مقترحًا: صفر = تكلفة الطبقة تلقائيًا معروضة قبل الحفظ،
    // وبلا طبقة معروفة القيمة اليدوية إجبارية (حكم المالك 2026-12-20).
    setUnitPrice(0);
    setUnitPriceRaw(null);
  };

  const addItem = () => {
    const product = data.products.find(p => p.id === selectedProductId);
    if (!product) {
      appAlert('اختر صنفاً أولاً');
      return;
    }
    // الخانة بتسلّم النص؛ السطر ما يتضافش برقم مخمَّن.
    const qtyRead = readFieldMoney(qtyRaw ?? String(qty));
    if (qtyRead.value === null) {
      appAlert(qtyRead.ambiguous
        ? `الكمية «${qtyRaw}» يحتمل قراءتين (${qtyRead.ambiguous[0]} أو ${qtyRead.ambiguous[1]}) — اكتبها بوضوح قبل الإضافة.`
        : `الكمية «${qtyRaw ?? ''}» مش رقم واضح — اكتبها بوضوح قبل الإضافة.${fieldTextHint(qtyRaw ?? '')}`);
      return;
    }
    const priceRead = readFieldMoney(unitPriceRaw ?? String(unitPrice));
    if (priceRead.value === null) {
      appAlert(priceRead.ambiguous
        ? `التكلفة اليدوية «${unitPriceRaw}» تحتمل قراءتين (${priceRead.ambiguous[0]} أو ${priceRead.ambiguous[1]}) — اكتبه بوضوح قبل الإضافة.`
        : `التكلفة اليدوية «${unitPriceRaw ?? ''}» مش رقم واضح — اكتبه بوضوح قبل الإضافة.${fieldTextHint(unitPriceRaw ?? '')}`);
      return;
    }
    if (qty <= 0 || unitPrice < 0) {
      appAlert(qty <= 0 ? quantityProblemMessage('الكمية', qty) : priceProblemMessage('التكلفة اليدوية', unitPrice));
      return;
    }
    // AGP-067 (مقاس المشرف ١١:٣١): النموذج كان بيعرض سعر وحدة يكتبه المحل، والستور بيسعّر السطر
    // من طبقات المخزون (PC-014) — فالسعر المعروض بيتستبدل **صامتاً** عند الحفظ. القاعدة: السعر
    // إما «تلقائي» (صفر) والسطر بيتسعّر من الطبقات ويُعرض قبل الإضافة، أو رقم مكتوب — وساعتها
    // لو مش مطابق لتكلفة الطبقات بنقوله بالنصين ونرفض، مش نستبدله في سكوته.
    const typedPrice = Number(priceRead.value) || 0;
    const returnDate = invoiceDateOnSave(date, dateEdited);
    const candidate = { productId: product.id, productName: product.name, quantity: qty, manualUnitCost: typedPrice };
    const priced = priceRepReturnByFifo([...items, candidate] as any, repKnownLayers(previewData(), repId, returnDate), { notAfterDate: returnDate });
    const line = priced.lines[priced.lines.length - 1];
    if (line.unknownQty > 0 && !(typedPrice > 0)) {
      appAlert(`تكلفة ${line.unknownQty} وحدة من «${product.name}» غير معروفة — اكتب تكلفتها يدويًا قبل الإضافة، ولن يُحفظ المرتجع بفراغ أو صفر.`);
      return;
    }
    if (line.unknownQty === 0 && typedPrice > 0 && Math.abs(typedPrice - line.unitPrice) > 0.0001) {
      appAlert(profitGate.unlocked ? `التكلفة اليدوية المكتوبة ${formatCurrency(typedPrice)} مش تكلفة طبقة المخزون ${formatCurrency(line.unitPrice)} — سيبها صفر للاحتساب التلقائي. لم يُضف السطر.` : 'التكلفة اليدوية المكتوبة لا تطابق التكلفة المسجلة — سيبها صفر للاحتساب التلقائي. لم يُضف السطر.');
      return;
    }
    const alreadyAdded = items.filter(i => i.productId === product.id).reduce((s, i) => s + i.quantity, 0);
    const stockAvail = product.currentStock + editingQtyOf(product.id);
    if (alreadyAdded + qty > stockAvail) {
      appAlert(`المخزون غير كافٍ للصنف "${product.name}". المتاح: ${stockAvail}`);
      return;
    }
    setItems([...items, { ...candidate, unitPrice: line.unitPrice }]);
    setSelectedProductId('');
    setProductSearch('');
    setQty(1);
    setUnitPrice(0);
  };

  // تعديل مرتجع مندوب (قرار المالك 2026-12-29): المعاينة والتسعير على حالة ما قبل
  // المرتجع اللي بيتعدّل — طبقاته المستهلكة راجعة بهويتها، وكميته راجعة للمخزون
  // وللمتاح للارتجاع — فلا يترفض تعديل الكمية نفسها ولا يتسعّر من طبقة ناقصة.
  const editingReturn = editingId ? (data.representativeReturns || []).find(r => r.id === editingId) : null;
  const editingQtyOf = (productId: string) => editingReturn
    ? (editingReturn.items || []).filter(i => i.productId === productId).reduce((x, i) => x + (Number(i.quantity) || 0), 0) : 0;
  const previewData = () => {
    if (!editingReturn) return data;
    let layers = [...(data.inventoryLayers || [])];
    for (const item of (editingReturn.items || [])) {
      for (const part of ((item as any).consumedLayers || [])) {
        const idx = layers.findIndex(l => String(l.id) === String(part.layerId) && String(l.productId) === String(item.productId));
        if (idx >= 0) layers = layers.map((l, i) => i === idx ? { ...l, quantity: Math.round((Number(l.quantity) + (Number(part.quantity) || 0)) * 10000) / 10000 } : l);
        else if (part.layerId && !String(part.layerId).startsWith('manual:')) layers = [...layers, {
          id: String(part.layerId), productId: item.productId, quantity: Number(part.quantity) || 0,
          unitCost: Number(part.unitCost) || 0, receiptId: part.receiptId, date: part.date,
          ...(typeof part.seq === 'number' ? { seq: part.seq } : {}), createdAt: editingReturn.createdAt
        } as any];
      }
    }
    return { ...data, inventoryLayers: layers };
  };
  const startEdit = (r: any) => {
    setEditingId(r.id);
    setRepId(r.representativeId || '');
    setDate(r.date || todayLocalDate());
    setDateEdited(true);
    setNotes(visibleNotes(r));
    setItems((r.items || []).map((i: any) => ({
      productId: i.productId, productName: i.productName,
      quantity: Number(i.quantity) || 0, unitPrice: Number(i.unitPrice) || 0,
      manualUnitCost: Number(i.manualUnitCost) || 0
    })));
    setSelectedProductId(''); setProductSearch(''); setQty(1); setUnitPrice(0);
    setQtyRaw(null); setUnitPriceRaw(null);
    setShowForm(true);
  };
  const resetForm = () => {
    setShowForm(false); setEditingId(''); setRepId(''); setItems([]); setNotes('');
    setDate(todayLocalDate()); setDateEdited(false);
    setSelectedProductId(''); setProductSearch(''); setQty(1); setUnitPrice(0);
    setQtyRaw(null); setUnitPriceRaw(null);
  };

  // tip25 (خطوة 1): نفس تعريف القائمة والكشف — الملف الواحد ما فيهوش رقمين
  // ١٥ ديسمبر (مقاس المحاكاة): المعاينة بتمشي على نفس توزيع FIFO اللي الحفظ بيمشيه — كانت
  // بتعرض (كمية × سعر مكتوب) بعد دمج السطور (٧×٢٠٠ = ١٤٠٠) والحفظ يسجّل ٩٠٠.
  const fifoPreview = priceRepReturnByFifo(items as any, repKnownLayers(previewData(), repId, invoiceDateOnSave(date, dateEdited)), { notAfterDate: invoiceDateOnSave(date, dateEdited) });
  const totalValue = fifoPreview.total;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('handleSubmit', async (write) => {
    const rep = data.representatives.find(r => r.id === repId);
    if (!rep || items.length === 0) {
      appAlert('اختر المندوب وأضف أصنافاً');
      return;
    }
    // حفظ بلا سكوت: لو الحارس رمى، المحل يشوف كلمة بدل ما يقعد يستنى حفظ ما حصلش
    let ok = false;
    try {
      const payload = {
        representativeId: repId,
        representativeName: rep.name,
        items: items.map(i => ({ productId: i.productId, productName: i.productName, quantity: i.quantity, unitPrice: i.unitPrice, manualUnitCost: i.manualUnitCost })),
        totalValue,
        date: invoiceDateOnSave(date, dateEdited),
        notes
      };
      ok = await write(() => editingId ? updateRepresentativeReturn(editingId, payload) : addRepresentativeReturn(payload));
    } catch (e) {
      appAlert(`تعذّر الحفظ: ${String((e as any)?.message || e)}` + '\nلم يُحفظ شيء.');
    }
    if (!ok) return;
    resetForm();
  });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">مرتجعات المندوبين</h2>
          {profitGate.bar}
          <p className="text-sm text-slate-500">إرجاع بضاعة إلى مندوب الشركة — يخصم من رصيده ومن المخزون</p>
        </div>
        <button onClick={() => { resetForm(); setShowForm(true); }} className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
          <Plus className="w-4 h-4" /> تسجيل مرتجع مندوب
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث باسم المندوب..."
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm" />
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-4 font-medium">المندوب</th>
              <th className="text-right p-4 font-medium">التاريخ</th>
              <th className="text-right p-4 font-medium">الأصناف</th>
              <th className="text-right p-4 font-medium">القيمة</th>
              <th className="text-right p-4 font-medium">ملاحظات</th>
              <th className="text-right p-4 font-medium">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {returnsList.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-slate-400">لا توجد مرتجعات مندوبين بعد</td></tr>
            ) : paged.pageRows.map(r => (
              <tr key={r.id} className="border-t border-slate-100 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <td className="p-4 font-medium flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-orange-500" />
                  {r.representativeName}
                </td>
                <td className="p-4">{formatDate(r.date)}</td>
                <td className="p-4 text-xs">
                  {r.items.map(i => `${i.productName} (${i.quantity})`).join('، ')}
                </td>
                <td className="p-4 font-bold text-orange-600">{!profitGate.unlocked ? 'مقفول' : (() => { const v = getRepresentativeReturnValue(r, data.products); return v === null ? 'غير مقروء' : formatCurrency(v); })()}</td>
                <td className="p-4 text-slate-500">{visibleNotes(r) || '—'}</td>
                <td className="p-4">
                  <div className="flex items-center gap-1">
                    <button onClick={() => startEdit(r)}
                      className="px-2 py-1 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 flex items-center gap-1"
                      title="تعديل مرتجع المندوب — المخزون والطبقات ورصيد المندوب بيتحركوا بالفرق"
                      data-edit-rep-return="1">
                      <Pencil className="w-3.5 h-3.5" /> تعديل
                    </button>
                    <button onClick={() => submitWrite('deleteRepresentativeReturn:' + r.id, async write => write(() => deleteRepresentativeReturn(r.id)))}
                      className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30"
                      title="حذف مرتجع المندوب"
                      data-delete-rep-return="1">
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
      {showForm && (
        <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4 overflow-y-auto" onClick={resetForm}>
          <form onClick={e => e.stopPropagation()} onSubmit={handleSubmit}
            className="bg-surface rounded-2xl p-6 w-full max-w-lg shadow-xl space-y-4 my-8">
            <h3 className="text-lg font-bold">{editingId ? 'تعديل مرتجع مندوب' : 'تسجيل مرتجع إلى مندوب'}</h3>
            <p className="text-xs text-slate-500">سيتم خصم الكمية من المخزون وخصم القيمة من رصيد المندوب</p>

            <div>
              <label className="text-sm font-medium mb-1 block">المندوب *</label>
              <SearchSelect
                value={repId}
                display={data.representatives.find(r => r.id === repId)?.name || ''}
                placeholder="ابحث عن مندوب أو اختر من القائمة..."
                options={data.representatives.map(r => ({ id: r.id, label: r.name, sub: r.phone }))}
                onQueryChange={() => { setRepId(''); setItems([]); setNotes(''); }}
                onPick={(id) => { if (id !== repId) { setItems([]); setNotes(''); } setRepId(id); }}
              />
            </div>

            <div>
              <label className="text-sm font-medium mb-1 block">التاريخ</label>
              <input type="date" lang="ar-EG" value={date} onChange={e => { setDate(e.target.value); setDateEdited(true); }}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
            </div>

            {/* Add items */}
            <div className="border-t border-slate-100 dark:border-slate-700 pt-3">
              <label className="text-sm font-medium mb-2 block">الأصناف المرجعة</label>
              <div className="flex flex-wrap gap-2 items-end">
                <div className="flex-1 min-w-[180px]">
                  <SearchSelect
                    value={selectedProductId}
                    display={productSearch}
                    placeholder="ابحث عن صنف..."
                    options={data.products.map(p => {
                      const received = repId ? (data.stockReceipts || [])
                        .filter(r => String(r.representativeId) === String(repId))
                        .reduce((x, r) => x + (r.items || []).filter(i => i.productId === p.id).reduce((y, i) => y + (Number(i.quantity) || 0), 0), 0) : 0;
                      const returned = repId ? (data.representativeReturns || [])
                        .filter(r => String(r.representativeId) === String(repId) && r.id !== editingId)
                        .reduce((x, r) => x + (r.items || []).filter(i => i.productId === p.id).reduce((y, i) => y + (Number(i.quantity) || 0), 0), 0) : 0;
                      return { id: p.id, label: p.name, sub: repId ? `مخزون: ${p.currentStock + editingQtyOf(p.id)} · متاح للارتجاع: ${Math.max(0, received - returned)}` : `مخزون: ${p.currentStock + editingQtyOf(p.id)}` };
                    })}
                    onQueryChange={q => { setProductSearch(q); setSelectedProductId(''); }}
                    onPick={(id, label) => handlePickProduct(id, label)}
                  />
                </div>
                <NumberInput value={qty} onChange={setQty} onRawText={setQtyRaw} fieldLabel="كمية الصنف المرتجع من المندوب" min={MIN_QUANTITY} placeholder="الكمية"
                  className="w-20 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-center" />
                <div>
                  <label className="text-[11px] text-slate-400 block mb-0.5">تكلفة يدوية (عند الحاجة)</label>
                  <NumberInput value={unitPrice} onChange={setUnitPrice} onRawText={setUnitPriceRaw} fieldLabel="التكلفة اليدوية في مرتجع المندوب" min={0} placeholder="التكلفة"
                    className="w-28 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-center" />
                </div>
                <button type="button" onClick={addItem} className="bg-accent-bg text-white px-3 py-2 rounded-xl text-sm">
                  إضافة
                </button>
              </div>

              {items.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm">
                  {items.map((i, idx) => { const pv = fifoPreview.lines[idx]; const shownPrice = pv ? pv.unitPrice : i.unitPrice; const shownTotal = pv ? pv.total : i.quantity * i.unitPrice; return (
                    <li key={`${i.productId}-${i.unitPrice}-${idx}`} className="flex justify-between items-center bg-slate-50 dark:bg-slate-800 rounded-lg px-3 py-2 gap-2">
                      {/* تكلفة مجهولة ≠ صفر: السطر كان بيطبع «(0.00 ج.م) 0.00 ج.م» كأنها قيمة معروفة
                          (رجوع عيب كان متصلّح في eb2aa1ee4078). الرقم الصفر بيقول للمحل قيمة،
                          وهي مش معروفة — فالسطر بيقول «قيمة غير معروفة» زي الإجمالي. */}
                      <span>{i.productName} × {i.quantity} ({!profitGate.unlocked ? 'مقفول' : shownPrice > 0 ? formatCurrency(shownPrice) : 'قيمة غير معروفة'})</span>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{!profitGate.unlocked ? 'مقفول' : shownPrice > 0 ? formatCurrency(shownTotal) : 'قيمة غير معروفة'}</span>
                        <button
                          type="button"
                          onClick={() => setItems(items.filter((_, j) => j !== idx))}
                          className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/30"
                          title="حذف السطر"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-danger" />
                        </button>
                      </div>
                    </li>
                  ); })}
                  <li className="flex justify-between font-bold pt-2 border-t border-slate-200 dark:border-slate-600">
                    <span>إجمالي القيمة</span>
                    <span className="text-orange-600">{!profitGate.unlocked ? 'مقفول' : totalValue == null ? 'غير معروفة' : formatCurrency(totalValue)}</span>
                  </li>
                </ul>
              )}
            </div>

            <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="ملاحظات"
              rows={2} className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />

            <div className="flex gap-3">
              <button type="submit" className="flex-1 bg-accent-bg text-white py-2.5 rounded-xl font-medium">{editingId ? 'حفظ التعديل' : 'حفظ المرتجع'}</button>
              <button type="button" onClick={resetForm} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl font-medium">إلغاء</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
