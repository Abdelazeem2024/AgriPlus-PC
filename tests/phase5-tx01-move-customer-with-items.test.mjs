/**
 * TX-01 — تغيير عميل الفاتورة من مسار تعديل الأصناف: التحصيل المرتبط بينتقل معها؟
 *
 * المقيس على المخزن الحقيقي ودالة الرصيد الحقيقية (`getCustomerBalance`):
 *  ١) الحوار بيسمّي العميلين والمبلغ
 *  ٢) عميل التحصيل بعد الحفظ = العميل الجديد (في الذاكرة وفي الحمولة اللي وصلت القرص)
 *  ٣) رصيد القديم صفر والجديد 40 (فاتورة 100 − تحصيل 60)، والمجموع ما يتغيّرش
 *
 * تشغيل من جذر الشجرة: node tests/phase5-tx01-move-customer-with-items.test.mjs
 */
import path from 'node:path';
import assert from 'node:assert/strict';
import { mountApp } from './helpers/appcontext-harness.mjs';

const esbuild = await import('esbuild');
const acctOut = path.join(process.cwd(), '.tx01-accounting.mjs');
await esbuild.build({
  entryPoints: [path.join(process.cwd(), 'src', 'lib', 'accounting.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: acctOut, logLevel: 'silent'
});
const { getCustomerBalance } = await import(acctOut);

const OLD = '2026-11-02T09:15:00.000Z';
const cust = (id, name) => ({ id, name, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD });
const INVOICE_ID = 'inv-tx01';
const DATA = {
  customers: [cust('c1', 'العميل القديم'), cust('c2', 'العميل الجديد')],
  representatives: [],
  products: [{ id: 'p1', name: 'مبيد تجريبي', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 100, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD }],
  invoices: [{
    id: INVOICE_ID, number: 'INV-TX01-0001', customerId: 'c1', customerName: 'العميل القديم',
    items: [{ id: 'l1', productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 100, total: 100, costAtSale: 100, discountSharePi: 0 }],
    subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD
  }],
  collections: [{ id: 'col-tx01', customerId: 'c1', customerName: 'العميل القديم', amount: 60, invoiceId: INVOICE_ID, date: '2026-11-02', notes: '', createdAt: OLD }],
  returns: [], stockReceipts: [], representativeReturns: [], payments: [],
  stockMovements: [{ id: 'sm1', productId: 'p1', productName: 'مبيد تجريبي', type: 'out', quantity: 1, reference: 'INV-TX01-0001', date: '2026-11-02', notes: 'بيع' }],
  inventoryLayers: [{ id: 'ly1', productId: 'p1', quantity: 9, unitCost: 100, receiptId: 'r1', date: '2026-11-01', seq: 1, createdAt: OLD }],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل المبيدات', phone: '0100', address: 'القاهرة', logo: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' },
  auditLogs: [], trialStart: new Date(Date.now() - 2 * 86400000).toISOString()
};

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const confirms = [];
const ctx = await mountApp({
  data: DATA,
  electronAPI: {
    showConfirmSync: (payload) => { confirms.push(String(payload && payload.message ? payload.message : payload)); return true; },
    dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-TX01-0002' })
  }
});
await ctx.flush(200);
const app = ctx.app();
const bal = (data, id) => {
  const c = (data.customers || []).find((x) => x.id === id);
  return c ? Number(getCustomerBalance(c, data)) : null;
};
const before = { old: bal(app.data, 'c1'), next: bal(app.data, 'c2') };

const saved = await app.updateInvoice(INVOICE_ID, {
  customerId: 'c2',
  customerName: 'العميل الجديد',
  items: [{ id: 'l1', productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 100, total: 100, costAtSale: 100 }]
}, { discount: 0 });
await ctx.flush(400);
const fresh = ctx.app();
const lastSave = ctx.saves.length ? ctx.saves[ctx.saves.length - 1] : null;
const diskData = lastSave ? { ...fresh.data, invoices: lastSave.invoices, collections: lastSave.collections } : fresh.data;
const colMem = ((fresh.data.collections || []).find((c) => c.id === 'col-tx01') || {});
const colDisk = ((lastSave && lastSave.collections) || []).find((c) => c.id === 'col-tx01') || {};

console.log('قبل:', JSON.stringify(before), '· الحفظ رجّع:', saved);
console.log('بعد: التحصيل في الذاكرة', colMem.customerId, '· على القرص', colDisk.customerId, '· الأرصدة', JSON.stringify({ old: bal(diskData, 'c1'), next: bal(diskData, 'c2') }));

test('١) الحوار بيسمّي العميلين والمبلغ', () => {
  assert.ok(confirms.length >= 1, 'مفيش حوار تأكيد');
  assert.match(confirms[0], /العميل القديم/, 'الحوار مش بيسمّي العميل القديم');
  assert.match(confirms[0], /العميل الجديد/, 'الحوار مش بيسمّي العميل الجديد');
  assert.match(confirms[0], /60/, 'الحوار مش بيقول المبلغ');
});

test('٢) التحصيل اتنقل مع الفاتورة في الذاكرة', () => {
  assert.equal(colMem.customerId, 'c2', 'التحصيل لسه على ' + colMem.customerId);
});

test('٣) التحصيل اتنقل في الحمولة اللي وصلت القرص', () => {
  assert.equal(colDisk.customerId, 'c2', 'الحمولة المحفوظة فيها التحصيل على ' + colDisk.customerId);
});

test('٤) رصيد القديم صفر والجديد 40', () => {
  assert.equal(bal(diskData, 'c1'), 0, 'رصيد العميل القديم: ' + bal(diskData, 'c1'));
  assert.equal(bal(diskData, 'c2'), 40, 'رصيد العميل الجديد: ' + bal(diskData, 'c2'));
});

test('٥) مجموع الرصيدين ما اتغيّرش', () => {
  assert.equal(bal(diskData, 'c1') + bal(diskData, 'c2'), 40, 'المجموع بعد: ' + (bal(diskData, 'c1') + bal(diskData, 'c2')));
});

await ctx.unmount();
const fs = await import('node:fs');
fs.rmSync(acctOut, { force: true });
console.log('\n' + (failed === 0 ? 'أخضر' : 'أحمر') + ': ' + passed + ' ناجح / ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
