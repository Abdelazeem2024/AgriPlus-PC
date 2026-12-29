/**
 * كل تسليم برقم إصدار أعلى — والرقم يبان في الشريط الجانبي والختم.
 *
 * أمر المالك (١١ ديسمبر): «كل زيب بيتسلّم بياخد رقم أعلى؛ ولو رقم `package.json` مش أعلى من
 * آخر زيب اتسلّم، الزيب ما يتسلّمش.» السبب: المالك يعرف من نظرة إنه على النسخة اللي فيها آخر إصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const log = JSON.parse(fs.readFileSync(path.join(ROOT, 'release-versions.json'), 'utf8'));
const cmp = (a, b) => {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
};
const lastDelivered = log.delivered.reduce((m, r) => (cmp(r.version, m) > 0 ? r.version : m), '0.0.0');

console.log('\n=== رقم الإصدار لكل تسليم ===\n');

// القاعدة: الرقم **ما ينزلش ولا يثبت**. الشرط هنا `>=` مش `>`، لأن الشجرة بعد التسليم بتفضل
// على رقم الزيب المسلَّم لحد ما نرفع لللي بعده — ولو شرطنا `>` كان الحارس هيفضل أحمر بين كل
// تسليمين، وده حارس بيعوّد الناس على الأحمر. **الرفع نفسه بيتأكد وقت التسليم** في نفس السطر
// اللي بيتقال للمالك (رقم الإصدار + HEAD + العدّ).
test('١) رقم package.json مش أقدم من آخر زيب اتسلّم', () => {
  assert.ok(cmp(pkg.version, lastDelivered) >= 0,
    `package.json = ${pkg.version} وآخر زيب = ${lastDelivered} — رقم أقدم من المسلَّم، الزيب ما يتسلّمش`);
});

test('١-ب) لو النسخة دي اتسلّمت فعلاً، اسم زيبها بيحمل رقمها', () => {
  // بين التسليمين الشجرة بتبقى على رقم **أعلى** من آخر زيب (استعداد للتسليم الجاي) — فمفيش
  // سطر في السجل ليه، وده طبيعي مش فشل. الشرط بيتطبّق بس لما تكون النسخة دي مسلَّمة.
  const same = log.delivered.filter((r) => cmp(r.version, pkg.version) === 0);
  for (const r of same) {
    assert.match(r.zip, new RegExp('^agri-plus-src-' + pkg.version.replace(/\./g, '\\.') + '-'),
      'اسم الزيب مش بيحمل رقم الإصدار: ' + r.zip);
  }
});

test('٢) الشريط الجانبي بيقرا الرقم من البناء، مش مكتوب بالإيد', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/Sidebar.tsx'), 'utf8');
  assert.match(src, /APP_VERSION/, 'الشريط مش بيستخدم APP_VERSION');
  assert.equal(/الإصدار\s+1\.\d+\.\d+/.test(src), false, 'الرقم مكتوب حرفياً في الشريط');
});

test('٣) و`APP_VERSION` جاي من package.json وقت البناء', () => {
  const vite = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
  assert.match(vite, /__APP_VERSION__/, 'vite مش بيحقن رقم الإصدار');
  assert.match(vite, /package\.json/, 'الرقم مش جاي من package.json');
});

test('٤) وسجل التسليمات فيه كل زيب مسلَّم برقمه وبصمته', () => {
  assert.ok(Array.isArray(log.delivered) && log.delivered.length > 0, 'السجل فاضي');
  for (const r of log.delivered) {
    assert.match(r.version, /^\d+\.\d+\.\d+$/, 'رقم إصدار مش صالح: ' + r.version);
    assert.ok(/^[0-9a-f]{64}$/.test(String(r.sha256 || '')) || String(r.sha256 || '').startsWith('unknown'), 'بصمة مش صالحة ولا مجهولة صراحة لـ' + r.zip);
  }
});

test('٥) رقم النسخة أعلى من آخر زيب مسلَّم — دايماً، مش جوه بوابة', () => {
  // ١٢ ديسمبر (طلب المراجع/المالك): الشرط ده كان جوه `AGRI_DELIVERY=1` اللي محدش بيناديه،
  // وكان فيه سطر بيقيس نص الحارس نفسه (توتولوجي). بقى يقيس الرقم الحقيقي في كل تشغيل:
  // رقم `package.json` لازم يكون **أعلى** من آخر رقم في سجل التسليمات.
  assert.ok(cmp(pkg.version, lastDelivered) > 0 || (cmp(pkg.version, lastDelivered) === 0 && log.delivered.some((r) => r.version === pkg.version && r.status === 'pending-packaging')),
    `رقم package.json = ${pkg.version} وآخر زيب مسلَّم = ${lastDelivered} — لازم رقم أعلى أو سطر الإصدار الحالي قيد التغليف`);
});

test('٥-ب) مفيش رقم إصدار متكرر في السجل (1.7.33 اتسلّم مرتين قبل كده)', () => {
  // المدخلات القديمة قبل قاعدة «رقم في الاسم» (1.7.6 ×٤ بزيبات مختلفة) تاريخ مسجَّل مش تسليم مكرر —
  // الفحص بيبدأ من 1.7.23، وبيصطاد كمان أي مدخلين بنفس الرقم والبصمة (سطر مكرر بالغلط).
  const seen = new Map();
  const dups = [];
  for (const r of log.delivered) {
    const v = String(r.version);
    const recent = cmp(v, '1.7.23') >= 0;
    if (seen.has(v) && recent) dups.push(`${v} (${seen.get(v)} و${r.zip})`);
    if (!seen.has(v)) seen.set(v, r.zip);
  }
  assert.deepEqual(dups, [], 'أرقام إصدار مكررة في السجل: ' + dups.join(' · '));
});

test('٥-ج) كل تسليم من 1.7.23 وطالع مسجّل بالـbuildId والـbytes', () => {
  const recent = log.delivered.filter((r) => cmp(r.version, '1.7.23') >= 0);
  assert.ok(recent.length > 0, 'مفيش مدخلات حديثة');
  const missing = recent.filter((r) => !r.buildId || !(Number(r.bytes) > 0 || String(r.bytes).startsWith('unknown')));
  assert.deepEqual(missing.map((r) => `${r.version}:${r.zip}`), [],
    'مدخلات ناقصة buildId/bytes: ' + missing.map((r) => `${r.version}:${r.zip}`).join(' · '));
});

/**
 * ٦) السجل نفسه لازم يكون تصاعدي — ده الفحص اللي **دايماً شغّال** ومستحيل يتخطى.
 *
 * ١١ ديسمبر (كسر القارئ A): الاختبار ٥ كان بيقارن القيمة بنفسها (`String(pkg.version) === pkg.version`)
 * فبيعدّي حتى لو الرقم نزل لـ1.7.0 — يعني بيقيس صفر. الشرط الحقيقي في ٥ بقى مشروط بـ`AGRI_DELIVERY`
 * (وقت التسليم بس)، فمحتاجين فحص دائم يمنع تسليم رقم مش أعلى: الزيب اللي اسمه بيحمل رقمه لازم
 * يكون أعلى من اللي قبله في السجل. أول أربع زيب في السجل أسماؤهم بالبصمة بس (قبل ما الرقم يبان
 * في الاسم) — الفحص بيبدأ من أول زيب اسمه بيحمل رقمه، وده مكتوب مش مخفي.
 */
test('٦) السجل تصاعدي: كل زيب اسمه بيحمل رقمه أعلى من اللي قبله', () => {
  const named = log.delivered.filter((r) => new RegExp('^agri-plus-src-' + String(r.version).replace(/\./g, '\\.') + '-').test(String(r.zip)));
  assert.ok(named.length >= 2, 'السجل مافيهوش زيبين بأسماء مرقّمة — الفحص مش شايف حاجة');
  for (let i = 1; i < named.length; i++) {
    assert.ok(cmp(named[i].version, named[i - 1].version) > 0,
      `تسليم رقمه مش أعلى: ${named[i].zip} (${named[i].version}) بعد ${named[i - 1].zip} (${named[i - 1].version})`);
  }
});

test('٧) M33: سجل 1.7.34..الحالي كامل بلا حذف، والمجهول صريح', () => {
  const versions = new Set(log.delivered.map((r) => r.version));
  const currentPatch = Number(String(pkg.version).split('.')[2] || 0);
  for (let n = 34; n <= currentPatch; n++) assert.ok(versions.has('1.7.' + n), 'سطر محذوف: 1.7.' + n);
  for (const r of log.delivered.filter((x) => cmp(x.version, '1.7.34') >= 0 && cmp(x.version, '1.7.51') <= 0)) {
    assert.ok(String(r.sha256).startsWith('unknown') || /^[0-9a-f]{64}$/.test(String(r.sha256)), 'بصمة مخترعة؟ ' + r.version);
  }
});

test('٨) M33: كل تسليم من 1.7.52 كامل حقيقي، والحالي قيد التغليف صراحة', () => {
  // 1.7.53: سطر 1.7.52 كان «unknown-pending-packaging» بعد التسليم فعلًا —
  // من هنا كل سطر غير الحالي بصمته وحجمه حقيقيان وكوميته حقيقي أو مجهول
  // مسمّى، والحالي وحده يجوز له pending صريح (الزيب لا يحمل بصمة نفسه؛
  // الحقيقي في قائمة الملفات المرافقة) وباسم زيب يحمل رقمه وحده.
  for (const r of log.delivered.filter((x) => cmp(x.version, '1.7.52') >= 0)) {
    const isCurrent = cmp(r.version, pkg.version) === 0;
    assert.ok(r.zip && r.zip !== 'unknown', 'اسم زيب مجهول: ' + r.version);
    assert.ok(r.buildId && String(r.buildId).startsWith(r.version + '-'), 'buildId مش من الإصدار: ' + r.version + ' ' + r.buildId);
    assert.ok(/^[0-9a-f]{40}$/.test(String(r.commit || '')) || String(r.commit || '').startsWith('unknown-'),
      'كوميت لا حقيقي ولا مجهول مسمّى: ' + r.version + ' ' + r.commit);
    if (isCurrent && r.status === 'pending-packaging') {
      assert.match(r.zip, new RegExp('^agri-plus-src-' + pkg.version.replace(/\./g, '\\.') + '-'),
        'اسم زيب الحالي مش بيحمل رقمه وحده: ' + r.zip);
      assert.ok(/^[0-9a-f]{64}$/.test(String(r.sha256 || '')) || String(r.sha256 || '').startsWith('unknown-pending-packaging'),
        'بصمة الحالي لا حقيقية ولا pending صريحة: ' + r.sha256);
      assert.ok(Number(r.bytes) > 0 || String(r.bytes || '').startsWith('unknown-pending-packaging'),
        'حجم الحالي لا حقيقي ولا pending صريح: ' + r.bytes);
    } else {
      assert.ok(/^[0-9a-f]{64}$/.test(String(r.sha256 || '')), 'بصمة مش حقيقية لتسليم فات: ' + r.version + ' ' + r.sha256);
      assert.ok(Number(r.bytes) > 0, 'حجم مش حقيقي لتسليم فات: ' + r.version + ' ' + r.bytes);
      assert.notEqual(r.status, 'pending-packaging', 'تسليم فات لسه pending: ' + r.version);
    }
  }
});

test('٩) ختم البناء يمنع pending سابق قبل CI (فئة 1.7.58/1.7.59)', () => {
  const { validateReleaseRecord } = require('../scripts/build-stamp.cjs');
  const base = { delivered: [
    { version: '1.7.58', zip: 'agri-plus-src-1.7.58-modified-only.zip', sha256: 'a'.repeat(64), bytes: 10, buildId: '1.7.58-aaaaaaaaaaaa', status: 'delivered' },
    { version: pkg.version, zip: `agri-plus-src-${pkg.version}-modified-only.zip`, sha256: 'unknown-pending-packaging-see-file-list', bytes: 'unknown-pending-packaging-see-file-list', buildId: `${pkg.version}-bbbbbbbbbbbb`, status: 'pending-packaging' }
  ] };
  assert.deepEqual(validateReleaseRecord(base, pkg.version, `${pkg.version}-bbbbbbbbbbbb`), []);
  assert.deepEqual(validateReleaseRecord(base, pkg.version, `${pkg.version}-dddddddddddd-g1234567890ab`), [], 'حقن مفتاح CI يغيّر الختم ولا يوقف البناء');
  const stale = JSON.parse(JSON.stringify(base));
  stale.delivered[0].status = 'pending-packaging';
  stale.delivered[0].sha256 = 'unknown-pending-packaging-see-file-list';
  stale.delivered[0].bytes = 'unknown-pending-packaging-see-file-list';
  assert.ok(validateReleaseRecord(stale, pkg.version, `${pkg.version}-bbbbbbbbbbbb`).some((e) => e.includes('1.7.58') && e.includes('pending')));
  assert.ok(validateReleaseRecord(base, pkg.version, '1.7.59-cccccccccccc').some((e) => e.includes('ختم الشجرة')));
  const dup = structuredClone(base); dup.delivered.push({ ...dup.delivered.at(-1) });
  assert.ok(validateReleaseRecord(dup, pkg.version, `${pkg.version}-aaaaaaaaaaaa`).some((e) => e.includes('سطر واحد فقط')), 'سطر حالي مكرر يمر');
  const future = structuredClone(base); future.delivered.push({ version: '9.9.9', zip: 'agri-plus-src-9.9.9-modified-only.zip', sha256: 'b'.repeat(64), bytes: 1, buildId: '9.9.9-bbbbbbbbbbbb', status: 'delivered' });
  assert.ok(validateReleaseRecord(future, pkg.version, `${pkg.version}-aaaaaaaaaaaa`).some((e) => e.includes('مستقبلي')), 'إصدار مستقبلي يمر');
  assert.ok(validateReleaseRecord(base, pkg.version, `${pkg.version}-x`).some((e) => e.includes('صيغة ختم')), 'ختم مشوّه يمر');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
