/**
 * المرحلة 1 — البند 15 / الحرف J: الحفظ لا يعيد كتابة قيمة محفوظة لصف لم يتغيّر.
 *
 * فاتورة طُبعت بإجمالي 30 وبنودها تجمع 25 (خصم في الرقم المطبوع لا في البنود).
 * حفظ عادي لاحق لا يمسّ بنودها كان يعيد اشتقاق الإجمالي إلى 25 بلا تنبيه، والأرباح تتبع الرقم الجديد.
 * القاعدة: الاشتقاق لصف جديد أو صف تغيّرت بنوده؛ غير ذلك يبقى المخزَّن كما هو.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 15/J: صف لم يتغيّر يحتفظ بقيمته المخزَّنة ===\n');
const { db } = loadDbModule({ tag: 'keep-total' });
const clean = (d) => { const p = JSON.parse(JSON.stringify(d)); delete p.damagedJsonCells; delete p.damagedInvoiceIds; return p; };
const dbPath = db.getDbPath();
const storedInvoice = () => {
  const raw = new DatabaseSync(dbPath);
  try { return raw.prepare('SELECT subtotal, total FROM invoices WHERE id = ?').get('i1'); }
  finally { raw.close(); }
};

db.saveAllData(basePayload(), { replaceAll: true });
// فاتورة مطبوعة بإجمالي 30 وبنودها تجمع 25: الحالة التي يصفها المراجع
{
  const raw = new DatabaseSync(dbPath);
  raw.prepare("UPDATE invoices SET items_json = ?, subtotal = 30, total = 30 WHERE id = 'i1'")
    .run(JSON.stringify([{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 5, unitPrice: 5, total: 25, costAtSale: 2 }]));
  raw.close();
  db.resignDbSeal();
}
const before = storedInvoice();
assert.equal(before.total, 30);

test('J1 حفظ عادي لا يغيّر بنودها يترك الإجمالي المخزَّن 30 كما هو', () => {
  const payload = clean(db.loadAllData());
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'الحفظ رُفض: ' + JSON.stringify(res.refusals || res.error));
  const after = storedInvoice();
  assert.equal(after.total, 30, 'الإجمالي أُعيد اشتقاقه إلى ' + after.total + ' لصف لم يتغيّر');
  assert.equal(after.subtotal, 30, 'المجموع الفرعي أُعيد اشتقاقه إلى ' + after.subtotal + ' لصف لم يتغيّر');
});

test('J2 تغيير بند واحد يجعل الإجمالي يتبع البنود', () => {
  const payload = clean(db.loadAllData());
  const inv = payload.invoices.find((i) => i.id === 'i1');
  inv.items = [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 5, unitPrice: 5, total: 40, costAtSale: 2 }];
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'الحفظ رُفض: ' + JSON.stringify(res.refusals || res.error));
  const after = storedInvoice();
  assert.equal(after.total, 40, 'الإجمالي لم يتبع البنود بعد تغييرها: ' + after.total);
  assert.equal(after.subtotal, 40, 'المجموع الفرعي لم يتبع البنود بعد تغييرها: ' + after.subtotal);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
if (failed > 0) process.exit(1);
