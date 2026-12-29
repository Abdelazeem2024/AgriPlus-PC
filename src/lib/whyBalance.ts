import { toAmount, roundMoneyValue as roundMoney } from './amounts';
import { liveReturns, cashKeptByCustomer } from './returnCancel';
import {
  invoiceHasUnreadableAmount, collectionHasUnreadableAmount, returnHasUnreadableAmount, settlementHasUnreadableAmount
} from './accounting';
import type { Customer } from '../types';

/**
 * AG-P2-F (د3): «لماذا هذا الرقم؟» — تفصيل الرصيد كما يُحسب فعلاً، سطراً سطراً.
 *
 * الرقم على الشاشة يجب أن يُشرح بنفس صيغته: الرصيد الافتتاحي + الفواتير − التحصيلات − صافي
 * المرتجعات + المسترد نقداً. مجموع السطور يساوي الرصيد بالضبط، لا تقريباً.
 */
export interface WhyBalanceLine {
  label: string;
  amount: number;
  sign: '+' | '-';
}
export interface WhyBalance {
  lines: WhyBalanceLine[];
  formula: string;
  total: number;
  /** PC-052: عدد المستندات المستبعدة لأن مبلغها غير مقروء — الرقم «للمعروف بس». */
  excludedRecords: number;
}

export function whyCustomerBalance(customer: Customer, data: any): WhyBalance {
  const opening = toAmount((customer as any).openingBalance);
  // PC-052 (قرار المالك ١٥ ديسمبر): نفس قارئ الرصيد بالظبط. قبل كده السطور كانت بتجمع المبالغ
  // غير المقروءة بصفر (أو NaN) بينما `getCustomerBalance` بتستبعدها وتعدّها — فالسطر الحسابي
  // كان بيخالف الرقم اللي على الشاشة عند أي بيانات قديمة غير مقروءة.
  const allInvoices = (data.invoices || []).filter((i: any) => i.customerId === customer.id);
  const invoices = allInvoices.filter((i: any) => !invoiceHasUnreadableAmount(i));
  const invoicesTotal = roundMoney(invoices.reduce((s: number, i: any) => s + toAmount(i.total), 0));
  const allCollections = (data.collections || []).filter((c: any) => c.customerId === customer.id);
  const collections = allCollections.filter((c: any) => !collectionHasUnreadableAmount(c));
  const collectionsTotal = roundMoney(collections.reduce((s: number, c: any) => s + toAmount(c.amount), 0));
  const allSettlements = (data.customerSettlements || []).filter((s: any) => s.customerId === customer.id);
  const settlements = allSettlements.filter((s: any) => !settlementHasUnreadableAmount(s));
  const settlementsTotal = roundMoney(settlements.reduce((s: number, x: any) => s + toAmount(x.amount), 0));
  const allReturns = liveReturns(data.returns).filter((r: any) => r.customerId === customer.id);
  const returns = allReturns.filter((r: any) => !returnHasUnreadableAmount(r));
  const returnsTotal = roundMoney(returns.reduce((s: number, r: any) => s + toAmount(r.total), 0));
  const refundsTotal = roundMoney(returns.reduce((s: number, r: any) => s + toAmount(r.refundAmount), 0));
  const excludedRecords = (allInvoices.length - invoices.length) + (allCollections.length - collections.length) + (allSettlements.length - settlements.length) + (allReturns.length - returns.length);

  // بند ٣ (مقاس ١٤ ديسمبر): الكاش اللي اتدفع للعميل وقت مرتجع اتلغى وما رجعش بيفضل مديونية عليه.
  // `getCustomerBalance` كانت بتحسبه والكشف لأ — فالسطر الحسابي كان يقول ٥٠٠ والدالة ٦٥٠.
  const cashKept = cashKeptByCustomer(data.returns, customer.id);
  const lines: WhyBalanceLine[] = [
    { label: 'الرصيد الافتتاحي', amount: opening, sign: opening < 0 ? '-' : '+' },
    { label: `فواتير البيع (${invoices.length})`, amount: invoicesTotal, sign: '+' },
    { label: `التحصيلات (${collections.length})`, amount: collectionsTotal, sign: '-' },
    ...(settlements.length ? [{ label: `تسويات العميل (${settlements.length})`, amount: settlementsTotal, sign: '-' as const }] : []),
    { label: `صافي المرتجعات (${returns.length})`, amount: returnsTotal, sign: '-' },
    { label: 'المسترد نقداً مع المرتجعات', amount: refundsTotal, sign: '+' }
  ];
  if (cashKept > 0) {
    lines.push({ label: 'كاش اتدفع ولم يُرَد (كاش محتجز من مرتجع معدّل)', amount: cashKept, sign: '+' });
  }
  const total = roundMoney(
    opening + invoicesTotal - collectionsTotal - settlementsTotal - returnsTotal + refundsTotal + cashKept
  );
  const fmt = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const formula = `${fmt(opening)} + ${fmt(invoicesTotal)} − ${fmt(collectionsTotal)}`
    + (settlements.length ? ` − ${fmt(settlementsTotal)}` : '')
    + ` − ${fmt(returnsTotal)} + ${fmt(refundsTotal)}`
    + (cashKept > 0 ? ` + ${fmt(cashKept)}` : '')
    + ` = ${fmt(total)}`;
  return { lines, formula, total, excludedRecords };
}
