/**
 * م6-أ · تعديل فاتورة قائمة: الرقم صح ومش مفهوم.
 *
 * المقيس على الشجرة قبل: تكلفة السطر بتتقرا من `costAtSale` (١٠٠). فاتورة ٣@١٢٠ ⇒ تكلفة ٣٠٠
 * وربح ٦٠. بعد التعديل لـ٥@٩٠ ⇒ تكلفة ٥٠٠ وربح **-٥٠**. وسطر التدقيق: «1 | تعديل بيانات الفاتورة
 * (360 ← 450)» — مفيش كلمة عن أساس التكلفة ولا عن الوحدات.
 *
 * م6-أ بيتقفل بالاختيار (أ) من ملف الحلول: **تجميد التكلفة (السلوك الحالي) + تفسير مكتوب** —
 * مابيغيّرش رقم، ومابيحتاجش قرار المالك (ده م6-ب).
 *
 * القياس هنا: الحساب قبل وبعد التعديل (نفس الأرقام المقيسة)، وسطر التدقيق بوصفه الجديد.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const OLD = '2026-11-02T09:15:00.000Z';
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const invoice = (qty, price) => ({
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: qty, unitPrice: price, total: qty * price, costAtSale: 100 }],
  subtotal: qty * price, discount: 0, total: qty * price, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD
});

const { db } = loadDbModule({ tag: 'm6a' });

test('التجهيز: فاتورة ٣@١٢٠ بتتكلفة محفوظة ١٠٠', () => {
  const res = db.saveAllData({ ...basePayload(), invoices: [invoice(3, 120)] }, { replaceAll: true });
  assert.equal(res && res.success, true, JSON.stringify(res && res.error));
  const d = db.loadAllData();
  const line = d.invoices[0].items[0];
  assert.equal(line.quantity, 3);
  assert.equal(line.unitPrice, 120);
  assert.equal(line.costAtSale, 100, 'التكلفة المحفوظة اتغيّرت');
});

test('تعديل لـ٥@٩٠: التكلفة المحفوظة تفضل ١٠٠/وحدة (تجميد)', () => {
  const before = db.loadAllData();
  const edited = { ...invoice(5, 90), createdAt: before.invoices[0].createdAt };
  const res = db.saveAllData({ ...before, invoices: [edited] }, { replaceAll: true });
  assert.equal(res && res.success, true, JSON.stringify(res && res.error));
  const line = db.loadAllData().invoices[0].items[0];
  assert.equal(line.costAtSale, 100, 'التكلفة اتغيّرت بتعديل الكمية — ده م6-ب مش م6-أ');
  assert.equal(line.quantity, 5);
  assert.equal(line.unitPrice, 90);
});

test('سطر التدقيق بيقول أساس التكلفة والوحدات', () => {
  const before = db.loadAllData();
  const edited = { ...invoice(7, 90), createdAt: before.invoices[0].createdAt };
  const res = db.saveAllData(
    { ...before, invoices: [edited], __audit: { action: 'update', entity: 'invoice', entityId: 'i1', kind: 'invoice-items', number: 'INV-1', from: Number(before.invoices[0].total) } },
    { replaceAll: true }
  );
  assert.equal(res && res.success, true, JSON.stringify(res && res.error));
  const row = res.auditRow;
  assert.ok(row && row.details, 'مفيش سطر تدقيق');
  assert.ok(row.details.includes('التكلفة محسوبة بسعر وقت البيع'), 'السطر مش بيقول أساس التكلفة: ' + row.details);
  assert.ok(/الوحدات\s+\S+\s+←\s+\S+/.test(row.details), 'السطر مش بيقول الوحدات: ' + row.details);
  assert.ok(row.details.includes('INV-1'), 'السطر مش بيسمّي الفاتورة: ' + row.details);
});

test('السطر مفيهوش وصف فاضي', () => {
  const last = db.loadAllData().auditLogs[0];
  assert.ok(last && String(last.details || '').trim().length > 10, 'سطر التدقيق بوصف فاضي');
});

console.log(`النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed === 0 ? 0 : 1);
