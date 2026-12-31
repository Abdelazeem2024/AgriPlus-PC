import { includesArabic } from './utils';

/** منخفض ٣٨: بحث سريع واحد لكل المستندات — تحصيلات ومصروفات ومرتجعات
 *  وفواتير شراء داخلة، لا عملاء/أصناف/مندوبين/فواتير بيع فقط. */
export type QuickSearchType =
  | 'customer' | 'product' | 'representative' | 'invoice'
  | 'collection' | 'expense' | 'return' | 'repReturn' | 'purchase' | 'settlement' | 'repPayment';

export interface QuickSearchHit {
  id: string;
  type: QuickSearchType;
  label: string;
  sub: string;
  route: string;
}

const money = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(v ?? '');
};

export function quickSearch(data: any, query: string, perType = 5, limit = 25): QuickSearchHit[] {
  const q = String(query || '').trim();
  if (!q) return [];
  const out: QuickSearchHit[] = [];
  const take = (type: QuickSearchType, rows: any[], match: (r: any) => boolean,
    label: (r: any) => string, sub: (r: any) => string, route: (r: any) => string) => {
    let n = 0;
    for (const r of rows || []) {
      if (!r || !match(r)) continue;
      out.push({ id: String(r.id), type, label: label(r), sub: sub(r), route: route(r) });
      if (++n >= perType) break;
    }
  };
  take('customer', data.customers,
    c => includesArabic(c.name, q) || includesArabic(c.phone, q),
    c => c.name, c => c.phone || 'عميل', c => `/customers/${c.id}/statement`);
  take('representative', data.representatives,
    r => includesArabic(r.name, q) || includesArabic(r.phone, q),
    r => r.name, r => r.phone || 'مندوب', r => `/representatives/${r.id}/statement`);
  take('product', data.products,
    p => includesArabic(p.name, q) || includesArabic(p.tradeName, q) || includesArabic(p.activeIngredient, q),
    p => p.name, p => p.tradeName || 'صنف', () => '/products');
  take('invoice', data.invoices,
    inv => includesArabic(inv.number, q) || includesArabic(inv.customerName, q)
      || includesArabic((inv.items || []).map((i: any) => i.productName).join(' '), q)
      || includesArabic(String(inv.total ?? ''), q),
    inv => inv.number, inv => inv.customerName, inv => `/invoices/${inv.id}/edit`);
  take('collection', data.collections,
    c => includesArabic(c.customerName, q) || includesArabic(c.notes, q) || includesArabic(String(c.amount ?? ''), q),
    c => `تحصيل ${money(c.amount)}`, c => `${c.customerName || ''} · ${String(c.date || '').slice(0, 10)}`,
    () => '/collections');
  take('settlement', data.customerSettlements,
    s => includesArabic(s.customerName, q) || includesArabic(s.notes, q) || includesArabic(String(s.amount ?? ''), q),
    s => `تسوية ${money(s.amount)}`, s => `${s.customerName || ''} · ${String(s.date || '').slice(0, 10)}`,
    () => '/collections');
  take('expense', data.expenses,
    e => includesArabic(e.category, q) || includesArabic(e.notes, q) || includesArabic(e.representativeName, q)
      || includesArabic(String(e.amount ?? ''), q),
    e => `مصروف ${money(e.amount)}`, e => `${e.category || ''} · ${String(e.date || '').slice(0, 10)}`,
    () => '/expenses');
  const itemNames = (r: any) => (r.items || []).map((i: any) => i.productName).join(' ');
  take('return', data.returns,
    r => includesArabic(r.customerName, q) || includesArabic(itemNames(r), q) || includesArabic(String(r.total ?? ''), q),
    r => `مرتجع ${money(r.total)}`, r => `${r.customerName || ''} · ${String(r.date || '').slice(0, 10)}`,
    () => '/customer-returns');
  take('repReturn', data.representativeReturns,
    r => includesArabic(r.representativeName, q) || includesArabic(itemNames(r), q)
      || includesArabic(String(r.totalValue ?? r.total ?? ''), q),
    r => `مرتجع مندوب ${money(r.totalValue ?? r.total)}`,
    r => `${r.representativeName || ''} · ${String(r.date || '').slice(0, 10)}`,
    () => '/representative-returns');
  take('purchase', data.stockReceipts,
    r => includesArabic(r.representativeName, q) || includesArabic(itemNames(r), q) || includesArabic(r.notes, q)
      || includesArabic(String(r.totalValue ?? ''), q),
    r => `فاتورة شراء ${money(r.totalValue)}`,
    r => `${r.representativeName || ''} · ${String(r.date || '').slice(0, 10)}`,
    () => '/stock-receipts');
  take('repPayment', data.payments,
    p => includesArabic(p.representativeName, q) || includesArabic(p.notes, q) || includesArabic(String(p.amount ?? ''), q),
    p => `دفعة مندوب ${money(p.amount)}`, p => `${p.representativeName || ''} · ${String(p.date || '').slice(0, 10)}`,
    () => '/rep-payments');
  return out.slice(0, limit);
}
