/**
 * حارس M-74 — سعر شراء الصنف بيتكتب من **أحدث** استلام بالتاريخ، مش من الاستلام اللي اتعدّل.
 *
 * العيب (1.7.22): تعديل فاتورة شراء قديمة كان بيكتب تكلفتها على الصنف حتى لو فيه استلام أحدث،
 * وإضافة استلام بتاريخ قديم كانت برضه بتكتب سعره. النتيجة: سعر الصنف الحالي يتغيّر بلا سبب،
 * وكل حساب ربح لاحق يمشي على رقم شراء غلط.
 *
 * الحارس بيفشل لو رجع أي سلوك من الاتنين: تعديل قديم بيكتب سعره (150 بدل 200)،
 * أو استلام قديم مضاف بيكتب سعره (50 بدل 200).
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const OLD = '2026-12-01', NEW = '2026-12-05', OLDER = '2026-11-20';
const rep = { id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active' };
const product = {
  id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة',
  unit: 'عبوة', purchasePrice: 200, salePrice: 300, minStock: 0, currentStock: 20,
  category: 'insecticide', notes: '', createdAt: OLD, updatedAt: NEW
};
const receipt = (id, date, unitCost, qty) => ({
  id, representativeId: 'r1', representativeName: 'مندوب', date, notes: '',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: qty, unitCost, previousPurchasePrice: 100 }],
  totalValue: qty * unitCost, paidAmount: 0, createdAt: date + 'T09:00:00.000Z'
});
const initialData = () => ({
  customers: [], representatives: [rep], products: [JSON.parse(JSON.stringify(product))],
  invoices: [], collections: [], returns: [],
  stockReceipts: [receipt('rold', OLD, 100, 10), receipt('rnew', NEW, 200, 10)],
  inventoryLayers: [
    { id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'rold', date: OLD, seq: 1, createdAt: OLD + 'T09:00:00.000Z' },
    { id: 'l2', productId: 'p1', quantity: 10, unitCost: 200, receiptId: 'rnew', date: NEW, seq: 2, createdAt: NEW + 'T09:00:00.000Z' }
  ],
  representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [],
  trialStart: new Date(Date.now() - 2 * 86400000).toISOString()
});
const edit = (unitCost, date) => ({ representativeId: 'r1', representativeName: 'مندوب', date, notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost }], paidAmount: 0 });

console.log('\n=== M-74: سعر الصنف من أحدث استلام ===\n');

await test('خط الأساس: استلامان (قديم 100 · أحدث 200) ⇒ سعر الصنف 200', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.settle(60);
  assert.equal(h.ctx().data.products[0].purchasePrice, 200);
});

await test('تعديل الاستلام القديم 100←150 لا يغيّر سعر الصنف (يفضل 200)', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.settle(60);
  const ok = await h.ctx().updateStockReceipt('rold', edit(150, OLD));
  await h.settle(80);
  assert.equal(ok, true, 'التعديل اترفض: ' + h.alerts.join(' | '));
  assert.equal(h.ctx().data.products[0].purchasePrice, 200, 'سعر الصنف اتحوّل لتكلفة الاستلام القديم');
  assert.equal(h.ctx().data.products[0].currentStock, 20, 'المخزون اتغيّر');
});

await test('إضافة استلام بتاريخ أقدم (2026-11-20 · 50) لا تغيّر سعر الصنف (يفضل 200)', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.settle(60);
  const ok = await h.ctx().addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب', date: OLDER, notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 50 }], paidAmount: 0 });
  await h.settle(80);
  assert.equal(ok, true, 'الإضافة اترفضت: ' + h.alerts.join(' | '));
  assert.equal(h.ctx().data.products[0].purchasePrice, 200, 'سعر الصنف اتحوّل لتكلفة استلام بتاريخ أقدم');
  assert.equal(h.ctx().data.products[0].currentStock, 25);
});

await test('تعديل الاستلام الأحدث 200←180 يحدّث سعر الصنف لـ180', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.settle(60);
  await h.ctx().updateStockReceipt('rnew', edit(180, NEW));
  await h.settle(80);
  assert.equal(h.ctx().data.products[0].purchasePrice, 180, 'السعر ما اتبعش أحدث استلام');
});

await test('تكلفة صفر على الاستلام الأحدث لا تمحو سعراً معروفاً (يفضل 200)', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.settle(60);
  await h.ctx().updateStockReceipt('rnew', edit(0, NEW));
  await h.settle(80);
  assert.equal(h.ctx().data.products[0].purchasePrice, 200, 'الصفر اتحسب «مجاناً» ومحا السعر');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
// تعديل مقصود ١٢/١٢: الملف كان بيخرج بالكود 1 عند الفشل **بس**، وعند النجاح كان بيسيب العملية
// حية على مؤقت الحفظ التلقائي اللي بيركّبه الهارنس — فالبوابة كانت بتقتله على المهلة وتقراه
// «وقع». الخروج صريح في الحالتين: نفس الحكم، والعملية بتخلص.
process.exit(failed > 0 ? 1 : 0);
