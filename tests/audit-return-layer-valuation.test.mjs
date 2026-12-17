/**
 * تدقيق مستقل (١.٧.٣٤) — تقييم آخر الفترة لازم يعدّ المرتجع اللي رجع للمخزون حتى لو مفيش طبقة له.
 *
 * العيب المقيس: البرنامج بيكتب طبقة `ret-<id>` مع كل مرتجع، بس استعادة نسخة قديمة أو استيراد
 * JSON بدون جدول الطبقات بيسيب مرتجعاً بلا طبقة. `getInventoryValuationAsOf` كان بيبني الأصل من
 * الطبقات ومستندات الاستلام/أول المدة والمبيعات فقط — المرتجع بيتجاهل، فالتقييم بيطلع ناقصاً
 * بقيمته (مقاس: ١٨٠٠ بدل ١٩٠٠ على مرتجع ١٠٠)، ومعادلة ورقة التكلفة بتفتح بفرق مالوش سبب مسمّى.
 *
 * الحارس بيقيس الحالتين: الطبقة موجودة (مايتعدّش مرتين) والطبقة غايبة (يتعدّ بالمرة الصح).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(ROOT, 'node_modules', '.tmp', `ret-layer-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const L = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const products = [{ id: 'p1', name: 'مانكوزيب', currentStock: 17, purchasePrice: 120 }];
const baseLayers = [
  { id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'opening:doc1', date: '2026-11-01' },
  { id: 'L2', productId: 'p1', quantity: 10, unitCost: 120, receiptId: 'r1', date: '2026-11-15' }
];
const invoices = [{
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أ', date: '2026-11-20',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 4, unitPrice: 200, total: 800, costAtSale: 100 }],
  subtotal: 800, discount: 0, total: 800, createdAt: '', updatedAt: ''
}];
const receipts = [{ id: 'r1', representativeId: 'rep1', representativeName: 'م', date: '2026-11-15', items: [{ productId: 'p1', quantity: 10, unitCost: 120 }], totalValue: 1200 }];
const openingDocs = [{ id: 'doc1', docNumber: 'OP-1', date: '2026-11-01', status: 'approved', items: [{ productId: 'p1', quantity: 10, unitCost: 100 }] }];
const returns = [{
  id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'أ', date: '2026-11-25',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 }],
  total: 200, totalCost: 100, refundAmount: 0, createdAt: ''
}];
const restoredLayer = { id: 'L3', productId: 'p1', quantity: 1, unitCost: 100, receiptId: 'ret-ret1', date: '2026-11-25' };

const closing = (layers, rets) => L.getInventoryValuationAsOf({
  layers, invoices, products, receipts, openingDocs, returns: rets, date: '2026-11-30', boundary: 'end'
});

let passed = 0, failed = 0;
const check = (name, actual, expected) => {
  try { assert.equal(actual, expected, `${name}: متوقع ${expected} — مقيس ${actual}`); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', e.message); failed++; }
};

// أ) الطبقة موجودة (الحالة العادية): ٧×١٠٠ + ١٠×١٢٠ = ١٩٠٠ — وما يتعدّش مرتين
check('طبقة المرتجع موجودة: التقييم ١٩٠٠', closing([...baseLayers, restoredLayer], returns).value, 1900);

// ب) الطبقة غايبة (استعادة/استيراد قديم): لازم يفضل ١٩٠٠ كمان
check('مرتجع بلا طبقة: التقييم ١٩٠٠', closing(baseLayers, returns).value, 1900);

// ج) مرتجع بتكلفة غير معروفة وبلا طبقة: كمية تتعدّ، قيمة ما تتخترعش
const unknownCostReturn = [{ ...returns[0], items: [{ ...returns[0].items[0], costAtSale: 0, costUnknown: true }], totalCost: 0 }];
const v = closing(baseLayers, unknownCostReturn);
check('مرتجع مجهول التكلفة بلا طبقة: القيمة ١٨٠٠ والطبقة المجهولة ١', `${v.value}/${v.unknownLayers}`, '1800/1');

// د) معادلة الورقة: أول + مشتريات + أول المدة + مرتجع = آخر + تكلفة المبيعات
const basis = L.getPeriodValuationBasis({ layers: baseLayers, invoices, products, receipts, openingDocs, returns, fromDate: '2026-11-01', toDate: '2026-11-30' });
const purchases = L.getPurchasesSummary(receipts, products).value;
const openInPeriod = L.getOpeningDocsValueInPeriod(openingDocs, '2026-11-01', '2026-11-30').value;
const retCost = L.getReturnCost(returns[0], products).cost;
const diff = (basis.opening.value + purchases + openInPeriod + retCost) - (basis.closing.value + basis.closing.fifoCostOfSales);
check('المعادلة بتقفل على صفر بمرتجع بلا طبقة', Math.round(diff * 100) / 100, 0);

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
