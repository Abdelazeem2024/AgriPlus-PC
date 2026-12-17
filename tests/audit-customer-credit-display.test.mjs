/**
 * تدقيق مستقل — الرصيد الدائن للعميل: يتعرض، ما يتحذّرش، ما يتحجبش (قرار المالك ١٣ ديسمبر).
 *
 * القياس على نفس الدوال اللي الشاشات بتستخدمها:
 *  - `customerCreditOnInvoice` (شاشة التعديل) على ثلاث حالات.
 *  - `getCustomerBalance` (كشف العميل) على مشهد حقيقي: فاتورة 600 والعميل دفع 1400 ⇒ -800،
 *    وشرط كشف العميل (`balance < -0.005`) بيتحقق، فالسطر «رصيد دائن للعميل» بيظهر.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `credit-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { customerCreditOnInvoice, invoiceCreditLine } from ${JSON.stringify(path.join(ROOT, 'src/lib/invoiceCredit.ts'))}; export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react']
});
const { customerCreditOnInvoice, invoiceCreditLine, getCustomerBalance } = await import(out);

const fmt = (n) => n.toFixed(2);
const cases = [
  { total: 1400, paid: 1000, expect: 0, why: 'مدين 400 — مفيش رصيد دائن' },
  { total: 1000, paid: 1000, expect: 0, why: 'مسدَّد بالظبط' },
  { total: 600, paid: 1400, expect: 800, why: 'دفع زيادة 800 بعد تخفيض الإجمالي' }
].map((c) => ({ ...c, got: customerCreditOnInvoice(c.total, c.paid), line: invoiceCreditLine(c.total, c.paid, fmt) }));

const now = new Date().toISOString();
const today = now.slice(0, 10);
const customer = { id: 'c1', name: 'عميل', openingBalance: 0, createdAt: now, updatedAt: now };
const data = {
  customers: [customer], representatives: [], products: [],
  invoices: [{ id: 'i1', customerId: 'c1', customerName: 'عميل', items: [], subtotal: 600, discount: 0, total: 600, notes: '', date: today, createdAt: now, updatedAt: now }],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'عميل', amount: 1400, invoiceId: 'i1', date: today, notes: '', createdAt: now }],
  returns: [], representativeReturns: [], payments: [], stockReceipts: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { currency: 'ج.م' }
};
const balance = getCustomerBalance(customer, data);
const statementShowsCredit = balance < -0.005;

console.log(JSON.stringify({ cases, statement: { balance, statementShowsCredit } }, null, 1));

assert.equal(cases[0].got, 0, 'المدين مش رصيد دائن');
assert.equal(cases[0].line, '', 'مافيش سطر رصيد دائن على فاتورة مدين');
assert.equal(cases[1].got, 0, 'المسدَّد بالظبط مش رصيد دائن');
assert.equal(cases[2].got, 800, 'الزيادة 800 تتسمّى رصيد دائن');
assert.equal(cases[2].line, 'رصيد دائن للعميل: 800.00', 'سطر الشاشة بيسمّي الرصيد الدائن برقمه');
assert.equal(balance, -800, 'كشف العميل: رصيد العميل -800 بعد دفع 1400 على فاتورة 600');
assert.equal(statementShowsCredit, true, 'كشف العميل بيعرض «رصيد دائن للعميل» (شرطه balance < -0.005)');
console.log('\nPASS: الرصيد الدائن بيتعرض باسمه في شاشة التعديل وفي كشف العميل — بلا تحذير وبلا حجب.');
process.exit(0);
