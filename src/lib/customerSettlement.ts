import { formatMoney, roundMoney } from './utils';
import { invoiceRemaining } from './accounting';

/**
 * تسوية عميل (قرار المالك 2026-12-29): خصم مبلغ من مديونية العميل فقط.
 * ليست تحصيلاً نقدياً ولا بيعاً ولا مرتجعاً ولا مصروفاً — لا تمس الخزينة
 * ولا المخزون ولا ربح أي فاتورة قديمة. مصدرها الوحيد جدول
 * `customerSettlements`، وكل سطح يقرأ الرصيد من `getCustomerBalance`.
 */

/** رسالة تجاوز الرصيد: تسمّي العميل والمبلغين والرصيد بعدها — تأكيد صريح قبل الحفظ. */
export function settlementOverBalanceMessage(
  customerName: string,
  balanceBefore: number,
  amount: number,
  currency: string
): string | null {
  const a = Number(amount);
  const b = Number(balanceBefore);
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b)) return null;
  if (a <= b + 0.004) return null;
  const after = roundMoney(b - a);
  return `تنبيه: تسوية العميل «${customerName}» بمبلغ ${formatMoney(a, currency)} أكبر من رصيده الحالي ${formatMoney(b, currency)}.\n`
    + `لو حفظت، رصيده هيبقى ${formatMoney(Math.abs(after), currency)} لصالحه (رصيد دائن).\n`
    + 'هل أنت متأكد إنك عايز تحفظ التسوية دي؟';
}

/** الرصيد قبل/بعد كما يراه صاحب المحل قبل الحفظ. */
export function settlementBalancePreview(balanceBefore: number, amount: number): { before: number; after: number } {
  const before = roundMoney(Number(balanceBefore) || 0);
  const a = roundMoney(Number(amount) || 0);
  return { before, after: roundMoney(before - a) };
}

/**
 * بوابة ربط التسوية بفاتورة (عالٍ ٢، دمج 1.7.67): الربط اختياري، لكن لو وُجد
 * فالفاتورة لازم تكون موجودة وبتاعة نفس العميل، ومبلغ التسوية ما يعدّيش
 * متبقي الفاتورة قبلها (إجمالي − تحصيل مربوط − مرتجعات سارية + مسترد
 * − تسويات مربوطة أخرى). مقاس قبلها: فاتورة عميل آخر/غير موجودة/500 على
 * متبقي 200 كلها اتحفظت، فالمتبقي بقى سالبًا والخصم اتحسب على فاتورة غيره.
 * نفس الحكم في المتجر (إنشاء/تعديل) وفي الاستيراد بنوعيه (db.cjs مرآة).
 */
export function settlementInvoiceLinkProblem(input: {
  customerId: string;
  customerName?: string;
  amount: number;
  invoiceId?: string | null;
  excludeSettlementId?: string;
  data: { invoices?: any[]; collections?: any[]; returns?: any[]; customerSettlements?: any[] };
}): string | null {
  const invoiceId = String(input.invoiceId || '').trim();
  if (!invoiceId) return null;
  const invoice = (input.data.invoices || []).find((i: any) => String(i.id) === invoiceId);
  if (!invoice) {
    return `الفاتورة المربوطة بالتسوية غير موجودة (${invoiceId}) — التسوية ما اتحفظتش. اختر فاتورة موجودة لنفس العميل أو احفظها من غير ربط.`;
  }
  if (String(invoice.customerId) !== String(input.customerId)) {
    return `الفاتورة ${invoice.number || invoiceId} مش للعميل «${input.customerName || ''}» (هي للعميل «${invoice.customerName || invoice.customerId}») — التسوية ما اتحفظتش. اختر فاتورة من فواتير نفس العميل أو احفظها من غير ربط.`;
  }
  const others = (input.data.customerSettlements || [])
    .filter((x: any) => !input.excludeSettlementId || String(x.id) !== String(input.excludeSettlementId));
  const remaining = invoiceRemaining(invoice, input.data.collections || [], input.data.returns || [], others).remaining;
  const amount = roundMoney(Number(input.amount) || 0);
  if (remaining <= 0.005) {
    return `الفاتورة ${invoice.number || invoiceId} متبقيها ${roundMoney(remaining)} (مغطاة بالكامل) — تسوية مربوطة بها بمبلغ ${amount} ما اتحفظتش. احفظ التسوية من غير ربط لو هي خصم عام على حساب العميل.`;
  }
  if (amount > remaining + 0.005) {
    return `مبلغ التسوية ${amount} أكبر من متبقي الفاتورة ${invoice.number || invoiceId} (${roundMoney(remaining)}) — التسوية ما اتحفظتش، لأن الزيادة ${roundMoney(amount - remaining)} مش خصمًا على الفاتورة دي. قلّل المبلغ لمتبقي الفاتورة، أو احفظ التسوية من غير ربط لو هي خصم عام على حساب العميل.`;
  }
  return null;
}
