/**
 * tip30: مرتجع بنوده تالفة — القارئ والعدّاد لازم يحكموا نفس الحكم.
 *
 * قبل: صف فيه `dataDamaged: true` (items_json مش مقروء) و`total_cost = 450` كان
 * `getReturnCost` بيقراه **معلوماً 450**، بينما العدّاد (`returnCostIsUnknown`) بيعدّه
 * مجهولاً لأنه بيبص على `costUnknown` بس. سطر واحد، حكمين — والأرباح بتحسب رقم
 * البنود اللي مش موجودة.
 *
 * بعد: `returnCostIsUnknown` بتقرا `dataDamaged` كمان. و«مفيش بنود» ≠ «بنود مش مقروءة»:
 * مرتجع بنوده `[]` سليمة بيفضل معلوماً بالرقم المخزَّن.
 *
 * القياس على قاعدة حقيقية: بنود مقطوعة في الخلية، ثم `loadAllData` (اللي بيحط الوسم)،
 * ثم نفس دالة القارئ اللي الشاشة والأرباح بتنادي عليها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `retdamaged-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' }
});
const A = await import(bundle);
process.on('exit', () => { try { fs.unlinkSync(bundle); } catch { /* ignore */ } });

const OLD = '2026-12-01T09:00:00.000Z';
const ret = (o) => ({ id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع', items: [], total: 450, refundAmount: 0, totalCost: 450, date: '2026-12-09', notes: '', createdAt: OLD, ...o });

// ١) الشكل النظري: نفس الحكم من الدالة
const damaged = A.getReturnCost(ret({ dataDamaged: true }), []);
const cleanEmpty = A.getReturnCost(ret({}), []);
console.log('      dataDamaged + 450 ⇒', JSON.stringify(damaged), '| بنود [] سليمة ⇒', JSON.stringify(cleanEmpty));

test('بنود تالفة + مجموع 450 ⇒ مجهول (مش 450 معلوم)', () => {
  assert.equal(damaged.unknown, true, 'القارئ قال معلوم على بنود تالفة: ' + JSON.stringify(damaged));
  assert.equal(damaged.cost, 0, 'رجّع رقم على بنود تالفة: ' + damaged.cost);
});

test('بنود [] سليمة + مجموع 450 ⇒ معروف 450 (مفيش بنود ≠ بنود مش مقروءة)', () => {
  assert.equal(cleanEmpty.unknown, false, '«مفيش بنود» اتحوّل مجهول: ' + JSON.stringify(cleanEmpty));
  assert.equal(cleanEmpty.cost, 450, 'الرقم المخزَّن ضاع: ' + cleanEmpty.cost);
});

// ٢) من قاعدة حقيقية: الخلية مقطوعة، والوسم بيجي من loadAllData
const { db } = loadDbModule({ tag: 'return-damaged' });
const handle = db.initDatabase();
const seeded = db.saveAllData(basePayload({
  returns: [{
    id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 450, total: 450, costAtSale: 100 }],
    total: 450, refundAmount: 450, totalCost: 450, date: '2026-12-09', notes: '', createdAt: OLD, updatedAt: OLD
  }]
}), { replaceAll: true, fullRestore: true });
console.log('      تجهيز:', JSON.stringify({ success: seeded && seeded.success, error: String((seeded && seeded.error) || '').slice(0, 120) }));

handle.prepare("UPDATE returns SET items_json = ? WHERE id = 'r1'").run('[{ "productId": "p1", "quantity": ');

const loaded = db.loadAllData();
const row = (loaded.returns || []).find((r) => String(r.id) === 'r1');
const storedTotal = handle.prepare("SELECT total_cost, cost_unknown FROM returns WHERE id = 'r1'").get();
console.log('      من القاعدة: dataDamaged =', row && row.dataDamaged, '| costUnknown =', row && row.costUnknown, '| items =', JSON.stringify(row && row.items), '| total_cost =', storedTotal && storedTotal.total_cost, '| cost_unknown =', storedTotal && storedTotal.cost_unknown);

test('الصف من القاعدة شايل dataDamaged=true والبنود مش مقروءة', () => {
  assert.ok(row, 'المرتجع مش موجود بعد التحميل');
  assert.equal(row.dataDamaged, true, 'الوسم مش موجود — الفحص بيقيس حاجة تانية');
});

test('القارئ على الصف الحقيقي ⇒ مجهول، والرقم المخزَّن ما اتحسبش', () => {
  const d = A.getReturnCost(row, []);
  console.log('      القارئ ⇒', JSON.stringify(d));
  assert.equal(d.unknown, true, 'القارئ قرأ المرتجع التالف معلوماً: ' + JSON.stringify(d));
  assert.equal(d.cost, 0, 'القارئ رجّع رقم على بنود تالفة: ' + d.cost);
});

// ٣) الحالتين اللي بيدّوا نفس الحكم: التحميل بيحط `costUnknown` كمان لما البنود تالفة،
// فالقارئ بيلاقي وسمين. القارئ لازم يطيع أي واحد فيهم — و«مفيش بنود» تفضل معروفة.
test('وسم التلف لوحده كافي (بلا costUnknown) ⇒ مجهول', () => {
  const d = A.getReturnCost(ret({ dataDamaged: true, costUnknown: undefined }), []);
  assert.equal(d.unknown, true, 'dataDamaged ما اتقراش: ' + JSON.stringify(d));
});

test('وسم costUnknown لوحده كافي (سلوك ما قبل الإصلاح محفوظ)', () => {
  const d = A.getReturnCost(ret({ costUnknown: true }), []);
  assert.equal(d.unknown, true, 'costUnknown ما اتقراش: ' + JSON.stringify(d));
});

test('بلا أي وسم + بنود [] ⇒ الرقم المخزَّن معروف 450', () => {
  const d = A.getReturnCost(ret({}), []);
  assert.equal(d.unknown, false, '«مفيش بنود» اتحوّل مجهول: ' + JSON.stringify(d));
  assert.equal(d.cost, 450, 'الرقم المخزَّن ضاع: ' + d.cost);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
