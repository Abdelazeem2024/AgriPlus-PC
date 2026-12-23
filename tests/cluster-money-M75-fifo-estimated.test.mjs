/**
 * حارس عنقود الفلوس — التكلفة المقدَّرة في البيع (M-75).
 *
 * العيب (تقرير ١٢ ديسمبر): «لو الكمية المطلوبة للبيع أكبر من الطبقات الموجودة، الجزء الناقص
 * بيتقيّم بسعر الشراء الحالي، والربح بيطلع غلط». المتبقي: «البيع اليوم لسه بيتقيّم بسعر الشراء
 * الحالي» — أي أن التقدير بيدخل **الربح المؤكد** كأنه تكلفة اتقاست.
 *
 * الإصلاح المتفق عليه في الشجرة نفسها (§١٩: `costEstimated`): الرقم بيفضل على السطر (مافيش
 * استبدال رقم بصفر — قاعدة المالك)، وبيتوسم «مقدَّر»، وبيخرج من **الربح المؤكد**، وبيتسمّى.
 *
 * الحارس بيقيس الأرقام على سيناريو واحد: ٨ وحدات بسعر ١٥٠، عندنا ٥ طبقات بـ١٠٠ فقط.
 *   قبل M-75: الربح المؤكد 400.00 (تقدير مقروء كأنه مقاس).
 *   1.7.49 (A1): السطر بيتقسم بأجزائه — ٥ معروف ربحها المؤكد 250.00
 *   (٥×٥٠) يفضل، والتقدير ١ بند بمبيعات 450.00 (٣×١٥٠) وتكلفة مقدَّرة
 *   300.00 (٣×١٠٠) وحده برّه المؤكد. التوقع القديم (مؤكد 0 · تقدير
 *   1,200/800) كان بيقيس حكم السطر كله اللي A1 صلّحه.
 *
 * التشغيل: node tests/cluster-money-M75-fifo-estimated.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `cluster-m75-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const acc = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const today = (() => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();
const DAY = '2026-12-01';
const product = {
  id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 5, category: 'insecticide',
  notes: '', createdAt: DAY, updatedAt: DAY
};
const layer = { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: DAY, seq: 1, createdAt: DAY };
const customer = { id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY };

function initialData() {
  return {
    customers: [customer], representatives: [], products: [{ ...product }], invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [{ ...layer }], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], trialStart: DAY,
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' }
  };
}
const saleOf = (qty, date) => ({
  customerId: 'c1', customerName: 'أحمد', date, notes: '', discount: 0, paidAmount: 0,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: qty, unitPrice: 150, total: qty * 150 }]
});

console.log('\n=== عنقود الفلوس: التكلفة المقدَّرة في البيع (M-75) ===\n');

test('consumeFifoLayers: نقص بكمية + وقت البيع ⇒ costEstimated، والرقم بيفضل (مش صفر)', () => {
  const r = acc.consumeFifoLayers([{ ...layer }], 'p1', 8, 100, { atSaleTime: true });
  console.log(`      متوسط التكلفة ${r.averageCost} · مجهول؟ ${r.costUnknown} · مقدَّر؟ ${r.costEstimated} · نقص ${r.shortfall}`);
  assert.equal(r.averageCost, 100, 'المتوسط (٥×١٠٠ + ٣×١٠٠) ÷ ٨');
  assert.equal(r.costUnknown, false);
  assert.equal(r.costEstimated, true, 'النقص ما اتوسمش تقديراً — بيتقرا تكلفة مقاسة');
  assert.equal(r.shortfall, 3);
});

test('ضابط: بيع قديم (بلا atSaleTime) ⇒ مجهول لا مقدَّر', () => {
  const r = acc.consumeFifoLayers([{ ...layer }], 'p1', 8, 100, {});
  assert.equal(r.costUnknown, true);
  assert.equal(r.costEstimated, false);
  assert.equal(r.averageCost, 0);
});

test('البيع اليوم: السطر بيتوسم مقدَّراً، والرقم على السطر ما اتمسحش', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  const ok = await h.ctx().addInvoice(saleOf(8, today), 0);
  await h.settle(40);
  assert.equal(ok, true, 'البيع ما اتحفظش: ' + h.alerts.join(' | '));
  const line = h.ctx().data.invoices[0].items[0];
  console.log(`      costAtSale ${line.costAtSale} · costEstimated ${line.costEstimated === true} · costUnknown ${line.costUnknown === true} · stockShortfall ${line.stockShortfall}`);
  assert.equal(line.costAtSale, 100, 'الرقم المقدَّر اتمسح أو اتغيّر');
  assert.equal(line.costEstimated, true, 'السطر مش موسوم تقديراً');
  assert.equal(line.costUnknown === true, false, 'التقدير ما ينفعش يتوسم مجهولاً كمان');
});

test('الربح: المؤكد بيستبعد التقدير، والإجمالي بيفضل زي ما هو، والتقدير مسمّى', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.ctx().addInvoice(saleOf(8, today), 0);
  await h.settle(40);
  const d = h.ctx().data;
  const s = acc.getProfitSummary(d.invoices, d.returns, d.products);
  console.log(`      مبيعات ${s.sales} · تكلفة ${s.cost} · ربح ${s.netProfit} · ربح مؤكد ${s.knownNetProfit}`);
  console.log(`      تقدير: ${s.estimatedCostLines} بند · مبيعاته ${s.estimatedCostSales} · تكلفته المقدَّرة ${s.estimatedCostValue}`);
  assert.equal(s.sales, 1200);
  assert.equal(s.cost, 800);
  assert.equal(s.netProfitIncludingUnknown, 400, 'الربح الإجمالي (بالرقم المقدَّر) — ما اتمسحش');
  assert.equal(s.estimatedCostLines, 1);
  assert.equal(s.estimatedCostSales, 450, 'A1: مبيعات الجزء المقدَّر وحده (٣×١٥٠)');
  assert.equal(s.estimatedCostValue, 300, 'A1: تكلفة الجزء المقدَّر وحده (٣×١٠٠)');
  assert.equal(s.knownNetProfit, 250, 'A1: ربح الجزء المعروف (٥×٥٠) مؤكد، والتقدير برّه');
});

test('ضابط: بيع كله من طبقات معروفة ⇒ مافيش تقدير والربح المؤكد = الإجمالي', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.ctx().addInvoice(saleOf(5, today), 0);
  await h.settle(40);
  const d = h.ctx().data;
  const s = acc.getProfitSummary(d.invoices, d.returns, d.products);
  console.log(`      ربح ${s.netProfit} · مؤكد ${s.knownNetProfit} · تقدير ${s.estimatedCostLines}`);
  assert.equal(s.estimatedCostLines, 0);
  assert.equal(s.netProfit, 250);
  assert.equal(s.knownNetProfit, 250);
});

test('صف العميل بيقرا نفس الحكم: المعروف مؤكد والتقدير مسمّى لوحده (A1)', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.ctx().addInvoice(saleOf(8, today), 0);
  await h.settle(40);
  const d = h.ctx().data;
  const rows = acc.getCustomerProfitRows(d.invoices, d.returns, d.products);
  const row = rows.find(r => r.customerId === 'c1');
  console.log(`      صف العميل: ربح ${row.profit} · مؤكد ${row.knownProfit} · تقدير ${row.estimatedCostLines} بمبيعات ${row.estimatedCostSales}`);
  assert.equal(row.estimatedCostLines, 1);
  assert.equal(row.knownProfit, 250, 'A1: صف العميل — معروف ٢٥٠ مؤكد والتقدير برّه');
  assert.equal(row.estimatedCostSales, 450, 'A1: مبيعات التقدير على الصف (٣×١٥٠)');
  assert.equal(row.profit, 400);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
