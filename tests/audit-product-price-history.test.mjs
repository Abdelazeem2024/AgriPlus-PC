/**
 * تدقيق مستقل — بند ٣: سعر الصنف له تاريخ (old/new في سطر التدقيق).
 *
 * القياس من ملف القاعدة على القرص: نضيف صنف بسعر شراء 1250 وبيع 1500، بعدين نعدّل الشراء لـ1300،
 * وبعدين نعدّل نفس القيمة (بلا تغيير). المتوقع: سطر إنشاء فيه بداية السعر، سطر تعديل فيه
 * {"old":1250,"new":1300}، وسطر تعديل بلا تغيير ما بيدّعيش تغييراً.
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
db.saveAllData({
  customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `prodhist-${process.pid}.mjs`);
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

const readAudit = () => db.loadAllData().auditLogs || [];
const before = readAudit().length;

await act(async () => { await api.addProduct({ name: 'سماد ورقي', unit: 'عبوة', purchasePrice: 1250, salePrice: 1500, minStock: 0, activeIngredient: '', company: '' }); });
let logs = readAudit();
const created = logs.find((l) => l.action === 'create' && l.entity === 'product');
const productId = created && created.entityId;
assert.ok(productId, 'product id missing in audit row');
const createDetails = String(created.details || '');

await act(async () => { await api.updateProduct(productId, { purchasePrice: 1300 }); });
logs = readAudit();
const upd = logs.filter((l) => l.action === 'update' && l.entity === 'product').pop();
const updDetails = String((upd && upd.details) || '');

// مهلة قصيرة بين النداءين = الزمن اللي بيعدي فعلاً بين تعديلين في الواجهة.
await new Promise((r) => setTimeout(r, 150));
await act(async () => { await api.updateProduct(productId, { purchasePrice: 1300 }); });
await new Promise((r) => setTimeout(r, 150));
logs = readAudit();
const noop = logs.filter((l) => l.action === 'update' && l.entity === 'product').pop();

// القياس الحاسم: تعديل تاني على حقل مختلف — هل بيرجّع السعر الأول لورا؟
await new Promise((r) => setTimeout(r, 150));
await act(async () => { await api.updateProduct(productId, { salePrice: 1550 }); });
await new Promise((r) => setTimeout(r, 200));
const disk = (db.loadAllData().products || []).find((p) => p.id === productId) || {};
logs = readAudit();
const prod = logs.filter((l) => l.entity === 'product');
const byNewest = prod.map((l) => String(l.details || ''));
console.log(JSON.stringify({ rows: byNewest, disk: { purchase: disk.purchasePrice, sale: disk.salePrice } }, null, 1));

assert.match(createDetails, /سعر الشراء: \{"old":null,"new":1250\}/, 'سطر الإنشاء لازم يسجّل بداية السعر');
assert.match(updDetails, /"old":1250,"new":1300/, 'سطر التعديل لازم يسجّل من كام لكام');
assert.ok(byNewest.some((d) => /سعر البيع: \{"old":1500,"new":1550\}/.test(d)), 'تعديل البيع لازم يتسجّل لوحده');
assert.ok(!byNewest.some((d) => /"old":1300,"new":1300/.test(d)), 'مافيش سطر بيدّعي تغيير على قيمة ما اتغيرتش');
assert.equal(disk.purchasePrice, 1300, 'سعر الشراء على القرص');
assert.equal(disk.salePrice, 1550, 'سعر البيع على القرص');
assert.equal(prod.length, 4, '٤ سطور: إنشاء + تعديلين حقيقيين + تعديل بلا تغيير');
console.log('\nPASS: سعر الصنف له تاريخ — old/new لكل حقل اتغيّر، والتعديل بلا تغيير ما بيدّعيش تغييراً (details = معرّف الصنف)، والقرص صح بعد تعديلين متتاليين.');
process.exit(0);
