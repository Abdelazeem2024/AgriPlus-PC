/**
 * المرحلة 2 (عائلة البند 4) — نص المبلغ غير المقروء يفضل نص على مسار التحميل.
 *
 * القاعدة: «150-200 ليست −150200» (amounts.ts). التحميل مش مكان اختراع قراءة: نص غير مقروء
 * يفضل نصاً كما خُزِّن في كل حقل مبلغ، والسطح اللي بيستخدم المبلغ هو اللي بيسمّيه.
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
const UNREADABLE = '150-200';

// فاتورة ومرتجع وتحصيل سليمين، وبعدها نص غريب في القاعدة نفسها كما تصل من نسخة قديمة أو خلية معدّلة يدوياً
function seeded() {
  const h = loadDbModule({ tag: 'unread' + Math.random().toString(36).slice(2, 7) });
  const payload = basePayload();
  payload.invoices[0].subtotal = 300;
  payload.invoices[0].total = 300;
  payload.invoices[0].discount = 0;
  payload.collections = [{ id: 'k1', customerId: 'c1', customerName: 'مزارع أول', invoiceId: 'i1', date: '2026-12-09', amount: 300, method: 'cash', notes: '', createdAt: '2026-12-09', updatedAt: '2026-12-09' }];
  payload.returns = [{ id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع أول', date: '2026-12-09', items: [], subtotal: 0, discount: 0, total: 100, refundAmount: 0, notes: '', createdAt: '2026-12-09', updatedAt: '2026-12-09' }];
  h.db.saveAllData(payload, APP_SAVE);
  const conn = new DatabaseSync(h.db.getDbPath());
  conn.prepare('UPDATE invoices SET total = ? WHERE id = ?').run(UNREADABLE, 'i1');
  conn.prepare('UPDATE returns SET total = ? WHERE id = ?').run(UNREADABLE, 'r1');
  conn.prepare('UPDATE collections SET amount = ? WHERE id = ?').run(UNREADABLE, 'k1');
  conn.close();
  h.db.resignDbSeal();
  return h;
}

test('نص غير مقروء في إجمالي الفاتورة يفضل نصاً بعد التحميل', () => {
  const { db } = seeded();
  const inv = db.loadAllData().invoices.find((i) => i.id === 'i1');
  assert.equal(inv.total, UNREADABLE, 'التحميل حوّل النص لـ' + JSON.stringify(inv.total));
});

test('نص غير مقروء في المرتجع والتحصيل يفضل نصاً بعد التحميل', () => {
  const { db } = seeded();
  const data = db.loadAllData();
  assert.equal(data.returns.find((r) => r.id === 'r1').total, UNREADABLE);
  assert.equal(data.collections.find((c) => c.id === 'k1').amount, UNREADABLE);
});

test('الحفظ لا يصفّر النص غير المقروء ولا يخترع له قراءة', () => {
  const { db } = seeded();
  const loaded = db.loadAllData();
  const res = db.saveAllData(loaded, APP_SAVE);
  assert.equal(res.success, true, 'الحفظ فشل: ' + res.error);
  const after = db.loadAllData().invoices.find((i) => i.id === 'i1');
  assert.equal(after.total, UNREADABLE, 'بعد الحفظ صار ' + JSON.stringify(after.total));
});

test('الرقم المخزَّن رقماً يفضل رقم', () => {
  const { db } = seeded();
  const data = db.loadAllData();
  const other = data.invoices.find((i) => i.id !== 'i1');
  if (other) assert.equal(typeof other.total, 'number');
  assert.equal(typeof data.customers[0].openingBalance, 'number');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
