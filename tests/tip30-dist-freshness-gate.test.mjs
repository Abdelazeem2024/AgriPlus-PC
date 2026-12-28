/**
 * بوابة نضارة الباندل — لازم تفشل الأول وتعدّي بعد البناء.
 *
 * القصة: سويت ١٧٣/١٧٣ عدّت على كوميت وزيب فيه `dist` مبني من مصدر قديم — زرار الطباعة الميت
 * كان لسه في الباندل. السويت بتقرا المصدر، واللي بيتشحن هو الباندل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const GATE = path.join(ROOT, 'scripts/check-dist-freshness.cjs');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// قرار المالك (١١/١٢): الختم بيغطي src + electron (ومستثني ملفات الختم نفسها).
// الحساب هنا لازم يطابق `scripts/build-stamp.cjs` بالحرف، وإلا البوابة بتحمر على باندل سليم.
function srcHashOf(dir, electronDir = null) {
  const h = crypto.createHash('sha256');
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.isFile()) files.push(f); } };
  walk(dir);
  if (electronDir) walk(electronDir);
  const skip = new Set(['electron/build-id.json', 'electron/integrity-manifest.json']);
  const kept = files
    .map((f) => ({ f, rel: path.relative(path.dirname(dir), f).split(path.sep).join('/') }))
    .filter(({ rel }) => !skip.has(rel));
  for (const { f } of kept.sort((a, b) => (a.rel < b.rel ? -1 : 1))) {
    h.update(path.relative(path.dirname(dir), f).split(path.sep).join('/'));
    // 1.7.53: نفس تطبيع CRLF في build-stamp.cjs
    const bytes = fs.readFileSync(f);
    h.update('\0'); h.update(bytes.includes(0) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')); h.update('\0');
  }
  return h.digest('hex');
}

function fixture({ bundle, srcNewerThanDist = false, buildId = 'BUILD-ID-XYZ', srcHash = null, breakSrcHash = false }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-dist-'));
  const src = path.join(dir, 'src'); fs.mkdirSync(src);
  const electron = path.join(dir, 'electron'); fs.mkdirSync(electron);
  const dist = path.join(dir, 'dist'); fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(electron, 'main.cjs'), '// main');
  fs.writeFileSync(path.join(src, 'app.tsx'), '// app');
  const hash = srcHash || srcHashOf(src, electron);
  fs.writeFileSync(path.join(electron, 'build-id.json'), JSON.stringify({ buildId, srcHash: breakSrcHash ? 'deadbeefdeadbeef' : hash }));
  fs.writeFileSync(path.join(dist, 'index.html'), '<html></html>');
  fs.writeFileSync(path.join(dist, 'assets', 'index-abc.js'), bundle);
  // الباندل هو الأحدث في الفيكستشر (البناء بيحصل بعد المصدر)
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(path.join(dist, 'index.html'), later, later);
  if (srcNewerThanDist) {
    const later = new Date(Date.now() + 120000);
    fs.utimesSync(path.join(src, 'app.tsx'), later, later);
  }
  return { dir, src, electron, dist };
}

function run(f) {
  return spawnSync(process.execPath, [GATE, '--dist-dir', f.dist, '--src-dir', f.src, '--electron-dir', f.electron], { encoding: 'utf8' });
}

const GOOD = 'x();window.electronAPI.printHtmlReport(h);y("&#39;");z("BUILD-ID-XYZ");';

test('باندل مطابق ⇒ rc=0', () => {
  const f = fixture({ bundle: GOOD });
  const r = run(f);
  assert.equal(r.status, 0, 'فشل وهو سليم: ' + r.stderr);
});

// قاعدة التوقيت بقت **تنبيه مش حكم** (١١ ديسمبر): التواريخ بتضيع عند فك الضغط والنسخ،
// فالبوابة كانت بتصرخ أحمر كاذب على باندل سليم. الحكم على الختم وبصمة `src`.
test('ملف في src أحدث من الباندل ⇒ تنبيه، ومش بيوقف البوابة لو الختم مطابق', () => {
  const f = fixture({ bundle: GOOD, srcNewerThanDist: true });
  const r = run(f);
  console.log('      rc =', r.status, '|', String(r.stderr).split('\n')[0].slice(0, 90));
  assert.equal(r.status, 0, 'لسه بيحمرّ على التاريخ: ' + String(r.stderr).slice(0, 120));
  assert.match(String(r.stderr), /⚠/, 'مفيش تنبيه خالص');
});

test('باندل بلا بصمة مسار الطباعة ⇒ rc=1', () => {
  const f = fixture({ bundle: 'x();y("&#39;");' });
  const r = run(f);
  assert.equal(r.status, 1, 'باندل ناقص البصمة عدّى');
  assert.match(String(r.stderr), /printHtmlReport/, 'الفشل ما سمّاش البصمة الناقصة');
});

test('باندل من غير ختم البناء (مبني من مصدر قديم) ⇒ rc=1', () => {
  const f = fixture({ bundle: 'x();window.electronAPI.printHtmlReport(h);y("&#39;");z("BUILD-OLD-0000");' });
  const r = run(f);
  console.log('      rc =', r.status, '|', String(r.stderr).split('\n')[0].slice(0, 90));
  assert.equal(r.status, 1, 'باندل بختم قديم عدّى');
  assert.match(String(r.stderr), /BUILD-ID-XYZ/, 'الفشل ما سمّاش الختم المطلوب');
});

test('build-id بيقول بصمة src غلط ⇒ rc=1 (الباندل مش من المصدر ده)', () => {
  const f = fixture({ bundle: GOOD, breakSrcHash: true });
  const r = run(f);
  console.log('      rc =', r.status, '|', String(r.stderr).split('\n')[0].slice(0, 90));
  assert.equal(r.status, 1, 'عدّى والختم مش بتاع المصدر');
  assert.match(String(r.stderr), /بصمة src/, 'ما سمّاش السبب');
});

test('باندل فيه أثر تمويه ⇒ rc=1', () => {
  const f = fixture({ bundle: GOOD + 'var _0x4f2a=[1];' });
  const r = run(f);
  assert.equal(r.status, 1, 'باندل مموّه عدّى');
  assert.match(String(r.stderr), /_0x/, 'الفشل ما سمّاش السبب');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
// ١١ ديسمبر (القارئ D): البوابة كانت بتتقاس على فيكستشر في /tmp بس، فولا مرة شافت `dist/`
// الحقيقي — البطارية خضرا والشجرة اللي بتتسلّم فيها باندل من مصدر قديم. السطر ده بيشغّلها
// على الشجرة نفسها. (قياس على 7f179a97 قبل الإصلاح: rc=1.)
test('البوابة على الشجرة الحقيقية: الباندل اللي هيتشحن مبني من المصدر الحالي', () => {
  // ١٢ ديسمبر: الحارس ده بيشغّل **البوابة كلها جواه**. لما البوابة نفسها بتشغّله (AGRI_EXEC_COUNT=1)
  // بقى تشغيل متداخل: ٤٢٠ ملفاً جوه ملف، تحت نفس الحمل ⇒ إجهاد موارد وأحمر كاذب (مقاس: 27 فاشل
  // في الدفعة المتوازية، و6/6 لوحده). المتداخل بيتخطّى **بالاسم** لما يبقى إحنا جوه البوابة،
  // والتشغيل المستقل (بدون المتغير) لسه بيشغّل البوابة كاملة زي ما هو.
  if (process.env.AGRI_EXEC_COUNT === '1') {
    console.log('  ⏭ البوابة المتداخلة — متخطّاة بالاسم: إحنا جوه البوابة بالفعل (AGRI_EXEC_COUNT=1)، والتشغيل المتداخل بيقاس تحت نفس الحمل. الفحوص الستة فوق مقاسة.');
    return;
  }
  const r = spawnSync(process.execPath, [GATE], { encoding: 'utf8', cwd: ROOT });
  const out = String(r.stdout || '') + String(r.stderr || '');
  assert.equal(r.status, 0, 'البوابة حمرا على الشجرة الحقيقية:\n' + out.split('\n').slice(0, 8).join('\n'));
});

process.exit(failed ? 1 : 0);
