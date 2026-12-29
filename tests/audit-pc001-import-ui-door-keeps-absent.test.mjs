/** PC-001 (مقاس ١٤ ديسمبر): الاستيراد من باب الواجهة (`importFromJSONAsync`) بيمسح الجداول الغايبة. */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
db.saveAllData({
  customers: [{ id: 'c1', name: 'مزارع أ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: '', region: '', notes: '', createdAt: D, updatedAt: D }],
  products: [{ id: 'p1', name: 'صنف أ', unit: 'كيس', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 5, createdAt: D, updatedAt: D }],
  invoices: [{ id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 100, total: 100 }], subtotal: 100, discount: 0, total: 100, notes: '', date: D, createdAt: D, updatedAt: D }],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع أ', amount: 30, invoiceId: 'inv1', date: D, notes: '', createdAt: D }],
  returns: [{ id: 'ret1', invoiceId: 'inv1', customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60 }], total: 100, totalCost: 60, date: D, notes: '', createdAt: D }],
  stockReceipts: [], inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 5, unitCost: 60, receiptId: 'r0', date: D }],
  representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 60, total: 60 }], totalValue: 60, paidAmount: 0, date: D, notes: '', createdAt: D }],
  payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب أ', amount: 50, date: D, notes: '', createdAt: D }],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل الأمل', phone: '0100', address: 'عنوان', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
});
const before = db.loadAllData();
console.log(`قبل: مرتجعات=${before.returns.length} · دفعات=${before.payments.length} · طبقات=${before.inventoryLayers.length} · تحصيلات=${before.collections.length} · اسم المحل=${JSON.stringify(before.settings.name)}`);
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
const store = new Map(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = { getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }), dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p), dbImportJson: async (json, absent) => db.importJson(json, absent, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }), licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }), showMessageSync: () => {}, showConfirmSync: () => true };
const out = path.join(ROOT, 'node_modules', '.tmp', `pc001-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { importFromJSONAsync, absentTablesInImportJson } from ${JSON.stringify(path.join(ROOT, 'src/db/storage.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' } });
const { importFromJSONAsync, absentTablesInImportJson } = await import(out);
const phoneFile = JSON.stringify({
  customers: [{ id: 'c1', name: 'عميل الموبايل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  products: [{ id: 'p1', name: 'صنف الموبايل', unit: 'كيس', purchasePrice: 10, salePrice: 20, minStock: 0, currentStock: 1, createdAt: D, updatedAt: D }],
  invoices: [{ id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'عميل الموبايل', items: [{ productId: 'p1', productName: 'صنف الموبايل', quantity: 1, unitPrice: 100, total: 100 }], subtotal: 100, discount: 0, total: 100, notes: '', date: D, createdAt: D, updatedAt: D }]
});
const absent = absentTablesInImportJson(phoneFile);
console.log(`الجداول الغايبة كما بتشوفها الواجهة: ${JSON.stringify(absent)}`);
const res = await importFromJSONAsync(phoneFile);
const after = db.loadAllData();
console.log(`الاستيراد: success=${res.success} · تحذيرات=${JSON.stringify(res.warnings || [])}`);
console.log(`بعد: مرتجعات=${after.returns.length} · دفعات=${after.payments.length} · طبقات=${after.inventoryLayers.length} · تحصيلات=${after.collections.length} · اسم المحل=${JSON.stringify(after.settings.name)} · عملاء=${after.customers.length}`);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
eq('١) الاستيراد نجح', res.success, true);
eq('٢) مرتجعات العملاء فضلت', after.returns.length, 1);
eq('٣) دفعات المناديب فضلت', after.payments.length, 1);
eq('٤) طبقات المخزون فضلت', after.inventoryLayers.length, 1);
eq('٥) التحصيلات فضلت', after.collections.length, 1);
eq('٦) اسم المحل فضل زي ما هو', after.settings.name, 'محل الأمل');
eq('٧) بيانات الملف دخلت (اسم العميل بقى من الملف)', after.customers[0].name, 'عميل الموبايل');
eq('٨) الواجهة شافت الغياب قبل التطبيع', absent.includes('returns') && absent.includes('payments') && absent.includes('settings'), true);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
