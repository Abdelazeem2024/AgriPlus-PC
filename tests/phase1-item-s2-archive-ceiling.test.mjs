/** س2: سقف الأرشيف بعد التأكيد = مساحة القرص (بهامش) بسقف أمان 100 ج.ب — لا سقف ذاكرة. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
const zipUtil = req('../electron/zipUtil.cjs');
const archive = req('../electron/backupArchive.cjs');
const MB = 1024 * 1024;
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log('\n=== س2: سقف الأرشيف وقدرة الجهاز ===\n');
// قرار منتج (ليلة 9-10 ديسمبر): القيد على الحجم المفكوك هو مساحة القرص لا الذاكرة، لأن الإنشاء
// والاستعادة متدفقان (ذروة ~132-146 م.ب عند قاعدة 900 م.ب). الاختبار كان يفرض سقف الذاكرة، حُدِّث مع القرار.
await test('س2ق.3 التأكيد يفتح حتى مساحة القرص لا حتى سقف الذاكرة (الجهاز ده)', () => {
  const os = req('node:os');
  const confirmed = archive.archiveAllowanceCeiling(true);
  const plain = archive.archiveAllowanceCeiling(false);
  console.log('     الجهاز:', Math.round(os.totalmem() / MB), 'م.ب | مؤكَّد:', Math.round(confirmed / MB), '| افتراضي:', Math.round(plain / MB));
  assert.ok(confirmed > plain, 'التأكيد ما فتحش مساحة فوق الافتراضي: ' + Math.round(confirmed / MB));
  assert.ok(confirmed <= 100 * 1024 * MB, 'التأكيد تجاوز سقف الأمان 100 ج.ب');
  assert.equal(plain, zipUtil.DEFAULT_MAX_UNCOMPRESSED_TOTAL, 'الافتراضي تغيّر بلا تأكيد');
});
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
