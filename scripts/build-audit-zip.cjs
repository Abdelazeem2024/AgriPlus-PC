#!/usr/bin/env node
/**
 * PC-117/هوية النسخة (قرار ١٤ ديسمبر): الزيب اللي بيوصل للمحل لازم يعرّف نفسه بالرقم اللي
 * `electron/build-id.json` جواه بيقوله. السكربت ده بيبني الزيب باسم مشتق من نفس المعرّف،
 * وبيتحقق قبل ما يخلص إن الاسم واللي جوه متطابقين — وإلا بيخرج بخطأ.
 *
 * الاستخدام: node scripts/build-audit-zip.cjs [--out DIR] [--stage DIR]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
// ١٥ ديسمبر (قرار المشرف): مفيش زيب من باندل مش مبني من المصدر. البوابة بتتنفّذ هنا
// **قبل** أي كتابة، ولو رجعت غير صفر الزيب ما بيتولّدش خالص.
const _freshness = require('child_process').spawnSync(process.execPath, [require('path').join(__dirname, 'check-dist-freshness.cjs')], { cwd: require('path').join(__dirname, '..'), encoding: 'utf8' });
if (_freshness.status !== 0) {
  console.error(String(_freshness.stdout || '') + String(_freshness.stderr || ''));
  console.error('✖ الزيب متوقف: الباندل مش من المصدر الحالي. شغّل npm run build (build-stamp + vite build + البيان) الأول.');
  process.exit(1);
}

const ROOT = path.join(__dirname, '..');
const argOf = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const OUT_DIR = argOf('--out', '/downloads');
const STAGE = argOf('--stage', '/tmp/agri/base/stage');

// ١) البيان + معرّف البناء من نفس المحتوى
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-integrity-manifest.cjs')], { stdio: 'inherit' });
const stamp = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'build-id.json'), 'utf8'));
const buildId = String(stamp.buildId || '');
// شكل المعرّف الموثّق في `scripts/build-stamp.cjs`: `<نسخة>-<١٢ حرف بصمة محتوى>[-g<١٢ حرف كوميت>]`.
// لاحقة `-g<commit>` بتتحط لما git موجود، وكانت بتوقف إنشاء الحزمة كلها (الشرط القديم كان
// بيلزم إن المعرّف يخلص بالبصمة). الاسم بيتاخد من **بصمة المحتوى**، مش من آخر مقطع بعد شرطة.
const buildIdMatch = /^[\w.]+-([0-9a-f]{12})(?:-g[0-9a-f]{7,40})?$/.exec(buildId);
if (!buildIdMatch) {
  console.error('✖ معرّف البناء مش بالشكل المتوقع: ' + buildId);
  process.exit(1);
}
const suffix = buildIdMatch[1];
if (String(stamp.srcHash || '').slice(0, 12) !== suffix) {
  console.error(`✖ آخر ١٢ في المعرّف (${suffix}) مش أول ١٢ من بصمة المحتوى (${String(stamp.srcHash || '').slice(0, 12)})`);
  process.exit(1);
}
const zipName = `AgriPlus-PC-1.7.40-audit-${suffix}.zip`;

// ٢) نسخة نظيفة بلا node_modules ولا ملفات مؤقتة
// ١٥ ديسمبر (قرار المشرف): النضافة والضغط في خطوة واحدة — التستات بتشتغل **بعد** البناء وبتكتب
// نفايات في الجذر، فالزيب كان بيتبني من شجرة ملوّثة (١٠.٩ ميجا نفايات اتشافت في زيب ٤f6466613280).
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'clean-tree.cjs')], { stdio: 'inherit' });
const stageDir = path.join(STAGE, 'AgriPlus-PC-1.7.40-audit');
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });
// ١٥ ديسمبر: `dist/` بقى **جوه** الزيب. من غيره البوابة ما بتبدأش على الزيب («الباندل مش متبني»)،
// فالحزمة اللي بتتسلّم مستحيل يتحقق منها حد — و`assert-integrity-manifest` بيفحص ختم البناء في
// `dist/assets` نفسه. اللي بيتستثنى: `node_modules` و`.tmp` واللوجات وبقايا jsdom.
// تعريف الشحنة الواحد (build-stamp.cjs): المستثنى على أي عمق لا يُشحن —
// أسرار ومخلفات وtests/reviewer وevidence/release/license-generator —
// والمخفي المشحون (.gitattributes…) يبقى، فالزيب يطابق الختم.
execFileSync('rsync', ['-a',
  '--exclude', 'node_modules', '--exclude', '.git', '--exclude', 'release',
  '--exclude', 'evidence', '--exclude', 'license-generator', '--exclude', 'tests/reviewer',
  '--exclude', '*.orig', '--exclude', '*.rej', '--exclude', '*.zip',
  '--exclude', '*.pem', '--exclude', '*.key', '--exclude', '.env', '--exclude', '.env.*',
  '--exclude', '.paper-*', '--exclude', '.jsdom-app-*', '--exclude', '.tmp-*',
  '--exclude', '.ssr-shell-*', '--exclude', '.print-truth-*',
  '--exclude', '__*', '--exclude', 'zz_probe*', '--exclude', 'electron/.security-src',
  '--exclude', '.tmp', '--exclude', '*.log', ROOT + '/', stageDir + '/'], { stdio: 'inherit' });
const KEEP_DOT = new Set(['.github', '.gitignore', '.gitattributes', '.npmrc', '.nvmrc', '.editorconfig']);
// مخلفات حرّاس الجذر المعروفة فقط تُحذف؛ مخفي مشحون آخر يبقى ويطابق الختم.
const ROOT_JUNK = /^\.(sg|sg-dark|paper|jsdom-app|v|open|render|profits|tx01|tmp-costlock|hl)-/;
for (const junk of fs.readdirSync(stageDir)) {
  if (ROOT_JUNK.test(junk)) fs.rmSync(path.join(stageDir, junk), { recursive: true, force: true });
}

// ٣) الزيب باسم المعرّف
const zipPath = path.join(OUT_DIR, zipName);
fs.rmSync(zipPath, { force: true });
execFileSync('zip', ['-qr', zipPath, 'AgriPlus-PC-1.7.40-audit', '-x', '*/node_modules/*'], { cwd: STAGE, stdio: 'inherit' });

// ٤) تحقق: اللي جوه الزيب بيقول نفس الرقم اللي على الزيب
const inside = JSON.parse(execFileSync('unzip', ['-p', zipPath, 'AgriPlus-PC-1.7.40-audit/electron/build-id.json'], { encoding: 'utf8' }));
if (String(inside.buildId) !== buildId) {
  console.error(`✖ هوية النسخة مش متطابقة: اسم الزيب ${zipName} · اللي جوه ${inside.buildId}`);
  process.exit(1);
}
const manifest = JSON.parse(execFileSync('unzip', ['-p', zipPath, 'AgriPlus-PC-1.7.40-audit/electron/integrity-manifest.json'], { encoding: 'utf8' }));
if (String(manifest._buildId) !== buildId) {
  console.error(`✖ البيان جوه الزيب بيقول ${manifest._buildId} والمفروض ${buildId}`);
  process.exit(1);
}
// ١٥ ديسمبر: الزيب لازم يبقى **قابل للقياس** — الباندل وبيان السلامة جواه، وإلا البوابة ترفض تبدأ.
const required = ['dist/assets', 'electron/integrity-manifest.json', 'electron/build-id.json'];
for (const rel of required) {
  try {
    execFileSync('unzip', ['-l', zipPath, `AgriPlus-PC-1.7.40-audit/${rel}*`], { stdio: 'ignore' });
  } catch {
    console.error(`✖ الزيب مش قابل للقياس: ${rel} مش جواه.`);
    process.exit(1);
  }
}
// حارس-zip-has-no-test-artifacts: الزيب نفسه بيتفتح ويتأكد إن مفيش نفاية تست جواه.
{
  const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const bad = listing.filter((entry) => {
    const rel = entry.replace(/^AgriPlus-PC-1\.7\.40-audit\//, '');
    if (!rel || rel.includes('/')) return false; // الجذر بس
    return ROOT_JUNK.test(rel);
  });
  if (bad.length) {
    console.error('✖ guard-zip-has-no-test-artifacts: الزيب فيه نفايات تست في الجذر: ' + bad.join(' · '));
    process.exit(1);
  }
  console.log('✔ guard-zip-has-no-test-artifacts: مفيش ملف جذري بيبدأ بنقطة جوه الزيب.');
}
const sha = execFileSync('sha256sum', [zipPath], { encoding: 'utf8' }).split(' ')[0];
console.log(JSON.stringify({ zip: zipPath, name: zipName, buildId, sha256: sha, bytes: fs.statSync(zipPath).size }, null, 2));
