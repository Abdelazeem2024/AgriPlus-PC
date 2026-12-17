/**
 * حارس عنقود الفلوس — بصمة فهرس المساعد الذكي (AI-02 · TX-11 · M-105).
 *
 * العيب (تقرير ١٢ ديسمبر، ١٠٨ بندًا):
 *  - M-105: بصمة الفهرس كانت بتعدّ بنود الفاتورة بعددها، فتعديل سعر أو كمية بند مع بقاء
 *    الإجمالي والعدد نفسه ما بيغيّرش البصمة ⇒ الفهرس القديم يفضل شغال والمساعد يجاوب برقم قديم.
 *  - AI-02 · TX-11: البصمة بتتحسب على جزء من البيانات (المندوبين مكانوش داخلينها أصلاً، وبنود
 *    المرتجع وإذن الاستلام ومرتجع المندوب كذلك) ⇒ تغيير في الجزء التاني ما بيجدّدش الفهرس.
 *
 * الحارس بيقيس **البصمة نفسها** على بيانات حقيقية الشكل، وبيقيس إن الفهرس بيتبني من جديد فعلاً
 * (كائن جديد) لما المحتوى يتغيّر — مش نص الشيفرة.
 *
 * التشغيل: node tests/cluster-money-AI02-TX11-M105-fingerprint.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `cluster-fp-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/indexCache.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const idx = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const DAY = '2026-12-09';
const baseData = () => ({
  customers: [
    { id: 'c1', name: 'أحمد', phone: '0100', region: 'الجيزة', address: 'شارع', status: 'active', openingBalance: 0 }
  ],
  representatives: [
    { id: 'r1', name: 'مندوب أول', phone: '0111', company: 'شركة', region: '', status: 'active' }
  ],
  products: [
    { id: 'p1', name: 'مبيد أ', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', category: 'insecticide', currentStock: 10, minStock: 0, salePrice: 150, purchasePrice: 100 }
  ],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', date: DAY,
    subtotal: 400, discount: 0, total: 400, paidAmount: 0, notes: '',
    items: [
      { productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 },
      { productId: 'p1', productName: 'مبيد أ', quantity: 4, unitPrice: 50, total: 200, costAtSale: 100 }
    ]
  }],
  collections: [{ id: 'col1', customerId: 'c1', date: DAY, amount: 100 }],
  returns: [{
    id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'أحمد', date: DAY,
    total: 50, refundAmount: 0, totalCost: 20,
    items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 50, total: 50, costAtSale: 20 }]
  }],
  stockReceipts: [{
    id: 'sr1', representativeId: 'r1', representativeName: 'مندوب أول', date: DAY, totalValue: 1000, paidAmount: 0,
    items: [
      { productId: 'p1', productName: 'مبيد أ', quantity: 5, unitCost: 100 },
      { productId: 'p1', productName: 'مبيد أ', quantity: 5, unitCost: 100 }
    ]
  }],
  payments: [{ id: 'pay1', representativeId: 'r1', date: DAY, amount: 200 }],
  representativeReturns: [{
    id: 'rr1', representativeId: 'r1', representativeName: 'مندوب أول', date: DAY, totalValue: 300, paidAmount: 0,
    items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150 }]
  }],
  stockMovements: [{ id: 'm1', productId: 'p1', date: DAY, type: 'in', quantity: 10 }],
  auditLogs: [{ id: 'a1', action: 'create', timestamp: DAY }]
});

const fp = (d) => idx.getOrBuildAIIndex(d).fingerprint;
/** نسخة عميقة + تعديل واحد — البصمة بتتقاس على كائن جديد كل مرة، مش على نفس المرجع. */
function mutate(mutator) {
  const d = JSON.parse(JSON.stringify(baseData()));
  mutator(d);
  return d;
}

console.log('\n=== عنقود الفلوس: بصمة فهرس المساعد (AI-02 · TX-11 · M-105) ===\n');

// ── M-105: سطر اتغيّر والإجمالي والعدد زي ما هما ───────────────────────────────
test('M-105: تبديل سعر/كمية بندين بنفس الإجمالي ونفس العدد ⇒ البصمة تتغيّر', () => {
  const before = fp(baseData());
  const after = fp(mutate(d => {
    d.invoices[0].items = [
      { productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 100, total: 200, costAtSale: 100 },
      { productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 100, total: 200, costAtSale: 100 }
    ];
  }));
  console.log(`      الإجمالي 400 والعدد 2 في الحالتين · البصمة قبل: ${before} · بعد: ${after}`);
  assert.notEqual(after, before, 'البصمة ما اتغيرتش — الفهرس القديم هيفضل شغال');
});

test('M-105: تصحيح تكلفة سطر واحد (costAtSale) ⇒ البصمة تتغيّر', () => {
  const before = fp(baseData());
  const after = fp(mutate(d => { d.invoices[0].items[0].costAtSale = 140; }));
  console.log(`      costAtSale 100 ⇒ 140 · البصمة قبل: ${before} · بعد: ${after}`);
  assert.notEqual(after, before, 'تكلفة سطر اتصلحت والفهرس ما اتجدّدش');
});

// ── TX-11 / AI-02: كل حقل بيدخل الفهرس لازم يغيّر البصمة ───────────────────────
const FIELDS = [
  ['اسم مندوب', d => { d.representatives[0].name = 'مندوب تاني'; }],
  ['تليفون مندوب', d => { d.representatives[0].phone = '0122'; }],
  ['شركة مندوب', d => { d.representatives[0].company = 'شركة تانية'; }],
  ['اسم عميل', d => { d.customers[0].name = 'محمود'; }],
  ['رصيد افتتاحي للعميل', d => { d.customers[0].openingBalance = 500; }],
  ['سعر شراء صنف', d => { d.products[0].purchasePrice = 120; }],
  ['رصيد صنف', d => { d.products[0].currentStock = 12; }],
  ['مبلغ مسدد في فاتورة', d => { d.invoices[0].paidAmount = 50; }],
  ['اسم عميل على الفاتورة', d => { d.invoices[0].customerName = 'أحمد علي'; }],
  ['تكلفة سطر مرتجع', d => { d.returns[0].items[0].costAtSale = 25; }],
  ['إجمالي مرتجع', d => { d.returns[0].total = 60; }],
  ['تكلفة سطر إذن استلام', d => { d.stockReceipts[0].items[1].unitCost = 130; }],
  ['كمية سطر إذن استلام', d => { d.stockReceipts[0].items[1].quantity = 6; }],
  ['قيمة مرتجع مندوب', d => { d.representativeReturns[0].totalValue = 350; }],
  ['سعر سطر مرتجع مندوب', d => { d.representativeReturns[0].items[0].unitPrice = 175; }],
  ['مبلغ تحصيل', d => { d.collections[0].amount = 150; }],
  ['مبلغ دفعة', d => { d.payments[0].amount = 250; }],
  ['نوع حركة مخزون', d => { d.stockMovements[0].type = 'out'; }],
  ['إجراء في سجل التدقيق', d => { d.auditLogs[0].action = 'update'; }]
];

test('TX-11 · AI-02: كل حقل من حقول الفهرس — تغييره يغيّر البصمة', () => {
  const base = fp(baseData());
  const blind = [];
  for (const [label, mut] of FIELDS) {
    const next = fp(mutate(mut));
    if (next === base) blind.push(label);
  }
  console.log(`      ${FIELDS.length} حقل · أعمى: ${blind.length}${blind.length ? ' — ' + blind.join(' · ') : ''}`);
  assert.deepEqual(blind, [], 'حقول ما بتغيّرش البصمة: ' + blind.join(' · '));
});

// ── البصمة مش كافية لوحدها: الفهرس نفسه لازم يتبني من جديد ──────────────────────
test('الفهرس بيتبني من جديد بعد التغيير (كائن جديد بنفس المرجع)', () => {
  const d = baseData();
  const first = idx.getOrBuildAIIndex(d);
  assert.equal(idx.getOrBuildAIIndex(d), first, 'بلا تغيير: لازم يرجّع نفس الكائن (كاش)');
  d.invoices[0].items[0].costAtSale = 140;
  const second = idx.getOrBuildAIIndex(d);
  console.log(`      نفس المرجع بعد تغيير تكلفة سطر: كائن جديد؟ ${second !== first}`);
  assert.notEqual(second, first, 'الفهرس رجع الكاش القديم بعد تغيير بياناته');
  assert.equal(second.invoices[0].items[0].costAtSale, 140, 'الفهرس الجديد لسه شايف الرقم القديم');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
