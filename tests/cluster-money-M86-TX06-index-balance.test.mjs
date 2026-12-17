/**
 * حارس عنقود الفلوس — رصيد العميل في فهرس المساعد = رصيد الشاشة (M-86 · TX-06).
 *
 * العيب (تقرير ١٢ ديسمبر): `src/lib/ai/indexCache.ts` كان فيه **نسخة تانية** من معادلة رصيد
 * العميل بتجمع كل صف بـ`toAmount`، والدالة الموحدة `getCustomerBalance` بتستبعد الصف اللي فيه
 * مبلغ غير مقروء وتسمّيه. فعميل عنده فاتورة سطرها «150-200» كان رصيده في المساعد ١٬٠٠٠ وفي
 * شاشة الرصيد ٠٫٠٠ — رقمين لحقيقة واحدة على شاشتين.
 *
 * الحارس بيقيس **الرقم** من الدالتين على نفس البيانات، ويطبع الفرق بالجنيه لكل عميل.
 *
 * التشغيل: node tests/cluster-money-M86-TX06-index-balance.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `cluster-bal-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { getOrBuildAIIndex } from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/indexCache.ts'))};
export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const M = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const DAY = '2026-12-09';
const cust = (id, name, openingBalance = 0) => ({ id, name, phone: '', region: '', address: '', status: 'active', openingBalance });

function data() {
  return {
    customers: [
      cust('c1', 'سليم'),
      cust('c2', 'فاتورة سطرها غير مقروء'),
      cust('c3', 'مرتجع استرداده غير مقروء'),
      cust('c4', 'تحصيل غير مقروء'),
      cust('c5', 'مرتجع إجماليه غايب')
    ],
    representatives: [],
    products: [],
    invoices: [
      // c1: كل حاجة مقروءة ⇒ 1000 − 200 − 100 = 700
      { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'سليم', date: DAY, subtotal: 1000, discount: 0, total: 1000, paidAmount: 0, notes: '', items: [] },
      // c2: سطر سعره «150-200» ⇒ المستند كله مستبعد من الرصيد (مسمّى) ⇒ 0
      { id: 'i2', number: 'INV-2', customerId: 'c2', customerName: 'فاتورة سطرها غير مقروء', date: DAY, subtotal: 1000, discount: 0, total: 1000, paidAmount: 0, notes: '', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: '150-200', total: 1000 }] },
      // c3: فاتورة سليمة 1000، ومرتجع استرداده غير مقروء ⇒ المرتجع كله مستبعد ⇒ 1000
      { id: 'i3', number: 'INV-3', customerId: 'c3', customerName: 'مرتجع استرداده غير مقروء', date: DAY, subtotal: 1000, discount: 0, total: 1000, paidAmount: 0, notes: '', items: [] },
      // c4: فاتورة 1000، تحصيل 200 مبلغه غير مقروء ⇒ التحصيل مستبعد ⇒ 1000
      { id: 'i4', number: 'INV-4', customerId: 'c4', customerName: 'تحصيل غير مقروء', date: DAY, subtotal: 1000, discount: 0, total: 1000, paidAmount: 0, notes: '', items: [] },
      // c5: فاتورة 1000، مرتجع إجماليه NULL ⇒ المرتجع مستبعد ⇒ 1000
      { id: 'i5', number: 'INV-5', customerId: 'c5', customerName: 'مرتجع إجماليه غايب', date: DAY, subtotal: 1000, discount: 0, total: 1000, paidAmount: 0, notes: '', items: [] }
    ],
    collections: [
      { id: 'col1', customerId: 'c1', date: DAY, amount: 200 },
      { id: 'col4', customerId: 'c4', date: DAY, amount: 'غير محدد' }
    ],
    returns: [
      { id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'سليم', date: DAY, total: 100, refundAmount: 0, totalCost: 40, items: [] },
      { id: 'r3', invoiceId: 'i3', customerId: 'c3', customerName: 'مرتجع استرداده غير مقروء', date: DAY, total: 300, refundAmount: 'غير محدد', totalCost: 100, items: [] },
      { id: 'r5', invoiceId: 'i5', customerId: 'c5', customerName: 'مرتجع إجماليه غايب', date: DAY, total: null, refundAmount: 0, totalCost: 0, items: [] }
    ],
    stockReceipts: [], payments: [], representativeReturns: [], stockMovements: [], auditLogs: []
  };
}

console.log('\n=== عنقود الفلوس: رصيد العميل في المساعد = رصيد الشاشة (M-86 · TX-06) ===\n');

function pairs() {
  const d = data();
  const index = M.getOrBuildAIIndex(d);
  return d.customers.map(c => ({
    id: c.id,
    name: c.name,
    screen: M.getCustomerBalance(c, d),
    ai: index.customerBalanceById.get(c.id)
  }));
}

test('كل عميل: الرصيد اللي المساعد بيقراه = الرصيد اللي الشاشة بتحسبه', () => {
  const rows = pairs();
  for (const r of rows) console.log(`      ${r.id} ${r.name}: شاشة ${r.screen} · مساعد ${r.ai} · فرق ${Number(r.ai) - Number(r.screen)}`);
  const off = rows.filter(r => Number(r.ai) !== Number(r.screen));
  assert.deepEqual(off.map(r => r.id), [], 'أرصدة مختلفة: ' + off.map(r => `${r.id}(${r.ai} ≠ ${r.screen})`).join(' · '));
});

test('ضابط: العميل السليم 700.00 في الاتنين (الفهرس مش متعطّل)', () => {
  const c1 = pairs().find(r => r.id === 'c1');
  assert.equal(c1.ai, 700);
  assert.equal(c1.screen, 700);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
