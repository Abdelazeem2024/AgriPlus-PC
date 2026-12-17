/**
 * المرحلة 2 — M-88: مرتجع صنف بلا بيع في نفس المدى خسارة تُحسب في جدول الأصناف كما في جدول العملاء.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-m88-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/ai/queryExecutor.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const mod = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch {}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const data = {
  customers: [{ id: 'c1', name: 'مزارع أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
  representatives: [],
  products: [
    { id: 'p1', name: 'مبيد حشري', category: 'insecticide', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 5, notes: '', createdAt: DAY, updatedAt: DAY },
    { id: 'p2', name: 'سماد ورقي', category: 'fertilizer', purchasePrice: 120, salePrice: 200, minStock: 0, currentStock: 5, notes: '', createdAt: DAY, updatedAt: DAY }
  ],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع أول', date: '2026-12-02', notes: '',
    items: [{ productId: 'p1', productName: 'مبيد حشري', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60 }],
    subtotal: 100, discount: 0, total: 100, createdAt: '2026-12-02', updatedAt: '2026-12-02' }],
  returns: [{ id: 'r1', customerId: 'c1', customerName: 'مزارع أول', date: '2026-12-05', notes: '',
    items: [{ productId: 'p2', productName: 'سماد ورقي', quantity: 1, unitPrice: 200, total: 200, costAtSale: 120 }],
    total: 200, totalCost: 120, refundAmount: 0, createdAt: '2026-12-05' }],
  collections: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
};

const clause = {
  raw: 'أعلى الأصناف ربحية', normalized: '', tokens: [], intent: 'top_profitable_products', confidence: 1,
  dateRange: null, comparisonPair: null, entities: { excludedCustomers: [] }, conceptHits: {}
};
const index = {
  fingerprint: 'probe', customers: [], representatives: [], products: [], invoices: [],
  invoicesByNumber: new Map(), invoicesById: new Map(), invoicesByCustomerId: new Map(),
  collectionsByCustomerId: new Map(), returnsByCustomerId: new Map(),
  customerLastCollectionDate: new Map(), customerLastInvoiceDate: new Map(), customerBalanceById: new Map()
};
const toNum = (t) => parseFloat(String(t).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/\u066B/g, '.').replace(/[^\d.\-]/g, ''));

console.log('\n=== M-88: جدول الأصناف وجدول العملاء ===\n');

await test('مرتجع بلا بيع يظهر خسارة في جدول الأصناف: المجموع −40', async () => {
  const out = mod.executeParsedClause(clause, data, index, { profitUnlocked: true });
  const table = out.result.table;
  assert.ok(table, 'لا جدول: ' + JSON.stringify(out.result.summary));
  const total = table.rows.reduce((s, r) => s + (toNum(r[r.length - 1]) || 0), 0);
  assert.equal(total, -40, 'المجموع ' + total + ' لا -40: ' + JSON.stringify(table.rows));
});

await test('الصف السلبي موجود باسم الصنف لا يُسقط', async () => {
  const out = mod.executeParsedClause(clause, data, index, { profitUnlocked: true });
  const row = out.result.table.rows.find(r => String(r[0]).includes('سماد'));
  assert.ok(row, 'الصف مفقود: ' + JSON.stringify(out.result.table.rows));
  assert.equal(toNum(row[row.length - 1]), -80, 'ربح الصنف ' + row[row.length - 1]);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
