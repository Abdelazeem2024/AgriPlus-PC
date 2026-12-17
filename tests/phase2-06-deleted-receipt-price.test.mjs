/**
 * المرحلة 2 — بند 6: حذف الاستلام يعيد سعر الشراء الذي كان قبله.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
const DAY = '2026-12-09';
const base = (price = 100) => ({
  customers: [], representatives: [],
  products: [{ id: 'p1', name: 'مبيد', category: 'insecticide', purchasePrice: price, salePrice: 150, minStock: 0, currentStock: 0, notes: '', createdAt: DAY, updatedAt: DAY }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
});
const priceOf = (h) => h.ctx().data.products.find(p => p.id === 'p1').purchasePrice;

console.log('\n=== بند 6: سعر الشراء بعد حذف الاستلام ===\n');

await test('استلام 10 على 150 يرفع السعر، وحذفه يرجّعه 100', async () => {
  const h = await mountAppProvider({ initialData: base(100) });
  await h.ctx().addStockReceipt({ representativeId: '', representativeName: '', supplier: 'مورد', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 150 }] });
  await h.settle(80);
  assert.equal(priceOf(h), 150, 'السعر بعد الاستلام: ' + priceOf(h));
  await h.ctx().deleteStockReceipt(h.ctx().data.stockReceipts[0].id, { silent: true });
  await h.settle(80);
  assert.equal(priceOf(h), 100, 'السعر بعد الحذف: ' + priceOf(h));
});

await test('استلامان 100 ثم 150: حذف الأخير يرجّع 100', async () => {
  const h = await mountAppProvider({ initialData: base(90) });
  await h.ctx().addStockReceipt({ representativeId: '', representativeName: '', supplier: 'مورد', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }] });
  await h.settle(80);
  await h.ctx().addStockReceipt({ representativeId: '', representativeName: '', supplier: 'مورد', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 150 }] });
  await h.settle(80);
  assert.equal(priceOf(h), 150);
  const last = h.ctx().data.stockReceipts[h.ctx().data.stockReceipts.length - 1];
  await h.ctx().deleteStockReceipt(last.id, { silent: true });
  await h.settle(80);
  assert.equal(priceOf(h), 100, 'السعر بعد حذف الأخير: ' + priceOf(h));
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
