/**
 * tip26 — المستند التالف اللي مش فاتورة: نفس معاملة الفاتورة التالفة بالحرف.
 *
 * قبل: العلامة dataDamaged كانت على الفواتير والمرتجعات وحدهم. إذن استلام بنوده مش مقروءة
 * كان بيتحمّل بسطور فاضية وقيمة صفر، ويتعرض «٠٫٠٠» كأنه مستند سليم، واللافتة في الشل كانت
 * بتعدّ الفواتير وحدها، وتقرير التلف كان بيسجّل نفس الخلية مرتين (stockReceipts بالعربي
 * وstock_receipts بالإنجليزي) لأن مفتاح إزالة التكرار بيستخدم اسم الجدول الخام.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log('\n=== tip26: المستند التالف غير الفاتورة ===\n');

const { db } = loadDbModule({ tag: 'tip26damaged' });
const payload = basePayload();
payload.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '', company: '', notes: '', createdAt: '2026-11-02T09:15:00.000Z', updatedAt: '2026-11-02T09:15:00.000Z' }];
payload.stockReceipts = [{
  id: 'sr1', representativeId: 'r1', representativeName: 'مندوب تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 10, unitCost: 150 }],
  totalValue: 1500, paidAmount: 0, date: '2026-11-03', notes: '', createdAt: '2026-11-03T09:00:00.000Z'
}];
db.saveAllData(payload, { replaceAll: true });

// نفس شكل التلف الحقيقي: نص بنود مش JSON صالح، مكتوب في القاعدة كما يكتبه الملف التالف.
const handle = db.initDatabase();
handle.prepare("UPDATE stock_receipts SET items_json = ? WHERE id = 'sr1'").run('{بنود تالفة');

const data = db.loadAllData();
const sr = (data.stockReceipts || []).find((r) => r.id === 'sr1');

await test('١. إذن الاستلام التالف بياخد dataDamaged زي الفاتورة التالفة', () => {
  assert.ok(sr, 'الإذن مش موجود');
  assert.equal(sr.dataDamaged, true, 'الإذن التالف اتحمّل بلا علامة: ' + JSON.stringify({ items: sr.items, dv: sr.dataDamaged }));
});

await test('٢. اللافتة بتعدّه: damagedNonInvoiceCount وdamagedDocuments', () => {
  assert.ok(Number(data.damagedNonInvoiceCount) >= 1, 'العدّاد: ' + data.damagedNonInvoiceCount);
  const docs = (data.damagedDocuments || []).filter((d) => d.id === 'sr1');
  assert.equal(docs.length, 1, 'المستند مش في قايمة التلف: ' + JSON.stringify(data.damagedDocuments));
});

await test('٣. الخلية الواحدة تتسجّل مرة واحدة، باسم عربي واحد', () => {
  const cells = (data.damagedJsonCells || []).filter((c) => c.field === 'items' && String(c.id) === 'sr1');
  assert.equal(cells.length, 1, 'الخلية متسجّلة ' + cells.length + ' مرة: ' + JSON.stringify(cells.map((c) => c.table)));
  assert.equal(cells[0].table, 'stockReceipts', 'اسم الجدول مش موحّد: ' + cells[0].table);
});

console.log(`\nالنتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
