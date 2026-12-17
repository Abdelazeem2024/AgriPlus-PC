/**
 * PC-011 (قرار ١٤ ديسمبر): «المتبقي على الفاتورة» في الورق كان بيتجاهل مرتجعات الفاتورة.
 * مقاس: فاتورة ٢٠٠ وعليها مرتجع ١٠٠ ⇒ الورقة كانت تطبع «المتبقي 200» بدل ١٠٠.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `pc011-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/invoicePrint.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', loader: { '.ttf': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' } });
const { buildInvoiceSheet } = await import(out);
assert.equal(typeof buildInvoiceSheet, 'function', 'buildInvoiceSheet مش موجودة');

const D = '2026-12-13';
const invoice = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }],
  subtotal: 200, discount: 0, total: 200, date: D, notes: '', createdAt: D, updatedAt: D
};
const data = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [], products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: D, updatedAt: D }],
  invoices: [invoice], collections: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  returns: [{ id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 0.5, unitPrice: 200, total: 100 }], total: 100, totalCost: 50, refundAmount: 0, date: D, notes: '', createdAt: D }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'M' },
  trialStart: D
};
const sheet = buildInvoiceSheet(invoice, data);
assert.equal(sheet.ok, true, 'الورقة ما اتبناتش: ' + (sheet.message || ''));
const lines = (sheet.options && (sheet.options.notes || sheet.options.footerLines)) || [];
const flat = JSON.stringify(sheet.options);
console.log('  سطور الورقة: ' + (lines || []).join(' | '));
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
eq('١) الورقة بتقول المتبقي ١٠٠ (٢٠٠ − مرتجع ١٠٠)', /المتبقي عليها 100\.00/.test(flat), true);
eq('٢) ومابتقولش ٢٠٠', /المتبقي عليها 200\.00/.test(flat), false);
eq('٣) وبتسمّي المرتجعات', /بعد مرتجعات بقيمة 100\.00/.test(flat), true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
