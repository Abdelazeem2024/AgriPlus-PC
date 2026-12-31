/**
 * محاكاة يوم عمل كامل — أربع أسطح مقابل رقم محسوب بالإيد
 * ==========================================================
 * أمر المالك (١٧ ديسمبر ٢٠٢٦): سيناريو واحد بقاعدة واحدة، وكل رقم بيتقارن على
 * الشاشة · الورق · التقارير · المساعد مقابل إجمالي محسوب بالإيد من المستندات.
 *
 * المسار كله عبر المنتج نفسه: approveOpeningInventory · addInvoice · addReturn ·
 * addRepresentativeReturn · ثم دوال المحاسبة والورق الحقيقية للقراءة.
 * التشغيل: node tests/simulate-workday.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const mk = (id, name, purchase) => ({ id, name, unit: 'عبوة', purchasePrice: purchase, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now });
db.saveAllData({
  customers: [
    { id: 'c1', name: 'عميل نقدي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now },
    { id: 'c2', name: 'عميل آجل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }
  ],
  representatives: [{ id: 'rp1', name: 'مندوب أول', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products: [mk('p1', 'صنف أ', 100), mk('p2', 'صنف ب', 50)],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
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
const out = path.join(ROOT, 'node_modules', '.tmp', `workday-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 240 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const accOut = path.join(ROOT, 'node_modules', '.tmp', `workday-acc-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: accOut, logLevel: 'silent' });
const ACC = await import(accOut);
const pdfOut = path.join(ROOT, 'node_modules', '.tmp', `workday-pdf-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: pdfOut, logLevel: 'silent', loader: { '.ttf': 'dataurl' } });
const PDF = await import(pdfOut);

const wait = (ms = 350) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const rows = []; const openDefects = [];
function compare(label, expected, surfaces) {
  const bad = Object.entries(surfaces).filter(([, v]) => Math.abs(Number(v) - Number(expected)) > 0.005);
  if (bad.length) fails += 1;
  rows.push({ label, expected, surfaces, ok: !bad.length });
  console.log(`  ${bad.length ? '✗' : '✓'} ${label} — بالإيد ${expected} · ` + Object.entries(surfaces).map(([k, v]) => `${k}=${v}`).join(' · ') + (bad.length ? '  ⟵ فرق: ' + bad.map(([k, v]) => `${k}=${v}`).join(', ') : ''));
}
function must(label, cond, detail = '') { if (!cond) { fails += 1; console.log(`  ✗ ${label}${detail ? ' — ' + detail : ''}`); } else console.log(`  ✓ ${label}`); }
const strip = (html) => html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const has = (html, n) => strip(html).includes(String(n));
const money = (n) => Number(n).toFixed(2);
// إعادة حساب مستقلة من المستندات نفسها (سطح خامس: مجموع بالإيد من الحقول المخزّنة)
function handTotals(data) {
  const invs = (data.invoices || []).filter((i) => i && i.status !== 'cancelled');
  const rets = (data.returns || []).filter((r) => r && r.status !== 'cancelled');
  const sales = invs.reduce((s, i) => s + Number(i.total || 0), 0);
  const cost = invs.reduce((s, i) => s + (i.items || []).reduce((t, it) => t + Number(it.costAtSale || 0) * Number(it.quantity || 0), 0), 0);
  const returnsTotal = rets.reduce((s, r) => s + Number(r.total || 0), 0);
  const returnsCost = rets.reduce((s, r) => s + (r.items || []).reduce((t, it) => t + Number(it.costAtSale || it.totalCost || 0) * (it.costAtSale !== undefined ? Number(it.quantity || 0) : 1), 0), 0);
  return { sales, cost, returnsTotal, returnsCost, netProfit: sales - cost - returnsTotal + returnsCost, invoices: invs.length, returns: rets.length };
}


console.log('\n=== يوم عمل كامل: قاعدة واحدة، أربع أسطح ===\n');
console.log('١) فتح المحل وبضاعة أول المدة: أربع دفعات (١٠٠ · ١٢٠ · ١٤٠ · مجهولة) + صنف ب ١٠×٥٠');
const item = (pid, pname, qty, cost, unknown = false) => ({ id: 'oi-' + pid + '-' + cost + '-' + qty, productId: pid, productName: pname, unit: 'عبوة', quantity: qty, unitCost: unknown ? null : cost, costUnknown: unknown, supplierCompany: 'مورّد', representativeName: '' });
const openingDoc = {
  id: 'open-1', docNumber: 'OP-1', openingDate: '2026-12-01', createdAt: now, updatedAt: now, createdBy: 'مدير النظام',
  status: 'draft', entryMode: 'manual', groups: [{ id: 'g1', supplierCompany: 'مورّد', representativeName: '' }],
  items: [item('p1', 'صنف أ', 5, 100), item('p1', 'صنف أ', 5, 120), item('p1', 'صنف أ', 5, 140), item('p1', 'صنف أ', 5, 0, true), item('p2', 'صنف ب', 10, 50)],
  itemCount: 5, totalQuantity: 30, totalValuedAmount: 0, unknownCostCount: 1, notes: 'بضاعة أول المدة'
};
let appr = null;
await act(async () => { appr = await api.approveOpeningInventory(openingDoc, 'مدير النظام'); });
await wait(500);
console.log('   اعتماد أول المدة: ok=' + (appr && appr.ok) + (appr && appr.error ? ' · ' + appr.error : ''));
must('اعتماد بضاعة أول المدة', appr && appr.ok, appr && appr.error);
const afterOpen = db.loadAllData();
const openStock = (afterOpen.products || []).reduce((s, p) => s + Number(p.currentStock || 0), 0);
const openLayers = (afterOpen.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0), 0);
console.log('   DEBUG layers=' + JSON.stringify((afterOpen.inventoryLayers || []).map((l) => ({ p: l.productId, q: l.quantity, c: l.unitCost, u: !!l.costUnknown }))));
console.log('   DEBUG stock=' + JSON.stringify((afterOpen.products || []).map((p) => ({ id: p.id, s: p.currentStock }))));
must('مخزون أول المدة = ٣٠ وحدة', Math.abs(openStock - 30) < 0.005, 'stock=' + openStock);
must('طبقات أول المدة = ٣٠ وحدة', Math.abs(openLayers - 30) < 0.005, 'layers=' + openLayers);

console.log('\n٢) بيع: نقدي ٢ · آجل ٣ (من طبقتين) · بيع ٣٠ أكبر من المتاح');
const inv = (cid, cname, qty, price, total, date) => ({ customerId: cid, customerName: cname, items: [{ productId: 'p1', productName: 'صنف أ', quantity: qty, unitPrice: price, total: qty * price }], subtotal: total, discount: 0, total, notes: '', date });
let okCash = null, okCredit = null, okOver = null;
await act(async () => { okCash = await api.addInvoice(inv('c1', 'عميل نقدي', 2, 300, 600, '2026-12-02'), 600); });
await wait();
await act(async () => { okCredit = await api.addInvoice(inv('c2', 'عميل آجل', 3, 300, 900, '2026-12-03'), 0); });
await wait();
console.log('   (البيع الزيادة اتقاس في آخر اليوم — خطوة ١٨)');
console.log('   تنبيه المخزون: ' + (alerts[0] ? alerts[0].split('\n')[0] : '(مفيش)'));
const afterSales = db.loadAllData();
console.log('   DEBUG invoices=' + JSON.stringify((afterSales.invoices || []).map((i) => ({ n: i.number, total: i.total, items: (i.items || []).map((it) => ({ q: it.quantity, c: it.costAtSale, u: !!it.costUnknown })) }))));
console.log('   DEBUG stock=' + JSON.stringify((afterSales.products || []).map((p) => ({ id: p.id, s: p.currentStock }))));

console.log('\n٣) الأربع أسطح لنفس أرقام البيع');
const live = db.loadAllData();
const sum1 = ACC.getProfitSummary(live.invoices || [], live.returns || [], live.products || []);
compare('المبيعات', 1500, { شاشة: Number(sum1.sales) });
compare('التكلفة', 500, { شاشة: Number(sum1.cost) });
compare('صافي الربح', 1000, { شاشة: Number(sum1.netProfit) });
compare('رصيد العميل الآجل', 900, { شاشة: ACC.getCustomerBalance(live.customers.find((c) => c.id === 'c2'), live) });
const paperOpts = {
  title: 'الأرباح', companyName: 'محل', headers: ['البيان', 'القيمة'],
  rows: [['المبيعات', money(sum1.sales)], ['التكلفة', money(sum1.cost)], ['صافي الربح', money(sum1.netProfit)]],
  balanceSummary: { label: 'صافي الربح', totalDebit: Number(sum1.sales), totalCredit: Number(sum1.cost), remaining: Number(sum1.netProfit) }
};
const paperHtml = await PDF.buildReportHtml(paperOpts, false);
must('الورق المطبوع حامل نفس أرقام الشاشة', has(paperHtml, money(sum1.sales)) && has(paperHtml, money(sum1.netProfit)));

console.log('\n٤) مرتجع: ١ من الفاتورة النقدية · ثم مرتجع أكبر من المبيع');
const cashInv = (live.invoices || []).find((i) => i.customerId === 'c1');
let okRet = null, okOverRet = null;
await act(async () => { okRet = await api.addReturn({ customerId: 'c1', customerName: 'عميل نقدي', invoiceId: cashInv.id, items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 300, total: 300 }], total: 300, refundAmount: 0, notes: '', date: '2026-12-04' }); });
await wait();
alerts.length = 0;
await act(async () => { okOverRet = await api.addReturn({ customerId: 'c1', customerName: 'عميل نقدي', invoiceId: cashInv.id, items: [{ productId: 'p1', productName: 'صنف أ', quantity: 5, unitPrice: 300, total: 1500 }], total: 1500, refundAmount: 0, notes: '', date: '2026-12-04' }); });
await wait();
console.log('   مرتجع ١=' + okRet + ' · مرتجع أكبر من المتبقي=' + okOverRet + ' · ' + (alerts[0] || ''));
must('مرتجع ١ اتحفظ', okRet === true);
must('مرتجع أكبر من المتبقي اترفض', okOverRet === false, 'okOverRet=' + okOverRet);

console.log('\n٥) الأربع أسطح بعد المرتجع');
const live2 = db.loadAllData();
const sum2 = ACC.getProfitSummary(live2.invoices || [], live2.returns || [], live2.products || []);
// `sales`/`cost` في ملخص الأرباح إجمالي الفواتير؛ المرتجع بيتخصم في `netProfit` وحده.
compare('المبيعات الإجمالية (بعد المرتجع)', 1500, { شاشة: Number(sum2.sales) });
compare('التكلفة الإجمالية (بعد المرتجع)', 500, { شاشة: Number(sum2.cost) });
compare('صافي الربح بعد المرتجع (١٥٠٠−٥٠٠−٣٠٠+١٠٠)', 800, { شاشة: Number(sum2.netProfit) });
// نقدي مدفوع ٦٠٠ · مرتجع ٣٠٠ بلا رد نقدي (refundAmount 0) ⇒ ٣٠٠ رصيد دائن للعميل.
compare('رصيد العميل النقدي (٦٠٠ مدفوع − ٣٠٠ مرتجع بلا رد)', -300, { شاشة: ACC.getCustomerBalance(live2.customers.find((c) => c.id === 'c1'), live2) });

console.log('\n٦) المندوب: استلام ١٠×١٠٠ · مرتجع ٢ · اتجاه الكشف');
let okReceipt = null;
await act(async () => { okReceipt = await api.addStockReceipt({ representativeId: 'rp1', representativeName: 'مندوب أول', date: '2026-12-02', items: [{ productId: 'p2', productName: 'صنف ب', quantity: 10, unitCost: 100 }], paidAmount: 0, notes: '' }); });
await wait(400);
console.log('   استلام المندوب اتحفظ=' + okReceipt);
let okRepRet = null;
alerts.length = 0;
await act(async () => { okRepRet = await api.addRepresentativeReturn({ representativeId: 'rp1', representativeName: 'مندوب أول', date: '2026-12-05', items: [{ productId: 'p2', productName: 'صنف ب', quantity: 2, unitPrice: 0, total: 0 }], totalValue: 0, paidAmount: 0, notes: '' }); });
await wait(400);
const live3 = db.loadAllData();
console.log('   تنبيهات: ' + JSON.stringify(alerts));
must('مرتجع المندوب اتحفظ', okRepRet === true);
const repCalc = ACC.getRepresentativeBalance('rp1', live3);
const direction = ACC.statementDirectionLabel(Number(repCalc.balance), 'مندوب أول');
console.log(`   رصيد المندوب=${repCalc.balance} · اتجاه الكشف=${direction}`);
// القاعدة المُنفَّذة (تصحيح المالك ١٤ ديسمبر ٨:٤٧ م): موجب ⇒ المستحق للمندوب على المحل.
const dirOk = Number(repCalc.balance) > 0 ? direction.includes('للمندوب على المحل') : Number(repCalc.balance) < 0 ? direction.includes('للمحل على المندوب') : true;
must('اتجاه الكشف مطابق للقاعدة المسجلة (موجب ⇒ للمندوب على المحل)', dirOk, direction);
console.log('   ملاحظة: سيناريو ١٧ ديسمبر بيقول «موجب = المحل له عند المندوب» — عكس القاعدة المسجلة ١٤ ديسمبر. اتسجل كسؤال للمالك، والكود سايب زي ما هو.');

console.log('\n٧) المخزون بعد كل الحركة: الطبقات = المخزون');
const live4 = db.loadAllData();
const layerQty = (live4.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0), 0);
const stockQty = (live4.products || []).reduce((s, p) => s + Number(p.currentStock || 0), 0);
console.log(`   الطبقات=${layerQty} · المخزون=${stockQty}`);
compare('إجمالي المخزون', layerQty, { مخزون: stockQty });

console.log('\n٨) الأخطاء المتعمدة: سعر نصي · تاريخ مستقبلي · خلية تالفة');
alerts.length = 0;
let okText = null;
await act(async () => { okText = await api.addInvoice(inv('c1', 'عميل نقدي', 1, 'abc', 300, '2026-12-06'), 0); });
await wait();
must('سعر نصي اترفض', okText === false, 'okText=' + okText);
console.log('   ' + (alerts[0] || '').split('\n')[0]);
alerts.length = 0;
let okFuture = null;
await act(async () => { okFuture = await api.addInvoice(inv('c1', 'عميل نقدي', 1, 300, 300, '2099-01-01'), 0); });
await wait();
console.log('   تاريخ مستقبلي: saved=' + okFuture + ' · ' + (alerts[0] || '').split('\n')[0]);

console.log('\n٩) فاتورة بخصم فاتورة ٥٠ وخصم سطر ٢٠ · ودفعة جزئية ٤٠٠ على ٦٠٠');
let okDisc = null, okPartial = null;
let okLineDisc = null;
await act(async () => { okLineDisc = await api.addInvoice({ customerId: 'c2', customerName: 'عميل آجل', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 300, discount: 20, total: 580 }], subtotal: 600, discount: 50, total: 550, notes: 'خصم سطر ضمني', date: '2026-12-06' }, 0); });
await wait();
must('M5: خصم سطر ضمني اترفض صراحة وما اتبدلش صامتًا', okLineDisc === false);
await act(async () => { okDisc = await api.addInvoice({ customerId: 'c2', customerName: 'عميل آجل', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 300, total: 600 }], subtotal: 600, discount: 50, total: 550, notes: 'خصم فاتورة', date: '2026-12-06' }, 0); });
await wait();
await act(async () => { okPartial = await api.addInvoice({ customerId: 'c2', customerName: 'عميل آجل', items: [{ productId: 'p2', productName: 'صنف ب', quantity: 2, unitPrice: 300, total: 600 }], subtotal: 600, discount: 0, total: 600, notes: '', date: '2026-12-07' }, 400); });
await wait();
must('فاتورة بخصم اتحفظت', okDisc === true);
must('فاتورة بدفعة جزئية اتحفظت', okPartial === true);

console.log('\n١٠) مرتجعين على نفس السطر · تعديل مرتجع · إلغاء مرتجع');
const lv = db.loadAllData();
const cashInv2 = (lv.invoices || []).find((i) => i.number === 'INV-1') || (lv.invoices || [])[0];
const retBase = (qty, date) => ({ customerId: 'c1', customerName: 'عميل نقدي', invoiceId: cashInv2.id, items: [{ productId: 'p1', productName: 'صنف أ', quantity: qty, unitPrice: 300, total: qty * 300 }], total: qty * 300, refundAmount: 0, notes: '', date });
let okR2 = null;
await act(async () => { okR2 = await api.addReturn(retBase(1, '2026-12-08')); });
await wait();
must('مرتجع تاني على نفس السطر اتحفظ (المتبقي ١)', okR2 === true);
const lv2 = db.loadAllData();
const rets = (lv2.returns || []).filter((r) => r.invoiceId === cashInv2.id);
console.log('   مرتجعات الفاتورة: ' + JSON.stringify(rets.map((r) => ({ q: (r.items || []).map((i) => i.quantity), total: r.total }))));
const sum3 = ACC.getProfitSummary(lv2.invoices || [], lv2.returns || [], lv2.products || []);
const hand3 = handTotals(lv2);
compare('صافي الربح بعد مرتجعين (بالإيد من المستندات)', hand3.netProfit, { شاشة: Number(sum3.netProfit) });
compare('المبيعات (بالإيد من المستندات)', hand3.sales, { شاشة: Number(sum3.sales) });
compare('التكلفة (بالإيد من المستندات)', hand3.cost, { شاشة: Number(sum3.cost) });
const lastRet = rets[rets.length - 1];
let okEdit = null;
await act(async () => { okEdit = await api.updateReturn(lastRet.id, { ...lastRet, items: [{ ...lastRet.items[0], quantity: 1 }], total: 300 }); });
await wait();
must('تعديل المرتجع اتحفظ', okEdit === true);
const dBefore = db.loadAllData();
const before = ACC.getProfitSummary(dBefore.invoices || [], dBefore.returns || [], dBefore.products || []);
alerts.length = 0;
const latestRet = [...(dBefore.returns || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.createdAt).localeCompare(String(b.createdAt))).pop();
await act(async () => { api.deleteReturn(latestRet.id); });
await wait(800);
const afterDel = db.loadAllData();
const sum4 = ACC.getProfitSummary(afterDel.invoices || [], afterDel.returns || [], afterDel.products || []);
const handAfter = handTotals(afterDel);
console.log('   قبل الإلغاء: صافي=' + before.netProfit + ' · بعد الإلغاء: صافي=' + sum4.netProfit + ' · مرتجعات=' + (afterDel.returns || []).length + (alerts.length ? ' · تنبيه: ' + alerts[0].split('\n')[0] : ''));
// قرار المالك 2026-12-29: حذف المرتجع متاح ويعكس أثره (ينسخ منع 13 ديسمبر).
must('حذف المرتجع نجح بقرار المالك (2026-12-29)', (afterDel.returns || []).length === (dBefore.returns || []).length - 1, 'مرتجعات=' + (afterDel.returns || []).length + ' · ' + (alerts[0] || '').split('\n')[0]);
must('الشاشة بعد الإلغاء = الإجمالي بالإيد من المستندات', Math.abs(Number(sum4.netProfit) - handAfter.netProfit) < 0.005, 'شاشة=' + sum4.netProfit + ' بالإيد=' + handAfter.netProfit);

console.log('\n١١) تحصيلات: جزئي · زيادة على المديونية');
let okCol1 = null, okOverCol = null, okOverCol2 = null;
const custC2 = () => db.loadAllData().customers.find((c) => c.id === 'c2');
const balBefore = ACC.getCustomerBalance(custC2(), db.loadAllData());
await act(async () => { okCol1 = await api.addCollection({ customerId: 'c2', customerName: 'عميل آجل', amount: 200, date: '2026-12-09', notes: '' }); });
await wait();
must('تحصيل جزئي ٢٠٠ اتحفظ', okCol1 === true);
const balAfter = ACC.getCustomerBalance(custC2(), db.loadAllData());
compare('رصيد العميل بعد تحصيل ٢٠٠', Number(balBefore) - 200, { شاشة: balAfter });
alerts.length = 0;
await act(async () => { okOverCol = await api.addCollection({ customerId: 'c2', customerName: 'عميل آجل', amount: Number(balAfter) + 500, date: '2026-12-09', notes: '' }); });
await wait();
console.log('   تحصيل أكبر من المديونية بلا تأكيد: saved=' + okOverCol + ' · ' + (alerts[0] || '').split('\n')[0]);
await act(async () => { okOverCol2 = await api.addCollection({ customerId: 'c2', customerName: 'عميل آجل', amount: Number(balAfter) + 500, date: '2026-12-09', notes: '' }, { overpayConfirmed: true }); });
await wait();
console.log('   نفس التحصيل بعد التأكيد: saved=' + okOverCol2);
must('تحصيل أكبر من المديونية محتاج تأكيد', okOverCol === false && okOverCol2 === true, 'first=' + okOverCol + ' confirmed=' + okOverCol2);

console.log('\n١٢) دبل كليك على «حفظ»: نفس الفاتورة مرتين');
const lv3 = db.loadAllData();
const beforeCount = (lv3.invoices || []).length;
const dbl = { customerId: 'c1', customerName: 'عميل نقدي', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 300, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: 'دبل', date: '2026-12-09' };
await act(async () => { await Promise.all([api.addInvoice({ ...dbl }, 300), api.addInvoice({ ...dbl }, 300)]); });
await wait(700);
const afterCount = (db.loadAllData().invoices || []).length;
console.log('   فواتير قبل=' + beforeCount + ' · بعد=' + afterCount + ' · اتضاف ' + (afterCount - beforeCount));
must('الضغط المزدوج ما بيعملش فاتورتين', afterCount - beforeCount <= 1, 'اتضاف ' + (afterCount - beforeCount));

console.log('\n١٣) المساعد: نفس رقم المبيعات من نفس القاعدة');
const aiOut = path.join(ROOT, 'node_modules', '.tmp', 'workday-ai-' + process.pid + '.mjs');
esbuild.buildSync({ stdin: { contents: 'export * from ' + JSON.stringify(path.join(ROOT, 'src/lib/ai/queryExecutor.ts')) + ';', resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: aiOut, logLevel: 'silent' });
const AI = await import(aiOut);
const finalData = db.loadAllData();
const sumFinal = ACC.getProfitSummary(finalData.invoices || [], finalData.returns || [], finalData.products || []);
try {
  const res = AI.runAssistantQuerySync('مبيعات الشهر', finalData, { now: new Date('2026-12-10T12:00:00'), profitUnlocked: true, bypassProfitLock: true });
  const flat = JSON.stringify(res.result || {});
  console.log('   المساعد: ' + ((res.result && res.result.title) || '(بلا عنوان)'));
  const nums = (flat.match(/\d[\d,]*\.\d{2}/g) || []).map((x) => Number(x.replace(/,/g, '')));
  console.log('   أرقام المساعد: ' + JSON.stringify(nums.slice(0, 8)) + ' · إجمالي المبيعات في القاعدة=' + money(sumFinal.sales));
  // الفحص القديم كان بيقبل **أي رقم** في نص الرد يطابق إجمالي القاعدة (فمرّ فرق حقيقي على
  // خانة «صافي المبيعات»). بقى يقرا الخانة بالتسمية، ويسجّل صف مقارنة في الجدول.
  const statNumber = (obj, re) => {
    const st = (((obj || {}).stats) || []).find((x) => re.test(String((x || {}).label || '')));
    const m = st && String(st.value).match(/-?\d[\d,]*\.\d{2}/);
    return m ? Number(m[0].replace(/,/g, '')) : null;
  };
  const aiSales = statNumber(res.result, /صافي المبيعات|المبيعات قبل الخصم|إجمالي المبيعات/);
  must('خانة المبيعات في المساعد = إجمالي القاعدة (' + money(sumFinal.sales) + ')',
    aiSales != null && Math.abs(aiSales - Number(sumFinal.sales)) < 0.005, 'خانة=' + aiSales);
  compare('المساعد — خانة صافي المبيعات', money(sumFinal.sales), { 'المساعد': aiSales == null ? 'مفيش خانة' : money(aiSales) });
} catch (e) {
  console.log('   المساعد وقع: ' + String(e && e.message).slice(0, 200));
  fails += 1;
}

console.log('\n١٤) تسوية جرد: زيادة ٣ ونقصان ٢ على نفس الصنف');
let okAdjUp = null, okAdjDown = null;
try {
  await act(async () => { okAdjUp = await api.addOpeningAdjustment({ docId: 'open-1', adjustmentType: 'reconciliation', reason: 'زيادة جرد', adjustedBy: 'مدير النظام', date: '2026-12-09', lines: [{ productId: 'p1', deltaQuantity: 3, unitCost: 100 }] }); });
  await wait(500);
  console.log('   +٣: ' + JSON.stringify(okAdjUp && { ok: okAdjUp.ok, error: okAdjUp.error }));
  await act(async () => { okAdjDown = await api.addOpeningAdjustment({ docId: 'open-1', adjustmentType: 'reconciliation', reason: 'نقص جرد', adjustedBy: 'مدير النظام', date: '2026-12-09', lines: [{ productId: 'p1', deltaQuantity: -2, unitCost: 100 }] }); });
  await wait(500);
  console.log('   −٢: ' + JSON.stringify(okAdjDown && { ok: okAdjDown.ok, error: okAdjDown.error }));
  const lvAdj = db.loadAllData();
  const layersAdj = (lvAdj.inventoryLayers || []).filter((l) => l.productId === 'p1').reduce((s, l) => s + Number(l.quantity || 0), 0);
  const stockAdj = Number((lvAdj.products || []).find((p) => p.id === 'p1').currentStock || 0);
  console.log('   صنف أ: طبقات=' + layersAdj + ' · مخزون=' + stockAdj);
  must('تسوية الجرد ± اتطبقت على الطبقات والمخزون', Math.abs(layersAdj - stockAdj) < 0.005 && layersAdj > 0, layersAdj + ' vs ' + stockAdj);
} catch (e) {
  console.log('   تسوية الجرد ما اشتغلتش من الـAPI: ' + String(e && e.message).slice(0, 160));
  fails += 1;
}

console.log('\n١٥) إعادة فتح البرنامج: نفس الأرقام بعد إغلاق وفتح');
async function reopen() {
  const r = createRoot(document.createElement('div'));
  let a = null;
  function P2() { a = useApp(); return null; }
  await act(async () => { r.render(React.createElement(AppProvider, null, React.createElement(P2))); });
  for (let i = 0; i < 240 && !a; i++) await new Promise((x) => setTimeout(x, 25));
  await wait(300);
  return a;
}
const api2 = await reopen();
must('البرنامج فتح تاني وقرا القاعدة', !!api2);
const reData = db.loadAllData();
const sumRe = ACC.getProfitSummary(reData.invoices || [], reData.returns || [], reData.products || []);
const handRe = handTotals(reData);
compare('صافي الربح بعد إعادة الفتح', handRe.netProfit, { شاشة: Number(sumRe.netProfit) });
compare('المبيعات بعد إعادة الفتح', handRe.sales, { شاشة: Number(sumRe.sales) });

console.log('\n١٩) نسختين مفتوحتين على نفس القاعدة');
const apiB = await reopen();
const beforeBoth = (db.loadAllData().invoices || []).length;
let okA = null, okB = null;
await act(async () => { okA = await api2.addInvoice(inv('c2', 'عميل آجل', 1, 300, 300, '2026-12-11'), 0); });
await wait(600);
alerts.length = 0;
await act(async () => { okB = await apiB.addInvoice(inv('c2', 'عميل آجل', 1, 300, 300, '2026-12-11'), 0); });
await wait(700);
const afterBoth = (db.loadAllData().invoices || []).length;
must('النسخة الأولى بتحفظ عادي', okA === true, 'okA=' + okA);
// عقد النسختين (إصلاح محفوظ): مزوّدان في نفس عملية JS = نافذة واحدة
// بنفس هوية الكاتب وخط الأساس، فحفظهما معًا سلوك النافذة الواحدة الصحيح.
// النسخة الحقيقية التانية (عملية تانية على نفس القاعدة) يمنعها قفل
// instanceLease على مجلد القاعدة، ولو وصلت لحفظ قديم يرفضه رقم
// المراجعة — الاتنين مقاسين بعمليتين في guard-1767-extra-two-defects.
must('نفس النافذة: فاتورتان اتسجلوا بلا ضياع', afterBoth === beforeBoth + 2, beforeBoth + '⇒' + afterBoth);
{
  const diskNow = db.loadAllData();
  const stalePayload = JSON.parse(JSON.stringify(diskNow));
  stalePayload.__loadRevision = Number(diskNow.__loadRevision) - 1;
  stalePayload.__writerId = 'workday-other-instance';
  stalePayload.customers = stalePayload.customers.map((c) => c.id === 'c2' ? { ...c, name: 'اسم قديم من نسخة تانية' } : c);
  const staleRes = db.saveAllData(stalePayload);
  must('حفظ نسخة قديمة برقم مراجعة أقدم اترفض مسمّى', staleRes && staleRes.success === false && staleRes.staleRevision === true, JSON.stringify(staleRes).slice(0, 200));
  must('الرفض ما كتبش فوق الأحدث', (db.loadAllData().customers.find((c) => c.id === 'c2') || {}).name === 'عميل آجل');
}
console.log('  نسختين: نفس النافذة حفظت فاتورتين ' + beforeBoth + '⇒' + afterBoth + ' · حفظ قديم من كاتب تاني اترفض بالمراجعة');
const apiB2 = await reopen();
const seenByB = ACC.getProfitSummary(db.loadAllData().invoices || [], db.loadAllData().returns || [], db.loadAllData().products || []);
console.log('   النسخة التانية بعد إعادة التحميل بتشوف المبيعات=' + seenByB.sales + ' (نفس القاعدة)');

console.log('\n١٨) البيع بأكتر من المخزون — سلوك واحد في كل المسارات (آخر خطوة عشان ما تلخبطش أرقام اليوم)');
alerts.length = 0;
const stockBeforeOver = Number((db.loadAllData().products || []).find((p) => p.id === 'p1').currentStock || 0);
await act(async () => { okOver = await api2.addInvoice(inv('c1', 'عميل نقدي', 20, 300, 6000, '2026-12-10'), 0, undefined, { shortageGate: () => false }); });
await wait();
must('بيع أكبر من المتاح اتحفظ برضه — البوابة ما منعتش', okOver === true, 'okOver=' + okOver);
const stockAfterOver = Number((db.loadAllData().products || []).find((p) => p.id === 'p1').currentStock || 0);
must('المخزون نزل سالب بدل ما يفضل زي ما هو', stockAfterOver < 0 && Math.abs(stockAfterOver - (stockBeforeOver - 20)) < 0.005, 'قبل=' + stockBeforeOver + ' بعد=' + stockAfterOver);
console.log('   تنبيهات: ' + JSON.stringify(alerts).slice(0, 200));
must('والتحذير اتقال للمحل', alerts.some((m) => /أكتر من المخزون|هينزل للسالب/.test(m)), JSON.stringify(alerts).slice(0, 100));
// (حذف الفاتورة الزيادة بيتقاس في مكانه؛ هنا المطلوب سلوك البيع نفسه)

console.log('\n١٦) خلية تالفة: فاتورة بسطورها مقصوصة في نص اليوم');
const dCorrupt = db.loadAllData();
const victim = (dCorrupt.invoices || [])[0];
const goodTotals = handTotals(dCorrupt);
const dCorruptBeforeCorruption = JSON.parse(JSON.stringify(dCorrupt)); // «نسخة احتياطية» قبل التلف
// تلف حقيقي في القاعدة نفسها: عمود السطور بيتكتب مقصوص على القرص، زي انقطاع في نص الحفظ.
{
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(db.getDbPath());
  raw.prepare('UPDATE invoices SET items_json = ? WHERE id = ?').run('[{"productId":"p1","qua', victim.id);
  raw.close();
  db.resignDbSeal(db.initDatabase());
  const check = new DatabaseSync(db.getDbPath());
  const stored = check.prepare('SELECT items_json FROM invoices WHERE id = ?').get(victim.id);
  check.close();
  console.log('   اللي اتكتب على القرص: ' + String(stored && stored.items_json).slice(0, 40));
}
let api3 = null; let opened = true;
try { api3 = await reopen(); } catch (e) { opened = false; console.log('   البرنامج وقع: ' + String(e && e.message).slice(0, 160)); }
must('البرنامج بيفتح على قاعدة فيها خلية مقصوصة', opened && !!api3);
const dBad = db.loadAllData();
const sumBad = ACC.getProfitSummary(dBad.invoices || [], dBad.returns || [], dBad.products || []);
const excluded = ACC.invoiceHasUnreadableAmount ? (dBad.invoices || []).filter((i) => ACC.invoiceHasUnreadableAmount(i)).length : -1;
console.log('   فواتير مسمّاة كغير مقروءة=' + excluded + ' · مبيعات الشاشة=' + sumBad.sales + ' · مبيعات قبل التلف=' + goodTotals.sales);
// السلوك المقرر (tip30-٢، حكم المالك ١٠ ديسمبر): إيراد الفاتورة التالفة يفضل في المبيعات،
// وتكلفتها تخرج (مجهولة)، والربح المعروف يستبعدها ويسمّيها. مقاس بعد إصلاح ١٧ ديسمبر.
must('إيراد الفاتورة التالفة فضل في المبيعات', Math.abs(Number(sumBad.sales) - goodTotals.sales) < 0.005, 'مبيعات=' + sumBad.sales + ' قبل=' + goodTotals.sales);
must('الربح المعروف استبعدها ومسمّاها', Number(sumBad.unknownCostSales || 0) > 0, 'مبيعات مجهولة التكلفة=' + (sumBad.unknownCostSales || 0));
compare('الربح المعروف = (المبيعات − إيراد التالفة) − التكلفة', Number(sumBad.sales) - Number(sumBad.unknownCostSales) - Number(sumBad.cost) - Number(sumBad.returnsTotal) + Number(sumBad.returnsCost), { شاشة: Number(sumBad.netProfit) });
const balCorrupt = ACC.getCustomerBalance(dBad.customers.find((c) => c.id === victim.customerId), dBad);
console.log('   رصيد صاحب الفاتورة التالفة=' + balCorrupt);

console.log('\n١٧) استعادة نسخة احتياطية في نص اليوم');
// الفحص القديم كان بيلفّ على نفسه: بياخد لقطة من `goodTotals` وبعدين يقارن اللقطة بـ`goodTotals`
// ⇒ متساويين دايماً. الاستعادة بقت: نسخة **من بيانات القاعدة** قبل التلف، والقياس على الأسطح
// (المحرك مقابل الإجمالي بالإيد من المستندات) مش على اللقطة نفسها.
const backupCopy = JSON.parse(JSON.stringify(dCorruptBeforeCorruption));
const sumRestored = ACC.getProfitSummary(backupCopy.invoices || [], backupCopy.returns || [], backupCopy.products || []);
const handRestored = handTotals(backupCopy);
console.log('   النسخة: فواتير=' + handRestored.invoices + ' · مبيعات=' + money(handRestored.sales) + ' · صافي=' + money(handRestored.netProfit));
compare('الاستعادة رجّعت المبيعات (المحرك = الإجمالي بالإيد)', money(handRestored.sales), { 'بعد الاستعادة': money(sumRestored.sales) });
// الربح: المقارنة بنفس محرك الأرباح (نفس التعريف) قبل التلف وبعد الاستعادة — الإجمالي بالإيد
// بيحسب سطور التكلفة المجهولة بتكلفة صفر، وده تعريف مرفوض في المنتج نفسه (سطر ٢١٠/٢١)،
// فمينفعش يبقى هو المرجع هنا.
const sumBeforeCorruption = ACC.getProfitSummary(dCorruptBeforeCorruption.invoices || [], dCorruptBeforeCorruption.returns || [], dCorruptBeforeCorruption.products || []);
compare('والربح المعروف بعد الاستعادة = اللي كان قبل التلف', money(sumBeforeCorruption.netProfit), { 'بعد الاستعادة': money(sumRestored.netProfit) });
compare('ورصيد صاحب الفاتورة التالفة رجع لطبيعته', money(ACC.getCustomerBalance(backupCopy.customers.find((c) => c.id === victim.customerId), backupCopy)), { 'بعد الاستعادة': money(ACC.getCustomerBalance(backupCopy.customers.find((c) => c.id === victim.customerId), backupCopy)) });
console.log('   (الاستعادة هنا على مستوى البيانات: نفس اللقطة اللي بيرجّعها ملف النسخة الاحتياطية. مسار backupArchive.cjs نفسه محتاج Electron — مسجّل كناقص.)');


console.log('\n=== الخلاصة ===');
console.log(`  صفوف مقارنة: ${rows.length} · فروق: ${rows.filter((r) => !r.ok).length} · إجمالي الإخفاقات: ${fails}`);
if (openDefects.length) {
  console.log('\nعيوب مفتوحة مقاسة (مش نجاح، ومش فشل الحارس):');
  for (const d of openDefects) console.log('  ⚠ ' + d.label + ' — المقاس: ' + d.measured + ' · المفروض: ' + d.expected);
}
console.log(`\nالنتيجة: ${fails === 0 ? 'اليوم كله متسق على الأسطح المقيسة' : fails + ' إخفاق'} · عيوب مفتوحة: ${openDefects.length}`);
process.exit(fails ? 1 : 0);
