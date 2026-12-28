#!/usr/bin/env node
/**
 * بوابة نضارة الباندل — `dist/` هو اللي بيتشحن، والسويت بتقرا المصدر.
 *
 * قبل: عدّت سويت ١٧٣/١٧٣ على كوميت وزيب فيه `dist` مبني من مصدر قديم — زرار الطباعة
 * الميت كان لسه في الباندل، والبوابة ما كانتش موجودة تقول كده. حصلت مرتين في ليلتين.
 *
 * الفحوصات:
 *  ١) `dist/index.html` أحدث من أحدث ملف في `src/` و`electron/` (وإلا الباندل مش مبني من المصدر).
 *  ٢) سلاسل **لازم** تكون في الباندل (بصمات إصلاحات مقيسة).
 *  ٣) سلاسل **لازم مش** تكون في الباندل (أثر مموّه/نص قديم).
 *
 * المدخل للاختبار: `--dist-dir` و`--src-dir`.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? path.resolve(args[i + 1]) : fallback;
};
const DIST = argOf('--dist-dir', path.join(ROOT, 'dist'));
const SRC = argOf('--src-dir', path.join(ROOT, 'src'));
const ELECTRON = argOf('--electron-dir', path.join(ROOT, 'electron'));

// ختم البناء: الباندل لازم يحمل معرّف البناء اللي الشجرة بتقوله. ده الحاكم — الترتيب
// الزمني مساعد بس (باندل قديم ممكن يبان «حديث» بالتوقيت).
let BUILD_ID = '';
try {
  BUILD_ID = String(JSON.parse(fs.readFileSync(path.join(ELECTRON, 'build-id.json'), 'utf8')).buildId || '');
} catch { /* بيتقال تحت */ }

const MUST_HAVE = [
  [BUILD_ID, 'ختم البناء (__BUILD_ID__) — الباندل لازم يحمل معرّف البناء الحالي'],
  // tip30-طباعة: الورق بيروح للعملية الرئيسية عبر IPC، مش `window.open`
  ['printHtmlReport', 'مسار الطباعة عبر IPC (tip30-طباعة)'],
  // tip30-طباعة: escapeHtml بتهرّب علامة الاقتباس المفردة
  ['&#39;', 'تهريب علامة الاقتباس المفردة في escapeHtml']
];
const MUST_NOT_HAVE = [
  ['_0x', 'أثر تمويه في باندل الواجهة']
];

// ملفات متولّدة من البناء نفسه مش مصدر: وجودها أحدث من الباندل مش معناه إن الباندل قديم.
const GENERATED = new Set(['integrity-manifest.json', '_buildId']);
function newestMtime(dir) {
  let newest = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (GENERATED.has(e.name)) continue;
      const t = fs.statSync(p).mtimeMs;
      if (t > newest) newest = t;
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return newest;
}

// ١١ ديسمبر (القارئ D): التوقيت بيقول «مين أحدث»، مش «مين نفس المحتوى». باندل مبني من مصدر
// قديم وبعدين اتلمس توقيته بيبان حديث وهو غلط. الفحص الحقيقي: بصمة `src` في `build-id.json`
// لازم تساوي بصمة `src` الحالية — نفس الحساب اللي `scripts/build-stamp.cjs` بيكتبه.
function srcContentHash() {
  // ١٥ ديسمبر: البصمة بتتحسب بتعريف **مطابق** لـ`scripts/build-stamp.cjs`، بما فيه `tests/`.
  // التعريف القديم هنا كان بيسيب `tests/` بره، فالبصمة في build-id.json ما كانتش هتطابق
  // عمرها لو التستات اتغيّرت — البوابة كانت هتفضل حمرا على باندل مبني من نفس المصدر.
  const crypto = require('crypto');
  // ١٥ ديسمبر: نفس استثناءات `scripts/build-stamp.cjs` بالحرف — الملفات المخفية (التستات بتكتب
  // `.tmp-*` جوه tests/ وفي الجذر) و`tests/reviewer` (مش بيتشحن في الزيب). من غيرها البوابة
  // بتحسب بصمة مختلفة عن اللي الختم كتبها، فتفضل حمرا على باندل مبني من نفس المصدر بالظبط.
  const walk = (dir, out) => {
    if (!fs.existsSync(dir)) return out;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (path.relative(ROOT, full).split(path.sep).join('/') === 'tests/reviewer') continue;
        walk(full, out);
      } else if (e.isFile()) out.push(full);
    }
    return out;
  };
  const base = path.dirname(SRC);
  const TESTS = path.join(base, 'tests');
  const skip = new Set(['electron/build-id.json', 'electron/integrity-manifest.json']);
  const files = [...walk(SRC, []), ...walk(ELECTRON, []), ...walk(TESTS, [])]
    .filter((f) => !skip.has(path.relative(base, f).split(path.sep).join('/')))
    .sort();
  const h = crypto.createHash('sha256');
  for (const f of files) {
    h.update(path.relative(base, f).split(path.sep).join('/'));
    h.update('\u0000');
    // 1.7.53: نفس تطبيع نهايات السطور في build-stamp.cjs بالحرف (CRLF=LF هوية واحدة)
    const bytes = fs.readFileSync(f);
    h.update(bytes.includes(0) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
    h.update('\u0000');
  }
  return h.digest('hex');
}

const fails = [];
const fail = (msg) => { console.error('✖ ' + msg); fails.push(msg); };

const indexHtml = path.join(DIST, 'index.html');
if (!fs.existsSync(indexHtml)) {
  fail('مفيش dist/index.html — الباندل مش مبني. شغّل npm run build.');
} else {
  const builtAt = fs.statSync(indexHtml).mtimeMs;
  const srcNewest = Math.max(newestMtime(SRC), newestMtime(ELECTRON));
  if (srcNewest > builtAt) {
    // تنبيه مش حكم: التواريخ بتضيع عند فك الضغط ونسخ الملفات، فبيدّي أحمر كاذب.
    // الحكم الحقيقي تطابق الختم وبصمة `src` تحت.
    const diffMin = Math.round((srcNewest - builtAt) / 60000);
    console.warn(`⚠ dist/index.html أقدم من أحدث ملف في src/ أو electron/ بـ${diffMin} دقيقة — مساعد بس، الحكم على الختم.`);
  } else {
    console.log('✔ dist أحدث من src/ وelectron/');
  }

  // الختم لازم يمثل المصدر الحالي: `build-id.json` بيقول بصمة `src`، والباندل لازم يحمل
  // نفس المعرّف. لو المصدر اتغيّر من غير `npm run build`، الباندل بيبقى واجهة قديمة.
  let recordedHash = '';
  try { recordedHash = String(JSON.parse(fs.readFileSync(path.join(ELECTRON, 'build-id.json'), 'utf8')).srcHash || ''); } catch { /* بيتقال تحت */ }
  if (!recordedHash) fail('مفيش srcHash في electron/build-id.json — مفيش ربط بين الختم والمصدر.');
  else {
    const live = srcContentHash();
    if (live !== recordedHash) fail(`electron/build-id.json بيقول بصمة src ${recordedHash.slice(0, 12)} والمصدر الحالي ${live.slice(0, 12)} — الختم مش بتاع المصدر. شغّل npm run build.`);
    else console.log('✔ بصمة src في build-id.json = المصدر الحالي (' + live.slice(0, 12) + ')');
  }

  const assetsDir = path.join(DIST, 'assets');
  const jsFiles = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js')).map((f) => path.join(assetsDir, f))
    : [];
  if (!jsFiles.length) fail('مفيش ملفات js في dist/assets');
  const bundle = jsFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  if (!BUILD_ID) fail('مفيش electron/build-id.json أو مش مقروء — مفيش ختم بناء يتقاس.');
  for (const [needle, why] of MUST_HAVE) {
    if (!needle) continue;
    if (!bundle.includes(needle)) fail(`الباندل مش فيه «${needle}» — ${why}. شغّل npm run build.`);
    else console.log(`✔ الباندل فيه «${needle}»`);
  }
  for (const [needle, why] of MUST_NOT_HAVE) {
    if (bundle.includes(needle)) fail(`الباندل فيه «${needle}» — ${why}`);
    else console.log(`✔ الباندل مفيهوش «${needle}»`);
  }
}

if (fails.length) {
  console.error('\nالنتيجة: فشل ' + fails.length + ' — الباندل اللي بيتشحن مش من المصدر اللي اتقاس.');
  process.exit(1);
}
console.log('\nالنتيجة: الباندل مطابق للمصدر.');
