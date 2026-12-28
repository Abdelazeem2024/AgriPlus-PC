#!/usr/bin/env node
/**
 * ختم البناء: معرّف مشتق من **محتوى الشجرة**، مش من ساعة الحائط.
 * قرار الفريق — السبب: الختم اللي بيتولّد من الساعة طلع نفس الرقم `1.7.6-20261210210420`
 * في كل بناء، فالباندل القديم والحزمة الجديدة كانوا بيحملوا نفس الهوية.
 *
 * الشكل: `<نسخة package.json>-<١٢ حرف من sha256 لمحتوى src+electron+tests>[-g<١٢ حرف من الكوميت>]`.
 * قرار المالك (١١/١٢): الختم لازم يغطي `electron/` كمان — تغيير في `db.cjs` مش بيحرّك رقم
 * معناه صورة أو زيب ما يتعرفوش من أنهي شجرة طلعوا. والكوميت بيتحط لما git موجود.
 * نفس المحتوى ⇒ نفس الختم، فإعادة توليد البيان لوحدها ما بتغيّرش الهوية (بند ٣٦-ج٣ في
 * `electron/integrity.cjs`: «نفس المعرّف ببصمة مختلفة = تلاعب»).
 * ومحتوى مختلف ⇒ ختم مختلف.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const ELECTRON = path.join(ROOT, 'electron');
// ١٥ ديسمبر (قرار المالك): `tests/` داخل البصمة كمان. زيبين اتبعتوا بنفس الاسم وبصمتين مختلفين
// لأن التستات اتغيّرت بعد البناء — أي حد بيراجع بعد كده مش قادر يعرف أنهي شجرة طلعت أنهي زيب.
const TESTS = path.join(ROOT, 'tests');
// ملفات الختم نفسه: بتتغيّر مع كل توليد، فلو دخلت البصمة يبقى الختم بيولّد نفسه للأبد.
const EXCLUDE = new Set(['electron/build-id.json', 'electron/integrity-manifest.json']);

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    // ١٥ ديسمبر: التستات بتكتب ملفات مؤقتة داخل `tests/` (`.tmp-costlock-*`) وفي جذر الشجرة —
    // فبصمة المصدر كانت بتتغيّر بمجرد تشغيل السويت، والزيب يطلع «مش من المصدر» بلا سبب حقيقي.
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    // ١٥ ديسمبر (AGP-175): `tests/reviewer` مش بيتشحن في الزيب (أدوات مراجعة محلية)، فما يدخلش
    // البصمة — وإلا الختم بيتحسب على ملفات مش في الشحنة والزيب يطلع «مش مطابق للمصدر».
    if (entry.isDirectory() && path.relative(ROOT, full).split(path.sep).join('/') === 'tests/reviewer') continue;
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** sha256 على كل ملفات src + electron: المسار النسبي + المحتوى، مرتّبة بالمسار. */
function srcHash() {
  const files = [...walk(SRC, []), ...walk(ELECTRON, []), ...walk(TESTS, [])]
    .filter((f) => !EXCLUDE.has(path.relative(ROOT, f).split(path.sep).join('/')))
    .sort();
  const h = crypto.createHash('sha256');
  for (const f of files) {
    h.update(path.relative(ROOT, f).split(path.sep).join('/'));
    h.update('\0');
    // 1.7.53 (CRLF class): هوية البناء ما تتغيّرش بنهايات سطور الشيك أوت —
    // .gitattributes بيفرض LF، والتطبيع هنا حزام تاني: نص CRLF ونفسه LF
    // بصمة واحدة، فختم البوابة = ختم الشحنة. الثنائي (فيه NUL) خام كما هو.
    const bytes = fs.readFileSync(f);
    h.update(bytes.includes(0) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
    h.update('\0');
  }
  return h.digest('hex');
}

/** كوميت الشجرة الحالية، أو '' لو مفيش git (زيب مصدر مثلاً). */
function gitCommit() {
  try {
    const out = require('child_process').execSync('git rev-parse HEAD', { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /^[0-9a-f]{40}$/.test(out) ? out : '';
  } catch { return ''; }
}

function computeBuildId() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const hash = srcHash();
  const commit = gitCommit();
  const id = `${pkg.version}-${hash.slice(0, 12)}` + (commit ? `-g${commit.slice(0, 12)}` : '');
  return { buildId: id, srcHash: hash, commit };
}

/** يكتب `electron/build-id.json` (اللي `vite.config.ts` بيحقنه في الباندل). */
function writeBuildId() {
  const { buildId, srcHash: hash, commit } = computeBuildId();
  // قرار الفريق — السبب: الملف متعقَّب في git، وكتابة `generatedAt` جديدة كل توليد بتوسّخ الشجرة
  // من غير ما تغيّر الهوية. بنكتب بس لما الختم نفسه يتغيّر.
  try {
    const existing = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'build-id.json'), 'utf8'));
    if (existing && existing.buildId === buildId && existing.srcHash === hash && (existing.commit || '') === commit) return buildId;
  } catch { /* مفيش ملف: بيتكتب تحت */ }
  fs.writeFileSync(
    path.join(ROOT, 'electron', 'build-id.json'),
    JSON.stringify({ buildId, srcHash: hash, commit, generatedAt: new Date().toISOString() }, null, 2) + '\n',
    'utf8'
  );
  return buildId;
}

if (require.main === module) {
  console.log('[build-stamp] ' + writeBuildId());
}

module.exports = { computeBuildId, writeBuildId, srcHash };
