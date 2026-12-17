/**
 * tip25-ج — قاعدة قراءة واحدة عند الكتابة.
 *
 * الحارس على كل مسار كتابة مال كان يقرأ بـ`readMoney` ويرفض الغامض وحده (`ambiguous`)،
 * فالنص غير المقروء («غير محدد»، «—») يعدّي الحارس ثم يُكتب بـ`toAmount` = 0: نص المحل
 * يصير صفراً صامتاً. وفي نفس الوقت كانت أسعار البنود وتكاليف الوحدات — وهي معدّلات تُقرأ
 * أربع خانات — تمرّ بقارئ المبالغ (قرشان) ثم تُكتب بـ`toAmount`.
 *
 * القاعدة الآن: حارس واحد (`guardMoneyWrites`) يقرأ بنفس القارئ الذي يكتب به الحفظ ويرفض كل
 * قراءة `ok=false` — الغامضة وغير المقروءة على السواء، برسالتين مختلفتين — والمعدّلات تُقرأ
 * بـ`readUnitRate` (أربع خانات) كما تُكتب.
 *
 * القياس على مسار الكتابة الحقيقي (AppProvider الحقيقي، لا نسخة من الحارس).
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== tip25-ج: قاعدة قراءة واحدة عند الكتابة ===\n');

const bundlePath = await buildAppContextBundle();
const DAY = '2026-12-09';
const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 20, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const customer = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY };

function initialData() {
  return {
    customers: [customer], representatives: [], products: [product], invoices: [], collections: [],
    returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
    stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: DAY
  };
}

async function mount() {
  const h = await mountAppProvider({ bundlePath, initialData: initialData() });
  await h.settle(120);
  return h;
}

await test('ج.1 صنف بسعر شراء غير مقروء: يُرفض ولا يُكتب صفراً', async () => {
  const h = await mount();
  const ok = await h.ctx().addProduct({ name: 'سماد', unit: 'عبوة', purchasePrice: 'غير محدد', salePrice: 150, minStock: 0, category: 'fertilizer', company: '', tradeName: '', activeIngredient: '', concentration: '', notes: '' });
  await h.settle(80);
  assert.equal(ok, false, 'الصنف اتقبل بسعر شراء غير مقروء');
  const saved = h.ctx().data.products.find((p) => p.name === 'سماد');
  assert.equal(saved, undefined, 'الصنف اتكتب والقاعدة اترفضت؟');
  assert.match(h.alerts.join(' | '), /غير مقروء/, 'ما فيش رسالة تسمّي النص غير المقروء: ' + h.alerts.join(' | '));
});

// عُدّل بقرار المالك (10 ديسمبر): كان بيثبت القانون القديم — فاصلة الآلاف في خانة السعر تتشال في صمت
// («1,200» = 1200، و«2,5» = 25 يعني غلط عشر أضعاف في السعر). القانون واحد لكل خانة: الفاصلة الغامضة
// توقف وتسأل، والرقم الواضح يعدّي. الاسم زي ما هو، والتوقّع هو اللي اتغيّر.
await test('ج.2 سعر بيع مكتوب «1,200»: يُقرأ معدَّلاً ويُكتب 1200 لا صفراً', async () => {
  const h = await mount();
  const ok = await h.ctx().addProduct({ name: 'سماد', unit: 'عبوة', purchasePrice: 100, salePrice: '1,200', minStock: 0, category: 'fertilizer', company: '', tradeName: '', activePart: '', activeIngredient: '', concentration: '', notes: '' });
  await h.settle(80);
  assert.equal(ok, false, 'سعر غامض اتقبل واتكتب: ' + JSON.stringify(h.ctx().data.products.find((p) => p.name === 'سماد')));
  assert.equal(h.ctx().data.products.find((p) => p.name === 'سماد'), undefined, 'الصنف اتكتب بسعر غامض');
  assert.match(h.alerts.join(' | '), /1\.2|1,200|غامض/, 'ما فيش رسالة بالقراءتين: ' + h.alerts.join(' | '));
  const h2 = await mount();
  const ok2 = await h2.ctx().addProduct({ name: 'سماد', unit: 'عبوة', purchasePrice: 100, salePrice: '1200', minStock: 0, category: 'fertilizer', company: '', tradeName: '', activeIngredient: '', concentration: '', notes: '' });
  await h2.settle(80);
  assert.equal(ok2, true, 'سعر واضح اترفض: ' + h2.alerts.join(' | '));
  assert.equal(Number(h2.ctx().data.products.find((p) => p.name === 'سماد').salePrice), 1200, 'السعر الواضح ما اتكتبش 1200');
});

await test('ج.3 بند فاتورة بسعر غير مقروء: الفاتورة تُرفض كاملة ولا تُكتب بند بصفر', async () => {
  const h = await mount();
  const ok = await h.ctx().addInvoice({
    number: 'INV-1', customerId: 'c1', customerName: 'مزارع', date: DAY, type: 'cash',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 'غير محدد', total: 0, unit: 'عبوة' }],
    discount: 0, paidAmount: 0, notes: '', status: 'confirmed'
  });
  await h.settle(80);
  assert.equal(ok, false, 'الفاتورة اتقبلت بسعر بند غير مقروء');
  assert.equal((h.ctx().data.invoices || []).length, 0, 'فاتورة اتكتبت ببند صفري');
});

await test('ج.4 ضابط موجب: «1.500» الغامض في سعر البند يُرفض بالقراءتين', async () => {
  const h = await mount();
  const ok = await h.ctx().addInvoice({
    number: 'INV-2', customerId: 'c1', customerName: 'مزارع', date: DAY, type: 'cash',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: '1.500', total: 0, unit: 'عبوة' }],
    discount: 0, paidAmount: 0, notes: '', status: 'confirmed'
  });
  await h.settle(80);
  assert.equal(ok, false, 'الغامض اتقبل');
  assert.match(h.alerts.join(' | '), /1\.5/, 'الرسالة مش بتعرض القراءة الأولى: ' + h.alerts.join(' | '));
});

await test('ج.5 ضابط موجب: فاتورة سليمة تُكتب، وسعرها 100', async () => {
  const h = await mount();
  const ok = await h.ctx().addInvoice({
    number: 'INV-3', customerId: 'c1', customerName: 'مزارع', date: DAY, type: 'cash',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200, unit: 'عبوة' }],
    discount: 0, paidAmount: 200, notes: '', status: 'confirmed'
  });
  await h.settle(120);
  assert.equal(ok, true, 'فاتورة سليمة اترفضت: ' + h.alerts.join(' | '));
  const inv = h.ctx().data.invoices[0];
  assert.equal(Number(inv.items[0].unitPrice), 100, 'السعر اتغيّر: ' + inv.items[0].unitPrice);
  assert.equal(Number(inv.total), 200, 'الإجمالي غلط: ' + inv.total);
});


// ── نص مخزَّن يُعاد كما هو: لا ادّعاء جديد، والحقل يبقى حرفياً كما كان (حكم المالك) ──
const storedProduct = { ...product, purchasePrice: 'غير محدد', salePrice: '150-200', notes: 'ملاحظة قديمة' };
async function mountStored() {
  const h = await mountAppProvider({ bundlePath, initialData: { ...initialData(), products: [storedProduct] } });
  await h.settle(120);
  return h;
}

await test('ج.6 الشكل كامل بالنصوص المخزَّنة كما هي: يمرّ، والاسم يتغيّر، والسعران يبقيان نصين حرفياً', async () => {
  const h = await mountStored();
  const ok = await h.ctx().updateProduct('p1', { ...storedProduct, name: 'مبيد ٢' });
  await h.settle(80);
  assert.equal(ok, true, 'تعديل لا يمسّ المال اترفض: ' + h.alerts.join(' | '));
  const p = h.ctx().data.products[0];
  assert.equal(p.name, 'مبيد ٢', 'الاسم ما اتغيّرش');
  assert.equal(p.purchasePrice, 'غير محدد', 'سعر الشراء اتغيّر أو اتطبّع: ' + JSON.stringify(p.purchasePrice));
  assert.equal(p.salePrice, '150-200', 'سعر البيع اتغيّر أو اتطبّع: ' + JSON.stringify(p.salePrice));
  assert.equal(p.notes, 'ملاحظة قديمة', 'الحقل المجاور (ملاحظات) اتغيّر');
  assert.equal(Number(p.currentStock), 20, 'المخزون اتغيّر');
});

await test('ج.7 نفس النص بصيغة مختلفة «150 - 200»: ادّعاء جديد ← يُرفض ولا يُحفظ شيء', async () => {
  const h = await mountStored();
  const ok = await h.ctx().updateProduct('p1', { ...storedProduct, name: 'مبيد ٢', salePrice: '150 - 200' });
  await h.settle(80);
  assert.equal(ok, false, 'نص جديد غير مقروء اتقبل');
  const p = h.ctx().data.products[0];
  assert.equal(p.name, 'مبيد', 'الاسم اتغيّر رغم الرفض');
  assert.equal(p.salePrice, '150-200', 'السعر المخزَّن اتغيّر رغم الرفض');
  assert.match(h.alerts.join(' | '), /غير مقروء/, 'ما فيش رسالة تسمّي النص: ' + h.alerts.join(' | '));
});

await test('ج.8 تعديل الاسم وحده: النص المخزَّن يبقى كما هو حرفياً', async () => {
  const h = await mountStored();
  const ok = await h.ctx().updateProduct('p1', { name: 'مبيد ٣' });
  await h.settle(80);
  assert.equal(ok, true, 'تعديل الاسم اترفض: ' + h.alerts.join(' | '));
  const p = h.ctx().data.products[0];
  assert.equal(p.purchasePrice, 'غير محدد', 'سعر الشراء اتمسح أو اتطبّع في تعديل لا يخصّه');
  assert.equal(p.salePrice, '150-200', 'سعر البيع اتمسح أو اتطبّع في تعديل لا يخصّه');
});

await test('ج.9 قيمة جديدة يكتبها المحل «١٢٠»: تُقرأ معدَّلاً وتُكتب 120', async () => {
  const h = await mountStored();
  const ok = await h.ctx().updateProduct('p1', { purchasePrice: '١٢٠' });
  await h.settle(80);
  assert.equal(ok, true, 'قيمة جديدة مقروءة اترفضت: ' + h.alerts.join(' | '));
  const p = h.ctx().data.products[0];
  assert.equal(Number(p.purchasePrice), 120, 'القيمة الجديدة ما اتكتبتش 120: ' + JSON.stringify(p.purchasePrice));
  assert.equal(p.salePrice, '150-200', 'سعر البيع اتغيّر في تعديل يخص سعر الشراء');
});


// ── سطر فاتورة سعره المخزَّن نص غير مقروء (حكم المالك: ثلاثة أجزاء + وسم) ──
const lineText = { id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 'غير محدد', total: 400, unit: 'عبوة', costAtSale: 100 };
const invoiceWithText = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', date: DAY, type: 'cash',
  items: [lineText], subtotal: 400, discount: 0, total: 400, paidAmount: 0, notes: '', status: 'confirmed', createdAt: DAY
};
async function mountInvoice() {
  const h = await mountAppProvider({
    bundlePath,
    initialData: { ...initialData(), invoices: [invoiceWithText], inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 18, unitCost: 100, receiptId: 'r0', date: DAY, seq: 1, createdAt: DAY }] }
  });
  await h.settle(120);
  return h;
}

await test('ج.10 نفس النص + تعديل اسم العميل: السطر يُحفظ حرفياً ويُوسم، والإجمالي مجموع سطوره المخزَّنة', async () => {
  const h = await mountInvoice();
  const ok = await h.ctx().updateInvoice('i1', { customerName: 'مزارع ٢', items: [{ ...lineText }] });
  await h.settle(100);
  assert.equal(ok, true, 'تعديل اسم على فاتورة فيها سطر نصي اترفض: ' + h.alerts.join(' | '));
  const inv = h.ctx().data.invoices[0];
  assert.equal(inv.customerName, 'مزارع ٢', 'اسم العميل ما اتغيّرش');
  assert.equal(inv.items[0].unitPrice, 'غير محدد', 'السعر النصي اتطبّع: ' + JSON.stringify(inv.items[0].unitPrice));
  assert.equal(Number(inv.items[0].total), 400, 'إجمالي السطر المخزَّن اتغيّر: ' + inv.items[0].total);
  assert.equal(Number(inv.items[0].costAtSale), 100, 'تكلفة السطر المخزَّنة اتغيّرت: ' + inv.items[0].costAtSale);
  assert.equal(Number(inv.total), 400, 'إجمالي الفاتورة مش مجموع السطور المخزَّنة: ' + inv.total);
  assert.equal(inv.items[0].priceUnreadable, true, 'السطر مش موسوم «سعر غير مقروء»');
  assert.equal(inv.priceUnreadable, true, 'الفاتورة مش موسومة');
});

await test('ج.11 سعر جديد مقروء 120: إصلاح مسموح، ويُعاد حساب السطر والوسم يزول', async () => {
  const h = await mountInvoice();
  const ok = await h.ctx().updateInvoice('i1', { items: [{ ...lineText, unitPrice: 120 }] });
  await h.settle(100);
  assert.equal(ok, true, 'إصلاح السعر اترفض: ' + h.alerts.join(' | '));
  const inv = h.ctx().data.invoices[0];
  assert.equal(Number(inv.items[0].unitPrice), 120, 'السعر الجديد ما اتكتبش');
  assert.equal(Number(inv.items[0].total), 240, 'الإجمالي ما اتحسبش من السعر الجديد: ' + inv.items[0].total);
  assert.ok(!inv.items[0].priceUnreadable, 'الوسم فضل على سطر سعره بقى مقروءاً');
});

await test('ج.12 كمية متغيّرة مع سعر غير مقروء: يُرفض ويُسمّى السطر، ولا يُحفظ شيء', async () => {
  const h = await mountInvoice();
  const ok = await h.ctx().updateInvoice('i1', { items: [{ ...lineText, quantity: 3 }] });
  await h.settle(100);
  assert.equal(ok, false, 'تغيير كمية مع سعر غير مقروء اتقبل');
  const inv = h.ctx().data.invoices[0];
  assert.equal(Number(inv.items[0].quantity), 2, 'الكمية اتغيّرت رغم الرفض');
  assert.match(h.alerts.join(' | '), /السطر 1/, 'الرسالة مش بتسمّي السطر: ' + h.alerts.join(' | '));
});

await test('ج.13 نص مختلف غير مقروء «150-200» على سطر سعره مخزَّن نصاً: يُرفض ولا يُحفظ شيء', async () => {
  const h = await mountInvoice();
  const ok = await h.ctx().updateInvoice('i1', { items: [{ ...lineText, unitPrice: '150-200' }] });
  await h.settle(100);
  assert.equal(ok, false, 'نص جديد غير مقروء اتقبل');
  const inv = h.ctx().data.invoices[0];
  assert.equal(inv.items[0].unitPrice, 'غير محدد', 'السعر المخزَّن اتغيّر رغم الرفض');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
