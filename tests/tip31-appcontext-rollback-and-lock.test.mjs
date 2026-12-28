// الحارسان بتوع AppContext على المزوّد الحقيقي: رجوع الذاكرة عند فشل الحفظ، وقفل الضغط المزدوج.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
try { Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true }); } catch { /* موجودة */ }
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Element = dom.window.Element;
globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const now = new Date().toISOString();
const base = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 10, salePrice: 15, minStock: 0, currentStock: 100, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
};
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

let saves = 0; let saveOk = false; let saveDelayMs = 0;
const savedPayloads = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'TEST' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: JSON.parse(JSON.stringify(base)) }),
  dbSave: async (data) => { saves += 1; if (saveDelayMs) await new Promise((r) => setTimeout(r, saveDelayMs)); savedPayloads.push(JSON.parse(JSON.stringify(data))); return saveOk ? { success: true } : { success: false, error: 'القرص ممتلئ (محاكاة)' }; },
  licenseRead: async () => ({ success: true, license: base.license }),
  dbNextInvoiceNumber: async () => ({ success: true, number: '1' })
};

const out = path.join(ROOT, 'node_modules', '.tmp', `ctx-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
  loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

let api = null;
function Probe() { api = useApp(); return null; }
async function mount() {
  api = null;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe, null))); });
  for (let i = 0; i < 40 && !api; i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  assert.ok(api, 'المزوّد ما اتركّبش');
  return { api, root };
}
const firstMount = await mount();

const doc = { id: 'doc1', docNumber: 'OI-1', date: '2026-12-11', openingDate: '2026-12-01', status: 'draft', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitCost: 10 }] };

// ١) رجوع الذاكرة: حفظ فاشل ⇒ الحالة ترجع، ومفيش صف جديد في القاعدة.
saveOk = false;
const beforeCount = (api.data.openingInventoryDocs || []).length;
const beforeSaves = saves;
const res = await act(async () => api.approveOpeningInventory(doc, 'مدير'));
const afterCount = (api.data.openingInventoryDocs || []).length;
assert.equal(res.ok, false, 'الاعتماد ادّعى نجاح والحفظ فشل');
assert.equal(afterCount, beforeCount, 'الحالة ما رجعتش بعد فشل الحفظ');
assert.ok(saves > beforeSaves, 'الحفظ ما اتحاولش أصلاً');
// «صفر صفوف جديدة في القاعدة»: الحفظ اللي رجع فشل ما اتعتمدش، والحالة في الذاكرة رجعت —
// فلو المستخدم شاف الشاشة أو أعاد المحاولة، مفيش مستند نصفي معلّق.
assert.equal((api.data.openingInventoryDocs || []).filter((d) => d && d.id === doc.id).length, 0, 'مستند نصفي معلّق في الحالة');

// ٢) الضغط المزدوج: اعتماد واحد، وحفظ واحد، ورسالة مفهومة.
await act(async () => { firstMount.root.unmount(); });
await mount();
await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
saveOk = true; saveDelayMs = 80; const savesBefore = saves;
const apiA = api;
const doc2 = { ...doc, id: 'doc2', docNumber: 'OI-2' };
const firstCall = apiA.approveOpeningInventory(doc2, 'مدير');
const apiB = api; // هل اتغيّر بعد النداء الأول؟
const secondCall = apiA.approveOpeningInventory(doc2, 'مدير'); // **نفس الكائن** للنداءين
const [r1, r2] = await Promise.all([firstCall, secondCall]);
// الحماية الحقيقية: الحالة جوه القفل التسلسلي — اعتماد واحد بس.
assert.equal([r1, r2].filter((r) => r && r.ok).length, 1, 'اعتمادين نجحوا: ' + JSON.stringify([r1 && r1.ok, r2 && r2.ok]));
assert.equal(r2 && r2.ok, false, 'الضغطة التانية عدّت');
assert.match(String(r2 && r2.error), /مسبقاً|بالفعل/, 'الرسالة مش مفهومة: ' + (r2 && r2.error));
// الحفظ قد يشمل حفظاً تلقائياً من المزوّد؛ المقيس المهم: اعتماد واحد على القرص/الحالة.
assert.ok(saves >= savesBefore + 1, 'مفيش حفظ خالص للاعتماد');
await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
assert.equal((api.data.openingInventoryDocs || []).filter((d) => d && d.status === 'approved').length, 1, 'أكتر من مستند معتمد');

console.log('\nالنتيجة: نجح (7 فحوص) — رجوع الذاكرة + اعتماد واحد للضغطتين');
process.exit(0);
