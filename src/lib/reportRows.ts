/**
 * متوسط ٢١ — تقارير كانت ناقصة بلا طباعة: مديونيات العملاء، التحصيلات،
 * مرتجعات العملاء، أرصدة المندوبين. الصفوف من نفس قارئات المحاسبة
 * (getCustomerBalanceMap / getRepresentativeBalance) فلا رقم ثانٍ للورق.
 */
import { getCustomerBalanceMap, getRepresentativeBalance } from './accounting';
import { liveReturns } from './returnCancel';
import { readMoney } from './amounts';

export interface ReportTable {
  title: string;
  headers: string[];
  rows: (string | number)[][];
  total: number;
  count: number;
  notes: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const money = (v: unknown): number | null => {
  const read = readMoney(v as any);
  return read.ok && read.value != null ? read.value : null;
};
const cell = (v: unknown): string | number => {
  const n = money(v);
  return n === null ? `«${String(v)}» (غير مقروء)` : n;
};
const inRange = (date: unknown, from?: string, to?: string) => {
  const d = String(date || '').slice(0, 10);
  return (!from || d >= from) && (!to || d <= to);
};

/** مديونيات العملاء: رصيد كل عميل (موجب = عليه، سالب = له) مرتب تنازليًا. */
export function customerDebtsReport(data: any): ReportTable {
  const balances = getCustomerBalanceMap(data.customers || [], data);
  const rows = (data.customers || [])
    .map((c: any) => [c.name, c.phone || '', balances.get(String(c.id)) ?? 0] as (string | number)[])
    .sort((a: (string|number)[], b: (string|number)[]) => Number(b[2]) - Number(a[2]));
  const total = round2(rows.reduce((s: number, r: (string|number)[]) => s + (Number(r[2]) > 0 ? Number(r[2]) : 0), 0));
  const credit = round2(rows.reduce((s: number, r: (string|number)[]) => s + (Number(r[2]) < 0 ? -Number(r[2]) : 0), 0));
  rows.push(['إجمالي المديونيات (الأرصدة الموجبة فقط)', '', total]);
  if (credit > 0) rows.push(['أرصدة دائنة للعملاء (لهم عند المحل)', '', credit]);
  return {
    title: 'تقرير مديونيات العملاء',
    headers: ['العميل', 'الهاتف', 'الرصيد'],
    rows, total, count: (data.customers || []).length,
    notes: credit > 0 ? [`الأرصدة السالبة رصيد دائن للعميل بمجموع ${credit} — ليست مديونية.`] : []
  };
}

export function collectionsReport(data: any, from?: string, to?: string): ReportTable {
  const list = (data.collections || []).filter((c: any) => inRange(c.date, from, to));
  const invoiceNumber = new Map((data.invoices || []).map((i: any) => [String(i.id), i.number]));
  let total = 0; let unreadable = 0;
  const rows = list.map((c: any) => {
    const n = money(c.amount);
    if (n === null) unreadable += 1; else total += n;
    return [String(c.date || '').slice(0, 10), c.customerName || '',
      c.invoiceId ? String(invoiceNumber.get(String(c.invoiceId)) || c.invoiceId) : 'بدون فاتورة',
      cell(c.amount), c.notes || ''] as (string | number)[];
  });
  total = round2(total);
  rows.push(['', 'الإجمالي', '', total, '']);
  return {
    title: 'تقرير التحصيلات',
    headers: ['التاريخ', 'العميل', 'الفاتورة', 'المبلغ', 'ملاحظات'],
    rows, total, count: list.length,
    notes: unreadable ? [`${unreadable} تحصيل مبلغه غير مقروء — مستبعد من الإجمالي وموسوم في الصف.`] : []
  };
}

export function customerReturnsReport(data: any, from?: string, to?: string): ReportTable {
  const list = liveReturns((data.returns || []).filter((r: any) => inRange(r.date, from, to)));
  let total = 0; let refunds = 0; let unreadable = 0;
  const rows = list.map((r: any) => {
    const n = money(r.total); const refund = money(r.refundAmount) || 0;
    if (n === null) unreadable += 1; else total += n;
    refunds += refund;
    const items = Array.isArray(r.items)
      ? r.items.map((i: any) => `${i.productName} (${i.quantity})`).join('، ') : '';
    return [String(r.date || '').slice(0, 10), r.customerName || '', items,
      cell(r.total), refund, r.notes || ''] as (string | number)[];
  });
  total = round2(total); refunds = round2(refunds);
  rows.push(['', 'الإجمالي', '', total, refunds, '']);
  return {
    title: 'تقرير مرتجعات العملاء',
    headers: ['التاريخ', 'العميل', 'الأصناف', 'القيمة', 'مسترد نقدًا', 'ملاحظات'],
    rows, total, count: list.length,
    notes: unreadable ? [`${unreadable} مرتجع قيمته غير مقروءة — مستبعد من الإجمالي وموسوم في الصف.`] : []
  };
}

/** أرصدة المندوبين (مندوب الشركة المورّدة): موجب = مستحق له على المحل. */
export function representativeBalancesReport(data: any): ReportTable {
  let total = 0; let partial = 0;
  const rows = (data.representatives || []).map((rep: any) => {
    const b = getRepresentativeBalance(rep.id, data);
    total += b.balance;
    if (b.partial) partial += 1;
    return [rep.name, rep.phone || '', b.openingBalance + b.openingStockValue,
      b.receivedValue, b.returnedValue, b.paid, b.balance] as (string | number)[];
  }).sort((a: (string|number)[], b: (string|number)[]) => Number(b[6]) - Number(a[6]));
  total = round2(total);
  rows.push(['الإجمالي المستحق للمندوبين', '', '', '', '', '', total]);
  return {
    title: 'تقرير أرصدة المندوبين',
    headers: ['المندوب', 'الهاتف', 'افتتاحي + أول مدة', 'بضاعة مستلمة', 'مرتجعات', 'مدفوعات', 'الرصيد'],
    rows, total, count: (data.representatives || []).length,
    notes: partial ? [`${partial} مندوب رصيده جزئي (مستند/افتتاحي غير مقروء) — الرقم للمعروف فقط.`] : []
  };
}
