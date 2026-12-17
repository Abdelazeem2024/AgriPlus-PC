/**
 * مستند أول المدة اللي **ليه طبقة** ما بيتحسبش مرتين في تقييم لحظة (tip34-أ).
 *
 * العيب المقيس (١٢ ديسمبر، مراجعة 1.7.33): `getInventoryValuationAsOf` بتدوّر على أصل المستند
 * بمفتاح `${receiptId}|${productId}` (سطر ~1580) و`${d.id}|${productId}` (سطر ~1590-1594)،
 * والطبقة بتتكتب بـ`receiptId = 'opening:' + doc.id` — فالمطابقة ما بتحصلش، والمستند بيتضاف
 * تاني كأصل. مقيس على مستند معتمد (٤٠×22.50 + ٢٥×10): القيمة ٢٣٠٠ والوحدات ١٣٠، والصح ١١٥٠ و٦٥.
 *
 * المسار موصول من Reports.tsx:303-346 عبر getPeriodValuationBasis — والحارس ده بيقيس الاتنين.
 * التشغيل: node tests/opening-valuation-asof-key.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `valasof-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { getInventoryValuationAsOf, getPeriodValuationBasis } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

const DOC = {
  id: 'D1', docNumber: 'OP-1', openingDate: '2026-11-30', status: 'approved',
  items: [
    { productId: 'P1', productName: 'صنف أ', quantity: 40, unitCost: 22.5 },
    { productId: 'P2', productName: 'صنف ب', quantity: 25, unitCost: 10 }
  ]
};
const products = [
  { id: 'P1', name: 'صنف أ', currentStock: 40 },
  { id: 'P2', name: 'صنف ب', currentStock: 25 }
];
// الطبقات زي ما applyOpeningInventoryToData بتكتبها بالحرف
const layers = [
  { id: 'L1', productId: 'P1', quantity: 40, unitCost: 22.5, receiptId: 'opening:D1', date: '2026-11-30', seq: 1 },
  { id: 'L2', productId: 'P2', quantity: 25, unitCost: 10, receiptId: 'opening:D1', date: '2026-11-30', seq: 2 }
];
const call = (openingDocs) => m.getInventoryValuationAsOf({
  layers, invoices: [], receipts: [], openingDocs, products, date: '2026-12-31', boundary: 'end'
});

test('١) مستند معتمد وليه طبقة ⇒ ١١٥٠.٠٠ و٦٥ وحدة (مش ٢٣٠٠ و١٣٠)', () => {
  const r = call([DOC]);
  assert.equal(r.value, 1150, 'القيمة: ' + r.value + ' — المستند اتحسب مرتين');
  assert.equal(r.reconstructedUnits, 65, 'الوحدات: ' + r.reconstructedUnits);
});

test('٢) مستند مالوش طبقة ⇒ لسه بيتحسب مرة واحدة (الإصلاح ما بيرميش أصل)', () => {
  const r = m.getInventoryValuationAsOf({ layers: [], invoices: [], receipts: [], openingDocs: [{ ...DOC, id: 'D2' }], products, date: '2026-12-31', boundary: 'end' });
  assert.equal(r.value, 1150, 'القيمة: ' + r.value);
  assert.equal(r.reconstructedUnits, 65, 'الوحدات: ' + r.reconstructedUnits);
});

test('٣) المسار الموصول: getPeriodValuationBasis بترجّع نفس الرقم', () => {
  const basis = m.getPeriodValuationBasis({
    layers, invoices: [], products, receipts: [], openingDocs: [DOC],
    fromDate: '2026-12-01', toDate: '2026-12-31'
  });
  assert.equal(basis.rebuilt, true);
  assert.equal(basis.opening && basis.opening.value, 1150, 'أول المدة: ' + (basis.opening && basis.opening.value));
  assert.equal(basis.closing && basis.closing.value, 1150, 'آخر المدة: ' + (basis.closing && basis.closing.value));
});

test('٤) ضابط: بلا طبقات وبلا مستندات ⇒ صفر (مش رقم مخترع)', () => {
  const r = m.getInventoryValuationAsOf({ layers: [], invoices: [], receipts: [], openingDocs: [], products, date: '2026-12-31', boundary: 'end' });
  assert.equal(r.value, 0, 'القيمة: ' + r.value);
});

console.log('\nالنتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
