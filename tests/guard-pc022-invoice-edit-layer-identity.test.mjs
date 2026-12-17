/**
 * PC-022 — تعديل الفاتورة ما يسيبش وسوم/هوية طبقات قديمة على السطر الجديد.
 *
 * القياس على **الستور** (`updateInvoice`) مش على `saveAllData`: الستور هو اللي بيحسب الاستهلاك.
 * السيناريو: رف ٥ (طبقة ١ بسعر ١٠٠، طبقة ٤ بسعر ١٢٠) ⇒ فاتورة ٢ ⇒ تعديل لـ٣.
 * المطلوب: السطر الجديد يستهلك ٣ وحدات من الطبقات المتاحة، والرف = ٢، ومفيش جزء بيتشاور على
 * استهلاك البيعة القديمة.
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
  representatives: [],
  products: [{ id: 'p1', name: 'مبيد', unit: 'كجم', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 5, createdAt: D, updatedAt: D }],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  inventoryLayers: [
    { id: 'l1', productId: 'p1', quantity: 1, unitCost: 100, receiptId: 'r1', date: '2026-11-01', seq: 1, createdAt: D },
    { id: 'l2', productId: 'p1', quantity: 4, unitCost: 120, receiptId: 'r2', date: '2026-11-05', seq: 2, createdAt: D }
  ],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
};

const m = await mountAppProvider({ initialData: seed });
await m.settle(120);

const state = () => {
  const d = m.ctx().data;
  const layers = (d.inventoryLayers || []).filter((l) => l.productId === 'p1');
  const inv = (d.invoices || [])[0] || { items: [] };
  const line = (inv.items || [])[0] || {};
  return {
    shelf: Math.round(layers.reduce((s, l) => s + Number(l.quantity || 0), 0) * 10000) / 10000,
    stock: Number((d.products || []).find((p) => p.id === 'p1')?.currentStock || 0),
    qty: Number(line.quantity || 0),
    parts: (line.consumedLayers || []).map((p) => ({ receiptId: String(p.receiptId || ''), qty: Number(p.quantity || 0) }))
  };
};

// ١) فاتورة ٢
const okAdd = await m.ctx().addInvoice({
  customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }],
  subtotal: 400, discount: 0, total: 400, date: D, notes: '', paidAmount: 0
});
await m.settle(120);
eq('٠) الفاتورة اتسجلت', !!okAdd, true);
const s1 = state();
eq('١) الرف بعد بيع ٢ = ٣', s1.shelf, 3);
eq('٢) والسطر استهلك جزأين', s1.parts.length, 2);

// ٢) تعديل الكمية لـ٣ من نفس شاشة التعديل (السطر بيتبعت بلا تكلفة مشتقة)
const invoice = m.ctx().data.invoices[0];
const line = { ...invoice.items[0] };
delete line.consumedLayers; delete line.costAtSale; delete line.costUnknown;
delete line.costEstimated; delete line.unknownQty; delete line.stockShortfall;
line.quantity = 3; line.total = 600;
const okEdit = await m.ctx().updateInvoice(invoice.id, {
  customerId: 'c1', customerName: 'عميل', items: [line],
  subtotal: 600, discount: 0, total: 600, date: D, notes: '', paidAmount: 0
});
await m.settle(150);
eq('٣) التعديل اتسجل', !!okEdit, true);

const s2 = state();
eq('٤) الكمية بقت ٣', s2.qty, 3);
eq('٥) الرف بعد التعديل = ٢ (مش ٤)', s2.shelf, 2);
eq('٦) والمخزون مطابق للرف', s2.stock, 2);
const partsQty = Math.round(s2.parts.reduce((s, p) => s + p.qty, 0) * 10000) / 10000;
eq('٧) ومجموع الأجزاء المستهلكة = ٣ (مفيش أثر قديم)', partsQty, 3);
eq('٨) ومفيش جزء بيتشاور على طبقة خلصت (r1 أكتر من ١)', s2.parts.filter((p) => p.receiptId === 'r1' && p.qty > 1).length, 0);

console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل\n`);
process.exit(fail > 0 ? 1 : 0);
