/**
 * tip31 — المساعد الصوتي: خمسة سلوكيات في `src/lib/audioRecorder.ts` كانت بلا أي حارس.
 *
 * الجرد (القارئ A على 20c95f9b): مفيش ملف تست بيستورد الملف ده — الأداة الوحيدة اللي بتلمسه
 * بتقراه كنص. يعني الصفير والرجوع الصوتي (gain = 0)، وحد الـ١٢٠ ثانية، وحالة التسجيل، وتنضيف
 * العُقد — كلهم بلا حارس سلوكي.
 *
 * نوع التيست: **بيشغّل المنتج** — بيحزم الملف الحقيقي، بيدّي له بيئة Web Audio محاكاة، بينادي
 * `startRecording`/`stopRecording` الحقيقيتين، وبيقيس الأثر على البيئة (قيمة الـgain، الرسم
 * البياني للتوصيلات، مؤقت الإيقاف، حالة التسجيل، التنضيف).
 *
 * حدّ القياس: البيئة محاكاة مش متصفح — فالتيست بيثبت **إن الكود بيطلب** الصفير والحد والتنضيف،
 * مش إن الصوت مسموع. المؤقت مزيّف (بنقرا مدّته بدل ما نستنى دقيقتين)، فالمقيس هو الرقم المطلوب
 * من المؤقت مش مرور الوقت الحقيقي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const SRC = path.join(ROOT, 'src', 'lib', 'audioRecorder.ts');
const tmp = path.join(ROOT, `.tip31audio-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [SRC], bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });
const URL_BASE = pathToFileURL(tmp).href;

const realTimers = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
const realGlobals = {
  AudioContext: globalThis.AudioContext,
  window: globalThis.window,
  navigator: globalThis.navigator
};

/** بيئة Web Audio محاكاة: كل عقدة بتسجّل نفسها، وكل توصيل وفصل بيتسجّل. */
function makeEnv({ sampleRate = 16000 } = {}) {
  const log = { gains: [], procs: [], sources: [], closed: 0, tracksStopped: 0, getUserMedia: 0, timers: [], destination: null };

  class FakeGain {
    constructor() { this.gain = { value: 1 }; this.targets = []; this.disconnected = 0; }
    connect(t) { this.targets.push(t); }
    disconnect() { this.disconnected++; }
  }
  class FakeProc {
    constructor() { this.targets = []; this.disconnected = 0; this.onaudioprocess = null; }
    connect(t) { this.targets.push(t); }
    disconnect() { this.disconnected++; }
  }
  class FakeSource {
    constructor() { this.targets = []; this.disconnected = 0; }
    connect(t) { this.targets.push(t); }
    disconnect() { this.disconnected++; }
  }
  class FakeCtx {
    constructor(opts) {
      this.sampleRate = (opts && opts.sampleRate) || 48000;
      this.destination = { isDestination: true };
      log.destination = this.destination;
      this.closed = false;
    }
    createMediaStreamSource() { const s = new FakeSource(); log.sources.push(s); return s; }
    createScriptProcessor() { const p = new FakeProc(); log.procs.push(p); return p; }
    createGain() { const g = new FakeGain(); log.gains.push(g); return g; }
    async close() { this.closed = true; log.closed++; }
  }

  const define = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  define('AudioContext', FakeCtx);
  define('window', { AudioContext: FakeCtx });
  define('navigator', {
    mediaDevices: {
      getUserMedia: async () => {
        log.getUserMedia++;
        return { getTracks: () => [{ stop: () => { log.tracksStopped++; } }] };
      }
    }
  });
  globalThis.setTimeout = (fn, ms) => { const h = { fn, ms, cleared: false }; log.timers.push(h); return h; };
  globalThis.clearTimeout = (h) => { if (h && typeof h === 'object') h.cleared = true; };

  return log;
}

function restoreEnv() {
  globalThis.setTimeout = realTimers.setTimeout;
  globalThis.clearTimeout = realTimers.clearTimeout;
  Object.defineProperty(globalThis, 'AudioContext', { value: realGlobals.AudioContext, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: realGlobals.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: realGlobals.navigator, configurable: true, writable: true });
}

let caseNo = 0;
async function freshModule() {
  caseNo++;
  return import(`${URL_BASE}?case=${caseNo}`);
}

// ١) gain = ٠ بعد بداية التسجيل (منع الرجوع الصوتي / الصفير)
{
  const log = makeEnv();
  const mod = await freshModule();
  await mod.startRecording();
  test('١) الـgain بيتعمل وبيساوي ٠ بعد بداية التسجيل', () => {
    assert.equal(log.gains.length, 1, 'مفيش GainNode واحد اتعمل');
    assert.equal(log.gains[0].gain.value, 0, 'الـgain مش صفر ⇒ رجوع صوتي/صفير في سماعة المحل');
  });
  test('٥) createGain موصول بالوجهة عبر المعالج (المسار كامل)', () => {
    assert.equal(log.procs.length, 1, 'مفيش ScriptProcessor');
    assert.equal(log.sources.length, 1, 'مفيش MediaStreamSource');
    assert.equal(log.sources[0].targets[0], log.procs[0], 'المصدر مش موصول بالمعالج');
    assert.equal(log.procs[0].targets[0], log.gains[0], 'المعالج مش موصول بالـgain');
    assert.equal(log.gains[0].targets[0], log.destination, 'الـgain مش موصول بالوجهة');
  });
  restoreEnv();
}

// ٢) حد التسجيل ١٢٠ ثانية + النداء التلقائي
{
  const log = makeEnv();
  const mod = await freshModule();
  let autoStopped = 0;
  await mod.startRecording(() => { autoStopped++; });
  const limit = log.timers.find((t) => t.ms >= 1000);
  test('٢) مؤقت الإيقاف التلقائي = ١٢٠٬٠٠٠ مللي', () => {
    assert.ok(limit, 'مفيش مؤقت إيقاف تلقائي خالص');
    assert.equal(limit.ms, 120000, `الحد اتغيّر: ${limit.ms}`);
  });
  test('٢ب) لما المؤقت يضرب، onAutoStop بيتنادى مرة واحدة', () => {
    limit.fn();
    assert.equal(autoStopped, 1, 'الإيقاف التلقائي مش بينادي onAutoStop');
  });
  restoreEnv();
}

// ٣) حالة التسجيل: مفيش بداية مزدوجة، وبعد الوقوف تقدر تبدأ تاني
{
  const log = makeEnv();
  const mod = await freshModule();
  await mod.startRecording();
  await mod.startRecording();
  test('٣) بداية تانية وقت التسجيل ما بتفتحش ميكروفون جديد', () => {
    assert.equal(log.getUserMedia, 1, 'التسجيل المزدوج فتح getUserMedia تاني');
  });
  await mod.stopRecording();
  await mod.startRecording();
  test('٣ب) بعد الوقوف، التسجيل بيفتح ميكروفون جديد (الحالة رجعت false)', () => {
    assert.equal(log.getUserMedia, 2, 'الحالة فضلت true بعد الوقوف');
  });
  await mod.stopRecording();
  restoreEnv();
}

// ٤) تنضيف العُقد بعد الوقوف
{
  const log = makeEnv();
  const mod = await freshModule();
  await mod.startRecording();
  const timer = log.timers.find((t) => t.ms >= 1000);
  await mod.stopRecording();
  test('٤) كل العُقد بتتفصل والسياق بيتقفل والميكروفون بيتوقف', () => {
    assert.equal(log.procs[0].disconnected, 1, 'المعالج ما اتفصلش');
    assert.equal(log.gains[0].disconnected, 1, 'الـgain ما اتفصلش');
    assert.equal(log.sources[0].disconnected, 1, 'المصدر ما اتفصلش');
    assert.equal(log.closed, 1, 'السياق ما اتقفلش ⇒ تسريب موارد');
    assert.equal(log.tracksStopped, 1, 'تراكات الميكروفون ما اتوقفتش ⇒ الميكروفون فاضل شغال');
  });
  test('٤ب) مؤقت الإيقاف بيتلغى عند الوقوف اليدوي', () => {
    assert.equal(timer.cleared, true, 'المؤقت فضل شغال بعد الوقوف ⇒ إيقاف مزدوج');
  });
  restoreEnv();
}

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
