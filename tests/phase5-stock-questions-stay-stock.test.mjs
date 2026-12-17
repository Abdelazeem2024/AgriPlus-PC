/**
 * قاعدة المالك ١٤:٣٢ — «ناقل فقط، ما يعطي معلومات غير دقيقة أو غير صحيحة».
 * أي سؤال فيه كلمة مخزون/صنف/رصيد ⇒ نيته مخزون، مش عملاء ولا مبيعات.
 * وأي «أكبر من/أقل من» كحد رقمي ⇒ فلتر على الرصيد، مش ترتيب.
 *
 * العيوب المقيسة: «اصناف بدون رصيد» ⇒ `customers_with_debt` · «الأصناف اللي مخزونها أكبر من 50»
 * ⇒ `top_selling_products` (لأن «أكبر» كلمة تصنيف).
 *
 * نوع الحارس: **بيشغّل المنتج** — `understandAndExecute` على المحرك الحقيقي.
 * حد القياس: النية والصفوف. مش بيقيس الشاشة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `agri-stockfam-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/aiEngine.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out
});
const { understandAndExecute } = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const NOW = new Date(2026, 11, 11, 12, 0, 0);
const prod = (id, name, stock) => ({
  id, name, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة',
  purchasePrice: 10, salePrice: 20, minStock: 5, currentStock: stock, category: 'insecticide',
  notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const cust = (id, name, bal) => ({
  id, name, phone: '010000000' + id, address: '', region: '', notes: '', status: 'active',
  openingBalance: bal, createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const DATA = {
  customers: [cust('1', 'أحمد محمد', 300), cust('3', 'سعيد حسن', 40)],
  representatives: [],
  products: [prod('p0', 'صنف صفر', 0), prod('p1', 'صنف عشرين', 20), prod('p2', 'صنف تمانين', 80)],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};
const ask = (q) => understandAndExecute(q, DATA, { now: NOW });
const names = (r) => (r.table ? r.table.rows.map((row) => String(row[0])) : []);
const CUSTOMER_OR_SALES = ['customers_with_debt', 'customer_debt', 'top_customers', 'late_customers', 'top_selling_products'];

await test('عيلة المخزون: أي سؤال فيها كلمة مخزون/صنف/رصيد ⇒ نية مخزون مش عملاء/مبيعات', () => {
  const family = [
    'اصناف بدون رصيد',
    'الأصناف اللي رصيدها صفر',
    'الأصناف اللي مخزونها أكبر من 50',
    'الأصناف اللي مخزونها أقل من 50',
    'الأصناف المتاحة',
    'اصناف عليها فلوس'
  ];
  const bad = family.filter((q) => CUSTOMER_OR_SALES.includes(ask(q).intent)).map((q) => `«${q}» ⇒ ${ask(q).intent} («${ask(q).title}»)`);
  assert.deepEqual(bad, [], bad.join(' | '));
});

await test('«اصناف بدون رصيد» ⇒ الصنف اللي رصيده صفر', () => {
  const r = ask('اصناف بدون رصيد');
  assert.equal(r.intent, 'low_stock', 'النية: ' + r.intent);
  assert.deepEqual(names(r).sort(), ['صنف صفر'], 'الصفوف: ' + names(r).join(' · '));
});

await test('الحد الرقمي فلتر مش تصنيف: «أكبر من 50» ⇒ ٨٠ بس · «أقل من 50» ⇒ ٠ و٢٠', () => {
  assert.deepEqual(names(ask('الأصناف اللي مخزونها أكبر من 50')).sort(), ['صنف تمانين']);
  assert.deepEqual(names(ask('الأصناف اللي مخزونها أقل من 50')).sort(), ['صنف صفر', 'صنف عشرين'].sort());
});

// حد الحارس ده (١١ ديسمبر): الحالات السلبية بتحمي **السياق** — إن التصنيف بيحكم على الجملة كلها
// مش على العبارة لوحدها. **الأخضر هنا مش تصريح** إن أي عبارة جديدة تتضاف للـregex آمنة: لو حد
// وسّع `zeroStockOnly` بعبارة عريانة بعد كده، الأخضر مش هيتكسر (مقيس: توسيع «مفيش حاجه» لوحده
// ما قلبهاش). اللي بيمسك التوجيه هو الضوابط فوق، واللي بيمسك السياق هو الحالات دي — الاتنين لزمين.
// حالات سلبية للعبارات الواسعة (قرار المالك ١١/١٢): «مفيش عندي حاجه» و«مفيش حاجه في المخزن»
// عربية عامية واسعة — لازم ما تقلبش جملة عادية لسؤال مخزون لمجرد إنها وردت.
await test('عبارات واسعة في سياق عادي ⇒ مش سؤال مخزون', () => {
  assert.notEqual(ask('مفيش عندي حاجه النهارده').intent, 'zero_stock_products', 'جملة يومية اتقلبت سؤال مخزون');
  assert.notEqual(ask('مفيش حاجه في المخزن النهارده').intent, 'zero_stock_products', 'جملة يومية اتقلبت سؤال مخزون');
  assert.notEqual(ask('مفيش بضاعه جديده').intent, 'zero_stock_products', 'جملة عادية اتقلبت سؤال مخزون');
  assert.notEqual(ask('عايز أضيف صنف مفيش عندي').intent, 'zero_stock_products', 'نية إضافة صنف اتقلبت سؤال مخزون');
});

await test('ضوابط الصيغ اللي أمر بيها القائد', () => {
  for (const q of ['اصناف بدون رصيد', 'الأصناف اللي خلصت', 'مفيش عندي بضاعة']) {
    const r = ask(q);
    assert.equal(r.intent, 'low_stock', `«${q}» ⇒ ${r.intent} («${r.title}»)`);
    assert.deepEqual(names(r).sort(), ['صنف صفر'], `«${q}» صفوف: ${names(r).join(' · ')}`);
  }
  assert.equal(ask('اصناف بدون خصم').intent, 'sales_summary', '«اصناف بدون خصم» اتحسبت مخزون');
});

await test('ضوابط: الترتيب والمديونية والعميل الواحد ما اتكسرورش', () => {
  assert.equal(ask('الأصناف الأكثر مبيعاً').intent, 'top_selling_products', 'الترتيب بالأكثر مبيعاً اتكسر');
  assert.equal(ask('العملاء المديونون').intent, 'customers_with_debt', 'المديونون اتكسر');
  assert.equal(ask('مين العميل أحمد').intent, 'customer_debt', 'العميل الواحد اتكسر');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
