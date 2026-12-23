/**
 * PC-098 (مقاس ١٥ ديسمبر) — المساعد ما يردش على سؤال برقم من نوع تاني.
 *
 * المقاس قبل الإصلاح: «ربح سماد ب» ⇒ «**رصيد الصنف — سماد ب**» (أرقام مخزون)، و«سعر سماد ب» ⇒ نفس
 * الحاجة. صاحب المحل كان هياخد رقم مخزون ويحسبه ربح. الغلط أخطر من «مش عارف».
 *
 * الحارس بيقيس الرد نفسه (نفس الدالة اللي الشاشة بتنادي عليها) في تلات حالات.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importTs } from './helpers/repro/_harness.mjs';

// Root from this file's location, not cwd — measuring another tree (or
// dying NOT-RUN) when the runner's cwd differs is a false result.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Q = await importTs(ROOT, 'src/lib/ai/queryExecutor.ts');
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const D = '2026-12-01';
const mk = (over = {}) => ({
  customers: [{ id: 'c1', name: 'مزارع أ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  products: [{ id: 'p2', name: 'سماد ب', tradeName: '', unit: 'كيس', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 3, createdAt: D, updatedAt: D }],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع أ',
    items: [{ productId: 'p2', productName: 'سماد ب', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
    subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-02', createdAt: D, updatedAt: D
  }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D,
  ...over
});
// 1.7.48 (B8): ربح الصنف وسعر الشراء محميان بكلمة سر الأرباح — الحارس ده
// بيقيس الإجابة بعد الفتح؛ الحماية نفسها في guard-1.7.48.
const ask = (q, data) => Q.runAssistantQuerySync(q, data, { now: new Date('2026-12-14T10:00:00Z'), profitUnlocked: true }).result;

const data = mk();
const profit = ask('ربح سماد ب', data);
eq('١) «ربح سماد ب» ⇒ نية ربح الصنف', profit.intent, 'product_profit');
eq('٢) والعنوان ربح مش رصيد', /ربح الصنف/.test(String(profit.title)), true);
eq('٣) والربح محسوب صح (٣٠٠ − ٢٠٠ = ١٠٠)', /100\.00/.test(JSON.stringify(profit.summary)), true);
eq('٤) ومفيش أرقام مخزون في الإجابة', /رصيد الصنف/.test(String(profit.title)), false);

const price = ask('سعر سماد ب', data);
eq('٥) «سعر سماد ب» ⇒ نية سعر الصنف', price.intent, 'product_price');
eq('٦) والعنوان سعر مش رصيد', /سعر الصنف/.test(String(price.title)), true);
eq('٧) وفيه سعر البيع ١٥٠ والشراء ١٠٠', /150\.00/.test(JSON.stringify(price.summary)) && /100\.00/.test(JSON.stringify(price.summary)), true);

const sales = ask('مبيعات سماد ب', data);
eq('٨) «مبيعات سماد ب» لسه على نيتها (ما اتغيّرتش)', sales.intent, 'sales_by_product');

// خصم الصنف: فاتورة عليها خصم ٣٠ على إجمالي ٣٠٠ ⇒ نصيب سطر سماد ب (٣٠٠ كامل) = ٣٠
const discData = mk({ invoices: [{ ...mk().invoices[0], discount: 30, total: 270 }] });
const disc = ask('خصم سماد ب', discData);
eq('٩أ) «خصم سماد ب» ⇒ نية خصم الصنف', disc.intent, 'product_discount');
eq('٩ب) والنصيب محسوب (٣٠)', /30\.00/.test(JSON.stringify(disc.summary)), true);
eq('٩ج) ومش بيرد بمبيعات', disc.intent === 'sales_by_product', false);
const noDisc = ask('خصم سماد ب', data);
eq('٩د) مفيش خصم ⇒ «مفيش خصومات مسجّلة» مش رقم', /مفيش خصومات مسجّلة/.test(String(noDisc.summary)), true);

// تكلفة غير معروفة: المساعد يقول «مش قادر أحسب» بدل ما يرد رقم من نوع تاني
const unknownData = mk({
  invoices: [{
    id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'مزارع أ',
    items: [{ productId: 'p2', productName: 'سماد ب', quantity: 2, unitPrice: 150, total: 300, costAtSale: 0, costUnknown: true }],
    subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-03', createdAt: D, updatedAt: D
  }]
});
const profitUnknown = ask('ربح سماد ب', unknownData);
eq('٩) تكلفة غير معروفة ⇒ «مش قادر أحسب» صريحة', /مش قادر أحسب/.test(String(profitUnknown.summary)), true);
eq('١٠) ومش بيرد برقم مخزون', profitUnknown.intent === 'product_stock', false);

// مقفول (بلا فتح): ربح الصنف ما يتسربش — من غير الفحص ده حذف قفل الأرباح
// كله كان هيعدّي الحارس ده أخضر لأن كل اللي فوق بيفتح القفل صراحةً.
const locked = Q.runAssistantQuerySync('ربح سماد ب', data, { now: new Date('2026-12-14T10:00:00Z') }).result;
eq('١١) مقفول ⇒ يطلب فتح الأرباح', Boolean(locked.requiresProfitUnlock || locked.profitSetupRequired), true);
eq('١٢) ومفيش رقم ربح متسرب وهو مقفول', /100\.00/.test(JSON.stringify(locked.summary || '')), false);

if (fail > 0) { console.log(`PC-098 guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`PC-098 guard: ${pass} passed, ${fail} failed`);
process.exit(0);
