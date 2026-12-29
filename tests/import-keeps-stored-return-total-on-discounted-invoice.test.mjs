/**
 * الاستيراد ما يستبدلش إجمالي مرتجع مخزَّن صح برقم محسوب.
 *
 * المقيس على 1.7.26: فاتورة ٥×١٨٤٫٧٢ + ٣٢٫٧٥×١٥٥٫٩٩ = ٦٬٠٣٢٫٢٧ · خصم ١٥٣٫٧٦ · صافي ٥٬٨٧٨٫٥١.
 * مرتجع ٣٧٫٧٥ وحدة بسعر ١٥٥٫٩٩ ⇒ المخزَّن ٥٬٨٧٨٫٥١ (صافي الفاتورة). بعد تصدير←استيراد بقى
 * ٥٬٧٣٨٫٥٢ (فرق ١٣٩٫٩٩) مع تحذير «إجماليه المخزَّن مش مطابق لسطوره».
 * السبب: المقارنة على مجموع السطور **الإجمالي**، والاستبدال برقم محسوب تناسبياً.
 * القاعدة (المالك): الرقم المخزَّن الصالح ما يتكتبش فوقه رقم محسوب.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'discountedreturn' });
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

// PC-036 (١٤ ديسمبر): ملف الاستيراد لازم يكون متسق — تحصيل بيشاور على فاتورة مش جوه الملف
// بيترفض دلوقتي (وهو الصح). الفيكستشر كان بيستبدل الفواتير ويسيب تحصيل basePayload بيشاور
// على `i1` اللي خرج. بنشيل التحصيلات اللي فاتورتها مش في الملف — مش بنلمس اللي الحارس بيقيسه.
const dropDanglingCollections = (p) => {
  const ids = new Set((p.invoices || []).map((i) => String(i && i.id)));
  p.collections = (p.collections || []).filter((c) => !c || !c.invoiceId || ids.has(String(c.invoiceId)));
  return p;
};

const payload = dropDanglingCollections(basePayload());
payload.invoices = [{
  id: 'inv-d1', number: 'INV-D-1', customerId: payload.customers[0].id, customerName: payload.customers[0].name,
  items: [
    { productId: 'p1', productName: 'صنف', quantity: 5, unitPrice: 184.72, total: 923.60 },
    { productId: 'p2', productName: 'صنف ٢', quantity: 32.75, unitPrice: 155.99, total: 5108.67 }
  ],
  subtotal: 6032.27, discount: 153.76, total: 5878.51, notes: '', date: '2026-12-01',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
}];
payload.returns = [{
  id: 'ret-d1', invoiceId: 'inv-d1', customerId: payload.customers[0].id, customerName: payload.customers[0].name,
  items: [{ productId: 'p1', productName: 'صنف', quantity: 37.75, unitPrice: 155.99, total: 5888.62 }],
  total: 5878.51, totalCost: 0, refundAmount: 0, date: '2026-12-02', notes: '',
  createdAt: '2026-12-02T00:00:00.000Z'
}];
const seed = db.saveAllData(dropDanglingCollections(payload), { replaceAll: true });
assert.equal(seed && seed.success, true, 'التجهيز فشل: ' + JSON.stringify(seed && seed.error));

const exported = db.exportJson();
const imp = db.importJson(exported, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
assert.equal(imp && imp.success, true, 'الاستيراد فشل: ' + JSON.stringify(imp && imp.error));

test('١) إجمالي المرتجع بعد تصدير←استيراد = المخزَّن بالحرف (٥٬٨٧٨٫٥١)', () => {
  const after = db.loadAllData();
  const r = after.returns.find((x) => x.id === 'ret-d1');
  assert.ok(r, 'المرتجع اختفى بعد الاستيراد');
  assert.equal(Number(r.total), 5878.51, 'الإجمالي اتغيّر لـ' + Number(r.total));
});

test('٢) وصفر تحذيرات «إجماليه مش مطابق لسطوره»', () => {
  const said = (imp.warnings || []).filter((w) => /مرتجع إجماليه المخزَّن مش مطابق/.test(String(w)));
  assert.deepEqual(said, [], 'الاستيراد لسه بيعتبره تالفاً: ' + JSON.stringify(said));
});

test('٣) وضابط: مرتجع تالف فعلاً (بلا خصم) لسه بيتصلّح ويتحذّر', () => {
  const p2 = dropDanglingCollections(basePayload());
  p2.invoices = [{ ...payload.invoices[0], discount: 0, subtotal: 6032.27, total: 6032.27 }];
  p2.returns = [{ ...payload.returns[0], total: 9999.99 }];
  db.saveAllData(dropDanglingCollections(p2), { replaceAll: true });
  const out = db.exportJson();
  const res = db.importJson(out, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  const said = (res.warnings || []).filter((w) => /مرتجع إجماليه المخزَّن مش مطابق/.test(String(w)));
  assert.equal(said.length, 1, 'المرتجع التالف ما اتحذّرش: ' + JSON.stringify(res.warnings));
  const r = db.loadAllData().returns.find((x) => x.id === 'ret-d1');
  assert.equal(Number(r.total), 5888.62, 'التالف ما اشتقّش من سطوره: ' + Number(r.total));
});

// ١٢ ديسمبر: حالتان حقيقيتان من محاكاة المالك على 1.7.26 (جولة البذرة ٣٣، ٢ من ١٠٢ مرتجع) —
// الاتنين على فواتير عليها خصم، والاستيراد كان يعتبرهم «تالف» ويستبدل الإجمالي برقم مشتق.
// `0ca66c30`: المخزَّن ١٬٥٥٧٫٤٥ ← بقى ١٬٧١٧٫٣٨ (زاد ١٥٩٫٩٣).
// `6f9dc9e4`: المخزَّن ٢٥١٫٤٦ ← بقى ٢٤٤٫٠١ (قل ٧٫٤٥).
const realCases = [
  { tag: '0ca66c30', stored: 1557.45, lineUnit: 171.738, qty: 10, gross: 1717.38, discount: 400, subtotal: 3434.76, total: 3034.76 },
  { tag: '6f9dc9e4', stored: 251.46, lineUnit: 24.401, qty: 10, gross: 244.01, discount: 30, subtotal: 244.01, total: 214.01 }
];

for (const c of realCases) {
  test(`٤/٥) الحالة الحقيقية ${c.tag}: المخزَّن ${c.stored} يفضل زي ما هو بعد تصدير←استيراد (صفر تحذيرات)`, () => {
    const p3 = dropDanglingCollections(basePayload());
    p3.invoices = [{
      id: 'inv-' + c.tag, number: 'INV-' + c.tag, customerId: p3.customers[0].id, customerName: p3.customers[0].name,
      items: [{ productId: 'p1', productName: 'صنف', quantity: c.qty * 2, unitPrice: c.lineUnit, total: Math.round(c.subtotal * 100) / 100 }],
      subtotal: c.subtotal, discount: c.discount, total: c.total, notes: '', date: '2026-12-01',
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
    }];
    p3.returns = [{
      id: 'ret-' + c.tag, invoiceId: 'inv-' + c.tag, customerId: p3.customers[0].id, customerName: p3.customers[0].name,
      items: [{ productId: 'p1', productName: 'صنف', quantity: c.qty, unitPrice: c.lineUnit, total: c.gross }],
      total: c.stored, totalCost: 0, refundAmount: 0, date: '2026-12-02', notes: '',
      createdAt: '2026-12-02T00:00:00.000Z'
    }];
    const seed3 = db.saveAllData(dropDanglingCollections(p3), { replaceAll: true });
    assert.equal(seed3 && seed3.success, true, 'التجهيز فشل: ' + JSON.stringify(seed3 && seed3.error));
    const before = db.loadAllData().returns.find((x) => x.id === 'ret-' + c.tag);
    assert.equal(Number(before && before.total), c.stored, 'القيمة ما اتخزنتش صح قبل التصدير: ' + Number(before && before.total));
    const res3 = db.importJson(db.exportJson(), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
    assert.equal(res3 && res3.success, true, 'الاستيراد فشل: ' + JSON.stringify(res3 && res3.error));
    const after3 = db.loadAllData().returns.find((x) => x.id === 'ret-' + c.tag);
    assert.ok(after3, 'المرتجع اختفى بعد الاستيراد');
    assert.equal(Number(after3.total), c.stored, 'الإجمالي اتغيّر من ' + c.stored + ' لـ' + Number(after3.total));
    const said3 = (res3.warnings || []).filter((w) => /مرتجع إجماليه المخزَّن مش مطابق/.test(String(w)));
    assert.deepEqual(said3, [], 'الاستيراد لسه بيعتبره تالفاً: ' + JSON.stringify(said3));
  });
}

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
