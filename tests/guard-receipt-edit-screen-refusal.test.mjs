/** Stock Receipts screen: removing a sold-through line asks first; cancel writes nothing. */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'r1', name: 'مندوب أول', phone: '0111', company: '', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [
    { id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now },
    { id: 'p2', name: 'راوند أب', unit: 'عبوة', purchasePrice: 50, salePrice: 90, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }
  ],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-12', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 100 }], subtotal: 1000, discount: 0, total: 1000, notes: '', createdAt: now, updatedAt: now }],
  collections: [], returns: [],
  stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب أول', date: '2026-12-10', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 100 }, { productId: 'p2', productName: 'راوند أب', quantity: 3, unitCost: 50 }], totalValue: 650, paidAmount: 0, notes: '', createdAt: now }],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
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
globalThis.__alerts = [];
globalThis.__saves = 0;
const confirmations = [];
let confirmSave = false;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { globalThis.__saves += 1; return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T' }),
  showMessageSync: (m) => { globalThis.__alerts.push(String(m)); }, showConfirmSync: (m) => { confirmations.push(String(m)); return /راجع أثر تعديل الاستلام/.test(String(m)) ? confirmSave : true; }
};
const out = path.join(ROOT, 'node_modules', '.tmp', `guard-recedit-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: [
      `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
      `export { default as StockReceipts } from ${JSON.stringify(path.join(ROOT, 'src/pages/StockReceipts.tsx'))};`
    ].join(' '),
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'],
  loader: { '.ttf': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.svg': 'dataurl', '.jpeg': 'dataurl', '.webp': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, StockReceipts } = await import(out);
const { MemoryRouter } = await import('react-router-dom');
try { fs.unlinkSync(out); } catch { /* ignore */ }
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const buttonWith = (text) => [...document.querySelectorAll('button')].find((x) => String(x.textContent || '').includes(text));
const rowCount = (label) => [...document.querySelectorAll('tr')].filter((r) => String(r.textContent || '').includes(label)).length;

const root = createRoot(document.body.appendChild(document.createElement('div')));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(MemoryRouter, null, React.createElement(StockReceipts, null)))); });
await act(async () => { await settle(500); });

eq('١) الاستلام ظاهر على الشاشة', document.body.textContent.includes('مندوب أول'), true);
const editBtn = document.querySelector('[title="تعديل فاتورة الشراء"]');
eq('٢) زر تعديل الاستلام موجود على الشاشة', !!editBtn, true);
await act(async () => { if (editBtn) click(editBtn); await settle(350); });
eq('٣) شاشة التعديل فتحت', document.body.textContent.includes('تعديل فاتورة شراء'), true);

const before = rowCount('مانكوزيب');
const mangoRow = [...document.querySelectorAll('tr')].filter((r) => String(r.textContent || '').includes('مانكوزيب')).pop();
const delBtn = mangoRow ? [...mangoRow.querySelectorAll('button')].find((x) => String(x.textContent || '').includes('حذف')) : null;
eq('٤) زر حذف السطر موجود على الشاشة', !!delBtn, true);
await act(async () => { if (delBtn) click(delBtn); await settle(250); });
const after = rowCount('مانكوزيب');
console.log('     صفوف مانكوزيب: قبل', before, '· بعد', after);
eq('٥) السطر اتشال من جدول النموذج قبل الحفظ', after < before, true);

globalThis.__alerts.length = 0;
const savesBefore = globalThis.__saves;
const saveBtn = buttonWith('حفظ التعديلات');
eq('٦) زر الحفظ موجود', !!saveBtn, true);
await act(async () => { if (saveBtn) click(saveBtn); await settle(700); });

eq('٧) التأكيد على الشاشة بيسمّي الصنف والكمية والرصيد', /مانكوزيب.*الكمية اللي هتتشال: 5.*الكمية اللي اتباعت أو اتستهلكت: 5.*الرصيد بعد التعديل: -5.*سالب/.test(confirmations.join(' ')), true);
eq('٨) رفض التأكيد ما بيبعتش حفظ', globalThis.__saves, savesBefore);
const rejected = db.loadAllData();
eq('٩) السطر على القرص لسه بكميته ٥', Number(rejected.stockReceipts[0].items[0].quantity), 5);
eq('١٠) المخزون ما اتغيرش', Number(rejected.products.find(p => p.id === 'p1').currentStock), 0);
confirmSave = true;
await act(async () => { const retry = buttonWith('حفظ التعديلات'); if (retry) click(retry); await settle(500); });
const accepted = db.loadAllData();
eq('١١) الموافقة تشيل السطر بس', accepted.stockReceipts[0].items.map(i => i.productId), ['p2']);
eq('١٢) الرصيد على القرص -٥', Number(accepted.products.find(p => p.id === 'p1').currentStock), -5);
eq('١٣) سجل البيع ما اتمسحش', accepted.invoices.length, rejected.invoices.length);
await act(async () => root.unmount());
dom.window.close();
console.log(`Results: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 3 : 0);
