/**
 * تحقّق من طرفه لطرفه على الفلوس — أداة تحقق، مش باتش.
 * =====================================================
 * بتشتغل على **أي شجرة مدموجة**: بتركّب `AppProvider` الحقيقي على react-dom في jsdom،
 * وبتنفّذ سيناريو واحد طويل (١٠ خطوات)، وبتطبع جدول بعد كل خطوة، وفي الآخر بتحكم على ٧ أحكام
 * بتقارن **أسطح مختلفة** لنفس الرقم (شاشة/كشف/مساعد/دالة) — مش تقرا شيفرة.
 * قارئ الكشف بياخد الرقم من التسمية اللي جنبه والإشارة من التسمية نفسها: «رصيد دائن للعميل»
 * بتتعامل معاه كرصيد سالب، و«الرصيد الحالي» بتتعامل معاه بإشارته زي ما هي.
 *
 * التشغيل:  cd <tree> && node tests/verify-money-end-to-end.mjs
 * المخرج:   جدول الخطوات + الأحكام · كود 0 لو كل الأحكام سليمة، 1 غير كده.
 *
 * ملاحظة: لو مكوّن ناقص في الشجرة (دالة/حقل)، الأداة بتقول اسمه وبتخرج 1 — ما بتسقطش بصمت.
 *
 * الاعتماديات: npm install (jsdom في devDependencies، وesbuild بييجي مع vite).
 * إزاي تتأكد إن الأداة بتفشل فعلاً؟ كل حكم اتكسر عمداً واتقاس:
 *   ١) التقارير تعرض totalSales − 1 ⇒ حكم المبيعات أحمر (تقارير 1,959.00 · أرباح/مساعد/دالة 1,960.00 ⇒ 6/7 وكود 1)
 *   ٢) الكشف يعرض statement.balance + 1 ⇒ حكم الرصيد أحمر (اتقاس على التسميتين: «الرصيد الحالي» −3,820.92
 *      و«رصيد دائن للعميل» −3,822.92، والدالة −3,821.92 في الحالتين ⇒ 6/7 وكود 1)
 *   ٣) الاستلام ما يحدّثش purchasePrice ⇒ حكم سعر الصنف أحمر
 *   ٤) الاستلام يكتب حركتين للسطر ⇒ حكم الحركات أحمر
 *   ٥) المساعد ما يقولش «دائن» ⇒ حكمَي الرصيد والزيادة حمر
 *   ٦) (شجرة 1.7.22 قبل الدمج) إيراد البند المجهول يدخل الربح المؤكد ⇒ حكم المجهول أحمر
 *   ٧) الاستلام يقبل تكلفة فاضية كصفر ⇒ حكم الفراغ أحمر
 */
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
let esbuild, JSDOM;
try {
  esbuild = require('esbuild');
  ({ JSDOM } = require('jsdom'));
} catch (e) {
  console.error('✗ الأداة محتاجة esbuild و jsdom — شغّل npm install في الشجرة الأول.');
  console.error('  ' + (e && e.message ? e.message.split('\n')[0] : e));
  process.exit(1);
}

const TREE = process.cwd();
const DAY = '2026-12-10';
const PASS = '1234';

// ─────────────────────────────── الحزمة ───────────────────────────────
function buildBundle() {
  const out = path.join(os.tmpdir(), `verify-money-${process.pid}.mjs`);
  esbuild.buildSync({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { MemoryRouter, Routes, Route } from 'react-router-dom';
        import { AppProvider, useApp } from ${JSON.stringify(path.resolve(TREE, 'src/store/AppContext.tsx'))};
        import ReportsPage from ${JSON.stringify(path.resolve(TREE, 'src/pages/Reports.tsx'))};
        import ProfitsPage from ${JSON.stringify(path.resolve(TREE, 'src/pages/Profits.tsx'))};
        import CustomerStatementPage from ${JSON.stringify(path.resolve(TREE, 'src/pages/CustomerStatement.tsx'))};
        export * as ACC from ${JSON.stringify(path.resolve(TREE, 'src/lib/accounting.ts'))};
        export * as AI from ${JSON.stringify(path.resolve(TREE, 'src/lib/ai/queryExecutor.ts'))};
        let ctx = null;
        function Probe() { ctx = useApp(); return null; }
        export function mount(el) { createRoot(el).render(React.createElement(AppProvider, null, React.createElement(Probe, null))); }
        export function getCtx() { return ctx; }
        export function reportsPage() { return React.createElement(MemoryRouter, null, React.createElement(ReportsPage)); }
        export function profitsPage() { return React.createElement(MemoryRouter, null, React.createElement(ProfitsPage)); }
        export function statementPage(customerId) {
          return React.createElement(MemoryRouter, { initialEntries: ['/customers/' + customerId + '/statement'] },
            React.createElement(Routes, null, React.createElement(Route, { path: '/customers/:id/statement', element: React.createElement(CustomerStatementPage) })));
        }
        export function mountNode(el, node) {
          createRoot(el).render(React.createElement(AppProvider, null, node));
        }
        export { React };
      `,
      resolveDir: TREE,
      loader: 'tsx'
    },
    bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"' },
    loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' },
    outfile: out, logLevel: 'silent'
  });
  return out;
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  globalThis.localStorage = dom.window.localStorage;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom مش فيه canvas — المكتبات (jspdf) بتنادي getContext وقت التحميل؛ بنسكّتها بدل ما تزعّق.
  dom.window.HTMLCanvasElement.prototype.getContext = () => null;
  dom.window.focus = () => {};
  return dom;
}

// ─────────────────────────────── البيانات ───────────────────────────────
const product = (id, name, cost, sale) => ({
  id, name, tradeName: '', activeIngredient: '', concentration: '', company: 'شركة',
  unit: 'عبوة', purchasePrice: cost, salePrice: sale, minStock: 0, currentStock: 10,
  category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY
});

function baseData() {
  return {
    customers: [{ id: 'c0', name: 'عميل قديم', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
    representatives: [{ id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active' }],
    products: [product('p1', 'مبيد أ', 100, 150), product('p2', 'سماد ب', 50, 80),
      // p3 مخزونه صفر ومفيش له طبقة شراء: تكلفة أي بيع منه غير معروفة — مش صفر.
      { ...product('p3', 'صنف بلا رصيد', 0, 200), currentStock: 0 }],
    invoices: [], collections: [], returns: [],
    // مخزون افتتاحي: ١٠ وحدات من كل صنف بطبقات معروفة — السيناريو بيبدأ على بضاعة موجودة
    stockReceipts: [{
      id: 'sr0', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-01', notes: '', totalValue: 1500, paidAmount: 0,
      createdAt: DAY,
      items: [
        { productId: 'p1', productName: 'مبيد أ', quantity: 10, unitCost: 100 },
        { productId: 'p2', productName: 'سماد ب', quantity: 10, unitCost: 50 }
      ]
    }],
    inventoryLayers: [
      { id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'sr0', date: '2026-12-01', seq: 1, createdAt: DAY },
      { id: 'L2', productId: 'p2', quantity: 10, unitCost: 50, receiptId: 'sr0', date: '2026-12-01', seq: 2, createdAt: DAY }
    ],
    representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    auditLogs: [], trialStart: DAY,
    settings: { name: 'محل التحقق', phone: '', address: '', currency: 'ج.م', profitPassword: PASS },
    license: { activated: true, type: 'permanent', machineId: 'M1' }
  };
}

// ─────────────────────────────── أدوات ───────────────────────────────
const money = (n) => (n === null || n === undefined || n === '' ? '—' : Number(n).toFixed(2));
const num = (s) => {
  const m = String(s ?? '').replace(/[\u200e\u200f\u061c]/g, '').match(/-?\d[\d,]*(?:\.\d+)?/);
  return m ? Number(m[0].replace(/,/g, '')) : NaN;
};
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ');
const results = [];
const deletedDocs = [];
const warnings = [];
// ١٢ ديسمبر: الأداة بتحكم بـ`judge` مش بـ`assert`، فعدّاد البوابة كان بيقراها «بلا تنفيذ» =
// أحمر. `__agriCheck` هو الطريق المسجَّل لحارس شريف ما بيستعملش assert — بيعلن عدد الأحكام اللي
// **اتنفّذت**. الحكم الفاشل لسه بيموت بالكود 1 (تحت)، فالعدّاد ما بيخفّفش الحكم.
const judge = (name, ok, detail) => {
  results.push({ name, ok, detail });
  if (typeof globalThis.__agriCheck === 'function') globalThis.__agriCheck(1);
};
const log = (...a) => console.log(...a);

let snapshot = null;
let bundlePath;
try {
  bundlePath = buildBundle();
} catch (e) {
  console.error('✗ الحزمة ما اتبنتش: ' + (e && e.message ? String(e.message).split('\n')[0] : e));
  process.exit(1);
}
const dom = setupDom();
const alerts = [];
const confirms = [];
globalThis.window.electronAPI = {
  dbInitStatus: async () => ({ ok: true, ready: true, state: 'ready' }),
  dbLoad: async () => ({ success: true, data: snapshot || baseData() }),
  dbSave: async () => ({ success: true }),
  dbAckInvoiceSeqWarning: async () => ({ ok: true }),
  dbExportJson: async () => ({ success: true, data: '{}' }),
  dbNextInvoiceNumber: async () => ({ success: false }),
  authVerifyProfitPassword: async (pw) => ({ success: true, valid: String(pw) === PASS, hasPassword: true }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m && m.message ? m.message : m)); return true; },
  focusWindow: () => {}, notifyFlushComplete: () => {}, onRequestFlushBeforeClose: () => () => {}
};

const B = await import(pathToFileURL(bundlePath).href);
const { act } = B.React;
const settle = async (ms = 60) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const ctx = () => B.getCtx();

await act(async () => { B.mount(document.getElementById('root')); });
for (let i = 0; i < 80 && !(ctx() && ctx().data); i++) await settle(20);
if (!ctx() || !ctx().data) { console.error('✗ البرنامج ما اتركّبش (AppProvider ما وصلش لحالة بيانات)'); process.exit(1); }

const data = () => ctx().data;
const products = () => data().products || [];
const stockOf = (id) => (products().find(p => p.id === id) || {}).currentStock;
let customerId = '';
const balanceOf = () => {
  if (!customerId) return null;
  const c = (data().customers || []).find(x => x.id === customerId);
  return c ? B.ACC.getCustomerBalance(c, data()) : null;
};
const summary = () => B.ACC.getProfitSummary(data().invoices || [], data().returns || [], products());
const ask = (q) => B.AI.runAssistantQuerySync(q, data(), { now: new Date('2026-12-10T12:00:00Z'), bypassProfitLock: true }).result;

// ─────────────────────────────── الجدول ───────────────────────────────
const table = [];
function record(step, extra = '') {
  const s = summary();
  table.push({
    step,
    stockP1: stockOf('p1'), stockP2: stockOf('p2'), stockP3: stockOf('p3'),
    balance: balanceOf(),
    sales: s.sales, cost: s.cost, known: s.netProfit,
    unknown: s.unknownCostLines, movements: (data().stockMovements || []).length,
    extra
  });
}
function printTable() {
  const head = ['الخطوة', 'مخزون p1', 'مخزون p2', 'مخزون p3', 'رصيد العميل', 'المبيعات', 'التكلفة', 'الربح المؤكد', 'بنود مجهولة', 'حركات'];
  const rows = table.map(r => [r.step, String(r.stockP1), String(r.stockP2), String(r.stockP3), money(r.balance), money(r.sales), money(r.cost), money(r.known), String(r.unknown), String(r.movements)]);
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)));
  const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join(' | ');
  log('\n' + line(head));
  log(widths.map(w => '-'.repeat(w)).join('-+-'));
  for (const r of rows) log(line(r));
}

// ─────────────────────────────── السيناريو ───────────────────────────────
log('\n=== تحقّق من طرفه لطرفه على الفلوس — سيناريو واحد طويل ===');
log(`الشجرة: ${TREE}`);

record('٠) البداية');

// ١) عميل جديد
if (typeof ctx().addCustomer !== 'function') { console.error('✗ addCustomer مش موجودة في السياق'); process.exit(1); }
const ok1 = await ctx().addCustomer({ name: 'عميل جديد', phone: '0111', address: '', region: '', notes: '', status: 'active', openingBalance: 0 });
await settle();
customerId = ((data().customers || []).slice(-1)[0] || {}).id || '';
record('١) عميل جديد', ok1 && customerId ? `id ${customerId}` : '✗ فشل: ' + alerts.join(' | '));

// ٢) فاتورة بعميل جديد + خصم
const inv1 = {
  customerId, customerName: 'عميل جديد', date: DAY, notes: '', discount: 100, paidAmount: 0,
  items: [
    { productId: 'p1', productName: 'مبيد أ', quantity: 10, unitPrice: 150, total: 1500 },
    { productId: 'p2', productName: 'سماد ب', quantity: 2, unitPrice: 80, total: 160 }
  ]
};
const ok2 = await ctx().addInvoice(inv1, 0);
await settle(200);
const invoice1 = (data().invoices || [])[0];
record('٢) فاتورة + خصم', ok2 ? `إجمالي ${money(invoice1 && invoice1.total)}` : '✗ فشلت');
if (!ok2 || !invoice1) { console.error('✗ الفاتورة ما اتحفظتش: ' + alerts.join(' | ')); process.exit(1); }

// ٣) مرتجع جزئي على نفس الفاتورة
const ok3 = await ctx().addReturn({
  invoiceId: invoice1.id, customerId, customerName: 'عميل جديد', date: DAY, notes: '', refundAmount: 0,
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150, total: 300 }]
});
await settle(200);
record('٣) مرتجع جزئي', ok3 ? '' : '✗ فشل: ' + alerts.join(' | '));

// ٤) تحصيل جزئي
const ok4 = await ctx().addCollection({ customerId, customerName: 'عميل جديد', invoiceId: invoice1.id, date: DAY, amount: 500, notes: '' });
await settle(200);
record('٤) تحصيل جزئي', ok4 ? '' : '✗ فشل');

// ٥) تحصيل زيادة على المتبقي
const before5 = balanceOf();
const input5 = { customerId, customerName: 'عميل جديد', date: DAY, amount: 5000, notes: 'زيادة' };
const countBefore5 = (data().collections || []).length;
const alertsBefore5 = alerts.length;
const unconfirmed5 = await ctx().addCollection(input5);
await settle(200);
const unconfirmedClean5 = unconfirmed5 === false && balanceOf() === before5
  && (data().collections || []).length === countBefore5
  && alerts.slice(alertsBefore5).some(m => /دفعة مقدمة/.test(m));
const ok5 = await ctx().addCollection(input5, { overpayConfirmed: true });
await settle(200);
const after5 = balanceOf();
const confirmed5 = ok5 === true && Math.abs((before5 - after5) - input5.amount) < 0.005
  && (data().collections || []).length === countBefore5 + 1;
record('٥) تحصيل زيادة', confirmed5 ? `الرصيد ${money(before5)} → ${money(after5)}` : '✗ فشل');

// ٦) فاتورة تانية وتعديل كميتها
const ok6a = await ctx().addInvoice({
  customerId, customerName: 'عميل جديد', date: DAY, notes: '', discount: 0, paidAmount: 0,
  items: [{ productId: 'p2', productName: 'سماد ب', quantity: 4, unitPrice: 80, total: 320 }]
}, 0);
await settle(200);
const invoice2 = (data().invoices || []).find(i => i.id !== invoice1.id);
const stockBefore6 = stockOf('p2');
const ok6b = invoice2 ? await ctx().updateInvoice(invoice2.id, {
  ...invoice2,
  items: [{ productId: 'p2', productName: 'سماد ب', quantity: 3, unitPrice: 80, total: 240 }]
}) : false;
await settle(200);
record('٦) تعديل كمية فاتورة', `p2 ${stockBefore6} → ${stockOf('p2')}${ok6a && ok6b ? '' : ' · ✗ ' + alerts.slice(-2).join(' | ')}`);

// ٧) استلام بسعر شراء جديد
const ok7 = await ctx().addStockReceipt({
  representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-11', notes: 'سعر جديد', paidAmount: 0,
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 5, unitCost: 120 }]
});
await settle(200);
record('٧) استلام بسعر جديد', ok7 ? `سعر الشراء ${money((products().find(p => p.id === 'p1') || {}).purchasePrice)}` : '✗ فشل: ' + alerts.slice(-1));

// ٨) حذف فاتورة
const stockBefore8 = stockOf('p2');
if (invoice2) { deletedDocs.push(String(invoice2.id)); ctx().deleteInvoice(invoice2.id); await settle(400); }
record('٨) حذف فاتورة', `p2 ${stockBefore8} → ${stockOf('p2')}`);

// ٩) بيع صنف تكلفته غير معروفة (مفيش له طبقة شراء)
const profitBefore9 = summary().netProfit;
const ok9 = await ctx().addInvoice({
  customerId, customerName: 'عميل جديد', date: DAY, notes: 'بند مجهول', discount: 0, paidAmount: 0,
  items: [{ productId: 'p3', productName: 'صنف بلا رصيد', quantity: 2, unitPrice: 200, total: 400 }]
}, 0);
await settle(250);
record('٩) بيع بند مجهول', ok9 ? `الربح المؤكد ${money(profitBefore9)} → ${money(summary().netProfit)}` : '✗ فشل');

// ١٠) استلام بتكلفة فاضية (الفراغ مش صفر)
const layersBefore10 = (data().inventoryLayers || []).length;
const ok10 = await ctx().addStockReceipt({
  representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-12', notes: 'تكلفة فاضية', paidAmount: 0,
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 3, unitCost: '' }]
});
await settle(250);
const layersAfter10 = (data().inventoryLayers || []).length;
record('١٠) استلام تكلفة فاضية', ok10 ? '⚠️ اتقبل' : 'مرفوض');

printTable();

// ─────────────────────────────── الأحكام ───────────────────────────────
log('\n=== الأحكام ===');
const s = summary();

// (١) إجمالي المبيعات: التقارير = الأرباح = المساعد
/** يفتح سطح قراءة في مزوّد مستقل، بنفس داتا السيناريو الحالية (snapshot من الحالة الحية). */
async function openSurface(node) {
  snapshot = JSON.parse(JSON.stringify(data()));
  const el = document.createElement('div');
  document.body.appendChild(el);
  await act(async () => { B.mountNode(el, node); });
  for (let i = 0; i < 60 && el.textContent.trim().length === 0; i++) await settle(25);
  await settle(150);
  return el;
}
const valueAfterLabel = (txt, label) => {
  const idx = txt.indexOf(label);
  if (idx < 0) return NaN;
  const m = txt.slice(idx).match(/-?[\d,]+\.\d{2}/);
  return m ? num(m[0]) : NaN;
};
async function reportsSales() {
  const el = await openSurface(B.reportsPage());
  return valueAfterLabel(norm(el.textContent), 'إجمالي المبيعات');
}
async function profitsSales() {
  const el = await openSurface(B.profitsPage());
  // فتح بكلمة السر لو الشاشة مقفولة
  const passInput = el.querySelector('input[type="password"], input[placeholder*="كلمة المرور"]');
  if (passInput) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
      setter.call(passInput, PASS);
      passInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    await settle(120);
    const form = el.querySelector('form');
    if (form) await act(async () => { form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); });
    await settle(400);
  }
  return valueAfterLabel(norm(el.textContent), 'إجمالي المبيعات');
}
const repSales = await reportsSales();
const profSales = await profitsSales();
const aiSalesRes = ask('إجمالي المبيعات');
const aiNumber = (res, labelRe) => {
  const stat = (res.stats || []).find(x => labelRe.test(String(x.label)));
  if (stat) return num(stat.value);
  const m = String(res.summary || '').match(/-?[\d,]+\.\d{2}/);
  return m ? num(m[0]) : NaN;
};
const aiSales = aiNumber(aiSalesRes, /صافي المبيعات|إجمالي المبيعات/);
judge('إجمالي المبيعات: التقارير = الأرباح = المساعد = getProfitSummary',
  repSales === s.sales && profSales === s.sales && aiSales === s.sales,
  `تقارير ${money(repSales)} · أرباح ${money(profSales)} · مساعد ${money(aiSales)} · الدالة ${money(s.sales)}`);

// (٢) رصيد العميل: الدالة = كشف الحساب = قارئ المساعد
const bal = balanceOf();
const aiBalRes = ask('رصيد عميل جديد');
// المساعد بيحكي الزيادة كرصيد دائن بالكلام؛ بنقارن المقدار وبنطلب كلمة «دائن» في نصه.
const aiBalMag = aiNumber(aiBalRes, /رصيد دائن|الرصيد/);
const aiBal = aiBalRes.summary && /دائن/.test(String(aiBalRes.summary)) ? -aiBalMag : aiBalMag;
const el2 = await openSurface(B.statementPage(customerId));
const stmtTxt = norm(el2.textContent);
// الرقم من التسمية اللي جنبه، والإشارة من التسمية نفسها: الشاشة اللي بتسمّي الرصيد
// «رصيد دائن للعميل» بتعرض المقدار موجب، والرصيد الحقيقي سالب. القارئ ما بيعتمدش على
// تسمية واحدة، وبرضه بيفشل لو الرقم نفسه اتحرّك (شوف الاختبار السلبي في الهيدر).
const CREDIT_LABELS = ['رصيد دائن للعميل', 'رصيد دائن', 'دائن للعميل'];
const DEBIT_LABELS = ['الرصيد الحالي', 'المتبقي المعروف', 'المستحق على العميل', 'المتبقي', 'الرصيد'];
const readLabeledAmount = (labels) => {
  for (const label of labels) {
    let from = 0;
    for (;;) {
      const i = stmtTxt.indexOf(label, from);
      if (i < 0) break;
      const seg = stmtTxt.slice(i + label.length, i + label.length + 40);
      const m = seg.match(/-?\d[\d,]*(?:\.\d+)?/);
      if (m) return { value: num(m[0]), label };
      from = i + label.length;
    }
  }
  return null;
};
const stmtRead = readLabeledAmount(CREDIT_LABELS) || readLabeledAmount(DEBIT_LABELS);
const stmtBalance = stmtRead
  ? (CREDIT_LABELS.includes(stmtRead.label) ? -Math.abs(stmtRead.value) : stmtRead.value)
  : NaN;
judge('رصيد العميل: الدالة = كشف الحساب = المساعد',
  Math.abs(bal - stmtBalance) < 0.005 && Math.abs(bal - aiBal) < 0.005,
  `دالة ${money(bal)} · كشف ${money(stmtBalance)}${stmtRead ? ` («${stmtRead.label}»)` : ''} · مساعد ${money(aiBal)}`);

// (٣) سعر الصنف = تكلفة أحدث استلام بالتاريخ
const p1 = products().find(p => p.id === 'p1') || {};
const receiptsP1 = (data().stockReceipts || [])
  .map(r => ({ date: r.date, cost: (r.items || []).filter(i => i.productId === 'p1').map(i => Number(i.unitCost)) }))
  .filter(r => r.cost.length > 0)
  .sort((a, b) => a.date.localeCompare(b.date));
const latest = receiptsP1[receiptsP1.length - 1];
const latestCost = latest ? latest.cost[latest.cost.length - 1] : NaN;
judge('سعر الصنف = تكلفة أحدث استلام بالتاريخ',
  Number(p1.purchasePrice) === latestCost,
  `سعر الصنف ${money(p1.purchasePrice)} · أحدث استلام (${latest ? latest.date : '—'}) ${money(latestCost)}`);

// (٤) كل عملية = حركة مخزون واحدة لكل سطر
const movements = data().stockMovements || [];
const byRef = new Map();
for (const m of movements) byRef.set(String(m.reference || ''), (byRef.get(String(m.reference || '')) || 0) + 1);
const docLines = new Map();
for (const inv of data().invoices || []) docLines.set(String(inv.id), (inv.items || []).length);
for (const r of data().returns || []) docLines.set(String(r.id), (r.items || []).length);
for (const r of data().stockReceipts || []) docLines.set(String(r.id), (r.items || []).length);
// الفاتورة المحذوفة: حركة خروج بالسطور + حركة إلغاء بالسطور (واحدة لكل سطر في كل اتجاه)
const deletedIds = new Set((data().auditLogs || []).filter(l => l.action === 'delete' && /invoice/i.test(String(l.entity))).map(l => String(l.entityId)));
const movementProblems = [];
for (const [ref, count] of byRef) {
  const lines = docLines.get(ref);
  if (lines === undefined) continue;
  // المستند المحذوف: حركة خروج بالسطور + حركة إرجاع بالسطور = ضعف السطور
  const expected = deletedDocs.includes(ref) ? lines * 2 : lines;
  if (count !== expected) movementProblems.push(`${ref}: ${count} حركة والمتوقع ${expected}${deletedDocs.includes(ref) ? ' (مستند محذوف)' : ''}`);
}
const totalMovements = movements.length;
judge('كل عملية = حركة مخزون واحدة لكل سطر',
  movementProblems.length === 0 && totalMovements > 0,
  movementProblems.length ? movementProblems.join(' · ') : `${totalMovements} حركة على ${byRef.size} مستند`);

// (٦) بند مجهول التكلفة: يفضل مجهول، والربح المؤكد ما بياخدوش
const sAfter = summary();
judge('بند مجهول التكلفة: عدّاد المجهول بيزيد والربح المؤكد ما بيكسبش إيراده',
  sAfter.unknownCostLines >= 1 && Math.abs(sAfter.netProfit - profitBefore9) < 0.005,
  `بنود مجهولة ${sAfter.unknownCostLines} · الربح المؤكد ${money(profitBefore9)} → ${money(sAfter.netProfit)} · إيراد المجهول ${money(sAfter.unknownCostSales)}`);

// (٧) الفراغ مش صفر: استلام بتكلفة فاضية ما بيتحفظش
judge('استلام بتكلفة شراء فاضية بيترفض (الفراغ ما يبقاش صفر)',
  ok10 === false && layersAfter10 === layersBefore10,
  `النتيجة ${ok10} · طبقات المخزون ${layersBefore10} → ${layersAfter10}${alerts.length ? ' · ' + alerts.slice(-1)[0] : ''}`);

// (٥) الزيادة = رصيد دائن بكلام، مش رقم سالب صامت
const creditWords = [
  /دائن/.test(String(aiBalRes.summary || '')) ? `المساعد: «${aiBalRes.summary}»` : null,
  /الرصيد الدائن|دائن للعميل/.test(stmtTxt) ? 'الكشف: بيسمّي الرصيد الدائن' : null,
].filter(Boolean);
judge('الزيادة (تحصيل فوق المتبقي) بتظهر رصيد دائن بكلام مش رقم سالب بس',
  unconfirmedClean5 && confirmed5 && bal < 0 && creditWords.length > 0,
  `الرصيد ${money(bal)} · ${creditWords.length ? creditWords.join(' · ') : 'مفيش سطح سمّاها بالكلام'}`);

// ملاحظة مُقاسة (مش حكم): الكشف على الشاشة بيعرض الرقم السالب لوحده.
if (bal < 0 && !/الرصيد الدائن|دائن للعميل/.test(stmtTxt)) {
  warnings.push(`كشف حساب العميل على الشاشة بيعرض «${money(bal)}» كرقم سالب تحت «الرصيد الحالي» — مفيش جملة بتقول إنه رصيد دائن للعميل. المساعد بسمّيه «رصيد دائن» في كلامه.`);
}

// ─────────────────────────────── النتيجة ───────────────────────────────
log('');
for (const r of results) log(`${r.ok ? '✅' : '❌'} ${r.name}\n     ${r.detail}`);
for (const w of warnings) log(`⚠️  ${w}`);
const failed = results.filter(r => !r.ok).length;
log(`\n${failed === 0 ? 'كل الأحكام سليمة' : failed + ' حكم فاشل'} — ${results.length - failed}/${results.length}`);
process.exit(failed === 0 ? 0 : 1);
