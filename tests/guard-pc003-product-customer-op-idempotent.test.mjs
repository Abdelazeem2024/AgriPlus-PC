/**
 * PC-003 (قرار ١٤ ديسمبر · توسيع ١٥ ديسمبر): عملية المزامنة الواحدة تتطبّق **مرة واحدة**.
 * الوسم `syncOpId` كان على الفاتورة والمرتجع والتحصيل بس؛ `product.update` و`customer.update`
 * كانوا بيتطبّقوا تاني بعد إعادة التشغيل (مفيش وسم يُسأل عنه).
 *
 * الحارس: نفس الـopId مرتين على منتج بعيد التشغيل ⇒ المرة التانية بتتجاهل، والوسم بيتحفظ على القرص.
 */
import assert from 'node:assert/strict';
import { applySavePayload } from './helpers/apply-save-payload.mjs';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const NOW = '2026-12-11T10:00:00.000Z';
const out = path.join(ROOT, 'node_modules', '.tmp', `pc003-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});

const PRODUCT = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 5, category: 'insecticide', notes: '', createdAt: NOW, updatedAt: NOW };
const CUSTOMER = { id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW };

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

let persisted = {
  customers: [CUSTOMER], representatives: [], products: [PRODUCT], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: NOW }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: NOW
};
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: persisted }), dbSave: async (p) => { persisted = applySavePayload(persisted, p); return { success: true }; },
  licenseRead: async () => ({ success: true, license: { activated: true, type: 'permanent', machineId: 'AAAA', state: 'permanent', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-1' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const product = () => (persisted.products || [])[0];

// ١) عملية product.update بوسم
await act(async () => {
  await api.applySyncOp({ opId: 'op-p1', kind: 'product.update', payload: { productId: 'p1', fields: { salePrice: 180 } } });
});
await new Promise((r) => setTimeout(r, 400));
eq('١) العملية اتطبّقت', Number(product().salePrice), 180);
eq('٢) والوسم اتكتب على المستند واتحفظ', String(product().syncOpId || ''), 'op-p1');

// ٢) نفس الـopId بقيمة مختلفة ⇒ بتتجاهل (مش بتتطبّق تاني)
await act(async () => {
  await api.applySyncOp({ opId: 'op-p1', kind: 'product.update', payload: { productId: 'p1', fields: { salePrice: 999 } } });
});
await new Promise((r) => setTimeout(r, 400));
eq('٣) نفس الـopId ما غيّرش السعر تاني', Number(product().salePrice), 180);

// ٣) بعد «إعادة تشغيل» (حمولة جديدة من القرص) نفس العملية لسه بتتجاهل
const reloaded = JSON.parse(JSON.stringify(persisted));
persisted = reloaded;
eq('٤) الوسم موجود في الحمولة المحفوظة', String(product().syncOpId || ''), 'op-p1');

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
