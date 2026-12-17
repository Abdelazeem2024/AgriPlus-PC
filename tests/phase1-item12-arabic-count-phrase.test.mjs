/**
 * المرحلة 1 — البند 12: صياغة العدد في رسائل الرفض
 *
 * «2 صفاً يحتاج تصحيحاً» خطأ؛ العربيّة تريد المثنى «صفّان يحتاجان»، و3-10 جمعاً «3 صفوف تحتاج»،
 * و11+ مفرداً منصوباً «11 صفاً يحتاج». الرسالة يقرأها صاحب المحل، لا سجل تقني.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 12: صياغة العدد في رسالة الرفض ===\n');
const { db } = loadDbModule({ tag: 'countphrase' });
const seed = basePayload();
db.saveAllData(seed, { replaceAll: true });
const clean = (d) => { const p = JSON.parse(JSON.stringify(d)); delete p.damagedJsonCells; delete p.damagedInvoiceIds; return p; };

function refuseWith(count) {
  const payload = clean(db.loadAllData());
  for (let i = 0; i < count; i++) {
    payload.invoices.push({ ...payload.invoices[0], id: 'bad-' + i, number: 'INV-BAD-' + i, createdAt: '' });
  }
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'الحفظ نجح رغم صفوف بلا تاريخ');
  return String(res.error || '');
}

test('12ح1) صفّان: المثنى لا «2 صفاً»', () => {
  const msg = refuseWith(2);
  assert.match(msg, /صفّان يحتاجان تصحيحاً/, 'صياغة المثنى خاطئة: ' + msg);
  assert.ok(!/2 صفاً/.test(msg), 'ما زالت صيغة «2 صفاً»: ' + msg);
});

test('12ح2) ثلاثة: جمع القلة «3 صفوف تحتاج»', () => {
  const msg = refuseWith(3);
  assert.match(msg, /3 صفوف تحتاج تصحيحاً/, 'صياغة الجمع خاطئة: ' + msg);
});

test('12ح3) أحد عشر: المفرد المنصوب «11 صفاً يحتاج»', () => {
  const msg = refuseWith(11);
  assert.match(msg, /11 صفاً يحتاج تصحيحاً/, 'صياغة 11+ خاطئة: ' + msg);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
