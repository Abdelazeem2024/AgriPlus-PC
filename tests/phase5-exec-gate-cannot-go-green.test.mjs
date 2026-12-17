/**
 * بوابة عدّاد التنفيذ ما تخرجش خضرا وفيه حارس أحمر جواها.
 * =======================================================
 * كسر المراجع العدائي (١١ ديسمبر) على 1.7.22:
 *   · ملف بتأكيد ناجح وتأكيد فاشل (exit 1) كان بيتحسب «مقيس» والبوابة تخرج 0.
 *   · ملف بيقع قبل أول تأكيد كان بيتحسب «مش مقيس — سبب مسمّى» والبوابة تخرج 0.
 * والبوابة متوصّلة في `npm run build`، يعني كانت بتقول «تمام» قبل كل تسليم.
 *
 * الحارس بيشغّل البوابة **الحقيقية** على مجلد مؤقت فيه الحالات دي، وبيقيس كود خروجها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const GATE = path.join(ROOT, 'scripts', 'exec-count-gate.mjs');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function runGate(files) {
  // المجلد جوه `tests/` (مش /tmp): البوابة بتشغّل الحراس بالبيئة اللي الحراس عايشين فيها.
  const dir = fs.mkdtempSync(path.join(ROOT, 'tests', '.gate-fixture-'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body, 'utf8');
  const r = spawnSync(process.execPath, [GATE], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
    env: { ...process.env, AGRI_EXEC_COUNT_DIR: dir, AGRI_EXEC_CONCURRENCY: '4' }
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return { code: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}

const CLEAN = "import assert from 'node:assert/strict';\nassert.equal(1, 1);\n";
const ONE_PASS_ONE_FAIL = "import assert from 'node:assert/strict';\nassert.equal(1, 1);\nassert.equal(1, 2, 'فشل مقصود');\n";
const THROWS_EARLY = "throw new Error('وقع قبل أي تأكيد');\n";

console.log('\n=== بوابة عدّاد التنفيذ ===\n');

// الضابط على حارس **حقيقي** أخضر (مش ملف مؤقت): ملف في مجلد جديد بيخرج بـexit 1 في الصندوق ده
// لأسباب بيئة (مقيس)، والضابط على البيئة نفسها مش على الحكم.
test('١) حارس حقيقي أخضر ⇒ البوابة خضرا (ضابط: البوابة مش دايماً حمرا)', () => {
  const r = spawnSync(process.execPath, [GATE, '--only', 'phase5-license-old-code-not-refused'], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, AGRI_EXEC_CONCURRENCY: '2' }
  });
  assert.equal(r.status, 0, 'البوابة رفضت حارساً أخضر:\n' + (String(r.stdout) + String(r.stderr)).slice(-600));
});

test('٢) تأكيد ناجح + تأكيد فاشل ⇒ أحمر (كان يعدّي)', () => {
  const r = runGate({ 'mixed.mjs': ONE_PASS_ONE_FAIL });
  assert.notEqual(r.code, 0, 'البوابة خرجت خضرا وفيه تأكيد فاشل:\n' + r.out.slice(-600));
});

test('٣) ملف بيقع قبل أول تأكيد ⇒ أحمر (كان «مش مقيس» ويتعدّى)', () => {
  const r = runGate({ 'crash.mjs': THROWS_EARLY });
  assert.notEqual(r.code, 0, 'البوابة عدّت ملفاً وقع:\n' + r.out.slice(-600));
});

test('٤) حارس ما نفّذش ولا تأكيد وخرج بنجاح ⇒ أحمر', () => {
  const r = runGate({ 'zero.mjs': 'console.log("مفيش تأكيد");\n' });
  assert.notEqual(r.code, 0, 'البوابة عدّت حارساً بصفر تنفيذ:\n' + r.out.slice(-600));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
