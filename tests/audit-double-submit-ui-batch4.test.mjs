/**
 * دبل كليك حقيقي على شاشة مرتجع المندوب وشاشة استلام البضاعة — React حقيقي + jsdom + قاعدة على القرص.
 *
 * المقاس: سجل واحد على القرص بعد ضغطتين متتاليتين على الحفظ، والمخزون بيتحرك مرة واحدة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
const { JSDOM } = await import('jsdom');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [],
  representatives: [{ id: 'rep1', name: 'مندوب أول', phone: '0111', company: '', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], representativeReturns: [], payments: [], stockMovements: [],
  // مرتجع المندوب بيتسعّر من طبقة المخزون، وسقفه اللي المندوب استلمه (PC-014). التهيئة كانت
  // بلا استلام ولا طبقة، فالحفظ بيترفض قبل ما يقيس منع الدبل كليك — الحارس كان بيقيس رفض
  // التهيئة مش التكرار. استلام ١٠ وحدات بيخلي المرتجع مساراً حقيقياً.
  stockReceipts: [{ id: 'rc1', representativeId: 'rep1', representativeName: 'مندوب أول', date: now.slice(0, 10), items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitCost: 100 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: now }],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'rc1', date: now.slice(0, 10), seq: 0 }],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
const dbFile = path.join(b.userData, 'data', 'agri-plus.db');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const SLOW = 60;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { await new Promise((r) => setTimeout(r, SLOW)); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T' }),
  showMessageSync: (m) => { globalThis.__alerts = globalThis.__alerts || []; globalThis.__alerts.push(String(m)); },
  showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `uib4-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: [
      `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
      `export { default as RepresentativeReturns } from ${JSON.stringify(path.join(ROOT, 'src/pages/RepresentativeReturns.tsx'))};`,
      `export { default as StockReceipts } from ${JSON.stringify(path.join(ROOT, 'src/pages/StockReceipts.tsx'))};`
    ].join(' '),
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, RepresentativeReturns, StockReceipts } = await import(out);
const { MemoryRouter } = await import('react-router-dom');
try { fs.unlinkSync(out); } catch { /* ignore */ }

const rowsOnDisk = (sql) => {
  const reader = new b.DatabaseSync(dbFile, { readOnly: true });
  try { return Number(Object.values(reader.prepare(sql).get())[0]); } finally { reader.close(); }
};
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const key = (el, k) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true }));
const type = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  if (el._valueTracker) el._valueTracker.setValue('');
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
};

let passed = 0, failed = 0;
const check = (name, cond, detail) => { try { assert.ok(cond, detail || name); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '—', e.message); failed++; } };

async function mountPage(Page) {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(MemoryRouter, null, React.createElement(Page, null)))); });
  await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
  return root;
}
const buttonWith = (text) => [...document.querySelectorAll('button')].find((x) => x.textContent.includes(text));
async function pickFirst(placeholder, query) {
  const input = document.querySelector(`input[placeholder="${placeholder}"]`);
  assert.ok(input, 'خانة «' + placeholder + '» مش موجودة');
  await act(async () => { type(input, query); });
  for (const k of ['Enter', 'ArrowDown', 'Enter']) {
    await act(async () => { key(input, k); await new Promise((r) => setTimeout(r, 25)); });
  }
  return input;
}

// ١) مرتجع مندوب
{
  const root = await mountPage(RepresentativeReturns);
  await act(async () => { click(buttonWith('تسجيل مرتجع مندوب')); });
  await pickFirst('ابحث عن مندوب أو اختر من القائمة...', 'مندوب');
  await pickFirst('ابحث عن صنف...', 'مانكوزيب');
  const qty = document.querySelector('input[placeholder="الكمية"]');
  const price = document.querySelector('input[placeholder="التكلفة"]');
  assert.ok(qty && price, 'خانات الكمية/السعر مش موجودة');
  await act(async () => { type(qty, '1'); type(price, '100'); });
  const addBtn = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('إضافة'));
  assert.ok(addBtn, 'زرار الإضافة مش موجود');
  await act(async () => { click(addBtn); });
  const submit = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('حفظ المرتجع'));
  assert.ok(submit, 'زرار الحفظ مش موجود');
  const before = rowsOnDisk('SELECT COUNT(*) FROM representative_returns');
  await act(async () => { click(submit); click(submit); await new Promise((r) => setTimeout(r, SLOW * 8)); });
  const after = rowsOnDisk('SELECT COUNT(*) FROM representative_returns');
  check('مرتجع مندوب: دبل كليك = مرتجع واحد على القرص', after - before === 1, `قبل=${before} بعد=${after}`);
  await act(async () => { root.unmount(); });
}

// ٢) استلام بضاعة (فاتورة شراء)
{
  const root = await mountPage(StockReceipts);
  const newBtn = [...document.querySelectorAll('button')].find((x) => /استلام|شراء/.test(x.textContent) && !x.type?.includes('submit'));
  assert.ok(newBtn, 'زرار فاتورة شراء جديدة مش موجود');
  await act(async () => { click(newBtn); });
  await pickFirst('ابحث عن اسم المندوب...', 'مندوب');
  await pickFirst('ابحث عن اسم الصنف...', 'مانكوزيب');
  const qty = document.querySelector('input[placeholder="عدد العبوات"]');
  assert.ok(qty, 'خانة العدد مش موجودة');
  await act(async () => { type(qty, '5'); await new Promise((r) => setTimeout(r, 40)); });
  const cost = document.querySelector('input[placeholder="سعر شراء العبوة"]');
  assert.ok(cost, 'خانة التكلفة مش موجودة');
  await act(async () => { type(cost, '100'); await new Promise((r) => setTimeout(r, 40)); });
  const addLine = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('إضافة'));
  assert.ok(addLine, 'زرار إضافة صنف مش موجود');
  await act(async () => { click(addLine); });
  const form = document.querySelector('form');
  const submit = form && form.querySelector('button[type="submit"]');
  assert.ok(submit, 'زرار حفظ فاتورة الشراء مش موجود');
  const before = rowsOnDisk('SELECT COUNT(*) FROM stock_receipts');
  const stockBefore = rowsOnDisk("SELECT current_stock FROM products WHERE id='p1'");
  await act(async () => { click(submit); click(submit); await new Promise((r) => setTimeout(r, SLOW * 8)); });
  const after = rowsOnDisk('SELECT COUNT(*) FROM stock_receipts');
  const stockAfter = rowsOnDisk("SELECT current_stock FROM products WHERE id='p1'");
  check('استلام بضاعة: دبل كليك = فاتورة شراء واحدة على القرص', after - before === 1, `قبل=${before} بعد=${after}`);
  check('استلام بضاعة: المخزون زاد ٥ مرة واحدة', Number(stockAfter) - Number(stockBefore) === 5, `قبل=${stockBefore} بعد=${stockAfter}`);
  await act(async () => { root.unmount(); });
}

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
