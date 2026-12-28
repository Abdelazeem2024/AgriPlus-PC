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
await test('M02: لا سقف 512 ولا تأكيد — المسموح مساحة القرص ناقص احتياطي بسقف أمان 100 ج.ب', () => {
  const os = req('node:os');
  const confirmed = archive.archiveAllowanceCeiling(true);
  const plain = archive.archiveAllowanceCeiling(false);
  console.log('     الجهاز:', Math.round(os.totalmem() / MB), 'م.ب | مؤكَّد:', Math.round(confirmed / MB), '| افتراضي:', Math.round(plain / MB));
  assert.equal(confirmed, plain, 'لسه فيه بوابة تأكيد على الحجم');
  assert.ok(confirmed <= 100 * 1024 * MB, 'تجاوز سقف الأمان 100 ج.ب');
  process.env.AGRI_DISK_FREE_OVERRIDE = String(2 * 1024 * MB);
  try { assert.ok(archive.archiveAllowanceCeiling(false) > 512 * MB, 'قرص 2 ج.ب حر ولسه السقف 512'); }
  finally { delete process.env.AGRI_DISK_FREE_OVERRIDE; }
});
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
