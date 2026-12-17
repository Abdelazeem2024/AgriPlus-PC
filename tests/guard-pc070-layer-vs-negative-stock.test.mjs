/**
 * PC-070 (مقاس المدقق ١٤ ديسمبر) — الطبقات لازم تطابق الرف في الحالتين:
 *  (أ) استلام ٦ على رصيد −٤ (السالب مش موسوم على أي فاتورة) ⇒ طبقة ٢ والمخزون ٢، مش طبقة ٦.
 *  (ب) سحب ١٠ من ٣ طبقات (٩ متاح) ⇒ العجز **مسمّى** على السطر (stockShortfall) وموسوم مجهول،
 *      ومفيش طبقة شبحية ولا «تكلفة صفر معلومة».
 * الحارس بيقيس من باب الواجهة (addStockReceipt / addInvoice) وبيقيس القرص، مش نص الشيفرة.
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
  representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: D, updatedAt: D }],
  products: [
    { id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 50, salePrice: 90, minStock: 0, currentStock: -4, createdAt: D, updatedAt: D },
    { id: 'p9', name: 'مبيد ب', unit: 'عبوة', purchasePrice: 120, salePrice: 200, minStock: 0, currentStock: 9, createdAt: D, updatedAt: D }
  ],
  invoices: [], collections: [], returns: [], payments: [], stockMovements: [], representativeReturns: [],
  stockReceipts: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  inventoryLayers: [
    { id: 'l1', productId: 'p9', quantity: 2, unitCost: 100, receiptId: 'rc0', date: '2026-11-01', seq: 1, createdAt: D },
    { id: 'l2', productId: 'p9', quantity: 3, unitCost: 110, receiptId: 'rc0', date: '2026-11-05', seq: 2, createdAt: D },
    { id: 'l3', productId: 'p9', quantity: 4, unitCost: 120, receiptId: 'rc0', date: '2026-11-09', seq: 3, createdAt: D }
  ],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
};

const m = await mountAppProvider({ initialData: seed });
await m.settle(80);
const snap = (pid) => {
  const d = m.ctx().data;
  const p = (d.products || []).find(x => x.id === pid) || {};
  const layers = (d.inventoryLayers || []).filter(l => String(l.productId) === pid);
  const invs = (d.invoices || []).filter(i => (i.items || []).some(it => it.productId === pid));
  const last = invs[invs.length - 1] || {};
  const line = (last.items || []).find(it => it.productId === pid) || {};
  return {
    stock: Number(p.currentStock || 0),
    layerQty: Math.round(layers.reduce((s, l) => s + Number(l.quantity || 0), 0) * 10000) / 10000,
    layerValue: Math.round(layers.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100,
    lineCost: Number(line.costAtSale || 0),
    shortfall: Number(line.stockShortfall || 0),
    unknownQty: Number(line.unknownQty || 0),
    unknown: line.costUnknown === true,
    estimated: line.costEstimated === true
  };
};

// ── (أ) استلام ٦ على رصيد −٤
const okA = await m.ctx().addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 6, unitCost: 50 }], paidAmount: 0, date: '2026-12-01', notes: '' });
await m.settle(150);
const A = snap('p1');
eq('أ١) الاستلام اتسجل', okA, true);
eq('أ٢) المخزون ٢ (−٤ + ٦)', A.stock, 2);
eq('أ٣) الطبقة ٢ — مش ٦ (الوحدات اللي كانت سالب مش بضاعة جديدة)', A.layerQty, 2);
eq('أ٤) قيمة الرف = ٢ × ٥٠ (مطابقة للمخزون)', A.layerValue, 100);

// ── (ب) سحب ١٠ من ٣ طبقات (٩ متاح)
const okB = await m.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p9', productName: 'مبيد ب', quantity: 10, unitPrice: 200, total: 2000 }], subtotal: 2000, discount: 0, total: 2000, notes: '', date: '2026-12-02' }, 0);
await m.settle(200);
const B = snap('p9');
eq('ب١) البيع اتسجل', okB, true);
eq('ب٢) العجز مسمّى على السطر (١)', B.shortfall, 1);
eq('ب٣) والسطر موسوم «تكلفة غير معروفة» (مش صفر معلوم)', B.unknown, true);
eq('ب٤) مفيش طبقة شبحية (الطبقات فضيت لأن الكمية اتسحبت)', B.layerQty, 0);
eq('ب٥) المخزون −١ (الكمية اللي ملهاش طبقة اتخصمت من الرف)', B.stock, -1);

assert.equal(fail, 0, `في ${fail} فحوصات فاشلة`);
console.log(`PC-070 guard: ${pass} passed, ${fail} failed`);
process.exit(0);
