/**
 * المرحلة 1 — رفض رقم الفاتورة المكرر: جملة ممكنة التنفيذ، وصف يمكن تمييزه، وزر لا يعبث.
 * كانت الجملة تطلب تغيير الرقم (حقل للقراءة فقط، ولا حقل رقم في شاشة الفاتورة الجديدة)،
 * وتعرض الرقم مرتين بلا تاريخ ولا مبلغ، ويظهر زر «إعادة المحاولة» لرفض لا ينجح بإعادته أبداً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) { try { fn(); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; } }
console.log('\n=== رفض الرقم المكرر ===\n');

const { db } = loadDbModule({ tag: 'wording' });
const p = basePayload();
p.invoices = [
  { ...p.invoices[0], number: 'INV-1', date: '2026-12-01', total: 30, subtotal: 30 },
  { ...p.invoices[0], id: 'i2', number: 'INV-1', date: '2026-12-08', total: 45, subtotal: 45, customerName: 'عميل آخر' }
];
// AG-P2-20 (ب): هذا الاختبار يخصّ **حفظ الشاشة العادي** (لا استعادة ولا استيراد): الرقم المكرر يُرفض
// بجملة ممكنة التنفيذ تسمّي كل صف بتاريخه ومبلغه. مسار الاستعادة يُقاس على قاعدته: كل صف يُكتب ورقمه
// يعود، والمتصادم وحده يأخذ أول رقم فائض (الحالة رفض.5 أدناه).
const res = db.saveAllData(p, {});

test('رفض.1 الرفض يحدث ويحمل retryable=false', () => {
  assert.equal(res.success, false, 'الحفظ مرّ برقمين متطابقين');
  assert.equal(res.retryable, false, 'الرفض ما زال يبدو قابلاً لإعادة المحاولة: ' + res.retryable);
});

test('رفض.2 الجملة لا تطلب تغيير الرقم، وتطلب الاتصال بالدعم', () => {
  const msg = String(res.error || '');
  assert.equal(/غيّر رقم/.test(msg), false, 'الجملة ما زالت تطلب تغيير رقم الفاتورة: ' + msg);
  assert.match(msg, /اتصل بالدعم/, 'لا خطوة ممكنة: ' + msg);
});

test('رفض.3 كل صف يُعرَّف بتاريخه ومبلغه ليُعرف أي فاتورة تُفتح', () => {
  const msg = String(res.error || '');
  assert.match(msg, /2026-12-01/, 'لا تاريخ للصف الأول: ' + msg);
  assert.match(msg, /2026-12-08/, 'لا تاريخ للصف الثاني: ' + msg);
  assert.match(msg, /30/, 'لا مبلغ للصف الأول: ' + msg);
  assert.match(msg, /45/, 'لا مبلغ للصف الثاني: ' + msg);
});

test('رفض.4 زر إعادة المحاولة يظهر للحالات العابرة فقط', () => {
  const layout = fs.readFileSync('src/components/Layout.tsx', 'utf8');
  assert.match(layout, /saveErrorRetryable &&/, 'الزر ما زال يظهر لكل فشل');
  const storage = fs.readFileSync('src/db/storage.ts', 'utf8');
  assert.match(storage, /saveErrorListener\(msg, res\.retryable !== false\)/, 'الرفض لا يُمرَّر كغير قابل للإعادة');
});

test('رفض.5 الاستعادة لا ترفض المكرر: كل صف يُكتب ورقمه يعود، والمتصادم وحده يأخذ رقماً غيره', () => {
  const restoreRes = db.saveAllData(p, { replaceAll: true });
  assert.equal(restoreRes.success, true, 'الاستعادة رفضت ملفاً فيه رقم مكرر: ' + (restoreRes.error || ''));
  const rows = db.loadAllData().invoices;
  assert.equal(rows.length, 2, 'الاستعادة لم تكتب الصفّين: ' + JSON.stringify(rows.map((r) => r.number)));
  const numbers = rows.map((r) => r.number);
  assert.equal(numbers.filter((n) => n === 'INV-1').length, 1, 'الصف الأول لم يبقَ على رقمه: ' + JSON.stringify(numbers));
  const corrections = restoreRes.invoiceNumberCorrections || [];
  assert.equal(corrections.length, 1, 'لم يُسمَّ الرقم الذي أُخذ: ' + JSON.stringify(corrections));
  assert.equal(corrections[0].had, 'INV-1');
  assert.equal(corrections[0].took, numbers.find((n) => n !== 'INV-1'), 'الرقم المعلن ليس الرقم المخزَّن');
  assert.ok(corrections[0].keptById, 'التقرير لم يسمِّ الصف الذي أبقى الرقم');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
