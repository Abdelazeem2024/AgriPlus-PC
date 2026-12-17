/**
 * قياس (قرار المالك ١٦ ديسمبر، بند ٣): «المرتجع الملغي القديم» — بيسرّب رقم في أي إجمالي؟
 *
 * السيناريو: مرتجع حقيقي من الشاشة، وبعدين **تعليم `cancelled` مباشرة في القاعدة** (زي ما نسخة
 * قديمة كانت بتعمل)، وبعدها قراءة كل سطح: المخزون · قيمة الرف · إعادة البناء · صافي التحصيلات ·
 * رصيد العميل · كشف المندوب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
const out = path.join(ROOT, 'node_modules', '.tmp', `legacy-cancel-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { getInventoryValuationAsOf } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))}; export { getNetCollections } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))}; export { liveReturns } from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const lib = await import(out).catch(() => ({}));
try { fs.unlinkSync(out); } catch { /* ignore */ }

const today = new Date().toLocaleDateString('en-CA');
const initialData = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: today, updatedAt: today }],
  representatives: [], products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: today, updatedAt: today }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: new Date().toISOString()
};

const { ctx, settle, saveCalls } = await mountAppProvider({ initialData });
const store = ctx();
const last = () => saveCalls[saveCalls.length - 1] || initialData;

await store.addStockReceipt({ representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitCost: 100, total: 1000 }], totalValue: 1000, date: today, notes: '' });
await settle(120);
await store.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 4, unitPrice: 200, total: 800 }], subtotal: 800, discount: 0, total: 800, notes: '', date: today }, 0);
await settle(120);
const inv = (last().invoices || [])[0];
await store.addCollection({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, amount: 300, notes: '', date: today });
await settle(120);
await store.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes: '', date: today });
await settle(150);
const ret = (last().returns || [])[0];

const snap = (label) => {
  const d = last();
  const shelf = Math.round((d.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
  const stock = Number((d.products || [])[0]?.currentStock || 0);
  const rebuilt = lib.getInventoryValuationAsOf ? lib.getInventoryValuationAsOf({
    invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [],
    returns: d.returns || [], repReturns: d.representativeReturns || [], layers: d.inventoryLayers || [], date: today, boundary: 'end'
  }).value : null;
  const net = lib.getNetCollections ? lib.getNetCollections(d.collections || [], d.returns || []) : null;
  const live = lib.liveReturns ? lib.liveReturns(d.returns || []).length : null;
  return { label, stock, shelf, rebuilt, netCollections: net, liveReturns: live, returnsCount: (d.returns || []).length };
};

const beforeData = JSON.parse(JSON.stringify(last()));
const before = snap('قبل التعليم');
// تعليم الإلغاء مباشرة في البيانات — زي نسخة قديمة (بلا أي إصلاح للمخزون)
await store.updateReturn(ret.id, { ...Object.fromEntries(Object.entries(ret).filter(([k]) => !['id', 'createdAt', 'totalCost'].includes(k))), cancelled: true, cancelReason: 'بيانات قديمة', cancelledAt: today });
await settle(180);
const after = snap('بعد التعليم (بإصلاح AGP-268)');

// الحالة القديمة الحقيقية: الصف ملغي والمخزون **ما اترجعش** — نعيد بناءها يدوياً على البيانات
const legacy = { ...beforeData, returns: (beforeData.returns || []).map((r) => ({ ...r, cancelled: true, cancelReason: 'بيانات قديمة', cancelledAt: today })) };
const legacySnap = (() => {
  const d = legacy;
  const shelf = Math.round((d.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
  const rebuilt = lib.getInventoryValuationAsOf ? lib.getInventoryValuationAsOf({
    invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [],
    returns: d.returns || [], repReturns: d.representativeReturns || [], layers: d.inventoryLayers || [], date: today, boundary: 'end'
  }).value : null;
  const net = lib.getNetCollections ? lib.getNetCollections(d.collections || [], d.returns || []) : null;
  return { label: 'صف ملغي والمخزون ما اترجعش (بيانات قديمة)', stock: Number((d.products || [])[0]?.currentStock || 0), shelf, rebuilt, netCollections: net };
})();

console.log(JSON.stringify({ before, after, legacySnap }, null, 1));
process.exit(0);
