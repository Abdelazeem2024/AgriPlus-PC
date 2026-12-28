/**
 * PC-050 (قرار المالك ١٥ ديسمبر) — **قياس على الصفحة نفسها**، مش على دالة مساعدة.
 *
 * الوجهان:
 *  ١) سطر «كاش اتدفع ولم يُرَد» في كشف الحساب لازم يتأرخ بتاريخ **الإلغاء** (`cancelledAt`)،
 *     لا تاريخ المرتجع. مقاس التقرير: مرتجع ١٠ يناير اتلغى ٣ فبراير بكاش ١٠٠ ⇒ كان بيظهر في يناير.
 *  ٢) الكاش المحتجز كان غايب من إجماليات الملخص — والورقة اللي بتطبع للعميل ما كانتش بتفسّر
 *     «المتبقي».
 *
 * الحارس بيرندر صفحة `CustomerStatement` الحقيقية (ستور حقيقي + راوتر حقيقي + بيانات حقيقية)،
 * بيقرا صف الجدول من الـDOM، وبيضغط زر «طباعة» نفسه وبياخد الـHTML اللي بيتسلّم لمحرك الطباعة.
 */
import assert from 'node:assert/strict';
import { applySavePayload } from './helpers/apply-save-payload.mjs';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
const NOW = '2026-12-11T10:00:00.000Z';
const out = path.join(HERE, 'node_modules', '.tmp', `pc050page-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};\nexport { default as CustomerStatement } from ${JSON.stringify(path.join(ROOT, 'src/pages/CustomerStatement.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  jsx: 'automatic',
  nodePaths: [path.join(HERE, 'node_modules')],
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom', 'recharts'], loader: { '.ttf': 'dataurl' }
});

const CUSTOMER = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW };
const INVOICE = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', date: '2026-01-05',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 1000, total: 1000, costAtSale: 400 }],
  subtotal: 1000, discount: 0, total: 1000, notes: '', createdAt: NOW, updatedAt: NOW
};
const COLLECTION = { id: 'k1', customerId: 'c1', customerName: 'مزارع', amount: 1000, invoiceId: 'i1', date: '2026-01-05', notes: '', createdAt: NOW };
// مرتجع ١٠ يناير، اتلغى ٣ فبراير، والكاش ١٠٠ فضل مع العميل
const RETURN = {
  id: 'r1', customerId: 'c1', customerName: 'مزارع', invoiceId: 'i1', date: '2026-01-10',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100, costAtSale: 40 }],
  total: 100, refundAmount: 0, notes: '', createdAt: NOW, updatedAt: NOW,
  cancelled: true, cancelledAt: '2026-02-03T09:00:00.000Z', cancelReason: 'غلط', cashNotReturned: 100
};

let persisted = {
  customers: [CUSTOMER], representatives: [], products: [], invoices: [INVOICE], collections: [COLLECTION], returns: [RETURN],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: NOW
};

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

let printedHtml = '';
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: persisted }), dbSave: async (p) => { persisted = applySavePayload(persisted, p); return { success: true }; },
  licenseRead: async () => ({ success: true, license: { activated: true, type: 'permanent', machineId: 'AAAA', state: 'permanent', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-2' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true,
  printHtmlReport: async (html) => { printedHtml = String(html || ''); return { success: true }; }
};

const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { MemoryRouter, Routes, Route } = await import('react-router-dom');
const { AppProvider, CustomerStatement } = await import(out);

const container = document.createElement('div');
document.body.appendChild(container);   // لازم يكون في الصفحة عشان نقدر نقرا الـDOM
const root = createRoot(container);
await act(async () => {
  root.render(React.createElement(AppProvider, null,
    React.createElement(MemoryRouter, { initialEntries: ['/customers/c1/statement'] },
      React.createElement(Routes, null,
        React.createElement(Route, { path: '/customers/:id/statement', element: React.createElement(CustomerStatement) })
      )
    )
  ));
});
for (let i = 0; i < 200; i++) { await new Promise((r) => setTimeout(r, 25)); if (document.body.textContent && document.body.textContent.includes('كاش')) break; }
await act(async () => { await new Promise((r) => setTimeout(r, 200)); });

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ── الشاشة: صف الكاش المحتجز وتاريخه ───────────────────────────────────────────────
console.log('  نص الصفحة (أول ٣٠٠):', (document.body.textContent || '').replace(/\s+/g, ' ').slice(0, 300));
const rows = Array.from(document.querySelectorAll('tr'));
const keptRow = rows.find((tr) => /كاش اتدفع ولم يُرَد/.test(tr.textContent || ''));
console.log('  صف الكاش المحتجز على الشاشة:', keptRow ? keptRow.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) : '(مش موجود)');
eq('١) الصفحة فيها سطر الكاش المحتجز', !!keptRow, true);
const keptText = keptRow ? keptRow.textContent : '';
// التاريخ بيتطبع بصيغة ar-EG-u-nu-latn: يوم/شهر/سنة — بنقيس إنه فبراير ٢٠٢٦ مش يناير
eq('٢) تاريخ السطر = تاريخ الإلغاء (٣ فبراير ٢٠٢٦)', /3\s*فبراير\s*2026|3\s*\/\s*2\s*\/\s*2026|03\/02\/2026/.test(keptText), true);
eq('٣) ومش تاريخ المرتجع (١٠ يناير)', /10\s*يناير|10\s*\/\s*1\s*\/\s*2026/.test(keptText), false);

// ── الورق: زر «طباعة» الحقيقي والـHTML اللي بيتسلّم لمحرك الطباعة ────────────────────
const printBtn = Array.from(document.querySelectorAll('button')).find((b) => /طباعة/.test(b.textContent || ''));
eq('٤) زر الطباعة موجود في الصفحة', !!printBtn, true);
if (printBtn) {
  await act(async () => { printBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  await new Promise((r) => setTimeout(r, 400));
}
console.log('  طول الـHTML المطبوع:', printedHtml.length);
eq('٥) الطباعة وصلت لمحرك الطباعة', printedHtml.length > 0, true);
eq('٦) والورقة فيها مكوّن «كاش محتجز لم يُرَد»', /كاش محتجز لم يُرَد/.test(printedHtml), true);
eq('٧) وبقيمته ١٠٠', /100\.00/.test(printedHtml), true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
