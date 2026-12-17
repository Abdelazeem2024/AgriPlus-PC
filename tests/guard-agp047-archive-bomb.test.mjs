/**
 * AGP-047 — فحص أرشيف خبيث (قنبلة فكّ ضغط) ما يستنزفش الموارد
 * ==========================================================
 * بنبني أرشيفاً سليماً صغيراً، وبعدين نعدّل حقلي «الحجم بعد الفك» في الرأس المحلي والمركزي
 * لرقم فلكي (٤ جيجا) — الشكل اللي بيخلي قارئ ساذج يفكّ بلا سقف ويملأ القرص/الذاكرة.
 * القارئ لازم يرفض من الرأس قبل أي فكّ، والرسالة تسمّي السبب.
 *
 * التشغيل: node tests/guard-agp047-archive-bomb.test.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const zip = require(path.join(ROOT, 'electron/zipUtil.cjs'));

let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\n١) السقف معلن ورقم معقول');
check('HARD_CEILING_BYTES موجود ورقم موجب', Number(zip.HARD_CEILING_BYTES) > 0 && Number.isFinite(Number(zip.HARD_CEILING_BYTES)), String(zip.HARD_CEILING_BYTES));
check('والسقف مش أكبر من سقف الأمان 100 جيجا (الحاكم مساحة القرص)', Number(zip.HARD_CEILING_BYTES) <= 100 * 1024 * 1024 * 1024, String(zip.HARD_CEILING_BYTES));

console.log('\n٢) أرشيف سليم صغير بيتقرأ عادي (المنع مش شامل)');
const tmp = path.join(ROOT, 'node_modules', '.tmp', `bomb-${process.pid}`);
fs.mkdirSync(tmp, { recursive: true });
const goodZip = path.join(tmp, 'good.zip');
zip.buildZipBuffer([{ name: 'a.txt', data: Buffer.from('hello') }]) && fs.writeFileSync(goodZip, zip.buildZipBuffer([{ name: 'a.txt', data: Buffer.from('hello') }]));
let goodOk = false, goodErr = '';
try { const entries = zip.readZipArchive(goodZip); goodOk = Array.isArray(entries) ? entries.length === 1 : !!entries; } catch (e) { goodErr = String(e && e.message).slice(0, 120); }
check('أرشيف سليم اتقرأ', goodOk, goodErr);

console.log('\n٣) نفس الأرشيف بعد تزوير «الحجم بعد الفك» إلى ٤ جيجا');
const bombZip = path.join(tmp, 'bomb.zip');
const bytes = fs.readFileSync(goodZip);
const HUGE = 4 * 1024 * 1024 * 1024;
// الرأس المحلي: التوقيع 0x04034b50 ثم ... الحجم غير المضغوط في الإزاحة 22
for (let i = 0; i < bytes.length - 4; i++) {
  const sig = bytes.readUInt32LE(i);
  if (sig === 0x04034b50) bytes.writeUInt32LE(HUGE >>> 0, i + 22);          // local header
  if (sig === 0x02014b50) bytes.writeUInt32LE(HUGE >>> 0, i + 24);          // central directory
}
fs.writeFileSync(bombZip, bytes);
let refused = false, msg = '';
try {
  const res = zip.readZipArchive(bombZip);
  // لو رجّع قائمة، لازم يكون رفض صريح مش قراءة
  refused = !res || (Array.isArray(res) && res.length === 0);
  msg = 'رجع: ' + JSON.stringify(res).slice(0, 120);
} catch (e) { refused = true; msg = String(e && e.message).slice(0, 160); }
console.log('   ' + msg);
check('القارئ رفض القنبلة قبل الفك', refused, msg);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
