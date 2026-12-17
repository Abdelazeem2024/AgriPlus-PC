/**
 * حارس كسر المراجع — **مسار التاريخ**: تعديل فاتورة بتاريخ ماضي.
 *
 * المشهد (قياس المراجع): استلام ١٠×٦٠ + ١٠×٧٠ بتاريخ ١١/١٢ · فاتورة ١٢ بتاريخ ١١/١٢ ·
 * **تعديل الفاتورة لـ١٠** (الطبقة بتتعاد ترقيمها وبتاخد رقم الفاتورة بدل الاستلام).
 * الصح: تقييم آخر ١١/١٢ = ١٠ وحدات × ٧٠ = **٧٠٠** (وآخر المخزون في ورقة الفترة نفس الرقم).
 * قبل الإصلاح: **١٣١٦٫٦٧** — الطبقة (٦١٦٫٦٧) والاستلامان (١٣٠٠) بيتحسبوا كأصول مع بعض.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const today = new Date().toLocaleDateString('en-CA');
const past = '2026-12-11';
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: past, updatedAt: past }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 8, createdAt: past, updatedAt: past }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 100, total: 1000, costAtSale: 60 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: past, createdAt: past, updatedAt: past }],
  collections: [], returns: [], stockReceipts: [
    { id: 'r1', representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitCost: 60, total: 600 }], totalValue: 600, paidAmount: 0, date: past, notes: '', createdAt: past },
    { id: 'r2', representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitCost: 70, total: 700 }], totalValue: 700, paidAmount: 0, date: past, notes: '', createdAt: past }
  ],
  // بعد التعديل لـ١٠: طبقة واحدة معاد ترقيمها
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 10, unitCost: 61.6667, receiptId: 'INV-1', date: past, seq: 1 }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: past
});
const out = path.join(ROOT, 'node_modules', '.tmp', `ph-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { getInventoryValuationAsOf, getPeriodValuationBasis } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react','react-dom','react/jsx-runtime'] });
import assert from 'node:assert/strict';
const { getInventoryValuationAsOf, getPeriodValuationBasis } = await import(out);
const d = db.loadAllData();
const base = { layers: d.inventoryLayers || [], invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: [], returns: [], repReturns: [] };
const v = getInventoryValuationAsOf({ ...base, date: past, boundary: 'end' });
const basis = getPeriodValuationBasis({ ...base, fromDate: past, toDate: past });
const withToday = { ...base, receipts: [...(base.receipts || []), { id: 'r3', representativeName: 'مورد', date: today, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 90, total: 450 }], totalValue: 450, paidAmount: 0, notes: '', createdAt: today }] };
const v2 = getInventoryValuationAsOf({ ...withToday, date: past, boundary: 'end' });
const rows = { 'تقييم ١١/١٢': v.value, 'آخر المخزون في الورقة': basis.closing && basis.closing.value, 'تقييم ١١/١٢ بعد استلام النهاردة': v2.value };
console.log(JSON.stringify(rows, null, 1));
assert.equal(rows['تقييم ١١/١٢'], 700, 'تقييم ١١/١٢ بعد التعديل = 10×70 = 700');
assert.equal(rows['آخر المخزون في الورقة'], 700, 'ورقة الفترة تقرأ نفس الرقم');
assert.equal(rows['تقييم ١١/١٢ بعد استلام النهاردة'], 700, 'حركة بتاريخ النهاردة ما تغيّرش رقم يوم ١١/١٢');
console.log('\nPASS: مسار التاريخ ما بعدّش الطبقة والاستلام مع بعض بعد إعادة الترقيم.');
process.exit(0);
