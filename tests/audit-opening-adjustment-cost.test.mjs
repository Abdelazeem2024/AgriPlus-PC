/**
 * تدقيق مستقل (١.٧.٣٤) — تسوية نقص في مستند أول المدة لازم تسجّل تكلفة النقص.
 *
 * العيب المقيس: `applyOpeningAdjustmentToData` كان بيقرا تكلفة السطر لسطور **الزيادة** بس.
 * تسوية نقص (جرد: الصنف نقص ٢) كانت بتتسجّل `unitCost: 0` في سجل التسوية، والحركة ما كانتش
 * بتقول تكلفة. التقييم نفسه كان صح (الطبقات بتتستهلك بتكلفتها) — اللي كان غلط هو المستند اللي
 * المحاسب بيقراه: «نقص ٢، التكلفة ٠٫٠٠» على بضاعة تكلفتها ١٠٠ للوحدة.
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
  customers: [], representatives: [],
  products: [
    { id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 0, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now },
    { id: 'p2', name: 'سبرين', unit: 'عبوة', purchasePrice: 0, salePrice: 90, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }
  ],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'X' }),
  showMessageSync: () => {},
  showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `opening-test-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
async function mount() {
  api = null;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe, null))); });
  for (let i = 0; i < 60 && !api; i++) await act(async () => { await new Promise((r) => setTimeout(r, 15)); });
  assert.ok(api, 'المزوّد ما اتركّبش');
}
await mount();

let passed = 0, failed = 0;
const check = (name, cond, detail) => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) { console.log('  ✓', name); passed++; } else { console.log('  ✗', name, '—', detail || ''); failed++; } };

const doc = {
  id: 'doc1', docNumber: 'OP-1', openingDate: today, date: today, createdAt: now, updatedAt: now,
  status: 'draft', entryMode: 'manual', groupsJson: '[]',
  items: [
    { productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitCost: 100 },
    { productId: 'p2', productName: 'سبرين', quantity: 5, unitCost: 40 }
  ],
  itemCount: 2, totalQuantity: 15, totalValuedAmount: 1200, unknownCostCount: 0, notes: ''
};
const appr = await act(async () => api.approveOpeningInventory(doc, 'مدير'));
const d1 = db.loadAllData();
check('الاعتماد نجح والمخزون اتكتب', appr.ok === true
  && d1.products.find(p => p.id === 'p1').currentStock === 10
  && d1.products.find(p => p.id === 'p2').currentStock === 5, JSON.stringify(appr));
check('الطبقات بتكلفتها الصحيحة', (d1.inventoryLayers || []).every(l => l.receiptId === 'opening:doc1' && [100, 40].includes(l.unitCost)), JSON.stringify(d1.inventoryLayers));
const again = await act(async () => api.approveOpeningInventory(doc, 'مدير'));
check('الاعتماد التاني مرفوض', again.ok === false, JSON.stringify(again));

// تسوية نقص ٢ من p1 (تكلفتها ١٠٠ للوحدة)
const adj = await act(async () => api.addOpeningAdjustment({
  docId: 'doc1', adjustmentType: 'reconciliation', reason: 'جرد', adjustedBy: 'مدير', date: today,
  lines: [{ productId: 'p1', deltaQuantity: -2, unitCost: 100 }]
}));
const d2 = db.loadAllData();
const line = (d2.openingInventoryAdjustments?.[0]?.items || [])[0] || {};
check('التسوية نجحت والمخزون ٨', adj.ok === true && d2.products.find(p => p.id === 'p1').currentStock === 8, JSON.stringify(adj));
check('سجل التسوية بيقول تكلفة النقص ١٠٠ (مش صفر)', Number(line.unitCost) === 100, `unitCost=${line.unitCost}`);
const movement = (d2.stockMovements || []).find(m => m.type === 'adjust' && m.productId === 'p1');
check('حركة المخزون بتسمّي تكلفة النقص', /تكلفة النقص: 100/.test(String(movement?.notes || '')), String(movement?.notes || ''));

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
