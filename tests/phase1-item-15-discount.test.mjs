/**
 * المرحلة 1 — البند 15/J (حكم الخصم): تعديل الخصم وحده.
 * بنود لم تتغيّر وخصم تغيّر: الإجمالي = المجموع المخزَّن ناقص الخصم الجديد.
 * تركه على قيمته القديمة ينتج صفاً مجموعه الفرعي ناقص خصمه لا يساوي إجماليه.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
const APP_SAVE = { replaceAll: true, replaceTables: ['customers','representatives','products','invoices','collections','returns','stockReceipts','representativeReturns','payments','inventoryLayers','openingInventoryDocs','openingInventoryAdjustments'] };
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; } }
console.log('\n=== البند 15/J: الخصم وحده ===\n');
const { db } = loadDbModule({ tag: 'disc' });
db.saveAllData(basePayload(), APP_SAVE);
const conn = new DatabaseSync(db.getDbPath());
conn.prepare('UPDATE invoices SET subtotal = 25, discount = 0, total = 25 WHERE id = ?').run('i1');
conn.close();
db.resignDbSeal(); // fixture edit: reseal so the next save measures the discount rule, not the external-edit seal
test('15/J.1 خصم 5 على فاتورة 25: المجموع 25، الخصم 5، الإجمالي 20', () => {
  const p = db.loadAllData();
  p.invoices = [{ ...p.invoices[0], discount: 5 }];
  const r = db.saveAllData(p, APP_SAVE);
  assert.equal(r.success, true, 'الحفظ فشل: ' + r.error);
  const got = db.loadAllData().invoices[0];
  assert.equal(Number(got.subtotal), 25, 'المجموع الفرعي ' + got.subtotal);
  assert.equal(Number(got.discount), 5, 'الخصم ' + got.discount);
  assert.equal(Number(got.total), 20, 'الإجمالي ' + got.total + ' بدل 20 (25 ناقص 5)');
});
test('15/J.2 حفظ بلا تغيير بعد ذلك لا يعيد الإجمالي إلى 25', () => {
  const r = db.saveAllData(db.loadAllData(), APP_SAVE);
  assert.equal(r.success, true, 'الحفظ فشل: ' + r.error);
  assert.equal(Number(db.loadAllData().invoices[0].total), 20, 'الإجمالي تغيّر في حفظ بلا تغيير');
});
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
