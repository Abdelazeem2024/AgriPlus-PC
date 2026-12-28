/**
 * B-NEW-1 (تقرير خارجي، ١٥ ديسمبر): تصحيح تكلفة/تاريخ استلام كان بيمسح المرتجعات **الملغية**
 * نهائياً وبصمت — لأن المسار بيبدأ من `liveReturns` (السارية بس) ويحفظها مكان كل المرتجعات،
 * و`db.cjs` بيعمل `DELETE FROM returns` قبل الإعادة. الكاش المحتجز ورصيد العميل كانوا بيروحوا.
 *
 * الحارس: مرتجع ملغي بكاش محتجز + مرتجع ساري ⇒ تصحيح تكلفة الاستلام ⇒ الاتنين لسه موجودين،
 * الكاش والرصيد زي ما هما، والتدقيق بيقول إن الملغي اتحفظ.
 */
import assert from 'node:assert/strict';
import { applySavePayload } from './helpers/apply-save-payload.mjs';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const NOW = '2026-12-11T10:00:00.000Z';
const out = path.join(ROOT, 'node_modules', '.tmp', `bnew1-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
esbuild.buildSync({
  stdin: { contents: `export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: path.join(ROOT, 'node_modules/.tmp', `bnew1-acc-${process.pid}.mjs`), logLevel: 'silent'
});

const CUSTOMER = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 200, createdAt: NOW, updatedAt: NOW };
const REP = { id: 'r1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: NOW, updatedAt: NOW };
const PRODUCT = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 5, category: 'insecticide', notes: '', createdAt: NOW, updatedAt: NOW };
const RECEIPT = { id: 'rc1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 60 }], totalValue: 300, paidAmount: 0, notes: '', createdAt: NOW };
const LIVE_RETURN = { id: 'ret-live', customerId: 'c1', customerName: 'مزارع', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60 }], total: 100, refundAmount: 0, notes: '', createdAt: NOW };
const CANCELLED_RETURN = {
  id: 'ret-cancelled', customerId: 'c1', customerName: 'مزارع', date: '2026-12-09',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60 }],
  total: 100, refundAmount: 0, notes: '[ملغي 2026-12-09] غلط', createdAt: NOW,
  cancelled: true, cancelledAt: '2026-12-09', cancelReason: 'غلط', cashNotReturned: 100
};

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

const initial = {
  customers: [CUSTOMER], representatives: [REP], products: [PRODUCT],
  invoices: [], collections: [], returns: [LIVE_RETURN, CANCELLED_RETURN],
  stockReceipts: [RECEIPT],
  inventoryLayers: [{ id: 'rc1::2026-12-10::60', productId: 'p1', quantity: 5, unitCost: 60, receiptId: 'rc1', date: '2026-12-10' }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: NOW
};
let persisted = initial;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: persisted }), dbSave: async (p) => { persisted = applySavePayload(persisted, p); return { success: true }; },
  licenseRead: async () => ({ success: true, license: { activated: true, type: 'permanent', machineId: 'AAAA', state: 'permanent', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-1' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const acct = await import(path.join(ROOT, 'node_modules/.tmp', `bnew1-acc-${process.pid}.mjs`));
const data = () => persisted;
const mounted = { data, mods: acct, app: () => api, act, settle: (ms) => new Promise((r) => setTimeout(r, ms)) };

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const before = mounted.data();
eq('٠) البذر: مرتجعين (واحد ملغي) ورصيد العميل ٢٠٠', [(before.returns || []).length, mounted.mods.getCustomerBalance(before.customers[0], before)], [2, 200]);

await mounted.act(async () => {
  await mounted.app().updateStockReceipt('rc1', { representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 61 }], totalValue: 305, paidAmount: 0, notes: '' }, { confirmNegativeStock: true });
});
await mounted.settle(400);

const after = mounted.data();
const cancelled = (after.returns || []).find((r) => r.id === 'ret-cancelled');
console.log('  بعد التصحيح: مرتجعات', (after.returns || []).length, '· الملغي موجود؟', !!cancelled, '· الكاش', cancelled && cancelled.cashNotReturned, '· الرصيد', mounted.mods.getCustomerBalance(after.customers[0], after));
eq('١) عدد المرتجعات ما نقصش', (after.returns || []).length, 2);
eq('٢) المرتجع الملغي لسه موجود', !!cancelled, true);
eq('٣) الكاش المحتجز زي ما هو', cancelled && Number(cancelled.cashNotReturned), 100);
eq('٤) رصيد العميل ما اتغيّرش', mounted.mods.getCustomerBalance(after.customers[0], after), 200);
const auditText = (after.auditLogs || []).map((l) => String(l.details || '')).join(' | ');
eq('٥) التدقيق بيقول إن الملغي اتحفظ', /مرتجعات ملغية محفوظة/.test(auditText), true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
