#!/usr/bin/env node
/**
 * tip30-٩ (أمر المالك، 11 ديسمبر): البيان قبل الحزم — بوابة مش تعليمة.
 *
 * المدقق بنى مرة بـelectron-builder من غير خطوة البيان، فطلع asar **بلا
 * integrity-manifest.json**: نسخة بتتشحن لكل عميل وبتفتح للقراءة فقط. الخطوة موجودة في
 * سكربت npm، بس اللي بيشغّل electron-builder مباشرة بيتخطاها. البوابة دي بتتقفل جوه
 * electron-builder نفسه (beforePack)، فمفيش طريق يبني بلا بيان.
 */
const fs = require('fs');
const path = require('path');

// tip30-تسليم: `beforePack` في electron-builder بينادي **دالة مصدَّرة**، مش سكربت.
// قبل كده الملف كان كود علوي بلا `module.exports`، فالحزم كان بيفشل بـ
// «beforePack is not a function» — البوابة كانت بتكسر البناء بدل ما تحرسه.
function assertIntegrityManifest(context) {
  // Last gate for every Windows package, even bare electron-builder --win.
  if (context?.electronPlatformName === 'win32') {
    require('node:child_process').execFileSync(process.execPath,
      [path.join(__dirname, 'update-key-gate.cjs'), '--require'], { stdio: 'inherit' }); // R-152: كل مسارات الحزم
  }
const ROOT = path.resolve(__dirname, '..');
// عالٍ ١٢/١٤: بوابة الحزم نفسها ترفض غياب .gitattributes وختمًا لا يطابق الشجرة.
try { require('./gitattributes-gate.cjs').assertGitattributes(ROOT); }
catch (e) { console.error('✖ الحزم متوقف: ' + e.message); process.exit(1); }
const manifestPath = path.join(ROOT, 'electron', 'integrity-manifest.json');
const licenseSources = ['electron/license.cjs', 'electron/licenseState.cjs', 'electron/main.cjs'];

if (!fs.existsSync(manifestPath)) {
  console.error('✖ الحزم متوقف: electron/integrity-manifest.json مش موجود.');
  console.error('  شغّل: node scripts/build-integrity-manifest.cjs قبل electron-builder.');
  process.exit(1);
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (e) {
  console.error('✖ الحزم متوقف: electron/integrity-manifest.json مش مقروء — ' + e.message);
  process.exit(1);
}
const entries = manifest && typeof manifest === 'object' ? Object.keys(manifest) : [];
if (entries.length === 0) {
  console.error('✖ الحزم متوقف: البيان فاضي — صفر بصمات.');
  process.exit(1);
}

// البيان لازم يغطي ملفات التفعيل نفسها: بيان قديم على كود جديد بيفتح للقراءة فقط على جهاز العميل.
const missing = licenseSources.filter((rel) => !entries.some((k) => k === rel || k.endsWith(path.basename(rel))));
const updateDir = path.join(ROOT, 'electron', 'updates');
if (fs.existsSync(updateDir)) for (const e of fs.readdirSync(updateDir, { withFileTypes: true })) {
  if (!e.isFile() || !entries.includes('updates/' + e.name)) missing.push('electron/updates/' + e.name);
}
if (missing.length > 0) {
  console.error('✖ الحزم متوقف: البيان مش بيغطي ' + missing.join(', ') + ' — أعد بناء البيان.');
  process.exit(1);
}

// حارس البصمات (طلب المالك، ١١/١٢): «البيان موجود ومغطّي» مش كفاية — البصمات نفسها لازم
// تطابق الملفات على القرص. بيان قديم على كود جديد = برنامج بيقوم للقراءة فقط على جهاز العميل
// («licenseState: tampered»)، وده ما ينفعش يتعرف عليه أول ما العميل يفتح البرنامج.
const crypto = require('crypto');
const drifted = [];
let compared = 0;
const integrityMod = require(path.join(ROOT, 'electron', 'integrity.cjs'));
for (const rel of entries) {
  if (rel.startsWith('_')) continue; // مفاتيح الحالة (مثل _buildId) مش بصمات ملفات
  // ١٢ ديسمبر (قارئ K): مداخل `res:` (build/whisper-bin) كانت بتتحسب كـ`electron/res:...` فبتطلع
  // «مفقودة» والفحص يفشل على شجرة سليمة. بنفس دالة الحل اللي المحرّك بيستخدمها.
  const p = integrityMod.isResourceEntry(rel)
    ? integrityMod.resolveResourcePath(path.join(ROOT, 'electron'), rel)
    : path.join(ROOT, 'electron', rel);
  if (!p || !fs.existsSync(p)) { drifted.push(rel + ' (مفقود)'); continue; }
  compared += 1;
  const h = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  if (manifest[rel] !== h) drifted.push(rel + ' (البصمة مختلفة)');
}
if (drifted.length > 0) {
  console.error('✖ الحزم متوقف: البيان مش مطابق للملفات — ' + drifted.join(', '));
  console.error('  شغّل: node scripts/build-integrity-manifest.cjs بعد آخر تعديل في electron/ وقبل الزيب.');
  process.exit(1);
}
// سطر «البصمات مطابقة» مكتوب في **آخر** السكربت: قبل كده كان بيطبع «✔» وبعده بيفشل على
// الباندل الناقص، فيقرا اللي بيقيس «نجح» و«فشل» في نفس اللحظة (مقاس ١٥ ديسمبر).
const hashesMatch = true;

// tip30-ختم-البناء: الباندل لازم يحمل معرّف البناء الحالي. من غير ده ممكن تُحزم نسخة
// فيها باندل مبني من مصدر قديم، والبيان نفسه سليم — وده اللي عدّى سويت ١٧٣/١٧٣.
const buildIdFile = path.join(ROOT, 'electron', 'build-id.json');
let buildId = '';
try { buildId = String(JSON.parse(fs.readFileSync(buildIdFile, 'utf8')).buildId || ''); } catch { buildId = ''; }
if (!buildId) {
  console.error('✖ الحزم متوقف: electron/build-id.json مش موجود أو مش مقروء — مفيش ختم بناء.');
  process.exit(1);
}
try {
  const liveStamp = require('./build-stamp.cjs').computeBuildId();
  const recorded = JSON.parse(fs.readFileSync(buildIdFile, 'utf8'));
  if (liveStamp.srcHash !== recorded.srcHash) {
    console.error(`✖ الحزم متوقف: ختم البناء ${String(recorded.srcHash || '').slice(0, 12)} لا يطابق الشجرة المسلمة ${liveStamp.srcHash.slice(0, 12)} — ولّد الختم آخر خطوة (npm run build) قبل الحزم.`);
    process.exit(1);
  }
} catch (e) {
  if (e && /ختم البناء/.test(e.message)) throw e;
  console.error('✖ الحزم متوقف: تعذّر إعادة حساب ختم الشجرة — ' + ((e && e.message) || e));
  process.exit(1);
}
const distAssets = path.join(ROOT, 'dist', 'assets');
const bundleFiles = fs.existsSync(distAssets)
  ? fs.readdirSync(distAssets).filter((f) => f.endsWith('.js')).map((f) => path.join(distAssets, f))
  : [];
if (!bundleFiles.length) {
  // كود خروج مختلف (٢) عشان المنادي يفرّق بين «ملف اتغيّر بعد البناء» و«الباندل مش متبني».
  // الرسالة بتقول الحقيقة: مفيش ملف اتغيّر — الباندل ببساطة مش موجود.
  console.error('✖ الباندل مش متبني: مفيش dist/assets/*.js — شغّل npm run build قبل الحزم أو قبل تشغيل البوابة.');
  process.exit(2);
}
const bundleText = bundleFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
// ١١ ديسمبر (كسر المدقق): المقارنة كانت `includes(buildId)` — يعني **البادئة** كفاية.
// ختم بلا كوميت (`1.7.17-4fc7d04b9d80`) كان بيطابق باندل شايل `1.7.17-4fc7d04b9d80-g3c2a78b1c145`،
// فجزء الكوميت من الختم ما كانش محروس خالص. دلوقتي: مطابقة **كاملة** بحدود، والبيان نفسه لازم
// يحمل نفس الختم بالحرف.
const buildIdExact = new RegExp(buildId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])');
if (hashesMatch && buildIdExact.test(bundleText)) console.log(`✔ البصمات مطابقة للملفات (${compared} ملف) والباندل بيحمل ختم البناء ${buildId}.`);
if (!buildIdExact.test(bundleText)) {
  const found = (bundleText.match(/\d+\.\d+\.\d+-[0-9a-f]{12}(-g[0-9a-f]{12})?/) || [''])[0];
  if (process.env.AGRI_MANIFEST_ONLY !== '1') console.error(`✖ الحزم متوقف: الباندل مش بيحمل معرّف البناء «${buildId}» بالكامل — اللي في الباندل: «${found || 'مفيش'}».`);
  console.error('  الختم الكامل (بما فيه جزء الكوميت) هو المرجع — شغّل: npm run build ثم أعد الحزم.');
  process.exit(1);
}
// والبيان لازم يحمل نفس الختم — وإلا الملفان بيوصفوا بناءين.
let manifestBuildId = '';
try {
  const manifestPath = path.join(ROOT, 'electron', 'integrity-manifest.json');
  const parsedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifestBuildId = String(parsedManifest._buildId || parsedManifest.buildId || '');
} catch { manifestBuildId = ''; }
if (manifestBuildId && manifestBuildId !== buildId) {
  console.error(`✖ الحزم متوقف: ختم البيان «${manifestBuildId}» ≠ ختم البناء «${buildId}» — البيان متولّد قبل البناء.`);
  console.error('  شغّل: node scripts/build-integrity-manifest.cjs بعد npm run build.');
  process.exit(1);
}
if (!bundleText.includes('printHtmlReport')) {
  console.error('✖ الحزم متوقف: الباندل مش بينادي مسار الطباعة الجديد (printHtmlReport).');
  process.exit(1);
}

console.log(`✔ integrity-manifest.json موجود ومقروء (${entries.length} بصمة) — الحزم مسموح.`);
console.log(`✔ الباندل بيحمل معرّف البناء ${buildId} ومساره الطباعة الجديد.`);
}

module.exports = assertIntegrityManifest;

// وبيشتغل كسكربت مستقل كمان (npm run verify:manifest / node scripts/assert-integrity-manifest.cjs)
if (require.main === module) assertIntegrityManifest();
