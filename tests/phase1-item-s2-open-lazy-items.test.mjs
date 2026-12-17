/**
 * س2 (الذاكرة): بنود الفاتورة لا تُفكّ ولا تُحمَّل عند الفتح، وتُقرأ من القاعدة عند أول طلب لها.
 *
 * العيب: `loadAllData` كان يفكّ items_json لكل فاتورة عند الفتح، فمحل بـ300 ألف فاتورة يدفع ثمن
 * 300 ألف نصّ بنود لا تظهر في أي قائمة. القياس: ذروة 1,056 م.ب و8.6 ثانية، وصارت 653 م.ب و4.7 ثانية.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: بنود الفاتورة عند الطلب ===\n');

const { db } = loadDbModule({ tag: 's2lazyitems' });
const payload = basePayload();
payload.invoices[0].items = [
  { productId: 'p1', name: 'مبيد تجريبي', unit: 'عبوة', quantity: 2, price: 150, total: 300 },
  { productId: 'p1', name: 'سماد ورقي', unit: 'كيس', quantity: 1, price: 220, total: 220 }
];
payload.invoices.push({
  id: 'i2', number: 'INV-261102-0002', customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [], subtotal: 0, discount: 0, total: 0, notes: '', date: '2026-11-02',
  createdAt: '2026-11-02T10:00:00.000Z', updatedAt: '2026-11-02T10:00:00.000Z'
});
db.saveAllData(payload, { replaceAll: true });

await test('س2ب.1 البنود تُقرأ صحيحة عند طلبها بعد الفتح', () => {
  const data = db.loadAllData();
  const inv = data.invoices.find((i) => i.id === 'i1');
  assert.ok(inv, 'الفاتورة غير موجودة');
  assert.equal(inv.items.length, 2, 'عدد البنود: ' + (inv.items && inv.items.length));
  assert.equal(inv.items[0].name, 'مبيد تجريبي');
});

await test('س2ب.2 القراءة عند الطلب من القاعدة لا من لقطة محمّلة مسبقاً', () => {
  const data = db.loadAllData();
  const conn = db.initDatabase();
  conn.prepare('UPDATE invoices SET items_json = ? WHERE id = ?')
    .run(JSON.stringify([{ productId: 'p1', name: 'بند مضاف بعد الفتح', unit: 'عبوة', quantity: 1, price: 10, total: 10 }]), 'i1');
  const inv = data.invoices.find((i) => i.id === 'i1');
  assert.equal(inv.items.length, 1, 'لم تُقرأ من القاعدة: ' + inv.items.length);
  assert.equal(inv.items[0].name, 'بند مضاف بعد الفتح');
});

await test('س2ب.3 الفاتورة التالفة تُعلَّم وتُعدّ، وبنودها لا تُسقط الفتح', () => {
  const conn = db.initDatabase();
  conn.prepare('UPDATE invoices SET items_json = ? WHERE id = ?').run('{بنود تالفة', 'i2');
  const data = db.loadAllData();
  const bad = data.invoices.find((i) => i.id === 'i2');
  assert.ok(bad, 'الفاتورة غير موجودة');
  assert.equal(bad.dataDamaged, true, 'لم تُعلَّم كتالفة');
  assert.deepEqual(bad.items, [], 'بنود التالفة ليست فارغة');
  assert.ok((data.damagedInvoiceIds || []).includes('i2'), 'لم تُعدّ في قائمة التالفة');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
