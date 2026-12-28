/**
 * tip30-٣ (حكم المالك، 10 ديسمبر): الورق يطبع فواتير الفترة بس.
 *
 * خط الأساس المقيس على cc9dd942: ورقة ديسمبر عنوانها «الفترة: 2026-12-01 إلى 2026-12-31»
 * وجواها تكلفة ١٠٠٠٫٠٠ — ديسمبر وحدها ٥٠٠٫٠٠. السبب: Reports كانت بتمرّر
 * getProfitSummary على كل data.invoices لبناء الورقة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = path.join(ROOT, `.tip30paper-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { getProfitSummary } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const A = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const product = { id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 100, salePrice: 150 };
const line = (o) => ({ productId: 'p1', productName: 'سكر', quantity: 1, price: 0, total: 0, ...o });
const nov = { id: 'a', number: 'INV-N', customerId: 'c1', customerName: 'عميل', total: 1000, date: '2026-11-20', items: [line({ costAtSale: 500, price: 1000, total: 1000 })] };
const dec = { id: 'b', number: 'INV-D', customerId: 'c1', customerName: 'عميل', total: 2000, date: '2026-12-05', items: [line({ costAtSale: 500, price: 2000, total: 2000 })] };

function sheetOf(invoices, fromDate, toDate) {
  const s = A.getProfitSummary(invoices, [], [product]);
  return A.buildCostSheet({
    fromDate, toDate, costOfSales: Number(s.cost || 0),
    valuation: { value: 0, unknownLayers: 0, layers: 0, unknownLayerProductIds: [] },
    openingStock: { value: 0, units: 0, lines: 0, heldByRepsValue: 0, heldByRepsUnits: 0, inStoreValue: 0, unknownLines: 0 },
    unknownSaleLines: { count: 0, names: [], value: 0 }
  });
}

test('ورقة ديسمبر بتحمل تكلفة ديسمبر (٥٠٠٫٠٠) مش كل الفترة (١٠٠٠٫٠٠)', () => {
  const decOnly = [nov, dec].filter(i => i.date >= '2026-12-01' && i.date <= '2026-12-31');
  const sheet = sheetOf(decOnly, '2026-12-01', '2026-12-31');
  const row = sheet.rows.find(r => String(r[0]).includes('تكلفة المبيعات'));
  assert.equal(row[1], '500.00 ج.م', 'صف الورقة: ' + JSON.stringify(row));
  assert.equal(sheet.scope[0], 'الفترة: 2026-12-01 إلى 2026-12-31');
});

test('ضابط: بلا فلتر الورقة بتحمل كل الفترة والتسمية تقول ذلك', () => {
  const sheet = sheetOf([nov, dec], '', '');
  const row = sheet.rows.find(r => String(r[0]).includes('تكلفة المبيعات'));
  assert.equal(row[1], '1,000.00 ج.م');
  assert.equal(sheet.scope[0], 'الفترة: كل الفترة المسجّلة');
});

test('الربط: صفحة التقارير بتبني الورقة من ملخص الفترة المفلترة', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Reports.tsx'), 'utf8');
  // ١٤ ديسمبر: قايمة الفترة بقت `livePeriodReturns` (نفس الفلتر، ناقص المرتجعات الملغية) — نفس المعنى
  assert.match(src, /getProfitSummary\(filteredInvoices, (?:livePeriodReturns|filteredReturns), data\.products, periodExpenses\.total\)/);
  assert.match(src, /costOfSales: Number\(periodProfitSummary\.cost \|\| 0\)/);
  // نفس الفلتر = نفس الرقم: سطر الشاشة بيقرأ من نفس مصدر الورقة، مش من ملخص كل الفترة
  assert.doesNotMatch(src, /Number\(profitSummary\.cost \|\| 0\)/, 'سطر الشاشة لسه بيقرأ ملخص كل الفترة');
  assert.match(src, /تكلفة المبيعات: <span className="font-mono" dir="ltr">\{\(profitVisible \? formatCurrency\(Number\(periodProfitSummary\.cost \|\| 0\), currency\) : 'مقفول'\)\}/);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
