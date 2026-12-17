/**
 * HW33 — تدقيق الصنف: القيمة القديمة والجديدة في `details`، وسعر الشراء صفر بيتحفظ بتحذير مسمّى.
 *
 * المقيس قبل (1.7.16): سطر التدقيق في `addProduct`/`updateProduct` كان `details: product.name`
 * (والاسم أو المعرّف في التعديل) — الستة حقول اللي الفورم بيحفظها بتتبدل بلا قيمة قديمة ولا جديدة،
 * فسعر الصنف مالوش تاريخ في أي مكان: المالك مش يعرف مين غيّر السعر ولا من كام لكام.
 * وسعر شراء صفر صريح كان بيتحفظ **بصامت** بلا كلمة، والربح يبان أكبر من الحقيقة بلا سبب معروف.
 *
 * المقاس هنا **بيشغّل المتجر الحقيقي** (`AppProvider`): الحركة بتتنادى زي ما الشاشة بتناديها،
 * واللي بيتقرا هو الحمولة اللي اتبعتت للحفظ (`saveCalls`) — سطر التدقيق نفسه، مش نص المصدر.
 *
 * التشغيل: node tests/product-audit-old-new.test.mjs
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

const DAY = '2026-12-09';
let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const bundlePath = await buildAppContextBundle();

// القارئ العكسي (الحقل ⇒ {old,new}) محزَّم من المصدر نفسه: الحارس بيقرا السطر بالطريقة اللي
// أي سطح تاني هيقراه بيها، مش بـ`includes` على نص متوقَّع.
const auditOut = path.join(os.tmpdir(), `productaudit-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(process.cwd(), 'src/lib/productAudit.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: auditOut, logLevel: 'silent'
});
const { parseProductAuditDetails } = await import(auditOut);

const baseProduct = {
  id: 'p1', name: 'سماد ورقي', tradeName: '', activeIngredient: 'نيتروجين', concentration: '',
  company: 'شركة النيل', unit: 'عبوة', purchasePrice: 1250, salePrice: 1500, minStock: 3,
  currentStock: 10, category: 'fertilizer', notes: '', createdAt: DAY, updatedAt: DAY
};

function initialData(products = [baseProduct]) {
  return {
    customers: [], representatives: [], products: [...products], invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: DAY
  };
}

async function mount(products) {
  const m = await mountAppProvider({ bundlePath, initialData: initialData(products) });
  await m.settle(60);
  return m;
}

/** سطر التدقيق اللي اتبعت في آخر حفظ */
function lastAudit(m) {
  const payload = m.saveCalls[m.saveCalls.length - 1];
  assert.ok(payload, 'مفيش حفظ اتبعت');
  const logs = payload.auditLogs || [];
  assert.ok(logs.length > 0, 'الحفظ مشي بلا سطر تدقيق');
  return logs[0];
}

const ZERO = 'سعر شراء صفر — الربح هيبان أكبر من الحقيقة';
const warned = (m) => m.alerts.filter((a) => a.includes(ZERO));

console.log('\n=== HW33: تدقيق الصنف ===\n');

await test('تعديل سعر الشراء 1250 ← 1300 بيسجّل القيمتين في details', async () => {
  const m = await mount();
  const ok = await m.ctx().updateProduct('p1', { purchasePrice: 1300 });
  assert.equal(ok, true, 'التعديل اترفض');
  const audit = lastAudit(m);
  assert.equal(audit.action, 'update');
  assert.equal(audit.entity, 'product');
  assert.equal(audit.entityId, 'p1');
  assert.ok(audit.details.includes('{"old":1250,"new":1300}'), 'details مفيهاش القيمتين: ' + JSON.stringify(audit.details));
  const pairs = parseProductAuditDetails(audit.details);
  assert.deepEqual(pairs.purchasePrice, { old: 1250, new: 1300 });
});

await test('تعديل الستة حقول: كل واحد ليه old/new، والاسم القديم في مقدمة السطر', async () => {
  const m = await mount();
  const ok = await m.ctx().updateProduct('p1', {
    name: 'سماد سائل', activeIngredient: 'بوتاسيوم', company: 'شركة الدلتا',
    purchasePrice: 1400, salePrice: 1700, minStock: 6
  });
  assert.equal(ok, true, 'التعديل اترفض');
  const details = lastAudit(m).details;
  assert.ok(details.includes('الاسم: {"old":"سماد ورقي","new":"سماد سائل"}'), 'الاسم مش مسجّل: ' + details);
  assert.ok(details.includes('المادة الفعالة: {"old":"نيتروجين","new":"بوتاسيوم"}'), 'المادة الفعالة مش مسجّلة: ' + details);
  assert.ok(details.includes('الشركة: {"old":"شركة النيل","new":"شركة الدلتا"}'), 'الشركة مش مسجّلة: ' + details);
  assert.ok(details.includes('سعر الشراء: {"old":1250,"new":1400}'), 'سعر الشراء مش مسجّل: ' + details);
  assert.ok(details.includes('سعر البيع: {"old":1500,"new":1700}'), 'سعر البيع مش مسجّل: ' + details);
  assert.ok(details.includes('الحد الأدنى: {"old":3,"new":6}'), 'الحد الأدنى مش مسجّل: ' + details);
  assert.ok(details.startsWith('تعديل صنف «سماد ورقي»'), 'السطر لازم يبدأ بالاسم القديم: ' + details);
});

await test('ضابط: تعديل بلا أي تغيير ما بيدّعيش تغييراً — سطر بالاسم، مفيش old/new', async () => {
  const m = await mount();
  const ok = await m.ctx().updateProduct('p1', {
    name: 'سماد ورقي', activeIngredient: 'نيتروجين', company: 'شركة النيل',
    purchasePrice: 1250, salePrice: 1500, minStock: 3
  });
  assert.equal(ok, true, 'الحفظ اترفض');
  const details = lastAudit(m).details;
  assert.equal(details.includes('"old"'), false, 'سطر بيدّعي تغييراً مش موجود: ' + details);
});

await test('إنشاء صنف: details بتحمل بداية تاريخ السعر (old = null)', async () => {
  const m = await mount([]);
  const ok = await m.ctx().addProduct({
    name: 'مبيد جديد', tradeName: '', activeIngredient: '', concentration: '', company: '',
    unit: 'عبوة', purchasePrice: 200, salePrice: 260, minStock: 2, category: 'insecticide', notes: ''
  });
  assert.equal(ok, true, 'الإضافة اترفضت');
  const details = lastAudit(m).details;
  assert.ok(details.includes('سعر الشراء: {"old":null,"new":200}'), 'بداية تاريخ السعر مش مسجّلة: ' + details);
  assert.ok(details.includes('سعر البيع: {"old":null,"new":260}'), 'سعر البيع مش مسجّل: ' + details);
});

await test('سعر شراء صفر صريح عند الإنشاء: بيتحفظ + تحذير مسمّى', async () => {
  const m = await mount([]);
  const ok = await m.ctx().addProduct({
    name: 'عينة مجانية', tradeName: '', activeIngredient: '', concentration: '', company: '',
    unit: 'عبوة', purchasePrice: 0, salePrice: 50, minStock: 0, category: 'insecticide', notes: ''
  });
  assert.equal(ok, true, 'الصفر الصريح اترفض — المفروض يتقبل');
  await m.settle(40);
  const saved = m.ctx().data.products.find((p) => p.name === 'عينة مجانية');
  assert.equal(saved.purchasePrice, 0, 'الصفر ما اتحفظش: ' + JSON.stringify(saved.purchasePrice));
  assert.equal(warned(m).length, 1, 'التحذير المسمّى ما ظهرش. اللي ظهر: ' + JSON.stringify(m.alerts));
  assert.ok(warned(m)[0].includes('عينة مجانية'), 'التحذير مش بيسمّي الصنف: ' + warned(m)[0]);
  const details = lastAudit(m).details;
  assert.ok(details.includes('سعر الشراء: {"old":null,"new":0}'), 'الصفر مش مسجّل في التدقيق: ' + details);
});

await test('تعديل سعر الشراء لصفر: بيتحفظ + تحذير مسمّى، والقديم محفوظ في details', async () => {
  const m = await mount();
  const ok = await m.ctx().updateProduct('p1', { purchasePrice: 0 });
  assert.equal(ok, true, 'التعديل لصفر اترفض');
  await m.settle(40);
  const saved = m.ctx().data.products.find((p) => p.id === 'p1');
  assert.equal(saved.purchasePrice, 0, 'الصفر ما اتحفظش: ' + JSON.stringify(saved.purchasePrice));
  assert.equal(warned(m).length, 1, 'التحذير المسمّى ما ظهرش. اللي ظهر: ' + JSON.stringify(m.alerts));
  assert.ok(lastAudit(m).details.includes('سعر الشراء: {"old":1250,"new":0}'), 'القيمة القديمة ضاعت: ' + lastAudit(m).details);
});

await test('ضابط: تعديل الاسم وحده ما بيطلعش تحذير صفر', async () => {
  const m = await mount();
  const ok = await m.ctx().updateProduct('p1', { name: 'سماد ورقي ٢' });
  assert.equal(ok, true, 'التعديل اترفض');
  assert.equal(warned(m).length, 0, 'تحذير صفر على تعديل مش بيخص السعر: ' + JSON.stringify(m.alerts));
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
