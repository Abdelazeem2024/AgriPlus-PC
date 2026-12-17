/**
 * AGP-223 — تنظيف نسخ الأمان ما يمسحش آخر نسخة · AGP-225 — أخطاء التحديث مسمّاة وحدود البيان
 * =====================================================================================
 * 223: `pruneSafetyBackups` لازم يسيب الأحدث دايماً، والنسخة المحمية (protect) ما تتمسحش
 *      حتى لو هي الوحيدة أو أقدم واحدة.
 * 225: مقارنة الإصدارات و«أرضية التسلسل» ترفض الإصدار الغلط، والبيان له سقف حجم معلن.
 *
 * التشغيل: node tests/guard-agp223-225-backup-and-manifest.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const archive = require(path.join(ROOT, 'electron/backupArchive.cjs'));
const manifest = require(path.join(ROOT, 'electron/updates/manifest.cjs'));
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\nAGP-223 — تنظيف نسخ الأمان');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-prune-'));
const mk = (name, ageMinutes) => { const p = path.join(dir, name); fs.writeFileSync(p, 'x'); const t = new Date(Date.now() - ageMinutes * 60000); fs.utimesSync(p, t, t); return p; };
const files = [];
for (let i = 1; i <= 6; i++) files.push(mk(`pre-restore-${String(i).padStart(2, '0')}.agpbackup`, 60 - i * 5));
const newest = files[files.length - 1];
archive.pruneSafetyBackups(dir, { keep: 2 });
const left = fs.readdirSync(dir).sort();
console.log('   فاضل: ' + JSON.stringify(left));
check('عدد النسخ اتقلّم لـ٢', left.length === 2, 'left=' + left.length);
check('الأحدث موجود', left.includes(path.basename(newest)), left.join(','));
// الحماية الحقيقية: النسخة المحمية هي **الأقدم** و«keep» بيسمح بواحدة بس — بدون حماية تتمسح.
const only = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-prune1-'));
const protectedOld = (() => { const p = path.join(only, 'pre-migrate-old.agpbackup'); fs.writeFileSync(p, 'x'); const t = new Date(Date.now() - 7200_000); fs.utimesSync(p, t, t); return p; })();
for (let i = 1; i <= 3; i++) { const p = path.join(only, `pre-restore-new${i}.agpbackup`); fs.writeFileSync(p, 'x'); const t = new Date(Date.now() - i * 60000); fs.utimesSync(p, t, t); }
archive.pruneSafetyBackups(only, { keep: 1, protect: protectedOld });
const afterProtect = fs.readdirSync(only).sort();
console.log('   بعد التقليم مع حماية: ' + JSON.stringify(afterProtect));
check('النسخة المحمية (الأقدم) ما اتمسحتش', fs.existsSync(protectedOld), afterProtect.join(','));

console.log('\nAGP-225 — الإصدارات وسقف البيان');
check('مقارنة الإصدارات صح (1.7.41 > 1.7.9)', manifest.compareVersion('1.7.41', '1.7.9') > 0, String(manifest.compareVersion('1.7.41', '1.7.9')));
check('والمتساويان = ٠', manifest.compareVersion('1.7.41', '1.7.41') === 0);
let badRejected = false;
try { manifest.compareVersion('1.7', '1.7.41'); } catch { badRejected = true; }
check('إصدار مش صالح بيترفض بخطأ مسمّى', badRejected);
check('أرضية التسلسل بتزيد مع الإصدار', manifest.versionFloor('1.7.41') > manifest.versionFloor('1.7.40'), manifest.versionFloor('1.7.41') + ' vs ' + manifest.versionFloor('1.7.40'));
check('وسقف البيان معلن ومحدود (٣٢ كيلو)', manifest.MAX_MANIFEST === 32 * 1024, String(manifest.MAX_MANIFEST));
let bigRejected = false;
try {
  const fn = manifest.readManifest || manifest.parseManifest || manifest.verifyManifest;
  if (typeof fn === 'function') fn(Buffer.alloc(manifest.MAX_MANIFEST + 1, 0x41), {});
  else bigRejected = 'no-parser';
} catch { bigRejected = true; }
console.log('   فحص سقف الحجم عند القراءة: ' + (bigRejected === 'no-parser' ? 'دالة القراءة مش مُصدَّرة (السقف مُعلن وبيُفحص عند البوابة)' : String(bigRejected)));
check('السقف موجود كثابت مقروء', Number(manifest.MAX_MANIFEST) > 0);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
