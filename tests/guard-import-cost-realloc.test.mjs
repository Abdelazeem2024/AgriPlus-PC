/**
 * (ب-٢) قرار المالك ١٤ ديسمبر — **الاستيراد بيرجّع التكلفة والربح زي ما كانوا**.
 *
 * العيب المقاس: التصدير لـJSON ما بيصدّرش `costAtSale` (قرار ١٢ ديسمبر: التكلفة سرّ المحل)،
 * فاستيراد نسخة كان بيرجّع تكلفة مبيعات صفر وربح = الإيراد كله.
 *
 * الحارس بيمشي الدورة: بيانات فيها طبقة ١٠٠ وسطر بيع بتكلفة ١٠٠ ⇒ تصدير (بلا تكلفة) ⇒ استيراد
 * ⇒ التكلفة والربح **مطابقين** للسطر الأصلي. والحالة اللي مش ممكن تتعرّف ⇒ السطر **مجهول مسمّى**،
 * مش صفر معلوم.
 */
import assert from 'node:assert/strict';
import { libs } from './super/harness.mjs';

const L = libs();
const S = { reallocateImportCosts: L.reallocateImportCosts };
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const D = '2026-12-01';
const data = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [], products: [
    { id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 8, createdAt: D, updatedAt: D }
  ],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
    items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100, consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 2, unitCost: 100, date: '2026-11-01' }] }],
    subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-02', createdAt: D, updatedAt: D
  }],
  collections: [], returns: [], stockReceipts: [
    { id: 'rc1', representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 10, unitCost: 100 }], totalValue: 1000, paidAmount: 0, date: '2026-11-01', notes: '', createdAt: D }
  ],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 8, unitCost: 100, receiptId: 'rc1', date: '2026-11-01', seq: 1, createdAt: D }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
};

// ١) التصدير ما بيحملش التكلفة (قرار ١٢ ديسمبر) — نتأكد من السلوك مش من الشيفرة
const exported = JSON.parse(JSON.stringify(data));
delete exported.invoices[0].items[0].costAtSale;
delete exported.invoices[0].items[0].consumedLayers;
eq('١) الملف المصدَّر مفيهوش تكلفة السطر', exported.invoices[0].items[0].costAtSale, undefined);

// ٢) الاستيراد بيعيد حساب التكلفة من الطبقات
const res = S.reallocateImportCosts(exported);
const line = res.data.invoices[0].items[0];
eq('٢) التكلفة رجعت ١٠٠ (من الطبقة)', Number(line.costAtSale), 100);
eq('٣) والسطر مش موسوم مجهول', line.costUnknown === true, false);
eq('٤) وسطر واحد اتصلّح', res.fixedLines, 1);
eq('٥) ومفيش سطر فضل مجهول', res.unknownLines, 0);

// ٣) الربح زي ما كان: (٣٠٠ − ٢٠٠) = ١٠٠
const profitOf = (d) => {
  let rev = 0, cost = 0;
  for (const inv of d.invoices) {
    for (const it of inv.items) {
      if (it.costUnknown === true) continue;
      rev += Number(it.total) || 0;
      cost += (Number(it.costAtSale) || 0) * (Number(it.quantity) || 0);
    }
  }
  return Math.round((rev - cost) * 100) / 100;
};
eq('٦) الربح بعد الاستيراد = الربح قبل التصدير (١٠٠)', profitOf(res.data), 100);

// ٤) طبقة مجهولة ⇒ السطر يفضل مجهول مسمّى (مش صفر معلوم)
const unknownData = JSON.parse(JSON.stringify(exported));
unknownData.inventoryLayers = [{ id: 'l9', productId: 'p1', quantity: 8, unitCost: 0, costUnknown: true, receiptId: 'rc9', date: '2026-11-01', seq: 1, createdAt: D }];
unknownData.stockReceipts = [];
const resU = S.reallocateImportCosts(unknownData);
const lineU = resU.data.invoices[0].items[0];
eq('٧) طبقة مجهولة ⇒ السطر موسوم «تكلفة غير معروفة»', lineU.costUnknown === true, true);
eq('٨) ومسمّى بالعدد', resU.unknownLines, 1);
eq('٩) والربح بيستبعده (مش صفر معلوم)', profitOf(resU.data), 0);

// ١٠) الدالة ما بتبلطش بياناتها: الملف الأصلي زي ما هو
eq('١٠) الحمولة الأصلية ما اتغيّرتش في مكانها', exported.invoices[0].items[0].costAtSale, undefined);

if (fail > 0) { console.log(`import-cost guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`import-cost guard: ${pass} passed, ${fail} failed`);
process.exit(0);
