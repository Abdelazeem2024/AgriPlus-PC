/**
 * المرحلة 4 — السطر المحفوظ حرفياً في تعديل الفاتورة: لا يخرج من الرف ولا يعود إليه.
 *
 * العيب: الحارس في `updateInvoice` كان بيسأل عن `item.id`، والتطبيق ما بيكتبش `id` على بنود
 * الفواتير (NewInvoice.tsx:115-120 · EditInvoice.tsx:99-103 · db.cjs normalizeItems ما بتضيفوش).
 * فالمجموعة كانت فاضية دايماً، والحارس ما اتحققش أبداً، والكمية القديمة كانت بترجع للمخزون
 * وطبقة FIFO بتترجّع معاها — من غير ما تتخصم تاني (الخطوة ٢ بتستثنيها بالفهرس).
 * الأثر المقيس: ٣ تعديلات على فاتورة فيها سطر محفوظ كميته ٢ ⇒ المخزون +٦، و٣ طبقات، وقيمة +٦٠٠.
 *
 * المقاس هنا سلوك حقيقي عبر AppProvider (مش نص شيفرة): المخزون والطبقات بعد التعديل.
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const P1 = { id:'p1', name:'مبيد', unit:'عبوة', currentStock:10, purchasePrice:100, salePrice:150, minStock:0, category:'pesticide', company:'', tradeName:'', activeIngredient:'', concentration:'', notes:'', createdAt:DAY, updatedAt:DAY };
const P2 = { ...P1, id:'p2', name:'سماد', currentStock:10 };
// بند بسعر مخزَّن غير مقروء وبلا `id` — زي ما التطبيق بيكتبه فعلاً
const L1 = { productId:'p1', productName:'مبيد', quantity:2, unitPrice:'غير محدد', total:400, costAtSale:100 };
const L2 = { productId:'p2', productName:'سماد', quantity:1, unitPrice:150, total:150, costAtSale:100 };
const DATA = {
  customers:[{id:'c1',name:'مزارع',phone:'',address:'',region:'',notes:'',status:'active',openingBalance:0,createdAt:DAY,updatedAt:DAY}],
  representatives:[], products:[P1,P2],
  invoices:[{ id:'i1', number:'INV-1', customerId:'c1', customerName:'مزارع', date:DAY, type:'cash',
    items:[L1,L2], subtotal:550, discount:0, total:550, paidAmount:0, notes:'', status:'confirmed', createdAt:DAY }],
  collections:[], returns:[], stockReceipts:[],
  inventoryLayers:[
    {id:'L1',productId:'p1',quantity:8,unitCost:100,receiptId:'r0',date:DAY,seq:1,createdAt:DAY},
    {id:'L2',productId:'p2',quantity:9,unitCost:100,receiptId:'r0',date:DAY,seq:2,createdAt:DAY}],
  representativeReturns:[], payments:[], stockMovements:[], openingInventoryDocs:[], openingInventoryAdjustments:[],
  settings:{name:'محل',phone:'',address:'',currency:'ج.م',profitPassword:''},
  license:{activated:false,type:'trial',machineId:''}, auditLogs:[], trialStart:DAY };

const bundlePath = await buildAppContextBundle();

console.log('\n=== المرحلة 4: السطر المحفوظ ما بيتحركش من الرف ===\n');

await test('٣ تعديلات على السطر العادي: مخزون السطر المحفوظ وطبقاته ما بيتغيّروش', async () => {
  const h = await mountAppProvider({ bundlePath, initialData: DATA });
  await h.settle(150);
  for (let k = 1; k <= 3; k++) {
    const ok = await h.ctx().updateInvoice('i1', { items: [{ ...L1 }, { ...L2, quantity: 1 + k, total: 150 * (1 + k) }] });
    await h.settle(150);
    assert.equal(ok, true, 'التعديل اترفض: ' + h.alerts.join(' | '));
  }
  const d = h.ctx().data;
  const p1 = d.products.find(p => p.id === 'p1');
  const layers = (d.inventoryLayers || []).filter(l => l.productId === 'p1');
  assert.equal(Number(p1.currentStock), 10, `مخزون السطر المحفوظ زاد: 10 ← ${p1.currentStock} (المتوقع 10)`);
  assert.equal(layers.length, 1, `طبقة FIFO اتضافت للسطر المحفوظ: 1 ← ${layers.length}`);
  assert.equal(layers.reduce((s, l) => s + Number(l.quantity || 0), 0), 8, 'كمية طبقات السطر المحفوظ اتغيّرت');
});

await test('السطر العادي بيتخصم عادي (الإصلاح ما جمّدش المخزون كله)', async () => {
  const h = await mountAppProvider({ bundlePath, initialData: DATA });
  await h.settle(150);
  const ok = await h.ctx().updateInvoice('i1', { items: [{ ...L1 }, { ...L2, quantity: 4, total: 600 }] });
  await h.settle(150);
  assert.equal(ok, true, 'التعديل اترفض: ' + h.alerts.join(' | '));
  const p2 = h.ctx().data.products.find(p => p.id === 'p2');
  assert.equal(Number(p2.currentStock), 7, `مخزون السطر العادي: المتوقع 7، طلع ${p2.currentStock}`);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
