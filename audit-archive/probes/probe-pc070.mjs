import { mountAppProvider } from './tests/helpers/app-context-harness.mjs';
const D = '2026-12-01';
const seed = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: D, updatedAt: D }],
  products: [
    { id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 50, salePrice: 90, minStock: 0, currentStock: -4, createdAt: D, updatedAt: D },
    { id: 'p9', name: 'مبيد ب', unit: 'عبوة', purchasePrice: 120, salePrice: 200, minStock: 0, currentStock: 9, createdAt: D, updatedAt: D }
  ],
  invoices: [], collections: [], returns: [], payments: [], stockMovements: [], representativeReturns: [],
  stockReceipts: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  inventoryLayers: [
    { id: 'l1', productId: 'p9', quantity: 2, unitCost: 100, receiptId: 'rc0', date: '2026-11-01', seq: 1, createdAt: D },
    { id: 'l2', productId: 'p9', quantity: 3, unitCost: 110, receiptId: 'rc0', date: '2026-11-05', seq: 2, createdAt: D },
    { id: 'l3', productId: 'p9', quantity: 4, unitCost: 120, receiptId: 'rc0', date: '2026-11-09', seq: 3, createdAt: D }
  ],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
};
const m = await mountAppProvider({ initialData: seed });
await m.settle(120);
const out = {};
const snap = (pid) => {
  const d = m.ctx().data;
  const p = (d.products || []).find(x => x.id === pid) || {};
  const layers = (d.inventoryLayers || []).filter(l => String(l.productId) === pid);
  const invs = (d.invoices || []).filter(i => (i.items || []).some(it => it.productId === pid));
  const last = invs[invs.length - 1] || {};
  const line = (last.items || []).find(it => it.productId === pid) || {};
  return { stock: Number(p.currentStock || 0), layerQty: layers.reduce((s, l) => s + Number(l.quantity || 0), 0), layerValue: layers.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0), layers: layers.map(l => [l.quantity, l.unitCost]), lineCost: line.costAtSale, shortfall: line.stockShortfall, unknown: line.costUnknown === true, estimated: line.costEstimated === true };
};
// أ) استلام ٦ على رصيد −٤ (السالب مش موسوم على أي فاتورة)
const okA = await m.ctx().addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 6, unitCost: 50 }], paidAmount: 0, date: '2026-12-01', notes: '' });
await m.settle(200);
out.A = { saved: okA, ...snap('p1') };
// ب) سحب ١٠ من ٣ طبقات (٩ متاح)
const okB = await m.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p9', productName: 'مبيد ب', quantity: 10, unitPrice: 200, total: 2000 }], subtotal: 2000, discount: 0, total: 2000, notes: '', date: '2026-12-02' }, 0);
await m.settle(250);
out.B = { saved: okB, ...snap('p9') };
out.alerts = m.alerts.slice(-3);
console.log(JSON.stringify(out, null, 1));
