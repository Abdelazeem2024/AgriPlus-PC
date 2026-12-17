/**
 * البناء اللي بيوصل للمالك: بلا تعتيم، بلا UAC، بلا UPX، وببيانات ملف حقيقية.
 *
 * ١١ ديسمبر — قرار المالك (عبر المسار، بعد ما شهادة التوقيع اتقفلت نهائياً): كل اللي فاضل
 * في موضوع مضاد الفيروسات كود، مش فلوس. البنود الأربعة:
 *
 *   ١) التعتيم يخرج من البناء المشحون. `electron:build:secure` كان بينادي `obfuscate:security`
 *      قبل التغليف، فـ`license.cjs` و`integrity.cjs` بيتشحنوا مموّهين (`_0x…`) — وده بالظبط
 *      الشكل اللي مضاد الفيروس بيعمل عليه إنذار. الملفات المشحونة لازم تطابق المصدر بايت ببايت.
 *   ٢) `nsis.perMachine=false` ⇒ تثبيت للمستخدم الحالي بلا UAC وبلا «ناشر غير معروف».
 *   ٣) مفيش UPX ومفيش `nsis-web` — التنضيف الزايد على الملفات التنفيذية سبب إنذار تاني.
 *   ٤) بيانات الملف (ProductName / CompanyName / version) والأيقونة موجودة وصالحة.
 *
 * الحارس بيقرا الإعداد اللي المنتج بيتبني بيه فعلاً (`package.json`) وبيمرّر سلسلة السكربتات
 * كلها — مش سكربت واحد بالاسم. التشغيل: node tests/phase5-shipped-build-clean.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const scripts = pkg.scripts || {};
const build = pkg.build || {};

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

/** كل خطوة في سلسلة سكربت، بعد فك `npm run x` — عشان الفحص ما يتوقفش عند أول اسم. */
function expand(name, seen = new Set()) {
  const steps = [];
  if (seen.has(name)) return steps;
  seen.add(name);
  const raw = String(scripts[name] || '');
  for (const part of raw.split('&&')) {
    const step = part.trim();
    if (!step) continue;
    steps.push(step);
    const m = /^npm run ([\w:.-]+)$/.exec(step);
    if (m) steps.push(...expand(m[1], seen));
  }
  return steps;
}

const SHIPPED = ['electron:build', 'electron:build:win', 'electron:build:secure'];

console.log('\n=== ١) التعتيم خارج البناء المشحون ===\n');

test('مفيش سكربت من سكربتات الشحن بينادي التعتيم ولا الاسترجاع', () => {
  const offenders = [];
  for (const name of SHIPPED) {
    for (const step of expand(name)) {
      if (/obfuscate|restore:security-src|restore-license-source/.test(step)) offenders.push(`${name} ⇒ ${step}`);
    }
  }
  assert.deepEqual(offenders, [], 'البناء المشحون لسه بيموّه: ' + offenders.join(' · '));
});

test('سلسلة البناء فيها `typecheck` قبل `vite build` — خطأ نوع بيوقف التغليف', () => {
  // ١١ ديسمبر: `build` كانت `build-stamp + vite build` بس، و`vite build` بيشيل الأنواع بلا فحص —
  // فـ`TS2353` وصل زيب 1.7.16 و1.7.17. الفحص بقى جوّه البناء نفسه، مش في حارس بيتذكّر.
  const steps = expand('build');
  assert.ok(steps.some((s) => /typecheck/.test(s)), 'سلسلة `build` مفيهاش typecheck: ' + steps.join(' · '));
  const ti = steps.findIndex((s) => /typecheck/.test(s));
  const vi = steps.findIndex((s) => /vite build/.test(s));
  assert.ok(vi > ti, 'typecheck بعد `vite build` — مش بيمنع حاجة');
  for (const name of SHIPPED) {
    const chain = expand(name);
    assert.ok(chain.some((s) => /typecheck/.test(s) || /npm run build/.test(s)), `${name} مش بيوصل لفحص النوع: ` + chain.join(' · '));
  }
});

test('`electron:build:secure` بيوصل لـ`electron-builder --win` من غير تعتيم في النص', () => {
  const steps = expand('electron:build:secure');
  assert.ok(steps.some((s) => /electron-builder --win/.test(s)), 'السلسلة ما بتوصلش للتغليف: ' + steps.join(' · '));
  const obf = steps.filter((s) => /obfuscate/.test(s));
  assert.deepEqual(obf, [], 'خطوة تعتيم في السلسلة: ' + obf.join(' · '));
});

test('المصدر المشحون مقروء: مفيش `_0x…` في أي ملف تحت `electron/`', () => {
  const dir = path.join(ROOT, 'electron');
  const bad = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(cjs|js|json)$/.test(entry.name)) continue;
    const text = fs.readFileSync(path.join(dir, entry.name), 'utf8');
    if (/_0x[0-9a-f]{4,}/i.test(text.slice(0, 4000))) bad.push(entry.name);
  }
  assert.deepEqual(bad, [], 'ملفات مموّهة هتتشحن كما هي: ' + bad.join(' · '));
});

console.log('\n=== ٢) التثبيت بلا UAC ===\n');

test('`nsis.perMachine=false` و`oneClick=false`', () => {
  assert.equal(build.nsis?.perMachine, false, 'perMachine مش false — التثبيت هيطلب UAC');
  assert.equal(build.nsis?.oneClick, false, 'oneClick اتغيّر — المالك بيختار مكان التثبيت');
  assert.equal(build.nsis?.allowElevation, true, 'allowElevation مطلوب لو المستخدم اختار مجلد محمي');
});

console.log('\n=== ٣) مفيش UPX ومفيش nsis-web ===\n');

test('الهدف `nsis` بس — مفيش `nsis-web`', () => {
  const targets = (build.win?.target || []).map((t) => (typeof t === 'string' ? t : t.target));
  assert.ok(targets.includes('nsis'), 'هدف nsis مش موجود: ' + targets.join(' · '));
  assert.equal(targets.some((t) => /nsis-web/.test(String(t))), false, 'nsis-web داخل الهدف: ' + targets.join(' · '));
});

test('مفيش أي إعداد UPX في الإعداد كله', () => {
  const text = JSON.stringify(build);
  assert.equal(/upx/i.test(text), false, 'فيه إعداد UPX في build: ' + (text.match(/.{0,40}upx.{0,40}/i) || [''])[0]);
  assert.notEqual(build.compression, 'maximum', 'compression: maximum بيدفع electron-builder لتنضيف أقسى للملفات');
});

console.log('\n=== ٤) بيانات الملف والأيقونة ===\n');

test('ProductName و appId و version موجودين، والنسخة هي نسخة `package.json`', () => {
  assert.ok(build.productName && String(build.productName).trim(), 'ProductName فاضي');
  assert.ok(build.appId && /^[a-z0-9]+(\.[a-z0-9-]+)+$/i.test(build.appId), 'appId مش صالح: ' + build.appId);
  // CompanyName في خصائص الملف بيتاخد من `author` — فاضي = «ناشر غير معروف» في الشاشة
  assert.ok(String(pkg.author || '').trim(), 'author فاضي — CompanyName هيطلع فاضي');
  assert.ok(String(pkg.description || '').trim(), 'description فاضي — وصف الملف هيطلع فاضي');
  assert.match(String(pkg.version), /^\d+\.\d+\.\d+$/, 'نسخة `package.json` مش رقم إصدار: ' + pkg.version);
  // اسم الاختصار = اسم المنتج، وإلا المستخدم يشوف اسمين لحاجة واحدة
  assert.equal(build.nsis?.shortcutName, build.productName, 'اسم الاختصار مختلف عن اسم المنتج');
  assert.equal(build.nsis?.uninstallDisplayName, build.productName, 'اسم إلغاء التثبيت مختلف عن اسم المنتج');
});

test('الأيقونة ملف ICO حقيقي (رأس 00 00 01 00 وصور جواه)', () => {
  const icon = build.win?.icon;
  assert.ok(icon, 'مفيش أيقونة في build.win.icon');
  const p = path.join(ROOT, icon);
  assert.ok(fs.existsSync(p), 'ملف الأيقونة مش موجود: ' + icon);
  const b = fs.readFileSync(p);
  assert.ok(b.length > 1024, 'الأيقونة صغيرة بشكل مش معقول: ' + b.length + ' بايت');
  assert.equal(b.readUInt16LE(0), 0, 'رأس ICO غلط');
  assert.equal(b.readUInt16LE(2), 1, 'رأس ICO غلط (النوع مش أيقونة)');
  assert.ok(b.readUInt16LE(4) >= 1, 'الأيقونة مافيهاش صور');
});

test('الملفات المشحونة محددة: `electron/**/*` و`dist/**/*` — مفيش مجلد مصدر بيتسرّب', () => {
  const files = build.files || [];
  assert.ok(files.includes('electron/**/*'), 'electron مش في الملفات المشحونة');
  assert.ok(files.includes('dist/**/*'), 'dist مش في الملفات المشحونة');
  assert.equal(files.some((f) => /^tests?\//.test(f) || f === '**/*'), false, 'الملفات المشحونة واسعة زيادة: ' + files.join(' · '));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
