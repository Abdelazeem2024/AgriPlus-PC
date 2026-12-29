/**
 * PC-014 (قرار عبدالعظيم ١٤ ديسمبر): مرتجع المندوب — **السعر من طبقة الاستلام** و**السقف = المستلم**.
 * مقاس: مندوب استلم ٥×٦٠، ومحاولة إرجاع ١٠ بسعر حر ١٠٠ ⇒ مرفوض بالاسم؛ وإرجاع ٣ ⇒ السعر ٦٠
 * والإجمالي ١٨٠ (مش ٣٠٠).
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString(); const today = now.slice(0, 10);
db.saveAllData({
  customers: [], representatives: [{ id: 'r1', name: 'مندوب أول', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 10, unitCost: 60, receiptId: 'rec1', date: '2026-01-01' }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
// استلام ٥ للمندوب r1
db.saveAllData({ ...db.loadAllData(), stockReceipts: [{ id: 'rec1', representativeId: 'r1', representativeName: 'مندوب أول', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 60 }], totalValue: 300, paidAmount: 0, date: today, notes: '', createdAt: now }] });

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const alerts = []; const confirms = []; let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: (m) => { confirms.push(String(m)); return confirmAnswer; }
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc014-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

alerts.length = 0;
const over = await act(async () => await api.addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب أول', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 100, total: 1000 }], totalValue: 1000, paidAmount: 0, date: today, notes: '' }));
await new Promise((r) => setTimeout(r, 200));
const msg = String(alerts.slice(-1)[0] || '');
console.log(`  إرجاع ١٠ من استلام ٥: ok=${over} · ${JSON.stringify(msg.slice(0, 90))}`);
eq('١) الكمية فوق المستلم مرفوضة', over, false);
eq('٢) والرسالة بتقول استلم كام والمتاح', /استلم 5/.test(msg) && /المتاح للارتجاع 5/.test(msg), true);
eq('٣) ومفيش صف اتكتب', (db.loadAllData().representativeReturns || []).length, 0);

const ok3 = await act(async () => await api.addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب أول', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 3, unitPrice: 100, total: 300 }], totalValue: 300, paidAmount: 0, date: today, notes: '' }));
await new Promise((r) => setTimeout(r, 250));
const saved = (db.loadAllData().representativeReturns || [])[0] || {};
const line = (saved.items || [])[0] || {};
console.log(`  إرجاع ٣: ok=${ok3} · السعر=${line.unitPrice} · الإجمالي=${saved.totalValue}`);
eq('٤) إرجاع ٣ مسموح', ok3, true);
eq('٥) والسعر بقى سعر الطبقة ٦٠ (مش ١٠٠ الحر)', line.unitPrice, 60);
eq('٦) والإجمالي ١٨٠', saved.totalValue, 180);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
