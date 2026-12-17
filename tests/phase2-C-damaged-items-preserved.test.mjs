/**
 * المرحلة 2 — C: بنود تالفة في المرتجع (وكل جدول يحمل items_json) لا تُستبدل بـ«[]» بصمت.
 *
 * الفاتورة كانت محفوظة بحارس keepDamagedCell، والمرتجع لا: صف بـitems_json «{broken» يُكتب فوقه
 * «[]» في أول حفظ غير متعلق به، بلا تحذير عند الفتح ولا عند الحفظ، فتبقى إجمالاته وتضيع سطوره
 * ويقرأ الربح تكلفة صفر. القاعدة: يُحفظ النص التالف كما هو ويُبلَّغ عنه، ويُستبدل فقط بقرار فعلي.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const BROKEN = '{broken';
const returnRow = {
  id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [], total: 300, totalCost: 200, refundAmount: 300, date: DAY, notes: '', createdAt: DAY
};

function seedBrokenReturn(db) {
  const h = new DatabaseSync(db.getDbPath());
  h.prepare(`INSERT OR REPLACE INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,refund_amount,date,notes,created_at)
    VALUES ('ret1','i1','c1','مزارع تجريبي','${BROKEN}',300,200,300,'${DAY}','','${DAY}')`).run();
  h.close();
  // ١٥ ديسمبر (إصلاح تجهيزة): الكتابة المباشرة بتغيّر الختم، فأول حفظ بعدها كان بيترفض بالختم
  // بدل ما يقيس قاعدة «النص التالف يتحفظ بايتاً بايتاً». إعادة ختم من باب المنتج بعد الكتابة.
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
}
function storedReturnText(db) {
  const h = new DatabaseSync(db.getDbPath());
  const row = h.prepare("SELECT items_json AS t FROM returns WHERE id='ret1'").get();
  h.close();
  return row ? row.t : null;
}

console.log('\n=== C: بنود المرتجع التالفة ===\n');

await test('التحميل يُبلّغ عن بنود المرتجع التالفة', async () => {
  const { db } = loadDbModule({ tag: 'p2c-load' });
  // الكتابة المباشرة فوق بتغيّر الختم — إعادة ختم من باب المنتج قبل أي حفظ
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
  const first = db.saveAllData(basePayload({ returns: [returnRow] }), { replaceAll: true });
  assert.equal(first.success, true, JSON.stringify(first.error || {}));
  seedBrokenReturn(db);
  const loaded = db.loadAllData();
  const cells = (loaded.damagedJsonCells || []).filter(c => c.table === 'returns' && c.id === 'ret1');
  assert.equal(cells.length, 1, 'لا تبليغ عند الفتح: ' + JSON.stringify(loaded.damagedJsonCells));
  assert.ok(String(cells[0].error).includes('ret1'), 'تبليغ الفتح لا يسمّي الصف: ' + cells[0].error);
});

await test('حفظ غير متعلق بالمرتجع يُبقي النص التالف بايتاً بايتاً ويحذّر', async () => {
  const { db } = loadDbModule({ tag: 'p2c-save' });
  db.saveAllData(basePayload({ returns: [returnRow] }), { replaceAll: true });
  seedBrokenReturn(db);
  // الحفظ التالي: المرتجع كما حمّله التطبيق (بنود فارغة لأن الخلية تالفة) وعميل جديد فقط
  const res = db.saveAllData(basePayload({
    customers: [
      { id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY },
      { id: 'c2', name: 'عميل جديد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }
    ],
    returns: [returnRow]
  }), { replaceAll: true });
  assert.equal(res.success, true, JSON.stringify(res.error || {}));
  assert.equal(storedReturnText(db), BROKEN, 'استُبدلت البنود التالفة: ' + storedReturnText(db));
  const warn = (res.warnings || []).find(w => w.includes('غير مقروءة')) || '';
  assert.ok(warn, 'لا تحذير عند الحفظ: ' + JSON.stringify(res.warnings));
  assert.ok(warn.includes('ret1'), 'التحذير لا يسمّي الصف بمعرّفه: ' + warn);
  assert.ok(warn.includes('i1'), 'التحذير لا يسمّي مستنده (الفاتورة): ' + warn);
});

await test('مرتجع ببنود حقيقية يُرسلها المحل: تُكتب وتُستبدل التالفة', async () => {
  const { db } = loadDbModule({ tag: 'p2c-edit' });
  db.saveAllData(basePayload({ returns: [returnRow] }), { replaceAll: true });
  seedBrokenReturn(db);
  const edited = { ...returnRow, items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300 }] };
  const res = db.saveAllData(basePayload({ returns: [edited] }), { replaceAll: true });
  assert.equal(res.success, true, JSON.stringify(res.error || {}));
  const text = storedReturnText(db);
  assert.notEqual(text, BROKEN, 'لم تُكتب البنود الجديدة');
  assert.equal(JSON.parse(text).length, 1, 'البنود المكتوبة: ' + text);
});

await test('فاتورة استلام ببنود تالفة: تُحفظ كما هي أيضاً', async () => {
  const { db } = loadDbModule({ tag: 'p2c-receipt' });
  const rec = { id: 's1', representativeId: '', representativeName: 'غير محدد', items: [], totalValue: 100, paidAmount: 0, date: DAY, notes: '', createdAt: DAY };
  db.saveAllData(basePayload({ stockReceipts: [rec] }), { replaceAll: true });
  const h = new DatabaseSync(db.getDbPath());
  h.prepare("UPDATE stock_receipts SET items_json='{broken' WHERE id='s1'").run();
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
  h.close();
  const res = db.saveAllData(basePayload({ stockReceipts: [rec] }), { replaceAll: true });
  assert.equal(res.success, true, JSON.stringify(res.error || {}));
  const h2 = new DatabaseSync(db.getDbPath());
  const t = h2.prepare("SELECT items_json AS t FROM stock_receipts WHERE id='s1'").get().t;
  h2.close();
  assert.equal(t, '{broken', 'استُبدلت بنود الاستلام: ' + t);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
