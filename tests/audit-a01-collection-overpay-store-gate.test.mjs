/**
 * A-01 (مقاس ١٤ ديسمبر) — بوابة «تحصيل أكبر من المستحق» لازم تكون في المتجر مش في الشاشة.
 *
 * قبل: `collectionOverpayGate` كانت في `Collections.tsx` بس. أي نداء تاني لـ`addCollection`
 * (زي `collection.create` الجاي من المزامنة) كان بيعدّي بلا سؤال.
 * مقاس قبل الإصلاح: عميل مديون ١٠٠٠ · نداء مباشر بتحصيل ١٤٠٠ ⇒ اتحفظ، الرصيد −٤٠٠.
 * بعد: النداء المباشر بيترفض برسالة، والشاشة اللي سألت بتبعت `overpayConfirmed` فبتتحفظ.
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
db.saveAllData({ customers: [{ id: 'c1', name: 'مزارع أ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }], representatives: [], products: [{ id: 'p1', name: 'صنف أ', unit: 'كيس', purchasePrice: 600, salePrice: 1000, minStock: 0, currentStock: 5, createdAt: D, updatedAt: D }], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 5, unitCost: 600, receiptId: 'r0', date: D }], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: D });
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const alerts = []; let confirms = 0;
window.electronAPI = { getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }), dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p), licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }), dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + Math.floor(Math.random() * 1e9) }), showMessageSync: (m) => { alerts.push(String(m)); }, showConfirmSync: () => { confirms++; return true; } };
const out = path.join(ROOT, 'node_modules', '.tmp', `a01g-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getCustomerBalance } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise(r => setTimeout(r, 25));
const wait = () => new Promise(r => setTimeout(r, 350));
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 1000, total: 1000 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: D }, 0); });
await wait();
const due = getCustomerBalance(db.loadAllData().customers[0], db.loadAllData());
eq('٠) مديونية العميل ١٠٠٠', due, 1000);
const alertsBefore = alerts.length;
let direct = true;
await act(async () => { direct = await api.addCollection({ customerId: 'c1', customerName: 'مزارع أ', amount: 1400, date: D, notes: '' }); });
await wait();
const d1 = db.loadAllData();
eq('١) نداء مباشر بتحصيل ١٤٠٠ (أكبر من المستحق) ⇒ مرفوض', direct, false);
eq('٢) ما اتحفظش أي تحصيل', (d1.collections || []).length, 0);
eq('٣) الرصيد زي ما هو ١٠٠٠', getCustomerBalance(d1.customers[0], d1), 1000);
eq('٤) الرسالة قالت السبب', alerts.slice(alertsBefore).some(m => m.includes('أكبر من المستحق')), true);
const confirmsBefore = confirms;
let viaScreen = false;
await act(async () => { viaScreen = await api.addCollection({ customerId: 'c1', customerName: 'مزارع أ', amount: 1400, date: D, notes: 'دفعة مقدمة' }, { overpayConfirmed: true }); });
await wait();
const d2 = db.loadAllData();
eq('٥) مسار الشاشة (بعد تأكيد المستخدم) بيتحفظ', viaScreen, true);
eq('٦) التحصيل موجود', (d2.collections || []).length, 1);
eq('٧) المتجر ما بيسألش لوحده (التأكيد مسؤولية الشاشة)', confirms - confirmsBefore, 0);
eq('٨) الرصيد بقى −٤٠٠ (دفعة مقدمة مسمّاة)', getCustomerBalance(d2.customers[0], d2), -400);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
