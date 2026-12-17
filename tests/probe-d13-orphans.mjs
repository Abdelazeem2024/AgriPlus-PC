import { mountAppProvider } from './helpers/app-context-harness.mjs';
const OLD = '2026-10-01T09:00:00.000Z';
const seed = {
  customers: [], products: [
    { id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 2, createdAt: OLD, updatedAt: OLD },
    { id: 'p2', name: 'سماد ب', unit: 'كيس', purchasePrice: 40, salePrice: 60, minStock: 0, currentStock: 0, createdAt: OLD, updatedAt: OLD }
  ],
  representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: '', region: '', notes: '', createdAt: OLD, updatedAt: OLD }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-01', createdAt: OLD, updatedAt: OLD }],
  stockReceipts: [{ id: 's1', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitCost: 100 }], totalValue: 200, paidAmount: 0, date: '2026-10-05', notes: '', createdAt: OLD }],
  payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب أ', amount: 50, stockReceiptId: 's1', date: '2026-10-10', notes: '', createdAt: OLD }],
  collections: [], returns: [], representativeReturns: [], stockMovements: [],
  inventoryLayers: [{ id: 'l2', productId: 'p2', quantity: 3, unitCost: 40, receiptId: 'gone', date: '2026-10-01', seq: 1, createdAt: OLD }],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: OLD
};
const m = await mountAppProvider({ initialData: seed });
await m.settle(100);
const out = {};
const orphans = (d) => ({
  layersOfMissingProduct: (d.inventoryLayers || []).filter(l => !(d.products || []).some(p => p.id === l.productId)).length,
  receiptItemsOfMissingProduct: (d.stockReceipts || []).flatMap(s => s.items || []).filter(it => !(d.products || []).some(p => p.id === it.productId)).length,
  paymentsOfMissingRep: (d.payments || []).filter(p => p.representativeId && !(d.representatives || []).some(r => r.id === p.representativeId)).length,
  receiptsOfMissingRep: (d.stockReceipts || []).filter(s => s.representativeId && !(d.representatives || []).some(r => r.id === s.representativeId)).length,
  invoiceLinesOfMissingProduct: (d.invoices || []).flatMap(i => i.items || []).filter(it => !(d.products || []).some(p => p.id === it.productId)).length
});
m.alerts.length = 0;
const repRes = await m.ctx().deleteRepresentative('r1');
await m.settle(100);
out.repDelete = { result: repRes, stillThere: m.ctx().data.representatives.some(r => r.id === 'r1'), alert: m.alerts[0] || '', orphans: orphans(m.ctx().data) };
m.alerts.length = 0;
await m.ctx().deleteProduct('p1');
await m.settle(100);
out.p1Delete = { stillThere: m.ctx().data.products.some(p => p.id === 'p1'), alert: m.alerts[0] || '', orphans: orphans(m.ctx().data) };
m.alerts.length = 0;
m.confirms.length = 0;
await m.ctx().deleteProduct('p2');
await m.settle(120);
const after = m.ctx().data;
out.p2Delete = { stillThere: (after.products || []).some(p => p.id === 'p2'), alert: m.alerts[0] || '', confirms: m.confirms.slice(0, 2), orphans: orphans(after), layerRowsLeft: (after.inventoryLayers || []).filter(l => l.productId === 'p2').length };
console.log(JSON.stringify(out, null, 1));
process.exit(0);
