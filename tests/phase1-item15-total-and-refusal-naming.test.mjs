/**
 * المرحلة 1 — البند 15: الإجمالي من البنود، ورسالة الحقل الناقص تسمّي الصف والحقل
 *
 * (1) فاتورة مُصلَحة ببنود مجموعها 60 وإجماليها 30 في الحمولة كانت تُحفظ بإجمالي 30: تبدو سليمة
 *     وتكذب، والأرباح تتبع البنود. القاعدة: الإجمالي يُشتق من البنود ولا يُؤخذ من الحمولة.
 * (2) رسالة الحقل الناقص كانت «حقل إلزامي ناقص أو فارغ» بلا صف ولا حقل: المحل يُرفض حفظه ولا يدري أين.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 15: الإجمالي من البنود + تسمية الصف في الرفض ===\n');
const { db } = loadDbModule({ tag: 'total15' });
db.saveAllData(basePayload(), { replaceAll: true });
const clean = (d) => { const p = JSON.parse(JSON.stringify(d)); delete p.damagedJsonCells; delete p.damagedInvoiceIds; return p; };

test('15.8 إجمالي الفاتورة يُشتق من بنودها لا من الحمولة', () => {
  const payload = clean(db.loadAllData());
  const inv = payload.invoices.find((i) => i.id === 'i1');
  inv.items = [
    { productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 15, total: 30, costAtSale: 10 },
    { productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 15, total: 30, costAtSale: 10 }
  ];
  inv.total = 30; inv.subtotal = 30; // الحمولة تكذب
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'الحفظ رُفض: ' + JSON.stringify(res.refusals || res.error));
  const after = db.loadAllData().invoices.find((i) => i.id === 'i1');
  assert.equal(after.total, 60, 'الإجمالي المخزَّن ما زال من الحمولة: ' + after.total);
  assert.equal(after.subtotal, 60, 'المجموع الفرعي ما زال من الحمولة: ' + after.subtotal);
});

test('15.9 رسالة الحقل الناقص تسمّي الفاتورة وعميلها والحقل بالعربية', () => {
  const payload = clean(db.loadAllData());
  payload.invoices.push({ ...payload.invoices[0], id: 'i-bad', number: 'INV-777', customerName: 'مزارع الحقل', createdAt: '' });
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'الحفظ نجح رغم صف بلا تاريخ');
  const msg = String(res.error || '');
  assert.match(msg, /INV-777/, 'الرسالة لا تسمّي رقم الفاتورة: ' + msg);
  assert.match(msg, /مزارع الحقل/, 'الرسالة لا تسمّي العميل: ' + msg);
  assert.match(msg, /تاريخ الإنشاء/, 'الرسالة لا تسمّي الحقل بالعربية: ' + msg);
  assert.ok(!/i-bad/.test(msg), 'الرسالة الظاهرة تحتوي معرّف صف داخلي: ' + msg);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
