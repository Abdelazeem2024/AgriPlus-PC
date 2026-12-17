/**
 * حارس عنقود الفلوس — جدولا العملاء والأصناف على نفس الرقم (M-88).
 *
 * العيب المقيس (دفعة القياس ٢٢): فاتورة إجماليها نص غير مقروء ⇒ جدول «الأكثر شراءً» 40.00
 * وجدول «الأصناف الأكثر مبيعاً» 160.00 — فرق 120.00 لنفس الشهر. الجذر: كل جدول كان بيحسب
 * الإيراد بطريقته (الأول `inv.total` خاماً، والتاني `items.total × total/subtotal`).
 *
 * الحكم: قارئ واحد (`getInvoiceRevenue`) ونفس الاستبعاد في الاتنين — الفاتورة اللي مبلغها غير
 * مقروء مستبعدة ومسمّاة، والمقروءة إيرادها `total` والصنف بياخد نصيبه من نفس الرقم.
 *
 * التشغيل: node tests/cluster-money-M88-tables-agree.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `m88-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/queryExecutor.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const Q = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const DAY = '2026-12-10';
const customer = { id: 'c1', name: 'أحمد', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY };
const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 50, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };

function data() {
  return {
    customers: [customer], representatives: [], products: [product],
    invoices: [
      // سليمة: 5 × 100 = 500
      { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', date: DAY, subtotal: 500, discount: 0, total: 500, paidAmount: 0, notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 100, total: 500, costAtSale: 60 }] },
      // مبلغها غير مقروء: الإجمالي «40-160»، وبنودها بتجمع 160
      { id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'أحمد', date: DAY, subtotal: 40, discount: 0, total: '40-160', paidAmount: 0, notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 80, total: 160, costAtSale: 60 }] }
    ],
    collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
    stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' }, trialStart: DAY
  };
}
const ask = (q) => Q.runAssistantQuerySync(q, data(), { now: new Date('2026-12-10T12:00:00Z'), bypassProfitLock: true }).result;
const num = (s) => Number(String(s).replace(/[^\d.\-]/g, ''));

function customersTotal() {
  const r = ask('أكثر العملاء شراءً');
  const row = (r.table && r.table.rows && r.table.rows[0]) || [];
  return { shown: String(row[3] ?? '(مفيش)'), note: String(r.calculationNote || '') };
}
function productsTotal() {
  const r = ask('الأصناف الأكثر مبيعاً');
  const rows = (r.table && r.table.rows) || [];
  const sum = rows.reduce((s, row) => s + num(row[3]), 0);
  return { shown: String(sum.toFixed(2)), note: String(r.calculationNote || '') };
}

console.log('\n=== عنقود الفلوس: جدولا العملاء والأصناف على نفس الرقم (M-88) ===\n');

test('الجدولان بيعرضوا نفس الرقم (500.00) والفرق صفر', () => {
  const c = customersTotal();
  const p = productsTotal();
  console.log(`      جدول العملاء: ${c.shown} · جدول الأصناف: ${p.shown} · الفرق: ${(num(c.shown) - num(p.shown)).toFixed(2)}`);
  assert.equal(num(c.shown), 500, 'جدول العملاء مش 500.00');
  assert.equal(num(p.shown), 500, 'جدول الأصناف مش 500.00');
  assert.equal(num(c.shown), num(p.shown), 'الجدولين مختلفين');
});

test('الفاتورة اللي مبلغها غير مقروء مستبعدة ومسمّاة في الجدولين', () => {
  const c = customersTotal();
  const p = productsTotal();
  console.log(`      ملاحظة العملاء: ${c.note}`);
  console.log(`      ملاحظة الأصناف: ${p.note}`);
  assert.match(c.note, /غير مقروء/, 'جدول العملاء مش بيسمّي المستبعد');
  assert.match(p.note, /غير مقروء/, 'جدول الأصناف مش بيسمّي المستبعد');
});

test('ضابط: بلا مستند غير مقروء الرقمين 660.00 (500 + 160)', () => {
  const d = data();
  d.invoices[1].total = 160;
  d.invoices[1].subtotal = 160;
  const c = Q.runAssistantQuerySync('أكثر العملاء شراءً', d, { now: new Date('2026-12-10T12:00:00Z'), bypassProfitLock: true }).result;
  const p = Q.runAssistantQuerySync('الأصناف الأكثر مبيعاً', d, { now: new Date('2026-12-10T12:00:00Z'), bypassProfitLock: true }).result;
  const cShown = num(c.table.rows[0][3]);
  const pShown = (p.table.rows || []).reduce((s, row) => s + num(row[3]), 0);
  console.log(`      عملاء ${cShown.toFixed(2)} · أصناف ${pShown.toFixed(2)}`);
  assert.equal(cShown, 660);
  assert.equal(pShown, 660);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
