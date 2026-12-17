/**
 * tip25-ج / A — حارس حذف الاستلام (حكم المالك، 10 ديسمبر).
 *
 * الحارس القديم كان حارس عدّ: يرفض إذا كان الرصيد أقل من الكمية المطلوب خصمها. Reader C أثبت
 * أنه يمرّر C3: الرصيد المعدود 10 والطبقات 0 — الحذف ينزل بالرصيد إلى 0 طبقات وقيمة 0.00،
 * ولا شيء يسمّي ما حدث.
 *
 * الحكم النهائي:
 *  REFUSE إذا (i) طبقة الاستلام نفسها > 0 وأقل من كميته، أو (ii) رصيد الصنف المعدود ≠ مجموع
 *         طبقاته (بالاسم والعدد والفرق).
 *  ALLOW غير ذلك، ويسمّي أثره على الوحدات المباعة: كم وحدة، وكم تكلفتها المسجّلة الآن بعيدة عن
 *         تكلفة الدفعات الباقية (أو «غير معروف»).
 * الحارس يقرأ طبقة الاستلام من نفس مصدر التقييم (inventoryLayers)، ولا يستعمل currentStock كوكيل.
 *
 * أربعة مشاهد، على مسار AppProvider الحقيقي، بالنصوص كما تظهر للمحل.
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== tip25-ج/أ: حارس حذف الاستلام ===\n');

const bundlePath = await buildAppContextBundle();
const DAY = '2026-12-09';

const product = (stock) => ({ id: 'p1', name: 'سكر', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: stock, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY });
const layer = (id, qty, cost, receiptId, seq) => ({ id, productId: 'p1', quantity: qty, unitCost: cost, receiptId, date: DAY, seq, createdAt: DAY });
const receipt = (qty, cost) => ({ id: 'r1', representativeId: 'rep1', representativeName: 'مندوب', date: DAY, createdAt: DAY, notes: '', paidAmount: 0, totalValue: qty * cost, items: [{ productId: 'p1', productName: 'سكر', quantity: qty, unitCost: cost }] });

function shop({ stock, layers }) {
  return {
    customers: [], representatives: [{ id: 'rep1', name: 'مندوب', phone: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY }],
    products: [product(stock)], invoices: [], collections: [], returns: [],
    stockReceipts: [receipt(10, 100)], inventoryLayers: layers,
    representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
  };
}

async function del(data, options = { silent: false }) {
  const h = await mountAppProvider({ bundlePath, initialData: data });
  await h.settle(120);
  const ok = await h.ctx().deleteStockReceipt('r1', options);
  await h.settle(100);
  return { h, ok, alerts: h.alerts.join(' | '), confirms: h.confirms.join(' | '), stock: h.ctx().data.products[0]?.currentStock, layers: (h.ctx().data.inventoryLayers || []).length, receipts: (h.ctx().data.stockReceipts || []).length, audit: (h.ctx().data.auditLogs || []) };
}

await test('A.1 طبقة الاستلام كاملة (10 من 10): يُسمح، والرصيد والطبقات ينزلان معاً', async () => {
  const r = await del(shop({ stock: 10, layers: [layer('a', 10, 100, 'r1', 1)] }));
  assert.equal(r.ok, true, 'حذف نظيف اترفض: ' + r.alerts);
  assert.equal(r.stock, 0, 'الرصيد ما نزلش');
  assert.equal(r.layers, 0, 'الطبقات ما نزلتش');
  assert.equal(r.receipts, 0, 'الاستلام ما اتحذفش');
});

await test('A.2 C3 — طبقة الاستلام صفر والرصيد المعدود 10: يُرفض بالاسم والعدد والفرق', async () => {
  const r = await del(shop({ stock: 10, layers: [] }));
  assert.equal(r.ok, false, 'C3 اتحذف — ده بالظبط اللي الحارس موجود عشانه');
  assert.match(r.alerts, /الرصيد المعدود 10/, 'الرسالة مش بتقول الرصيد المعدود: ' + r.alerts);
  assert.match(r.alerts, /مجموع طبقاته 0/, 'الرسالة مش بتقول مجموع الطبقات: ' + r.alerts);
  assert.match(r.alerts, /الفرق 10/, 'الرسالة مش بتقول الفرق: ' + r.alerts);
  assert.equal(r.stock, 10, 'الرصيد اتغيّر رغم الرفض');
  assert.equal(r.receipts, 1, 'الاستلام اتحذف رغم الرفض');
});

await test('A.3 (i) طبقة الاستلام 3 من 10 مع طبقة أخرى: يُرفض لأن النقص سيأكل دفعة بسعر آخر', async () => {
  const r = await del(shop({ stock: 13, layers: [layer('a', 3, 100, 'r1', 1), layer('b', 10, 200, 'r0', 2)] }));
  assert.equal(r.ok, false, 'الحذف الجزئي اتم — النقص هياخد من دفعة تانية');
  assert.match(r.alerts, /بقي من طبقة هذا الاستلام 3 من 10/, 'الرسالة مش بتسمّي الباقي من طبقة الاستلام: ' + r.alerts);
  assert.match(r.alerts, /دفعة أخرى بسعر آخر/, 'الرسالة مش بتقول السبب: ' + r.alerts);
  assert.equal(r.receipts, 1, 'الاستلام اتحذف رغم الرفض');
});

await test('A.4 E1 — طبقة الاستلام صفر وطبقة أخرى 10 والرصيد 10: يُسمح، وجملة التأثير مكتوبة في التأكيد والسجل', async () => {
  const r = await del(shop({ stock: 10, layers: [layer('b', 10, 200, 'r0', 1)] }));
  assert.equal(r.ok, true, 'E1 اترفض: ' + r.alerts);
  assert.match(r.confirms, /١٠ وحدات سبق بيعها/, 'جملة التأكيد مش بتقول عدد الوحدات المباعة: ' + r.confirms);
  // بند 5 (حكم المالك 23:54): كل مبلغ في الحوار بمنسّق الفلوس — منزلتين وعملة
  assert.match(r.confirms, /تكلفتها المسجّلة 1,000\.00 ج\.م/, 'جملة التأكيد مش بتقول التكلفة المسجّلة: ' + r.confirms);
  assert.match(r.confirms, /الفرق/, 'جملة التأكيد مش بتقول الفرق: ' + r.confirms);
  const auditText = (r.audit || []).map((a) => String(a.details || '')).join(' | ');
  assert.match(auditText, /أثر الحذف على الوحدات المباعة/, 'سطر التدقيق مش بيحمل أثر الحذف: ' + auditText);
  assert.match(auditText, /١٠ وحدات سبق بيعها/, 'سطر التدقيق مش بيسمّي الوحدات المباعة: ' + auditText);
});

await test('A.5 المسار الصامت (silent) يترك الأثر نفسه في سجل التدقيق ولا يمرّ بلا كلام', async () => {
  const r = await del(shop({ stock: 10, layers: [layer('b', 10, 200, 'r0', 1)] }), { silent: true });
  assert.equal(r.ok, true, 'الحذف الصامت اترفض: ' + r.alerts);
  const auditText = (r.audit || []).map((a) => String(a.details || '')).join(' | ');
  assert.match(auditText, /أثر الحذف على الوحدات المباعة/, 'المسار الصامت ما كتبش أثراً: ' + auditText);
  assert.match(auditText, /١٠ وحدات سبق بيعها/, 'المسار الصامت ما سمّاش الوحدات: ' + auditText);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
