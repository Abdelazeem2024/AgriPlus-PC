/**
 * المرحلة ٣ · عيلة الفلوس الصامتة — الكاتب ما بيشوّهش النص: مبلغ غير مقروء ⇒ رفض بيسمّي النص.
 *
 * المقيس قبل: `addCollection`/`addPayment`/`updatePayment` كانوا بيقروا المبلغ بحارس الغموض
 * (الغامض بس)، وبعدها بيكتبوا `roundMoney(amount)`. `roundMoney('abc')` = **NaN**، فالشرط
 * `!(NaN > 0)` بيعدّي، والرسالة بتطلع «أدخل مبلغ … أكبر من صفر» — رسالة عن الصفر والرقم أصلاً
 * مش مقروء. النص اللي المحل كتبه ما بيتسمّاش خالص.
 *
 * المقاس هنا: مسار الكتابة الحقيقي (`AppProvider` من الهارنس، مش نسخة من الحارس).
 * **مش مقاس:** الشاشات (رسم/ضغطة) ولا التشغيل الكامل — محتاجة شاشة.
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== الكاتب ما بيشوّهش النص ===\n');

const bundlePath = await buildAppContextBundle();
const DAY = '2026-12-09';
const customer = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY };
const rep = { id: 'r1', name: 'مندوب', phone: '', region: '', notes: '', balance: 0, createdAt: DAY, updatedAt: DAY };

function initialData() {
  return {
    customers: [customer], representatives: [rep], products: [], invoices: [], collections: [],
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

const base = { customerId: 'c1', customerName: 'مزارع', date: DAY, notes: '', method: 'cash' };
// ١٥ ديسمبر: بوابة A-01/AGP-062 (تحصيل لعميل مالوش مستحق = دفعة مقدمة لازم تكون **مقصودة**)
// بترفض أي تحصيل لمزارع رصيده صفر. الشاشة بتسأل وتنده بـ`overpayConfirmed` بعد التأكيد.
// الملف ده بيقيس **قراية النص** مش بوابة الدفعة المقدمة، فبيمشي زي الشاشة بعد التأكيد.
const prepaid = { overpayConfirmed: true };


await test('تحصيل «abc»: يُرفض، والرسالة بتسمّي «abc»، وما فيش تحصيل اتحفظ', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ ...base, amount: 'abc' });
  await h.settle(80);
  assert.equal(ok, false, 'تحصيل بنص غير مقروء اتقبل');
  assert.equal(h.ctx().data.collections.length, 0, 'تحصيل اتحفظ');
  const msg = h.alerts.join(' | ');
  assert.match(msg, /abc/, 'الرسالة ما سمّتش النص: ' + msg);
  assert.match(msg, /غير مقروء/, 'الرسالة ما قالتش إنه غير مقروء: ' + msg);
  assert.doesNotMatch(msg, /أكبر من صفر/, 'الرسالة لسه بتتكلم عن الصفر: ' + msg);
});

await test('تحصيل «غير محدد»: يُرفض بالاسم، ومفيش NaN في أي مبلغ محفوظ', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ ...base, amount: 'غير محدد' });
  await h.settle(80);
  assert.equal(ok, false);
  assert.equal(h.ctx().data.collections.length, 0);
  assert.match(h.alerts.join(' | '), /غير محدد/, 'النص ما اتسمّاش');
});

await test('تحصيل غامض «1.500»: رسالة الغموض زي ما هي (مش رسالة «غير مقروء»)', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ ...base, amount: '1.500' });
  await h.settle(80);
  assert.equal(ok, false);
  const msg = h.alerts.join(' | ');
  assert.match(msg, /1\.500/, 'الرسالة ما سمّتش النص الغامض: ' + msg);
  assert.doesNotMatch(msg, /غير مقروء/, 'الغامض اتعامل كأنه غير مقروء: ' + msg);
});

await test('تحصيل مقروء «150.50»: بيتحفظ 150.5 زي ما هو', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ ...base, amount: '150.50' }, prepaid);
  await h.settle(120);
  assert.equal(ok, true, 'تحصيل مقروء اترفض: ' + h.alerts.join(' | '));
  assert.equal(h.ctx().data.collections[0].amount, 150.5);
});

await test('تحصيل «150,50» — نص مقروء بفاصلة عشرية: بيتحفظ 150.5، مش «أكبر من صفر»', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ ...base, amount: '150,50' }, prepaid);
  await h.settle(120);
  assert.equal(ok, true, 'مبلغ مقروء اترفض: ' + h.alerts.join(' | '));
  assert.equal(h.ctx().data.collections[0].amount, 150.5);
});

await test('تحصيل «1,250» — فاصلة آلاف: بيتحفظ 1250', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ ...base, amount: '1,250' }, prepaid);
  await h.settle(120);
  assert.equal(ok, true, 'مبلغ مقروء اترفض: ' + h.alerts.join(' | '));
  assert.equal(h.ctx().data.collections[0].amount, 1250);
});

await test('تحصيل فاضي: رسالة «أكبر من صفر» الشرعية باقية', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ ...base, amount: '' });
  await h.settle(80);
  assert.equal(ok, false);
  assert.match(h.alerts.join(' | '), /أكبر من صفر/);
});

await test('دفعة مندوب «abc»: يُرفض بالاسم، وما فيش دفعة اتحفظت', async () => {
  const h = await mount();
  const ok = await h.ctx().addPayment({ representativeId: 'r1', representativeName: 'مندوب', amount: 'abc', date: DAY, notes: '', method: 'cash' });
  await h.settle(80);
  assert.equal(ok, false, 'دفعة بنص غير مقروء اتقبلت');
  assert.equal(h.ctx().data.payments.length, 0, 'دفعة اتحفظت');
  const msg = h.alerts.join(' | ');
  assert.match(msg, /abc/, 'الرسالة ما سمّتش النص: ' + msg);
  assert.doesNotMatch(msg, /أكبر من صفر/, 'الرسالة لسه بتتكلم عن الصفر: ' + msg);
});

await test('تعديل دفعة على «abc»: يُرفض والمبلغ المخزَّن ما اتغيّرش', async () => {
  const h = await mount();
  const okAdd = await h.ctx().addPayment({ representativeId: 'r1', representativeName: 'مندوب', amount: 100, date: DAY, notes: '', method: 'cash' });
  await h.settle(120);
  assert.equal(okAdd, true, 'الدفعة الأساسية ما اتحفظتش: ' + h.alerts.join(' | '));
  const id = h.ctx().data.payments[0].id;
  h.alerts.length = 0;
  const ok = await h.ctx().updatePayment(id, { representativeId: 'r1', representativeName: 'مندوب', amount: 'abc', date: DAY, notes: '', method: 'cash' });
  await h.settle(80);
  assert.equal(ok, false, 'تعديل بنص غير مقروء اتقبل');
  assert.equal(h.ctx().data.payments[0].amount, 100, 'المبلغ المخزَّن اتغيّر');
  assert.match(h.alerts.join(' | '), /abc/, 'الرسالة ما سمّتش النص');
});

// صنف قديم سعره المخزَّن نص غامض («1,250») — ده اللي القارئ D لقاه في نسخة المحل الحقيقية
const legacyProduct = { id: 'p2', name: 'سماد ورقي', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: '1,250', salePrice: 150, minStock: 0, currentStock: 20, category: 'fertilizer', notes: '', createdAt: DAY, updatedAt: DAY };

await test('استلام لصنف سعره المخزَّن «1,250»: بيتحفظ، والسعر القديم يبقى مجهولًا مش صفرًا', async () => {
  const h = await mountAppProvider({ bundlePath, initialData: { ...initialData(), products: [legacyProduct] } });
  await h.settle(100);
  let ok;
  try {
    ok = await h.ctx().addStockReceipt({ supplierName: 'مورد', date: DAY, items: [{ productId: 'p2', productName: 'سماد ورقي', quantity: 5, unitCost: 100, total: 500, unit: 'عبوة' }], totalValue: 500, paidAmount: 0, notes: '', paymentMethod: 'cash' });
  } catch (e) {
    assert.fail('المسار رمى استثناء بدل ما يحفظ أو يرفض برسالة: ' + (e && e.message));
  }
  await h.settle(80);
  assert.equal(ok, true, 'استلام بصنف سعره المخزَّن نص اترفض: ' + h.alerts.join(' | '));
  assert.equal(h.ctx().data.stockReceipts.length, 1);
  const saved = h.ctx().data.stockReceipts[0].items[0];
  assert.equal(saved.unitCost, 100);
  assert.equal(saved.previousPurchasePrice, undefined, 'السعر القديم اتكتب ' + saved.previousPurchasePrice + ' بدل ما يبقى مجهولًا');
});

// ١٥ ديسمبر (قرار مقاس ومكتوب في `addRepresentativeReturn`): مرتجع بتكلفة مجهولة **بيتقبل بوسم
// ظاهر** (`costUnknown` + `unknownLines`/`unknownQuantity`) مع سؤال قبل الحفظ ورسالة بعده — مش
// رفض. البضاعة رجعت فعلاً، ورفضها بيسيب المخزون غلط. الاختبار كان لسه بيثبت القرار القديم (رفض)،
// فبقى يقيس القرار النافذ: السؤال بيسمّي الصنف، والمستند بيتحفظ موسوم، والرسالة بتقول الأثر.
await test('مرتجع مندوب بلا قيمة: لا يُحفظ حتى تُدخل يدويًا، والرفض يسمّي الصنف', async () => {
  const legacy2 = { ...legacyProduct, purchasePrice: 'غير محدد' };
  const h = await mountAppProvider({ bundlePath, initialData: { ...initialData(), products: [legacy2], stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p2', productName: 'سماد ورقي', quantity: 5, unitCost: 0 }], totalValue: 0, paidAmount: 0, date: DAY, notes: '', createdAt: DAY }] } });
  await h.settle(100);
  let ok;
  try {
    ok = await h.ctx().addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, items: [{ productId: 'p2', productName: 'سماد ورقي', quantity: 1, total: 0, unit: 'عبوة' }], totalValue: 0, paidAmount: 0, notes: '', type: 'cash' });
  } catch (e) {
    assert.fail('المسار رمى استثناء: ' + (e && e.message));
  }
  await h.settle(80);
  assert.equal(ok, false, 'مرتجع مندوب بلا قيمة اتحفظ (حكم المالك 2026-12-20): ' + h.alerts.join(' | '));
  const doc = h.ctx().data.representativeReturns[0];
  assert.equal(doc, undefined, 'مستند بلا قيمة اتسجل');
  assert.equal((h.ctx().data.representativeReturns || []).length, 0, 'مستند بلا قيمة في القائمة');
  const said = [...h.confirms, ...h.alerts].join(' | ');
  assert.match(said, /سماد ورقي/, 'السؤال/الرسالة ما سمّوش الصنف: ' + said);
  assert.match(h.alerts.join(' | '), /يدويًا/, 'الرفض لا يطلب القيمة اليدوية: ' + h.alerts.join(' | '));
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed === 0 ? 0 : 1);
