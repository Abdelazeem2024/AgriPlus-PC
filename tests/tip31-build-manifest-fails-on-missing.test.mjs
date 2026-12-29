// قرار المالك (١١/١٢): مولّد بيان السلامة لازم يفشل لو ملف مراقب ناقص — البيان الناقص بيقول «تمام».
// المقيس قبل: شيل ملف مراقب ⇒ exit=0 و«✔ ٧ ملفات» بدل ٨ (مسبار القائد).
//
// عزل الشجرة (١٣/١٢): الملف ده كان بيشيل `electron/license.cjs` من الشجرة الحقيقية لمدة
// spawnSync، وأي تست تاني بيشتغل في نفس اللحظة ويـrequire `electron/db.cjs` (اللي بيـrequire
// `./license.cjs` سطر ١٧) كان بيقع بـMODULE_NOT_FOUND — ده اللي كان بيلوّن
// `tip30-unsaved-marker-cleared-on-save` أحمر تحت بوابة التوازي. القياس: stderr الطفل
// «MODULE_NOT_FOUND ... at /tmp/merge2/electron/db.cjs:17:20». الحل: نفس الخطوات على مرآة
// في مجلد مؤقت، والشجرة الحقيقية ما تتلمسش. التأكيدات زي ما هي بلا تخفيف.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { WATCHED_FILES } = await import(path.join(ROOT, 'electron', 'integrity.cjs'));
assert.ok(WATCHED_FILES.length >= 5, 'قايمة الملفات المراقبة فاضية أو ناقصة');

// مرآة: electron/ + scripts/ + src/ + tests/ + package.json — المولّد بيحل مساراته من __dirname/..
// وختم البناء بيبصم محتوى src+electron+tests، فمرآة بلا tests/ بتخلّي المولّد يقع على مجلد ناقص
// (الحارس كان بيقرا الفشل ده كأنه فشل حقيقي، وكان بيقيس الحالة الغلط).
const mirror = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-manifest-'));
process.on('exit', () => { try { fs.rmSync(mirror, { recursive: true, force: true }); } catch { /* ignore */ } });
for (const dir of ['electron', 'scripts', 'src', 'tests']) {
  fs.cpSync(path.join(ROOT, dir), path.join(mirror, dir), { recursive: true });
}
for (const f of ['package.json', 'package-lock.json', 'release-versions.json']) {
  try { fs.copyFileSync(path.join(ROOT, f), path.join(mirror, f)); } catch { /* اختياري */ }
}
const GEN = path.join(mirror, 'scripts', 'build-integrity-manifest.cjs');
assert.ok(fs.existsSync(GEN), 'المولّد مش موجود في المرآة: ' + GEN);

const victim = WATCHED_FILES[0];
const victimPath = path.join(mirror, 'electron', victim);
const parked = victimPath + '.test-off';
fs.renameSync(victimPath, parked);
let missing;
try {
  missing = spawnSync(process.execPath, [GEN], { cwd: mirror, encoding: 'utf8' });
} finally {
  fs.renameSync(parked, victimPath);
}
assert.notEqual(missing.status, 0, 'المولّد خرج بنجاح وملف مراقب ناقص — بيان ناقص بيقول تمام');
assert.match(String(missing.stderr), new RegExp(victim.replace(/\./g, '\\.')), 'المولّد ما سمّاش الملف الناقص: ' + missing.stderr);

const okRun = spawnSync(process.execPath, [GEN], { cwd: mirror, encoding: 'utf8' });
assert.equal(okRun.status, 0, 'المولّد فشل والملفات كلها موجودة: ' + okRun.stderr);

const manifest = JSON.parse(fs.readFileSync(path.join(mirror, 'electron', 'integrity-manifest.json'), 'utf8'));
for (const rel of WATCHED_FILES) {
  assert.ok(rel in manifest || ('electron/' + rel) in manifest || manifest[rel] || manifest['electron/' + rel],
    'ملف مراقب مش في البيان: ' + rel);
}
// الشجرة الحقيقية ما اتغيّرتش: الملف المراقب موجود والبيان زي ما كان
assert.ok(fs.existsSync(path.join(ROOT, 'electron', victim)), 'الشجرة الحقيقية اتغيّرت: ' + victim);
console.log('\nالنتيجة: نجح (5 فحوص)');
process.exit(0);
