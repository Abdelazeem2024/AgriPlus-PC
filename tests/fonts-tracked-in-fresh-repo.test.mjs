// حارس الخطوط: خط عربي مطلوب في البناء ما ينفعش يبقى متجاهَل أو غير متتبَّع.
// العيب اللي اتصاد (١٣ ديسمبر، مراجع مستقل): `.gitignore` كان فيه `NotoNaskhArabic-*.ttf`
// بلا `/` في الأول، فبيمسك كل المستويات — وعلى ريبو GitHub جديد (git init && git add -A)
// الخط مش بيوصل، و`verify:assets` بيقف عند «أصل مطلوب مفقود: public/fonts» أو `vite build`
// بيرمي Could not resolve. الحارس بيقيس نفس اللي `git add -A` بيقيسه: check-ignore + التتبّع.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const git = (args) => {
  try {
    return { ok: true, out: execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim() };
  } catch (e) {
    return { ok: false, out: String((e && e.stdout) || '').trim(), code: e && e.status };
  }
};

const FONT_DIRS = ['public/fonts', 'src/assets/fonts'];
const fonts = [];
for (const rel of FONT_DIRS) {
  const dir = path.join(ROOT, rel);
  assert.ok(fs.existsSync(dir), 'مجلد خطوط مطلوب مش موجود: ' + rel);
  for (const f of fs.readdirSync(dir)) {
    if (/\.(ttf|otf|woff2?)$/i.test(f)) fonts.push(rel + '/' + f);
  }
  assert.ok(fonts.some((p) => p.startsWith(rel + '/')), 'مفيش أي ملف خط في ' + rel);
}

// في الأرتيفاكت مفيش `.git`، فالتتبّع نفسه مش مقيس — اللي بيتقاس إن مفيش نمط في `.gitignore`
// بيمسك الخطوط من أي مستوى (وده اللي بيمنع وصولها على ريبو جديد). في الريبو بيتقاس التتبّع كمان.
const inGit = git(['rev-parse', '--is-inside-work-tree']).ok;
for (const rel of fonts) {
  if (inGit) {
    const ignored = git(['check-ignore', '--quiet', '--no-index', rel]);
    assert.equal(ignored.ok, false, 'ملف خط متجاهَل في .gitignore (مش هيوصل على ريبو جديد): ' + rel);
    const tracked = git(['ls-files', '--error-unmatch', rel]);
    assert.equal(tracked.ok, true, 'ملف خط مش متتبَّع في git (مش هيوصل على ريبو جديد): ' + rel);
  }
  const name = path.basename(rel);
  for (const line of fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split('\n')) {
    const pat = line.trim();
    if (!pat || pat.startsWith('#') || pat.startsWith('/')) continue;
    const rx = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    assert.equal(rx.test(name), false, 'نمط .gitignore غير مثبَّت على الجذر بيمسك الخط: ' + pat);
  }
}

// قايمة الأصول اللي البناء بيشترطها لازم تتضمّن مجلد الخطوط فعلاً
const assetsScript = fs.readFileSync(path.join(ROOT, 'scripts', 'verify-build-assets.cjs'), 'utf8');
assert.match(assetsScript, /public\/fonts/, 'verify-build-assets مش بيشترط public/fonts');

console.log('\nالنتيجة: نجح (' + (fonts.length + 2) + ' فحوص) · خطوط مقيسة: ' + fonts.join(', '));
process.exit(0);
