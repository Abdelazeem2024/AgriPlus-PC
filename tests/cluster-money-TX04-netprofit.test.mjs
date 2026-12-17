/**
 * حارس عنقود الفلوس — مفيش حقل اسمه «ربح» بيرجّع ربحاً وهمياً (TX-04).
 *
 * العيب المقيس (دفعة القياس ٢٢): `getProfitSummary` كانت بترجّع
 *   sales 350 · cost 100 · **netProfit 250** · knownNetProfit 50 · unknownCostLines 1 · unknownCostSales 200
 * لفواتير: سليمة 150 (تكلفتها 100) + فاتورة بندها مجهول التكلفة 200. الصفحة كانت سليمة (بتختار
 * `knownNetProfit` لما فيه استبعاد)، لكن أي مستهلك جديد لـ`netProfit` كان هيوري +200 مش موجودين.
 *
 * القرار: `netProfit` = الربح المؤكد، و`netProfitIncludingUnknown` = المعادلة الخام باسمها.
 *
 * التشغيل: node tests/cluster-money-TX04-netprofit.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `tx04-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const acc = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const DAY = '2026-12-10';
const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const line = (price, cost, extra = {}) => ({ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: price, total: price, costAtSale: cost, ...extra });
const inv = (id, total, items) => ({ id, number: 'INV-' + id, customerId: 'c1', customerName: 'أحمد', date: DAY, subtotal: total, discount: 0, total, paidAmount: 0, notes: '', items });

// السيناريو المقيس: سليمة 150 (تكلفة 100) + مجهولة التكلفة 200
function fixture() {
  return {
    invoices: [inv('1', 150, [line(150, 100)]), inv('2', 200, [line(200, 0, { costUnknown: true })])],
    returns: [],
    products: [product]
  };
}

console.log('\n=== عنقود الفلوس: مفيش ربح وهمي تحت اسم «ربح» (TX-04) ===\n');

test('netProfit = الربح المؤكد (50)، والمعادلة الخام في حقل باسمها (250)', () => {
  const f = fixture();
  const s = acc.getProfitSummary(f.invoices, f.returns, f.products);
  console.log(`      sales ${s.sales} · cost ${s.cost} · netProfit ${s.netProfit} · knownNetProfit ${s.knownNetProfit} · netProfitIncludingUnknown ${s.netProfitIncludingUnknown}`);
  console.log(`      unknownCostLines ${s.unknownCostLines} · unknownCostSales ${s.unknownCostSales}`);
  assert.equal(s.sales, 350);
  assert.equal(s.cost, 100);
  assert.equal(s.unknownCostLines, 1);
  assert.equal(s.unknownCostSales, 200);
  assert.equal(s.netProfit, 50, 'netProfit لسه بيرجّع ربح وهمي');
  assert.equal(s.knownNetProfit, 50);
  assert.equal(s.netProfitIncludingUnknown, 250, 'المعادلة الخام لازم تفضل متاحة باسمها');
});

test('ضابط: كله معروف ⇒ الحقلان متساويان (مافيش فرق مصطنع)', () => {
  const s = acc.getProfitSummary([inv('1', 150, [line(150, 100)])], [], [product]);
  assert.equal(s.netProfit, 50);
  assert.equal(s.netProfitIncludingUnknown, 50);
});

test('ضابط: التقدير (M-75) برضه خارج netProfit — مفيش رجوع من الباب التاني', () => {
  const estimated = inv('3', 400, [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 400, total: 400, costAtSale: 100, costEstimated: true }]);
  const s = acc.getProfitSummary([estimated], [], [product]);
  console.log(`      تقدير: netProfit ${s.netProfit} · خام ${s.netProfitIncludingUnknown} · بند مقدَّر ${s.estimatedCostLines}`);
  assert.equal(s.estimatedCostLines, 1);
  assert.equal(s.netProfit, 0, 'التقدير رجع للربح المؤكد');
  assert.equal(s.netProfitIncludingUnknown, 300);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
