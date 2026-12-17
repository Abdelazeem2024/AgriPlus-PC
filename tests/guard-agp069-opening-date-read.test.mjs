/**
 * AGP-069 (C-NEW-6 · R-131) — «تاريخ أول المدة يُقرأ من حقل غير موجود في إعادة البناء».
 *
 * مستند أول المدة مالوش حقل `date` — بيكتب `openingDate`. التقرير لقى موضعين من ثلاثة لسه بيقروا
 * `d.date`: إعادة بناء التقييم الزمني، وقيمة أول المدة داخل الفترة. النتيجة: مستند أول مدة بتاريخ
 * فبراير كان داخل في تقييم آخر يناير (تاريخ فاضي = في كل الفترات)، وقيمته داخل فبراير كانت صفر.
 *
 * الحارس بيقيس الدالتين الحقيقيتين اللي الورق والشاشة بيقروا منهما.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `agp069-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const products = [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 10, salePrice: 20, minStock: 0, currentStock: 50 }];
const docOn = (openingDate) => ({
  id: 'od1', number: 'OP-1', status: 'approved', openingDate,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 50, unitCost: 10, total: 500, unit: 'عبوة' }]
});
const valuation = (openingDate, date) => m.getInventoryValuationAsOf({
  openingDocs: [docOn(openingDate)], products, layers: [], invoices: [], receipts: [], returns: [], repReturns: [],
  date, boundary: 'end'
});

test('تقييم آخر يناير مايشملش أول مدة فبراير', () => {
  const jan = valuation('2026-02-10', '2026-01-31');
  assert.equal(jan.value, 0, 'أول مدة فبراير دخلت في تقييم يناير: ' + jan.value);
});

test('تقييم آخر فبراير بيشمله (٥٠ × ١٠ = ٥٠٠)', () => {
  const feb = valuation('2026-02-10', '2026-02-28');
  assert.equal(feb.value, 500, 'أول مدة فبراير مش داخلة في تقييم فبراير: ' + feb.value);
});

test('قيمة أول المدة داخل فترة فبراير = ٥٠٠ (مش صفر)', () => {
  const inPeriod = m.getOpeningDocsValueInPeriod([docOn('2026-02-10')], '2026-02-01', '2026-02-28');
  assert.equal(inPeriod.value, 500, 'قيمة أول المدة داخل الفترة غلط: ' + JSON.stringify(inPeriod));
  assert.equal(inPeriod.docs, 1, 'عدد المستندات غلط: ' + inPeriod.docs);
});

test('تحكّم إيجابي: مستند أول مدة بتاريخ يناير داخل في يناير', () => {
  const jan = valuation('2026-01-05', '2026-01-31');
  assert.equal(jan.value, 500, 'أول مدة يناير مش داخلة في يناير: ' + jan.value);
  const inJan = m.getOpeningDocsValueInPeriod([docOn('2026-01-05')], '2026-01-01', '2026-01-31');
  assert.equal(inJan.value, 500, 'قيمة أول المدة في يناير غلط: ' + JSON.stringify(inJan));
});

test('مستند أول مدة بلا تاريخ خالص مايتحسبش في فترة معروفة', () => {
  const inPeriod = m.getOpeningDocsValueInPeriod([{ ...docOn(''), openingDate: '' }], '2026-02-01', '2026-02-28');
  assert.equal(inPeriod.value, 0, 'مستند بلا تاريخ اتحسب في فترة: ' + JSON.stringify(inPeriod));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
