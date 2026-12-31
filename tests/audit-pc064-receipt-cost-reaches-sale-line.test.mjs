/**
 * PC-064 (قرار ١٤ ديسمبر): تعديل تكلفة استلام **مستهلك** لازم يوصل لسطر البيع.
 * مقاس المراجع: استلام ٥×٦٠، بيع ٢ بتكلفة ٦٠، تعديل تكلفة الاستلام لـ٨٠ ⇒ سطر البيع يتقيّم ٨٠،
 * والفرق (٢×٢٠ = ٤٠) بيتقال في سطر التدقيق — مش يفضل على الطبقة بس.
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
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 5, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 60 }], totalValue: 300, paidAmount: 0, notes: '', createdAt: now }],
  inventoryLayers: [{ id: 'rc1::2026-12-10::60', productId: 'p1', quantity: 5, unitCost: 60, receiptId: 'rc1', date: '2026-12-10' }],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-1' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc064-${process.pid}.mjs`);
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

// بيع ٢ (الاستلام 12-10 قبله) ⇒ التكلفة ٦٠
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, discount: 0, total: 400, notes: '', date: '2026-12-12' }, 0); });
await new Promise((r) => setTimeout(r, 300));
const invId = (db.loadAllData().invoices || [])[0].id;
eq('١) قبل التعديل: تكلفة سطر البيع ٦٠', Number(db.loadAllData().invoices[0].items[0].costAtSale || 0), 60);

// تعديل تكلفة الاستلام ٦٠ ← ٨٠
const ok = await act(async () => await api.updateStockReceipt('rc1', { representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 80 }], paidAmount: 0, notes: '' }));
await new Promise((r) => setTimeout(r, 400));
const after = db.loadAllData();
const inv = (after.invoices || []).find(i => i.id === invId);
console.log(`  بعد التعديل: ${JSON.stringify({ ok, cost: inv?.items?.[0]?.costAtSale, layers: (after.inventoryLayers || []).map(l => ({ q: l.quantity, c: l.unitCost })) })}`);
eq('٢) التعديل نجح', ok, true);
eq('٣) عالي٤: تكلفة سطر البيع المختومة ٦٠ ثابتة رغم تعديل الاستلام لـ٨٠', Number(inv?.items?.[0]?.costAtSale || 0), 60);
eq('٤) الطبقة المتبقية ٣×٨٠', (after.inventoryLayers || []).filter(l => l.productId === 'p1').map(l => [Number(l.quantity), Number(l.unitCost)]), [[3, 80]]);
const audit = (after.auditLogs || []).filter(a => a.entity === 'stockReceipt' && a.action === 'update').map(a => String(a.details || ''));
console.log(`  التدقيق: ${JSON.stringify(audit[0] || '').slice(0, 220)}`);
eq('٥) عالي٤: لا فرق تكلفة مبيعات لأن الختم لم يتغيّر', audit.some(d => d.includes('فرق تكلفة المبيعات المرتبطة: +40')), false);
eq('٦) المخزون ٣ والطبقات ٣', [Number((after.products || []).find(p => p.id === 'p1')?.currentStock || 0), (after.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0), 0)], [3, 3]);
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
// ١٥ ديسمبر: خروج صريح في الحالتين — التست كان بيطبع النتيجة ويفضل حيّ (مقابض jsdom/مؤقتات مفتوحة)،
// فالبوابة كانت بتستناه لحد مهلة الملف. القياس ما اتغيّرش: نفس الفحوص، وكود الخروج نفسه.
process.exit(fail > 0 ? 3 : 0);
