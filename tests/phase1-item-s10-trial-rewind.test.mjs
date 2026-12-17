/**
 * المرحلة 1 — البند ص10 (النصف الثاني): الساعة إلى الوراء تُعيد أيام التجربة.
 *
 * العيب: `getTrialDaysLeft` تحسب المنقضي من `trialStart` إلى `Date.now()`، فإرجاع ساعة الجهاز يُعيد
 * الأيام، ومن انتهت تجربته يعمل من جديد. الحكم: الزمن المنقضي لا ينقص. تُحفظ أعلى ساعة رآها الملف
 * الشخصي في التخزين القائم نفسه، والمنقضي يُقاس إليها.
 *
 * الاختبار يشغّل الوحدة الحقيقية (بعد حزمها كما يحزمها التطبيق) على ملف شخصي **يبقى** بين النداءين،
 * كما يبقى في محل حقيقي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص10: الساعة إلى الوراء ===\n');

const esbuild = require('esbuild');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s10-'));
const bundlePath = path.join(outDir, 'storage.cjs');
await esbuild.build({
  entryPoints: [path.join(process.cwd(), 'src', 'db', 'storage.ts')],
  bundle: true, format: 'cjs', platform: 'node', outfile: bundlePath, logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' }
});

/** ملف شخصي واحد يبقى بين النداءات (كما يبقى في المحل) */
function profile(trialStartIso, license) {
  const store = new Map();
  store.set('agri-plus-data', JSON.stringify({ trialStart: trialStartIso, license: license || { activated: false, type: 'trial', machineId: '' } }));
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
  const mod = require(bundlePath);
  return {
    daysAt(clockIso) {
      const realNow = Date.now;
      Date.now = () => Date.parse(clockIso);
      try { return mod.getTrialDaysLeft(); } finally { Date.now = realNow; }
    }
  };
}

await test('ص10.4 ساعة إلى الوراء لا تُعيد أياماً: 12 تبقى 12', () => {
  const p = profile('2026-11-21T10:00:00.000Z');
  const today = p.daysAt('2026-12-09T10:00:00.000Z');
  const rewound = p.daysAt('2026-11-21T10:05:00.000Z');
  console.log('     اليوم: ' + today + ' | بعد إرجاع الساعة: ' + rewound);
  assert.equal(today, 12, 'عدّاد اليوم ليس 12: ' + today);
  assert.equal(rewound, 12, 'إرجاع الساعة أعاد ' + (rewound - today) + ' يوماً');
});

await test('ص10.5 تجربة منتهية تبقى منتهية تحت إرجاع الساعة', () => {
  const p = profile('2026-10-01T10:00:00.000Z');
  const today = p.daysAt('2026-12-09T10:00:00.000Z');
  const rewound = p.daysAt('2026-10-02T10:00:00.000Z');
  console.log('     اليوم: ' + today + ' | بعد الإرجاع: ' + rewound);
  assert.equal(today, 0, 'تجربة منتهية تعطي ' + today);
  assert.equal(rewound, 0, 'التجربة المنتهية عادت إلى ' + rewound + ' يوماً');
});

await test('ص10.6 قفزة إلى الأمام ثم تصحيح لا تُنقص ولا تزيد', () => {
  const p = profile('2026-11-21T10:00:00.000Z');
  const forward = p.daysAt('2027-06-01T10:00:00.000Z');
  const corrected = p.daysAt('2026-12-09T10:00:00.000Z');
  assert.equal(forward, 0, 'قفزة إلى الأمام: ' + forward);
  assert.equal(corrected, 0, 'التصحيح بعد القفزة أعاد ' + corrected + ' — العلامة لم تمنع الزمن من التمدد');
});

await test('ص10.7 العدّاد العادي ما زال ينقص يوماً بيوم، والترخيص الدائم 999', () => {
  const p = profile('2026-11-21T10:00:00.000Z');
  assert.deepEqual([0, 1, 5, 12].map(d => p.daysAt(new Date(Date.parse('2026-12-09T10:00:00.000Z') + d * 86400000).toISOString())), [12, 11, 7, 0]);
  const perm = profile('2026-11-21T10:00:00.000Z', { activated: true, type: 'permanent', machineId: 'M' });
  assert.equal(perm.daysAt('2026-12-09T10:00:00.000Z'), 999);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
