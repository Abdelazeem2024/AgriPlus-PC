/**
 * المرحلة 1 — البند 15/J + 12 (ح): بصيغة الحفظ التي يستعملها التطبيق فعلاً.
 *
 * storage.ts:262 و:311 يغلّفان كل حفظ بـasReplaceSnapshot() فيعلنان استبدال الجداول الاثني عشر،
 * وmain.cjs:428 يمرّرها. كل اختبار سابق حفظ بلا هذا العلم، فمرّ ما لا يمرّ في المحل:
 * الفاتورة غير الممسوسة تفقد إجماليها المخزَّن، والخلية التالفة تُكتب فوقها بنود فارغة.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
const APP_SAVE = { replaceAll: true, replaceTables: ['customers','representatives','products','invoices','collections','returns','stockReceipts','representativeReturns','payments','inventoryLayers','openingInventoryDocs','openingInventoryAdjustments'] };

console.log('\n=== البند 15/J بصيغة حفظ التطبيق (asReplaceSnapshot) ===\n');

const inv30 = {
  id: 'i1', number: 'INV-261102-0001', customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 25, total: 25, costAtSale: 100 }],
  subtotal: 30, discount: 0, total: 30, notes: 'خصم مطبوع', date: '2026-11-02',
  createdAt: '2026-11-02T09:15:00.000Z', updatedAt: '2026-11-02T09:15:00.000Z'
};

// المحل الذي جاء من نسخة أقدم: الفاتورة مخزَّنة بإجمالي 30 فوق بنود 25 (خصم مطبوع في الرقم لا في البنود).
function seeded() {
  const h = loadDbModule({ tag: 'x18s' + Math.random().toString(36).slice(2, 7) });
  h.db.saveAllData(basePayload(), APP_SAVE);
  const conn = new DatabaseSync(h.db.getDbPath());
  conn.prepare('UPDATE invoices SET subtotal = 30, total = 30 WHERE id = ?').run('i1');
  conn.close();
  h.db.resignDbSeal();
  return h;
}

test('X18.1 فاتورة لم تُمسّ تحفظ إجماليها 30 فوق بنود 25 بعد حفظ التطبيق', () => {
  const { db } = seeded();
  const loaded = db.loadAllData();
  assert.equal(Number(loaded.invoices[0].total), 30, 'التحميل لم يقرأ 30');
  const again = db.saveAllData(loaded, APP_SAVE);
  assert.equal(again.success, true, 'الحفظ فشل: ' + again.error);
  const got = db.loadAllData().invoices[0];
  assert.equal(Number(got.total), 30, 'الإجمالي المخزَّن صار ' + got.total + ' بدل 30');
  assert.equal(Number(got.subtotal), 30, 'المجموع الفرعي صار ' + got.subtotal + ' بدل 30');
});

test('X18.2 تعديل ملاحظة عميل لا يمسّ إجمالي الفاتورة', () => {
  const { db } = seeded();
  const p = db.loadAllData();
  p.customers = [{ ...p.customers[0], phone: '01111111111' }];
  const r = db.saveAllData(p, APP_SAVE);
  assert.equal(r.success, true, 'الحفظ فشل: ' + r.error);
  assert.equal(Number(db.loadAllData().invoices[0].total), 30, 'الإجمالي تغيّر مع تعديل هاتف عميل');
});

test('X18.3 حمولة تكذب (999 فوق بنود لم تتغيّر) لا تُصدَّق ولا تُشتق', () => {
  const { db } = seeded();
  const p = db.loadAllData();
  p.invoices = [{ ...p.invoices[0], total: 999, subtotal: 999 }];
  const r = db.saveAllData(p, APP_SAVE);
  assert.equal(r.success, true, 'الحفظ فشل: ' + r.error);
  assert.equal(Number(db.loadAllData().invoices[0].total), 30, 'الرقم المخزَّن تُرك للحمولة أو للاشتقاق');
});

test('X18.4 خلية items_json تالفة تبقى بايتاً بايتاً بعد حفظ التطبيق', () => {
  const { db } = seeded();
  // نُفسد الخلية على مستوى الملف ثم نُحمّل: العلامة تأتي من التحميل
  const dbfile = db.getDbPath();
  const conn = new DatabaseSync(dbfile);
  conn.prepare('UPDATE invoices SET items_json = ? WHERE id = ?').run('{ليس JSON', 'i1');
  conn.close();
  const loaded = db.loadAllData();
  // إعادة الختم بعد فتح القاعدة (الفتح بيكتب صفوف تشغيل) — الحالة المقاسة: خلية تالفة، مش تعديل خارجي.
  db.resignDbSeal();
  assert.equal(loaded.damagedInvoiceIds?.includes('i1'), true, 'التحميل لم يعلّم الفاتورة تالفة: ' + JSON.stringify(loaded.damagedInvoiceIds));
  const r = db.saveAllData(loaded, APP_SAVE);
  assert.equal(r.success, true, 'الحفظ فشل: ' + r.error);
  const after = new DatabaseSync(dbfile, { readOnly: true });
  const cell = after.prepare('SELECT items_json FROM invoices WHERE id = ?').get('i1').items_json;
  after.close();
  assert.equal(cell, '{ليس JSON', 'الخلية التالفة كُتب فوقها: ' + cell);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
