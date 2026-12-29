import { formatMoney, roundMoney } from './utils';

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
