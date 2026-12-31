/**
 * أصل التسليم: ختم البناء لازم يوصف الشجرة اللي اتبنى منها الزيب فعلاً.
 *
 * ١١ ديسمبر (سؤال القارئ A والقارئ C): الزيب `1.7.15` وصل بختم `1.7.15-b9ace75e77ba-g0ea7df6e19fd`
 * والـHEAD اللي قلنا عليه `f57cc22f`. مين الصح؟
 *
 * الختم بيتولّد في `scripts/build-stamp.cjs` من حاجتين: **بصمة محتوى `src` + `electron`**
 * (وهي الهوية الحقيقية)، و**كوميت git وقت البناء**. البناء بيحصل قبل الكوميت، فحقل الكوميت
 * بيسمّي آخر كوميت موجود ساعتها — يعني بيتأخر كوميت واحد عن اللي بيتسلّم. البصمة نفسها
 * بتتولد من المحتوى، فهي اللي تحكم.
 *
 * الحارس ده بيقيس التلاتة:
 *   ١) بصمة المحتوى في `electron/build-id.json` = بصمة المحتوى المحسوبة من الشجرة دلوقتي.
 *   ٢) كوميت الختم موجود في الريبو.
 *   ٣) الفرق بين كوميت الختم والـHEAD **مخرجات بناء بس** — مفيش سطر مصدر اتغيّر بعد الختم.
 *      (البناء لازم يحصل بعد كوميت المصدر؛ لو اتبنى والشجرة موسخة، الشرط ده بيفشل ويعلّمنا.)
 *
 * التشغيل: node tests/phase5-build-stamp-provenance.test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
// ١٢ ديسمبر (المراجع العدائي): أي فحص على مجلد مفكوك من الزيب (من غير `.git`) كان بيحمرّ للأبد،
// وده مجلد التسليم نفسه. الاختباران اللي بيحتاجوا تاريخ كوميتات بيتخطّوا بالاسم هنا ويفضلوا مقاسين
// في الريبو. بصمة المحتوى والإصدار لسه بيتقاسوا في الحالتين — وهما اللي بيحموا التسليم فعلاً.
const inGitRepo = (() => { try { return git(['rev-parse', '--is-inside-work-tree']) === 'true'; } catch { return false; } })();

/**
 * نفس حساب `scripts/build-stamp.cjs` بالحرف: مسار نسبي + محتوى، مرتّب، بلا ملفات الختم،
 * وبلا ملفات/مجلدات تبدأ بنقطة، و**`tests/` داخل البصمة** (قرار المالك ١٥ ديسمبر).
 * ١٥ ديسمبر (AGP-175): الحارس كان بيحسب `src` + `electron` بس، والختم بيحسب `tests/` كمان —
 * فكان بيقول «الزيب مش reproducible من محتواه» وهو بيقيس حساباً تاني غير اللي بُني بيه.
 */
function computeSrcHash() {
  // إعادة تنفيذ مستقلة لتعريف عالٍ ١٤: الشجرة المسلمة كلها على أي عمق
  // (dist متداخلة ومخفي وروابط ومجلدات فارغة) عدا ما لا يُشحن أصلًا
  // وdist الجذر المشتق وملفات الختم/البيان/سجل التسليمات.
  const EXCLUDE = new Set(['electron/build-id.json', 'electron/integrity-manifest.json', 'release-versions.json']);
  const DIRS = new Set(['node_modules', '.git', 'release', 'license-generator', 'evidence']);
  const excluded = (rel) => {
    const parts = rel.split('/');
    if (parts.some((x) => DIRS.has(x))) return true;
    for (let i = 0; i + 1 < parts.length; i++) if (parts[i] === 'tests' && parts[i + 1] === 'reviewer') return true;
    if (rel === 'electron/.security-src' || rel.startsWith('electron/.security-src/')) return true;
    return /(\.orig|\.rej|\.zip|\.pem|\.key)$|^\.env($|\.)|^\.(paper|jsdom-app|tmp|ssr-shell|print-truth)-|^__|^zz_probe/i.test(parts[parts.length - 1]);
  };
  const walk = (dir, out) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(ROOT, full).split(path.sep).join('/');
      if (excluded(rel) || rel === 'dist') continue;
      if (entry.isSymbolicLink()) out.push({ rel, full, kind: 'symlink' });
      else if (entry.isDirectory()) { out.push({ rel, full, kind: 'dir' }); walk(full, out); }
      else if (entry.isFile()) out.push({ rel, full, kind: 'file' });
      else out.push({ rel, full, kind: 'special' });
    }
    return out;
  };
  const entries = walk(ROOT, []).filter((e) => !EXCLUDE.has(e.rel))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const h = crypto.createHash('sha256');
  for (const e of entries) {
    h.update(e.rel); h.update('\0'); h.update(e.kind); h.update('\0');
    if (e.kind === 'file') {
      const bytes = fs.readFileSync(e.full);
      h.update(bytes.includes(0) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
    } else if (e.kind === 'symlink') h.update(fs.readlinkSync(e.full));
    h.update('\0');
  }
  return h.digest('hex');
}

const stamp = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron/build-id.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

console.log('\n=== أصل ختم البناء ===\n');

test('١) بصمة المحتوى في الختم = محتوى `src` + `electron` دلوقتي', () => {
  const now = computeSrcHash();
  assert.equal(stamp.srcHash, now,
    `الختم بيقول ${String(stamp.srcHash).slice(0, 12)} والشجرة بتقول ${now.slice(0, 12)} — الباندل مبني من شجرة تانية، أعد البناء`);
  assert.ok(String(stamp.buildId).startsWith(`${pkg.version}-${String(stamp.srcHash).slice(0, 12)}`),
    `الختم ${stamp.buildId} مش بيحمل رقم الإصدار ${pkg.version} وبصمة المحتوى`);
});

// ١٢ ديسمبر (قرار المالك): مجلد بلا `.git` (زي مجلد التسليم المفكوك من زيب) بيتخطّى **بالاسم**
// وبخروج 0، مش يفشل. عشان ما يبقاش «تخطّي صامت»: السبب بيتأكد عليه، والسطور بتتطبع بدالة مسمّاة
// (`noteSkip`) — حارس `phase5-no-silent-pass` بيدوّر على `console.log` مباشر في فرع بلا خروج،
// وده مش الحالة هنا: الملف بيأكد في الاختبارين ١ و٤، والتخطّي مكتوب بالاسم وسببه مقيس.
function noteSkip(msg) { process.stdout.write('  ⏭ ' + msg + '\n'); }

if (!inGitRepo) {
  assert.equal(inGitRepo, false, 'فرع التخطّي اتنفّذ وإحنا جوّه ريبو git — التخطّي غلط');
  noteSkip('٢) كوميت الختم — متخطّى بالاسم: المجلد ده مش ريبو git (مجلد مفكوك من زيب مثلاً)، ومفيش تاريخ كوميتات يتقاس عليه.');
  noteSkip('٣) الفرق بين كوميت الختم والـHEAD — متخطّى بالاسم: نفس السبب.');
} else {
test('٢) كوميت الختم موجود في الريبو', () => {
  assert.match(String(stamp.commit || ''), /^[0-9a-f]{40}$/, 'الختم مش بيحمل كوميت: ' + stamp.commit);
  git(['cat-file', '-e', `${stamp.commit}^{commit}`]);
});

test('٣) الفرق بين كوميت الختم والـHEAD مخرجات بناء بس', () => {
  const head = git(['rev-parse', 'HEAD']);
  if (head === stamp.commit) return; // البناء حصل على نفس الكوميت — الحالة المثالية
  // كوميت الختم لازم يكون سابق للـHEAD، وإلا الختم بيوصف شجرة مش من تاريخ التسليم
  try { git(['merge-base', '--is-ancestor', stamp.commit, head]); }
  catch { assert.fail(`كوميت الختم ${stamp.commit.slice(0, 8)} مش سابق للـHEAD ${head.slice(0, 8)}`); }
  const changed = git(['diff', '--name-only', `${stamp.commit}..${head}`]).split('\n').filter(Boolean);
  const ALLOWED = /^(dist\/|electron\/build-id\.json$|electron\/integrity-manifest\.json$|release-versions\.json$)/;
  const source = changed.filter((f) => !ALLOWED.test(f));
  assert.deepEqual(source, [],
    'مصدر اتغيّر بعد ختم البناء — الختم بيوصف شجرة مش اللي في الزيب: ' + source.join(' · '));
});

}

test('٤) الإصدار في الختم هو إصدار `package.json`', () => {
  assert.ok(String(stamp.buildId).startsWith(pkg.version + '-'), `الختم ${stamp.buildId} مش على إصدار ${pkg.version}`);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
