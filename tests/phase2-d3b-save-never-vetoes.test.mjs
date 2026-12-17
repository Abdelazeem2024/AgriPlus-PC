/**
 * المرحلة 2 — D3b (حدّ التخزين): الحفظ لا يُوقَف أبداً.
 *
 * قرار المالك: الرفض مكانه الإدخال. عند حدّ التخزين يُقرأ الصف الغامض بالقراءة العشرية ويُعلَّم في
 * قائمة مراجعة، وكل صف آخر يُكتب. وقف الحفظ بسبب حقل واحد يُضيّع جلسة المحل كلها.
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
console.log('\n=== D3b: حمولة فيها صف غامض وعشرون صفاً سليماً ===\n');

await test('الحفظ يكتمل: العشرون يُكتبون، والغامض يُعلَّم ويُخزَّن رقماً لا نصاً', async () => {
  const { db } = loadDbModule({ tag: 'd3b-noveto' });
  const good = Array.from({ length: 20 }, (_, i) => ({
    id: 'c' + (i + 2), name: 'عميل ' + (i + 2), phone: '', address: '', region: '', notes: '', status: 'active',
    openingBalance: 100 + i, createdAt: DAY, updatedAt: DAY
  }));
  const bad = { id: 'c1', name: 'عميل غامض', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: '1.500', createdAt: DAY, updatedAt: DAY };
  const res = db.saveAllData(basePayload({ customers: [bad, ...good] }), { replaceAll: true });
  assert.equal(res.success, true, 'الحفظ رُفض: ' + JSON.stringify(res.error || {}));
  assert.ok(Array.isArray(res.moneyReview) && res.moneyReview.length === 1, 'قائمة المراجعة: ' + JSON.stringify(res.moneyReview));
  const h = new DatabaseSync(db.getDbPath());
  const count = Number(h.prepare('SELECT COUNT(*) AS n FROM customers').get().n);
  const row = h.prepare("SELECT opening_balance AS v, typeof(opening_balance) AS t FROM customers WHERE id = 'c1'").get();
  h.close();
  assert.equal(count, 21, 'عدد العملاء المخزَّنين ' + count + ' لا 21');
  assert.equal(row.t, 'real', 'نوع الخلية ' + row.t);
  assert.equal(row.v, 1.5, 'القيمة المخزَّنة ' + row.v);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
