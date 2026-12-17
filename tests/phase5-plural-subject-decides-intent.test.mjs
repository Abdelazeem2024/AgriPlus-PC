/**
 * قاعدة المالك ١٤:٣٢ — «المساعد ناقل فقط، لا يعطي معلومات غير دقيقة».
 * السؤال الجمعي بيحدد النية: سؤال عن «العملاء» ما يتجاوبش بحساب عميل واحد،
 * وسؤال عن «الأصناف» ما يتجاوبش بقائمة عملاء ولا بـ«الأكثر مبيعاً».
 *
 * العيوب المقيسة على الشجرة (١١ ديسمبر):
 *  · «مين العملاء اللي عليهم أقل من 50» ⇒ `customer_debt` ⇒ «لم أجد عميلاً بهذا الاسم».
 *  · «اصناف بدون رصيد» ⇒ `customers_with_debt` ⇒ «العملاء المديونون».
 *  · «الأصناف اللي مخزونها أكبر من 50» ⇒ `top_selling_products` («الأكثر مبيعاً») لأن «أكبر» كلمة تصنيف.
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

const out = path.join(os.tmpdir(), `agri-plural-${process.pid}.mjs`);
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
const cust = (id, name, bal) => ({
  id, name, phone: '010000000' + id, address: '', region: '', notes: '', status: 'active',
  openingBalance: bal, createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const prod = (id, name, stock) => ({
  id, name, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة',
  purchasePrice: 10, salePrice: 20, minStock: 5, currentStock: stock, category: 'insecticide',
  notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const inv = (id, number, cid, cname, date, total) => ({
  id, number, customerId: cid, customerName: cname, items: [], subtotal: total, discount: 0, total,
  notes: '', date, createdAt: date + 'T10:00:00Z', updatedAt: date + 'T10:00:00Z'
});
const DATA = {
  customers: [cust('1', 'أحمد محمد', 300), cust('2', 'محمد علي', 120), cust('3', 'سعيد حسن', 40)],
  representatives: [],
  products: [prod('p0', 'صنف صفر', 0), prod('p1', 'صنف عشرين', 20), prod('p2', 'صنف تمانين', 80)],
  invoices: [inv('i1', 'INV-1', '1', 'أحمد محمد', '2026-12-10', 500), inv('i2', 'INV-2', '2', 'محمد علي', '2026-12-09', 300)],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};
const ask = (q) => understandAndExecute(q, DATA, { now: NOW });
const names = (r) => (r.table ? r.table.rows.map((row) => String(row[0])) : []);

await test('الحالة بالحرف: «مين العملاء اللي عليهم أقل من 50» ⇒ نية جمع وصفوف عملاء', () => {
  const r = ask('مين العملاء اللي عليهم أقل من 50');
  assert.equal(r.intent, 'customers_with_debt', 'النية: ' + r.intent);
  assert.ok(!/لم أجد عميلاً/.test([r.title, r.needsClarification].filter(Boolean).join(' ')), 'رد «مفيش عميل بالاسم ده»');
  assert.deepEqual(names(r).sort(), ['سعيد حسن'], 'الصفوف: ' + names(r).join(' · '));
});

await test('خمسة أسئلة جمع مشابهة: النية الجماعية مش عميل واحد', () => {
  const cases = [
    ['مين العملاء اللي عليهم أكتر من 100', 'customers_with_debt'],
    ['مين العملاء اللي عليهم فلوس', 'customers_with_debt'],
    ['العملاء اللي عليهم مديونية أقل من 50', 'customers_with_debt'],
    ['الأصناف اللي مخزونها أقل من 50', 'available_products'],
    ['الأصناف اللي مخزونها أكبر من 50', 'available_products']
  ];
  const bad = cases.filter(([q, want]) => ask(q).intent !== want).map(([q, want]) => `«${q}» ⇒ ${ask(q).intent} (المتوقع ${want})`);
  assert.deepEqual(bad, [], bad.join(' | '));
});

await test('«اصناف بدون رصيد» ⇒ مش قائمة عملاء', () => {
  const r = ask('اصناف بدون رصيد');
  assert.notEqual(r.intent, 'customers_with_debt', 'سؤال أصناف اتجاوب بقائمة عملاء');
  assert.notEqual(r.intent, 'customer_debt', 'سؤال أصناف اتجاوب بحساب عميل');
  assert.deepEqual(names(r).sort(), ['صنف صفر'], 'اللي رصيده صفر: ' + names(r).join(' · '));
});

await test('«الأصناف اللي مخزونها أكبر من 50» ⇒ الحد الأدنى شغال (٨٠ بس)', () => {
  const r = ask('الأصناف اللي مخزونها أكبر من 50');
  assert.deepEqual(names(r).sort(), ['صنف تمانين'], 'الصفوف: ' + names(r).join(' · '));
});

await test('سؤال عن أصناف بكلمة مديونية ⇒ مش نية عملاء (يقول مش فاهم بدل ما يجاوب سؤال تاني)', () => {
  const bad = [];
  for (const q of ['اصناف عليها فلوس', 'الأصناف اللي عليها فلوس', 'اصناف مديونية', 'اصناف عليها رصيد متأخر']) {
    const r = ask(q);
    if (['customers_with_debt', 'customer_debt', 'top_customers', 'late_customers'].includes(r.intent)) {
      bad.push(`«${q}» ⇒ ${r.intent} («${r.title}»)`);
    }
  }
  assert.deepEqual(bad, [], bad.join(' | '));
});

await test('ضوابط: العميل الواحد والترتيب والمبيعات ما اتغيروش', () => {
  assert.equal(ask('مين العميل أحمد').intent, 'customer_debt', 'حساب عميل واحد اتكسر');
  assert.equal(ask('أكتر الأصناف مبيعاً').intent, 'top_selling_products', 'الترتيب بالأكثر مبيعاً اتكسر');
  assert.equal(ask('بعت كام النهارده').intent, 'sales_summary', 'ملخص المبيعات اتكسر');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
