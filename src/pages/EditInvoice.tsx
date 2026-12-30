import { toAmount } from '../lib/amounts';
import { MIN_QUANTITY } from '../lib/quantity';
import { useWriteForm } from '../lib/useWriteForm';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useApp } from '../store/AppContext';
import { customerIsStopped } from '../lib/customerRisk';
import { formatCurrency, todayLocalDate } from '../lib/utils';
import type { InvoiceItem } from '../types';
import { Plus, Trash2, ArrowRight } from 'lucide-react';
import { appAlert, appConfirm } from '../lib/dialogs';
import { stockShortages, stockShortageWarning } from '../lib/stockShortage';
import SearchSelect from '../components/SearchSelect';
import NumberInput, { readFieldMoney, fieldTextHint } from '../components/NumberInput';
import { customerCreditOnInvoice } from '../lib/invoiceCredit';
import { invoiceRemaining } from '../lib/accounting';
import { quantityProblemMessage, priceProblemMessage } from '../lib/fieldTexts';

export default function EditInvoice() {
  const submitWrite = useWriteForm();
  const { id } = useParams<{ id: string }>();
  const { data, updateInvoice } = useApp();
  const navigate = useNavigate();
  const invoice = data.invoices.find(i => i.id === id);

  const [customerId, setCustomerId] = useState('');
  const [discount, setDiscount] = useState(0);
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState('');
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [qty, setQty] = useState(1);
  // النص كما كتبه المستخدم — بيروح للجارد عشان يسأل بدل ما الخانة تخمّن.
  const [qtyRaw, setQtyRaw] = useState<string | null>(null);
  const [discountRaw, setDiscountRaw] = useState<string | null>(null);
  // نص سطور الفاتورة القائمة بالفهرس — بيتفضّى عند حذف سطر عشان ما يزحلقش لسطر تاني.
  const [lineRaws, setLineRaws] = useState<Record<number, { quantity?: string; unitPrice?: string }>>({});
  // بند ١٧: الفرق المدفوع مع التعديل. الفاتورة كانت بتتعدّل بلا أي طريق لتسجيل إن العميل دفع الفرق،
  // ففاتورة نقدية مدفوعة بالكامل كانت بتتحول لدين بصمت (مقيس: 1000 مدفوعة ⇒ تعديل لـ1400 ⇒ دين 400).
  const [paidNow, setPaidNow] = useState(0);
  const [paidNowRaw, setPaidNowRaw] = useState<string | null>(null);
  // PC-047: يوم الدفع — الافتراضي اليوم، والكتابة فيه بتحدد شهر التحصيل في التقارير.
  const [paidDate, setPaidDate] = useState<string>(() => todayLocalDate());

  useEffect(() => {
    if (invoice) {
      setCustomerId(invoice.customerId);
      setDiscount(invoice.discount);
      setNotes(invoice.notes);
      setDate(invoice.date);
      setItems(invoice.items.map(i => ({ ...i })));
      setDiscountRaw(null);
      setLineRaws({});
    }
  }, [invoice]);

  useUnsavedWork(Boolean(invoice && (customerId !== invoice.customerId || discount !== invoice.discount ||
    notes !== invoice.notes || date !== invoice.date || JSON.stringify(items) !== JSON.stringify(invoice.items) ||
    productSearch || selectedProductId || qtyRaw != null || discountRaw != null || paidNow > 0 ||
    paidNowRaw != null || Object.keys(lineRaws).length)));
  if (!invoice) {
    return (
      <div className="text-center py-20">
        <p className="text-slate-500">الفاتورة غير موجودة</p>
        <button onClick={() => navigate('/invoices')} className="text-secondary mt-4">العودة</button>
      </div>
    );
  }

  const customer = data.customers.find(c => c.id === customerId);
  const subtotal = items.reduce((s, i) => s + i.total, 0);
  const total = Math.max(0, subtotal - discount);
  const paidOnInvoice = (data.collections || [])
    .filter(c => c.invoiceId === invoice.id)
    .reduce((sum, c) => sum + toAmount(c.amount), 0);
  const remInfo = invoiceRemaining({ ...invoice, total } as any, data.collections || [], data.returns || [], data.customerSettlements || []);
  const remainingAfterSave = Math.max(0, Math.round((remInfo.remaining - (paidNow > 0 ? paidNow : 0)) * 100) / 100);
  const creditAfterSave = Math.max(0, Math.round((remInfo.credit + (paidNow > 0 ? Math.max(0, paidNow - remInfo.remaining) : 0)) * 100) / 100);
  const freeCollections = (data.collections || [])
    .filter(c => c.customerId === invoice.customerId && !c.invoiceId)
    .reduce((sum, c) => sum + toAmount(c.amount), 0);

  const getAvailableForProduct = (productId: string) => {
    const product = data.products.find(p => p.id === productId);
    const oldQty = invoice.items
      .filter(i => i.productId === productId)
      .reduce((s, i) => s + i.quantity, 0);
    return (product?.currentStock || 0) + oldQty;
  };

  // PC-022 (قرار ١٤ ديسمبر): تعديل كمية أو سعر سطر بيلغي هوية تكلفته. الوسوم المشتقة
  // (costAtSale/costUnknown/costEstimated/unknownQty/stockShortfall/consumedFutureStock/consumedLayers)
  // كانت بتسافر مع الحمولة كأنها لسه بتوصف السطر الجديد — مقاس: كمية ٢←٥ والسطر لسه شايل
  // «تكلفة غير معروفة» وطبقة `L-old` بكمية ٢. الستور بيعيد حسابها من الاستهلاك الجديد،
  // والشاشة ما تبعتش وسوم سطر قديم.
  const withoutDerivedCost = (it: InvoiceItem): InvoiceItem => {
    const {
      costAtSale: _costAtSale, costUnknown: _costUnknown, costEstimated: _costEstimated,
      unknownQty: _unknownQty, stockShortfall: _stockShortfall,
      consumedFutureStock: _consumedFutureStock, consumedLayers: _consumedLayers,
      ...rest
    } = it as any;
    return rest as InvoiceItem;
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
    if (qty <= 0) {
      appAlert(quantityProblemMessage('الكمية', qty));
      return;
    }
    const existing = items.find(i => i.productId === product.id);
    const available = getAvailableForProduct(product.id);
    const currentDraftQty = items.filter(i => i.productId === product.id).reduce((s, i) => s + i.quantity, 0);
    if (currentDraftQty + qty > available) {
      appAlert(`المخزون غير كافٍ للصنف "${product.name}". المتاح: ${available}`);
      return;
    }
    // AG-P2-M83: لا تُضاف وحدات جديدة بسعر السطر القديم. السطر القديم يبقى كما هو بسعره،
    // والوحدات المضافة اليوم تدخل بسعر اليوم — إما بدمجها في سطر بنفس السعر، أو بسطر جديد.
    const samePrice = existing && Math.abs(Number(existing.unitPrice) - Number(product.salePrice)) < 0.00005;
    if (samePrice && existing) {
      setItems(items.map(i => (i === existing
        ? { ...i, quantity: i.quantity + qty, total: (i.quantity + qty) * i.unitPrice }
        : i)));
    } else {
      setItems([...items, {
        productId: product.id,
        productName: product.name,
        quantity: qty,
        unitPrice: product.salePrice,
        total: qty * product.salePrice
      }]);
    }
    setSelectedProductId('');
    setProductSearch('');
    setQty(1);
    setQtyRaw(null);
  };

  // PC-045 (قرار ١٤ ديسمبر): تحذير «أكتر من المخزون» على الشاشة قبل الحفظ — نفس مصدر الحفظ.
  const liveShortageWarning = (() => {
    try {
      const projected = data.products.map(p => {
        const back = (invoice.items || []).filter(i => i.productId === p.id).reduce((s2, i) => s2 + (Number(i.quantity) || 0), 0);
        return { ...p, currentStock: (Number(p.currentStock) || 0) + back };
      });
      return stockShortageWarning(stockShortages(items, projected));
    } catch { return null; }
  })();

  const handleSave = () => submitWrite('handleSave', async (write) => {
    if (!customerId || items.length === 0) {
      appAlert('اختر عميلاً وأضف أصنافاً');
      return;
    }
    // النص الغامض في الخصم بيمنع الحفظ — لا صفر ولا رقم مخمَّن.
    const discountRead = readFieldMoney(discountRaw ?? String(discount));
    if (discountRead.value === null) {
      appAlert(discountRead.ambiguous
        ? `الخصم «${discountRaw}» يحتمل قراءتين (${discountRead.ambiguous[0]} أو ${discountRead.ambiguous[1]}) — اكتبه بوضوح.`
        : `الخصم «${discountRaw ?? ''}» مش رقم واضح — اكتبه بوضوح.${fieldTextHint(discountRaw ?? '')}`);
      return;
    }
    if (discount < 0) {
      appAlert('الخصم لا يمكن أن يكون سالباً');
      return;
    }
    for (const item of items) {
      if (!(item.quantity > 0) || item.unitPrice < 0) {
        appAlert(!(item.quantity > 0)
          ? quantityProblemMessage(`كمية الصنف "${item.productName}"`, item.quantity)
          : priceProblemMessage(`سعر الصنف "${item.productName}"`, item.unitPrice));
        return;
      }
    }
    // قرار المالك (١١/١٢): التعديل اللي بيبيع أكتر من المخزون مسموح — تحذير بيسمّي المتاح/المطلوب/الفرق.
    // المتاح هنا = المخزون الحالي + كميات الفاتورة القديمة (بترجع للرف قبل ما الجديد يخصم).
    const projectedProducts = data.products.map(p => {
      const back = (invoice.items || []).filter(i => i.productId === p.id).reduce((s2, i) => s2 + (Number(i.quantity) || 0), 0);
      return { ...p, currentStock: (Number(p.currentStock) || 0) + back };
    });
    const shortageWarning = stockShortageWarning(stockShortages(items, projectedProducts));
    if (shortageWarning && !appConfirm(shortageWarning)) return;

    // PC-063: تغيير تاريخ الفاتورة لماضي أقدم من البضاعة — تحذير على الشاشة قبل الحفظ.
    // 1.7.48: تأكيد البيع قبل طبقة المخزون في المتجر (مصدر واحد، بلا تأكيد مزدوج).

    // حفظ بلا سكوت: لو الحارس رمى، المحل يشوف كلمة بدل ما يقعد يستنى حفظ ما حصلش
    let ok = false;
    try {
      ok = await write(() => updateInvoice(invoice.id, {
      customerId,
      customerName: customer?.name || invoice.customerName,
      items,
      subtotal,
      discount,
      total,
      notes,
      date
    }, {
      discount: discountRaw ?? undefined,
      items: items.map((_, i) => lineRaws[i] || {}),
      // PC-007: الرقم المقروء بيغلب النص الخام الفاضي — «مسدد الآن» لوحده لازم يوصل للستور
      paidAmount: paidNow > 0 ? String(paidNow) : (paidNowRaw ?? undefined),
      paidDate: paidNow > 0 ? paidDate : undefined
    }));
    } catch (e) {
      appAlert(`تعذّر الحفظ: ${String((e as any)?.message || e)}` + '\nلم يُحفظ شيء.');
    }
    if (ok) navigate('/invoices');
  });

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate('/invoices')} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800">
          <ArrowRight className="w-5 h-5" />
        </button>
        <div>
          <h2 className="text-2xl font-bold">تعديل فاتورة</h2>
          <p className="text-sm text-slate-500">{invoice.number} — يتم تسوية المخزون تلقائياً</p>
        </div>
      </div>

      <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium mb-1 block">العميل</label>
            <SearchSelect
              value={customerId}
              display={data.customers.find(c => c.id === customerId)?.name || ''}
              placeholder="ابحث عن العميل..."
              // PC-109 (قرار ١٤ ديسمبر): العميل الموقوف ما يظهرش في قائمة اختيار مستند جديد.
              // تحذير مش إخفاء اتحوّل لقرار: يُرجّع «نشط» من شاشة العملاء الأول (وبوابتين في الستور).
              options={data.customers.filter(c => !customerIsStopped(c)).map(c => ({ id: c.id, label: c.name, sub: c.phone }))}
              onQueryChange={() => setCustomerId('')}
              onPick={(id) => setCustomerId(id)}
            />
          </div>
          <div>
            <label className="text-sm font-medium mb-1 block">التاريخ</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
          </div>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-700 pt-4">
          <label className="text-sm font-medium mb-2 block">الأصناف</label>
          <div className="flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[200px]">
              <SearchSelect
                value={selectedProductId}
                display={productSearch}
                placeholder="ابحث عن صنف..."
                options={data.products.map(p => ({ id: p.id, label: p.name, sub: `${formatCurrency(p.salePrice)} — مخزون: ${p.currentStock}` }))}
                onQueryChange={q => { setProductSearch(q); setSelectedProductId(''); }}
                onPick={(id, label) => { setSelectedProductId(id); setProductSearch(label); }}
              />
            </div>
            <NumberInput value={qty} onChange={setQty} onRawText={setQtyRaw} fieldLabel="كمية السطر الجديد" min={MIN_QUANTITY} placeholder="الكمية"
              className="w-20 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-center" />
            <button type="button" onClick={addItem} className="bg-accent-bg text-white px-4 py-2.5 rounded-xl flex items-center gap-1">
              <Plus className="w-4 h-4" /> إضافة
            </button>
          </div>
        </div>

        {liveShortageWarning && (
          <div data-stock-shortage="1" role="status"
            className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 whitespace-pre-line">
            {liveShortageWarning}
          </div>
        )}
        {items.length > 0 && (
          <table className="w-full text-sm mt-4">
            <thead className="bg-slate-50 dark:bg-slate-800">
              <tr>
                <th className="text-right p-3">الصنف</th>
                <th className="text-right p-3">الكمية</th>
                <th className="text-right p-3">السعر</th>
                <th className="text-right p-3">الإجمالي</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, idx) => (
                <tr key={`${item.productId}-${idx}`} className="border-t border-slate-100 dark:border-slate-700">
                  <td className="p-3">{item.productName}</td>
                  <td className="p-3">
                    <NumberInput value={item.quantity} min={MIN_QUANTITY}
                      fieldLabel={`كمية «${item.productName}»`}
                      onRawText={t => setLineRaws(m => ({ ...m, [idx]: { ...(m[idx] || {}), quantity: t } }))}
                      onChange={q => {
                        const safeQ = q > 0 ? q : 0;
                        setItems(items.map((i, j) => j === idx
                          ? { ...withoutDerivedCost(i), quantity: safeQ, total: safeQ * i.unitPrice } : i));
                      }}
                      className="w-20 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-center" />
                  </td>
                  <td className="p-3">
                    <NumberInput value={item.unitPrice} min={0}
                      fieldLabel={`سعر «${item.productName}»`}
                      onRawText={t => setLineRaws(m => ({ ...m, [idx]: { ...(m[idx] || {}), unitPrice: t } }))}
                      onChange={price => {
                        const safeP = price >= 0 ? price : 0;
                        setItems(items.map((i, j) => j === idx
                          ? { ...withoutDerivedCost(i), unitPrice: safeP, total: i.quantity * safeP } : i));
                      }}
                      className="w-24 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-center" />
                  </td>
                  <td className="p-3 font-medium">
                    {formatCurrency(item.total)}
                    {((item as any).priceUnreadable === true || (typeof (item as any).unitPrice === 'string' && !(Number(String((item as any).unitPrice).replace(/[^0-9.-]/g, '')) > 0))) && (
                      <span className="block text-[10px] text-amber-700 dark:text-amber-300 font-bold">سطر بسعر غير مقروء — القيمة غير معروفة</span>
                    )}
                  </td>
                  <td className="p-3">
                    <button type="button" onClick={() => { setItems(items.filter((_, j) => j !== idx)); setLineRaws({}); }} className="p-1 hover:bg-red-50 dark:hover:bg-red-900/30 rounded">
                      <Trash2 className="w-4 h-4 text-danger" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="flex flex-wrap gap-4 items-center justify-between pt-4 border-t border-slate-100 dark:border-slate-700">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <label className="text-sm">الخصم:</label>
              <NumberInput value={discount} min={0} onChange={setDiscount} onRawText={setDiscountRaw} fieldLabel="الخصم"
                className="w-28 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
              {discount > subtotal && (
                <span className="text-xs font-bold text-amber-700 dark:text-amber-300" data-discount-over-subtotal="1">
                  الخصم {formatCurrency(discount)} أكبر من إجمالي البنود {formatCurrency(subtotal)} — عند الحفظ هيتطلب تأكيد تقييده إلى {formatCurrency(subtotal)} والإجمالي صفر.
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <label className="text-sm">مسدد الآن:</label>
              <NumberInput value={paidNow} min={0} onChange={setPaidNow} onRawText={setPaidNowRaw} fieldLabel="مسدد الآن"
                className="w-28 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
              {/* PC-047: يوم الدفع خانة صريحة في التعديل كمان. */}
              <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                يوم الدفع:
                <input type="date" value={paidDate} max={todayLocalDate()} onChange={(e) => setPaidDate(e.target.value)}
                  className="px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none"
                  data-paid-date-input="1" />
              </label>
              <span className="text-xs text-slate-500">بيتسجّل تحصيل على العميل مع الحفظ</span>
            </div>
          </div>
          <div className="text-left space-y-1">
            <div className="text-sm text-slate-500">المجموع: {formatCurrency(subtotal)}</div>
            <div className="text-xl font-bold text-secondary">الصافي: {formatCurrency(total)}</div>
            <div className="text-sm text-slate-600 dark:text-slate-300">
              المدفوع على الفاتورة: {formatCurrency(paidOnInvoice)}
              {invoice.total !== total && (
                <span className="block text-xs font-bold text-amber-700 dark:text-amber-300">
                  التعديل بيغيّر الإجمالي من {formatCurrency(invoice.total)} إلى {formatCurrency(total)}
                </span>
              )}
              <span className={`block text-xs font-bold ${remainingAfterSave > 0 ? 'text-danger' : 'text-emerald-700 dark:text-emerald-300'}`}>
                المتبقي على العميل بعد الحفظ: {formatCurrency(remainingAfterSave)}
              </span>
              {remInfo.returnsNet > 0 && (
                <span className="block text-xs text-slate-500">مرتجعات على الفاتورة: {formatCurrency(remInfo.returnsNet)}{remInfo.refunds > 0 ? ` — مسترد نقداً: ${formatCurrency(remInfo.refunds)}` : ''}</span>
              )}
              {freeCollections > 0 && (
                <span className="block text-xs text-slate-500">تحصيل على الحساب (مش مربوط بالفاتورة): {formatCurrency(freeCollections)}</span>
              )}
              {creditAfterSave > 0 && (
                <span className="block text-xs font-bold text-sky-700 dark:text-sky-300">
                  رصيد دائن للعميل: {formatCurrency(creditAfterSave)}
                </span>
              )}
            </div>
            {/* م6-أ: الرقم صح ومش مفهوم. التكلفة المحفوظة على السطر مش بتتغيّر بتعديل الكمية أو
                السعر، فالربح بيتحرك بفرق السعر — والسطر ده بيقول كده للموظف بدل ما يسأل كل مرة. */}
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              تكلفة السطور محفوظة بسعر وقت البيع ومش بتتغيّر بتعديل الكمية أو السعر — الفرق في الصافي هو فرق سعر البيع، مش تكلفة جديدة.
            </div>
            {items.some((it: any) => it && (it.priceUnreadable === true || (typeof it.unitPrice === 'string' && !(Number(String(it.unitPrice).replace(/[^0-9.-]/g, '')) > 0)))) && (
              <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300">إجمالي هذه الفاتورة غير معروف — فيها سطر بسعر غير مقروء</div>
            )}
          </div>
        </div>

        <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="ملاحظات"
          rows={2} className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />

        <div className="flex gap-3">
          <button onClick={handleSave} className="flex-1 bg-accent-bg text-white py-3 rounded-xl font-medium hover:bg-emerald-600">
            حفظ التعديلات
          </button>
          <button onClick={() => navigate('/invoices')} className="px-6 bg-slate-100 dark:bg-slate-700 py-3 rounded-xl font-medium">
            إلغاء
          </button>
        </div>
      </div>
    </div>
  );
}
