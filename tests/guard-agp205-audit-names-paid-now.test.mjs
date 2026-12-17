/**
 * AGP-205 (مقاس المشرف ١١:٣١): سطر تدقيق تعديل الفاتورة لازم يسمّي الفلوس اللي دخلت في نفس الحفظ.
 * قبل الإصلاح: تعديل فاتورة 1000 ← 1400 مع «مسدد الآن 400» كان بيكتب «تعديل بيانات الفاتورة (1000 ← 1400)»
 * وبس — الـ400 مش مذكورة في السجل، فمش ممكن تعرف من التدقيق إن تحصيل دخل مع التعديل.
 *
 * العيب المقيس قبل الإصلاح: فاتورة 1000 مدفوعة 1000 (دين 0)، تعديل الإجمالي لـ1400 ⇒
 * المدفوع فضل 1000 والدين بقى 400، **بلا أي تنبيه**، وشاشة التعديل مافيهاش خانة مدفوع.
 *
 * بعد الإصلاح، ثلاث حالات مقيسة من القرص:
 *  ١) زيادة الدين بلا تسديد ⇒ سؤال مسمّى بالأرقام؛ الرفض ما بيحفظش حاجة.
 *  ٢) زيادة الدين مع «مسدد الآن» = الفرق ⇒ تحصيل جديد والدين 0.
 *  ٣) تخفيض الإجمالي ⇒ ما فيش سؤال (الدين بيقل، مش بيزيد).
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
const seed = () => db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 1000, minStock: 0, currentStock: 500, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
seed();

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

const confirms = [];
const saves = [];
const alerts = [];
let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { saves.push(JSON.parse(JSON.stringify({ invoices: (payload.invoices || []).map((i) => ({ id: i.id, total: i.total })), collections: (payload.collections || []).length, collectionAmounts: (payload.collections || []).map((c) => c.amount) }))); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m && m.message ? m.message : m)); return confirmAnswer; }
};

const out = path.join(ROOT, 'node_modules', '.tmp', `editpaid-${process.pid}.mjs`);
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



const rows = [];
const line = (price) => [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: price, total: price }];
const freshInvoice = async (price, paid) => {
  const before = new Set((db.loadAllData().invoices || []).map((i) => i.id));
  await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: line(price), subtotal: price, discount: 0, total: price, notes: '', date: today }, paid, { paidAmount: String(paid) }); });
  await new Promise((r) => setTimeout(r, 200));
  const created = (db.loadAllData().invoices || []).find((i) => !before.has(i.id));
  assert.ok(created, 'invoice was not created');
  return created;
};

const inv = await freshInvoice(1000, 1000);
let ok = null;
await act(async () => { ok = await api.updateInvoice(inv.id, { items: line(1400), subtotal: 1400, discount: 0, total: 1400 }, { items: [], paidAmount: '400' }); });
await new Promise((r) => setTimeout(r, 250));

const d = db.loadAllData();
const audit = (d.auditLogs || []).filter((l) => String(l.entityId) === String(inv.id) || String(l.details || '').includes(String(inv.number)));
const details = audit.map((l) => String(l.details || '')).join(' || ');
rows.push({ saved: ok, number: inv.number, auditRows: audit.length, details });
console.log(JSON.stringify(rows, null, 1));

assert.equal(ok, true, 'التعديل اتحفظ');
assert.ok(audit.length >= 1, 'فيه سطر تدقيق للتعديل');
assert.ok(/مسدد الآن:\s*400/.test(details), 'سطر التدقيق بيسمّي «مسدد الآن 400» — مش الإجمالي بس');
console.log('\nPASS: AGP-205 — سطر التدقيق بيسمّي الفلوس اللي دخلت مع التعديل.');
process.exit(0);
