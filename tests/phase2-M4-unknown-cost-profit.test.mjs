/**
 * المرحلة 2 — M-4: البيع بتكلفة غير معروفة لا يُعرض ربحاً كاملاً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-m4-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/accounting.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const mod = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch {}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const product = (id, price) => ({ id, name: 'صنف ' + id, category: 'insecticide', purchasePrice: price, salePrice: 100, minStock: 0, currentStock: 5, notes: '', createdAt: DAY, updatedAt: DAY });
const inv = (id, productId, costAtSale, total) => ({
  id, number: 'INV-' + id, customerId: 'c1', customerName: 'عميل', date: DAY, notes: '',
  items: [{ productId, productName: 'صنف ' + productId, quantity: 1, unitPrice: total, total, ...(costAtSale === undefined ? {} : { costAtSale }) }],
  subtotal: total, discount: 0, total, createdAt: DAY, updatedAt: DAY
});

console.log('\n=== M-4: تكلفة غير معروفة ===\n');

await test('بند بلا تكلفة وصنف بلا سعر شراء: يُعدّ غير معروف ولا يُحسب ربحه كاملاً', async () => {
  const products = [product('p1', 0)];
  const res = mod.getProfitSummary([inv('i1', 'p1', undefined, 100)], [], products);
  assert.equal(res.unknownCostLines, 1, 'لم يُعدّ البند: ' + JSON.stringify(res));
  assert.equal(res.unknownCostSales, 100, 'قيمة المبيعات غير المعروفة ' + res.unknownCostSales);
});

await test('بند بتكلفة معروفة لا يُعدّ غير معروف', async () => {
  const products = [product('p1', 60)];
  const res = mod.getProfitSummary([inv('i1', 'p1', 60, 100)], [], products);
  assert.equal(res.unknownCostLines, 0, JSON.stringify(res));
  assert.equal(res.netProfit, 40, 'الربح ' + res.netProfit);
  assert.equal(res.knownNetProfit, 40, 'الربح المعروف ' + res.knownNetProfit);
});

await test('costAtSale صفر وصنف بلا سعر شراء: يُعدّ غير معروف لا ربحاً كاملاً', async () => {
  const products = [product('p1', 0)];
  const res = mod.getProfitSummary([inv('i1', 'p1', 0, 100)], [], products);
  // لا costAtSale موجب ولا سعر شراء: يُعدّ غير معروف، وهذا مقصود — صفر مخزَّن لا يعني «بلا تكلفة»
  assert.equal(res.unknownCostLines, 1, JSON.stringify(res));
  assert.equal(res.knownNetProfit, 0, 'الربح المعروف ' + res.knownNetProfit);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
