/**
 * التحذير بيسمّي المستند — مش عدّاد.
 *
 * المقيس (القارئ D): «١ استلام قيمته غير مقروءة» بلا رقم ولا تاريخ ولا مندوب. محل عنده ٧ استلامات
 * مش هيعرف يفتح أنهي واحد، فبيتعامل مع التحذير كضجيج ويدوس «موافق».
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'nameddoc' });
const raw = db.initDatabase();
const seed = basePayload({
  representatives: [{ id: 'r1', name: 'مندوب الدلتا', phone: '', company: '', region: '', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
  stockReceipts: [
    { id: 'sr-known', representativeId: 'r1', representativeName: 'مندوب الدلتا', items: [], totalValue: 1500, paidAmount: 0, date: '2026-11-20', notes: '', createdAt: '2026-11-20' },
    { id: 'sr-null', representativeId: 'r1', representativeName: 'مندوب الدلتا', items: [], totalValue: null, paidAmount: 0, date: '2026-12-01', notes: '', createdAt: '2026-12-01' },
    { id: 'sr-bad', representativeId: 'r1', representativeName: 'مندوب الدلتا', items: [], totalValue: 700, paidAmount: 0, date: '2026-12-03', notes: '', createdAt: '2026-12-03' }
  ]
});
assert.equal(db.saveAllData(seed, { replaceAll: true, fullRestore: true }).success, true, 'الحفظ فشل');
raw.prepare("UPDATE stock_receipts SET total_value = NULL WHERE id = 'sr-null'").run();
raw.prepare("UPDATE stock_receipts SET total_value = 'غير مقروء' WHERE id = 'sr-bad'").run();

const stats = db.inspectDatabaseIntegrityAndStats();
const live = db.liveDatabaseForWarnings();

console.log('\n=== تحذير المستند المجهول بيسمّي ===\n');

await test('١) التحذير موجود (فيه مستند مجهول فعلاً)', () => {
  const msg = db.unknownDocumentValuesWarning(stats, live);
  assert.ok(msg, 'مفيش تحذير أصلاً والمستندات مجهولة');
});

await test('٢) وبيسمّي التاريخ — مش عدّاد بس', () => {
  const msg = db.unknownDocumentValuesWarning(stats, live);
  assert.match(msg, /2026-12-01/, 'تاريخ المستند المجهول مش في التحذير: ' + msg);
});

await test('٣) وبيسمّي المندوب', () => {
  const msg = db.unknownDocumentValuesWarning(stats, live);
  assert.match(msg, /مندوب الدلتا/, 'اسم المندوب مش في التحذير: ' + msg);
});

await test('٤) والعدّاد لسه بيقول الكمّية (المعنى محفوظ)', () => {
  const msg = db.unknownDocumentValuesWarning(stats, live);
  assert.match(msg, /استلام/, 'التحذير مش بيقول نوع المستند: ' + msg);
  assert.match(msg, /مستبعد/, 'التحذير مش بيقول إنه مستبعد: ' + msg);
});

await test('٥) ضابط: قاعدة كلها معروفة ⇒ مفيش تحذير', () => {
  const clean = basePayload({ stockReceipts: [{ id: 'x', representativeId: 'r1', representativeName: 'مندوب الدلتا', items: [], totalValue: 100, paidAmount: 0, date: '2026-12-01', notes: '', createdAt: '2026-12-01' }] });
  const m2 = loadDbModule({ tag: 'nameddocclean' });
  m2.db.initDatabase();
  assert.equal(m2.db.saveAllData(clean, { replaceAll: true, fullRestore: true }).success, true, 'حفظ الضابط فشل');
  const s2 = m2.db.inspectDatabaseIntegrityAndStats();
  assert.equal(m2.db.unknownDocumentValuesWarning(s2, m2.db.liveDatabaseForWarnings()), null, 'تحذير على قاعدة سليمة');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
