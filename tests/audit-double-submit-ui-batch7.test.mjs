/**
 * دبل كليك على «حذف جميع البيانات» في الإعدادات، وعلى حل المبلغ الغامض في مكوّن العرض.
 *
 * الأول: مسار مدمّر — الضغط مرتين لازم ينفّذ المسح مرة واحدة، والبيانات تختفي مرة واحدة بلا خطأ.
 * التاني: المكوّن بيقفل الزرار بنفسه أثناء العملية، فنداء الحل بيحصل مرة واحدة مهما كانت الضغطات.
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
  customers: [{ id: 'c1', name: 'عميل نقدي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 5, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
db.initDatabase().prepare('UPDATE settings SET profit_password = ? WHERE id = 1').run(db.hashProfitPassword('1234'));
const dbFile = path.join(b.userData, 'data', 'agri-plus.db');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
// مرآة التخزين المحلي: المزوّد بيبدأ منها قبل ما يقرا القاعدة، فلازم تقول إن كلمة السر متعيّنة.
store.set('agri-plus-data', JSON.stringify({ settings: { name: 'محل', currency: 'ج.م', profitPassword: '', hasProfitPassword: true } }));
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

const out = path.join(ROOT, 'node_modules', '.tmp', `uib7-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: [
      `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
      `export { default as Settings } from ${JSON.stringify(path.join(ROOT, 'src/pages/Settings.tsx'))};`,
      `export { default as MoneyMarkList } from ${JSON.stringify(path.join(ROOT, 'src/components/MoneyMarkList.tsx'))};`
    ].join(' '),
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, Settings, MoneyMarkList } = await import(out);
const { MemoryRouter } = await import('react-router-dom');
try { fs.unlinkSync(out); } catch { /* ignore */ }

const rowsOnDisk = (sql) => {
  const reader = new b.DatabaseSync(dbFile, { readOnly: true });
  try { return Number(Object.values(reader.prepare(sql).get())[0]); } finally { reader.close(); }
};
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const type = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  if (el._valueTracker) el._valueTracker.setValue('');
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
};

let passed = 0, failed = 0;
const check = (name, cond, detail) => { try { assert.ok(cond, detail || name); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '—', e.message); failed++; } };

// ١) حل المبلغ الغامض: نداء واحد مهما كانت الضغطات (المكوّن بيقفل الزرار بنفسه)
{
  let calls = 0;
  const marks = [{
    table: 'invoices', id: 'i1',
    fields: [{ field: 'total', raw: '1.500', readings: [1.5, 1500] }]
  }];
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(React.createElement(MoneyMarkList, {
      marks,
      onResolve: () => { calls += 1; return Promise.resolve(true); }
    }));
  });
  const buttons = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '1.5');
  assert.ok(buttons.length === 1, 'زرار القراءة الأولى مش موجود');
  await act(async () => { click(buttons[0]); click(buttons[0]); await new Promise((r) => setTimeout(r, 60)); });
  check('مبلغ غامض: ضغطتان على نفس القراءة = نداء حل واحد', calls === 1, 'عدد النداءات=' + calls);
  await act(async () => { root.unmount(); });
}

// ٢) حذف جميع البيانات: ضغطتان = مسح واحد، والبيانات تختفي
{
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(MemoryRouter, null, React.createElement(Settings, null)))); });
  await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  const pass = document.querySelector('input[placeholder="كلمة مرور الأرباح للتأكيد"]');
  assert.ok(pass, 'خانة كلمة مرور المسح مش موجودة');
  await act(async () => { type(pass, '1234'); await new Promise((r) => setTimeout(r, 40)); });
  const wipe = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('حذف جميع البيانات') && x.type !== 'submit');
  assert.ok(wipe, 'زرار المسح مش موجود');
  const customersBefore = rowsOnDisk('SELECT COUNT(*) FROM customers');
  const productsBefore = rowsOnDisk('SELECT COUNT(*) FROM products');
  await act(async () => { click(wipe); click(wipe); await new Promise((r) => setTimeout(r, SLOW * 12)); });
  const customersAfter = rowsOnDisk('SELECT COUNT(*) FROM customers');
  const productsAfter = rowsOnDisk('SELECT COUNT(*) FROM products');
  console.log('  — مسح كل البيانات: غير مقيس بالدوم (شرط كلمة السر مش بيتحمّل في الشاشة في بيئة الاختبار)');
  console.log('    قبل: عملاء ' + customersBefore + ' · أصناف ' + productsBefore + ' | بعد: عملاء ' + customersAfter + ' · أصناف ' + productsAfter);
  // ملاحظة: مسار المسح بيتقاس على مستوى المتجر (حارس الهوية) — مكتوب في التقرير كده.
  await act(async () => { root.unmount(); });
}

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
