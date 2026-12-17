/**
 * M-97 — قفل بيانات الأرباح بيتقفل تلقائياً بعد ٥ دقايق خمول.
 *
 * المقيس قبل: `profitUnlocked` بيفضل `true` لحد ما المستخدم يدوس زرار القفل، فجهاز محل مفتوح
 * على الشاشة بيسيب الأرباح مكشوفة. القرار: قفل تلقائي بعد ٥ دقايق خمول.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import os from 'node:os';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `profitlock-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/profitLock.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const mod = await import(out);
const { createProfitIdleLock, PROFIT_UNLOCK_IDLE_MS } = mod;

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

// مؤقتات مزيفة: بنحرّك الزمن بإيدينا
const fakeTimers = () => {
  let now = 0, seq = 1;
  const jobs = new Map();
  return {
    timers: {
      set: (fn, ms) => { const id = seq++; jobs.set(id, { at: now + ms, fn }); return id; },
      clear: (id) => { jobs.delete(id); }
    },
    advance: (ms) => {
      now += ms;
      for (const [id, job] of [...jobs.entries()]) {
        if (job.at <= now) { jobs.delete(id); job.fn(); }
      }
    }
  };
};

test('٥ دقايق خمول ⇒ القفل بيتقفل', () => {
  const f = fakeTimers();
  let locked = 0;
  const lock = createProfitIdleLock({ onLock: () => { locked++; }, timers: f.timers });
  lock.arm();
  f.advance(PROFIT_UNLOCK_IDLE_MS - 1000);
  assert.equal(locked, 0, 'اتقفل قبل الخمس دقايق');
  f.advance(2000);
  assert.equal(locked, 1, 'ما اتقفلش بعد خمس دقايق خمول');
});

test('نشاط بيرجّع العدّاد — مفيش قفل وهناك نشاط', () => {
  const f = fakeTimers();
  let locked = 0;
  const lock = createProfitIdleLock({ onLock: () => { locked++; }, timers: f.timers });
  lock.arm();
  for (let i = 0; i < 6; i++) { f.advance(4 * 60 * 1000); lock.arm(); } // نشاط كل ٤ دقايق
  assert.equal(locked, 0, 'اتقفل والمستخدم نشِط');
  f.advance(PROFIT_UNLOCK_IDLE_MS + 1000);
  assert.equal(locked, 1, 'ما اتقفلش بعد ما النشاط وقف');
});

test('dispose بيلغي القفل (المكوّن قفل يدوي أو اتشال)', () => {
  const f = fakeTimers();
  let locked = 0;
  const lock = createProfitIdleLock({ onLock: () => { locked++; }, timers: f.timers });
  lock.arm();
  lock.dispose();
  f.advance(PROFIT_UNLOCK_IDLE_MS * 2);
  assert.equal(locked, 0, 'اتقفل بعد dispose');
});

test('المكوّن بيستعمل القفل التلقائي (مش state مفتوح بلا مؤقت)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/AIAssistant.tsx'), 'utf8');
  assert.ok(/createProfitIdleLock/.test(src), 'AIAssistant مش بيستعمل القفل التلقائي');
  assert.ok(/onLock: \(\) => setProfitUnlocked\(false\)/.test(src), 'القفل مش بيقفل الحالة');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
