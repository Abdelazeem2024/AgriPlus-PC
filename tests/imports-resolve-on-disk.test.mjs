/**
 * كل استيراد نسبي في ملفات `tests/` لازم يتحلّ على القرص.
 * السبب (١٣ ديسمبر): استبعاد `tests/reviewer/` من الأرشيف ساب ٧ حراس بيستوردوا
 * `./reviewer/field/repro/_harness.mjs` — على الشجرة كانوا أخضر، وفي الزيب ماتوا بـ
 * ERR_MODULE_NOT_FOUND قبل أول تأكيد. الحارس ده بيمنع تكراره: بيمشي على كل ملف في `tests/`
 * وبيحل كل استيراد نسبي (static أو dynamic) على القرص بنفس ترتيب Node.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const TESTS = path.join(ROOT, 'tests');
const EXTS = ['', '.mjs', '.js', '.cjs', '.ts', '.tsx', '/index.mjs', '/index.js'];

// بعض الحراس بتبني باندل بـesbuild و`resolveDir` = جذر الشجرة، فـ`./src/...` بيتحلّ من الجذر
// مش من `tests/`. بنجرّب الاتنين — القصد إن المسار يتحلّ فعلاً في مكانه الصح.
const resolves = (from, spec) => {
  const bases = [path.resolve(path.dirname(from), spec), path.resolve(ROOT, spec)];
  return bases.some((base) => EXTS.some((ext) => { try { return fs.statSync(base + ext).isFile(); } catch { return false; } }));
};

// الحراس الحيّة في `tests/*.mjs` بس: ملفات `helpers/` فيها كود ستَب مكتوب كنص (require('./x')
// جوه سلسلة)، وحلها على القرص مش مطلوب — والـ٧ اللي ماتوا في الزيب كانوا كلهم هنا.
const files = fs.readdirSync(TESTS).filter((n) => n.endsWith('.mjs')).map((n) => path.join(TESTS, n));
const missing = [];
let checked = 0;
// استيرادات ESM على أول السطر بس: كود الستَب اللي بيتكتب جوه مجلد مؤقت (نصوص جوه تيمبلت)
// بيتحلّ في مكانه التاني، مش في الشجرة — وحسابه هنا بيعمل إيجابيات كاذبة.
// استيرادات ثابتة على أول السطر + الاستيراد الديناميك و`require` في أي مكان. السبعة اللي ماتوا
// في الزيب كانوا `await import('./reviewer/...')` — والـregex الثابت ما كانش بيشوفهم أصلاً.
const STATIC_RE = /^import\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/gm;
const DYNAMIC_RE = /(?:await\s+import|import|require)\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  if (f.endsWith('imports-resolve-on-disk.test.mjs')) continue;
  const specs = [...src.matchAll(STATIC_RE)].map((m) => m[1]);
  // الديناميك/require: بنقيس اللي أول مقطع فيه مجلد موجود في الشجرة (زي './reviewer/...').
  // المسارات اللي بتتكتب جوه مجلد مؤقت في ستَب (زي './zipUtil.cjs') مش بتخصّ الشجرة.
  for (const m of src.matchAll(DYNAMIC_RE)) {
    const first = m[1].split('/')[1];
    const asDir = path.join(path.dirname(f), first || '');
    let isDir = false;
    try { isDir = fs.statSync(asDir).isDirectory(); } catch { isDir = false; }
    if (isDir) specs.push(m[1]);
  }
  for (const spec of specs) {
    checked++;
    if (!resolves(f, spec)) missing.push(path.relative(ROOT, f) + ' → ' + spec);
  }
}
assert.ok(checked > 200, 'عدد الاستيرادات المقيس أقل من المتوقع: ' + checked);
assert.deepEqual(missing, [], 'استيرادات نسبية مش بتتحل على القرص:\n  ' + missing.join('\n  '));
console.log('\nالنتيجة: نجح · ' + files.length + ' ملف · ' + checked + ' استيراد نسبي كله بيتحل');
process.exit(0);
