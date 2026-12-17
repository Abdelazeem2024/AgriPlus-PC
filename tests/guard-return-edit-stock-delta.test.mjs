/**
 * تعديل كمية المرتجع — **المخزون والرف بيتحركوا بالفرق الصح** (مقاس ١٥ ديسمبر).
 *
 * ⚠️ تصحيح قياس: التقرير الأول قال «المتوقع ٣ والمقاس ٥» — **التوقع كان غلط**. السيناريو:
 * ٥ وحدات على الرف ⇒ فاتورة ٢ ⇒ مرتجع ١ ⇒ تعديل المرتجع لـ٢ ⇒ الرف = ٥ − ٢ + ٢ = **٥**.
 * الحساب القديم كان بيعدّ الفاتورة كأنها ما خرجتش. الحارس ده بيثبت الحساب الصح في التلات حالات
 * (زيادة · نقص · تعديل لصفر) + تطابق الرف مع المخزون + تقييم المخزون.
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
const state = () => {
  const d = m.ctx().data;
  const layers = (d.inventoryLayers || []).filter(l => l.productId === 'p1');
  return {
    stock: Number((d.products || []).find(p => p.id === 'p1')?.currentStock || 0),
    layerQty: Math.round(layers.reduce((s, l) => s + Number(l.quantity || 0), 0) * 10000) / 10000,
    layerValue: Math.round(layers.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100,
    retQty: Number(((d.returns || [])[0] || {}).items?.[0]?.quantity || 0)
  };
};
const editTo = async (qty) => {
  const ret = (m.ctx().data.returns || [])[0];
  const ok = await m.ctx().updateReturn(ret.id, {
    invoiceId: ret.invoiceId, customerId: ret.customerId, customerName: ret.customerName,
    items: [{ productId: 'p1', productName: 'مبيد أ', quantity: qty, unitPrice: 150, total: 150 * qty }],
    subtotal: 150 * qty, discount: 0, total: 150 * qty, refundAmount: 0, date: ret.date, notes: 'تعديل'
  });
  await m.settle(220);
  return ok;
};

// فاتورة ٢ × ١٥٠ (المخزون ٥ ⇒ ٣) ثم مرتجع ١ (⇒ ٤)
await m.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-02' }, 0);
await m.settle(150);
const invoiceId = m.ctx().data.invoices[0].id;
await m.ctx().addReturn({
  invoiceId, customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 150, total: 150 }],
  subtotal: 150, discount: 0, total: 150, refundAmount: 0, date: '2026-12-03', notes: ''
}, {});
await m.settle(200);
eq('١) بعد الفاتورة والمرتجع: المخزون ٤ والرف ٤', state(), { stock: 4, layerQty: 4, layerValue: 400, retQty: 1 });

// (أ) زيادة ١ ⇒ ٢ : الرف = ٥ − ٢ + ٢ = ٥
eq('٢) تعديل المرتجع لـ٢ نجح', await editTo(2), true);
eq('٣) الرف والمخزون ٥ (فاتورة ٢ + مرتجع ٢ من ٥)', state(), { stock: 5, layerQty: 5, layerValue: 500, retQty: 2 });

// (ب) نقص ٢ ⇒ ١ : الرف = ٥ − ٢ + ١ = ٤
eq('٤) تعديل المرتجع لـ١ نجح', await editTo(1), true);
eq('٥) الرف والمخزون ٤', state(), { stock: 4, layerQty: 4, layerValue: 400, retQty: 1 });

// (ج) تعديل لصفر : الرف = ٥ − ٢ + ٠ = ٣
// (ج) تعديل لصفر: مرفوض بالتصميم — «المرتجع ما بيتمسحش» (قرار المالك ١٣ ديسمبر)، والتصفير
// معناه مسح. المطلوب: رفض **مسمّى** والمخزون ما يتغيّرش.
m.alerts.length = 0;
const zeroOk = await editTo(0);
const zeroAlert = m.alerts.join(' ');
eq('٦أ) تعديل المرتجع لـ٠ مرفوض', zeroOk, false);
eq('٦ب) والرسالة مسمّاة بالسبب والبديل', /المرتجع ما بيتمسحش/.test(zeroAlert) && /عدّل الكمية/.test(zeroAlert), true);
console.log('      رسالة الرفض:', JSON.stringify(zeroAlert.slice(0, 160)));
eq('٧) والرف والمخزون ما اتغيّروش (٤ والمرتجع لسه ١)', state(), { stock: 4, layerQty: 4, layerValue: 400, retQty: 1 });

// (د) الرف مطابق للمخزون في كل الحالات — مفيش طبقة شبحية
const s = state();
eq('٨) الرف = المخزون (مفيش فرق)', s.layerQty, s.stock);

if (fail > 0) { console.log(`return-edit stock guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`return-edit stock guard: ${pass} passed, ${fail} failed`);
process.exit(0);
