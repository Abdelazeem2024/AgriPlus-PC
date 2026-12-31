import { MIN_QUANTITY } from '../lib/quantity';
import { useWriteForm } from '../lib/useWriteForm';
import { useEffect, useState } from 'react';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2, ArrowRight } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { customerRiskOf, customerRiskConfirmText, customerIsStopped } from '../lib/customerRisk';
import NumberInput from '../components/NumberInput';
import { formatDate, invoiceDateOnSave } from '../lib/utils';
import { readFieldMoney, fieldTextHint } from '../components/NumberInput';
import { formatCurrency, shopCurrency, todayLocalDate } from '../lib/utils';
import type { InvoiceItem } from '../types';
import { appAlert, appConfirm } from '../lib/dialogs';
import { invoiceSaveGate } from '../lib/invoiceSaveGate';
import { stockShortages, stockShortageWarning } from '../lib/stockShortage';
import SearchSelect from '../components/SearchSelect';
import { quantityProblemMessage, priceProblemMessage } from '../lib/fieldTexts';
import { ensureInvoiceItems } from '../db/storage';

export default function NewInvoice() {
  const submitWrite = useWriteForm();
  const { data, addInvoice, updateCustomer, addQuickProducts } = useApp();
  const navigate = useNavigate();

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [date, setDate] = useState(todayLocalDate());
  // هل الموظف لمس خانة التاريخ؟ لو لأ، التاريخ بيتحسب وقت الحفظ (شوف `invoiceDateOnSave`).
  const [dateEdited, setDateEdited] = useState(false);
  const [discount, setDiscount] = useState(0);
  const [paidNow, setPaidNow] = useState(0);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<InvoiceItem[]>([]);
  // الإغلاق بشغل غير محفوظ: الشاشة بتعلّم الـmain إن فيه سطور لسه ما اتحفظتش.


  const [productSearch, setProductSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [qty, setQty] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  // النص كما كتبه المستخدم — الخانة ما بتخمّنش، والجارد بيسأل.
  const [qtyRaw, setQtyRaw] = useState<string | null>(null);
  const [unitPriceRaw, setUnitPriceRaw] = useState<string | null>(null);
  const [discountRaw, setDiscountRaw] = useState<string | null>(null);
  const [paidNowRaw, setPaidNowRaw] = useState<string | null>(null);
  // PC-047: يوم الدفع. الافتراضي اليوم، والمحل بيقدر يكتب يوم حصلت فيه الدفعة فعلاً.
  const [paidDate, setPaidDate] = useState<string>(() => todayLocalDate());
  const [showQuick, setShowQuick] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [quickSale, setQuickSale] = useState(0);
  const [quickPurchase, setQuickPurchase] = useState(0);
  const [quickSaleRaw, setQuickSaleRaw] = useState('');
  const [quickPurchaseRaw, setQuickPurchaseRaw] = useState('');
  // An update must also protect a partially filled invoice before its first line is added.
  const hasInvoiceDraft = Boolean(items.length || customerSearch || customerId || customerName ||
    dateEdited || notes || productSearch || selectedProductId || discount || paidNow ||
    qtyRaw || unitPriceRaw || discountRaw || paidNowRaw);
  useUnsavedWork(hasInvoiceDraft);

  // عملة المحل مرة واحدة للشاشة كلها — الجدول والسطور والحوار بنفس الرمز (قرار ١١/١٢).
  const currency = shopCurrency(data.settings);
  const subtotal = items.reduce((s, i) => s + i.total, 0);
  const total = Math.max(0, subtotal - discount);
  // PC-045 (قرار ١٤ ديسمبر، حكم المالك ٢٠:٠٠): تحذير «البيع أكتر من المخزون» يظهر **على الشاشة
  // وقت الإضافة** — الموظف يشوف المتاح والمطلوب والفرق وهو لسه بيحط السطر، مش بعد ما يخلص
  // الفاتورة. نفس مصدر الحفظ (`stockShortageWarning`) — مش نص تاني محسوب في الشاشة.
  const liveShortageWarning = stockShortageWarning(stockShortages(items, data.products));
  // تدقيق مستقل (١.٧.٣٦): الباقي على العميل — رقم واحد مقروء بدل ما الموظف يحسبه في دماغه
  const remaining = Math.max(0, Math.round((total - paidNow) * 100) / 100);
  // PC-103 (قرار ١٤ ديسمبر): العميل المتوقف والمديونية القديمة — تحذير أحمر بالتفاصيل، مش إخفاء.
  // بيتحسب في كل رسم (مش useMemo): الرصيد وأقدم فاتورة بيتغيّروا مع اختيار العميل،
  // والحساب رخيص (مرور واحد على فواتير/تحصيلات العميل).
  const customerRisk = (() => {
    const customer = data.customers.find(c => c.id === customerId);
    return customer ? customerRiskOf(customer, data, currency) : null;
  })();

  const pickCustomer = (id: string, name: string) => {
    // رصيد/خطر العميل يقرأ بنود فواتيره (استبعاد غير المقروء) — ضمان محدود.
    const ids = data.invoices.filter(i => i.customerId === id).map(i => i.id);
    if (ids.length) ensureInvoiceItems(ids, data).catch((e: any) => appAlert('تعذّر تحميل بنود فواتير العميل — الرصيد المعروض قد لا يكتمل.\n' + String(e?.message || e || '')));
    setCustomerId(id);
    setCustomerName(name);
    setCustomerSearch(name);
  };

  const pickProduct = (id: string, name: string, salePrice: number) => {
    setSelectedProductId(id);
    setProductSearch(name);
    setUnitPrice(salePrice || 0);
  };

  const addLine = () => {
    const product = data.products.find(p => p.id === selectedProductId);
    if (!product) {
      appAlert('اختر صنفاً من نتائج البحث');
      return;
    }
    // الخانة بتسلّم النص؛ السطر ما يتضافش برقم مخمَّن ولا بصفر صامت.
    const qtyRead = readFieldMoney(qtyRaw ?? String(qty));
    if (qtyRead.value === null) {
      appAlert(qtyRead.ambiguous
        ? `العدد «${qtyRaw}» يحتمل قراءتين (${qtyRead.ambiguous[0]} أو ${qtyRead.ambiguous[1]}) — اكتبه بوضوح قبل إضافة الصنف.`
        : `العدد «${qtyRaw ?? ''}» مش رقم واضح — اكتبه بوضوح قبل إضافة الصنف.${fieldTextHint(qtyRaw ?? '')}`);
      return;
    }
    const priceRead = readFieldMoney(unitPriceRaw ?? String(unitPrice));
    if (priceRead.value === null) {
      appAlert(priceRead.ambiguous
        ? `سعر البيع «${unitPriceRaw}» يحتمل قراءتين (${priceRead.ambiguous[0]} أو ${priceRead.ambiguous[1]}) — اكتبه بوضوح قبل إضافة الصنف.`
        : `سعر البيع «${unitPriceRaw ?? ''}» مش رقم واضح — اكتبه بوضوح قبل إضافة الصنف.${fieldTextHint(unitPriceRaw ?? '')}`);
      return;
    }
    if (qty <= 0) {
      appAlert(quantityProblemMessage('عدد العبوات المباعة', qty));
      return;
    }
    if (unitPrice < 0) {
      appAlert(priceProblemMessage('سعر البيع', unitPrice));
      return;
    }
    // تدقيق مستقل (١.٧.٣٤): كان هنا رفض بلا سؤال (`المخزون غير كافٍ`) — يعني المحل ما يقدرش
    // يسجّل بيعة حقيقية لصنف مخزونه في البرنامج أقل من المباع، ولا حتى بعد ما يأكد. ده عكس قرار
    // المالك (١١ ديسمبر): البيع أكتر من المخزون **مسموح**، والمخزون ينزل للسالب، والتحذير بيسأل
    // ويسمّي المتاح/المطلوب/الفرق — وده اللي شاشة التعديل بتعمله (`EditInvoice.tsx:139-141`)
    // وطبقة البيانات بتسمح بيه (tip31-oversell-negative-stock). المصدر واحد: `stockShortageWarning`.
    const draftShortage = stockShortageWarning(stockShortages(
      [...items, { productId: product.id, quantity: qty }],
      data.products
    ));
    if (draftShortage && !appConfirm(draftShortage)) return;
    // فحص التكرار في مسار الفاتورة (طلب المالك، ١١ ديسمبر ١٤:٤٨): قبل الإضافة، لو نفس الصنف
    // موجود في المسودة ⇒ اعتراض **بيسمّي السطر الموجود**. قبل كده كان بيتدمج بسكوت (نفس السعر)
    // أو يبقى سطرين بلا سؤال (سعر مختلف).
    const sameProductLines = items.filter(i => i.productId === product.id);
    if (sameProductLines.length > 0) {
      const samePriceLine = sameProductLines.find(i => i.unitPrice === unitPrice);
      const ask = samePriceLine
        ? `الصنف «${product.name}» مضاف بالفعل في الفاتورة (${samePriceLine.quantity} × ${formatCurrency(samePriceLine.unitPrice, currency)}).\nتحب نجمّع الكميات في سطر واحد؟`
        : `الصنف «${product.name}» مضاف بسعر ${formatCurrency(sameProductLines[0].unitPrice, currency)} — إنت بتضيفه بـ ${formatCurrency(unitPrice, currency)}.\nيبقى سطر تاني؟`;
      if (!appConfirm(ask)) return;
    }
    const existing = items.find(i => i.productId === product.id && i.unitPrice === unitPrice);
    if (existing) {
      const newQty = existing.quantity + qty;
      setItems(items.map(i =>
        i.productId === product.id && i.unitPrice === unitPrice
          ? { ...i, quantity: newQty, total: newQty * unitPrice }
          : i
      ));
    } else {
      setItems([...items, {
        productId: product.id,
        productName: product.name,
        quantity: qty,
        unitPrice,
        total: qty * unitPrice
      }]);
    }
    setSelectedProductId('');
    setProductSearch('');
    setQty(1);
    setUnitPrice(0);
    // النص الخام بيتصفّر مع القيمة، وإلا سطر جديد ياخد قراءة السطر اللي قبله
    setQtyRaw(null);
    setUnitPriceRaw(null);
  };

  /**
   * الكيبورد في شاشة الفاتورة: موظف المحل بيكتب الصنف والعدد ويدوس Enter — من غير ما يسيب الكيبورد.
   * Enter في خانة العدد أو السعر = إضافة السطر · Escape = تفريغ السطر الحالي.
   * (الشاشة مش جوه <form>، فـEnter ما بيعملش حفظ للفاتورة — الحفظ زرار لوحده.)
   */
  const handleLineKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addLine();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setSelectedProductId('');
      setProductSearch('');
      setQty(1);
      setQtyRaw(null);
      setUnitPrice(0);
      setUnitPriceRaw(null);
    }
  };

  const handleSave = () => submitWrite('handleSave', async (write) => {
    if (!customerId) {
      appAlert('اختر العميل');
      return;
    }
    // PC-103: مديونية قديمة أو عميل متوقف ⇒ التحذير بالنص والتأكيد الصريح قبل أي حفظ.
    const riskText = customerRiskConfirmText(customerRisk);
    if (riskText && !appConfirm(riskText)) return;
    // PC-103 (مراجعة ١٤ ديسمبر): العميل الموقوف **ما يظهرش في مستند جديد**. التأكيد فوق معناه
    // قرار صريح بإرجاعه «نشط» (النص بيقول كده بالحرف)، وبعده الستور بيقبل. لو الإرجاع فشل،
    // ما فيش فاتورة — مفيش مستند لعميل موقوف.
    const pickedCustomer = data.customers.find(c => c.id === customerId);
    if (discount < 0 || paidNow < 0) {
      appAlert(discount < 0 ? `الخصم سالب (${discount}) — الخصم ما يكونش بالسالب` : `المبلغ المسدد سالب (${paidNow}) — المبلغ ما يكونش بالسالب`);
      return;
    }

    // ١٥ ديسمبر: بوابة الفاتورة (بلا أصناف · مدفوع أكبر من الإجمالي · سقف ٥٠٬٠٠٠) اتنقلت للستور
    // (`addInvoice`) — مصدر واحد لكل المسارات، والشاشة بتمرّر بوابة التأكيد.

    // ١٥ ديسمبر: تحذير «البيع أكتر من المخزون» اتنقل للستور (`addInvoice`) — مصدر واحد لكل
    // المسارات (الشاشة · المزامنة · المساعد)، والشاشة بتتمرّر `shortageGate: appConfirm`.

    // PC-063 (قرار ١٤ ديسمبر): فاتورة بتاريخ قديم ما تستهلكش بضاعة وصلت بعده — تحذير على الشاشة
    // قبل الحفظ، بأسامي الأصناف والأرقام.
    // 1.7.48: تأكيد البيع قبل طبقة المخزون في المتجر (مصدر واحد، بلا تأكيد مزدوج).

    const zeroPriced = items.filter(i => i.unitPrice === 0);
    if (zeroPriced.length > 0) {
      if (!appConfirm(`يوجد ${zeroPriced.length} صنف بسعر بيع 0 (${zeroPriced.map(i => i.productName).join('، ')}).\nهل تريد المتابعة وتسجيل الفاتورة؟`)) return;
    }

    if (items.length > 0 && paidNow <= 0) {
      if (!appConfirm(`أنت لم تدخل مبلغاً مسدداً.\n\nالفاتورة كلها هتتسجل **دين على العميل** بقيمة ${formatCurrency(total, currency)}.\nلو العميل دفع، اكتب المبلغ في خانة «المبلغ المسدد» أو اضغط «دفع الكل».\n\nتحب تكمل كفاتورة آجلة؟`)) return;
    }

    // حفظ بلا سكوت: لو الحارس رمى، المحل يشوف كلمة بدل ما يقعد يستنى حفظ ما حصلش
    let reactivatedStopped = false;
    if (pickedCustomer && customerIsStopped(pickedCustomer)) {
      if (!appConfirm(`العميل «${pickedCustomer.name}» موقوف — هيترجّع «نشط» عشان الفاتورة تتسجل. تحب تكمل؟`)) return;
      const reactivated = await updateCustomer(pickedCustomer.id, { status: 'active' });
      if (!reactivated) {
        appAlert('تعذّر إرجاع العميل «نشط» — لم تُسجّل الفاتورة.');
        return;
      }
      reactivatedStopped = true;
    }
    let ok = false;
    try {
      ok = await write(() => addInvoice({
      customerId,
      customerName,
      items,
      subtotal,
      discount,
      total,
      notes,
      date: invoiceDateOnSave(date, dateEdited)
    }, paidNow > 0 ? paidNow : 0, {
      discount: discountRaw ?? undefined,
      paidAmount: paidNowRaw ?? undefined,
      paidDate: paidNow > 0 ? paidDate : undefined
    }, { shortageGate: appConfirm }));
    } catch (e) {
      appAlert(`تعذّر الحفظ: ${String((e as any)?.message || e)}` + '\nلم يُحفظ شيء.');
    }

    if (!ok && reactivatedStopped && pickedCustomer) {
      await updateCustomer(pickedCustomer.id, { status: pickedCustomer.status } as any);
    }
    if (ok) {
      // استعادة التركيز قبل التنقل (إلكترون)
      document.body.style.pointerEvents = 'auto';
      navigate('/invoices');
    }
  });

  return (
    // ١٢ ديسمبر (قارئ M، سؤال المالك): أصغر نافذة 1100×700 وشاشة 1366×768 بتكبير 125% = 1093×614،
    // وزرار الحفظ آخر الفورم كان تحت حرف الشاشة. الزرار بقى في شريط ثابت أسفل النافذة،
    // والصفحة ليها هامش سفلي بقدره فمافيش محتوى بيتغطى.
    <div className="space-y-6 max-w-4xl pb-24">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate('/invoices')} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800">
          <ArrowRight className="w-5 h-5" />
        </button>
        <div>
          <h2 className="text-2xl font-bold">فاتورة بيع جديدة</h2>
          <p className="text-sm text-slate-500">ابحث عن العميل والأصناف ثم أضف البنود</p>
        </div>
      </div>

      <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 space-y-5">
        <div className="relative">
          <label className="text-sm font-medium mb-1 block">العميل</label>
          <SearchSelect
            value={customerId}
            display={customerSearch}
            placeholder="ابحث باسم العميل أو رقم الهاتف..."
            // PC-109 (قرار ١٤ ديسمبر): العميل الموقوف ما يظهرش في قائمة اختيار مستند جديد.
              // تحذير مش إخفاء اتحوّل لقرار: يُرجّع «نشط» من شاشة العملاء الأول (وبوابتين في الستور).
              options={data.customers.filter(c => !customerIsStopped(c)).map(c => ({ id: c.id, label: c.name, sub: c.phone }))}
            onQueryChange={q => { setCustomerSearch(q); setCustomerId(''); }}
            onPick={(id, label) => pickCustomer(id, label)}
          />
          {customerId && <p className="text-xs text-secondary mt-1">تم اختيار: {customerName}</p>}
          {customerRisk && customerRisk.lines.length > 0 && (
            <div data-customer-risk="1" className="mt-2 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 py-2 text-xs text-red-700 dark:text-red-300 space-y-1">
              {customerRisk.lines.map((line, i) => (<p key={i} className="font-bold">{line}</p>))}
            </div>
          )}
        </div>

        <div className="space-y-1">
          <input type="date" lang="ar-EG" value={date} onChange={e => { setDate(e.target.value); setDateEdited(true); }}
            className="w-full max-w-xs px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
          {/* ١١ ديسمبر: صيغة `<input type="date" lang="ar-EG">` من لوكال ويندوز مش من البرنامج — بـ`en-US`
              بتظهر شهر/يوم وبـ`ar` يوم/شهر، فالمحل بيقرا يوم غلط وهو شايف رقم صح. السطر ده
              بيقول التاريخ بالحرف بنفس `formatDate` اللي الورق بيستخدمها، فالاثنين ما يتضاربوش. */}
          {/^\d{4}-\d{2}-\d{2}$/.test(date) && (
            <p data-invoice-date-text="1" className="text-xs text-secondary">
              التاريخ: {formatDate(date)}
            </p>
          )}
        </div>

        <div className="border border-slate-200 dark:border-slate-600 rounded-xl p-4 space-y-3">
          <p className="text-sm font-medium">أصناف الفاتورة</p>
          {liveShortageWarning && (
            <div
              data-stock-shortage="1"
              role="status"
              className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 whitespace-pre-line"
            >
              {liveShortageWarning}
            </div>
          )}
          <div className="relative">
            <SearchSelect
              value={selectedProductId}
              display={productSearch}
              placeholder="ابحث عن اسم الصنف..."
              options={data.products.map(p => ({ id: p.id, label: p.name, sub: `مخزون: ${p.currentStock}` }))}
              onQueryChange={q => { setProductSearch(q); setSelectedProductId(''); }}
              onPick={(id, label) => {
                const product = data.products.find(p => p.id === id);
                pickProduct(id, label, product?.salePrice || 0);
              }}
            />
          </div>
          <div>
            <button type="button" onClick={() => { setQuickName(productSearch); setShowQuick(v => !v); }}
              className="text-sm text-secondary font-medium">+ صنف جديد</button>
            {showQuick && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
                <input value={quickName} onChange={e => setQuickName(e.target.value)} placeholder="اسم الصنف"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none" />
                <NumberInput value={quickSale} min={0} step={0.01} onChange={setQuickSale} onRawText={setQuickSaleRaw} showStored
                  placeholder="سعر البيع" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none" />
                <NumberInput value={quickPurchase} min={0} step={0.01} onChange={setQuickPurchase} onRawText={setQuickPurchaseRaw} showStored
                  placeholder="سعر الشراء" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none" />
                <button type="button" className="bg-accent-bg text-white rounded-xl text-sm font-medium"
                  onClick={() => {
                    if (!quickName.trim()) { appAlert('اكتب اسم الصنف'); return; }
                    const created = addQuickProducts([{ name: quickName.trim(), salePrice: quickSale, purchasePrice: quickPurchase }], [{ salePrice: quickSaleRaw, purchasePrice: quickPurchaseRaw }]);
                    if (!created.length) return;
                    pickProduct(created[0].id, created[0].name, created[0].salePrice || 0);
                    setShowQuick(false);
                  }}>حفظ الصنف</button>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {/* 39: حقول البيع بقت نصية بتقبل العربي — حقل المتصفح الرقمي كان بيرمي «٣» و«150٫5». */}
            <NumberInput value={qty} min={MIN_QUANTITY} onChange={setQty} onRawText={setQtyRaw} showStored onKeyDown={handleLineKeyDown}
              placeholder="عدد العبوات" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none" />
            <NumberInput value={unitPrice} min={0} step={0.01} onChange={setUnitPrice} onRawText={setUnitPriceRaw} showStored onKeyDown={handleLineKeyDown}
              placeholder="سعر البيع للعبوة" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none" />
            <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 text-sm flex items-center">
              إجمالي السطر: {formatCurrency(qty * unitPrice, currency)}
            </div>
            <button type="button" onClick={addLine} className="bg-accent-bg text-white rounded-xl text-sm font-medium flex items-center justify-center gap-1">
              <Plus className="w-4 h-4" /> إضافة صنف
            </button>
          </div>

          {items.length > 0 && (
            <table className="w-full text-sm mt-2">
              <thead className="bg-slate-50 dark:bg-slate-800">
                <tr>
                  <th className="text-right p-2">الصنف</th>
                  <th className="text-right p-2">العدد</th>
                  <th className="text-right p-2">سعر البيع</th>
                  <th className="text-right p-2">الإجمالي</th>
                  <th className="p-2"></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={idx} className="border-t border-slate-100 dark:border-slate-700">
                    <td className="p-2">{item.productName}</td>
                    <td className="p-2">{item.quantity}</td>
                    <td className="p-2">{formatCurrency(item.unitPrice, currency)}</td>
                    <td className="p-2 font-medium">{formatCurrency(item.total, currency)}</td>
                    <td className="p-2">
                      <button type="button" onClick={() => setItems(items.filter((_, i) => i !== idx))} className="p-1 hover:bg-red-50 dark:hover:bg-red-900/30 rounded">
                        <Trash2 className="w-4 h-4 text-danger" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex flex-wrap gap-4 items-end justify-between">
          <div className="space-y-2">
            <NumberInput value={discount} min={0} step={0.01} onChange={setDiscount} onRawText={setDiscountRaw} showStored
              placeholder="الخصم (إن وجد)" className="w-40 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
            {discount > subtotal && (
              <p className="text-xs font-bold text-amber-700 dark:text-amber-300" data-discount-over-subtotal="1">
                الخصم {formatCurrency(discount, currency)} أكبر من إجمالي البنود {formatCurrency(subtotal, currency)} — عند الحفظ هيتطلب تأكيد تقييده إلى {formatCurrency(subtotal, currency)} والإجمالي صفر.
              </p>
            )}
            <NumberInput value={paidNow} min={0} step={0.01} onChange={setPaidNow} onRawText={setPaidNowRaw} showStored
              placeholder="المبلغ المسدد من العميل الآن" className="w-56 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none block" />
            {/* PC-047: يوم الدفع خانة صريحة — دفعة حصلت أمس/الشهر الماضي ما تتسجلش بتاريخ النهارده. */}
            <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              يوم الدفع:
              <input type="date" lang="ar-EG" value={paidDate} max={todayLocalDate()} onChange={(e) => setPaidDate(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none"
                data-paid-date-input="1" />
            </label>
          </div>
          <div className="text-left space-y-1">
            <div className="text-sm text-slate-500">عدد الأصناف: {items.length}</div>
            <div className="text-sm text-slate-500">المجموع: {formatCurrency(subtotal, currency)}</div>
            <div className="text-xl font-bold text-secondary">الصافي: {formatCurrency(total, currency)}</div>
            {/* تدقيق مستقل (١.٧.٣٦): المسدد والباقي كانوا مش ظاهرين — موظف بيسيب الخانة فاضية
                والفاتورة بتتسجل دين كامل وهو فاكرها نقدي. السطرين دول يجعلوا الحالة مقروءة قبل الحفظ. */}
            <div className="text-sm text-slate-600 dark:text-slate-300" data-invoice-paid-line="1">
              المسدد: {formatCurrency(paidNow, currency)}
            </div>
            <div className={`text-sm font-bold ${remaining > 0.004 ? 'text-danger' : 'text-emerald-600'}`} data-invoice-remaining-line="1">
              {remaining > 0.004 ? `الباقي (دين على العميل): ${formatCurrency(remaining, currency)}` : 'مدفوعة بالكامل'}
            </div>
            <button type="button" data-invoice-pay-full="1"
              onClick={() => { setPaidNow(total); setPaidNowRaw(null); }}
              className="text-xs font-bold px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700">
              دفع الكل ({formatCurrency(total, currency)})
            </button>
          </div>
        </div>

        <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="ملاحظات الفاتورة"
          rows={2} className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />

      </div>

      <div data-invoice-save-bar="1"
        className="fixed bottom-0 left-0 right-0 z-30 bg-surface border-t border-slate-200 dark:border-slate-700 px-4 py-3 flex gap-3 shadow-[0_-4px_12px_rgba(0,0,0,0.08)]">
        <button data-invoice-save-button="1" onClick={handleSave} className="flex-1 bg-accent-bg text-white py-3 rounded-xl font-medium hover:bg-emerald-600">
          حفظ فاتورة البيع
        </button>
        <button onClick={() => navigate('/invoices')} className="px-6 bg-slate-100 dark:bg-slate-700 py-3 rounded-xl">إلغاء</button>
      </div>
    </div>
  );
}
