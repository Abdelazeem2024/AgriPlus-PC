/**
 * PC-103 (قرار عبدالعظيم ١٤ ديسمبر): العميل المتوقف والمديونية القديمة — **تحذير بالتفاصيل، مش إخفاء**.
 *
 * - العميل بيظهر عادي في القائمة، والموظف يكمّل بس بتأكيد صريح بعد التحذير.
 * - التحذير أحمر وبالنص: المديونية القديمة بالمبلغ، وأقدم فاتورة غير مسددة بتاريخها.
 * - الحالة اليدوية «متوقف» بتضيف سطر بالسبب (ملاحظات العميل، أو «غير مذكور»).
 * - الغياب مش توقف: مفيش أي فلتر تلقائي على العميل اللي ما تعاملش من مدة.
 * - التحصيل والكشف ما بيتغيّروش في أي حالة.
 */
import { getCustomerBalance } from './accounting';
import { liveReturns } from './returnCancel';

/**
 * PC-103 (مراجعة ١٤ ديسمبر): العميل الموقوف — أي حالة مش فاضية ومش «نشط»، بما فيها القيم
 * القديمة زي 'suspended'. قارئ واحد للشاشة والستور، فمافيش مكان بيعدّي من غير ما يشوفها.
 */
export function customerIsStopped(customer: any): boolean {
  const statusText = String((customer && customer.status) || '').trim().toLowerCase();
  return statusText !== '' && statusText !== 'active';
}

export type CustomerRisk = {
  /** رصيد العميل المستحق عليه (نفس رقم الكشف) */
  balance: number;
  /** تاريخ أقدم فاتورة غير مسددة (null لو مفيش) */
  oldestUnpaidDate: string | null;
  /** الحالة اليدوية «متوقف» */
  inactive: boolean;
  /** سطور التحذير الأحمر — فاضية لو مفيش خطر */
  lines: string[];
};

function money(value: number, currency: string): string {
  return `${(Math.round(value * 100) / 100).toFixed(2)} ${currency || ''}`.trim();
}

export function customerRiskOf(
  customer: any,
  data: { invoices?: any[]; collections?: any[]; customerSettlements?: any[]; returns?: any[]; customers?: any[]; settings?: any },
  currency?: string
): CustomerRisk {
  if (!customer) return { balance: 0, oldestUnpaidDate: null, inactive: false, lines: [] };
  const cur = String(currency || data?.settings?.currency || 'ج.م');
  const balance = getCustomerBalance(customer as any, data as any);
  // AGP-220 (مقاس المشرف ١١:٢٣): «أقدم فاتورة غير مسددة» كان بيتحسب بالتحصيلات المربوطة
  // بالفاتورة **بس**، ويتجاهل المرتجعات والتحصيل الحر — بينما الرصيد بيحسبهم. فاتورة ١٠٠٠
  // رجع عليها ١٠٠٠ واتحصّل حر ٥٠٠ على فاتورة ٥٠٠ ⇒ الرصيد صح والتحذير بيسجّل الفاتورة الغلط.
  // القاعدة: المتبقي على الفاتورة = الصافي − التحصيل المربوط − صافي مرتجعاتها، والتحصيل الحر
  // بيتوزّع على أقدم الفواتير أولاً (نفس منطق السداد المتعارف عليه في المحاسبة).
  const paidByInvoice: Record<string, number> = {};
  let freeCollections = 0;
  for (const c of (data.collections || [])) {
    if (String((c as any)?.customerId || '') !== String(customer.id)) continue; // R-115
    const amount = Number((c as any)?.amount) || 0;
    const id = String((c as any)?.invoiceId || '');
    if (!id) { freeCollections += amount; continue; }
    paidByInvoice[id] = (paidByInvoice[id] || 0) + amount;
  }
  // تسوية العميل خصم غير مربوط بفاتورة: تُوزَّع على أقدم مديونية مثل التحصيل الحر
  // عند تحديد أقدم فاتورة غير مسددة، لكنها لا تُسمّى تحصيلاً ولا تدخل الخزينة.
  for (const s of (data.customerSettlements || [])) {
    if (String((s as any)?.customerId || '') !== String(customer.id)) continue;
    const amount = Number((s as any)?.amount);
    if (Number.isFinite(amount) && amount > 0) freeCollections += amount;
  }
  const returnedByInvoice: Record<string, number> = {};
  for (const r of liveReturns(data.returns as any)) {
    if (String((r as any)?.customerId || '') !== String(customer.id)) continue;
    const id = String((r as any)?.invoiceId || '');
    if (!id) continue;
    // R-115: المسترد نقدًا يعيد جزءًا من المتبقي على الفاتورة.
    returnedByInvoice[id] = (returnedByInvoice[id] || 0) + (Number((r as any)?.total) || 0) - (Number((r as any)?.refundAmount) || 0);
  }
  const byDate = (data.invoices || [])
    .filter((i: any) => i && String(i.customerId) === String(customer.id) && i.dataDamaged !== true)
    .sort((a: any, b: any) => String(a.date || '').localeCompare(String(b.date || '')));
  const unpaid: any[] = [];
  let freeLeft = freeCollections;
  for (const i of byDate) {
    const id = String(i.id);
    let left = Math.round(((Number(i.total || 0)) - (paidByInvoice[id] || 0) - (returnedByInvoice[id] || 0)) * 100) / 100;
    if (freeLeft > 0 && left > 0) { const used = Math.min(freeLeft, left); left = Math.round((left - used) * 100) / 100; freeLeft -= used; }
    if (left > 0.004) unpaid.push(i);
  }
  const oldest = unpaid[0] || null;
  // أي حالة مش «نشط» = موقوف/متوقف — بما فيها القيم القديمة زي 'suspended'. كان الفحص
  // على 'inactive' بالحرف، فعميل حالته 'suspended' كان بيعدي بلا تحذير (مقاس ١٤ ديسمبر).
  const inactive = customerIsStopped(customer);
  const lines: string[] = [];
  if (balance > 0.005) {
    lines.push(
      `العميل عليه مديونية قديمة: ${money(balance, cur)}`
      + (oldest ? ` — أقدم فاتورة غير مسددة من ${oldest.date}` : '')
    );
  }
  if (inactive) {
    lines.push(`العميل موقوف — السبب: ${String(customer.notes || '').trim() || 'غير مذكور'}`);
  }
  return { balance, oldestUnpaidDate: oldest ? String(oldest.date || '') : null, inactive, lines };
}

/**
 * نص التأكيد قبل الحفظ — نفس السطور + سؤال واحد.
 * PC-103 (مراجعة ١٤ ديسمبر): العميل الموقوف **ما بيتسجلش عليه مستند جديد**. السؤال بقى قراراً
 * صريحاً بإرجاعه «نشط»؛ الرفض = مفيش مستند (مش «تكمّل عادي»).
 */
export function customerRiskConfirmText(risk: CustomerRisk | null): string {
  if (!risk || risk.lines.length === 0) return '';
  if (risk.inactive) {
    return `${risk.lines.join('\n')}\n\nالعميل موقوف — مش هينفع يتسجّل عليه مستند جديد قبل ما يترجّع «نشط».\nتحب ترجّعه نشط ونسجّل المستند؟`;
  }
  return `${risk.lines.join('\n')}\n\nالعميل هيتسجل عادي بالرصيد القديم. هل تكمّل؟`;
}
