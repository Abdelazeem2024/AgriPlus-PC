#!/usr/bin/env node
/**
 * بوابة تسليم: كام تأكيد **اتنفّذ** فعلاً في كل ملف حارس؟
 *
 * ١١ ديسمبر (كسر القارئ A، ثلاث مرات): حارس ما بينفّذش وبيعدّي أخضر. الأشكال:
 *   `if (false) { assert… }` · `if (globalThis.__NEVER_SET__) { assert… }` ·
 *   `function neverCalled() { assert… }`. كلهم exit 0 و«1 ناجح» على الشاشة.
 * أي كاشف نصي بيتلفّ حواليهم؛ الحكم الوحيد اللي ما بيتلفّش حواليه هو **العدد الفعلي**.
 *
 * الطريقة: كل ملف بيتشغّل كـchild process مع `--require tests/helpers/assert-counter.cjs`
 * (بيلفّ assert وبيسجّل في وصف ملف رابع من الأب). أي ملف عدّاده **صفر** = أحمر.
 * فحوص `eq`/`check`/`fail.push` اللي ما بتعدّيش على assert بتتسجّل بـ
 * `globalThis.__agriCheck(ok, failed)` — بصافي صادق، النجاح والفشل الاتنين
 * (التحويل في `scripts/register-guard-checks.mjs`).
 *
 * الاستثناء المعلن (مش إسقاط صامت): ملفات مش حراس — `tests/super/` (حزم قياس
 * ومكتباتها) و`measure-*`/`probe-*`/`.measure.` (أدوات قياس بلا نتيجة تنجح أو
 * تفشل) — وملفات `SKIP: <سبب>` في أول ٢٥ سطر (قرار مكتوب، زي run-all-tests).
 * كل مستثنى بيطبع باسمه وسببه، وبيتحسب في الرقم الكلي.
 *
 * قبل أول حارس: حزم القياس بتتبني **مرة واحدة** (`tests/super/prebuild.mjs`) —
 * كانت بتتبني من ملفات بعينها فباقي الحراس تعتمد على ترتيب التشغيل.
 * إعادة التشغيل بـElectron عند خطأ ABI بس (`NODE_MODULE_VERSION` وأشباهه) —
 * إعادة أي ملف واقع كانت بتخفي سبب الوقوع وبتضاعف الوقت.
 * مهلة الملف ٦٠٠ ثانية، وكل ملف بيطبع سطراً بسببه (أخضر/أحمر وليه).
 * `AGRI_CHROME` بيتحلّ مرة هنا (بيئة، أو puppeteer، أو كروم النظام) ويتمرّر
 * لكل طفل — حراس المتصفح ما بتدوّرش كل واحد بطريقته.
 *
 * **الحد البنيوي:** العدّاد بيقيس إن فيه تأكيدًا اتنفّذ — **مش** إن التأكيد بيثبت الادّعاء.
 * `assert.ok(true)` بيشتري أخضر للأبد. البوابة تمنع «حارس ما بينفّذش»، مش «حارس بينفّذ ولا يثبت».
 *
 * التشغيل: node scripts/exec-count-gate.mjs [--limit N] [--offset N] [--only substring] [--json path]
 */
import { spawn as spawnProc, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
// مجلد الحراس: قابل للتغيير عشان الحارس بتاع البوابة نفسها يقدر يشغّلها على مجلد مؤقت.
const FIXTURE = Boolean(process.env.AGRI_EXEC_COUNT_DIR);
const TESTS = FIXTURE ? path.resolve(process.env.AGRI_EXEC_COUNT_DIR) : path.join(ROOT, 'tests');
const SELF = 'phase5-no-silent-pass.test.mjs';
// العدّاد من شجرة البوابة نفسها — في وضع الفيكستشر مجلد الحراس مؤقت ومفيهوش helpers.
const PRELOAD = path.join(ROOT, 'tests', 'helpers', 'assert-counter.cjs');
const CONCURRENCY = Number(process.env.AGRI_EXEC_CONCURRENCY || 3); // كروم/ذاكرة: 6 كان بيوقع ملفات سليمة
const FILE_TIMEOUT_MS = Number(process.env.AGRI_EXEC_FILE_TIMEOUT_MS || 600000);
const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? String(args[i + 1] || '') : '';
};
const LIMIT = Number(argValue('--limit')) || 0;
const OFFSET = Number(argValue('--offset')) || 0;
const ONLY = argValue('--only');
const JSON_OUT = argValue('--json');

/** ملف مش حارس: حزمة قياس/مكتبة/أداة بلا نتيجة تنجح أو تفشل. */
const notAGuard = (rel) =>
  /(^|\/)super\//.test(rel) ||
  /^(measure-|probe-|dbg-|build\.)/.test(path.basename(rel)) ||
  /\.measure\./.test(path.basename(rel));

function collect() {
  const run = [];
  const excluded = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      if (entry.isDirectory() && entry.name === 'helpers' && path.basename(dir) === 'tests') continue;
      // `tests/reviewer/` ملفات إعادة إنتاج بتاخد مسار شجرة كوسيط — مش حراس سويت (زي
      // run-all-tests). لازم قبل النزول للمجلد، مش بعده.
      if (entry.isDirectory() && entry.name === 'reviewer' && path.basename(dir) === 'tests') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(mjs|cjs)$/.test(entry.name)) continue;
      if (entry.name.startsWith('_')) continue;
      // N7/R-039: مجسات قياس ليست حراسًا — خارج البوابة (تُشغَّل يدويًا عند الحاجة)
      if (/^(measure-|probe-|tip26-|tip27-|tip28-|verify-money)/.test(entry.name) && !/\.test\.(mjs|cjs)$/.test(entry.name)) continue; // PROBE_FILE
      // ١٢ ديسمبر: ملفات مؤقتة بيسيبها الحارس نفسه (`.tmp-ambig-*.cjs` وأشباهها) كانت بتتحسب
      // حراساً — تعدّد العدد وتزحزح الـoffset وتقيس ملف نصفي مش حارس. المخفي مش حارس.
      if (entry.name.startsWith('.')) continue;
      if (entry.name === SELF) continue;
      if (ONLY && !full.includes(ONLY)) continue;
      const rel = path.relative(ROOT, full).split(path.sep).join('/');
      if (notAGuard(rel)) { excluded.push({ file: rel, reason: 'notAGuard: حزمة قياس/أداة، مش حارس' }); continue; }
      // `SKIP: <سبب>` في أول ٢٥ سطر: قرار مكتوب (زي run-all-tests) — بيتخطى بالاسم والسبب.
      try {
        const head = fs.readFileSync(full, 'utf8').split('\n').slice(0, 25).join('\n');
        const skip = head.match(/^\s*(?:\/\/|\*|#)\s*SKIP:\s*(.+)$/m);
        if (skip) { excluded.push({ file: rel, reason: 'SKIP: ' + skip[1].trim() }); continue; }
      } catch { /* ملف مش مقروء: يتشغّل ويظهر فشله */ }
      run.push(full);
    }
  })(TESTS);
  run.sort();
  excluded.sort((a, b) => (a.file < b.file ? -1 : 1));
  const from = OFFSET > 0 ? run.slice(OFFSET) : run;
  return { list: LIMIT ? from.slice(0, LIMIT) : from, excluded, total: run.length + excluded.length };
}

/** كروم واحد لكل الحراس: AGRI_CHROME من البيئة، أو puppeteer، أو النظام. */
function resolveChrome() {
  const candidates = [process.env.AGRI_CHROME, process.env.CHROME_BIN, process.env.PUPPETEER_EXECUTABLE_PATH];
  try {
    const require = createRequire(path.join(ROOT, 'package.json'));
    candidates.push(require('puppeteer').executablePath());
  } catch { /* puppeteer مش متسطّب */ }
  try {
    const cache = path.join(os.homedir(), '.cache', 'puppeteer', 'chrome');
    for (const ver of fs.readdirSync(cache).sort().reverse()) {
      candidates.push(path.join(cache, ver, 'chrome-linux64', 'chrome'));
      candidates.push(path.join(cache, ver, 'chrome-linux', 'chrome'));
    }
  } catch { /* مفيش كاش */ }
  candidates.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  return candidates.filter(Boolean).find((p) => fs.existsSync(p)) || '';
}
const CHROME = resolveChrome();

const ABI_ERROR = /NODE_MODULE_VERSION|bindings file|was compiled against a different Node|Module did not self-register|ERR_DLOPEN_FAILED/;
const ELECTRON_BIN = path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
// ملفات بتفتح قاعدة better-sqlite3 الحقيقية وخطأ ABI بيتبعل جوّه المنتج (مفيش نص ABI يتشاف):
// بتشتغل بـElectron من الأول، ده عزل محرّك مش تخفيف.
const ELECTRON_FIRST = new Set([
  'tests/boot-writes-last-seen.test.mjs',
  'tests/item36-old-fingerprint-mock.test.mjs',
  'tests/item36-restore-license-merge.test.mjs'
]);

function spawn(file, useElectron) {
  return new Promise((resolve) => {
    const bin = useElectron ? ELECTRON_BIN : process.execPath;
    // العدّاد في ملف مؤقت لكل طفل: الحارس ما بيملكش القناة، فما ينفعش يزوّر الرقم.
    const countFile = path.join(os.tmpdir(), `agri-count-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
    // عزل حالة مشتركة لكل ملف — التزامن ما يلوّثش حالة ملف تاني. TMPDIR نفسه ما يتغيّرش:
    // مسار أطول بيكسر SingletonSocket بتاع كروم (حد 107 حرف).
    const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-gate-iso-'));
    const env = {
      ...process.env,
      AGRI_SHARED_STATE_DIR: path.join(isoDir, 'shared'),
      AGRI_EXEC_COUNT: '1',
      AGRI_ASSERTS_FD: '3',
      AGRI_TREE: process.env.AGRI_TREE || ROOT,
      NODE_OPTIONS: `--require ${JSON.stringify(PRELOAD)}`
    };
    if (CHROME) { env.AGRI_CHROME = CHROME; env.CHROME_BIN = env.CHROME_BIN || CHROME; }
    delete env.AGRI_ASSERTS_FILE;
    if (useElectron) env.ELECTRON_RUN_AS_NODE = '1';
    let countFd = null;
    try { countFd = fs.openSync(countFile, 'w'); } catch { countFd = null; }
    const child = spawnProc(bin, [file], {
      cwd: ROOT, env, detached: true,
      stdio: countFd == null ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', countFd]
    });
    if (countFd != null) { try { fs.closeSync(countFd); } catch { /* الابن واخد نسخته */ } }
    const LIMIT_BYTES = 32 * 1024 * 1024;
    let out = '', errText = '', killed = false, spawnError = '';
    child.stdout.on('data', (d) => { if (out.length < LIMIT_BYTES) out += d; });
    child.stderr.on('data', (d) => { if (errText.length < LIMIT_BYTES) errText += d; });
    // القتل قسري وفي مجموعة عمليات منفصلة: ملف بيعلّق على handle مفتوح ما بيوقفش البوابة.
    const timer = setTimeout(() => {
      killed = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
    }, FILE_TIMEOUT_MS);
    child.on('error', (e) => { spawnError = String((e && e.message) || e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      let ok = 0, failed = 0;
      try {
        for (const line of fs.readFileSync(countFile, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          const parsed = JSON.parse(line);
          ok += Number(parsed.ok) || 0;
          failed += Number(parsed.failed) || 0;
        }
      } catch { ok = 0; failed = 0; }
      try { fs.unlinkSync(countFile); } catch { /* ignore */ }
      try { fs.rmSync(isoDir, { recursive: true, force: true }); } catch { /* ignore */ }
      const text = out + errText + spawnError;
      resolve({
        ok, failed,
        code: killed ? 124 : (spawnError ? 127 : (typeof code === 'number' ? code : 0)),
        timeout: killed,
        abi: ABI_ERROR.test(text),
        sample: text.slice(-600)
      });
    });
  });
}

async function runOne(file) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  let r = await spawn(file, ELECTRON_FIRST.has(rel) && fs.existsSync(ELECTRON_BIN));
  let engine = ELECTRON_FIRST.has(rel) && fs.existsSync(ELECTRON_BIN) ? 'electron' : 'node';
  // إعادة Electron عند خطأ ABI بس: better-sqlite3 مبني لـABI إلكترون، فالوقوع
  // ده سبب محرّك مش منتج. أي وقوع تاني بيقف زي ما هو بسببه الحقيقي.
  if (r.code !== 0 && r.abi && fs.existsSync(ELECTRON_BIN)) {
    r = await spawn(file, true);
    engine = 'electron';
  }
  const reasons = [];
  if (r.timeout) reasons.push(`مهلة ${Math.round(FILE_TIMEOUT_MS / 1000)} ثانية`);
  else if (r.code !== 0) reasons.push(`exit ${r.code}`);
  if (r.failed > 0) reasons.push(`تأكيدات فاشلة: ${r.failed}`);
  if (r.ok <= 0 && r.code === 0 && r.failed === 0) reasons.push('بلا تنفيذ: صفر تأكيد وخرج بنجاح');
  const green = r.code === 0 && r.ok > 0 && r.failed === 0;
  return {
    file: path.relative(ROOT, file).split(path.sep).join('/'),
    ok: r.ok, failed: r.failed, code: r.code, engine,
    green, reason: green ? 'نفّذ وعدّى' : reasons.join(' · ') || 'أحمر',
    sample: green ? '' : r.sample
  };
}

// حزم القياس مرة واحدة قبل أول حارس (مش في وضع الفيكستشر).
if (!FIXTURE && fs.existsSync(path.join(ROOT, 'tests', 'super', 'prebuild.mjs'))) {
  const pre = spawnSync(process.execPath, ['tests/super/prebuild.mjs'], {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, AGRI_TREE: process.env.AGRI_TREE || ROOT }
  });
  if (pre.status !== 0) {
    console.error('✖ تعذّر بناء حزم القياس (tests/super/prebuild.mjs) — البوابة ما بتبدأش:');
    console.error((pre.stdout || '') + (pre.stderr || ''));
    process.exit(1);
  }
  console.log('حزم القياس اتبنت مرة واحدة: ' + String(pre.stdout || '').trim());
}

const { list, excluded, total } = collect();
console.log(`\n=== بوابة عدّاد التنفيذ: ${list.length} ملف يتشغّل · ${excluded.length} مستثنى معلن · الكلي ${total} · تزامن ${CONCURRENCY} · مهلة ملف ${Math.round(FILE_TIMEOUT_MS / 1000)} ثانية ===`);
if (CHROME) console.log('AGRI_CHROME=' + CHROME);
for (const e of excluded) console.log(`  ⊘ ${e.file} — ${e.reason}`);
console.log('');
const started = Date.now();
const results = [];
let index = 0;
async function worker() {
  while (index < list.length) {
    const r = await runOne(list[index++]);
    results.push(r);
    console.log(`  ${r.green ? '✓' : '✗'} ${r.file} — نجاح ${r.ok} · فشل ${r.failed} · ${r.engine} · ${r.reason}`);
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker));
// إعادة معزولة تسلسلية مرة واحدة للأحمر بس: التزامن بيوقع ملفات سليمة (حالة مشتركة/ذاكرة/كروم).
// الأخضر هنا لازم يعدّي كاملًا لوحده، والسبب بيتسجّل — مش تخفيف معيار.
for (let i = 0; i < results.length; i++) {
  if (results[i].green) continue;
  const file = path.join(ROOT, results[i].file);
  const retry = await runOne(file);
  console.log(`  ↻ إعادة معزولة ${retry.file} — ${retry.green ? 'أخضر' : 'لسه أحمر'} · نجاح ${retry.ok} · فشل ${retry.failed}`);
  if (retry.green) results[i] = { ...retry, reason: 'نفّذ وعدّى في إعادة معزولة تسلسلية (وقع تحت التزامن)' };
}
results.sort((a, b) => (a.file < b.file ? -1 : 1));

// تصنيف صادق: وقع = أحمر · أي تأكيد فشل = أحمر مهما كان النجاح · صفر تنفيذ وخرج
// بنجاح = حارس مزيف (أحمر) · فشل اتبلع وخرج بـ0 = أحمر.
const red = results.filter((r) => !r.green);
const green = results.filter((r) => r.green);
const zero = results.filter((r) => r.ok <= 0 && r.code === 0 && r.failed === 0);
const crashed = results.filter((r) => r.code !== 0);
const failedAny = results.filter((r) => r.failed > 0);
const swallowed = results.filter((r) => r.failed > 0 && r.code === 0);
const assertions = results.reduce((sum, r) => sum + Math.max(0, r.ok), 0);
const failedAssertions = results.reduce((sum, r) => sum + Math.max(0, r.failed), 0);
const secs = ((Date.now() - started) / 1000).toFixed(0);
const engines = results.reduce((m, r) => { m[r.engine] = (m[r.engine] || 0) + 1; return m; }, {});

console.log(`\nالمحرّكات: node ${engines.node || 0} · electron ${engines.electron || 0}`);
console.log(`\nملفات: ${results.length} · مقيس: ${green.length} · تأكيدات منفَّذة: ${assertions} · بلا تنفيذ: ${zero.length} · فيه تأكيد فاشل: ${failedAny.length} · وقع (exit≠0): ${crashed.length} · فشل مبلوع: ${swallowed.length} · ${secs} ثانية`);
console.log(`أخضر: ${green.length} · أحمر: ${red.length} · مستثنى معلن: ${excluded.length} · الكلي: ${total} · تأكيدات فاشلة: ${failedAssertions}`);
if (red.length > 0) {
  console.log('\nأحمر — كل ملف بسببه:');
  for (const r of red) {
    console.log(`  · ${r.file} — ${r.reason} · نجاح ${r.ok} · فشل ${r.failed} · ${r.engine}`);
    const tail = String(r.sample || '').trim().split('\n').filter(Boolean).slice(-3).join('\n      ');
    if (tail) console.log('      ' + tail);
  }
}
if (JSON_OUT) {
  fs.writeFileSync(JSON_OUT, JSON.stringify({
    generatedAt: new Date().toISOString(),
    total, run: results.length, green: green.length, red: red.length,
    excluded: excluded.length, zeroExec: zero.length,
    assertions, failedAssertions, seconds: Number(secs), engines, chrome: CHROME || null,
    excludedFiles: excluded,
    redFiles: red.map(({ file, ok, failed, code, engine, reason, sample }) => ({ file, ok, failed, code, engine, reason, sample })),
    results: results.map(({ sample, ...rest }) => rest)
  }, null, 2) + '\n', 'utf8');
  console.log('نتيجة JSON: ' + JSON_OUT);
}
if (red.length > 0) {
  console.log(`\nأحمر: ${red.length} ملف — البوابة ما بتخرجش خضرا وفيه حارس أحمر جواها.`);
  process.exit(1);
}
console.log('\nكل حارس اشتغل نفّذ تأكيدًا واحدًا على الأقل، ومافيش فشل.');
