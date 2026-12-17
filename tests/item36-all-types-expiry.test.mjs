/**
 * بند 36 — أي رخصة منتهية تبقى غير صالحة، مهما كان نوعها (حكم 13:26)
 * ================================================================
 * المقاس اللي جاب البند: رخصة `monthly` منتهية سنة ٢٠٢٠ ⇒ `isLicenseValid() = true` على الشجرة
 * النضيفة. السبب: الفرع القديم كان بيسأل عن `yearly` و`temporary` بس، وأي نوع تاني كان بيرجع
 * صالح مهما كان تاريخه.
 *
 * الجدول هنا بيقيس كل الأنواع في الاتجاهين (منتهي ⇒ false · ساري ⇒ true) على الوحدة الحقيقية
 * `src/db/storage.ts` بعد حزمها كما يحزمها التطبيق.
 *
 * التشغيل: node tests/item36-all-types-expiry.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-alltypes-'));
const bundlePath = path.join(outDir, 'storage.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src', 'db', 'storage.ts')],
  bundle: true, format: 'cjs', platform: 'node', outfile: bundlePath, logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' }
});

function freshModule(trialStartIso, license) {
  const store = new Map();
  store.set('agri-plus-data', JSON.stringify({ license, trialStart: trialStartIso, customers: [], invoices: [], settings: {} }));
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

const iso = (d) => new Date(Date.now() + d * 86400000).toISOString();
const lic = (o) => ({ activated: true, type: 'permanent', machineId: 'M', ...o });
const TRIAL_OLD = iso(-200);

// [الاسم, الرخصة, بداية التجربة, المتوقع]
const CASES = [
  ['PERM (permanent) بلا تاريخ', lic({ type: 'permanent' }), TRIAL_OLD, true],
  ['PERM (perm) بلا تاريخ', lic({ type: 'perm' }), TRIAL_OLD, true],
  ['PERM بتاريخ ماضي (النوع الدائم بيتقدّم)', lic({ type: 'permanent', expiresAt: iso(-500) }), TRIAL_OLD, true],
  ['yearly ساري', lic({ type: 'yearly', expiresAt: iso(100) }), TRIAL_OLD, true],
  ['yearly منتهي', lic({ type: 'yearly', expiresAt: iso(-1) }), TRIAL_OLD, false],
  ['yearly منتهي من ٢٠٢٠', lic({ type: 'yearly', expiresAt: '2020-06-01T00:00:00.000Z' }), TRIAL_OLD, false],
  ['monthly ساري', lic({ type: 'monthly', expiresAt: iso(20) }), TRIAL_OLD, true],
  ['monthly منتهي (2020)', lic({ type: 'monthly', expiresAt: '2020-06-01T00:00:00.000Z' }), TRIAL_OLD, false],
  ['monthly منتهي (أمس)', lic({ type: 'monthly', expiresAt: iso(-1) }), TRIAL_OLD, false],
  ['monthly بلا تاريخ', lic({ type: 'monthly', expiresAt: null }), TRIAL_OLD, false],
  ['DAYS/temporary ساري', lic({ type: 'temporary', expiresAt: iso(7) }), TRIAL_OLD, true],
  ['DAYS/temporary منتهي', lic({ type: 'temporary', expiresAt: iso(-1) }), TRIAL_OLD, false],
  ['full بكود متحقق (state=valid)', lic({ type: 'full', expiresAt: null, state: 'valid' }), TRIAL_OLD, true],
  ['full بلا كود/بلا حالة', lic({ type: 'full', expiresAt: null }), TRIAL_OLD, false],
  ['نوع مجهول منتهي', lic({ type: 'odd', expiresAt: iso(-1) }), TRIAL_OLD, false],
  ['نوع مجهول بلا تاريخ', lic({ type: 'odd', expiresAt: null }), TRIAL_OLD, false],
  ['trial سارية (بدأت ٢٩ يوم)', { activated: false, type: 'trial', machineId: '' }, iso(-29), true],
  ['trial منتهية (بدأت ٣١ يوم)', { activated: false, type: 'trial', machineId: '' }, iso(-31), false]
];

console.log('\n=== بند 36: أي رخصة منتهية تبقى غير صالحة ===\n');

test('١) جدول الأنواع: منتهي ⇒ false · ساري ⇒ true', () => {
  console.log('      ' + 'النوع'.padEnd(42) + '| المتوقع | النتيجة | الحكم');
  const wrong = [];
  for (const [name, license, trialStart, expected] of CASES) {
    const mod = freshModule(trialStart, license);
    const actual = mod.isLicenseValid();
    const ok = actual === expected;
    if (!ok) wrong.push(name + ': متوقع ' + expected + ' وطلع ' + actual);
    console.log('      ' + name.padEnd(40) + '| ' + String(expected).padEnd(7) + '| ' + String(actual).padEnd(7) + '| ' + (ok ? 'سليم' : '✗'));
  }
  assert.deepEqual(wrong, [], 'صفوف غلط:\n        ' + wrong.join('\n        '));
});

test('٢) monthly تحديداً: منتهي مش صالح، وساري صالح (البند اللي اتفتح)', () => {
  assert.equal(freshModule(TRIAL_OLD, lic({ type: 'monthly', expiresAt: '2020-06-01T00:00:00.000Z' })).isLicenseValid(), false, 'monthly منتهي لسه صالح');
  assert.equal(freshModule(TRIAL_OLD, lic({ type: 'monthly', expiresAt: iso(20) })).isLicenseValid(), true, 'monthly ساري بقى غير صالح');
});

test('٣) التجربة ٣٠ يوم ما اتغيّرتش', () => {
  const mod = freshModule(iso(-29), { activated: false, type: 'trial', machineId: '' });
  assert.equal(mod.isLicenseValid(), true);
  assert.equal(mod.getTrialDaysLeft() > 0, true);
  const old = freshModule(iso(-31), { activated: false, type: 'trial', machineId: '' });
  assert.equal(old.isLicenseValid(), false);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (' + passed + '/' + passed + ')' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
