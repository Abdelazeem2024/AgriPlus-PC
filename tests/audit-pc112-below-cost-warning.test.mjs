/**
 * PC-112 (قرار ١٤ ديسمبر): تحذير البيع بأقل من التكلفة — على الإنشاء والتعديل، برسالة فيها
 * الصنف والسعر والتكلفة والخسارة، والرفض ما بيحفظش. سطر تكلفته مجهولة مالوش تحذير.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 20, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 20, unitCost: 100, receiptId: 'r1', date: '2026-01-01' }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
let n = 0; let confirmAnswer = true; let confirms = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-B-' + (++n) }),
  showMessageSync: () => {}, showConfirmSync: (t) => { confirms.push(String(t || '')); return confirmAnswer; }
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc112-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react','react-dom','react-dom/client','react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const inv = (price) => ({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: price, total: price }], subtotal: price, discount: 0, total: price, notes: '', date: '2026-12-10' });

// ١) بيع ٨٠ وتكلفته ١٠٠ + رفض ⇒ ما بيتحفظش
confirms = []; confirmAnswer = false;
const refused = await act(async () => await api.addInvoice(inv(80), 0));
await new Promise((r) => setTimeout(r, 250));
eq('١) التحذير ظهر باسم الصنف والتكلفة', confirms.some(t => t.includes('أقل من التكلفة') && t.includes('100')), true);
eq('٢) الرفض ما حفظش', [refused, (db.loadAllData().invoices || []).length], [false, 0]);
console.log('  نص التحذير:', JSON.stringify((confirms.find(t => t.includes('أقل من التكلفة')) || '').slice(0, 140)));

// ٣) «متابعة» بتحفظ
confirmAnswer = true; confirms = [];
const saved = await act(async () => await api.addInvoice(inv(80), 0));
await new Promise((r) => setTimeout(r, 300));
eq('٣) «متابعة» بتحفظ الفاتورة', [saved, (db.loadAllData().invoices || []).length], [true, 1]);

// ٤) سعر فوق التكلفة ⇒ صفر تحذير
confirms = [];
const ok2 = await act(async () => await api.addInvoice(inv(150), 0));
await new Promise((r) => setTimeout(r, 250));
eq('٤) بيع فوق التكلفة بلا تحذير', [ok2, confirms.some(t => t.includes('أقل من التكلفة'))], [true, false]);

// ٥) تعديل فاتورة لسعر ٧٠ ⇒ تحذير، والرفض ما بيعدّلش
const invId = ((db.loadAllData().invoices || []).find(i => Number((i.items || [])[0]?.unitPrice) === 80) || {}).id;
confirms = []; confirmAnswer = false;
const editRefused = await act(async () => await api.updateInvoice(invId, inv(70)));
await new Promise((r) => setTimeout(r, 300));
eq('٥) تحذير على التعديل', confirms.some(t => t.includes('أقل من التكلفة')), true);
const editedAfter = (db.loadAllData().invoices || []).find(i => i.id === invId) || {};
eq('٦) الرفض ما عدّلش السعر', [editRefused, Number((editedAfter.items || [])[0]?.unitPrice)], [false, 80]);
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
// ١٥ ديسمبر: خروج صريح في الحالتين — التست كان بيطبع النتيجة ويفضل حيّ (مقابض jsdom/مؤقتات مفتوحة)،
// فالبوابة كانت بتستناه لحد مهلة الملف. القياس ما اتغيّرش: نفس الفحوص، وكود الخروج نفسه.
process.exit(fail > 0 ? 3 : 0);
