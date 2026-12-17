/**
 * PC-061 + PC-107 (قرار ١٤ ديسمبر)
 *  PC-107: فاتورة بلا سطور مرفوضة **في المتجر**، وفاتورة قديمة محبوسة بلا سطور تتفتح وتتصلّح.
 *  PC-061: نفس الفاتورة (عميل + يوم + مبلغ + أصناف) بتسأل قبل الحفظ، والرفض ما بيحفظش حاجة.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const TODAY = new Date().toLocaleDateString('en-CA');
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [{ id: 'legacy-empty', number: 'INV-OLD-1', customerId: 'c1', customerName: 'عميل', items: [], subtotal: 0, discount: 0, total: 0, notes: '', date: '2026-12-01', createdAt: now, updatedAt: now }],
  collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 50, unitCost: 60, receiptId: 'r1', date: '2026-01-01' }],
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
let n = 0; let confirmAnswer = true; let confirmTexts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-G-' + (++n) }),
  showMessageSync: () => {}, showConfirmSync: (t) => { confirmTexts.push(String(t || '')); return confirmAnswer; }
};
const out = path.join(ROOT, 'node_modules', '.tmp', `gates-${process.pid}.mjs`);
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
const inv = (qty, price, date = TODAY) => ({ customerId: 'c1', customerName: 'عميل', items: qty > 0 ? [{ productId: 'p1', productName: 'صنف', quantity: qty, unitPrice: price, total: qty * price }] : [], subtotal: qty * price, discount: 0, total: qty * price, notes: '', date });

// PC-107: فاتورة بلا سطور
confirmTexts = [];
const emptyOk = await act(async () => await api.addInvoice(inv(0, 200), 100));
await new Promise((r) => setTimeout(r, 250));
eq('١) PC-107: فاتورة بلا سطور مرفوضة في المتجر', emptyOk, false);
eq('٢) PC-107: ما اتحفظش ولا فاتورة ولا تحصيل', [(db.loadAllData().invoices || []).length, (db.loadAllData().collections || []).length], [1, 0]);
eq('٣) PC-107: المخزون ما اتحركش', Number((db.loadAllData().products || [])[0].currentStock), 50);

// PC-061: نفس الفاتورة مرتين — الرفض في التأكيد ما بيحفظش
const firstOk = await act(async () => await api.addInvoice(inv(1, 200), 0));
await new Promise((r) => setTimeout(r, 300));
eq('٤) الفاتورة الأولى اتحفظت', [firstOk, (db.loadAllData().invoices || []).length], [true, 2]);
confirmTexts = []; confirmAnswer = false;
const dupOk = await act(async () => await api.addInvoice(inv(1, 200), 0));
await new Promise((r) => setTimeout(r, 300));
eq('٥) PC-061: التكرار بيسأل', confirmTexts.some(t => t.includes('فاتورة مطابقة')), true);
eq('٦) PC-061: الرفض ما بيحفظش فاتورة تانية', [dupOk, (db.loadAllData().invoices || []).length], [false, 2]);
confirmAnswer = true;
const dupOk2 = await act(async () => await api.addInvoice(inv(1, 200), 0));
await new Promise((r) => setTimeout(r, 300));
eq('٧) PC-061: «متابعة» بتحفظ (بيع حقيقي متكرر)', [dupOk2, (db.loadAllData().invoices || []).length], [true, 3]);

// PC-107 التحرير من الحبس: فاتورة قديمة بلا سطور (متزرعة من الأول) تتفتح وتتصلّح
confirmAnswer = true;
const fixed = await act(async () => await api.updateInvoice('legacy-empty', inv(2, 200)));
await new Promise((r) => setTimeout(r, 350));
const legacyAfter = (db.loadAllData().invoices || []).find(i => i.id === 'legacy-empty') || {};
eq('٨) PC-107: الفاتورة المحبوسة اتفتحت واتصلّحت', [fixed, (legacyAfter.items || []).length, Number(legacyAfter.total)], [true, 1, 400]);
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
// ١٥ ديسمبر: خروج صريح في الحالتين — التست كان بيطبع النتيجة ويفضل حيّ (مقابض jsdom/مؤقتات مفتوحة)،
// فالبوابة كانت بتستناه لحد مهلة الملف. القياس ما اتغيّرش: نفس الفحوص، وكود الخروج نفسه.
process.exit(fail > 0 ? 3 : 0);
