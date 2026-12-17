/**
 * AGP-217 — إصدار القفل ما ينحرفش عن إصدار البرنامج (ووسوم البناء)
 * ===============================================================
 * مقاس ١٧ ديسمبر: `package.json` كان 1.7.41 و`package-lock.json` لسه 1.7.40 —
 * القفل بيحدد اللي `npm ci` بينزّله، وانحرافُه معناه نسخة مبنيّة بغير ما هو معلن.
 *
 * التشغيل: node tests/guard-agp217-version-alignment.test.mjs
 */
import fs from 'node:fs'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
const build = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron/build-id.json'), 'utf8'));
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\nالإصدارات: package=' + pkg.version + ' · lock=' + lock.version + ' · lockRoot=' + (lock.packages && lock.packages[''] && lock.packages[''].version) + ' · build=' + String(build.buildId).split('-')[0]);
check('package.json و package-lock متطابقين', pkg.version === lock.version, pkg.version + ' vs ' + lock.version);
check('وجذر القفل كمان', !lock.packages || !lock.packages[''] || lock.packages[''].version === pkg.version, String(lock.packages && lock.packages[''] && lock.packages[''].version));
check('ووسم البناء بيبدأ بنفس الإصدار', String(build.buildId || '').startsWith(pkg.version + '-'), String(build.buildId).slice(0, 40));
check('ووسم البناء فيه بصمة المصدر', /^[0-9a-f]{8,}/.test(String(build.buildId).split('-')[1] || ''), String(build.buildId).slice(0, 60));
// الالتزام بيتحط بس لما git موجود وقت البناء (build-stamp) — شجرة زيب بلا git
// وسمها بلا -g<sha> وده مش انحراف. الحكم: لو commit مسجّل لازم الوسم يطابقه،
// ولو مش مسجّل ممنوع وسم يدّعي التزاماً، وبصمة المصدر لازم تطابق جزء الوسم.
check('بصمة المصدر بتطابق جزء الوسم', String(build.srcHash || '').startsWith(String(build.buildId).split('-')[1] || '∅'), String(build.srcHash).slice(0, 20));
check('وسم البناء فيه الالتزام لما git موجود (g<sha>)',
  build.commit ? String(build.buildId).endsWith('-g' + String(build.commit).slice(0, 12)) : !/-g[0-9a-f]{7,}/.test(String(build.buildId || '')),
  String(build.buildId).slice(-24) + ' commit=' + String(build.commit || '(مفيش)'));

console.log('\nملف البيان لازم يطابق الملفات (وإلا البرنامج ما بيفتحش)');
let integrityOk = false, msg = '';
try {
  const { execFileSync } = await import('node:child_process');
  execFileSync('node', ['scripts/assert-integrity-manifest.cjs'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  integrityOk = true;
} catch (e) { msg = String((e && (e.stdout || e.message)) || '').slice(0, 160); }
check('فحص البيان عدّى (الملفات مطابقة)', integrityOk, msg);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
