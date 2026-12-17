import { mount, emptyData, OLD, r2, makeChecks, libs } from './harness.mjs';

const L = libs();

export function seedHistory(over = {}) {
  return emptyData({
    customers: [
      { id: 'c1', name: 'مزارع أ', phone: '0101', address: '', region: '', notes: '', status: 'active', openingBalance: 500, createdAt: OLD, updatedAt: OLD },
      { id: 'c2', name: 'مزارع ب', phone: '0102', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }
    ],
    representatives: [{ id: 'r1', name: 'مندوب أ', phone: '0111', company: 'شركة', region: '', notes: '', createdAt: OLD, updatedAt: OLD }, { id: 'r0', name: 'مورد قديم', phone: '0110', company: 'شركة', region: '', notes: '', createdAt: OLD, updatedAt: OLD }],
    stockReceipts: [{ id: 'r-old', representativeId: 'r0', representativeName: 'مورد قديم', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 10, unitCost: 100 }], totalValue: 1000, paidAmount: 1000, date: '2026-10-01', notes: '', createdAt: OLD }],
    products: [
      { id: 'p1', name: 'مبيد أ', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD },
      { id: 'p2', name: 'سماد ب', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'كيس', purchasePrice: 40, salePrice: 60, minStock: 0, currentStock: 0, category: 'fertilizer', notes: '', createdAt: OLD, updatedAt: OLD }
    ],
    inventoryLayers: [
      { id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'r-old', date: '2026-10-01', seq: 1, createdAt: OLD }
    ],
    ...over
  });
}

/** كشف الحساب كما تحسبه صفحة العميل (مدين/دائن + رصيد جاري). */
/**
 * ⚠️ مش الشاشة: الدالة دي بتبني الكشف بإيديها (نص من عندها)، فمش شايفة أي حاجة الشاشة بتضيفها
 * (زي سطر الخصم 300 − 50 = 250). استخدمها للمقارنة التقريبية بس، ومتقيسش بيها بند واجهة.
 * لبنود الواجهة: renderPage('CustomerStatement', …) — زي sc148-pc101-page.mjs.
 */
export function statementApprox(saved, customerId) {
  const cust = saved.customers.find(c => c.id === customerId);
  const rows = [];
  const opening = Number(cust.openingBalance) || 0;
  if (opening !== 0) rows.push({ desc: 'رصيد افتتاحي', debit: opening > 0 ? opening : 0, credit: opening < 0 ? -opening : 0 });
  for (const inv of saved.invoices.filter(i => i.customerId === customerId)) rows.push({ desc: 'فاتورة ' + inv.number, debit: Number(inv.total) || 0, credit: 0 });
  for (const col of saved.collections.filter(c => c.customerId === customerId)) rows.push({ desc: 'تحصيل', debit: 0, credit: Number(col.amount) || 0 });
  for (const ret of L.liveReturns(saved.returns).filter(r => r.customerId === customerId)) {
    rows.push({ desc: 'مرتجع', debit: 0, credit: Number(ret.total) || 0 });
    if (ret.refundAmount) rows.push({ desc: 'مسترد نقداً', debit: Number(ret.refundAmount) || 0, credit: 0 });
  }
  for (const ret of (saved.returns || []).filter(r => r.customerId === customerId)) {
    const kept = L.cashKeptOf ? L.cashKeptOf(ret) : 0;
    if (kept > 0) rows.push({ desc: 'كاش اتدفع ولم يُرَد', debit: kept, credit: 0 });
  }
  let bal = 0;
  for (const r of rows) bal = r2(bal + r.debit - r.credit);
  return { rows, balance: bal };
}

export const statement = statementApprox; // توافق قديم — مش الشاشة
export function sources(saved, customerId, products = saved.products) {
  const cust = saved.customers.find(c => c.id === customerId);
  const val = L.getInventoryValuation(saved.inventoryLayers || []);
  const profit = L.getProfitSummary(saved.invoices, L.liveReturns(saved.returns), products);
  const explained = new Map();
  const addShort = (items) => { for (const it of items || []) { const id = String(it && it.productId || ''); const q = Number(it && it.stockShortfall) || 0; if (id && q > 0) explained.set(id, (explained.get(id) || 0) + q); } };
  for (const inv of saved.invoices || []) addShort(inv.items);
  for (const ret of saved.returns || []) addShort(ret.items);
  const drift = L.getStockLayerDrift(saved.products, saved.inventoryLayers || [], { explainedShortfallByProduct: explained });
  return {
    balanceFn: L.getCustomerBalance(cust, saved),
    statement: statement(saved, customerId),
    stock: Object.fromEntries(saved.products.map(p => [p.id, p.currentStock])),
    layerQty: Object.fromEntries(saved.products.map(p => [p.id, r2((saved.inventoryLayers || []).filter(l => l.productId === p.id).reduce((s, l) => s + l.quantity, 0))])),
    valuation: val,
    drift,
    profit,
    netCollections: L.getNetCollections(saved.collections, saved.returns),
    // العقد الجديد: كل الاستدعاءات بتمرّر كل مرتجعات الفترة (الدالة بتفلتر الاسترداد بنفسها)
    netCollectionsReports: L.getNetCollections(saved.collections, saved.returns)
  };
}

let lastSavedRef = null;
const baseMount = mount;
export async function mountTracked(opts) {
  const m = await baseMount(opts);
  const origSaved = m.saved;
  m.saved = () => { const d = origSaved(); lastSavedRef = d; return d; };
  return m;
}
export { emptyData, OLD, r2, makeChecks, L };
export { mountTracked as mount };
