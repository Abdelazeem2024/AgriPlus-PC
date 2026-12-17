/**
 * PC-053: دفعة أكبر من رصيد المندوب بتتسأل — في الحالتين: رصيد صفر، ورصيد أقل من الدفعة.
 * PC-047: التحصيل اللي بيتولّد من «مسدد الآن» تاريخه يوم الدفع مش تاريخ الفاتورة.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [
    { id: 'r0', name: 'مندوب بلا رصيد', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: now, updatedAt: now },
    { id: 'r1', name: 'مندوب عليه ٣٠٠', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: now, updatedAt: now }
  ],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 20, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [{ id: 'rec1', representativeId: 'r1', representativeName: 'مندوب عليه ٣٠٠', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 3, unitCost: 100 }], totalValue: 300, paidAmount: 0, date: today, notes: '', createdAt: now }],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 20, unitCost: 100, receiptId: 'rec1', date: '2026-01-01' }],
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
const alerts = []; const confirms = []; let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: (m) => { confirms.push(String(m)); return confirmAnswer; }
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc053-${process.pid}.mjs`);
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

// ١) مندوب رصيده صفر + دفعة ٥٠٠٠ ⇒ سؤال، والرفض بيمنع
confirms.length = 0; confirmAnswer = false;
const zero = await act(async () => await api.addPayment({ representativeId: 'r0', representativeName: 'مندوب بلا رصيد', amount: 5000, date: today, notes: '' }));
await new Promise((r) => setTimeout(r, 200));
const zeroMsg = String(confirms.slice(-1)[0] || '');
console.log(`  رصيد صفر + ٥٠٠٠: ok=${zero} · ${JSON.stringify(zeroMsg.slice(0, 90))}`);
// AGP-066 (١٥ ديسمبر): نص التأكيد اتغيّر من «رصيد المندوب» لصيغة الاتجاه الواحد
// «المستحق للمندوب … على المحل» — التست كان بيقيس النص القديم. المقيس: تحذير مسمّى بالرقمين.
eq('١) التحذير ظهر في حالة الرصيد صفر', /مستحق للمندوب/.test(zeroMsg) && /5000\.00/.test(zeroMsg), true);
eq('٢) والرفض منع الحفظ', zero, false);
eq('٣) ومفيش دفعة اتكتبت', (db.loadAllData().payments || []).length, 0);

// ٢) مندوب عليه ٣٠٠ + دفعة ١٠٠٠ ⇒ سؤال، والقبول بيكمّل
confirms.length = 0; confirmAnswer = true;
const over = await act(async () => await api.addPayment({ representativeId: 'r1', representativeName: 'مندوب عليه ٣٠٠', amount: 1000, date: today, notes: '' }));
await new Promise((r) => setTimeout(r, 250));
const overMsg = String(confirms.slice(-1)[0] || '');
console.log(`  رصيد ٣٠٠ + ١٠٠٠: ok=${over} · ${JSON.stringify(overMsg.slice(0, 100))}`);
eq('٤) التحذير ظهر بالرقمين', /300\.00/.test(overMsg) && /1000\.00/.test(overMsg), true);
eq('٥) والقبول كمّل', over, true);
eq('٦) والدفعة اتكتبت', (db.loadAllData().payments || []).length, 1);

// ٣) PC-047: فاتورة بتاريخ قديم + مسدد ⇒ تحصيل بتاريخ اليوم
confirms.length = 0;
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-12-01' }, 50); });
await new Promise((r) => setTimeout(r, 300));
const d = db.loadAllData();
const inv = (d.invoices || [])[0] || {};
const col = (d.collections || [])[0] || {};
console.log(`  الفاتورة ${inv.date} · التحصيل ${col.date} · المبلغ ${col.amount}`);
eq('٧) الفاتورة احتفظت بتاريخها', inv.date, '2026-12-01');
eq('٨) والتحصيل بتاريخ يوم الدفع', col.date, today);
eq('٩) والمبلغ ٥٠', col.amount, 50);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
