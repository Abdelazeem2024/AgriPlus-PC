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

/**
 * 1.7.60: سجل التسليمات يُفحص عند الختم نفسه، لا في بوابة CI فقط.
 * السبب المقاس: 1.7.58 و1.7.59 بقيا «pending-packaging» معًا، فاحمرّت
 * البوابة بعد الرفع. الآن أي بناء محلي (build:app) يقف قبل الختم ويسمّي
 * التسليم السابق غير المُنهى، فيُكتب sha256/bytes الحقيقيان قبل التغليف.
 * الحالي وحده يجوز له pending. لا نشترط تطابق buildId حرفيًا هنا:
 * CI يحقن مفتاح التحديث العام في electron/ قبل build:app فيتغير ختم
 * الشجرة عن ختم زيب المصدر، واشتراط التطابق كان سيوقف بناءً سليمًا.
 */
function validateReleaseRecord(log, version, buildId) {
  const errors = [];
  const delivered = log && Array.isArray(log.delivered) ? log.delivered : null;
  if (!delivered) return ['release-versions.json بلا قائمة delivered'];
  const cmp = (a, b) => {
    const pa = String(a).split('.').map(Number); const pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    return 0;
  };
  const currents = delivered.filter((r) => r && r.version === version);
  const current = currents[0];
  if (!current) errors.push(`سجل التسليمات بلا سطر للإصدار الحالي ${version}`);
  if (currents.length > 1) errors.push(`سجل التسليمات فيه ${currents.length} سطر للإصدار الحالي ${version} — سطر واحد فقط`);
  for (const r of delivered) {
    if (!r || cmp(r.version, '1.7.52') < 0) continue;
    const isCurrent = r.version === version;
    if (cmp(r.version, version) > 0) errors.push(`سجل التسليمات فيه إصدار مستقبلي ${r.version} وبناء ${version} — حدّث رقم الإصدار أو احذف السطر`);
    if (!isCurrent) {
      if (r.status === 'pending-packaging') errors.push(`تسليم سابق ${r.version} لسه pending-packaging — أنهِ بصمته وحجمه قبل بناء ${version}`);
      if (!/^[0-9a-f]{64}$/.test(String(r.sha256 || ''))) errors.push(`بصمة تسليم سابق ${r.version} مش حقيقية: ${r.sha256}`);
      if (!(Number(r.bytes) > 0)) errors.push(`حجم تسليم سابق ${r.version} مش حقيقي: ${r.bytes}`);
    }
  }
  if (current) {
    const buildIdShape = new RegExp('^' + version.replace(/\./g, '\\.') + '-[0-9a-f]{12}(-g[0-9a-f]{12})?$');
    if (!buildIdShape.test(String(current.buildId || ''))) {
      errors.push(`buildId سطر ${version} في السجل مش بصيغة ختم صحيحة: ${current.buildId}`);
    }
    if (!buildIdShape.test(String(buildId || ''))) {
      errors.push(`ختم الشجرة الحالي مش بصيغة ختم صحيحة للإصدار ${version}: ${buildId}`);
    }
    if (current.zip !== `agri-plus-src-${version}-modified-only.zip`) {
      errors.push(`اسم زيب ${version} في السجل مش الاسم المتوقع: ${current.zip}`);
    }
    const pending = current.status === 'pending-packaging'
      && String(current.sha256 || '').startsWith('unknown-pending-packaging')
      && String(current.bytes || '').startsWith('unknown-pending-packaging');
    const finalized = /^[0-9a-f]{64}$/.test(String(current.sha256 || '')) && Number(current.bytes) > 0;
    if (!pending && !finalized) errors.push(`سطر ${version} لا pending صريح ولا بصمة/حجم حقيقيان`);
  }
  return errors;
}

function assertReleaseRecord(buildId) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const logPath = path.join(ROOT, 'release-versions.json');
  let log;
  try { log = JSON.parse(fs.readFileSync(logPath, 'utf8')); }
  catch (e) { throw new Error('[build-stamp] release-versions.json غير مقروء: ' + ((e && e.message) || e)); }
  const errors = validateReleaseRecord(log, pkg.version, buildId);
  if (errors.length) throw new Error('[build-stamp] سجل التسليمات يمنع البناء:\n- ' + errors.join('\n- '));
}

/** يكتب `electron/build-id.json` (اللي `vite.config.ts` بيحقنه في الباندل). */
function writeBuildId() {
  const { buildId, srcHash: hash, commit } = computeBuildId();
  assertReleaseRecord(buildId);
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

module.exports = { computeBuildId, writeBuildId, srcHash, validateReleaseRecord };
