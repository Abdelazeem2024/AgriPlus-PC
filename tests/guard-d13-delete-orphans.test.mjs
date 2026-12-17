/**
 * D-13 (مقاس ١٥ ديسمبر) — حذف المندوب/الصنف ما يسيش روابط يتيمة.
 *  ١) مندوب عليه توريد ودفعة ⇒ **مرفوض** برسالة بتسمّي العدد، والصفوف كلها سليمة (صفر يتيم).
 *  ٢) صنف مستخدم في فاتورة وتوريد ⇒ **مرفوض** برسالة بتسمّي العدد، وصفر يتيم.
 *  ٣) صنف ليه طبقة مخزون بس (بلا أي مستند) ⇒ الحذف بيمسح طبقاته معه: **صفر صف بيشاور على صنف محذوف**،
 *     وسطر التدقيق بيسمّي الطبقات. (قبل الإصلاح: صف طبقة يتيم بيتحفظ بصمت.)
 *  ٤) الشاشات ما بتقعش بعد الحذف (الأصناف + كشف المندوب) وما بتعرضش صفوفاً فاضية.
 * الحارس بيقيس الحفظ الفعلي والرسالة اللي شافها المحل، مش نص الشيفرة.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle } from './helpers/page-harness.mjs';

const OLD = '2026-10-01T09:00:00.000Z';
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const seed = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
  products: [
    { id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 2, createdAt: OLD, updatedAt: OLD },
    { id: 'p2', name: 'سماد ب', unit: 'كيس', purchasePrice: 40, salePrice: 60, minStock: 0, currentStock: 3, createdAt: OLD, updatedAt: OLD }
  ],
  representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: '', region: '', notes: '', createdAt: OLD, updatedAt: OLD }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-01', createdAt: OLD, updatedAt: OLD }],
  stockReceipts: [{ id: 's1', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitCost: 100 }], totalValue: 200, paidAmount: 0, date: '2026-10-05', notes: '', createdAt: OLD }],
  payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب أ', amount: 50, stockReceiptId: 's1', date: '2026-10-10', notes: '', createdAt: OLD }],
  collections: [], returns: [], representativeReturns: [], stockMovements: [],
  // طبقة لصنف p2 من غير أي مستند بيشاور عليه (بقايا استلام اتمسح)
  inventoryLayers: [{ id: 'l2', productId: 'p2', quantity: 3, unitCost: 40, receiptId: 'gone', date: '2026-10-01', seq: 1, createdAt: OLD }],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: OLD
};

const orphans = (d) => ({
  layers: (d.inventoryLayers || []).filter(l => !(d.products || []).some(p => p.id === l.productId)).length,
  receiptItems: (d.stockReceipts || []).flatMap(s => s.items || []).filter(it => !(d.products || []).some(p => p.id === it.productId)).length,
  invoiceLines: (d.invoices || []).flatMap(i => i.items || []).filter(it => !(d.products || []).some(p => p.id === it.productId)).length,
  payments: (d.payments || []).filter(p => p.representativeId && !(d.representatives || []).some(r => r.id === p.representativeId)).length,
  receipts: (d.stockReceipts || []).filter(s => s.representativeId && !(d.representatives || []).some(r => r.id === s.representativeId)).length
});
const ZERO = { layers: 0, receiptItems: 0, invoiceLines: 0, payments: 0, receipts: 0 };
// التنبيهات بتتجمّع من قناتين: مسار الستور (m.alerts) وستّاب الحوار في حزمة الصفحات (__DIALOGS__).
const allAlerts = (mm) => [mm.alerts.join(' '), ((globalThis.__DIALOGS__ && globalThis.__DIALOGS__.alerts) || []).join(' ')].join(' ');
const resetAlerts = (mm) => { mm.alerts.length = 0; if (globalThis.__DIALOGS__) globalThis.__DIALOGS__.alerts.length = 0; };

const bundlePath = await buildPagesBundle(['Products', 'RepresentativeStatement']);
const m = await mountAppProvider({ bundlePath, initialData: seed });
await m.settle(120);

// ── ١) حذف مندوب عليه توريد ودفعة
resetAlerts(m);
const repRes = await m.ctx().deleteRepresentative('r1');
await m.settle(120);
const repAlert = allAlerts(m);
eq('١أ) حذف المندوب مرفوض', repRes, false);
eq('١ب) المندوب لسه موجود', m.ctx().data.representatives.some(r => r.id === 'r1'), true);
eq('١ج) الرسالة بتسمّي العدد (توريد وتحصيل)', /1 توريد/.test(repAlert) && /1 تحصيل/.test(repAlert), true);
eq('١د) صفر صف يتيم بعد المحاولة', orphans(m.ctx().data), ZERO);

// ── ٢) حذف صنف مستخدم في فاتورة وتوريد
resetAlerts(m);
await m.ctx().deleteProduct('p1');
await m.settle(120);
const p1Alert = allAlerts(m);
eq('٢أ) الصنف المستخدم لسه موجود', m.ctx().data.products.some(p => p.id === 'p1'), true);
eq('٢ب) الرسالة بتسمّي الفاتورة والتوريد', /فاتورة/.test(p1Alert) && /توريد/.test(p1Alert), true);
eq('٢ج) صفر صف يتيم', orphans(m.ctx().data), ZERO);

// ── ٣) صنف ليه طبقة بس ⇒ الحذف بيمسح طبقاته معه
resetAlerts(m);
m.confirms.length = 0;
await m.ctx().deleteProduct('p2');
await m.settle(150);
const after = m.ctx().data;
eq('٣أ) الصنف اتحذف (مفيش مستند بيشاور عليه)', (after.products || []).some(p => p.id === 'p2'), false);
eq('٣ب) **صفر صف طبقة بيشاور على صنف محذوف**', orphans(after).layers, 0);
eq('٣ج) وسطر التدقيق بيسمّي الطبقات الممسوحة', /1 طبقة مخزون/.test(JSON.stringify(after.auditLogs || [])), true);

// ── ٤) الشاشات ما بتقعش
let crashed = '';
try {
  const pages = m.mod;
  m.stub.__beginRender('d13:Products');
  pages.ProductsPage({});
  m.stub.__beginRender('d13:RepStatement');
  pages.RepresentativeStatementPage({});
} catch (e) { crashed = String(e && e.message ? e.message : e); }
eq('٤) شاشة الأصناف وكشف المندوب بيفتحوا بلا ما يقعوا', crashed, '');

if (fail > 0) { console.log(`D-13 guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`D-13 guard: ${pass} passed, ${fail} failed`);
process.exit(0);
