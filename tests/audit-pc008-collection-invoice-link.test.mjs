/**
 * PC-008 (قرار ١٤ ديسمبر): التحصيل من شاشة «التحصيلات» كان بيتحفظ بلا `invoiceId` أبداً —
 * الفلوس اتقبضت والفاتورة بتطبع «مدفوع 0.00 · المتبقي 200».
 * PC-051: تحصيل مربوط بفاتورة مش بتاعة نفس العميل كان يعدّي.
 *
 * القياس: تحصيل ٢٠٠ مربوط بالفاتورة ⇒ الورقة تطبع «مدفوع 200.00» و«متبقي 0.00»،
 * وتحصيل على فاتورة عميل تاني ⇒ مرفوض بالاسم ومفيش صف اتكتب.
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
  customers: [
    { id: 'c1', name: 'عميل أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now },
    { id: 'c2', name: 'عميل تاني', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }
  ],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 50, unitCost: 100, receiptId: 'rcpt1', date: '2026-01-01' }], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `pc008-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل أول', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 250));
const inv = (db.loadAllData().invoices || [])[0];

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ١) تحصيل مربوط بالفاتورة
const linkedOk = await act(async () => await api.addCollection({ customerId: 'c1', customerName: 'عميل أول', amount: 200, invoiceId: inv.id, date: today, notes: '' }, { overpayConfirmed: true }));
await new Promise((r) => setTimeout(r, 250));
const stored = (db.loadAllData().collections || [])[0] || {};
console.log(`  التحصيل المخزَّن: ${JSON.stringify({ amount: stored.amount, invoiceId: stored.invoiceId })}`);
eq('١) التحصيل اتحفظ مربوطاً بالفاتورة', String(stored.invoiceId || ''), String(inv.id));

// الورق
const printOut = path.join(ROOT, 'node_modules', '.tmp', `pc008print-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/invoicePrint.ts')], bundle: true, format: 'esm', platform: 'node', outfile: printOut, logLevel: 'silent', jsx: 'automatic', loader: { '.ttf': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' } });
const { buildInvoiceSheet } = await import(printOut);
const sheet = buildInvoiceSheet((db.loadAllData().invoices || [])[0], db.loadAllData());
const flat = JSON.stringify(sheet.options || {});
console.log(`  الورق: ${(sheet.options?.notes || []).join(' | ')}`);
eq('٢) الورقة بتقول مدفوع ٢٠٠', /المدفوع على الفاتورة 200\.00/.test(flat), true);
eq('٣) والمتبقي ٠', /المتبقي عليها 0\.00/.test(flat), true);

// ٢) تحصيل على فاتورة عميل تاني
alerts.length = 0;
const wrongOk = await act(async () => await api.addCollection({ customerId: 'c2', customerName: 'عميل تاني', amount: 50, invoiceId: inv.id, date: today, notes: '' }, { overpayConfirmed: true }));
await new Promise((r) => setTimeout(r, 200));
const msg = String(alerts.slice(-1)[0] || '');
console.log(`  فاتورة عميل تاني: ok=${wrongOk} · ${JSON.stringify(msg.slice(0, 100))}`);
eq('٤) التحصيل على فاتورة عميل تاني مرفوض', wrongOk, false);
eq('٥) والرسالة بتسمّي الفاتورة والعميل', /مش للعميل/.test(msg), true);
eq('٦) ومفيش صف زيادة', (db.loadAllData().collections || []).length, 1);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
