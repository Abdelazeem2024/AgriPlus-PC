/**
 * M-52 — فحص «الشغل غير المحفوظ» البطيء بيسأل، مش بيقفل بصمت.
 *
 * المقيس قبل: `Promise.race` بمهلة 1200 مللي في main.cjs، والنتيجة عند المهلة `false` = «مفيش شغل»
 * ⇒ النافذة تتقفل بلا حوار، وشغل غير محفوظ يضيع على جهاز بطيء أو قاعدة كبيرة.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const { probeUnsavedWork, PROBE_TIMEOUT_MS } = require(path.join(ROOT, 'electron', 'closeProbe.cjs'));

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

await test('الشاشة بتقول فيه شغل ⇒ unsaved', async () => {
  assert.equal(await probeUnsavedWork({ probe: () => true }), 'unsaved');
});

await test('الشاشة بتقول نظيف ⇒ clean', async () => {
  assert.equal(await probeUnsavedWork({ probe: () => false }), 'clean');
});

await test('الفحص بيرمي ⇒ unsaved (الشك لصالح السؤال)', async () => {
  assert.equal(await probeUnsavedWork({ probe: () => { throw new Error('webContents destroyed'); } }), 'unsaved');
});

await test('الفحص بطيء (أكتر من المهلة) ⇒ unsaved، مش إغلاق صامت', async () => {
  const timers = [];
  const verdict = probeUnsavedWork({
    probe: () => new Promise(() => {}), // ما بيردش أبداً
    timeoutMs: PROBE_TIMEOUT_MS,
    setTimer: (fn) => { timers.push(fn); return timers.length - 1; },
    clearTimer: () => {}
  });
  timers.forEach((fn) => fn()); // المهلة عدّت
  assert.equal(await verdict, 'unsaved', 'المهلة اتحوّلت لـ«مفيش شغل» — إغلاق صامت');
});

await test('main.cjs بيستعمل الفحص الجديد مش سباق بيرجع false', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8');
  assert.ok(/probeUnsavedWork/.test(src), 'main.cjs مش بيستعمل probeUnsavedWork');
  // الربط نفسه: النتيجة لازم تتحوّل لـunsaved — مش متغيّر ثابت
  assert.ok(/unsaved = verdict === 'unsaved';/.test(src), 'النتيجة مش موصولة بـunsaved');
  assert.equal(/setTimeout\(\(\) => r\(false\), 1200\)/.test(src), false, 'لسه فيه سباق بيرجع false عند المهلة');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
