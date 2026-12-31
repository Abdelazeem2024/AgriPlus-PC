#!/usr/bin/env node
/**
 * المدخل الرسمي لـ`npm test`: بياخد قايمة الملفات من الشجرة نفسها، مش من سطر مكتوب بإيد.
 *
 * السبب: كان `"test"` في package.json سلسلة تسعة ملفات مكتوبة بالاسم. أي تست جديد بيتضاف
 * في tests/ كان بيبقى بوابة موجودة وشغالة ومحدش بينادي عليها — والشجرة كلها تفضل خضرا
 * وهي فيها تست أحمر. الرقم اللي بيتقال لازم يطلع من الشجرة.
 *
 * بيلف على tests/*.mjs وtests/*.cjs، كل ملف في عملية node مستقلة (timeout دقيقتين)، ولو
 * الملف وقع بـNODE_MODULE_VERSION (better-sqlite3 مبني لـABI تاني) بيعيده ببايندري إلكترون
 * نفسه. بيطبع سطر لكل ملف، والمجموع في الآخر، وبيرجع 1 لو أي ملف فشل.
 *
 * مش بيتطلب إن الشجرة نضيفة: المدخل ده لازم يقدر يقول «أحمر» على شجرة متحوّلة. بس بيطبع
 * الـcommit وعدد الملفات المعدّلة في الأول، فاللوج ما بيدّعيش إنه قاس shas مطابق.
 */
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);

// ١١ ديسمبر (كسر القارئ A): كان `readdirSync('tests')` بلا مجلدات فرعية، فـ`tests/reviewer/`
// (٤٧ ملف) كان بيتفحص من حارس الحراس بس **وما بيتنفّذش** في `npm test`. دلوقتي بينزل المجلدات،
// وبيستثني نفس استثناءات حارس الحراس بالحرف: `tests/helpers/` مكتبات، و`_x` عُرف المكتبات.
function collectTests(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'helpers' && path.basename(dir) === 'tests') continue;
      // `tests/reviewer/` مش حراس سويت: كل ملف بياخد **مسار شجرة مستخرجة** كوسيط
      // (`usage: node repro-….cjs <path-to-tree>`) وبقيس على شجرة تانية — تشغيله بلا وسيط
      // بيطبع الاستخدام ويخرج ١. المدقق بيشغّله بإيده. استثناء مكتوب، مش إسقاط.
      if (entry.name === 'reviewer' && path.basename(dir) === 'tests') continue;
      out.push(...collectTests(full));
      continue;
    }
    if (!/\.(mjs|cjs)$/.test(entry.name)) continue;
    if (entry.name.startsWith('_')) continue;
      // N7/R-039: مجسات قياس ليست حراسًا — خارج البوابة (تُشغَّل يدويًا عند الحاجة)
      if (/^(measure-|probe-|tip26-|tip27-|tip28-|verify-money)/.test(entry.name) && !/\.test\.(mjs|cjs)$/.test(entry.name)) continue; // PROBE_FILE
    // PC-045 (قرار ١٤ ديسمبر): ملف بيقول `SKIP: <سبب>` في أول ٢٥ سطر بيتخطى **بالاسم والسبب** —
    // مش أحمر دائم ومش حذف بالسكوت. السبب لازم يكون قرار مكتوب (زي ميزة اتشالت بحكم المالك).
    try {
      const head = readFileSync(full, 'utf8').split('\n').slice(0, 25).join('\n');
      const skip = head.match(/^\s*(?:\/\/|\*|#)\s*SKIP:\s*(.+)$/m);
      if (skip) { skipped.push({ file: path.relative(root, full).split(path.sep).join('/'), reason: skip[1].trim() }); continue; }
    } catch { /* ملف مش مقروء: يتجمّع عادي ويظهر فشله */ }
    out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out;
}

const skipped = [];
const files = collectTests(path.join(root, 'tests')).sort();
if (process.argv.length === 3 && process.argv[2] === '--list') {
  console.log(JSON.stringify([...files, ...skipped.map(x => x.file)].sort()));
  process.exit(0);
}

const git = (args) => spawnSync('git', args, { encoding: 'utf8' }).stdout?.trim() ?? '';
const commit = git(['rev-parse', 'HEAD']) || '(مفيش git)';
const dirty = git(['status', '--porcelain']).split('\n').filter(Boolean).length;

// PC-118 (قرار ١٤ ديسمبر): البيان بيتولّد في **البناء بس**. مشغّل الاختبارات كان بيعيد توليده،
// فالبيان بقى يوثّق لحظة الاختبار مش لحظة التسليم — وأي تعديل على electron/*.cjs بعد البناء
// كان بيتشهد له بالسلامة (بيلغي حماية PC-031). الاختبارات **بتتحقق** من البيان من غير ما تكتبه،
// ولو فيه فرق بتفشل وتقول: أعد البناء.
// منخفض ٤٣: زيب مصدر بلا dist — البوابة تبني الباندل أولًا (ختم ثم vite ثم
// بيان) فتصبح حراس dist ممكنة، أو تتخطاها بالاسم والسبب إن تعذّر البناء
// (لا node_modules). لا أحمر لغياب باندل ولا تخطٍّ صامت.
// كل حارس يقرأ dist فعلًا (مسح مصدره) لا قائمة يدوية تنسى الجديد.
const DIST_GUARDS = [...new Set([
  'tests/phase4-trial-expiry-midwork.test.mjs',
  'tests/tip30-dark-follows-class.test.mjs',
  'tests/tip30-dist-freshness-gate.test.mjs',
  'tests/tip30-font-fallback-warning.test.mjs',
  ...files.filter((f) => {
    try { return /dist\/(assets|index\.html)/.test(readFileSync(f, 'utf8')); } catch { return false; }
  })
])];
let distReady = existsSync('dist/assets');
if (!distReady && existsSync('node_modules/vite/bin/vite.js')) {
  console.log('# dist غائب — بناء الباندل قبل الحراس (منخفض ٤٣)');
  let buildOk = true;
  for (const step of [['scripts/build-stamp.cjs'], ['node_modules/vite/bin/vite.js', 'build'], ['scripts/build-integrity-manifest.cjs']]) {
    const r = spawnSync(process.execPath, step, { encoding: 'utf8' });
    if (r.status !== 0) { console.error((r.stdout || '') + (r.stderr || '')); buildOk = false; break; }
  }
  // بناء فاشل جزئيًا لا يُقاس كأنه باندل: حراس dist تُتخطى بالاسم.
  distReady = buildOk && existsSync('dist/assets');
}
const distSkips = [];
if (!distReady) {
  for (const f of DIST_GUARDS) {
    const i = files.indexOf(f);
    if (i >= 0) { files.splice(i, 1); distSkips.push({ file: f, reason: 'dist غائب وتعذّر بناؤه (لا node_modules/vite) — حارس باندل متخطى بالاسم' }); }
  }
  skipped.push(...distSkips);
}
if (existsSync('scripts/assert-integrity-manifest.cjs') && distReady) {
  const verify = spawnSync('node', ['scripts/assert-integrity-manifest.cjs'], { encoding: 'utf8', env: { ...process.env, AGRI_MANIFEST_ONLY: '1' } });
  if (verify.status !== 0) {
    // التشخيص بالكود اللي رجع من الفحص، مش تخمين: ٢ = الباندل مش متبني، غيره = بيان/بصمات.
    console.error(verify.status === 2
      ? '✖ البوابة ما بتبدأش: الباندل مش متبني (مفيش dist/assets/*.js) — شغّل npm run build الأول.'
      : '✖ البوابة ما بتبدأش: البيان مش مطابق للملفات (ملف اتغيّر بعد البناء) — أعد البناء.');
    console.error((verify.stdout || '') + (verify.stderr || ''));
    process.exit(1);
  }
}

// ١٥ ديسمبر: كاش حزم القياس (`/tmp/agri-super/<tree>`) كان بيتبني من ٣ ملفات بس بتنادي `buildAll`،
// فأي ملف تاني بيعتمد على ترتيب التشغيل. خطوة واحدة هنا تبني كل الحزم قبل أول ملف — البوابة تبقى
// مستقلة عن الترتيب وقابلة للنقل.
if (existsSync('tests/super/prebuild.mjs')) {
  const pre = spawnSync('node', ['tests/super/prebuild.mjs'], { encoding: 'utf8', env: { ...process.env, AGRI_TREE: process.env.AGRI_TREE || root } });
  if (pre.status !== 0) {
    console.error('✖ تعذّر بناء حزم القياس (tests/super/prebuild.mjs):');
    console.error((pre.stdout || '') + (pre.stderr || ''));
    process.exit(1);
  }
}

const electronBin = process.platform === 'win32'
  ? path.join('node_modules', 'electron', 'dist', 'electron.exe')
  : path.join('node_modules', 'electron', 'dist', 'electron');

const summaryOf = (out) => {
  const m = out.match(/النتيجة:.*|Results:.*|\d+ passed, \d+ failed/g);
  return m ? m[m.length - 1] : '(مفيش سطر نتيجة)';
};

// The normal gate is serial because some guards share fixtures. Independent subsets can opt into jobs.
const argv = process.argv.slice(2);
function option(name, fallback, max) {
  const i = argv.findIndex(a => a === name || a.startsWith(`${name}=`));
  if (i < 0) return fallback;
  const inline = argv[i].includes('=');
  const value = Number(inline ? argv[i].split('=')[1] : argv[i + 1]);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${name}`);
  argv.splice(i, inline ? 1 : 2);
  return value;
}
const jobs = option('--jobs', 1, 32);
const timeoutMs = option('--timeout-ms', 600000, 600000);
const windowMs = option('--window-ms', Infinity, 600000);
const known = new Set([...files, ...skipped.map(x => x.file)]);
for (const file of argv) if (!known.has(file)) throw new Error(`Not a gate test: ${file}`);
const selected = argv.length ? [...new Set(argv)].filter(f => files.includes(f)) : files;
const selectedSkips = argv.length ? skipped.filter(x => argv.includes(x.file)) : skipped;

function runChild(binary, file, env) {
  return new Promise(resolve => {
    const posix = process.platform !== 'win32';
    const child = spawn(binary, [file], { env, detached: posix, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const cap = 1024 * 1024;
    const stdout = new StringDecoder('utf8');
    const stderr = new StringDecoder('utf8');
    let out = '', err = '', status = 'exit', spawnError = '';
    child.stdout.on('data', b => { out = (out + stdout.write(b)).slice(-cap); });
    child.stderr.on('data', b => { err = (err + stderr.write(b)).slice(-cap); });
    const kill = () => {
      if (!child.pid) return;
      try { if (posix) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') spawnError = error.message; }
    };
    const clock = setTimeout(() => {
      status = 'timeout';
      kill();
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    child.once('error', e => { status = 'error'; spawnError = e.message; });
    child.once('close', (code, signal) => {
      clearTimeout(clock);
      resolve({ code, signal, status, spawnError, out: out + stdout.end() + '\n' + err + stderr.end() });
    });
  });
}

const abiError = /NODE_MODULE_VERSION|bindings file|was compiled against a different Node|Module did not self-register|ERR_DLOPEN_FAILED/;
async function runOne(f) {
  const env = { ...process.env, AGRI_TREE: process.env.AGRI_TREE || process.cwd() };
  let r = await runChild(process.execPath, f, env);
  let runner = 'node';
  if (r.status === 'exit' && r.code !== 0 && abiError.test(r.out) && existsSync(electronBin)) {
    r = await runChild(path.resolve(electronBin), f, { ...env, ELECTRON_RUN_AS_NODE: '1' });
    runner = 'electron';
  }
  const skip = r.status === 'exit' && (r.code === 77 || r.code === 2) && r.out.match(/^SKIP:[ \t]+(\S.*)$/m);
  const rc = r.status === 'timeout' ? 124 : r.code ?? 1;
  let kind = r.status === 'timeout' ? 'TIMEOUT' : rc === 0 ? 'PASS' : 'FAIL';
  if (skip) kind = 'SKIP';
  const summary = skip ? skip[1].trim() : summaryOf(r.out);
  const diagnostic = [r.signal, r.spawnError, kind === 'TIMEOUT' ? `${timeoutMs} ms` : ''].filter(Boolean).join(', ');
  return { f, rc, runner, kind, summary, diagnostic };
}

console.log(`# npm test | commit=${commit} | selected=${selected.length + selectedSkips.length} | jobs=${jobs} | dirty=${dirty}`);
const results = [];
function record(result) {
  results.push(result);
  const { f, rc, runner, kind, summary, diagnostic } = result;
  console.log(`${f} | ${kind} | rc=${rc} | runner=${runner} | ${summary}${diagnostic ? ` | ${diagnostic}` : ''}`);
}
for (const sk of selectedSkips) record({ f: sk.file, kind: 'SKIP', rc: 0, runner: 'none', summary: sk.reason });
let next = 0;
const stopDispatchAt = performance.now() + windowMs;
async function worker() {
  while (next < selected.length && performance.now() < stopDispatchAt) record(await runOne(selected[next++]));
}
await Promise.all(Array.from({ length: Math.min(jobs, selected.length) }, worker));
const count = kind => results.filter(r => r.kind === kind).length;
const deferred = selected.length + selectedSkips.length - results.length;
console.log(`# TOTAL | pass=${count('PASS')} | fail=${count('FAIL')} | timeout=${count('TIMEOUT')} | skip=${count('SKIP')} | total=${results.length} | deferred=${deferred}`);
for (const r of results) if (r.kind === 'FAIL' || r.kind === 'TIMEOUT') console.log(`# ${r.kind} ${r.f}`);
process.exitCode = count('FAIL') || count('TIMEOUT') ? 1 : deferred ? 3 : 0;
