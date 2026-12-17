/**
 * المرحلة 2 — A: التوريد كان بيتخطى حارس الفلوس.
 *
 * addStockReceipt كان يحوّل تكلفة الوحدة والمدفوع بـNumber قبل الحارس، فـ«1.500» تُقبل بلا تنبيه
 * وتُحفظ 1.50 — توريد بـ1,500 يتسجّل 1.50، وأساس تكلفة FIFO لكل بيع بعده يتبع الرقم الغلط.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const rep = { id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active' };
const product = {
  id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة',
  unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 0, category: 'insecticide', notes: '',
  createdAt: DAY, updatedAt: DAY
};
const initialData = {
  customers: [], representatives: [rep], products: [product], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
};
const receipt = (unitCost, paidAmount) => ({
  representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost }], paidAmount
});

console.log('\n=== A: التوريد يمرّ على الحارس ===\n');

await test('تكلفة وحدة «1.500»: تُرفض بالقراءتين، ولا توريد ولا طبقة ولا حركة', async () => {
  const h = await mountAppProvider({ initialData });
  const before = h.saveCalls.length;
  const ok = await h.ctx().addStockReceipt(receipt('1.500', 0));
  await h.settle(30);
  assert.equal(ok, false, 'قُبل التوريد بالتكلفة الغامضة');
  assert.equal(h.ctx().data.stockReceipts.length, 0, 'كُتب توريد');
  assert.equal((h.ctx().data.inventoryLayers || []).length, 0, 'كُتبت طبقة تكلفة');
  assert.equal((h.ctx().data.stockMovements || []).length, 0, 'كُتبت حركة مخزون');
  assert.equal(h.saveCalls.length, before, 'حُفظ رغم الرفض');
  const msg = h.alerts.join(' | ');
  assert.match(msg, /1\.5(?!\d)/, 'الرسالة لا تعرض 1.5: ' + msg);
  assert.match(msg.replace(/,/g, ''), /1500/, 'الرسالة لا تعرض 1500: ' + msg);
});

await test('المدفوع «1.500»: يُرفض أيضاً', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await h.ctx().addStockReceipt(receipt(100, '1.500'));
  await h.settle(30);
  assert.equal(ok, false, 'قُبل التوريد بمدفوع غامض');
  assert.equal(h.ctx().data.stockReceipts.length, 0, 'كُتب توريد');
});

await test('تكلفة «1500» صريحة: تُحفظ 1500 والطبقة 1500 والإجمالي 15000', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await h.ctx().addStockReceipt(receipt('1500', 0));
  await h.settle(30);
  assert.equal(ok, true, 'رُفض التوريد السليم: ' + JSON.stringify(h.alerts));
  const r = h.ctx().data.stockReceipts[0];
  assert.equal(r.items[0].unitCost, 1500);
  assert.equal(r.totalValue, 15000, 'الإجمالي ' + r.totalValue);
  const layer = (h.ctx().data.inventoryLayers || []).find(l => l.productId === 'p1');
  assert.equal(layer.unitCost, 1500, 'طبقة التكلفة ' + JSON.stringify(layer));
});

await test('تكلفة معدَّل بأربع خانات 1.0055 تبقى 1.0055 لا تُقرَّب قرشين', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await h.ctx().addStockReceipt(receipt('1.0055', 0));
  await h.settle(30);
  assert.equal(ok, true, 'رُفض المعدَّل الرباعي: ' + JSON.stringify(h.alerts));
  assert.equal(h.ctx().data.stockReceipts[0].items[0].unitCost, 1.0055);
});

await test('تعديل توريد بتكلفة «1.500»: يُرفض ولا تتغيّر الطبقة', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await h.ctx().addStockReceipt(receipt('100', 0));
  await h.settle(30);
  assert.equal(ok, true, 'لم يُضف التوريد الأساسي');
  const id = h.ctx().data.stockReceipts[0].id;
  const bad = await h.ctx().updateStockReceipt(id, receipt('1.500', 0));
  await h.settle(30);
  assert.equal(bad, false, 'قُبل التعديل بالتكلفة الغامضة');
  const layer = (h.ctx().data.inventoryLayers || []).find(l => l.productId === 'p1');
  assert.equal(layer.unitCost, 100, 'تغيّرت طبقة التكلفة: ' + JSON.stringify(layer));
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
