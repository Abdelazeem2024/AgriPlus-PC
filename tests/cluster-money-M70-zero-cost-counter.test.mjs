/**
 * حارس عنقود الفلوس — تكلفة الصفر على صفحة الأرباح (M-70).
 *
 * العيب (تقرير ١٢ ديسمبر): «بند بتكلفة صفر بيدخل الحسابات كأنه ربح كامل، فالربح بيطلع أعلى من
 * الحقيقي». الإصلاح المطلوب نصّاً: «خلي تكلفة الصفر خطأ، أو اطلب تأكيدًا صريحًا، واعرض عدد البنود
 * بتكلفة صفر في صفحة الربح» — والمتبقي: «كل المسار ما اتفحصش، ولا اتشاف تأثيره على الربح».
 *
 * الحارس بيقيس التلاتة:
 *  ١) عدّاد الصفر في الملخص: العدد والقيمة والأسماء، ومقسوم موسوم/غير موسوم.
 *  ٢) العدّاد مرسوم فعلاً على شاشة الأرباح (صفحة حقيقية على الهارنس، مش نص شيفرة).
 *  ٣) الكتابة: استلام بتكلفة صفر بيطلب تأكيداً صريحاً بيسمّي البند؛ ورفض المحل = ما فيش حفظ.
 *
 * التشغيل: node tests/cluster-money-M70-zero-cost-counter.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

const ROOT = process.cwd();
const DAY = '2026-12-09';
let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

// ── جزء ١: الملخص (دالة حقيقية) ────────────────────────────────────────────────
const out = path.join(os.tmpdir(), `cluster-m70-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const acc = await import(out);

const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const invLine = (qty, price, cost, extra = {}) => ({ productId: 'p1', productName: 'مبيد', quantity: qty, unitPrice: price, total: qty * price, costAtSale: cost, ...extra });

function summaryFixture() {
  return {
    invoices: [{
      id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', date: DAY, subtotal: 1500, discount: 0, total: 1500, paidAmount: 0, notes: '',
      items: [
        invLine(2, 500, 100),                 // معروف
        invLine(1, 300, 0),                   // صفر **بلا وسم** — الأخطر
        invLine(1, 200, 0, { costUnknown: true }) // صفر موسوم «غير معروفة»
      ]
    }],
    returns: [],
    products: [product]
  };
}

console.log('\n=== عنقود الفلوس: تكلفة الصفر على صفحة الأرباح (M-70) ===\n');

test('عدّاد الصفر: العدد والقيمة والأسماء، وموسوم/غير موسوم مفصولين', () => {
  const f = summaryFixture();
  const s = acc.getProfitSummary(f.invoices, f.returns, f.products);
  console.log(`      مبيعات ${s.sales} · تكلفة ${s.cost} · ربح ${s.netProfit} · ربح مؤكد ${s.knownNetProfit}`);
  console.log(`      مجهولة: ${s.unknownCostLines} بند · صفر: ${s.zeroCostLines} (موسومة ${s.zeroCostStamped} · غير موسومة ${s.zeroCostUnstamped}) بمبيعات ${s.zeroCostSales}`);
  assert.equal(s.zeroCostLines, 2, 'عدد بنود الصفر');
  assert.equal(s.zeroCostUnstamped, 1, 'الصف اللي بلا وسم هو اللي بيتقرا ربحاً كامل');
  assert.equal(s.zeroCostStamped, 1, 'الصف الموسوم');
  assert.equal(s.zeroCostSales, 500, 'قيمة مبيعات بنود الصفر (300 + 200)');
  assert.deepEqual(s.zeroCostNames, ['مبيد'], 'أسماء الأصناف اللي تكلفتها صفر');
});

test('ضابط: بند تكلفته معروفة ما بيتعدّش في عدّاد الصفر', () => {
  const f = summaryFixture();
  f.invoices[0].items = [invLine(2, 500, 100)];
  const s = acc.getProfitSummary(f.invoices, f.returns, f.products);
  assert.equal(s.zeroCostLines, 0, 'بند معروف اتعدّ صفراً');
  assert.equal(s.unknownCostLines, 0);
});

// ── جزء ٢: الشاشة ─────────────────────────────────────────────────────────────
const base = {
  customers: [{ id: 'c1', name: 'أحمد', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active' }],
  products: [product], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  auditLogs: [], trialStart: DAY,
  license: { activated: true, type: 'permanent', machineId: 'A' }
};

const bundlePath = await buildPagesBundle(['Profits']);
async function profitScreen(invoices) {
  const mounted = await mountAppProvider({
    bundlePath,
    initialData: { ...base, invoices, // قرار ١٤ ديسمبر: مفيش كلمة سر افتراضية — الشاشة بتعرض تعيين إجباري بدل محتوى الأرباح.
    // الفيكسشر بيعيّن كلمة حقيقية عشان يقيس البانر مش شاشة التعيين.
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: true } }
  });
  mounted.api.authVerifyProfitPassword = async (pw) => ({ success: true, valid: String(pw) === '1234', hasPassword: true });
  const { mod, stub } = mounted;
  let tree = (() => { stub.__beginRender('page:Profits'); return mod.ProfitsPage({}); })();
  const inp = collect(tree).find(n => n.props && n.props.placeholder === 'كلمة المرور');
  assert.ok(inp, 'الصفحة ما عرضتش قفل كلمة السر');
  inp.props.onChange({ target: { value: '1234' } });
  await mounted.settle(30);
  tree = (() => { stub.__beginRender('page:Profits'); return mod.ProfitsPage({}); })();
  const form = collect(tree).find(n => n.type === 'form');
  assert.ok(form && form.props.onSubmit, 'مفيش فورم فتح');
  form.props.onSubmit({ preventDefault() {} });
  await mounted.settle(80);
  stub.__beginRender('page:Profits');
  return { text: textOf(mod.ProfitsPage({})), mounted, tree: mod.ProfitsPage({}) };
}

test('الشاشة: بانر «بند تكلفته المخزَّنة صفر» بالعدد والمبلغ والاسم', async () => {
  const { text } = await profitScreen(summaryFixture().invoices);
  const line = text.split('\n').find(l => l.includes('تكلفته المخزَّنة صفر')) || '';
  console.log('      السطر المرسوم: ' + (line.trim() || '(مفيش)'));
  assert.ok(line, 'العدّاد مش مرسوم على شاشة الأرباح');
  assert.match(line, /2/, 'العدد مش مذكور');
  assert.match(line.replace(/,/g, ''), /500/, 'قيمة مبيعات بنود الصفر مش مذكورة');
  assert.match(line, /مبيد/, 'اسم الصنف مش مذكور');
  assert.match(line, /بلا وسم/, 'الصف اللي بلا وسم (الأخطر) مش مسمّى');
});

// ── جزء ٣: الكتابة ────────────────────────────────────────────────────────────
const receipt = (unitCost) => ({
  representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost }], paidAmount: 0
});

test('الكتابة: استلام بتكلفة صفر بيطلب تأكيداً صريحاً بيسمّي البند', async () => {
  const h = await mountAppProvider({ initialData: base });
  const ok = await h.ctx().addStockReceipt(receipt(0));
  await h.settle(30);
  const msg = h.confirms.join(' | ');
  console.log(`      اتسأل؟ ${h.confirms.length} · الحفظ تمّ؟ ${ok} · الإجمالي ${h.ctx().data.stockReceipts[0]?.totalValue}`);
  assert.equal(h.confirms.length, 1, 'مافيش تأكيد صريح — الصفر بيدخل بصامت');
  assert.match(msg, /مبيد/, 'التأكيد مش بيسمّي البند: ' + msg);
  assert.match(msg, /هدية|معروفة/, 'التأكيد مش بيقول أثر الصفر المعروف على الربح: ' + msg);
  assert.equal(ok, true, 'التأكيد بالموافقة ما كمّلش الحفظ');
  assert.equal(h.ctx().data.stockReceipts[0].totalValue, 0, 'الصفر المكتوب بيد المحل ما اتحفظش صفراً');
});

test('الكتابة: رفض التأكيد = ما فيش حفظ وما فيش طبقة', async () => {
  const h = await mountAppProvider({ initialData: base });
  h.api.showConfirmSync = () => false;
  const ok = await h.ctx().addStockReceipt(receipt(0));
  await h.settle(30);
  console.log(`      الحفظ بعد الرفض: ${ok} · توريدات ${h.ctx().data.stockReceipts.length} · طبقات ${(h.ctx().data.inventoryLayers || []).length}`);
  assert.equal(ok, false, 'اتحفظ رغم رفض المحل');
  assert.equal(h.ctx().data.stockReceipts.length, 0, 'كُتب توريد');
  assert.equal((h.ctx().data.inventoryLayers || []).length, 0, 'كُتبت طبقة');
});

test('ضابط: تكلفة 100 ما بتسألش أصلاً', async () => {
  const h = await mountAppProvider({ initialData: base });
  const ok = await h.ctx().addStockReceipt(receipt(100));
  await h.settle(30);
  assert.equal(ok, true, 'رُفض توريد سليم');
  assert.equal(h.confirms.length, 0, 'سأل على تكلفة معروفة');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
