/**
 * حارس: رقم المبيعات على شاشة الأرباح = نفس الرقم على شاشة التقارير، لفواتير فيها مستند تالف.
 *
 * العَرَض (مراجعة عدائية): فاتورة ٣٠٠ سليمة + فاتورة ٥٠٠ تالفة ⇒ التقارير ٨٠٠ والأرباح ٣٠٠
 * لنفس الفترة. والملاحظة كانت بتقول «مستبعدة» ملزوقة في الرقم اللي **جواها** (٨٠٠) مش في الرقم
 * اللي بتستبعده (٣٠٠).
 *
 * الشرط: الرقم ٨٠٠ على الشاشتين (من `getProfitSummary().sales` نفسها)، والربح المؤكد ٣٠٠،
 * والسطر التحتي يسمّي الجزأين بأرقامهما.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = (n, f) => { try { f(); console.log('  ✓', n); passed++; } catch (e) { console.log('  ✗', n); console.log('     ', e && e.message ? e.message : e); failed++; } };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'profits-sales-'));
const bundle = path.join(tmp, 'm.mjs');
esbuild.buildSync({
  stdin: { contents: `export { getProfitSummary } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};\nexport { profitCards } from ${JSON.stringify(path.join(ROOT, 'src/lib/profitCards.ts'))};\nexport { formatCurrency } from ${JSON.stringify(path.join(ROOT, 'src/lib/utils.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' }
});
const M = await import(bundle);
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } });

const product = { id: 'p1', name: 'صنف', purchasePrice: 100, salePrice: 150 };
const sound = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'ع', total: 300, date: '2026-12-09', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100 }] };
const damaged = { id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'ع', total: 500, date: '2026-12-10', dataDamaged: true, items: [] };
const s = M.getProfitSummary([sound, damaged], [], [product]);
const cards = M.profitCards({
  sales: s.sales, cost: s.cost, knownSales: Math.max(0, s.sales - s.unknownCostSales), knownNetProfit: s.knownNetProfit,
  unknownCostLines: s.unknownCostLines, unknownCostSales: s.unknownCostSales, unknownCostReturns: s.unknownCostReturns,
  estimatedCostLines: s.estimatedCostLines, estimatedCostSales: s.estimatedCostSales,
  unreadableExcludedInvoices: s.unreadableExcludedInvoices, unreadableExcludedReturns: s.unreadableExcludedReturns,
  unreadableFields: s.unreadableAmountCount
});
const money = M.formatCurrency;
console.log('   المبيعات', money(s.sales), '| المعادلة الخام', money(s.netProfitIncludingUnknown), '| المؤكد', money(s.knownNetProfit));
console.log('   كارت المبيعات:', cards.sales.value, '—', cards.sales.note);

test('١) إجمالي المبيعات = كل الفواتير (٨٠٠)، والتالف إيراده جواه', () => {
  assert.equal(s.sales, 800, 'المبيعات ' + s.sales);
  assert.equal(cards.sales.value, money(800), 'كارت المبيعات ' + cards.sales.value);
});

// أرقام الحالة: مبيعات ٨٠٠ (٣٠٠ سليمة تكلفتها ١٠٠ + ٥٠٠ تالفة)، فالمعادلة الخام ٨٠٠−١٠٠ = ٧٠٠،
// والمؤكد ٧٠٠ − ٥٠٠ = ٢٠٠ (إيراد التالفة مستبعد لأن تكلفتها مجهولة).
test('٢) الربح المؤكد ٢٠٠ والخام ٧٠٠ — المعادلة ما اتغيّرتش', () => {
  assert.equal(s.netProfit, 200, 'netProfit ' + s.netProfit);
  assert.equal(s.knownNetProfit, 200, 'knownNetProfit ' + s.knownNetProfit);
  assert.equal(s.netProfitIncludingUnknown, 700, 'netProfitIncludingUnknown ' + s.netProfitIncludingUnknown);
  assert.equal(cards.profit.value, money(200), 'كارت الربح ' + cards.profit.value);
});

test('٣) السطر التحتي يسمّي الجزأين بأرقامهما (٣٠٠ معروفة · ٥٠٠ مستبعدة من المؤكد)', () => {
  assert.ok(cards.sales.note.includes(money(300)), 'السطر مش بيسمّي ٣٠٠: ' + cards.sales.note);
  assert.ok(cards.sales.note.includes(money(500)), 'السطر مش بيسمّي ٥٠٠: ' + cards.sales.note);
  assert.ok(cards.sales.note.includes('مستبعدة من الربح المؤكد'), 'السطر مش بيقول إن المجهول مستبعد من المؤكد: ' + cards.sales.note);
});

test('٤) الشاشتين بيقروا نفس الحقل: التقارير totalSales = periodProfitSummary.sales، والأرباح بتاخد كل فواتير الفترة', () => {
  const reports = fs.readFileSync(path.join(ROOT, 'src/pages/Reports.tsx'), 'utf8');
  assert.match(reports, /const totalSales = periodProfitSummary\.sales;/, 'التقارير مش بتاخد الإجمالي من نفس الملخص');
  const profits = fs.readFileSync(path.join(ROOT, 'src/pages/Profits.tsx'), 'utf8');
  assert.match(profits, /getProfitSummary\(\s*filteredInvoices,\s*filteredReturns,\s*data\.products(?:,\s*periodExpenses\.total)?\s*\)/, 'الأرباح مش بتاخد كل فواتير الفترة');
  assert.doesNotMatch(profits, /getProfitSummary\(\s*healthyInvoices/, 'الأرباح بتحسب على السليمة بس');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
