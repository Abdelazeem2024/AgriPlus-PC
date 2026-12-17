/**
 * **القاعدة:** النسخة اللي بتوصل للمحل تعرّف نفسها برقم واحد: `electron/build-id.json` =
 * `_buildId` في البيان = اسم الزيب. لو اتنين منهم اختلفوا، الحارس بيفشل.
 *
 * حارس سلوكي — هوية النسخة (قرار ١٤ ديسمبر، بعد ما الزيب اسمه `e0b72945b3bf` وجواه `1.7.40-be0387447e8d`).
 * داخل الشجرة: المعرّف = نسخة الحزمة + أول ١٢ حرف من بصمة المحتوى، والبيان بيحمله نفسه.
 * على زيب مسلَّم: `AGRI_ZIP=/downloads/<zip> node tests/audit-build-id-matches-zip-name.test.mjs`
 * — بيفتح الزيب ويقارن الاسم باللي جوه بالبصمة.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.env.AGRI_SRC || process.cwd();
const fail = [];

const stamp = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'build-id.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'integrity-manifest.json'), 'utf8'));

const buildId = String(stamp.buildId || '');
const srcHash = String(stamp.srcHash || '');
// الشكل الموثّق (`scripts/build-stamp.cjs`): نسخة الحزمة + ١٢ حرف من بصمة المحتوى، وبعدها
// `-g<كوميت>` لما git موجود. اللاحقة دي مش جزء من الهوية اللي بتوصل للمحل، والبصمة هي الرقم
// اللي اسم الزيب بيتطابق معاه.
const shape = new RegExp(`^${pkg.version.replace(/\./g, '\\.')}-([0-9a-f]{12})(?:-g[0-9a-f]{7,40})?$`).exec(buildId);
if (!shape) {
  globalThis.__agriCheck?.(0, 1); fail.push(`معرّف البناء «${buildId}» مش نسخة الحزمة (${pkg.version}) + ١٢ حرف بصمة (بلاحقة git اختيارية)`);
}
const suffix = shape ? shape[1] : '';
{ const __agriCond = (suffix !== srcHash.slice(0, 12)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بصمة المعرّف (${suffix}) مش أول ١٢ من بصمة المحتوى (${srcHash.slice(0, 12)})`); }

// (٢) البيان بيحمل نفس المعرّف — وإلا الاثنين بيتكلموا عن نسختين
if (String(manifest._buildId || '') !== buildId) {
  globalThis.__agriCheck?.(0, 1); fail.push(`البيان بيقول _buildId=${manifest._buildId} وbuild-id.json بيقول ${buildId}`);
}

// (٣) الزيب المسلَّم: الاسم = اللي جوه
const zip = process.env.AGRI_ZIP || '';
if (zip) {
  if (!fs.existsSync(zip)) {
    globalThis.__agriCheck?.(0, 1); fail.push(`الزيب مش موجود: ${zip}`);
  } else {
    const base = path.basename(zip);
    // الاسم بيحمل آخر ١٢ (بصمة المحتوى) — نفس الرقم اللي جوه المعرّف
    { const __agriCond = (!base.includes(suffix)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`اسم الزيب «${base}» مش فيه بصمة المحتوى «${suffix}» (المعرّف ${buildId})`); }
    let inside = null;
    try {
      const raw = execFileSync('unzip', ['-p', zip, 'AgriPlus-PC-1.7.40-audit/electron/build-id.json'], { encoding: 'utf8' });
      inside = JSON.parse(raw);
    } catch (e) {
      globalThis.__agriCheck?.(0, 1); fail.push('مقدرتش أقرا electron/build-id.json من جوه الزيب: ' + String(e.message || e).slice(0, 120));
    }
    if (inside && String(inside.buildId) !== buildId) {
      globalThis.__agriCheck?.(0, 1); fail.push(`اسم الزيب بيقول ${suffix} واللي جواه ${inside.buildId}`);
    }
  }
}

if (fail.length) { console.error('FAIL: هوية النسخة — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: هوية النسخة — ${buildId}${zip ? ' · الزيب ' + path.basename(zip) + ' مطابق لللي جواه' : ' · البيان والمعرّف متطابقين'}`);
process.exit(0);
