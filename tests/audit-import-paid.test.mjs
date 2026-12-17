/**
 * حارس استيراد `paid` — المدفوع في ملف الموبايل ما يضيعش بصامت.
 *
 * ملف الموبايل: فاتورة ١٠٠٠ فيها `paid: 200` **بلا سطر تحصيل**. قبل الإصلاح الاستيراد بيقبل الملف،
 * الرصيد يطلع ١٠٠٠ والصح ٨٠٠. بعد الإصلاح بيتولّد سطر تحصيل ٢٠٠ مربوط بالفاتورة والرصيد ٨٠٠.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);
db.saveAllData({
  customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  dbImportJson: async (json) => { const parsed = JSON.parse(json); const r = db.saveAllData(parsed); return { success: r.success !== false, message: r.error }; },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  showMessageSync: () => {}, showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `paidimport-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { importFromJSONAsync } from ${JSON.stringify(path.join(ROOT, 'src/db/storage.ts'))}; export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const { importFromJSONAsync, getCustomerBalance } = await import(out);

const phoneBackup = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 40, createdAt: now, updatedAt: now }],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
    items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 100, total: 1000, costAtSale: 60 }],
    subtotal: 1000, discount: 0, total: 1000, notes: '', date: today, createdAt: now, updatedAt: now,
    paid: 200 // ← حقل الموبايل: مدفوع ٢٠٠ بلا سطر تحصيل
  }],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }
};

const res = await importFromJSONAsync(JSON.stringify(phoneBackup));
await new Promise((r) => setTimeout(r, 400));
const data = db.loadAllData();
const cols = (data.collections || []).filter((c) => String(c.invoiceId) === 'i1');
const balance = getCustomerBalance({ id: 'c1', name: 'عميل', openingBalance: 0 }, data);

console.log(JSON.stringify({
  'الاستيراد': { success: res.success, message: res.message },
  'تحصيلات على الفاتورة': cols.map((c) => ({ amount: c.amount, notes: c.notes })),
  'رصيد العميل': balance,
  'المتوقع': 800
}, null, 1));

assert.equal(res.success, true, 'الاستيراد نجح');
assert.equal(cols.length, 1, 'اتولّد سطر تحصيل واحد للفاتورة');
assert.equal(Number(cols[0].amount), 200, 'المبلغ ٢٠٠ مش صفر ولا ١٠٠٠');
assert.equal(balance, 800, 'الرصيد ٨٠٠ مش ١٠٠٠');
console.log('\nPASS: المدفوع في ملف الموبايل بقى يدخل الرصيد من مساره الطبيعي.');
process.exit(0);
