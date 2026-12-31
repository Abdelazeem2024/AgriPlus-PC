#!/usr/bin/env node
/**
 * تحقّق إلزامي: قائمة ملفات الزيب لازم تطابق قائمة المصدر بالحرف.
 *
 * السبب (١٢ ديسمبر): زيب 1.7.25 اتسلّم ناقص `electron/license.cjs` — الملف كان في المصدر وطلع
 * من الـtar صح وضاع في خطوة الـzip. البرنامج على جهاز العميل بيرمي `Cannot find module` عند أول
 * تحميل، والفحص اليدوي هو اللي قفشه. الفحص بقى خطوة في السكربت، مش انتباه إنسان.
 *
 * التشغيل: node scripts/verify-zip-contents.mjs <zip> [--source <dir>]
 * الخروج: 1 لو فيه ملف ناقص/زايد، والأسماء بتتطبع.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const args = process.argv.slice(2);
const zipPath = args.find((a) => !a.startsWith('--'));
const srcArgIdx = args.indexOf('--source');
const sourceDir = srcArgIdx >= 0 ? path.resolve(args[srcArgIdx + 1]) : process.cwd();

if (!zipPath || !fs.existsSync(zipPath)) {
  console.error('✖ استخدم: node scripts/verify-zip-contents.mjs <zip> [--source <dir>]');
  process.exit(2);
}

// تعريف شحنة واحد مع الختم (scripts/build-stamp.cjs) وبناء الزيب
// (scripts/build-release-zip.sh): ما يُستثنى على أي عمق لا يُشحن ولا
// يُختم، وما عدا ذلك — dist متداخلة ومخفي على أي عمق — يُشحن ويُختم.
// dist الجذر مشتق مشحون هنا (متوقع في الزيب) وخارج الختم وحده.
const { createRequire: createRequireTop } = await import('node:module');
const { isExcludedFromShipment } = createRequireTop(import.meta.url)('./build-stamp.cjs');

function sourceFiles(dir, base = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + entry.name : entry.name;
    if (isExcludedFromShipment(rel)) continue;
    if (entry.isDirectory()) {
      out.push(...sourceFiles(path.join(dir, entry.name), rel));
      continue;
    }
    out.push(rel);
  }
  return out;
}

let zipEntries;
try {
  zipEntries = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
    .split('\n').map((l) => l.trim()).filter((l) => l && !l.endsWith('/'));
} catch (e) {
  console.error('✖ تعذّر قراءة قائمة ملفات الزيب: ' + (e && e.message));
  process.exit(2);
}

// عالٍ ١٢: غياب .gitattributes من المصدر أو الزيب يوقف التسليم بالاسم.
{
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const problem = req('./gitattributes-gate.cjs').gitattributesProblem(sourceDir);
  if (problem) { console.error('✖ ' + problem); process.exit(1); }
}
const expected = new Set(sourceFiles(sourceDir));
const actual = new Set(zipEntries);
// عالٍ ١٢/١٤: قائمة الأسماء وحدها لا تكفي — زيب بمحتوى قديم لنفس الأسماء
// كان يمر. يُفك الزيب ويُقارن محتوى كل ملف بالمصدر بايتًا ببايت، ويُفحص
// .gitattributes والختم من داخل الزيب نفسه لا من المصدر فقط.
const unsafe = zipEntries.filter((e) => e.startsWith('/') || e.split('/').includes('..'));
if (unsafe.length) { console.error('✖ مسارات خطرة في الزيب: ' + unsafe.join(' · ')); process.exit(1); }
const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-zip-verify-'));
try {
  execFileSync('unzip', ['-o', '-q', zipPath, '-d', extractDir], { encoding: 'utf8' });
} catch (e) {
  console.error('✖ تعذّر فك الزيب للتحقق من محتواه: ' + (e && e.message));
  process.exit(2);
}
{
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const problem = req('./gitattributes-gate.cjs').gitattributesProblem(extractDir);
  if (problem) { console.error('✖ داخل الزيب: ' + problem); process.exit(1); }
}
const contentDiff = [];
for (const rel of expected) {
  const inZip = path.join(extractDir, rel);
  if (!fs.existsSync(inZip)) continue; // الغياب يُسمّى في missing تحت
  if (!fs.readFileSync(path.join(sourceDir, rel)).equals(fs.readFileSync(inZip))) contentDiff.push(rel);
}
if (contentDiff.length) {
  console.error(`✖ محتوى الزيب مختلف عن المصدر (${contentDiff.length}):`);
  for (const f of contentDiff.slice(0, 40)) console.error('   ~ ' + f);
  console.error('✖ أعد الحزم من الشجرة الحالية — متتسلّمش.');
  process.exit(1);
}
try {
  const zipBuildId = JSON.parse(fs.readFileSync(path.join(extractDir, 'electron', 'build-id.json'), 'utf8'));
  const srcBuildId = JSON.parse(fs.readFileSync(path.join(sourceDir, 'electron', 'build-id.json'), 'utf8'));
  if (zipBuildId.srcHash !== srcBuildId.srcHash || zipBuildId.buildId !== srcBuildId.buildId) {
    console.error('✖ ختم الزيب لا يطابق ختم المصدر — أعد توليد الختم آخر خطوة وأعد الحزم.');
    process.exit(1);
  }
} catch (e) {
  if (e && /ختم الزيب/.test(e.message)) throw e;
  // غياب build-id يُسمّى في missing/فحص الختم تحت إن كان متوقعًا
}
const missing = [...expected].filter((f) => !actual.has(f));
const extra = [...actual].filter((f) => !expected.has(f));

console.log(`ℹ المصدر: ${expected.size} ملف · الزيب: ${actual.size} ملف`);
if (missing.length || extra.length) {
  if (missing.length) {
    console.error(`✖ ملفات في المصدر ومش في الزيب (${missing.length}):`);
    for (const f of missing.slice(0, 40)) console.error('   - ' + f);
    if (missing.length > 40) console.error(`   … و${missing.length - 40} غيرهم`);
  }
  if (extra.length) {
    console.error(`✖ ملفات في الزيب ومش في المصدر (${extra.length}):`);
    for (const f of extra.slice(0, 40)) console.error('   + ' + f);
  }
  console.error('✖ الزيب مش مطابق للمصدر — متتسلّمش.');
  process.exit(1);
}
// ١٢ ديسمبر (التقاط المراجع): قائمة الملفات لوحدها مش كفاية — الزيب اللي اتسلّم كان فيه `dist`
// مبني من كوميت أقدم، والـbuildId المطبوع في التقرير من بناء تالت. الباندل بيحمل ختم البناء جواه،
// فبنقارنه بختم `electron/build-id.json`: لازم يكون نفس الختم بالحرف.
function embeddedStamps(dir) {
  const assets = path.join(dir, 'dist', 'assets');
  const out = new Set();
  if (!fs.existsSync(assets)) return out;
  for (const f of fs.readdirSync(assets)) {
    if (!f.endsWith('.js')) continue;
    const txt = fs.readFileSync(path.join(assets, f), 'utf8');
    // ١٥ ديسمبر (AGP-175): الشجرة ممكن تكون بلا git (مجلد مفكوك من زيب)، وساعتها الختم بيتكتب
    // بلا لاحقة `-g<commit>`. لاحقة الكوميت بقت **اختيارية** — والمطابقة مع `build-id.json`
    // بتفضل بالحرف، فأي ختم مختلف (أو ناقص) لسه بيترفض.
    for (const m of txt.matchAll(/1\.\d+\.\d+-[0-9a-f]{12}(?:-g[0-9a-f]{12})?/g)) out.add(m[0]);
  }
  return out;
}

const buildIdPath = path.join(sourceDir, 'electron', 'build-id.json');
// زيب مصدر بلا dist: لا ختم باندل يُقاس (ختم الشجرة يُفحص تحت)؛ dist حاضر
// بلا ختم مطابق يفشل كالمعتاد.
if (fs.existsSync(buildIdPath) && fs.existsSync(path.join(sourceDir, 'dist', 'assets'))) {
  const buildId = JSON.parse(fs.readFileSync(buildIdPath, 'utf8')).buildId;
  const stamps = embeddedStamps(sourceDir);
  const mismatch = [...stamps].filter((x) => x !== buildId);
  if (!stamps.has(buildId)) {
    console.error('✖ ختم البناء في dist مش مطابق لـelectron/build-id.json');
    console.error('   build-id.json: ' + buildId);
    console.error('   dist بيحمل: ' + ([...stamps].join(' · ') || '(مفيش ختم — dist مبني من غير بصمة)'));
    console.error('✖ أعِد البناء بالترتيب: build-integrity-manifest ثم vite build.');
    process.exit(1);
  }
  if (mismatch.length) {
    console.error('✖ dist فيه أكتر من ختم: ' + mismatch.join(' · '));
    process.exit(1);
  }
  console.log('✔ ختم البناء في dist مطابق لـbuild-id.json (' + buildId + ').');
}

// ١٥ ديسمبر (ملاحظة المشرف): زيب مسلَّم كان جواه `__measure-invoice.html` و`dist/__measure-invoice.html`
// — صفحة قياس بيكتبها حارس في `public/`، ولو التشغيل اتقطع تفضل وبتتشحن. الحارس ده بيوقف أي زيب
// فيه أثر قياس، وبيقف بالاسم.
if (!actual.has('.gitattributes')) {
  console.error('✖ .gitattributes غائب من الزيب — الحزمة مرفوضة (عالٍ ١٢).');
  process.exit(1);
}
// عالٍ ١٤: الختم داخل الشحنة لازم يطابق إعادة حساب الشجرة المسلمة نفسها.
try {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const stampMod = req(path.join(sourceDir, 'scripts', 'build-stamp.cjs'));
  const live = stampMod.srcHash(sourceDir);
  const recorded = JSON.parse(fs.readFileSync(buildIdPath, 'utf8'));
  if (live !== recorded.srcHash) {
    console.error(`✖ ختم الشحنة ${String(recorded.srcHash || '').slice(0, 12)} لا يطابق الشجرة ${live.slice(0, 12)} — ولّد الختم آخر خطوة وأعد الحزم.`);
    process.exit(1);
  }
  console.log('✔ ختم الشحنة يطابق الشجرة المسلمة (' + live.slice(0, 12) + ').');
} catch (e) {
  console.error('✖ تعذّر التحقق من ختم الشحنة: ' + ((e && e.message) || e));
  process.exit(1);
}
const artifacts = [...actual].filter((p) => {
  const base = String(p).split('/').pop() || '';
  if (base.startsWith('__')) return true;
  if (/^zz_probe/i.test(base)) return true;
  return /\.html?$/i.test(base) && /measure/i.test(base);
});
if (artifacts.length) {
  console.error('✖ ملفات قياس جوه الزيب (مكانها /tmp مش الشحنة):');
  for (const a of artifacts) console.error('   - ' + a);
  console.error('✖ شيلها من الشجرة وأعد البناء قبل التسليم.');
  process.exit(1);
}
console.log('✔ مفيش ملفات قياس في الزيب (__* · zz_probe* · صفحات *measure*.html).');

console.log('✔ الزيب مطابق للمصدر بالحرف (' + expected.size + ' ملف).');
