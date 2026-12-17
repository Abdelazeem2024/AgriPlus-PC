/**
 * AGP-070 (مقاس المشرف ١١:٢٢ · ١٧ ديسمبر) — «استبعاد الطبقة المستقبلية من التقييم بلا تسمية وبلا اتساق».
 *
 * العيب المقيس: طبقة بتاريخ مستقبلي (بضاعة لسه ما وصلتش) كانت بتتشال من تقييم النهارده —
 * وده صح — بس **بصامت**: لا عدّاد ولا قيمة ولا اسم على الورق، فالورق يقول «تقييم المخزون: لا
 * طبقات مستبعدة» والتقييم ناقص بلا سبب مكتوب، بينما الطبقة المجهولة بتتسمّى. الاستبعاد اللي
 * ما بيتقالش بيبان زي الاكتمال.
 *
 * الحارس بيمشي على الدالتين الحقيقيتين: `getInventoryValuation` (الرقم) و`buildCostSheet`
 * (الورق اللي بيتطبع). القاعدة: المستبعد بيتعدّ ويتسمّى بالعدد والقيمة والصنف.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const out = path.join(ROOT, 'node_modules', '.tmp', `agp070-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: `export { getInventoryValuation } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.join(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  nodePaths: [path.join(ROOT, 'node_modules')]
});
const m = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const today = new Date();
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const past = new Date(today.getTime() - 5 * 86400000);
const future = new Date(today.getTime() + 5 * 86400000);

const products = [{ id: 'p1', name: 'مانكوزيب', currentStock: 10 }, { id: 'p2', name: 'أميدا', currentStock: 5 }];
const layers = [
  { id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, date: iso(past) },
  { id: 'l2', productId: 'p2', quantity: 5, unitCost: 100, date: iso(future) }
];

const v = m.getInventoryValuation(layers, products);

test('١) الطبقة المستقبلية مش في تقييم النهارده', () => {
  assert.equal(v.value, 1000, 'التقييم دخل فيه مخزون لسه ما وصلش: ' + v.value);
});

test('٢) ومعدودة ومسمّاة بالعدد والقيمة', () => {
  assert.equal(v.futureDatedLayers, 1, 'الطبقة المستقبلية مش معدودة');
  assert.equal(v.futureDatedValue, 500, 'قيمة المستبعد غلط: ' + v.futureDatedValue);
  assert.deepEqual(v.futureDatedProductIds, ['p2'], 'الصنف المستبعد مش مسمّى');
  assert.deepEqual(v.futureDatedProductNames, ['أميدا'], 'اسم الصنف المستبعد مش مسمّى');
});

test('٣) والورق بيقول الاستبعاد بالعدد والقيمة والصنف (مش «لا طبقات مستبعدة»)', () => {
  const sheet = m.buildCostSheet({
    fromDate: '', toDate: '',
    costOfSales: 0,
    valuation: v,
    openingStock: { value: 1000, lines: 1, unknownLines: 0 },
    unknownSaleLines: { count: 0, names: [], value: 0 },
    purchases: { value: 0, receipts: 0, unknownReceipts: 0, unknownNames: [] },
    repReturnsToStock: { value: 0, count: 0, unknownCount: 0 }
  });
  const line = (sheet.scope || []).find((l) => l.includes('مستقبلي'));
  assert.ok(line, 'الورق مش بيسمّي الطبقة المستقبلية خالص — سطور النطاق: ' + JSON.stringify((sheet.scope || []).slice(0, 6)));
  // العدد ممكن يتكتب بالعربي الفصيح («طبقة واحدة» / «طبقتان») زي باقي سطور الورقة — مش رقم صريح بس.
  assert.match(line, /(طبقة واحدة|طبقتان|\d+ طبقة)/, 'العدد مش مذكور: ' + line);
  assert.match(line, /500/, 'القيمة مش مذكورة: ' + line);
  assert.match(line, /أميدا/, 'الصنف مش مسمّى: ' + line);
});

test('٤) تحكّم إيجابي: بلا طبقات مستقبلية مفيش سطر استبعاد كدّاب', () => {
  const onlyPast = m.getInventoryValuation([layers[0]], products);
  assert.equal(onlyPast.futureDatedLayers, 0);
  const sheet = m.buildCostSheet({
    fromDate: '', toDate: '',
    costOfSales: 0,
    valuation: onlyPast,
    openingStock: { value: 1000, lines: 1, unknownLines: 0 },
    unknownSaleLines: { count: 0, names: [], value: 0 },
    purchases: { value: 0, receipts: 0, unknownReceipts: 0, unknownNames: [] },
    repReturnsToStock: { value: 0, count: 0, unknownCount: 0 }
  });
  assert.equal((sheet.scope || []).some((l) => l.includes('مستقبلي')), false, 'الورق طبع استبعاد مش موجود');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
