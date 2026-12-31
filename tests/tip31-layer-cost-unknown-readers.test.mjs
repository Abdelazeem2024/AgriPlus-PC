/**
 * tip31 — حارس قرّاء `layer.unitCost`: الوسم قبل الرقم.
 *
 * الطبقة بتتخزَّن `unit_cost = 0` مع `cost_unknown = 1` لما التكلفة مجهولة (العمود لا يقبل
 * null، والحقيقة في الوسم). فأي قارئ بياخد الرقم من غير ما يفحص الوسم بيرجّع «صفر معروف»
 * مكان قيمة مجهولة — نفس العيلة اللي الجولة كلها بتقفلها.
 *
 * القايمة اللي اتقاست (١١ ديسمبر):
 * - `accounting.ts:1050` استهلاك FIFO — بيفحص الوسم ⇒ `touchedUnknown`.
 * - `accounting.ts:1174` / `1398` / `1418` — `isKnownUnitCost(raw, flag)`.
 * - `accounting.ts:1257` / `1273` — `unknown = flag === true || !(cost > 0)`.
 * - `accounting.ts:1316-1333` تقييم المخزون — بيستبعد ويعدّ.
 * - `openingInventory.ts:680` — الوسم الأول، وبعده قراءة السعر.
 * - `electron/db.cjs:667` `layerCostIsUnknown` + `2688` الكتابة (0 مع الوسم).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `tip31-layercost-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const acc = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const unknownLayer = { id: 'L1', productId: 'p1', quantity: 10, unitCost: 0, costUnknown: true, date: '2026-12-01', seq: 1, receiptId: 'R1' };
const knownLayer = { id: 'L2', productId: 'p2', quantity: 5, unitCost: 100, date: '2026-12-01', seq: 2, receiptId: 'R2' };
const products = [{ id: 'p1', name: 'مبيد' }, { id: 'p2', name: 'سماد' }];

test('تقييم المخزون: الطبقة المجهولة تُستبعد وتُعدّ — مش تُقيَّم صفراً وتتحسب مقيمة', () => {
  const v = acc.getInventoryValuationAsOf({
    layers: [unknownLayer, knownLayer], products, invoices: [], openingDocs: [], receipts: [], returns: [],
    date: '2026-12-31', boundary: 'end'
  });
  assert.equal(v.unknownLayers, 1, 'الطبقة المجهولة ما اتعدّتش');
  assert.deepEqual(v.unknownLayerProductIds, ['p1']);
  assert.equal(v.value, 500, 'القيمة: ' + v.value + ' (المعروف بس = 5 × 100)');
});

test('استهلاك FIFO: طبقة مجهولة ⇒ costUnknown، والرقم مش صفراً معروفاً', () => {
  const r = acc.consumeFifoLayers([unknownLayer], 'p1', 3, 0);
  assert.equal(r.costUnknown, true, 'الاستهلاك ما وسمش التكلفة مجهولة');
  // الطبقة المعروفة: ما تتوسمش مجهولة. (لو الكمية المطلوبة أكبر من المتاح بيرجّع shortfall
  // وسعتها الوسم بيتفعّل — فالطلب هنا 3 من 5.)
  const k = acc.consumeFifoLayers([knownLayer], 'p2', 3, 0);
  assert.equal(k.shortfall, 0, 'نقص في الطبقة: ' + k.shortfall);
  assert.equal(k.averageCost, 100, 'متوسط التكلفة: ' + k.averageCost);
});

test('isKnownUnitCost: الصفر والوسم مش تكلفة معروفة', () => {
  assert.equal(acc.isKnownUnitCost(0, true), false);
  assert.equal(acc.isKnownUnitCost(0), false);
  assert.equal(acc.isKnownUnitCost(150), true);
});

test('المصدر: كل قارئ لـ`layer.unitCost` بيفحص الوسم أو بيعامل الصفر كمجهول', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/lib/accounting.ts'), 'utf8');
  // نقط الاستهلاك اللي بتاخد `l.unitCost` مباشرة — كل واحدة لازم يكون جنبها فحص الوسم
  assert.match(src, /const layerUnknown = !costValueIsKnown\(layer, layer\.unitCost\)/, 'استهلاك FIFO بلا فحص وسم'); // الوسم + الصفر الصريح المعروف (هدية) عبر costValueIsKnown
  assert.match(src, /if \(!isKnownUnitCost\(l\?\.unitCost, l\?\.costUnknown, l\)\)/, 'أحداث التقييم بلا فحص وسم');
  assert.match(src, /isKnownUnitCost\(l && l\.unitCost, l && l\.costUnknown, l\)/, 'قراءة الطبقة في القيمة بلا فحص وسم');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
