/**
 * ف٣: كل كتابة تسيب سطر تدقيق — والقاعدة بتولّده لما الحمولة ما تجيبه.
 *
 * المقيس قبل الإصلاح على `9d7e88f1`: `saveAllData` بياخد سطور التدقيق من الحمولة وحدها
 * (`rows.auditLogs`)، فأي كاتب من برّه الشاشة بيكتب بنجاح وصفر سطر تدقيق — يعني الحذف والتعديل
 * يحصلوا بلا أثر يتراجع له.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'auditline' });
const raw = db.initDatabase();
assert.equal(db.saveAllData(basePayload()).success, true, 'تجهيز القاعدة فشل');

const auditCount = () => raw.prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n;
const auditFor = (entityId) => raw.prepare('SELECT * FROM audit_logs WHERE entity_id = ? ORDER BY rowid DESC LIMIT 1').get(entityId);

console.log('\n=== سطر تدقيق من القاعدة لما الحمولة ما تجيبه ===\n');

await test('١) كاتب من برّه الشاشة (حمولة بلا سطور تدقيق + options.action) بيسيب سطر', () => {
  const before = auditCount();
  const payload = basePayload();
  payload.auditLogs = [];
  const res = db.saveAllData(payload, { replaceAll: true, action: 'import', entity: 'products', entityId: 'p1', details: 'استيراد من ملف' });
  assert.equal(res.success, true, 'الحفظ فشل: ' + (res.error || ''));
  assert.equal(auditCount(), before + 1, 'مفيش سطر تدقيق اتكتب');
  const row = auditFor('p1');
  assert.ok(row, 'سطر التدقيق مش موجود بالمعرّف');
  assert.equal(row.action, 'import');
  assert.equal(row.details, 'استيراد من ملف');
});

await test('٢) والسطر بيطلع في نتيجة الحفظ كمان (مش مدفون)', () => {
  const payload = basePayload();
  payload.auditLogs = [];
  const res = db.saveAllData(payload, { replaceAll: true, action: 'restore', entity: 'customers', entityId: 'c1', details: 'استعادة' });
  assert.ok(res.auditRow && res.auditRow.action === 'restore', 'النتيجة مش بتحمل السطر: ' + JSON.stringify(res.auditRow));
});

await test('٣) ضابط: بلا options.action مفيش سطر مخترَع', () => {
  const before = auditCount();
  const payload = basePayload();
  payload.auditLogs = [];
  const res = db.saveAllData(payload, { replaceAll: true });
  assert.equal(res.success, true, 'الحفظ فشل: ' + (res.error || ''));
  assert.equal(auditCount(), before, 'اتكتب سطر تدقيق من غير ما حد يطلب');
});

await test('٤) والحمولة اللي جايباه هي الحاكمة — مفيش سطر زيادة', () => {
  const before = auditCount();
  const payload = basePayload();
  payload.auditLogs = [{ id: 'a-payload', action: 'edit', entity: 'product', entityId: 'p1', details: 'من الشاشة', timestamp: new Date().toISOString() }];
  const res = db.saveAllData(payload, { replaceAll: true, action: 'import', entity: 'products', entityId: 'p1' });
  assert.equal(res.success, true, 'الحفظ فشل: ' + (res.error || ''));
  assert.equal(auditCount(), before + 1, 'اتكتب سطر زيادة على اللي في الحمولة');
  assert.equal(auditFor('p1').action, 'edit', 'سطر الحمولة مش هو اللي اتكتب');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
