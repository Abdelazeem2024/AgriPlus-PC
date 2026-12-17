/**
 * م11 · حذف شيء تعتمد عليه أشياء — طبقة البيانات.
 *
 * الشرط المرجعي (PHASE4-ACCEPTANCE-CRITERIA، سطر ٢٣١):
 *  (١) حذف صنف ليه تاريخ مايعدّيش، والرسالة بتسمّي العدد مش النوع بس.
 *  (٢) لو عدّى لأي سبب: مايفضلش سطر يتيم، وسطر تدقيق موجود بوصف (مش صفر صف، ومش details فاضي).
 *  (٣) صنف جديد بلا تاريخ بيتشال في ضغطة (الحارس الواسع بيكسر الشغل اليومي).
 *  (٤) البوابة الحجمية مش الحارس الوحيد.
 *
 * القياس قبل الإصلاح على نفس الشكل: ٤ حالات بتعدّي بسطر يتيم وصفر سطر تدقيق.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const OLD = '2026-11-02T09:15:00.000Z';
const REPLACE = ['customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers', 'openingInventoryDocs'];
const product = (id, name) => ({ id, name, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD });
const line = (productId) => ({ productId, productName: productId, quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 });

const { db } = loadDbModule({ tag: 'm11' });
let pass = 0, fail = 0;
const results = [];
function check(name, fn) {
  try { fn(); pass += 1; results.push('  ✓ ' + name); }
  catch (e) { fail += 1; results.push('  ✗ ' + name + ' — ' + (e && e.message ? e.message : e)); }
}

/** تجهيز: استعادة كاملة لحمولة معروفة — المسار المستثنى، فمايتأثرش بالحارس. */
function seed(payload) {
  const res = db.saveAllData({ ...payload, __replaceTables: REPLACE }, { replaceAll: true, fullRestore: true });
  assert.equal(res && res.success, true, 'تجهيز الحالة فشل: ' + JSON.stringify(res).slice(0, 200));
}

function attempt(payload, id, table, opts = {}) {
  const next = { ...payload, __replaceTables: REPLACE };
  next[table] = (payload[table] || []).filter((r) => r.id !== id);
  const res = db.saveAllData(next, { replaceAll: true, ...opts });
  const h = db.initDatabase();
  const orphans = Number(h.prepare(`SELECT COUNT(*) AS n FROM invoices i, json_each(i.items_json) je
    WHERE json_extract(je.value,'$.productId') NOT IN (SELECT id FROM products)`).get()?.n || 0)
    + Number(h.prepare(`SELECT COUNT(*) AS n FROM invoices i
    WHERE i.customer_id NOT IN (SELECT id FROM customers) AND i.customer_id <> ''`).get()?.n || 0);
  // audit_logs جدول إضافي مش بيتستبدل في الحفظ العادي، فبيتراكم — العدّ بيتحسب على الصف نفسه.
  const audit = h.prepare("SELECT action, entity, entity_id, details FROM audit_logs WHERE action = 'delete' AND entity_id = ?").all(String(id));
  return { res, orphans, audit };
}

const refCase = (label, build, dropId, table, expectCounts) => {
  const payload = build(basePayload());
  seed(payload);
  const { res, orphans, audit } = attempt(payload, dropId, table);
  check(label + ' — اترفض', () => assert.equal(res && res.success, false, 'الحذف عدّى: ' + JSON.stringify(res).slice(0, 160)));
  check(label + ' — الرسالة سمّت العدد', () => {
    const msg = String(res && res.error || '');
    for (const part of expectCounts) assert.ok(msg.includes(part), 'الرسالة مافيهاش «' + part + '»: ' + msg.slice(0, 200));
  });
  check(label + ' — صفر سطر يتيم', () => assert.equal(orphans, 0, 'فيه ' + orphans + ' سطر يتيم بعد الرفض'));
  check(label + ' — صفر سطر تدقيق (مافيش كتابة)', () => assert.equal(audit.length, 0, 'اتكتب تدقيق لحفظ اترفض'));
};

refCase('١ صنف في فاتورة', (b) => b, 'p1', 'products', ['١ فاتورة']);
refCase('٢ صنف في توريد', (b) => ({ ...b, stockReceipts: [{ id: 'sr1', supplierName: 'مورد', date: '2026-11-02', items: [line('p1')], total: 150, notes: '', createdAt: OLD, updatedAt: OLD }] }), 'p1', 'products', ['١ توريد مخزون']);
refCase('٣ صنف في مرتجع مندوب', (b) => ({ ...b, representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-02', items: [line('p1')], total: 150, notes: '', createdAt: OLD, updatedAt: OLD }] }), 'p1', 'products', ['١ مرتجع مندوب']);
refCase('٤ صنف في بضاعة أول المدة', (b) => ({ ...b, openingInventoryDocs: [{ id: 'od1', docNumber: 'OP-1', openingDate: '2026-11-01', status: 'approved', items: [line('p1')], itemCount: 1, totalQuantity: 1, totalValuedAmount: 150, createdAt: OLD, updatedAt: OLD }] }), 'p1', 'products', ['١ مستند أول المدة']);
// ٦ — تعديل موقَّع (حكم القارئ، ١١ ديسمبر): الرصيد الافتتاحي **مش** سبب رفض. كان الحارس بيعدّه
//     مرجعاً، فعميل اتكتب له رصيد غلط ما كانش ينفع يتشال أبداً، والرسالة كانت بتقول «بيسيب سطوراً
//     بتشاور على شيء مش موجود» ومفيش سطر سايب أصلاً. الحالة بقت: بيتشال، والرصيد بيتشال معاه،
//     وسطر التدقيق بيقول الرصيد اللي كان عليه.
{
  const payload = basePayload();
  payload.customers = [{ ...payload.customers[0], openingBalance: 500 }];
  payload.invoices = []; payload.collections = []; payload.returns = [];
  seed(payload);
  const { res, audit } = attempt(payload, 'c1', 'customers');
  check('٦ عميل برصيد افتتاحي — عدّى (الرصيد مش مرجع)', () => assert.equal(res && res.success, true, 'اترفض: ' + String((res && res.error) || '').slice(0, 160)));
  check('٦ سطر التدقيق بيقول الرصيد اللي كان عليه', () => {
    assert.equal(audit.length, 1, 'عدد سطور التدقيق ' + audit.length);
    assert.ok(String(audit[0].details || '').includes('حذف عميل'), 'الوصف: ' + JSON.stringify(audit[0]));
  });
}
refCase('٧ داتا قديمة ٦ أصناف (مرتبط)', (b) => ({
  ...b,
  products: [product('p1', 'أ'), product('p2', 'ب'), product('p3', 'ج'), product('p4', 'د'), product('p5', 'هـ'), product('p6', 'و')],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع تجريبي', items: [line('p6')], subtotal: 150, discount: 0, total: 150, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD }],
  stockMovements: [], inventoryLayers: []
}), 'p6', 'products', ['١ فاتورة']);

// ٥ — صنف جديد بلا تاريخ: لازم يعدّي، وبسطر تدقيق بوصف.
{
  const payload = { ...basePayload(), products: [...basePayload().products, product('p2', 'صنف جديد')] };
  seed(payload);
  const { res, orphans, audit } = attempt(payload, 'p2', 'products');
  const why = (r) => String((r && r.error) || JSON.stringify(r || {})).slice(0, 200);
  check('٥ صنف جديد بلا تاريخ — عدّى', () => assert.equal(res && res.success, true, 'اترفض: ' + why(res)));
  check('٥ صنف جديد — صفر سطر يتيم', () => assert.equal(orphans, 0));
  check('٥ صنف جديد — سطر تدقيق بوصف', () => {
    assert.equal(audit.length, 1, 'عدد سطور التدقيق ' + audit.length);
    assert.ok(String(audit[0].details || '').includes('حذف صنف'), 'الوصف فاضي أو مش بوصف: ' + JSON.stringify(audit[0]));
    assert.equal(String(audit[0].entity_id), 'p2');
  });
}

// ٨ — استعادة كاملة فيها سطر يتيم: بتعدّي (الملف هو الحقيقة) وبسطر تدقيق بوصف.
{
  const payload = basePayload();
  seed(payload);
  const { res, audit } = attempt(payload, 'p1', 'products', { fullRestore: true });
  const why8 = (r) => String((r && r.error) || JSON.stringify(r || {})).slice(0, 200);
  check('٨ استعادة كاملة — عدّت (الاستثناء)', () => assert.equal(res && res.success, true, 'اترفضت: ' + why8(res)));
  check('٨ استعادة كاملة — سطر تدقيق بوصف', () => {
    assert.equal(audit.length, 1, 'عدد سطور التدقيق ' + audit.length);
    assert.ok(String(audit[0].details || '').includes('حذف صنف'), 'الوصف مش بوصف: ' + JSON.stringify(audit[0]));
  });
}

// ٩ — الرصيد الافتتاحي مش سبب رفض (حكم القارئ، ١١ ديسمبر): ما بيسيبش سطراً بيشاور على عميل
//     مش موجود، فبيتشال مع العميل. قبل التعديل كان بيتحسب مرجع والحالة دي كانت مرفوضة.
{
  const payload = basePayload();
  payload.customers = [{ ...payload.customers[0], openingBalance: 1.5 }];
  payload.invoices = []; payload.collections = []; payload.returns = [];
  seed(payload);
  const { res } = attempt(payload, 'c1', 'customers');
  check('٩ عميل برصيد ١٫٥ بلا مستندات — عدّى', () => assert.equal(res && res.success, true, 'اترفض: ' + String((res && res.error) || '').slice(0, 120)));
}

// ١٠ — مندوب عليه دفعة: الحارس بيمنعه (كان بيعدّي ويسيب الدفعة معلّقة على مندوب مش موجود).
{
  const payload = basePayload();
  payload.representatives = [{ id: 'rep1', name: 'مندوب', phone: '', region: '', notes: '', createdAt: OLD, updatedAt: OLD }];
  payload.payments = [{ id: 'pay1', representativeId: 'rep1', representativeName: 'مندوب', amount: 500, stockReceiptId: '', date: '2026-11-02', notes: '', createdAt: OLD }];
  payload.stockReceipts = []; payload.representativeReturns = [];
  seed(payload);
  const { res } = attempt(payload, 'rep1', 'representatives');
  check('١٠ مندوب عليه دفعة — اترفض', () => assert.equal(res && res.success, false, 'عدّى!'));
  check('١٠ الرسالة بتسمّي الدفعة', () => {
    const msg = String((res && res.error) || '');
    assert.ok(msg.includes('المندوب') && msg.includes('دفعة'), 'الرسالة: ' + msg.slice(0, 160));
  });
}

// ١٠-ب — نفس الفحص على توريد مخزون (شرط القبول في §١٣-ج بيسمّي التلاتة).
{
  const payload = basePayload();
  payload.representatives = [{ id: 'rep3', name: 'مندوب', phone: '', region: '', notes: '', createdAt: OLD, updatedAt: OLD }];
  payload.stockReceipts = [{ id: 'sr9', representativeId: 'rep3', representativeName: 'مندوب', date: '2026-11-02', items: [line('p1')], total: 150, notes: '', createdAt: OLD }];
  payload.payments = []; payload.representativeReturns = [];
  seed(payload);
  const { res } = attempt(payload, 'rep3', 'representatives');
  check('١٠-ب مندوب عليه توريد — اترفض', () => assert.equal(res && res.success, false, 'عدّى!'));
  check('١٠-ب الرسالة بتسمّي التوريد', () => {
    const msg = String((res && res.error) || '');
    assert.ok(msg.includes('المندوب') && msg.includes('توريد مخزون'), 'الرسالة: ' + msg.slice(0, 160));
  });
}

// ١١ — مندوب بلا حركات: بيتشال بسطر تدقيق بوصف.
{
  const payload = basePayload();
  payload.representatives = [{ id: 'rep2', name: 'مندوب جديد', phone: '', region: '', notes: '', createdAt: OLD, updatedAt: OLD }];
  payload.payments = []; payload.stockReceipts = []; payload.representativeReturns = [];
  seed(payload);
  const { res, audit } = attempt(payload, 'rep2', 'representatives');
  check('١١ مندوب بلا حركات — عدّى', () => assert.equal(res && res.success, true, 'اترفض: ' + String((res && res.error) || '').slice(0, 120)));
  check('١١ مندوب بلا حركات — سطر تدقيق بوصف', () => {
    assert.equal(audit.length, 1, 'عدد سطور التدقيق ' + audit.length);
    assert.ok(String(audit[0].details || '').includes('حذف مندوب'), 'الوصف: ' + JSON.stringify(audit[0]));
  });
}

console.log(results.join('\n'));
console.log(`النتيجة: ${pass} ناجحة، ${fail} فاشلة`);
process.exit(fail === 0 ? 0 : 1);
