import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const date = '2026-12-01';
const saleLine = { productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 2000, total: 2000, costAtSale: 900 };
const app = await mountAppProvider({ initialData: {
  customers: [{ id: 'c1', name: 'مزارع أ', status: 'active', openingBalance: 0 }],
  products: [{ id: 'p1', name: 'صنف أ', unit: 'عبوة', purchasePrice: 900, salePrice: 2000, currentStock: 4 }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع أ', items: [saleLine], subtotal: 2000, discount: 0, total: 2000, date }],
  collections: [{ id: 'col1', customerId: 'c1', invoiceId: 'i1', amount: 1700, date }],
  representatives: [], returns: [], stockReceipts: [], payments: [], stockMovements: [], inventoryLayers: [], representativeReturns: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: date,
} });
const input = (refundAmount) => ({ invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع أ', items: [saleLine], total: 2000, date, notes: '', refundAmount });
const stored = () => app.saveCalls.at(-1)?.returns?.[0];
try {
  assert.equal(await app.ctx().addReturn(input('1,500')), true, 'valid return accepted');
  await app.settle(150);
  assert.equal(stored()?.refundAmount, 1500, 'create sends 1500 to persistence, not zero');
  const id = stored().id;
  assert.equal(await app.ctx().updateReturn(id, input('1,600')), true, 'valid edit accepted');
  await app.settle(150);
  assert.equal(stored()?.refundAmount, 1600, 'edit sends 1600 to persistence');
  const before = app.saveCalls.length;
  assert.equal(await app.ctx().updateReturn(id, input('1,800')), false, 'cash limit still applies to formatted amounts');
  assert.match(app.alerts.at(-1), /1800.*1700/);
  assert.equal(await app.ctx().updateReturn(id, input('-1,500')), false, 'formatted negative amount rejected');
  assert.match(app.alerts.at(-1), /سالب/);
  assert.equal(app.saveCalls.length, before, 'refused edits did not write');
  assert.equal(stored()?.refundAmount, 1600, 'last valid value survives refusals');
  console.log('PASS: refund create 1500, edit 1600, cash limit and negative refusal');
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
