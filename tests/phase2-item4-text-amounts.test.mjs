/**
 * المرحلة 2 — البند 4: المبالغ النصية تُجمع كنصوص فتتضخم المبيعات والأرباح.
 *
 * القاعدة: كل مبلغ يُقرأ رقماً قبل الجمع. نص فيه أرقام عربية أو فاصلة آلاف أو عملة يُقرأ رقمه،
 * ولا يُلصق بنص آخر. اختبار يفشل قبل الإصلاح: كان getProfitSummary يرجّع "01500..." نصاً.
 *
 * حالة 4.11 («1.500» في القيمة المخزَّنة = 1.5) **موقوفة على قرار المالك**:
 *  الملف ده كان ١١/١١، والباتش v5 (١١ ديسمبر) هو اللي كسّر الحالة دي — `1.500` كان بيتقرا ١٫٥
 *  وبقى «غير مقروء» عشان ما يخمّنش. المالك لسه ما حكمش. التغيير بيغيّر أرقامه الظاهرة
 *  (المبيعات وصافي الربح وعدد السجلات المستبعدة)، فالتأكيد زي ما هو، ومقصود إنه فاشل دلوقتي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { pathToFileURL } from 'node:url';

const require = Module.createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmpBundle = path.join(os.tmpdir(), `agri-p2-4-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `
      export * from ${JSON.stringify(path.resolve('src/lib/amounts.ts'))};
      export * from ${JSON.stringify(path.resolve('src/lib/accounting.ts'))};
    `,
    resolveDir: path.resolve('.'),
    loader: 'ts'
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: tmpBundle
});
const mod = await import(pathToFileURL(tmpBundle).href);
try { fs.unlinkSync(tmpBundle); } catch {}

const {
  toAmount, isAmountUnreadable, sumAmounts, parseAmount, readMoney,
  getCustomerBalance, getRepresentativeBalance, getProfitSummary,
  getNetCollections, getInvoiceCost, getStockReceiptValue
} = mod;

const product = { id: 'p1', name: 'مبيد تجريبي', purchasePrice: '250', salePrice: '300', currentStock: 10, minStock: 1 };
const products = [product];
const customer = { id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', representativeId: 'r1', openingBalance: '1000', createdAt: '2026-01-01', updatedAt: '2026-01-01' };

// مبالغ نصية بثلاث كتابات مختلفة: لاتينية، عربية-هندية، وبفاصلة آلاف
const invoices = [
  { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: '750', total: '1500', costAtSale: '800' }], subtotal: '1500', discount: '0', total: '1500', date: '2026-02-01', notes: '', createdAt: '2026-02-01', updatedAt: '2026-02-01' },
  { id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'أحمد', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 3, unitPrice: '500', total: '١٥٠٠', costAtSale: '٨٠٠' }], subtotal: '١٥٠٠', discount: '٠', total: '١٥٠٠', date: '2026-02-02', notes: '', createdAt: '2026-02-02', updatedAt: '2026-02-02' },
  { id: 'i3', number: 'INV-3', customerId: 'c1', customerName: 'أحمد', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 5, unitPrice: '300', total: '1,500', costAtSale: '800' }], subtotal: '1,500', discount: '0', total: '1,500', date: '2026-02-03', notes: '', createdAt: '2026-02-03', updatedAt: '2026-02-03' }
];
const collections = [
  { id: 'col1', customerId: 'c1', customerName: 'أحمد', amount: '٩٠٠', invoiceId: '', date: '2026-02-05', notes: '', createdAt: '2026-02-05' }
];
const returns = [
  { id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'أحمد', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: '300', total: '300', costAtSale: '800' }], total: '300', totalCost: '800', refundAmount: '١٠٠', date: '2026-02-06', notes: '', createdAt: '2026-02-06' }
];
const stockReceipts = [
  { id: 's1', representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 10, unitCost: '500' }], totalValue: '٥٠٠٠', paidAmount: '0', date: '2026-02-01', notes: '', createdAt: '2026-02-01' }
];
const representativeReturns = [
  { id: 'rr1', representativeId: 'r1', representativeName: 'مندوب', items: [], totalValue: '١٢٠٠', date: '2026-02-04', notes: '', createdAt: '2026-02-04' }
];
const payments = [
  { id: 'pay1', representativeId: 'r1', representativeName: 'مندوب', amount: '1,000', stockReceiptId: '', date: '2026-02-07', notes: '', createdAt: '2026-02-07' }
];

const slice = {
  customers: [customer], products, invoices, collections, returns,
  stockReceipts, representativeReturns, payments
};

console.log('\n=== المرحلة 2 / البند 4: المبالغ النصية تُقرأ أرقاماً ===\n');

test('4.1 toAmount يقرأ اللاتيني والعربي وفاصلة الآلاف', () => {
  assert.equal(toAmount('1500'), 1500);
  assert.equal(toAmount('١٥٠٠'), 1500);
  assert.equal(toAmount('1,500'), 1500);
  assert.equal(toAmount(' 900 ج.م '), 900);
  assert.equal(toAmount('1.500.000'), 1500000);
  assert.equal(toAmount('(500)'), -500);
  assert.equal(toAmount(1500), 1500);
  assert.equal(toAmount(null), 0);
  assert.equal(toAmount(''), 0);
});

test('4.2 نص بلا رقم يُقرأ صفراً ويُعلَن أنه غير مقروء (لا يُحسب صفراً بصمت)', () => {
  assert.equal(toAmount('غير محدد'), 0);
  assert.equal(isAmountUnreadable('غير محدد'), true);
  assert.equal(isAmountUnreadable('١٥٠٠'), false);
  assert.equal(isAmountUnreadable(1500), false);
});

test('4.3 المبيعات رقم لا نص ملتصق: 1500 + ١٥٠٠ + 1,500 = 4500', () => {
  const s = getProfitSummary(invoices, returns, products);
  assert.equal(typeof s.sales, 'number', 'المبيعات رجعت ' + typeof s.sales + ' لا رقم');
  assert.equal(s.sales, 4500);
});

test('4.4 التكلفة من costAtSale النصي: 2×800 + 3×٨٠٠ + 5×800 = 8000', () => {
  const s = getProfitSummary(invoices, returns, products);
  assert.equal(s.cost, 8000);
  assert.equal(s.netProfit, 4500 - 8000 - 300 + 800);
});

test('4.5 رصيد العميل: 1000 + 4500 − 900 − 300 + 100 = 4400', () => {
  assert.equal(getCustomerBalance(customer, slice), 4400);
});

test('4.6 رصيد المندوب: 5000 − 1200 − 1000 = 2800', () => {
  const b = getRepresentativeBalance('r1', slice);
  assert.equal(b.receivedValue, 5000);
  assert.equal(b.returnedValue, 1200);
  assert.equal(b.paid, 1000);
  assert.equal(b.balance, 2800);
});

test('4.7 صافي التحصيلات: ٩٠٠ − ١٠٠ = 800', () => {
  assert.equal(getNetCollections(collections, returns), 800);
});

// 4.8/4.9: بند البند 4 هو «النص يُقرأ رقماً» — والـfixture القديم كان بيثبت حاجة تانية خالص:
// إن السطر اللي بلا تكلفة بياخد سعر شراء الصنف (fallback). الحكم الساري (10 ديسمبر) شال الـfallback،
// فالتستين اتصلحوا: النص على السطر نفسه هو اللي بيتقرأ، والحالة بلا تكلفة بقى لها تأكيد صريح إنها مجهولة.
test('4.8 تكلفة فاتورة بسعر شراء نصي على السطر: 2×"250" = 500، وبند بلا تكلفة = مجهول مش سعر الصنف', () => {
  const legacy = { id: 'i9', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: '2', unitPrice: '300', total: '600', costAtSale: '250' }] };
  assert.equal(getInvoiceCost(legacy, products), 500);
  const noCost = { id: 'i10', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: '2', unitPrice: '300', total: '600' }] };
  assert.equal(getInvoiceCost(noCost, products), 0, 'التكلفة اتقدّرت بسعر شراء الصنف');
});

test('4.9 قيمة استلام قديمة بلا totalValue تُحسب من بنود نصية: 4×"250" = 1000، وبند بلا تكلفة = مجهول مسمّى', () => {
  const rec = { id: 's9', representativeId: 'r1', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: '4', unitCost: '250' }], date: '2026-01-01' };
  assert.equal(getStockReceiptValue(rec, products), 1000);
  const noCost = { id: 's10', representativeId: 'r1', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: '4', unitCost: null }], date: '2026-01-01' };
  assert.equal(getStockReceiptValue(noCost, products), null, 'استلام بلا تكلفة اتقدّر بسعر شراء الصنف');
  const b = mod.getStockReceiptValueBreakdown(noCost, products);
  assert.equal(b.source, 'unknown');
  assert.deepEqual(b.unknownNames, ['مبيد تجريبي']);
});

test('4.10 sumAmounts يتجاهل القيم الغائبة ولا يلصق نصوصاً', () => {
  const rows = [{ v: '100' }, { v: null }, { v: 50 }, { v: '٥٠' }];
  assert.equal(sumAmounts(rows, r => r.v), 200);
  assert.equal(sumAmounts(null, r => r.v), 0);
});

test('4.11 قاعدة المُحوِّل: الناتج لا يكبر على أكبر رقم في النص، وإلا فهو غير صالح', () => {
  const bad = parseAmount('150-200');
  assert.equal(bad.value, null, '"150-200" قُرئت ' + bad.value + ' بدل أن تُرفض');
  assert.equal(bad.raw, '150-200');
  assert.equal(isAmountUnreadable('150-200'), true);
  assert.equal(parseAmount('1.500.000').value, 1500000, 'فواصل الآلاف يجب أن تُقرأ كاملة');
  // «1.500» غامضة (1.5 عشري · 1500 آلاف) وبترجع null بحكم المالك (د٢، `amounts.ts:92`):
  // «الغامض يرجع null — ما بيخمّنش». الرسالة بتعرض القراءتين وتسأل، والمحل بيكتب ١٥٠٠
  // بالفاصلة («1,500») عشان يبقى صريح. مش قرار معلّق — ده الحكم.
  assert.equal(parseAmount('1.500').value, null, 'الغموض لازم يرجع null مش تخمين: ' + parseAmount('1.500').value);
  assert.deepEqual(readMoney('1.500').ambiguous, [1.5, 1500], 'القراءتين لازم يفضلوا مذكورين');
  assert.equal(parseAmount('1000.50').value, 1000.5);
  assert.equal(parseAmount(' 150 ').value, 150);
  assert.equal(parseAmount('غير محدد').value, null);
});


console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
if (failed > 0) process.exit(1);
