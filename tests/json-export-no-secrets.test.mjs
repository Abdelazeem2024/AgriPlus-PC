/**
 * ملف التصدير JSON ما بيحملش أسرار: هاش كلمة سر الأرباح، ولا تكلفة الشراء لكل بند بيع.
 * المقيس على 1.7.30 (قارئ H): التصدير كان بيطلع `settingsPasswordHash` و`costAtSale`،
 * والبرنامج نفسه بيعتبرهم سرّ (الاستيراد بيشيلهم) — فقفل الأرباح بيتلغي بملف واحد.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'exportsecrets' });
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const payload = basePayload();
payload.invoices = [{
  id: 'inv-x1', number: 'INV-X-1', customerId: payload.customers[0].id, customerName: payload.customers[0].name,
  items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60 }],
  subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-12-01',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
}];
// كلمة سر أرباح مخصوصة عشان الهاش يبقى موجود فعلاً في القاعدة (وإلا الاختبار بيقيس الغياب بالغلط).
payload.settings = { ...(payload.settings || {}), profitPassword: '4321' };
const seed = db.saveAllData(payload, { replaceAll: true });
assert.equal(seed && seed.success, true, 'التجهيز فشل: ' + JSON.stringify(seed && seed.error));

const exported = db.exportJson({ mode: 'sanitized' });

test('١) التصدير ما فيهوش تكلفة الشراء (costAtSale)', () => {
  assert.equal(exported.includes('costAtSale'), false, 'الملف فيه costAtSale');
});

test('٢) التصدير ما فيهوش كلمة السر بنصّها — والهاش موجود زي ما حارس comprehensive بيفرض', () => {
  const raw = JSON.parse(exported);
  assert.equal(String(raw.settings?.profitPassword || ''), '', 'الملف فيه كلمة السر بنصّها');
  assert.equal(exported.includes('4321'), false, 'الملف فيه كلمة السر 4321 نصاً');
  // ١٥ ديسمبر (حسم المشرف): **التصدير العادي بلا أسرار** — لا كلمة سر ولا هاش. الحارس القديم
  // كان بيفرض وجود الهاش، وده كان بيسلّم قفل المحل لأي حد بياخد ملف JSON.
  assert.equal(String(raw.settings?.settingsPasswordHash || ''), '', 'الملف فيه هاش كلمة السر — الأسرار ما تتصدّرش');
  assert.equal(String(exported).includes('scrypt:'), false, 'الملف فيه تجزئة scrypt');
});

test('٣) ضابط: القاعدة نفسها لسه محتفظة بالتكلفة (التصدير مش بيلمس البيانات)', () => {
  const after = db.loadAllData();
  const inv = after.invoices.find((i) => i.id === 'inv-x1');
  assert.ok(inv, 'الفاتورة اختفت');
  assert.equal(Number(inv.items[0].costAtSale), 60, 'التكلفة اتغيرت في القاعدة: ' + inv.items[0].costAtSale);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
