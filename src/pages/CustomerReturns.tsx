import { MIN_QUANTITY } from '../lib/quantity';
import { useWriteForm } from '../lib/useWriteForm';
import { Pager, usePaged } from '../components/Pager';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useState } from 'react';
import { ensureInvoiceItems } from '../db/storage';
import { alreadyReturnedByLine, netReturnTotalForInvoice, priorReturnsForInvoice } from '../lib/discount';
import { Plus, Search, Trash2, RotateCcw } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { customerRiskOf, customerRiskConfirmText, customerIsStopped } from '../lib/customerRisk';
import { formatCurrency, formatDate, includesArabic, todayLocalDate, invoiceDateOnSave } from '../lib/utils';
import { getCustomerBalance, collectCustomerUnreadableAmounts, lastCustomerSalePrice, allocateCustomerReturnCostParts } from '../lib/accounting';
import { moneyCellText, toAmount } from '../lib/amounts';
import type { InvoiceItem } from '../types';
import { appAlert, appConfirm } from '../lib/dialogs';
import { isCancelledReturn, cancellationLabel, liveReturns, visibleNotes, cancellationNotes, cashKeptMarker } from '../lib/returnCancel';
import SearchSelect from '../components/SearchSelect';
import NumberInput, { readFieldMoney, fieldTextHint } from '../components/NumberInput';
import { quantityProblemMessage, priceProblemMessage } from '../lib/fieldTexts';

/**
 * مرتجعات العملاء:
 * عند إرجاع جزء من فاتورة بيع، يتم:
 * - إعادة الكمية إلى المخزون
 * - خصم قيمة المرتجع من رصيد العميل (المبيعات - التحصيلات - المرتجعات + المسترد)
 */
/**
 * وصلة قياس للتطوير والاختبار بس (نفس نمط `OpeningInventoryModal`): تفتح الشاشة على نموذج
 * مرتجع بسطور محمّلة واختيار محدد، عشان يُقاس سلوك الشاشة نفسها (سطور قديمة بتتشال عند تغيير
 * الاختيار). `vite build` بيستبدل `process.env.NODE_ENV` بـ"production"، فالوصلة بتتشال من
 * نسخة البيع ومعاها اسم الحقل.
 */
export interface CustomerReturnsTestSeam {
  items?: { productId: string; productName: string; quantity: number; unitPrice: number; total?: number }[];
  customerId?: string;
  invoiceId?: string;
}

export default function CustomerReturns(props: { testSeam?: CustomerReturnsTestSeam } = {}) {
  const testSeam = process.env.NODE_ENV === 'production' ? undefined : props.testSeam;
  const submitWrite = useWriteForm();
  const { data, addReturn, deleteReturn, updateReturn, updateCustomer } = useApp();
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(Boolean(testSeam && testSeam.items && testSeam.items.length > 0));
  // قرار المالك (١٤ ديسمبر): «إلغاء المرتجع» اتشال نهائياً وبديله **تعديل المرتجع**.
  const [editingId, setEditingId] = useState('');
  useUnsavedWork(showForm);

  const [customerId, setCustomerId] = useState(testSeam?.customerId || '');
  const [invoiceId, setInvoiceId] = useState(testSeam?.invoiceId || '');
  const [date, setDate] = useState(todayLocalDate());
  // نفس عيب الفاتورة: التاريخ بيتقرا وقت الفتح، والرقم/المستند وقت الحفظ — فيوم فايت لو الشاشة
  // فاضلة مفتوحة. لو الموظف ما لمسش الخانة، التاريخ هو يوم الحفظ.
  const [dateEdited, setDateEdited] = useState(false);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<InvoiceItem[]>(testSeam?.items ? (testSeam.items as any) : []);
  const [productSearch, setProductSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [qty, setQty] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  const [refundAmount, setRefundAmount] = useState<number | ''>('');
  // النص كما كتبه المستخدم — بيروح للجارد عشان يسأل بدل ما الخانة تخمّن.
  const [qtyRaw, setQtyRaw] = useState<string | null>(null);
  const [unitPriceRaw, setUnitPriceRaw] = useState<string | null>(null);
  const [refundRaw, setRefundRaw] = useState<string | null>(null);
  // مصدر سعر الوحدة المعروض قبل الحفظ (حكم المالك 2026-12-20): آخر فاتورة بيع
  // للعميل، أو تنبيه الإدخال اليدوي الإجباري بلا فاتورة سابقة.
  const [priceSource, setPriceSource] = useState('');
  const [, setItemsTick] = useState(0);
  // D4: بنود الفواتير كسولة — اختيار عميل/فاتورة/صنف يضمن بنود فواتير العميل قبل
  // أي سعر أو سقف كمية، فلا يُقرأ «متاح 0» أو سعر مفقود من رأس بلا بنود.
  const ensureCustomerItems = async (cid: string, invId?: string) => {
    const ids = data.invoices.filter(i => i.customerId === cid || (invId && i.id === invId)).map(i => i.id);
    if (ids.length) { try { await ensureInvoiceItems(ids, data); } catch (e: any) { appAlert('تعذّر تحميل بنود فواتير العميل — لا تسجّل المرتجع قبل إعادة المحاولة.\n' + String(e?.message || e || '')); } }
    setItemsTick(t => t + 1);
  };

  const returnsList = data.returns.filter(r =>
    includesArabic(r.customerName, search) || includesArabic(r.notes, search)
  ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const paged = usePaged(returnsList, search);

  const customerInvoices = data.invoices.filter(i => i.customerId === customerId);
  const selectedInvoice = data.invoices.find(i => i.id === invoiceId);

  // PC-103 (قرار ١٤ ديسمبر): العميل المتوقف والمديونية القديمة — تحذير أحمر بالتفاصيل، مش إخفاء.
  const customerRisk = (() => {
    const customer = data.customers.find(c => c.id === customerId);
    return customer ? customerRiskOf(customer, data) : null;
  })();

  /** فتح نموذج التعديل على مرتجع قائم — نفس النموذج، وبيحفظ على نفس المستند. */
  const startEdit = (r: any) => {
    void ensureCustomerItems(r.customerId || '', r.invoiceId || '');
    setEditingId(r.id);
    setCustomerId(r.customerId || '');
    setInvoiceId(r.invoiceId || '');
    setDate(r.date || todayLocalDate());
    setDateEdited(true);
    setNotes(visibleNotes(r));
    setItems((r.items || []).map((i: any) => ({
      productId: i.productId,
      productName: i.productName,
      quantity: Number(i.quantity) || 0,
      unitPrice: toAmount(i.unitPrice),
      total: toAmount(i.total)
    })));
    setRefundAmount(toAmount(r.refundAmount) > 0 ? toAmount(r.refundAmount) : '');
    setRefundRaw(null);
    setShowForm(true);
  };

  // منتقي الصنف/السعر مربوط بالعميل والفاتورة الحاليين: تغيير أيٍّ منهما أو إغلاق
  // النموذج يصفّره، فلا يتسرّب سعر عميل سابق لمرتجع عميل آخر (مراجعة مستقلة).
  const clearPicker = () => {
    setSelectedProductId('');
    setProductSearch('');
    setQty(1);
    setUnitPrice(0);
    setQtyRaw(null);
    setUnitPriceRaw(null);
    setPriceSource('');
  };

  const resetForm = () => {
    setEditingId('');
    setShowForm(false);
    setCustomerId('');
    setInvoiceId('');
    setItems([]);
    setNotes('');
    setRefundAmount('');
    setRefundRaw(null);
    setDate(todayLocalDate());
    clearPicker();
  };

  /**
   * PC-059 (قرار ١٤ ديسمبر): لما الاختيار يتغيّر (عميل أو فاتورة)، السطور المضافة كانت بتفضل
   * بأسعار العميل/الفاتورة **السابقين** — مرتجع بسعر حد تاني. القاعدة: السطور تتشال وتُقال
   * بالاسم، والمحل يضيفها من جديد بالسعر الصح. مفيش سطر بيفضل بسعر اختيار مش اختياره.
   */
  const dropStaleLines = (what: string) => {
    setNotes('');
    clearPicker();
    if (items.length === 0) return;
    const dropped = items.map(i => `${i.productName} × ${i.quantity} بسعر ${i.unitPrice}`).join('، ');
    setItems([]);
    setRefundAmount('');
    setRefundRaw(null);
    appAlert(`اتغيّر ${what} — سطور المرتجع اتشالت (${dropped}) لأن أسعارها كانت من الاختيار القديم. ضيفها من جديد بالسعر الصح.`);
  };

  // عند اختيار صنف (حكم المالك 2026-12-20): السعر يُعرض على صاحب المحل قبل الحفظ
  // ليؤكّده أو يعدّله — من الفاتورة المرتبطة إن وُجدت، وإلا من آخر فاتورة بيع
  // سابقة للعميل نفسه للصنف نفسه. بلا فاتورة سابقة: لا سعر مقترح من سعر اليوم،
  // والقيمة اليدوية إجبارية وإلا لا يُحفظ المرتجع.
  const handlePickProduct = async (id: string, label: string) => {
    await ensureCustomerItems(customerId, invoiceId || undefined);
    setSelectedProductId(id);
    setProductSearch(label);
    const invItem = selectedInvoice?.items.find(ii => ii.productId === id);
    if (selectedInvoice && !invItem) {
      setUnitPrice(0);
      setPriceSource(`الصنف مش موجود في الفاتورة المرتبطة ${selectedInvoice.number || ''} — المرتجع المرتبط ما يرجّعش صنف ما اتباعش فيها.`);
    } else if (invItem) {
      setUnitPrice(invItem.unitPrice);
      setPriceSource(`سعر الوحدة من الفاتورة المرتبطة ${selectedInvoice?.number || ''} — أكّده أو عدّله قبل الحفظ.`);
    } else if (customerId) {
      const last = lastCustomerSalePrice(data.invoices, customerId, id, date);
      if (last) {
        setUnitPrice(last.unitPrice);
        setPriceSource(`سعر الوحدة من آخر فاتورة بيع للعميل (${last.invoiceNumber}${last.date ? ` — ${formatDate(last.date)}` : ''}) — أكّده أو عدّله قبل الحفظ.`);
      } else {
        setUnitPrice(0);
        setPriceSource('لا توجد فاتورة بيع سابقة لهذا العميل لهذا الصنف — اكتب سعر الوحدة يدويًا، ولن يُحفظ المرتجع من دونه.');
      }
    } else {
      setUnitPrice(0);
      setPriceSource('اختر العميل أولًا ليأتي سعر الوحدة من آخر فاتورة بيع له، أو اكتبه يدويًا — لن يُحفظ المرتجع بسعر فارغ أو صفر.');
    }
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
        ? `سعر الوحدة «${unitPriceRaw}» يحتمل قراءتين (${priceRead.ambiguous[0]} أو ${priceRead.ambiguous[1]}) — اكتبه بوضوح قبل الإضافة.`
        : `سعر الوحدة «${unitPriceRaw ?? ''}» مش رقم واضح — اكتبه بوضوح قبل الإضافة.${fieldTextHint(unitPriceRaw ?? '')}`);
      return;
    }
    if (qty <= 0 || unitPrice < 0) {
      appAlert(qty <= 0 ? quantityProblemMessage('الكمية', qty) : priceProblemMessage('السعر', unitPrice));
      return;
    }
    // حكم المالك 2026-12-20: مرتجع بلا فاتورة لا يُحفظ بسعر فارغ أو صفر — السعر
    // من آخر فاتورة بيع للعميل معروضًا للتأكيد/التعديل، أو قيمة يدوية إجبارية.
    if (!invoiceId && !(unitPrice > 0)) {
      appAlert('سعر الوحدة مطلوب في المرتجع غير المرتبط بفاتورة — اكتبه يدويًا قبل الإضافة، ولن يُحفظ المرتجع من دونه.');
      return;
    }
    const existing = items.find(i => i.productId === product.id && i.unitPrice === unitPrice);
    if (existing) {
      setItems(items.map(i => (i.productId === product.id && i.unitPrice === unitPrice)
        ? { ...i, quantity: i.quantity + qty, total: (i.quantity + qty) * i.unitPrice }
        : i));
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
    setQtyRaw(null);
    setUnitPriceRaw(null);
    setPriceSource('');
  };

  const grossTotal = items.reduce((s, i) => s + i.total, 0);
  // AG-P2-D: المعاينة تحسب نفس توزيع الفاتورة (أكبر باقي)، فلا يظهر للمحل رقم ثم يُحفظ غيره.
  // معاينة غير المرتبط = المحفوظ: خصم فاتورة المصدر يصل لقيمة المرتجع في المتجر،
  // فالمعاينة تحسبه بنفس التخصيص بدل عرض الإجمالي الخام (مراجعة مستقلة).
  const unlinkedNet = (() => {
    if (selectedInvoice || !customerId || items.length === 0) return null;
    const prior: any[] = liveReturns(data.returns).filter((ret: any) => ret.customerId === customerId && ret.id !== editingId);
    let net = 0;
    for (const item of items) {
      const alloc = allocateCustomerReturnCostParts(
        data.invoices.filter((i: any) => i.customerId === customerId), prior,
        item.productId, item.unitPrice, item.quantity, date);
      let accounted = 0;
      for (const part of alloc.parts) {
        const srcInv = part.invoiceId ? data.invoices.find((i: any) => String(i.id) === String(part.invoiceId)) : null;
        const line = srcInv && part.invoiceLineIndex !== undefined ? srcInv.items[part.invoiceLineIndex] : null;
        if (srcInv && line && toAmount(srcInv.discount) > 0 && Number(line.quantity) > 0) {
          const lineNetUnit = (toAmount(line.total) - toAmount(line.discountSharePi) / 100) / Number(line.quantity);
          const ratio = toAmount(line.unitPrice) > 0 ? lineNetUnit / toAmount(line.unitPrice) : 1;
          net += part.quantity * item.unitPrice * Math.min(1, Math.max(0, ratio));
        } else {
          net += part.quantity * item.unitPrice;
        }
        accounted += part.quantity;
      }
      if (accounted < item.quantity - 1e-9) net += (item.quantity - accounted) * item.unitPrice;
      prior.push({ invoiceId: '', date, items: [{ productId: item.productId, quantity: item.quantity, unitPrice: item.unitPrice }] });
    }
    return Math.max(0, Math.round(net * 100) / 100);
  })();
  const invoiceDiscountAlloc = selectedInvoice && (selectedInvoice.items || []).length > 0
    ? netReturnTotalForInvoice(
        selectedInvoice.items,
        selectedInvoice.discount,
        items,
        // AGP-061 (مقاس المشرف ١١:٢٠): الستور بيستثني المرتجع اللي بيتعدّل
        // (`AppContext.tsx:2547` `ret.id !== replacing?.id`)، والمعاينة ما كانتش بتستثنيه —
        // فالمحل بيشوف «المتبقي ٠» والدرج بيسجّل ٩٠. القاعدة واحدة: نفس الاستثناء في الاتنين.
        alreadyReturnedByLine(selectedInvoice.items, priorReturnsForInvoice(liveReturns(data.returns), selectedInvoice.id, editingId))
      )
    : unlinkedNet !== null
      ? { netPi: Math.round(unlinkedNet * 100), grossPi: Math.round(grossTotal * 100), discountPi: Math.round((grossTotal - unlinkedNet) * 100) }
      : { netPi: Math.round(grossTotal * 100), grossPi: Math.round(grossTotal * 100), discountPi: 0 };
  const discountShare = invoiceDiscountAlloc.discountPi / 100;
  const netReturnTotal = invoiceDiscountAlloc.netPi / 100;

  // AGP-061 وجه (ب) (مقاس المشرف ١١:٢٨): سطرا الرصيد في معاينة التعديل كانوا بيحسبوا المرتجع
  // اللي بيتعدّل كأنه لسه موجود: فاتورة ٢×١٠٠ بخصم ٢٠ (١٨٠) + مرتجع ٢ وحدة (١٨٠) ⇒ تعديل لوحدة
  // كان بيطبع «الرصيد الحالي ٠» (والصح ١٨٠) و«بعد المرتجع −٩٠» (والصح +٩٠). الفرق = إجمالي
  // المرتجع المعدَّل. الحساب بقى على نفس قاعدة الستور: المرتجع المعدَّل مستثنى.
  const balanceData = (() => {
    if (!editingId) return data;
    const withoutEdited = (data.returns || []).filter(r => String((r as any).id || '') !== String(editingId));
    return { ...data, returns: withoutEdited as any };
  })();
  // الرصيد الحالي المستحق على العميل قبل تسجيل هذا المرتجع (المرتجع المعدَّل مستثنى)
  const customerCurrentBalance = (() => {
    if (!customerId) return null;
    const customer = data.customers.find(c => c.id === customerId);
    if (!customer) return null;
    return getCustomerBalance(customer, balanceData as any);
  })();
  // AG-P2: الرصيد استبعد صفوفاً مبالغها غير مقروءة — الشاشة تقول كم استبعدت ونطاقها
  const customerUnreadable = (() => {
    if (!customerId) return null;
    const customer = data.customers.find(c => c.id === customerId);
    return customer ? collectCustomerUnreadableAmounts(customer, balanceData as any) : null;
  })();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('handleSubmit', async (write) => {
    await ensureCustomerItems(customerId, invoiceId || undefined);
    const customer = data.customers.find(c => c.id === customerId);
    if (!customer || items.length === 0) {
      appAlert('اختر العميل وأضف أصنافاً');
      return;
    }
    if (!invoiceId && items.some(i => !(toAmount(i.unitPrice) > 0))) {
      appAlert('فيه بند في المرتجع غير المرتبط بفاتورة بسعر وحدة فارغ أو صفر — اكتب قيمته يدويًا، ولن يُحفظ المرتجع من دونها.');
      return;
    }
    // PC-103: مديونية قديمة أو عميل متوقف ⇒ التحذير بالنص والتأكيد الصريح قبل أي حفظ.
    const riskText = customerRiskConfirmText(customerRisk);
    if (riskText && !appConfirm(riskText)) return;
    // PC-109: العميل الموقوف ما ياخدش مرتجع جديد. التأكيد فوق معناه قرار صريح بإرجاعه «نشط»
    // (النص بيقول كده بالحرف)، وبعده الستور بيقبل. لو الإرجاع فشل، ما فيش مرتجع.
    const pickedCustomer = data.customers.find(c => c.id === customerId);

    // النص الغامض في خانة المسترد بيمنع الحفظ — لا صفر ولا رقم مخمَّن.
    const refundRead = readFieldMoney(refundRaw ?? (refundAmount === '' ? '' : String(refundAmount)));
    if (refundRead.value === null) {
      appAlert(refundRead.ambiguous
        ? `المبلغ المسترد «${refundRaw}» يحتمل قراءتين (${refundRead.ambiguous[0]} أو ${refundRead.ambiguous[1]}) — اكتبه بوضوح أو اتركه فارغاً.`
        : `المبلغ المسترد «${refundRaw ?? ''}» مش رقم واضح — اكتبه بوضوح أو اتركه فارغاً.${fieldTextHint(refundRaw ?? '')}`);
      return;
    }
    const refundVal = refundAmount === '' ? 0 : toAmount(refundAmount);
    if (refundVal < 0) {
      appAlert('المبلغ المسترد لا يمكن أن يكون سالباً');
      return;
    }

    // إذا رُبطت بفاتورة: التحقق أن إجمالي الكمية المرجعة لكل صنف لا يتجاوز المباعة (ناقص المرتجعات السابقة)
    if (invoiceId) {
      const invoice = data.invoices.find(i => i.id === invoiceId);
      if (invoice) {
        // (١٤ ديسمبر، محاكاة دورة محل): المرتجع اللي بيتعدّل كان محسوباً في «اترجّع سابقاً»،
        // فتعديل كمية ١ ← ٢ كان بيترفض و«المتاح ١» والصح ٢. الستور (`addReturn`) بيستثنيه صح؛
        // الشاشة بقت على نفس القاعدة: المرتجع اللي بيتعدّل مش «سابق».
        const editingReturnId = String(editingId || '');
        const previousReturns = liveReturns(data.returns)
          .filter(r2 => r2.invoiceId === invoiceId)
          .filter(r2 => !editingReturnId || String(r2.id) !== editingReturnId);
        const returningQtyByProduct: Record<string, number> = {};
        for (const item of items) {
          returningQtyByProduct[item.productId] = (returningQtyByProduct[item.productId] || 0) + item.quantity;
        }
        for (const [productId, reqQty] of Object.entries(returningQtyByProduct)) {
          const sold = invoice.items
            .filter(ii => ii.productId === productId)
            .reduce((s, ii) => s + ii.quantity, 0);
          const alreadyReturned = previousReturns.reduce((s, r) => {
            return s + r.items.filter(ii => ii.productId === productId).reduce((rs, ii) => rs + ii.quantity, 0);
          }, 0);
          const available = sold - alreadyReturned;
          if (reqQty > available) {
            const pName = items.find(i => i.productId === productId)?.productName || productId;
            appAlert(`لا يمكن إرجاع ${reqQty} من "${pName}". المتاح للإرجاع من هذه الفاتورة: ${available}`);
            return;
          }
        }
      }
    }

    // ١٥ ديسمبر (قرار المشرف): خانة الملاحظات بتتعرض **منضّفة** من سطور الوسوم، فالوسوم بتتعاد
    // من الأعمدة وقت الحفظ. من غير كده تعديل ملاحظة مرتجع ملغي كان بيلغي الإلغاء بصمت
    // (الحالة بتتقرا من النص في القاعدة) — وده تغيير صامت لرصيد العميل.
    const editingRow = editingId ? (data.returns || []).find(r => String(r.id) === String(editingId)) : null;
    const notesOnSave = (() => {
      const typed = String(notes || '');
      if (!editingRow || !isCancelledReturn(editingRow)) return typed;
      const kept = Number((editingRow as any).cashNotReturned) || 0;
      const rebuilt = cancellationNotes(typed, String((editingRow as any).cancelReason || ''), String((editingRow as any).cancelledAt || ''));
      return kept > 0 ? `${rebuilt}\n${cashKeptMarker(kept)}` : rebuilt;
    })();

    const payload = {
      invoiceId: invoiceId || '',
      customerId,
      customerName: customer.name,
      items,
      total: netReturnTotal,
      date: invoiceDateOnSave(date, dateEdited),
      notes: notesOnSave,
      refundAmount: refundVal
    };
    let reactivatedStopped = false;
    if (pickedCustomer && customerIsStopped(pickedCustomer)) {
      if (!appConfirm(`العميل «${pickedCustomer.name}» موقوف — هيترجّع «نشط» عشان المرتجع يتسجل. تحب تكمل؟`)) return;
      const reactivated = await updateCustomer(pickedCustomer.id, { status: 'active' });
      if (!reactivated) { appAlert('تعذّر إرجاع العميل «نشط» — لم يُسجّل المرتجع.'); return; }
      reactivatedStopped = true;
    }
    const ok = await write(() => (editingId
      ? updateReturn(editingId, payload, { refundAmount: refundRaw ?? undefined })
      : addReturn(payload, { refundAmount: refundRaw ?? undefined })));
    if (!ok) {
      if (reactivatedStopped && pickedCustomer) await updateCustomer(pickedCustomer.id, { status: pickedCustomer.status } as any);
      return;
    }
    resetForm();
  });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">مرتجعات العملاء</h2>
          <p className="text-sm text-slate-500">إرجاع بضاعة من العميل — يعيد الكمية للمخزون ويخصم من رصيد العميل</p>
        </div>
        <button onClick={() => { resetForm(); setShowForm(true); }} className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
          <Plus className="w-4 h-4" /> تسجيل مرتجع عميل
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث باسم العميل..."
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm" />
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-4 font-medium">العميل</th>
              <th className="text-right p-4 font-medium">التاريخ</th>
              <th className="text-right p-4 font-medium">الأصناف</th>
              <th className="text-right p-4 font-medium">القيمة</th>
              <th className="text-right p-4 font-medium">ملاحظات</th>
              <th className="text-right p-4 font-medium">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {returnsList.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-slate-400">لا توجد مرتجعات عملاء بعد</td></tr>
            ) : paged.pageRows.map(r => (
              <tr key={r.id} className="border-t border-slate-100 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <td className="p-4 font-medium flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-blue-500" />
                  {r.customerName}
                  {/* tip25 (حكم المالك): مرتجع بنوده ما اتقرأتش مستند تكلفته غير معروفة — يُسمّى هنا
                      بنفس صيغة الفاتورة التالفة، وإلا شاف المحل 450 ومفيش حاجة تقول له ليه. */}
                  {isCancelledReturn(r) && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200 font-bold" data-cancelled-return="1">
                      ملغي
                    </span>
                  )}
                  {(r as any).dataDamaged === true && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 font-bold" data-damaged-return="1">
                      بنودها لا تُقرأ — تكلفتها غير معروفة
                    </span>
                  )}
                </td>
                <td className="p-4">{formatDate(r.date)}</td>
                <td className="p-4 text-xs">
                  {r.items.map(i => `${i.productName} (${i.quantity})`).join('، ')}
                </td>
                <td className="p-4 font-bold text-blue-600">{moneyCellText(r.total)}
                  {toAmount((r as any).discount) > 0 && <span className="block text-[11px] font-normal text-amber-600 dark:text-amber-400">خصم المرتجع −{formatCurrency(toAmount((r as any).discount))}</span>}
                </td>
                <td className="p-4 text-slate-500">
                  {isCancelledReturn(r) && (
                    <span className="block text-xs font-bold text-slate-600 dark:text-slate-300">{cancellationLabel(r)}</span>
                  )}
                  {visibleNotes(r) || '—'}
                </td>
                <td className="p-4">
                  {/* قرار المالك 2026-12-29: تعديل وحذف المرتجع متاحان، والحذف يعكس
                      المخزون والرصيد والربح ويتسجل في التدقيق بقبل/بعد. */}
                  <div className="flex items-center gap-2">
                    {!isCancelledReturn(r) && (
                      <button
                        onClick={() => startEdit(r)}
                        className="px-2 py-1 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300"
                        title="تعديل المرتجع — المخزون والطبقات والرصيد بيتحركوا بالفرق"
                        data-edit-return="1">
                        تعديل المرتجع
                      </button>
                    )}
                    <button
                      onClick={() => submitWrite('deleteReturn:' + r.id, async write => write(() => deleteReturn(r.id)))}
                      className="px-2 py-1 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-700 hover:bg-red-50 dark:hover:bg-red-900/30 text-danger flex items-center gap-1"
                      title={isCancelledReturn(r) ? 'حذف سجل المرتجع الملغي — بلا تغيير في المخزون أو الرصيد' : 'حذف المرتجع — يعكس المخزون والرصيد والربح، ويُرفض لو البضاعة الراجعة اتباعت تاني'}
                      data-delete-return="1">
                      <Trash2 className="w-3.5 h-3.5" /> حذف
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
        <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4 overflow-y-auto" onClick={() => setShowForm(false)}>
          <form onClick={e => e.stopPropagation()} onSubmit={handleSubmit}
            className="bg-surface rounded-2xl p-6 w-full max-w-lg shadow-xl space-y-4 my-8">
            <h3 className="text-lg font-bold">{editingId ? 'تعديل مرتجع عميل' : 'تسجيل مرتجع من عميل'}</h3>
            <p className="text-xs text-slate-500">سيتم إعادة الكمية إلى المخزون وخصم القيمة من رصيد العميل</p>

            <div>
              <label className="text-sm font-medium mb-1 block">العميل *</label>
              <SearchSelect
                value={customerId}
                display={data.customers.find(c => c.id === customerId)?.name || ''}
                placeholder="ابحث عن العميل..."
                // PC-109 (قرار ١٤ ديسمبر): العميل الموقوف بيظهر في القائمة **موسوماً** مش مخفياً
                // (تحذير مش إخفاء) — والاختيار بيمرّ على تحذير أحمر وقرار صريح قبل أي حفظ.
                options={data.customers.map(c => ({
                  id: c.id,
                  label: customerIsStopped(c) ? `${c.name} (موقوف)` : c.name,
                  sub: c.phone
                }))}
                onQueryChange={() => { if (customerId) { dropStaleLines('العميل'); setCustomerId(''); setInvoiceId(''); } }}
                onPick={(id) => { if (id !== customerId) { dropStaleLines('العميل'); setCustomerId(id); setInvoiceId(''); void ensureCustomerItems(id); } }}
              />
              {customerRisk && customerRisk.lines.length > 0 && (
                <div data-customer-risk="1" className="mt-2 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 py-2 text-xs text-red-700 dark:text-red-300 space-y-1">
                  {customerRisk.lines.map((line, i) => (<p key={i} className="font-bold">{line}</p>))}
                </div>
              )}
            </div>

            {customerId && (
              <div>
                <label className="text-sm font-medium mb-1 block">ربط بفاتورة (اختياري)</label>
                <SearchSelect
                  value={invoiceId}
                  display={customerInvoices.find(inv => inv.id === invoiceId)?.number || ''}
                  placeholder="ابحث برقم الفاتورة (اتركه فارغاً لعدم الربط)..."
                  options={customerInvoices.map(inv => ({ id: inv.id, label: inv.number, sub: moneyCellText(inv.total) }))}
                  onQueryChange={() => { if (invoiceId) { dropStaleLines('الفاتورة'); setInvoiceId(''); } }}
                  onPick={(id) => { if (id !== invoiceId) { dropStaleLines('الفاتورة'); setInvoiceId(id); void ensureCustomerItems(customerId, id); } }}
                />
                {/* حكم المالك 2026-12-20: بلا ربط فاتورة، التكلفة تُورث من سطور بيع
                    العميل نفسه المسجلة؛ المجهول فقط بلا تاريخ بيع للعميل. */}
                {!invoiceId && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1" data-return-unlinked-warning="1">
                    بلا فاتورة: سعر الوحدة من آخر فاتورة بيع للعميل معروضًا للتأكيد أو التعديل، وبلا فاتورة سابقة القيمة اليدوية إجبارية. التكلفة من فواتير العميل المسجلة.
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="text-sm font-medium mb-1 block">التاريخ</label>
              <input type="date" value={date} onChange={e => { setDate(e.target.value); setDateEdited(true); }}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none" />
            </div>

            <div className="border-t border-slate-100 dark:border-slate-700 pt-3">
              <label className="text-sm font-medium mb-2 block">الأصناف المرجعة</label>
              <div className="flex flex-wrap gap-2 items-end">
                <SearchSelect
                  value={selectedProductId}
                  display={productSearch}
                  placeholder="ابحث عن صنف..."
                  options={data.products.map(p => ({ id: p.id, label: p.name, sub: formatCurrency(p.salePrice) }))}
                  onQueryChange={q => { setProductSearch(q); setSelectedProductId(''); }}
                  onPick={handlePickProduct}
                />
                <NumberInput value={qty} onChange={setQty} onRawText={setQtyRaw} fieldLabel="كمية الصنف المرتجع" min={MIN_QUANTITY} placeholder="الكمية" className="w-24 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-center text-sm outline-none" />
                <div>
                  <label className="text-[11px] text-slate-400 block mb-0.5">سعر الوحدة</label>
                  <NumberInput value={unitPrice} onChange={setUnitPrice} onRawText={setUnitPriceRaw} fieldLabel="سعر الوحدة في المرتجع" min={0} placeholder="السعر" className="w-28 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-center text-sm outline-none" />
                  {priceSource && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-[220px]" data-return-price-source="1">{priceSource}</p>
                  )}
                </div>
                <button type="button" onClick={addItem} className="bg-accent-bg text-white px-3 py-2 rounded-xl text-sm">إضافة</button>
              </div>

              {items.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm">
                  {items.map((i, idx) => (
                    <li key={`${i.productId}-${i.unitPrice}-${idx}`} className="flex justify-between items-center bg-slate-50 dark:bg-slate-800 rounded-lg px-3 py-2 gap-2">
                      <span>{i.productName} × {i.quantity} ({moneyCellText(i.unitPrice)})</span>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{moneyCellText(i.total)}</span>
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
                  ))}
                  {discountShare > 0 && (
                    <>
                      <li className="flex justify-between text-xs text-slate-500 pt-1">
                        <span>إجمالي البنود قبل الخصم</span>
                        <span>{formatCurrency(grossTotal)}</span>
                      </li>
                      <li className="flex justify-between text-xs text-amber-600 dark:text-amber-400">
                        <span>خصم المرتجع</span>
                        <span>- {formatCurrency(discountShare)}</span>
                      </li>
                    </>
                  )}
                  <li className="flex justify-between font-bold pt-2 border-t border-slate-200 dark:border-slate-600">
                    <span>صافي قيمة المرتجع</span>
                    <span className="text-blue-600">{formatCurrency(netReturnTotal)}</span>
                  </li>
                </ul>
              )}
            </div>

            {customerCurrentBalance != null && (
              <div className="text-xs bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 rounded-xl px-3 py-2">
                الرصيد الحالي المستحق على العميل (قبل هذا المرتجع): <strong>{formatCurrency(customerCurrentBalance)}</strong>
                {customerUnreadable && customerUnreadable.total > 0 && (
                  <span className="block mt-1 text-amber-700 dark:text-amber-400 text-xs">
                    {customerUnreadable.total} مبلغ في رصيد هذا العميل لا يُقرأ ومستبعد منه ({customerUnreadable.invoices} فاتورة، {customerUnreadable.collections} تحصيل، {customerUnreadable.settlements} تسوية عميل، {customerUnreadable.returns} مرتجع) — لم يُحسب صفراً. النطاق: رصيد هذا العميل وحده. المرتجع الجديد يُسجَّل كما هو، والرصيد يبقى ناقص السجل المستبعد حتى يُصحَّح مبلغه.
                    <ul className="mt-0.5 space-y-0.5">
                      {customerUnreadable.rows.map(r => (
                        <li key={r.table + r.id} data-unreadable-row={`${r.table}:${r.id}`}>
                          {r.label} — النص المخزَّن «{r.raw}»
                        </li>
                      ))}
                    </ul>
                  </span>
                )}
              </div>
            )}

            <div>
              <label className="text-xs text-slate-500 block mb-1">المبلغ المسترد نقداً للعميل (اختياري)</label>
              <NumberInput
                value={refundAmount === '' ? 0 : refundAmount}
                onChange={v => setRefundAmount(v)}
                onRawText={setRefundRaw}
                fieldLabel="المبلغ المسترد نقداً"
                min={0}
                placeholder="اتركه فارغاً إن لم تُعِد أي نقود للعميل"
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                نقداً للعميل فقط.
              </p>
            </div>

            {/* D4 (قرار ١٤ ديسمبر): معاينة أثر المبلغ على الرصيد قبل الحفظ — الكاش الخارج والباقي خصم. */}
            {(() => {
              const cashOut = Math.max(0, toAmount(refundAmount === '' ? 0 : refundAmount));
              const onAccount = Math.max(0, Math.round((netReturnTotal - cashOut) * 100) / 100);
              const balanceAfter = customerCurrentBalance == null
                ? null
                : Math.round((customerCurrentBalance - netReturnTotal + cashOut) * 100) / 100;
              return (
                <div data-refund-preview="1" className="text-xs rounded-xl bg-slate-50 dark:bg-slate-800 px-3 py-2 space-y-1">
                  <p>الكاش الخارج للعميل: <strong data-cash-out="1">{formatCurrency(cashOut)}</strong></p>
                  <p>الباقي خصم على الحساب: <strong data-on-account="1">{formatCurrency(onAccount)}</strong></p>
                  {balanceAfter != null && (
                    <p data-balance-after-return="1">الرصيد بعد هذا المرتجع: <strong>{formatCurrency(balanceAfter)}</strong></p>
                  )}
                </div>
              );
            })()}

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
