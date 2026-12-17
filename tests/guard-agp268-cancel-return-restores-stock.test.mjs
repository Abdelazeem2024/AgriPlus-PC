/**
 * AGP-268 (١٦ ديسمبر) — «إلغاء المرتجع = رجوع كامل» (قرار المالك).
 *
 * المقاس على البناء المسلَّم `04a47638`: بعد إلغاء مرتجع وحدة، الكمية فضلت ٨ وقيمة الرف فضلت
 * ٨٠٠، بينما إعادة البناء والأوراكل بيقولوا ١٠ و١٠٠٠. المرتجع الملغي معناه «المرتجع ده محصلش»،
 * فالمخزون والطبقة لازم يرجعوا لحالتهم قبل المرتجع — والسجل يفضل موجود بعمود `cancelled`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
const out = path.join(ROOT, 'node_modules', '.tmp', `agp268-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { getInventoryValuationAsOf } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { getInventoryValuationAsOf } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const today = new Date().toLocaleDateString('en-CA');
const initialData = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: today, updatedAt: today }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: today, updatedAt: today }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: new Date().toISOString()
};

const { ctx, settle, saveCalls } = await mountAppProvider({ initialData });
const store = ctx();
const last = () => saveCalls[saveCalls.length - 1] || initialData;
const shelf = () => Math.round((last().inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
const stock = () => Number((last().products || []).find((p) => p.id === 'p1')?.currentStock || 0);
const rebuilt = () => {
  const d = last();
  return getInventoryValuationAsOf({
    invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [],
    openingDocs: d.openingInventoryDocs || [], returns: d.returns || [], repReturns: d.representativeReturns || [],
    layers: d.inventoryLayers || [], date: today, boundary: 'end'
  }).value;
};

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

await store.addStockReceipt({ representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitCost: 100, total: 1000 }], totalValue: 1000, date: today, notes: '' });
await settle(120);
await store.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 4, unitPrice: 200, total: 800 }], subtotal: 800, discount: 0, total: 800, notes: '', date: today }, 0);
await settle(120);
const inv = (last().invoices || [])[0];
const beforeReturn = { shelf: shelf(), stock: stock() };

await store.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes: '', date: today });
await settle(150);
const ret = (last().returns || [])[0];
const afterReturn = { shelf: shelf(), stock: stock() };

const body = Object.fromEntries(Object.entries(ret).filter(([k]) => !['id', 'createdAt', 'totalCost'].includes(k)));
const cancelOk = await store.updateReturn(ret.id, { ...body, cancelled: true, cancelReason: 'اختبار رجوع كامل', cancelledAt: today });
await settle(180);
const afterCancel = { shelf: shelf(), stock: stock(), rebuilt: rebuilt() };

await test('المرتجع نزّل الكمية وقيمة الرف (تجهيز سليم)', () => {
  assert.equal(beforeReturn.stock, 6, 'المخزون قبل المرتجع غلط: ' + beforeReturn.stock);
  assert.equal(afterReturn.stock, 7, 'المرتجع ما زوّدش الكمية: ' + afterReturn.stock);
  assert.equal(afterReturn.shelf, 700, 'قيمة الرف بعد المرتجع غلط: ' + afterReturn.shelf);
});

await test('الإلغاء نجح والسجل فضل موجود بعمود cancelled', () => {
  assert.equal(cancelOk, true, 'الإلغاء فشل');
  const row = (last().returns || []).find((r) => r.id === ret.id);
  assert.ok(row, 'المرتجع اختفى من السجل');
  assert.equal(row.cancelled, true, 'عمود الإلغاء مش متسجّل');
});

await test('بعد الإلغاء: الكمية رجعت ٦ وقيمة الرف رجعت ٦٠٠', () => {
  assert.equal(afterCancel.stock, 6, 'الكمية ما رجعتش لحالتها قبل المرتجع: ' + afterCancel.stock);
  assert.equal(afterCancel.shelf, 600, 'قيمة الرف ما رجعتش: ' + afterCancel.shelf);
});

await test('الرف = إعادة البناء بعد الإلغاء (مفيش رقم تالت)', () => {
  assert.equal(afterCancel.shelf, afterCancel.rebuilt, `الرف ${afterCancel.shelf} ≠ إعادة البناء ${afterCancel.rebuilt}`);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
console.log(JSON.stringify({ beforeReturn, afterReturn, afterCancel }));
process.exit(failed === 0 ? 0 : 1);
