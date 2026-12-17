/**
 * بند 36 — نوع الترخيص: «دائم» تعريف واحد، وأي نوع تاني لازم تاريخ نهاية.
 * =====================================================================
 * حكم المالك (11 ديسمبر 2026): «ثلاث طرق للاشتراك: مدى الحياه · سنه · اسبوع تجريبي»،
 * و«PERM» وحدها مدى الحياة. والفترة التجريبية المجانية ٣٠ يوماً زي ما هي (حكم منفصل).
 *
 * العيب اللي الحارس ده بيقفله: `isLicenseValid` كانت بترجّع true لأي رخصة مفعّلة نوعها غير
 * yearly/temporary ولو منتهية من 2020 أو بلا تاريخ، وكان «دائم» له تعريفين في نفس النسخة
 * (licenseState.cjs ضد backupArchive.cjs).
 *
 * التشغيل: node tests/item36-license-permanent-type.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const licenseState = require(path.join(ROOT, 'electron', 'licenseState.cjs'));
const backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); failed++; }
}

const DAY = 86400000;
const iso = (offsetDays) => new Date(Date.now() + offsetDays * DAY).toISOString();

console.log('\n=== بند 36: تعريف «دائم» الواحد ونوع الترخيص ===\n');

test('١) المصدر الواحد: electron/licenseTypes.json = permanent + perm بس', () => {
  const shared = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'licenseTypes.json'), 'utf8'));
  assert.deepEqual(shared.permanentTypes, ['permanent', 'perm']);
});

test('٢) المحرّك بيحكم من نفس القايمة (حالة الأحرف والمسافات لا تفرق)', () => {
  for (const t of ['permanent', 'perm', 'PERM', 'Permanent', ' perm ']) {
    assert.equal(licenseState.isPermanentType(t), true, 'المتوقع دائم: ' + JSON.stringify(t));
  }
  for (const t of ['yearly', 'temporary', 'monthly', 'full', 'trial', '', null, undefined, 'odd']) {
    assert.equal(licenseState.isPermanentType(t), false, 'المتوقع مش دائم: ' + JSON.stringify(t));
  }
});

test('٣) الدمج في النسخة الاحتياطية: full بكود رتبة 4 (حكم 13:20) · monthly بكود ≠ 4', () => {
  const row = (o) => ({ activated: true, type: 'permanent', machineId: 'M', expiresAt: null, activatedAt: null, licenseCode: 'AP-X', ...o });
  assert.equal(backupArchive.licenseRowStrength(row({ type: 'permanent' })).rank, 4, 'permanent بكود لازم يفضل رتبة 4');
  // حكم 13:20: صف 'full' القديم بكود مخزَّن دليل دفع — يرتب دائم زي قبل 07.
  assert.equal(backupArchive.licenseRowStrength(row({ type: 'full' })).rank, 4, 'full بكود لازم يرتب دائم');
  // وبلا كود يفضل رتبة 2: الاسم لوحده ما بيديش ترخيص.
  assert.equal(backupArchive.licenseRowStrength(row({ type: 'full', licenseCode: '' })).rank, 2, 'full بلا كود رتب دائم');
  assert.equal(backupArchive.licenseRowStrength(row({ type: 'monthly' })).rank, 2, 'monthly بلا تاريخ كان بيرتب 4 (دائم) — لسه؟');
});

test('٤) مسار القراءة في المحرّك: full بكود متحقق ⇒ دائم · full بلا كود ⇒ unknown', () => {
  const withCode = licenseState.licenseEvidence(
    { activated: true, type: 'full', expiresAt: null },
    { valid: true, reason: 'code_valid' },
    Date.now(),
    iso(-200)
  );
  assert.equal(withCode.expiry.status, 'valid', 'full بكود متحقق بقى ' + withCode.expiry.status + ' — المفروض دائم');
  assert.equal(withCode.expiry.permanent, true);
  const noCode = licenseState.licenseEvidence(
    { activated: true, type: 'full', expiresAt: null },
    { valid: false, reason: 'code_missing' },
    Date.now(),
    iso(-200)
  );
  assert.equal(noCode.expiry.status, 'unknown', 'الاسم لوحده إدّى ترخيص: ' + noCode.expiry.status);
  assert.equal(noCode.expiry.reason, 'code_missing');
});

// ── الواجهة: الوحدة الحقيقية بعد حزمها كما يحزمها التطبيق ──────────────────────
const esbuild = require('esbuild');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i36-type-'));
const bundlePath = path.join(outDir, 'storage.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src', 'db', 'storage.ts')],
  bundle: true, format: 'cjs', platform: 'node', outfile: bundlePath, logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' }
});

function freshModule(trialStartIso, license) {
  const store = new Map();
  store.set('agri-plus-data', JSON.stringify({
    trialStart: trialStartIso,
    license: license || { activated: false, type: 'trial', machineId: '' }
  }));
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k), clear: () => store.clear()
  };
  if (!globalThis.window) globalThis.window = {};
  globalThis.window.electronAPI = undefined;
  if (!globalThis.document) globalThis.document = { documentElement: { classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: {} }, body: { style: {} }, visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };
  if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node-test' }, configurable: true });
  delete require.cache[require.resolve(bundlePath)];
  return require(bundlePath);
}

const lic = (o) => ({ activated: true, type: 'permanent', machineId: 'M', ...o });
const TRIAL_OLD = iso(-200);   // تجربة منتهية، عشان «مفيش صف» يبان فرقها
const TRIAL_29 = iso(-29);     // داخل الثلاثين

const CASES = [
  ['PERM (permanent بلا تاريخ)', lic({ type: 'permanent' }), TRIAL_OLD, true],
  ['PERM بلا تاريخ (alias perm)', lic({ type: 'perm' }), TRIAL_OLD, true],
  ['سنوي ساري', lic({ type: 'yearly', expiresAt: iso(100) }), TRIAL_OLD, true],
  ['سنوي منتهي', lic({ type: 'yearly', expiresAt: iso(-100) }), TRIAL_OLD, false],
  ['سنوي بلا تاريخ', lic({ type: 'yearly', expiresAt: null }), TRIAL_OLD, false],
  ['اشتراك ٧ أيام ساري (temporary)', lic({ type: 'temporary', expiresAt: iso(7) }), TRIAL_OLD, true],
  ['اشتراك ٧ أيام منتهي (temporary)', lic({ type: 'temporary', expiresAt: iso(-1) }), TRIAL_OLD, false],
  ['شهري ساري', lic({ type: 'monthly', expiresAt: iso(20) }), TRIAL_OLD, true],
  ['شهري منتهي (2020)', lic({ type: 'monthly', expiresAt: '2020-06-01T00:00:00.000Z' }), TRIAL_OLD, false],
  ['شهري بلا تاريخ', lic({ type: 'monthly', expiresAt: null }), TRIAL_OLD, false],
  ['full بلا تاريخ', lic({ type: 'full', expiresAt: null }), TRIAL_OLD, false],
  ['مفيش صف (مش مفعّل + تجربة منتهية)', { activated: false, type: 'trial', machineId: '' }, TRIAL_OLD, false],
  ['تجربة مجانية ٣٠ يوم: متبقي يوم (بدأت من ٢٩)', { activated: false, type: 'trial', machineId: '' }, TRIAL_29, true],
  ['تجربة مجانية ٣٠ يوم: منتهية (بدأت من ٣١)', { activated: false, type: 'trial', machineId: '' }, iso(-31), false]
];

console.log('\n  الحالة | المتوقع | isLicenseValid | الحكم');
console.log('  -------|---------|----------------|------');
for (const [name, license, trialStart, expected] of CASES) {
  const mod = freshModule(trialStart, license);
  const actual = mod.isLicenseValid();
  const ok = actual === expected;
  console.log('  ' + name + ' | ' + expected + ' | ' + actual + ' | ' + (ok ? 'سليم' : 'فاشل'));
  if (!ok) { failed++; console.log('      ✗ ' + name + ': المتوقع ' + expected + ' والنتيجة ' + actual); }
  else passed++;
}

console.log('\n=== الفترة التجريبية المجانية (٣٠ يوماً) والاشتراك ٧ أيام ===\n');

test('٥) مدة التجربة المجانية لسه ٣٠ يوماً في المكانين', () => {
  const mod = freshModule(TRIAL_OLD, { activated: false, type: 'trial', machineId: '' });
  assert.equal(mod.TRIAL_PERIOD_DAYS, 30, 'TRIAL_PERIOD_DAYS في storage.ts اتغيّرت');
  assert.equal(licenseState.TRIAL_DAYS, 30, 'TRIAL_DAYS في licenseState.cjs اتغيّرت');
});

test('٦) عدّاد التجربة: ٢٩ يوماً ⇒ متبقي يوم · ٣١ يوماً ⇒ منتهية', () => {
  assert.equal(freshModule(iso(-29), { activated: false, type: 'trial', machineId: '' }).getTrialDaysLeft(), 1);
  assert.equal(freshModule(iso(-31), { activated: false, type: 'trial', machineId: '' }).getTrialDaysLeft(), 0);
});

test('٧) نوع الاشتراك «اسبوع تجريبي» شغال: TRIAL 7 ⇒ ساري وينتهي بعد ٧ أيام', () => {
  const license = require(path.join(ROOT, 'electron', 'license.cjs'));
  const mid = license.getMachineId();
  // التاريخ بيتحسب من «النهاردة» المحلي، مش مكتوب بالنص: في طوكيو الساعة 4 صباحاً يكون اليوم
  // التالي ليوم الصندوق، فتاريخ مكتوب '20261211' بيخلي المدة 6 أيام — والحارس بيسقط بلا عيب.
  const todayYmd = (() => { const d = new Date(); return String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); })();
  // الوسيط التالت `true` = «التوقيع اتحقق» — الحارس ده بيقيس حساب المدة مش التحقق من التوقيع
  // (التحقق مقاس في license-signature-test وitem36-closing). من غيره الدالة بترفض الحمولة الخام.
  const res = license.evaluatePayload({
    productId: license.PRODUCT_ID, machineId: mid, type: 'TRIAL', expiry: '7',
    firstActivation: todayYmd, reissueCount: 0, issuedAt: todayYmd
  }, mid, true);
  assert.equal(res.valid, true, 'TRIAL 7 اترفض: ' + res.message);
  assert.equal(res.type, 'temporary');
  // المقارنة باليوم المحلي، مش بالمللي ثانية (تصحيح 11 ديسمبر): الانتهاء هو نهاية اليوم المحلي
  // بعد 7 أيام، فلو «النهاردة» متأخر في اليوم يبقى الفرق 7.5 يوم — و`Math.round` بتخليه 8 في
  // توقيت غرب جرينتش و7 في توقيت شرقه. حارس بيعدّي أو يفشل حسب توقيت الجهاز مش حارس.
  const localDayIndex = (ms) => { const d = new Date(ms); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };
  const days = localDayIndex(Date.parse(res.expiresAt)) - localDayIndex(Date.now());
  assert.equal(days, 7, 'المدة المقاسة ' + days + ' يوم مش ٧');
  // نفس الحارس على الصيغة اللي المولّد ممكن يبعتها فعلًا: `expiry: 'WEEK'` (المدة الافتراضية
  // للنوع). من غيرها كان تغيير افتراضي الأسبوع في المنتج بيعدّي من غير ما حد ياخد باله.
  const resWeek = license.evaluatePayload({
    productId: license.PRODUCT_ID, machineId: mid, type: 'WEEK', expiry: 'WEEK',
    firstActivation: todayYmd, reissueCount: 0, issuedAt: todayYmd
  }, mid, true);
  assert.equal(resWeek.valid, true, 'WEEK صيغة افتراضية اترفضت: ' + resWeek.message);
  const daysWeek = localDayIndex(Date.parse(resWeek.expiresAt)) - localDayIndex(Date.now());
  assert.equal(daysWeek, 7, 'الأسبوع الافتراضي ' + daysWeek + ' يوم مش ٧');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
