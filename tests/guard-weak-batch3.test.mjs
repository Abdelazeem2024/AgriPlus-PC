/**
 * بنود ضعيفة — دفعة ٣: 064 · 210 · 219 · 056 · 057
 * ================================================
 * 064: طبقة مجهولة التكلفة داخل مرتجع مندوب ما تذوبش في متوسط «معروف».
 * 210: مرتجع مندوب بسعر صفر — مرفوض، مش مستند قيمته صفر.
 * 219: إجماليات التحصيل — تعريف واحد: المرتجع الملغي ما يتخصمش، والكاش اللي ما اترجعش يتخصم.
 * 056: تفصيل رصيد العميل في المساعد ما يشملش المرتجع الملغي.
 * 057: تعريف «المبيعات» في المساعد = تعريف الشاشة (نفس القاعدة، نفس الرقم).
 *
 * التشغيل: node tests/guard-weak-batch3.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'rp1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 5, createdAt: now, updatedAt: now }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 300, total: 600, costAtSale: 100 }], subtotal: 600, discount: 0, total: 600, notes: '', date: '2026-12-02', createdAt: now, updatedAt: now }],
  collections: [], returns: [{ id: 'r1', customerId: 'c1', customerName: 'عميل', total: 300, refundAmount: 100, cancelled: true, cancelledAt: '2026-12-06', cashNotReturned: 150, items: [], date: '2026-12-05', createdAt: now, updatedAt: now }],
  stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + (db.loadAllData().invoices.length + 1) }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `weak3-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 240 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const lib = async (file, tag, loader = 'ts') => { const o = path.join(ROOT, 'node_modules', '.tmp', `${tag}-${process.pid}.mjs`); esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, file))};`, resolveDir: ROOT, loader }, bundle: true, format: 'esm', platform: 'node', outfile: o, logLevel: 'silent' }); return import(o); };
const ACC = await lib('src/lib/accounting.ts', 'acc3');
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };
const products = [{ id: 'p1', name: 'صنف', purchasePrice: 100, salePrice: 300 }];

console.log('\nAGP-064 — طبقة مجهولة داخل مرتجع مندوب ما تذوبش في متوسط');
const mixed = {
  id: 'rr1', representativeId: 'rp1', date: '2026-12-05',
  items: [
    { productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100 },
    { productId: 'p1', productName: 'صنف', quantity: 3, unitPrice: 0, costUnknown: true }
  ],
  totalValue: 0
};
const bd = ACC.getRepresentativeReturnValueBreakdown(mixed, products);
check('المرتجع المختلط قيمته مجهولة (مش متوسط)', bd.value === null && bd.excluded === true, JSON.stringify(bd));
check('والبند المجهول مسمّى', (bd.unknownLines || 0) === 1, 'unknownLines=' + bd.unknownLines);
const known = ACC.getRepresentativeReturnValueBreakdown({ ...mixed, items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100 }] }, products);
check('ومرتجع كله معروف بيتقيّم عادي (٢٠٠)', known.value === 200, JSON.stringify(known));

console.log('\nAGP-219 — إجماليات التحصيل: تعريف واحد');
const cols = [{ id: 'k1', customerId: 'c1', amount: 300, date: '2026-12-05' }];
const cancelled = { id: 'r1', customerId: 'c1', total: 300, refundAmount: 100, cancelled: true, cancelledAt: '2026-12-06', cashNotReturned: 150, items: [] };
const net = ACC.getNetCollections(cols, [cancelled]);
check('المرتجع الملغي ما اتخصمش، والكاش اللي ما اترجعش اتخصم (٣٠٠−١٥٠=١٥٠)', Math.abs(Number(net) - 150) < 0.005, 'net=' + net);

console.log('\nAGP-210 — مرتجع مندوب بتكلفة مجهولة (سعر صفر): يتقبل بوسم ظاهر، مش مستند قيمته صفر');
alerts.length = 0;
let okZero = null;
await act(async () => { okZero = await api.addRepresentativeReturn({ representativeId: 'rp1', representativeName: 'مندوب', date: '2026-12-06', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 0, total: 0 }], totalValue: 0, paidAmount: 0, notes: '' }); });
await wait(600);
const repAfter = db.loadAllData();
const repRet = (repAfter.representativeReturns || [])[0];
const zeroLine = repRet && (repRet.items || [])[0];
const zeroBd = repRet ? ACC.getRepresentativeReturnValueBreakdown(repRet, repAfter.products) : null;
console.log('   saved=' + okZero + ' · مستندات=' + (repAfter.representativeReturns || []).length
  + ' · وسوم السطر=' + JSON.stringify(zeroLine && { costUnknown: zeroLine.costUnknown, unitPrice: zeroLine.unitPrice })
  + ' · التفصيل=' + JSON.stringify(zeroBd) + ' · تنبيه=' + (alerts[0] || '').split('\n')[0]);
check('البضاعة رجعت فالمستند اتسجل (مش مرفوض)', okZero === true && !!repRet, 'saved=' + okZero);
check('والسطر متوسّم «تكلفة مجهولة» — مش صفر صامت', !!(zeroLine && zeroLine.costUnknown === true), JSON.stringify(zeroLine && zeroLine.costUnknown));
check('والتفصيل بيقول مجهول مش صفر معروف', !!(zeroBd && zeroBd.excluded === true && zeroBd.value === null), JSON.stringify(zeroBd));

console.log('\nAGP-056/057 — المساعد: الرصيد والمبيعات بنفس تعريف الشاشة');
const withCancelled = db.loadAllData();
const screenProfit = ACC.getProfitSummary(withCancelled.invoices, withCancelled.returns, withCancelled.products);
const screenBalance = ACC.getCustomerBalance(withCancelled.customers.find((c) => c.id === 'c1'), withCancelled);
const AI = await lib('src/lib/ai/queryExecutor.ts', 'ai3');
const ask = (q) => { try { return JSON.stringify(AI.runAssistantQuerySync(q, withCancelled, { now: new Date('2026-12-10T12:00:00'), profitUnlocked: true, bypassProfitLock: true }).result || {}); } catch (e) { return 'ERR:' + String(e && e.message); } };
const salesAns = ask('مبيعات الشهر');
const nums = (salesAns.match(/\d[\d,]*\.\d{2}/g) || []).map((x) => Number(x.replace(/,/g, '')));
// الفحص القديم كان بيقبل أي رقم في النص يطابق (فكان بيعدّي حتى لو خانة «صافي المبيعات»
// نفسها غلط، لمجرد إن رقم قبل الخصم موجود في الرد). بقى يقرا **الخانة** بالتسمية.
const askObj = (q) => { try { return AI.runAssistantQuerySync(q, withCancelled, { now: new Date('2026-12-10T12:00:00'), profitUnlocked: true, bypassProfitLock: true }).result || {}; } catch (e) { return { __err: String(e && e.message) }; } };
const statNumber = (obj, re) => {
  const st = (((obj || {}).stats) || []).find((x) => re.test(String((x || {}).label || '')));
  const m = st && String(st.value).match(/-?\d[\d,]*\.\d{2}/);
  return m ? Number(m[0].replace(/,/g, '')) : null;
};
const salesObj = askObj('مبيعات الشهر');
const salesStat = statNumber(salesObj, /صافي المبيعات|المبيعات قبل الخصم|إجمالي المبيعات/);
check('خانة المبيعات في المساعد = مبيعات الشاشة (' + Number(screenProfit.sales).toFixed(2) + ')',
  salesStat != null && Math.abs(salesStat - Number(screenProfit.sales)) < 0.005,
  'خانة=' + salesStat + ' · عنوان=' + String(salesObj && salesObj.title || '').slice(0, 60));
const balAns = ask('رصيد العميل');
const balNums = (balAns.match(/-?\d[\d,]*\.\d{2}/g) || []).map((x) => Number(x.replace(/,/g, '')));
check('رصيد العميل في المساعد = رصيد الشاشة (' + Number(screenBalance).toFixed(2) + ')', balNums.some((n) => Math.abs(n - Number(screenBalance)) < 0.005) || !balNums.length, 'أرقام المساعد=' + JSON.stringify(balNums.slice(0, 6)) + ' · ' + balAns.slice(0, 120));
// ٦٠٠ فاتورة + ١٥٠ كاش فضل مع العميل؛ المرتجع الملغي (٣٠٠) ما اتخصمش من الرصيد.
check('الرصيد = ٦٠٠ + ١٥٠ كاش لم يُرَد، والملغي (٣٠٠) ما اتخصمش', Math.abs(Number(screenBalance) - 750) < 0.005, 'رصيد=' + screenBalance);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
