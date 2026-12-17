/**
 * tip25 (بند E) — رصيد الصنف وكميات طبقاته مصدران لنفس الحقيقة، والفرق يُقاس ويُسمّى على الأسطح الثلاثة.
 *
 * قبل التغيير: getStockLayerDrift موجودة بلا أي مستدعٍ، وشاشة الأصناف والتقارير وورقة التكلفة
 * تعرض رصيداً من `currentStock` وتقييماً من الطبقات بلا أن تقول إن بينهما فرقاً. المدقّق قاس ذلك
 * على 3115e47b: سكر 10 مقابل مجموع طبقات 0، والورقة تقول «لا طبقات مستبعدة» بلا ذكر الـ10.
 *
 * بعد: Reports يعرض data-integrity-finding="stock-vs-layers" بأسماء الأصناف، وProducts يعلّم الصنف
 * نفسه، وbuildCostSheet يطبع سطر الفرق وجملة نطاق تقول إن الفرق موجود أو تنفي وجوده بالكلام.
 *
 * ما يقيسه هذا الملف: الحساب (drift) والورقة (rows/scope) ووصلها في الشاشتين. ما لا يقيسه: بكسل الشاشة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `tip25drift-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { getStockLayerDrift } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.join(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const products = [
  { id: 'p1', name: 'سكر', currentStock: 10 },
  { id: 'p2', name: 'مبيد', currentStock: 5 }
];
const layers = [{ productId: 'p2', quantity: 5, unitCost: 100 }];
const baseSheet = {
  costOfSales: 200,
  valuation: { value: 500, unknownLayers: 0, layers: 1 },
  openingStock: { value: 0, units: 0, lines: 0, heldByRepsValue: 0, unknownLines: 0 },
  unknownSaleLines: { count: 0, names: [] }
};

test('الفرق يُقاس صنفاً صنفاً: سكر 10 مقابل 0 طبقة، ومبيد مطابق', () => {
  const drift = m.getStockLayerDrift(products, layers);
  assert.equal(drift.products, 1, 'عدد الأصناف ذات الفرق غلط: ' + drift.products);
  assert.equal(drift.totalDifference, 10, 'الفرق الإجمالي غلط: ' + drift.totalDifference);
  assert.deepEqual(drift.rows.map(r => [r.name, r.currentStock, r.layerQuantity, r.difference]), [['سكر', 10, 0, 10]]);
});

test('الورقة تطبع سطر الفرق وتسمّيه في النطاق', () => {
  const drift = m.getStockLayerDrift(products, layers);
  const sheet = m.buildCostSheet({ ...baseSheet, stockDrift: drift });
  const row = sheet.rows.find(r => String(r[0]).includes('فرق الرصيد'));
  assert.ok(row, 'مفيش سطر فرق في الورقة: ' + JSON.stringify(sheet.rows));
  assert.equal(row[1], '10.00 ج.م', 'قيمة سطر الفرق غلط: ' + row[1]);
  const scope = sheet.scope.join(' | ');
  assert.match(scope, /مطابقة الرصيد مع الطبقات: صنف واحد/, 'جملة النطاق مش بتقول عدد الأصناف: ' + scope);
  assert.match(scope, /بفرق إجمالي 10\.00/, 'جملة النطاق مش بتقول الفرق: ' + scope);
  assert.match(scope, /سكر/, 'جملة النطاق مش بتسمّي الصنف: ' + scope);
});

test('ضابط: بلا فرق الورقة تقول ذلك بالكلام ولا تطبع سطر فرق', () => {
  const drift = m.getStockLayerDrift([products[1]], layers);
  const sheet = m.buildCostSheet({ ...baseSheet, stockDrift: drift });
  assert.equal(drift.products, 0, 'ضابط: مفيش فرق في التركيبة المطابقة');
  assert.ok(!sheet.rows.some(r => String(r[0]).includes('فرق الرصيد')), 'الورقة طبعت سطر فرق بلا فرق');
  assert.match(sheet.scope.join(' | '), /كل صنف رصيده يطابق مجموع كميات طبقاته/, 'الورقة سكتت بدل ما تقول إن كل شيء مطابق');
});

test('الأسطح موصولة: Reports يعرض finding ويمرّر stockDrift، وProducts يعلّم الصنف', () => {
  // فحص وصل على مستوى المصدر — أضعف من قياس بكسل الشاشة، ومذكور كذلك في التقرير.
  const reports = fs.readFileSync(path.join(ROOT, 'src/pages/Reports.tsx'), 'utf8');
  assert.match(reports, /data-integrity-finding="stock-vs-layers"/, 'Reports مفيهوش finding الرصيد مقابل الطبقات');
  assert.match(reports, /getStockLayerDrift\(data\.products/, 'Reports مش بيحسب الفرق');
  assert.match(reports, /unknownSaleLines, stockDrift/, 'Reports مش بيمرّر الفرق للورقة');
  const productsPage = fs.readFileSync(path.join(ROOT, 'src/pages/Products.tsx'), 'utf8');
  assert.match(productsPage, /data-integrity-finding="stock-vs-layers"/, 'Products مفيهوش البانر');
  assert.match(productsPage, /data-stock-drift="1"/, 'Products مش بيعلّم الصنف نفسه');
});

test('طبقة صنف اتمسح: تُعدّ وتُسمّى بدل ما تختفي من المطابقة (D3)', () => {
  // مبيد مطابق تماماً + طبقة لصنف p9 غير موجود في الأصناف بكمية 4.
  const prods = [{ id: 'p2', name: 'مبيد', currentStock: 5 }];
  const lays = [{ productId: 'p2', quantity: 5, unitCost: 100 }, { productId: 'p9', quantity: 4, unitCost: 100 }];
  const drift = m.getStockLayerDrift(prods, lays);
  assert.equal(drift.products, 0, 'ضابط: الأصناف الموجودة مطابقة');
  assert.equal((drift.orphanLayers || []).length, 1, 'طبقة الصنف الممسوح مش معدودة: ' + JSON.stringify(drift.orphanLayers));
  assert.equal(drift.orphanLayers[0].productId, 'p9', 'الطبقة الممسوحة مش مسمّاة: ' + JSON.stringify(drift.orphanLayers));
  assert.equal(drift.orphanQuantity, 4, 'كمية الطبقة الممسوحة غلط: ' + drift.orphanQuantity);
});

test('الورقة تسمّي طبقات الأصناف الممسوحة في النطاق والجدول', () => {
  const prods = [{ id: 'p2', name: 'مبيد', currentStock: 5 }];
  const lays = [{ productId: 'p2', quantity: 5, unitCost: 100 }, { productId: 'p9', quantity: 4, unitCost: 100 }];
  const drift = m.getStockLayerDrift(prods, lays);
  const sheet = m.buildCostSheet({ ...baseSheet, stockDrift: drift });
  const scope = sheet.scope.join(' | ');
  assert.match(scope, /1 طبقة لصنف غير موجود/, 'جملة النطاق مش بتسمّي طبقات الأصناف الممسوحة: ' + scope);
  assert.ok(sheet.rows.some(r => String(r[0]).includes('طبقات لأصناف غير موجودة')), 'مفيش سطر في الجدول: ' + JSON.stringify(sheet.rows));
});

test('ضابط: بلا طبقات يتيمة — لا سطر ولا جملة', () => {
  const drift = m.getStockLayerDrift([{ id: 'p2', name: 'مبيد', currentStock: 5 }], [{ productId: 'p2', quantity: 5, unitCost: 100 }]);
  const sheet = m.buildCostSheet({ ...baseSheet, stockDrift: drift });
  assert.equal((drift.orphanLayers || []).length, 0, 'طبقات يتيمة في تركيبة سليمة');
  assert.ok(!sheet.rows.some(r => String(r[0]).includes('طبقات لأصناف غير موجودة')), 'الورقة طلّعت سطر يتيم بلا سبب');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
