/**
 * تحويل عملية الموبايل إلى نفس مدخلات دوال البرنامج.
 *
 * الواجهة هي اللي بتطبّق العمليات (مش السيرفر) لأن الحفظ في Agri Plus بيستبدل الجداول من
 * الذاكرة — راجع ورقة التصميم §2. الملف ده نقي: بيبني المدخلات بس، والتنفيذ في AppContext.
 */
import { roundMoney, localDateKey, todayLocalDate } from './utils';

export interface SyncOp {
  opId: string;
  kind: string;
  at?: string;
  invoiceNumber?: string | null;
  payload: any;
}

export interface SyncInvoiceInput {
  invoice: {
    customerId: string;
    customerName: string;
    items: Array<{ productId: string; productName: string; quantity: number; unitPrice: number; total: number }>;
    subtotal: number;
    discount: number;
    total: number;
    notes: string;
    date: string;
  };
  paidAmount: number;
  /** تحذير مقروء لو الخصم المرسل أكبر من البنود وقُصّ — لا قصّ صامت */
  discountWarning?: string;
}

/**
 * يوم المستند من قيمة وصلت من الموبايل — **اليوم المحلي**، مش يوم UTC.
 *
 * العيب المقيس (تدقيق مستقل ١.٧.٣٤، ١٣ ديسمبر): كان `toISOString().slice(0,10)`، فبيعة
 * ١٢ ديسمبر ٠١:٣٠ ص (القاهرة، ‎+٢) بتتسجّل «2026-12-11»، وبيعة ١ ديسمبر ١٢:٢٠ ص بتقع في
 * **شهر نوفمبر** — فتقارير اليوم والشهر بتغلط والمبلغ صح. ونفس السطر كان بيرجّع يوم UTC لما
 * التاريخ يوصل غير مقروء.
 *
 * القانون: تاريخ مجرّد `YYYY-MM-DD` (اللي الموبايل بيبعته) يفضل كما هو — هو يوم محلي أصلاً؛
 * وأي طابع زمني (ISO بإزاحة أو بـUTC، أو رقم) بيتحوّل لليوم المحلي بنفس دالة المشروع
 * `localDateKey`؛ والغياب أو التالف ⇒ يوم الجهاز المحلي `todayLocalDate`.
 */
function dateOf(op: SyncOp, value: any): string {
  const raw = typeof value === 'string' && value.trim()
    ? value.trim()
    : (typeof value === 'number' && Number.isFinite(value) ? String(value) : (op.at || ''));
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw));
  if (bare) {
    const date = new Date(`${raw}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : ''; // R-070 لا تاريخ اليوم صامتًا
  }
  // رقم أو نص رقمي طويل = طابع زمني بالمللي ثانية (الموبايل ممكن يبعته كده)
  const numeric = typeof value === 'number' && Number.isFinite(value)
    ? value
    : (/^\d{10,}$/.test(String(raw)) ? Number(raw) : null);
  if (numeric !== null && Number.isFinite(numeric)) {
    const date = new Date(numeric);
    return Number.isFinite(date.getTime()) ? localDateKey(date.toISOString()) : '';
  }
  const parsed = Date.parse(String(raw));
  if (!Number.isFinite(parsed)) return '';
  const local = localDateKey(String(raw));
  return local || '';
}

function lines(items: any[]) {
  // PDF16 (٨): بنود جاية نصاً (مش قائمة) كانت بتتحوّل قائمة فاضية صامتاً —
  // رفض عربي مسمّى، والعملية تفضل في الطابور بدل فاتورة بلا بنود.
  if (items !== undefined && items !== null && !Array.isArray(items)) {
    throw new Error('بنود العملية الجاية من الموبايل مش قائمة (جاية نصاً) — لم تُطبَّق العملية ولم يُحفظ شيء. صحّح البنود في الموبايل وأعد الإرسال.');
  }
  return (Array.isArray(items) ? items : []).map((it) => {
    const quantity = Number(it && it.quantity) || 0;
    const unitPrice = Number(it && it.unitPrice) || 0;
    return {
      productId: String(it && it.productId ? it.productId : ''),
      productName: String(it && it.productName ? it.productName : ''),
      quantity,
      unitPrice,
      total: roundMoney(quantity * unitPrice)
    };
  });
}

export function syncInvoiceInput(op: SyncOp): SyncInvoiceInput {
  const p = op.payload || {};
  const items = lines(p.items);
  const subtotal = roundMoney(items.reduce((sum, it) => sum + it.total, 0));
  // متوسط ٣١ (دمج 1.7.67): خصم أكبر من البنود كان يُقصّ الإجمالي لصفر
  // وحقل الخصم يفضل فوق البنود بلا تحذير مقروء. الخصم يُقيَّد بإجمالي
  // البنود هنا (الحقل المحفوظ لا يتجاوز البنود أبداً) والفرق يُسمّى في
  // تحذير يعرضه المتجر بعد الحفظ — لا قصّ صامت ولا حقل كاذب.
  const wantedDiscount = Math.max(0, Number(p.discount) || 0);
  const discount = Math.min(wantedDiscount, subtotal);
  const discountWarning = wantedDiscount > subtotal
    ? `خصم فاتورة من الموبايل ${wantedDiscount} أكبر من إجمالي بنودها ${subtotal} — اتقيّد الخصم إلى ${discount} والإجمالي صفر. راجع الفاتورة في الموبايل.`
    : undefined;
  const paidAmount = Math.max(0, Number(p.paidAmount) || 0);
  return {
    invoice: {
      customerId: String(p.customerId || ''),
      customerName: String(p.customerName || ''),
      items,
      subtotal,
      discount,
      total: roundMoney(Math.max(0, subtotal - discount)),
      notes: String(p.notes || ''),
      date: dateOf(op, p.date)
    },
    paidAmount,
    ...(discountWarning ? { discountWarning } : {})
  };
}

export function syncReturnInput(op: SyncOp) {
  const p = op.payload || {};
  const items = lines(p.items);
  const total = roundMoney(items.reduce((sum, it) => sum + it.total, 0));
  return {
    invoiceId: String(p.invoiceId || ''),
    customerId: String(p.customerId || ''),
    customerName: String(p.customerName || ''),
    items,
    total,
    refundAmount: Math.max(0, Number(p.refundAmount) || 0),
    date: dateOf(op, p.date),
    notes: String(p.notes || '')
  };
}

export function syncCollectionInput(op: SyncOp) {
  const p = op.payload || {};
  return {
    customerId: String(p.customerId || ''),
    customerName: String(p.customerName || ''),
    amount: Math.max(0, Number(p.amount) || 0),
    // PC-033 (قرار ١٤ ديسمبر): التحصيل الجاي من الموبايل كان بيفقد ربطه بالفاتورة، فالمتبقي
    // على الفاتورة وربط التحصيلات بيختلف بين الهاتف والكمبيوتر. الربط بيتنقل زي ما هو،
    // والستور بيرفضه لو الفاتورة مش للعميل ده (نفس بوابة PC-051).
    invoiceId: String(p.invoiceId || ''),
    date: dateOf(op, p.date),
    notes: String(p.notes || '')
  };
}

/** سبب فشل التطبيق كما تقوله الشاشة — مفيش «تم» كذّاب. */
export function syncFailureMessage(kind: string): string {
  const what: Record<string, string> = {
    'invoice.create': 'فاتورة من الموبايل',
    'return.create': 'مرتجع من الموبايل',
    'collection.create': 'تحصيل من الموبايل',
    'product.update': 'تعديل صنف من الموبايل',
    'customer.update': 'تعديل عميل من الموبايل'
  };
  return `تعذّر تطبيق ${what[kind] || 'عملية من الموبايل'} — لسه في الطابور ولم تُحفظ. راجع رسالة الحفظ.`;
}
