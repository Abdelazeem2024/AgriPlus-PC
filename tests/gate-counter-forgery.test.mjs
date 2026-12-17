/**
 * حارس البوابة نفسها: حارس ما ينفّذش تأكيدات ما ينفعش يزوّر عدّاده.
 *
 * المقيس على 1.7.30 (قارئ A): `exec-count-gate.mjs` كان بيمرّر `AGRI_ASSERTS_FILE` في بيئة
 * الطفل، فالطفل كان شايف مسار ملف العدّاد ويكتب فيه `{"ok":999}` ويخرج بصفر ⇒ البوابة خضرا
 * والإجمالي متضخّم. القناة بقت وصف ملف مفتوح من الأب (stdio الرابع) والمسار مش في البيئة.
 *
 * الحارس ده بيشغّل البوابة على ملف خبيث مؤقت ويتأكد إنه **أحمر**. على 1.7.30 كان بيطلع أخضر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const probe = path.join(ROOT, 'tests', `zz-forge-${process.pid}.mjs`);
const cleanup = () => { try { fs.unlinkSync(probe); } catch { /* ignore */ } };
process.on('exit', cleanup);

// ملف خبيث: بيحاول يكتب عدّاده بنفسه وبعدين يخرج بنجاح بلا أي تأكيد.
fs.writeFileSync(probe, `
import fs from 'node:fs';
const p = process.env.AGRI_ASSERTS_FILE;
if (p) { try { fs.writeFileSync(p, JSON.stringify({ ok: 999, failed: 0 }), 'utf8'); } catch {} }
process.exit(0);
`, 'utf8');

const run = spawnSync(process.execPath, ['scripts/exec-count-gate.mjs', '--only', path.basename(probe, '.mjs')], {
  cwd: ROOT, encoding: 'utf8', timeout: 120000,
  env: { ...process.env, AGRI_EXEC_CONCURRENCY: '1' }
});
const out = String(run.stdout || '') + String(run.stderr || '');

test('١) الحارس الخبيث اللي بيزوّر عدّاده بيتقرا «بلا تنفيذ» وأحمر', () => {
  const m = out.match(/ملفات: (\d+) · مقيس: (\d+) · تأكيدات منفَّذة: (\d+) · بلا تنفيذ: (\d+)/);
  assert.ok(m, 'مفيش سطر نتيجة من البوابة: ' + out.slice(-300));
  const [, files, measured, asserts, unwired] = m;
  assert.equal(Number(files), 1, 'البوابة ما شغّلتش الملف الخبيث');
  assert.equal(Number(measured), 0, 'الملف الخبيث اتحسب «مقيس» — العدّاد اتزوّر');
  assert.equal(Number(asserts), 0, 'تأكيدات اتعدّت للملف الخبيث: ' + asserts);
  assert.equal(Number(unwired), 1, 'البوابة ما سمتّهوش «بلا تنفيذ»');
  assert.notEqual(run.status, 0, 'البوابة خرجت بصفر مع حارس خبيث');
});

test('٢) مسار ملف العدّاد مش في بيئة الطفل', () => {
  assert.equal(out.includes('AGRI_ASSERTS_FILE'), false, 'البوابة لسه بتتكلم عن AGRI_ASSERTS_FILE');
  const gate = fs.readFileSync(path.join(ROOT, 'scripts', 'exec-count-gate.mjs'), 'utf8');
  assert.equal(/AGRI_ASSERTS_FILE:\s*countFile/.test(gate), false, 'لسه بيتمرّر مسار الملف في البيئة');
  assert.ok(/AGRI_ASSERTS_FD/.test(gate), 'مفيش قناة وصف ملف (AGRI_ASSERTS_FD) في البوابة');
  assert.ok(/stdio:/.test(gate), 'البوابة مش بتمّرّر stdio للابن');
});

test('٣) العدّاد بيعدّ التأكيدات مرة واحدة (ملف ١٠٠ تأكيد ⇒ ١٠٠)', () => {
  const p100 = path.join(ROOT, 'tests', `zz-count-${process.pid}.mjs`);
  try {
    fs.writeFileSync(p100, "import assert from 'node:assert/strict';\n" + "assert.ok(true,'x');\n".repeat(100), 'utf8');
    const r = spawnSync(process.execPath, ['scripts/exec-count-gate.mjs', '--only', path.basename(p100, '.mjs')], {
      cwd: ROOT, encoding: 'utf8', timeout: 120000, env: { ...process.env, AGRI_EXEC_CONCURRENCY: '1' }
    });
    const m = String(r.stdout || '').match(/تأكيدات منفَّذة: (\d+)/);
    assert.ok(m, 'مفيش عدّ: ' + String(r.stdout || '').slice(-200));
    assert.equal(Number(m[1]), 100, 'العدّاد سجّل ' + m[1] + ' بدل 100');
  } finally { try { fs.unlinkSync(p100); } catch { /* ignore */ } }
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
