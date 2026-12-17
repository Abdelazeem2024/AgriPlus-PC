/**
 * علامات الفلوس الجديدة لازم تعيش لفة الحفظ/التحميل.
 * ===================================================
 * `costEstimated` (سطر فاتورة — M-75) و`consumedLayers` (سطر مرتجع مندوب — M-81) بيقولوا
 * للمحل إن الرقم **مقدَّر** مش مؤكد. لو ضاعوا بعد إعادة التشغيل، السطر بيرجع «تكلفة مؤكدة»
 * والربح المؤكد بيكذب — يعني الإصلاح بيبطّل بعد أول قفل للبرنامج.
 *
 * الحارس بيقيس على قاعدة حقيقية: كتابة عبر `saveAllData` ⇒ قراءة عبر `loadAllData` ⇒
 * والسطر الخام في `items_json` نفسه (عشان ما نقيسش مُطبِّع بيدوّر العلامة من جديد).
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'roundtrip' });
db.initDatabase();
const base = basePayload();
const payload = {
  ...base,
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', openingBalance: 0, status: 'active', createdAt: '2026-12-01', updatedAt: '2026-12-01' }],
  products: [{ id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'كيس', category: '', currentStock: 10, minStock: 0, salePrice: 100, purchasePrice: 50, createdAt: '2026-12-01', updatedAt: '2026-12-01' }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', region: '', notes: '', status: 'active', createdAt: '2026-12-01', updatedAt: '2026-12-01' }],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', subtotal: 100, discount: 0, total: 100,
    notes: '', date: '2026-12-01', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100, costAtSale: 50, costEstimated: true }]
  }],
  representativeReturns: [{
    id: 'rr1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-01', notes: '',
    totalValue: 100, paidAmount: 0, createdAt: '2026-12-01T00:00:00.000Z',
    items: [{
      productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, unitCost: 50, total: 100,
      consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 1, unitCost: 50, costUnknown: false, date: '2026-12-01', seq: 1 }]
    }]
  }]
};

console.log('\n=== علامات الفلوس بعد الحفظ وإعادة التحميل ===\n');

test('٠) الحفظ نجح', () => {
  const res = db.saveAllData(payload, { replaceAll: true });
  assert.equal(res.success, true, 'الحفظ فشل: ' + (res.error || ''));
});

test('١) السطر الخام في items_json شايل costEstimated', () => {
  const raw = db.initDatabase().prepare("SELECT items_json FROM invoices WHERE id = 'i1'").get();
  const items = JSON.parse(raw.items_json);
  assert.equal(items[0].costEstimated, true, 'العلامة مش في الملف المخزَّن: ' + raw.items_json.slice(0, 200));
});

test('٢) وبعد loadAllData العلامة لسه على السطر', () => {
  const loaded = db.loadAllData();
  const inv = (loaded.invoices || []).find((i) => i.id === 'i1');
  assert.ok(inv, 'الفاتورة ما رجعتش');
  assert.equal(inv.items[0].costEstimated, true, 'العلامة ضاعت بعد التحميل: ' + JSON.stringify(inv.items[0]));
});

test('٣) وconsumedLayers على سطر مرتجع المندوب لسه موجودة كاملة', () => {
  const raw = db.initDatabase().prepare("SELECT items_json FROM representative_returns WHERE id = 'rr1'").get();
  const items = JSON.parse(raw.items_json);
  assert.ok(Array.isArray(items[0].consumedLayers) && items[0].consumedLayers.length === 1, 'الطبقات مش في الملف: ' + raw.items_json.slice(0, 200));
  const loaded = db.loadAllData();
  const rr = (loaded.representativeReturns || []).find((r) => r.id === 'rr1');
  assert.ok(rr, 'المرتجع ما رجعش');
  const layers = rr.items[0].consumedLayers;
  assert.ok(Array.isArray(layers) && layers.length === 1, 'الطبقات ضاعت بعد التحميل: ' + JSON.stringify(rr.items[0]));
  assert.equal(layers[0].layerId, 'l1');
  assert.equal(layers[0].unitCost, 50);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
