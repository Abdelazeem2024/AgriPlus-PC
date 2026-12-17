/**
 * tip30: مسار الوسم على **صف قديم حقيقي** — القارئ بيوسم، فالمرتجع مجهول.
 *
 * حكم المالك (11 ديسمبر): الوسم هو الدليل مش غياب الحقل. الاختبار ده بيثبّت المسار من
 * الطرف اللي بيدّي الدليل: صف في قاعدة البيانات `total_cost = NULL` وبنوده []، بيمشي
 * على القارئ الحقيقي (db.cjs loadAllData) وبيطلع `costUnknown: true`، وgetReturnCost
 * بترجّع مجهول. والضابط: نفس الصف برقم مخزَّن 450 ⇒ معروف 450.
 *
 * ليه ده مهم: بعد ما اتشال حكم «غياب الحقل = مجهول»، الدليل الوحيد الباقي هو وسم القارئ.
 * لو الوسم ده اتشال من القارئ، المرتجع القديم يرجع صفراً معلوماً وده اللي التست بيمنعه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(ROOT, `.tip30legacy-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { getReturnCost, getProfitSummary } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const A = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const NOW = new Date().toISOString();
const { db } = loadDbModule({ tag: 'legacy-mark' });
const legacyReturn = {
  id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
  total: 450, totalCost: 450, refundAmount: 0, date: '2026-11-02', notes: '', items: [], createdAt: NOW, updatedAt: NOW
};
db.saveAllData(basePayload({ returns: [legacyReturn] }), { replaceAll: true });
const h = db.initDatabase();
h.exec('PRAGMA foreign_keys = OFF');
h.prepare("UPDATE returns SET total_cost = NULL, cost_unknown = NULL WHERE id = 'r1'").run();

const loaded = db.loadAllData().returns.find((r) => r.id === 'r1');
console.log('      صف قديم (total_cost NULL, بنود []): costUnknown =', loaded && loaded.costUnknown,
  '| totalCost =', loaded && loaded.totalCost, '| getReturnCost =', JSON.stringify(A.getReturnCost(loaded, [])));

test('صف قديم total_cost = NULL وبنوده [] ⇒ القارئ بيوسمه مجهولاً', () => {
  assert.ok(loaded, 'الصف مش متحمّل');
  assert.equal(loaded.costUnknown, true, 'القارئ مش بيوسم الصف القديم: ' + JSON.stringify(loaded && loaded.costUnknown));
});

test('والقارئ الموسوم ⇒ getReturnCost مجهول، مش صفر معلوم', () => {
  const c = A.getReturnCost(loaded, []);
  assert.equal(c.unknown, true, 'الوسم مش واصل للقارئ المالي: ' + JSON.stringify(c));
  assert.equal(c.cost, 0);
});

test('الضابط: نفس الصف برقم مخزَّن 450 ⇒ معروف 450 (الوسم مش بيلزق)', () => {
  h.prepare("UPDATE returns SET total_cost = 450, cost_unknown = NULL WHERE id = 'r1'").run();
  const again = db.loadAllData().returns.find((r) => r.id === 'r1');
  const c = A.getReturnCost(again, []);
  assert.equal(again.costUnknown, undefined, 'الصف المعروف اتوسم: ' + JSON.stringify(again && again.costUnknown));
  assert.equal(c.unknown, false, 'الرقم المخزَّن ما اتقراش: ' + JSON.stringify(c));
  assert.equal(c.cost, 450);
});

// ── (٢) قراءة فاشلة ≠ غياب: `items_json` نص مش JSON مع total_cost = 0 ──
// قياس Reader D: مرتجع 300 ج.م في باكاب v1، بنوده `null,null`، وtotal_cost = 0 — كان
// بيتقرا «معروف صفر». الحكم: القراءة الفاشلة بتوسم مجهولاً مهما كان الرقم المخزَّن.
const { db: db2 } = loadDbModule({ tag: 'legacy-unreadable-items' });
db2.saveAllData(basePayload({ returns: [{ ...legacyReturn, id: 'r3', total: 300, totalCost: 0 }] }), { replaceAll: true });
const h2 = db2.initDatabase();
h2.exec('PRAGMA foreign_keys = OFF');
h2.prepare("UPDATE returns SET items_json = 'null,null', total_cost = 0, cost_unknown = NULL WHERE id = 'r3'").run();
const broken = db2.loadAllData().returns.find((r) => r.id === 'r3');
const brokenCost = A.getReturnCost(broken, []);
console.log('      بنود مش JSON + total_cost=0: costUnknown =', broken && broken.costUnknown,
  '| totalCost =', broken && broken.totalCost, '| getReturnCost =', JSON.stringify(brokenCost));

await test('بنود مش JSON مع total_cost = 0 ⇒ مجهول (الرقم المخزَّن مش دليل)', () => {
  assert.ok(broken, 'الصف مش متحمّل');
  assert.equal(broken.costUnknown, true, 'الصف اتقرا معلوماً: ' + JSON.stringify({ costUnknown: broken.costUnknown, totalCost: broken.totalCost }));
  assert.equal(brokenCost.unknown, true, 'القارئ المالي قراه معلوماً: ' + JSON.stringify(brokenCost));
});

await test('والعدّاد بيدخّله في المرتجعات المجهولة بدل ما يخصمه صفراً', () => {
  const summary = A.getProfitSummary([], [broken], []);
  assert.equal(summary.unknownCostReturns, 300, 'مبلغه مش معدود في المجهول: ' + JSON.stringify(summary.unknownCostReturns));
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
