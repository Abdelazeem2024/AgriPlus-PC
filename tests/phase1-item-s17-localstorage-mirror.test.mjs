/**
 * المرحلة 1 — البند ص17: نسخة localStorage في المتصفح تنهار عند الحجم.
 *
 * كانت كل حفظ يكتب كل البيانات: 99.2 ميجابايت عند 100 ألف فاتورة في حصة تقارب 5 ميجابايت، والفشل
 * يُبتلع صامتاً فتصير النسخة قديمة بلا أن يعلم أحد. القاعدة: لا تُكتب الحمولة الكاملة في Electron،
 * والفشل يُسجَّل. القياس هنا على المصدر لأن الحجم لا يمكن قياسه من الواجهة في هذا الحاوية.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص17: نسخة localStorage ===\n');
const src = fs.readFileSync('src/db/storage.ts', 'utf8');

test('ص17.1 لا كتابة للحمولة الكاملة إلى localStorage في أي مسار', () => {
  const hits = [...src.matchAll(/localStorage\.setItem\(STORAGE_KEY,\s*JSON\.stringify\((\w+)\)\)/g)].map((m) => m[1]);
  const full = hits.filter((v) => v === 'data' || v === 'snapshot' || v === 'normalized' || v === 'incoming' || v === 'explicitData' || v === 'sqliteData');
  assert.deepEqual(full, [], 'ما زالت الكتابة الكاملة موجودة في: ' + full.join(', '));
});

test('ص17.2 في Electron تُكتب نسخة ملخّص صغيرة لا تتجاوز الحد', () => {
  assert.match(src, /__mirror:\s*true/, 'لا حمولة ملخّص');
  assert.match(src, /MIRROR_MAX_BYTES/, 'لا حد أقصى للنسخة المحلية');
  assert.match(src, /isElectron\(\)\s*\?\s*JSON\.stringify\(buildMirrorPayload/, 'مسار Electron لا يستعمل الملخّص');
});

test('ص17.3 فشل الكتابة المحلية يُسجَّل ولا يُبتلع صامتاً', () => {
  const swallow = /localStorage\.setItem\([^)]*\);\s*\}\s*catch\s*\{\s*\/\* ignore quota \*\/\s*\}/.test(src);
  assert.equal(swallow, false, 'ما زال فشل الحصة يُبتلع صامتاً');
  assert.match(src, /\[localStorage\] تعذّر حفظ النسخة المحلية/, 'لا سطر في السجل عند فشل النسخة المحلية');
});

test('ص17.4 كل مسارات الحفظ تستعمل الدالة الموحّدة', () => {
  const uses = [...src.matchAll(/writeLocalMirror\(/g)].length;
  assert.ok(uses >= 7, 'عدد استعمالات writeLocalMirror ' + uses + ' أقل من 7 (تعريف + ستة مسارات)');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
