/**
 * بنود ضعيفة — دفعة ٥: 204 (تعديل الفاتورة حتى ملاحظة يعيد طبقات التكلفة) · 202 (تاريخ الفاتورة ورقمها عند التعديل)
 * التشغيل: node tests/guard-weak-batch5.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 150, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [
    { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'open-1', date: '2026-12-01' },
    { id: 'L2', productId: 'p1', quantity: 5, unitCost: 120, receiptId: 'open-1', date: '2026-12-01' }
  ],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + (db.loadAllData().invoices.length + 1) }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `weak5-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 240 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const wait = (ms = 450) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };
const layersNow = () => JSON.stringify((db.loadAllData().inventoryLayers || []).map((l) => ({ id: l.id, q: l.quantity, c: l.unitCost })).sort((a, b2) => String(a.id).localeCompare(String(b2.id))));

console.log('\nAGP-204 — تعديل ملاحظة الفاتورة ما يعيدش طبقات التكلفة');
let okInv = null;
await act(async () => { okInv = await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 300, total: 600 }], subtotal: 600, discount: 0, total: 600, notes: 'قبل', date: '2026-12-02' }, 600); });
await wait(600);
const layersAfterSale = layersNow();
const inv = (db.loadAllData().invoices || [])[0];
check('الفاتورة اتحفظت', okInv === true, 'ok=' + okInv);
let okEdit = null;
await act(async () => { okEdit = await api.updateInvoice(inv.id, { notes: 'ملاحظة جديدة' }); });
await wait(700);
const layersAfterNote = layersNow();
const invAfter = (db.loadAllData().invoices || []).find((i) => i.id === inv.id);
console.log('   طبقات قبل الملاحظة=' + layersAfterSale + '\n   طبقات بعد الملاحظة=' + layersAfterNote);
check('تعديل الملاحظة اتحفظ', okEdit === true, 'ok=' + okEdit);
check('الملاحظة الجديدة موجودة', invAfter && invAfter.notes === 'ملاحظة جديدة', invAfter && invAfter.notes);
check('الطبقات ما اتغيّرتش بتعديل ملاحظة', layersAfterNote === layersAfterSale, 'اتغيّرت');
const costBefore = Number((db.loadAllData().invoices || []).find((i) => i.id === inv.id).items[0].costAtSale);
check('تكلفة السطر ثابتة (١٠٠)', Math.abs(costBefore - 100) < 0.005, 'cost=' + costBefore);

console.log('\nAGP-202 — تعديل تاريخ الفاتورة');
let okDate = null;
await act(async () => { okDate = await api.updateInvoice(inv.id, { date: '2026-12-04' }); });
await wait(700);
const invDated = (db.loadAllData().invoices || []).find((i) => i.id === inv.id);
check('التاريخ الجديد اتحفظ زي ما اتكتب', invDated && String(invDated.date).slice(0, 10) === '2026-12-04', invDated && String(invDated.date));
check('ورقم الفاتورة ما اتغيّرش', invDated && invDated.number === inv.number, invDated && invDated.number);
const layersAfterDate = layersNow();
check('والطبقات ما اتبدّلتش بتعديل التاريخ لو نفس اليوم المخزون', layersAfterDate === layersAfterNote, 'اتغيّرت');

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
