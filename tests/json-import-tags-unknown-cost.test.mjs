/**
 * استيراد ملف JSON: سطر بيع بلا `costAtSale` بيتوسم «تكلفة غير معروفة» — مش صفر صامت.
 * المقيس على 1.7.30: التصدير بقى ما يحملش التكلفة، والاستيراد بيسيبها صفر ⇒ «الربح المؤكد»
 * بيتغيّر لمحل بيستعيد من JSON بلا أي كلمة.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e && e.message ? e.message : e); failed++; }
};

const { db } = loadDbModule({ tag: 'jsonimport' });
db.initDatabase();

const payload = basePayload();
// PC-036: الفاتورة الأساسية تفضل جوا الملف عشان التحصيل يفضل مربوط.
payload.invoices = [...payload.invoices, {
  id: 'inv-j1', number: 'J-1', customerId: payload.customers[0].id, customerName: payload.customers[0].name,
  items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200 }],
  subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-12-01',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
}];
payload.returns = [];
const seeded = db.saveAllData(payload, { replaceAll: true });
assert.equal(seeded && seeded.success, true, 'التجهيز فشل');

const exported = db.exportJson({ mode: 'sanitized' });
test('٠) المنقّح فعلاً بلا costAtSale والكامل بيحملها (الشرط اللي بيخلّي المشكلة)', () => {
  assert.equal(exported.includes('costAtSale'), false, 'المنقّح لسه بيحمل التكلفة');
  assert.equal(db.exportJson().includes('costAtSale'), true, 'الكامل بلا تكلفة');
});

const res = db.importJson(exported, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
test('١) الاستيراد نجح', () => {
  assert.equal(res && res.success, true, 'الاستيراد فشل: ' + JSON.stringify(res && (res.message || res.error)));
});

test('٢) السطر المستورد موسوم «تكلفة غير معروفة»', () => {
  const data = db.loadAllData();
  const inv = (data.invoices || []).find((i) => i.id === 'inv-j1');
  assert.ok(inv, 'الفاتورة مش موجودة بعد الاستيراد');
  const line = (inv.items || [])[0];
  assert.ok(line, 'السطر مش موجود');
  assert.equal(line.costUnknown, true, 'السطر مش موسوم — ' + JSON.stringify(line));
});

test('٣) التحذير بيسمّي الملف والبديل (.agpbackup)', () => {
  const warnings = (res.warnings || []).join(' | ');
  assert.match(warnings, /agpbackup/, 'التحذير مش بيقول البديل: ' + warnings);
  assert.match(warnings, /غير معروفة/, 'التحذير مش بيقول إن التكلفة غير معروفة');
});

test('٤) التكلفة مش مقروءة كصفر: الحكم على السطر «غير معروف»', () => {
  const data = db.loadAllData();
  const inv = (data.invoices || []).find((i) => i.id === 'inv-j1');
  const line = (inv.items || [])[0];
  assert.notEqual(Number(line.costAtSale) > 0, true, 'التكلفة اتقرأت رقم معروف');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
