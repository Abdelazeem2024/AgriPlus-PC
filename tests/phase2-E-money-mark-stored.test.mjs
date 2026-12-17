/**
 * المرحلة 2 — E: الوسم المخزَّن على السجل.
 *
 * العيب المقيس: moneyReview كان حقلاً في رد الحفظ لا أكثر — لا يُخزَّن، ولا شاشة تقرؤه، وعدّه
 * حقول لا سجلات، وزر الإخفاء يمسح الأثر الوحيد. القاعدة: علامة واحدة لكل سجل، تبقى بعد الحفظ
 * وبعد الإغلاق، وتُمحى بقرار فعلي واحد يضبط القيمة الصحيحة.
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
const ambiguousCustomer = {
  id: 'c1', name: 'مزارع غامض', phone: '', address: '', region: '', notes: '', status: 'active',
  openingBalance: '1.500', createdAt: DAY, updatedAt: DAY
};
const cleanCustomer = { ...ambiguousCustomer, openingBalance: 1.5 };

console.log('\n=== E: الوسم المخزَّن ===\n');

await test('حفظ برصيد «1.500»: يُكتب الصف ويُخزَّن وسم واحد للسجل', async () => {
  const { db } = loadDbModule({ tag: 'p2e-save' });
  const res = db.saveAllData(basePayload({ customers: [ambiguousCustomer] }), { replaceAll: true });
  assert.equal(res.success, true, JSON.stringify(res.error || {}));
  assert.ok(Array.isArray(res.moneyMarks) && res.moneyMarks.length === 1, 'الوسم في رد الحفظ: ' + JSON.stringify(res.moneyMarks));
  assert.equal(res.moneyMarks[0].id, 'c1');
  assert.equal(res.moneyMarks[0].fields.length, 1, 'الحقول: ' + JSON.stringify(res.moneyMarks[0].fields));
  assert.equal(res.moneyReview.length, 1, 'العدّ سجلات لا حقول: ' + JSON.stringify(res.moneyReview));
});

// AG-P2-T6 (تغيير تصميم بسببه): الوسم معلَّق على النص الغامض نفسه. الحفظ الذي يعيد النص كما هو
// يبقي الوسم، والحفظ الذي يكتب رقماً مقروءاً فوق النص هو قرار على ذلك الحقل فيسقط وحده.
await test('حفظ لاحق يعيد النص الغامض كما هو لا يمحو الوسم', async () => {
  const { db } = loadDbModule({ tag: 'p2e-keep' });
  db.saveAllData(basePayload({ customers: [ambiguousCustomer] }), { replaceAll: true });
  const loaded = db.loadAllData();
  const kept = (loaded.moneyMarks || []).find(m => m.table === 'customers' && m.id === 'c1');
  assert.ok(kept, 'الوسم ضاع عند التحميل');
  assert.equal(loaded.customers.find(c => c.id === 'c1').openingBalance, '1.500', 'النص الخام لم يُعَد إلى السجل عند التحميل');
  const second = db.saveAllData(basePayload({
    customers: [{ ...loaded.customers.find(c => c.id === 'c1') }, { id: 'c2', name: 'عميل جديد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
    moneyMarks: loaded.moneyMarks
  }), { replaceAll: true });
  assert.equal(second.success, true, JSON.stringify(second.error || {}));
  assert.ok(Array.isArray(second.moneyMarks) && second.moneyMarks.some(m => m.id === 'c1'), 'ضاع الوسم بعد حفظ أعاد النص كما هو: ' + JSON.stringify(second.moneyMarks));
});

await test('حفظ يكتب رقماً مقروءاً فوق النص الغامض يقرار الحقل ويسقط وسطه', async () => {
  const { db } = loadDbModule({ tag: 'p2e-decide' });
  db.saveAllData(basePayload({ customers: [ambiguousCustomer] }), { replaceAll: true });
  const second = db.saveAllData(basePayload({ customers: [cleanCustomer] }), { replaceAll: true });
  assert.equal(second.success, true, JSON.stringify(second.error || {}));
  const marks = second.moneyMarks || [];
  assert.equal(marks.filter(m => m.id === 'c1').length, 0, 'الوسم بقي بعد كتابة رقم مقروء: ' + JSON.stringify(marks));
  const back = db.loadAllData();
  assert.equal(back.customers.find(c => c.id === 'c1').openingBalance, 1.5, 'القيمة المخزَّنة ليست الرقم المكتوب');
});

await test('الوسم يصل مع التحميل، ويظهر بالنص الخام والقراءتين', async () => {
  const { db } = loadDbModule({ tag: 'p2e-load' });
  db.saveAllData(basePayload({ customers: [ambiguousCustomer] }), { replaceAll: true });
  const loaded = db.loadAllData();
  const mark = (loaded.moneyMarks || []).find(m => m.table === 'customers' && m.id === 'c1');
  assert.ok(mark, 'لا وسم عند التحميل: ' + JSON.stringify(loaded.moneyMarks));
  assert.equal(mark.fields[0].raw, '1.500');
  assert.deepEqual(mark.fields[0].readings, [1.5, 1500]);
});

await test('قرار المحل يضبط القيمة ويشيل الوسم ويكتب سطر تدقيق', async () => {
  const { db } = loadDbModule({ tag: 'p2e-resolve' });
  db.saveAllData(basePayload({ customers: [ambiguousCustomer] }), { replaceAll: true });
  const res = db.resolveMoneyMark('customers', 'c1', 'openingBalance', 1500);
  assert.equal(res.success, true, JSON.stringify(res));
  const h = new DatabaseSync(db.getDbPath());
  const row = h.prepare("SELECT opening_balance AS v FROM customers WHERE id='c1'").get();
  const audits = h.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id='c1'").get();
  h.close();
  assert.equal(row.v, 1500, 'القيمة المخزَّنة ' + row.v);
  assert.equal(Number(audits.n) >= 1, true, 'لا سطر تدقيق');
  const loaded = db.loadAllData();
  assert.equal((loaded.moneyMarks || []).filter(m => m.id === 'c1').length, 0, 'الوسم ما زال موجوداً');
});

await test('وسم سجل محذوف يذهب معه', async () => {
  const { db } = loadDbModule({ tag: 'p2e-deleted' });
  db.saveAllData(basePayload({ customers: [ambiguousCustomer] }), { replaceAll: true });
  // تعديل موقَّع (قرار القارئ/قائد الرابعة، ١١ ديسمبر): الحارس بيرفض حذف عميل عليه مستندات،
  // وده السلوك الصح. فالحالة بتحذف العميل **ومعاه مستنداته في نفس الحمولة** — الغرض الأصلي
  // (الوسم بيمشي مع السجل المحذوف) لسه مقيس بالكامل، من غير ما تسيب سطراً بيشاور على عميل مش موجود.
  const res = db.saveAllData(basePayload({ customers: [], invoices: [], collections: [], returns: [] }), { replaceAll: true });
  assert.equal(res.success, true, JSON.stringify(res.error || {}));
  const loaded = db.loadAllData();
  assert.equal((loaded.moneyMarks || []).filter(m => m.id === 'c1').length, 0, 'بقي وسم سجل محذوف');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
