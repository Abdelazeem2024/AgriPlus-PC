/**
 * PC-020 (مقاس المدقق ١٤ ديسمبر): **الاستلام بيسدّد عجز البيع** — حتى لو في نفس اليوم أو بعده.
 *
 * السيناريو: صنف برصيد ٠ ⇒ بيع ٥ (مسموح بقرار المالك، بتكلفة تقديرية وعجز ٥) ⇒ استلام ٥.
 * الصواب: الرف ٠ · المخزون ٠ · الأوراكل ٠، وسطر البيع تكلفته معروفة (١٠٠) ومفيش عجز ولا وسم تقديري.
 * قبل الإصلاح: الرف ٥ والمخزون ٠ والأوراكل ٠ وسطر البيع لسه مجهول بعجز ٥ (طبقة شبحية).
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
// ١٥ ديسمبر (مقاس ٠٠:١٣ القاهرة): `toISOString().slice(0,10)` تاريخ **UTC**، والتطبيق بيحسب
// «النهارده» بالتوقيت المحلي (`todayLocalDate`). بين ١٠ م و١٢ م UTC (بعد نص الليل في القاهرة)
// الرقمين بيختلفوا، فالسطر بيتوسم «مجهول» بدل «تقديري» والحارس يفشل على سلوك سليم.
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = localDay(new Date());
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localDay(d); };
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: now, updatedAt: now }],
  products: [
    { id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now },
    { id: 'p2', name: 'دايميثويت', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }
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
const alerts = [];
const confirms = [];
let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m)); return confirmAnswer; }
};

const out = path.join(ROOT, 'node_modules', '.tmp', `pc020-${process.pid}.mjs`);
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

const snapshot = (pid = 'p1') => {
  const d = db.loadAllData();
  const p = (d.products || []).find(x => x.id === pid) || {};
  const layers = (d.inventoryLayers || []).filter(l => String(l.productId) === pid);
  const layerQty = layers.reduce((s, l) => s + Number(l.quantity || 0), 0);
  const inv = (d.invoices || []).find(i => (i.items || []).some(it => it.productId === pid)) || {};
  const line = (inv.items || []).find(it => it.productId === pid) || {};
  return {
    stock: Number(p.currentStock || 0),
    layerQty,
    lineCost: Number(line.costAtSale || 0),
    shortfall: Number(line.stockShortfall || 0),
    estimated: line.costEstimated === true,
    unknown: line.costUnknown === true
  };
};

async function scenario(pid, pname, receiptDate, label) {
  const invOk = await act(async () => await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: pid, productName: pname, quantity: 5, unitPrice: 200, total: 1000 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: today }, 0));
  assert.equal(invOk, true, `${label}: البيع اتسجل`);
  await new Promise(r => setTimeout(r, 250));
  const afterSale = snapshot(pid);
  const recOk = await act(async () => await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: pid, productName: pname, quantity: 5, unitCost: 100 }], paidAmount: 0, date: receiptDate, notes: '' }));
  assert.equal(recOk, true, `${label}: الاستلام اتسجل`);
  await new Promise(r => setTimeout(r, 300));
  const afterReceipt = snapshot(pid);
  console.log(`${label}: بعد البيع ${JSON.stringify(afterSale)} ⇒ بعد الاستلام ${JSON.stringify(afterReceipt)}`);
  return { afterSale, afterReceipt };
}

const sameDay = await scenario('p1', 'مانكوزيب', today, 'استلام نفس اليوم');
assert.equal(sameDay.afterSale.stock, -5, 'بعد البيع: المخزون −5 (مسموح بقرار المالك)');
assert.equal(sameDay.afterSale.estimated, true, 'بعد البيع: التكلفة تقديرية (مفيش طبقة)');
assert.equal(sameDay.afterSale.shortfall, 5, 'بعد البيع: العجز ٥ مسجَّل على السطر');
assert.equal(sameDay.afterReceipt.stock, 0, 'بعد الاستلام: المخزون ٠');
assert.equal(sameDay.afterReceipt.layerQty, 0, 'بعد الاستلام: الرف ٠ — مفيش طبقة شبحية');
assert.equal(sameDay.afterReceipt.shortfall, 0, 'بعد الاستلام: العجز اتسدّد');
assert.equal(sameDay.afterReceipt.lineCost, 100, 'بعد الاستلام: تكلفة البيع بقت معروفة (١٠٠)');
assert.equal(sameDay.afterReceipt.estimated, false, 'بعد الاستلام: وسم التقدير اتشال');
assert.equal(sameDay.afterReceipt.unknown, false, 'بعد الاستلام: وسم المجهول اتشال');

const nextDay = await scenario('p2', 'دايميثويت', plus(1), 'استلام بكرة');
assert.equal(nextDay.afterReceipt.stock, 0, 'استلام بكرة: المخزون ٠');
assert.equal(nextDay.afterReceipt.layerQty, 0, 'استلام بكرة: الرف ٠');
assert.equal(nextDay.afterReceipt.shortfall, 0, 'استلام بكرة: العجز اتسدّد');
assert.equal(nextDay.afterReceipt.lineCost, 100, 'استلام بكرة: تكلفة البيع معروفة');
console.log('\nPASS: PC-020 — الاستلام بيسدّد عجز البيع في نفس اليوم وبعده، ومفيش طبقة شبحية.');
process.exit(0);
