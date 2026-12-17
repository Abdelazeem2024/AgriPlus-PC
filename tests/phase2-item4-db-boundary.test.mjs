/**
 * المرحلة 2 — البند 4 (تكملة): التحويل المركزي عند حدود البيانات، مقيساً من مسار القاعدة نفسه.
 *
 * الحالة التي يشكو منها المحل: مبالغ كُتبت بأرقام عربية أو بفواصل آلاف (نسخة قديمة/استيراد) تصل
 * نصاً إلى الحسابات. القاعدة: ما يخرج من القاعدة رقم، وما يُكتب فيها رقم — وليس مجرد Number داخل جمع.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = Module.createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmpBundle = path.join(os.tmpdir(), `agri-p2-4-db-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/accounting.ts'))};`,
    resolveDir: path.resolve('src/lib'),
    loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmpBundle
});
const acct = await import(pathToFileURL(tmpBundle).href);
try { fs.unlinkSync(tmpBundle); } catch {}

console.log('\n=== المرحلة 2 / البند 4: حدّ البيانات (القاعدة) ===\n');

const { db } = loadDbModule({ tag: 'p2-4-boundary' });
const dbPath = db.getDbPath();
const raw = (sql, ...args) => { const d = new DatabaseSync(dbPath); try { return d.prepare(sql).get(...args); } finally { d.close(); } };

// 1) حمولة فيها مبالغ نصية: ما يُكتب في القاعدة لازم يكون أرقاماً
const payload = basePayload({
  customers: [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: '١٠٠٠', createdAt: '2026-11-02T09:15:00.000Z', updatedAt: '2026-11-02T09:15:00.000Z' }],
  invoices: [
    { id: 'i1', number: 'INV-A-1', customerId: 'c1', customerName: 'مزارع', items: [{ productId: 'p1', productName: 'مبيد', quantity: '2', unitPrice: '750', total: '1500', costAtSale: '٨٠٠' }], subtotal: '1500', discount: '0', total: '1500', notes: '', date: '2026-11-02', createdAt: '2026-11-02T09:15:00.000Z', updatedAt: '2026-11-02T09:15:00.000Z' },
    { id: 'i2', number: 'INV-A-2', customerId: 'c1', customerName: 'مزارع', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: '1000.50', total: '2,001.00', costAtSale: '800' }], subtotal: '2,001.00', discount: '0', total: '2,001.00', notes: '', date: '2026-11-03', createdAt: '2026-11-03T09:15:00.000Z', updatedAt: '2026-11-03T09:15:00.000Z' }
  ],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع', amount: '٩٠٠', invoiceId: '', date: '2026-11-04', notes: '', createdAt: '2026-11-04T09:15:00.000Z' }],
  returns: [{ id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: '300', total: '300', costAtSale: '800' }], total: '300', totalCost: '800', refundAmount: '١٠٠', date: '2026-11-05', notes: '', createdAt: '2026-11-05T09:15:00.000Z' }]
});
const save = db.saveAllData(payload, { replaceAll: true });
assert.equal(save.success, true, 'الحفظ رُفض: ' + JSON.stringify(save.refusals || save.error));

test('4ب.1 الحفظ يكتب أرقاماً لا نصوصاً (العميل والفواتير والتحصيل والمرتجع)', () => {
  assert.equal(raw('SELECT opening_balance AS v FROM customers WHERE id = ?', 'c1').v, 1000);
  assert.equal(raw('SELECT total AS v FROM invoices WHERE id = ?', 'i1').v, 1500);
  assert.equal(raw('SELECT total AS v FROM invoices WHERE id = ?', 'i2').v, 2001);
  assert.equal(raw('SELECT amount AS v FROM collections WHERE id = ?', 'col1').v, 900);
  assert.equal(raw('SELECT total AS v FROM returns WHERE id = ?', 'ret1').v, 300);
  assert.equal(raw('SELECT refund_amount AS v FROM returns WHERE id = ?', 'ret1').v, 100);
});

test('4ب.2 بنود الفاتورة تُكتب بأرقام (costAtSale عربي يصبح 800)', () => {
  const stored = JSON.parse(raw('SELECT items_json AS v FROM invoices WHERE id = ?', 'i1').v);
  assert.equal(stored[0].total, 1500);
  assert.equal(stored[0].costAtSale, 800);
  assert.equal(typeof stored[0].quantity, 'number');
});

test('4ب.3 ما يُقرأ من القاعدة رقم: رصيد العميل 1000 + (1500+2001) − 900 − 300 + 100 = 3401', () => {
  const data = db.loadAllData();
  const customer = data.customers.find(c => c.id === 'c1');
  assert.equal(typeof customer.openingBalance, 'number');
  assert.equal(acct.getCustomerBalance(customer, data), 3401);
});

test('4ب.4 صف قديم مكتوب نصاً في القاعدة (قبل الإصلاح) يُقرأ رقماً عند الفتح', () => {
  const d = new DatabaseSync(dbPath);
  try {
    d.prepare("UPDATE customers SET opening_balance = '٢٬٠٠٠' WHERE id = 'c1'").run();
    d.prepare("UPDATE invoices SET total = '1,500', subtotal = '1,500' WHERE id = 'i1'").run();
    d.prepare("UPDATE collections SET amount = '900.50' WHERE id = 'col1'").run();
  } finally { d.close(); }
  const data = db.loadAllData();
  const customer = data.customers.find(c => c.id === 'c1');
  const inv = data.invoices.find(i => i.id === 'i1');
  const col = data.collections.find(c => c.id === 'col1');
  assert.equal(customer.openingBalance, 2000);
  assert.equal(inv.total, 1500);
  assert.equal(col.amount, 900.5);
  assert.equal(typeof inv.items[0].total, 'number', 'بنود الفاتورة المقروءة ليست أرقاماً');
});

// القاعدة بعد قرار 10 ديسمبر: المبلغ غير المقروء يُسمّى ولا يُحسب صفراً — فالتحميل يبقيه نصاً
// («غير محدد» ليست صفراً، و«150-200» ليست −150200)، والسطح اللي بيستخدم المبلغ هو اللي بيسمّيه.
test('4ب.5 نص بلا أي رقم يفضل نصاً ولا يتحوّل صفراً ولا يرمي', () => {
  const d = new DatabaseSync(dbPath);
  try { d.prepare("UPDATE collections SET amount = 'غير محدد' WHERE id = 'col1'").run(); } finally { d.close(); }
  const data = db.loadAllData();
  assert.equal(data.collections.find(c => c.id === 'col1').amount, 'غير محدد');
});

test('4ب.6 تكلفة غير معروفة (null) تبقى غير معروفة ولا تصبح صفراً', () => {
  const d = new DatabaseSync(dbPath);
  try {
    d.prepare("UPDATE invoices SET items_json = ? WHERE id = 'i2'").run(JSON.stringify([{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 1000.5, total: 2001, costAtSale: null }]));
  } finally { d.close(); }
  const data = db.loadAllData();
  const item = data.invoices.find(i => i.id === 'i2').items[0];
  assert.equal(item.costAtSale, null, 'التكلفة غير المعروفة تحوّلت إلى ' + JSON.stringify(item.costAtSale));
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
if (failed > 0) process.exit(1);
