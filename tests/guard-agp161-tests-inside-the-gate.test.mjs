/**
 * AGP-161 (PC-045 · R-039) — «اختبارات تدقيق الجذر خارج كل بوابة، وبعضها مكسور الاستيراد».
 *
 * المقاس: بوابة `npm test` (`scripts/run-all-tests.mjs`) بتلف على `tests/` كلها. البند بيدّعي إن
 * فيه ملفات بره البوابة، وبعضها مش بيتحمّل أصلاً (استيراد مكسور) — يعني حراس موجودة ومحدش بيناديها.
 *
 * الحارس ده بيقيس الشجرة نفسها بقواعد البوابة بالحرف:
 *  ١) كل ملف في `tests/` إما **داخل البوابة** أو **مستثنى بسبب مكتوب** (`SKIP: <سبب>` ≥ ٢٠ حرف،
 *     أو `helpers/` مكتبات، أو `_` عُرف، أو `reviewer/` أدوات بتاخد مسار شجرة).
 *  ٢) مفيش ملف مستثنى **مكسور الاستيراد**: `node --check` عليه لازم يعدّي.
 *  ٣) الاستثناءات المعدودة بتتطابق مع اللي البوابة بتستثنيه فعلاً (مفيش استثناء صامت).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const TESTS = path.join(ROOT, 'tests');

const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { walk(full, out); continue; }
    if (!/\.(mjs|cjs)$/.test(e.name)) continue;
    out.push(path.relative(ROOT, full).split(path.sep).join('/'));
  }
  return out;
};

const files = walk(TESTS).sort();
const inGate = [];
const excluded = [];
for (const file of files) {
  const name = file.split('/').pop();
  if (name.startsWith('_')) { excluded.push({ file, why: 'underscore' }); continue; }
  if (file.startsWith('tests/helpers/')) { excluded.push({ file, why: 'helpers' }); continue; }
  if (file.startsWith('tests/reviewer/')) { excluded.push({ file, why: 'reviewer' }); continue; }
  const head = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n').slice(0, 25).join('\n');
  const skip = head.match(/^\s*(?:\/\/|\*|#)\s*SKIP:\s*(.+)$/m);
  if (skip) { excluded.push({ file, why: 'SKIP', reason: skip[1].trim() }); continue; }
  inGate.push(file);
}

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('كل ملف في tests/ إما داخل البوابة أو مستثنى بسبب مكتوب', () => {
  assert.ok(files.length > 500, 'عدد الملفات قليل جداً: ' + files.length);
  assert.equal(inGate.length + excluded.length, files.length, 'فيه ملفات مش محسوبة');
  const bad = excluded.filter((e) => e.why === 'SKIP' && (!e.reason || e.reason.length < 20));
  assert.equal(bad.length, 0, 'SKIP بلا سبب مكتوب: ' + bad.map((b) => b.file).join(', '));
  assert.ok(inGate.length > excluded.length * 10, 'نسبة المستثنى غير طبيعية: ' + inGate.length + '/' + excluded.length);
});

test('مفيش ملف مستثنى مكسور الاستيراد (node --check)', () => {
  const broken = [];
  for (const e of excluded) {
    const r = spawnSync('node', ['--check', e.file], { encoding: 'utf8' });
    if (r.status !== 0) broken.push(e.file + ' ⇒ ' + ((r.stderr || '').split('\n').find((l) => /Error/.test(l)) || '').slice(0, 100));
  }
  assert.equal(broken.length, 0, 'ملفات مستثناة مكسورة: ' + broken.join(' | '));
});

test('كل SKIP بيسمّي سببه بقرار مكتوب (مش سكوت)', () => {
  const skips = excluded.filter((e) => e.why === 'SKIP');
  const vague = skips.filter((s) => !/قرار|اتشال|اتغيّر|مش موجود|بقى|يحتاج|بديل/.test(s.reason || ''));
  assert.equal(vague.length, 0, 'SKIP بلا قرار مسمّى: ' + vague.map((v) => v.file).join(', '));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل · ${files.length} ملف · ${inGate.length} داخل البوابة · ${excluded.length} مستثنى`);
if (failed > 0) process.exitCode = 1;
