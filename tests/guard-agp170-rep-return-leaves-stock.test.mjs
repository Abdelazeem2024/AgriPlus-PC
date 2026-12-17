/**
 * AGP-170 (قياس المشرف، ١٥ ديسمبر ١١:٢٦): مرتجع المندوب **بيخرج** من المخزون
 * (`AppContext.tsx` بينقّص `currentStock` ويكتب حركة `return_out`)، فمكانه في المعادلة
 * الرباعية بالسالب زي تكلفة المبيعات. كان بيتجمع بالموجب، فمحل أول المدة فيه ١٠×١٠٠
 * ومرتجع مندوب ٢×١٠٠ (المخزون بقى ٨×١٠٠) كان بيطبع «فرق = ٤٠٠» وهو مش عارف السبب،
 * والسبب ٢× قيمة المرتجع + إن الورق بيقول «دخل المخزون».
 *
 * الحارس بيدخل من نفس الدالة اللي الشاشة بتقرا بيها القيمة (`getRepresentativeReturnValue`)
 * وبيقرا الورق اللي بيتطبع فعلاً (`buildCostSheet`) — مش بيحسب رقم بنفسه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = path.join(HERE, 'node_modules', '.tmp', `agp170-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(tmp), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: `export { getRepresentativeReturnValue, getInventoryValuation } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent',
  nodePaths: [path.join(HERE, 'node_modules')]
});
const A = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const products = [{ id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 100, salePrice: 150 }];
// مرتجع المندوب زي ما المستودع بيكتبه: كمية + سعر الوحدة (تكلفتها) والإجمالي المخزَّن
const repReturn = { id: 'RR1', number: 'RR-1', date: '2026-12-05', representativeId: 'rep1', representativeName: 'مندوب ١', totalValue: 200, items: [{ productId: 'p1', productName: 'سكر', quantity: 2, unitPrice: 100 }] };

// القيمة اللي الشاشة بتحسبها بنفسها — مش رقم مكتوب في الحارس
const repValue = A.getRepresentativeReturnValue(repReturn, products);

const sheet = (extra) => A.buildCostSheet({
  fromDate: '', toDate: '',
  costOfSales: 0,
  valuation: A.getInventoryValuation([{ id: 'L1', productId: 'p1', quantity: 8, unitCost: 100, date: '2026-12-01' }]),
  openingStock: { value: 1000, lines: 1, unknownLines: 0 },
  unknownSaleLines: { count: 0, names: [], value: 0 },
  purchases: { value: 0, receipts: 0, unknownReceipts: 0, unknownNames: [] },
  repReturnsToStock: { value: repValue, count: 1, unknownCount: 0 },
  ...extra
});

test('القيمة المقروءة من دالة الشاشة = ٢٠٠ (٢×١٠٠)', () => {
  assert.equal(repValue, 200);
});

test('أول المدة ١٠٠٠ − مرتجع مندوب ٢٠٠ = مخزون ٨٠٠ ⇒ مفيش «فرق» مطبوع', () => {
  const s = sheet();
  const diff = s.rows.find(r => String(r[0]).includes('فرق المعادلة'));
  assert.equal(diff, undefined, 'الورق طبع فرق على محل مقفول: ' + JSON.stringify(diff));
});

test('نفس المحل + تكلفة مبيعات ٥٠ ⇒ الفرق −٥٠ (بالسالب، مش +١٥٠)', () => {
  const s = sheet({ costOfSales: 50 });
  const diff = s.rows.find(r => String(r[0]).includes('فرق المعادلة'));
  assert.ok(diff, 'الفرق مش مطبوع');
  // formatMoney بتحط علامة اتجاه (U+200E) قبل السالب عشان الطباعة العربية
  const printed = String(diff[1]).replace(/[\u200e\u200f]/g, '');
  assert.equal(printed, '-50.00 ج.م', 'الفرق مطبوع بعلامة غلط: ' + printed);
});

test('السبب المطبوع بيقول إن المرتجع خرج من المخزون، مش دخل', () => {
  const s = sheet({ costOfSales: 50 });
  const line = s.scope.find(l => l.includes('المعادلة الرباعية') && l.includes('فرق قائم'));
  assert.ok(line, 'سطر الفرق مش مسمّى في نطاق الورقة');
  assert.ok(line.includes('خرج من المخزون'), 'السبب مش بيقول «خرج من المخزون»: ' + line);
  assert.ok(!line.includes('دخل المخزون'), 'السبب لسه بيقول «دخل المخزون»: ' + line);
  assert.ok(line.includes('− مرتجعات مندوبين'), 'صيغة المعادلة لسه بتجمع المرتجع: ' + line);
});

if (failed > 0) process.exitCode = 1;
