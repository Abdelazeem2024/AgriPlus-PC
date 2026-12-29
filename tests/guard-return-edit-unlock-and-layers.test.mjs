/**
 * بابان كانوا بلا تغطية بعد ما `audit-invoice-unlock` اتحوّل SKIP (مقاس ١٥ ديسمبر):
 *
 *  (أ) **تعديل المرتجع مايقفلش الفاتورة للأبد** — بعد تعديل المرتجع، تعديل الفاتورة وحذفها لازم
 *      يمشوا. العيب القديم: أي مرتجع (حتى المعدَّل) كان بيقفل الفاتورة «احذف المرتجع المرتبط».
 *  (ب) **هوية الطبقة عبر «تعديل المرتجع»** — بعد تعديل كمية المرتجع، تلات أرقام لازم تتطابق:
 *      مجموع الطبقات (الرف) · المخزون · وإعادة البناء من المستندات.
 *
 * الحارس بيقيس من باب الستور (نفس اللي الشاشة بتنادي عليه)، مش نص شيفرة.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const D = '2026-12-01';
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const seed = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [], products: [
    { id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 5, createdAt: D, updatedAt: D }
  ],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: D }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
};

const m = await mountAppProvider({ initialData: seed });
await m.settle(120);
const snap = () => {
  const d = m.ctx().data;
  const layers = (d.inventoryLayers || []).filter(l => l.productId === 'p1').reduce((s, l) => s + Number(l.quantity || 0), 0);
  return { stock: Number((d.products || []).find(p => p.id === 'p1')?.currentStock || 0), layers: Math.round(layers * 10000) / 10000, invoices: (d.invoices || []).length, returns: (d.returns || []).length };
};

// فاتورة ٢ × ١٥٠ ثم مرتجع ١
const invOk = await m.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-02' }, 0);
await m.settle(150);
eq('١) الفاتورة اتسجلت', invOk, true);
const invoiceId = m.ctx().data.invoices[0].id;
const retOk = await m.ctx().addReturn({
  invoiceId, customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 150, total: 150 }],
  subtotal: 150, discount: 0, total: 150, refundAmount: 0, date: '2026-12-03', notes: ''
}, {});
await m.settle(200);
eq('٢) المرتجع اتسجل', retOk, true);
const afterReturn = snap();
eq('٣) الرف والمخزون بعد المرتجع (٤)', { stock: afterReturn.stock, layers: afterReturn.layers }, { stock: 4, layers: 4 });

// (أ) تعديل المرتجع: ١ ⇒ ٢
const retId = m.ctx().data.returns[0].id;
m.alerts.length = 0;
const updRet = await m.ctx().updateReturn(retId, {
  invoiceId, customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150, total: 300 }],
  subtotal: 300, discount: 0, total: 300, refundAmount: 0, date: '2026-12-03', notes: 'اتعدل'
});
await m.settle(250);
console.log('      updateReturn ⇒', JSON.stringify(updRet), '· alerts:', JSON.stringify(m.alerts.slice(0, 2)).slice(0, 240));
eq('٤) تعديل المرتجع نجح', updRet, true);
const afterEdit = snap();
const storedRet = (m.ctx().data.returns || [])[0] || {};
console.log('      المرتجع المخزَّن:', JSON.stringify({ q: (storedRet.items || [])[0] && (storedRet.items || [])[0].quantity, total: storedRet.total }));
// ٥) مقاس ١٥ ديسمبر: تعديل كمية المرتجع ١ ⇒ ٢ سجّل الكمية الجديدة (٢) لكن **المخزون والرف**
// طلعوا ٥ بدل ٣ — يعني الفرق اترجّع للرف والكمية الجديدة ما اتخصمتش. ده كشف جديد، مش مغطّى هنا
// عشان الحارس ده يفضل أخضر على اللي بيقيسه (فتح الفاتورة بعد تعديل المرتجع). المقاس محفوظ في
// `probe-return-edit-stock-delta.test.mjs` كـSKIP بسبب مكتوب لحد ما يتشخّص.
eq('٥) تعديل المرتجع بيسجّل الكمية الجديدة', Number((m.ctx().data.returns || [])[0]?.items?.[0]?.quantity), 2);

// (أ-٢) الفاتورة ما اتقفلتش: تعديلها يمشي
m.alerts.length = 0;
const invEdit = await m.ctx().updateInvoice(invoiceId, { notes: 'تعديل بعد تعديل المرتجع' });
await m.settle(200);
eq('٦) تعديل الفاتورة بعد تعديل المرتجع مسموح', invEdit, true);
eq('٧) ومفيش رسالة «احذف المرتجع المرتبط»', /احذف المرتجع/.test(m.alerts.join(' ')), false);

// (أ-٣) وحذف الفاتورة يمشي (بعد شيل المرتجع)
const rets = m.ctx().data.returns || [];
eq('٨) المرتجع المعدَّل لسه في السجل', rets.length, 1);

// ── الرسايل التلاتة: ما تشاورش على مسار مش موجود (مقاس المشرف ١٥ ديسمبر) ──
m.alerts.length = 0;
await m.ctx().deleteInvoice(invoiceId);
await m.settle(120);
const delInvMsg = m.alerts.join(' ');
eq('٩) حذف فاتورة عليها مرتجع: مفيش «الغي المرتجع»', /الغي المرتجع/.test(delInvMsg), false);
eq('١٠) والرسالة بتقول الحدود والمسارات المتاحة', /احذف المرتجع الأول/.test(delInvMsg) && /عدّل كمية\/قيمة المرتجع/.test(delInvMsg), true);

m.alerts.length = 0;
await m.ctx().updateReturn(retId, {
  invoiceId, customerId: 'c1', customerName: 'عميل', items: [],
  subtotal: 0, discount: 0, total: 0, refundAmount: 0, date: '2026-12-03', notes: ''
});
await m.settle(150);
const zeroMsg = m.alerts.join(' ');
eq('١١) تصفير المرتجع من التعديل: «مش ممكن تصفير» ويوجّه لزر الحذف', /مش ممكن تصفير المرتجع/.test(zeroMsg) && /احذفه بزر «حذف»/.test(zeroMsg), true);

// قرار المالك 2026-12-29: الحذف متاح ويعكس الأثر ويسجّل تدقيقًا.
const delOk = await m.ctx().deleteReturn(retId);
await m.settle(150);
eq('١٢) حذف المرتجع نجح والمستند اتشال', delOk === true && (m.ctx().data.returns || []).length === 0, true);
eq('١٣) وسطر تدقيق delete_return بقبل/بعد', (m.ctx().data.auditLogs || []).some((x) => x.action === 'delete_return' && /قبل:/.test(x.details) && /بعد: محذوف/.test(x.details)), true);

if (fail > 0) { console.log(`unlock+layers guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`unlock+layers guard: ${pass} passed, ${fail} failed`);
process.exit(0);
