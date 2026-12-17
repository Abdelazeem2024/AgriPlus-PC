/**
 * المرحلة 2 (عائلة البند 4) — حدّ الكتابة: نص مبلغ غير مقروء يُخزَّن نصاً، لا صفراً ولا رقماً مشتقاً.
 *
 * الخطر اللي بيقيسه الاختبار: فاتورة إجماليها نص غير مقروء كانت تُخزَّن 0 (أو رقماً مشتقاً من البنود)
 * قبل ما القاعدة تشوفها، فيضيع أن المبلغ غير مقروء أصلاً. الحالة (د) — بلا بنود وإجمالي غير مقروء —
 * كانت بتكتب صفراً في الدفاتر.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const APP_SAVE = { destructiveConfirmed: true };
const BAD = '150-200';
const DAY = '2026-12-09';

function invoicePayload(over) {
  const payload = basePayload();
  payload.invoices = [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع أول', date: DAY,
    items: [{ productId: 'p1', productName: 'مبيد حشري', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
    subtotal: 300, discount: 0, total: 300, notes: '', createdAt: DAY, updatedAt: DAY,
    ...over
  }];
  return payload;
}

// وحدة db.cjs تُحمَّل مرة واحدة في العملية، فالقاعدة واحدة بين الاختبارات — نمسح صف الفاتورة
// قبل كل حالة عشان كل حالة تبدأ من «صف جديد»، زي أول حفظ فعلاً.
let shared = null;
function storedRaw(payload) {
  if (!shared) shared = loadDbModule({ tag: 'unreadw' + Math.random().toString(36).slice(2, 7) });
  const conn = new DatabaseSync(shared.db.getDbPath());
  try { conn.prepare("DELETE FROM invoices WHERE id = 'i1'").run(); } catch { /* first run */ }
  conn.close();
  shared.db.resignDbSeal();
  shared.db.saveAllData(payload, APP_SAVE);
  const after = new DatabaseSync(shared.db.getDbPath());
  const row = after.prepare('SELECT subtotal, discount, total, items_json FROM invoices WHERE id = ?').get('i1');
  after.close();
  return row;
}

test('أ) المجموع الفرعي والإجمالي نص غير مقروء والبنود مقروءة → يُخزَّن النص', () => {
  const row = storedRaw(invoicePayload({ subtotal: BAD, total: BAD }));
  assert.equal(row.subtotal, BAD, 'subtotal اتخزن ' + JSON.stringify(row.subtotal));
  assert.equal(row.total, BAD, 'total اتخزن ' + JSON.stringify(row.total));
});

test('ب) بند إجماليه غير مقروء والترويسة غير مقروءة → الترويسة تفضل نص', () => {
  const row = storedRaw(invoicePayload({
    subtotal: BAD, total: BAD,
    items: [{ productId: 'p1', productName: 'مبيد حشري', quantity: 2, unitPrice: 150, total: BAD }]
  }));
  assert.equal(row.subtotal, BAD);
  assert.equal(row.total, BAD);
});

test('ج) بند غير مقروء والترويسة مقروءة → الترويسة المخزَّنة تفضل أرقاماً', () => {
  const row = storedRaw(invoicePayload({
    items: [{ productId: 'p1', productName: 'مبيد حشري', quantity: 2, unitPrice: 150, total: BAD }]
  }));
  assert.equal(typeof row.subtotal, 'number', 'subtotal صار ' + JSON.stringify(row.subtotal));
  assert.equal(typeof row.total, 'number', 'total صار ' + JSON.stringify(row.total));
});

test('د) بلا بنود وإجمالي غير مقروء → يُخزَّن النص، ولا صفر أبداً', () => {
  const row = storedRaw(invoicePayload({ items: [], subtotal: BAD, discount: 0, total: BAD }));
  assert.equal(row.subtotal, BAD, 'subtotal اتخزن ' + JSON.stringify(row.subtotal));
  assert.equal(row.total, BAD, 'total اتخزن ' + JSON.stringify(row.total));
  assert.notEqual(row.total, 0);
});

test('هـ) كنترول: إجمالي مقروء 150 يُخزَّن رقماً 150 — الاختبار مش بيتحقق بتخزين كل حاجة نص', () => {
  const row = storedRaw(invoicePayload({
    items: [], subtotal: 150, discount: 0, total: 150
  }));
  assert.equal(typeof row.total, 'number');
  assert.equal(row.total, 150);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
