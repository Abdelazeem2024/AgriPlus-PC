/**
 * AGP-051 · AGP-053 · AGP-074 · AGP-080 (مقاس المشرف ١١:٢١) — أربع عيوب مؤكدة بالقياس.
 *
 * ٠٥١: `firstSeenAt` كان بيتسقّف على تاريخ البيلد ⇒ تثبيت متأخر يبدأ بتجربة منتهية.
 * ٠٥٣: مشغّل التستات كان بينادي بلا `AGRI_TREE` ⇒ حارس سليم بيرجع «مفيش سطر نتيجة».
 * ٠٧٤: مفتاح نسخ الأمان: ملف قديم غير مقروء ⇒ مفتاح جديد **بلا تحذير** = فقدان مفتاح صامت.
 * ٠٨٠: مفتاح التحديث الخاص كان بيتصدّر بلا تشفير.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const firstSeen = require(path.join(ROOT, 'electron', 'firstSeen.cjs'));
let safetyKey = null;
try { safetyKey = require(path.join(ROOT, 'electron', 'safetyKey.cjs')); } catch { safetyKey = null; }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ── AGP-051: تثبيت متأخر ───────────────────────────────────────────────────────────
const buildMs = Date.parse('2026-11-05T00:00:00.000Z');
const firstRunMs = Date.parse('2026-12-15T09:00:00.000Z');
const r = firstSeen.computeFirstSeenAt({ nowMs: firstRunMs, buildMs, trialStart: null });
console.log('  أول تشغيل متأخر:', JSON.stringify({ firstSeenAt: new Date(r.ms).toISOString(), cappedBy: r.cappedBy }));
eq('١) firstSeenAt = أول تشغيل حقيقي (١٥/١٢) مش تاريخ البيلد', new Date(r.ms).toISOString().slice(0, 10), '2026-12-15');
// بيلد قريب (١٤/١٢) ولسه مش بيسقّف بداية التجربة: أول تشغيل هو البداية
const recent = firstSeen.computeFirstSeenAt({ nowMs: Date.parse('2026-12-15T09:00:00.000Z'), buildMs: Date.parse('2026-12-14T00:00:00.000Z'), trialStart: null });
eq('٢) بيلد قريب ما بيسقّفش بداية التجربة', new Date(recent.ms).toISOString().slice(0, 10), '2026-12-15');
// ولو فيه trial_start أقدم، الأقدم هو البداية (ما بنمنحش تجربة جديدة)
const withTrial = firstSeen.computeFirstSeenAt({ nowMs: Date.parse('2026-12-15T09:00:00.000Z'), buildMs: Date.parse('2026-12-14T00:00:00.000Z'), trialStart: '2026-12-01T00:00:00.000Z' });
eq('٢ب) trial_start الأقدم هو بداية التجربة', new Date(withTrial.ms).toISOString().slice(0, 10), '2026-12-01');

// ── AGP-053: المشغّل يمرّر AGRI_TREE ───────────────────────────────────────────────
const runnerSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'run-all-tests.mjs'), 'utf8');
const passesTree = /AGRI_TREE:\s*process\.env\.AGRI_TREE\s*\|\|\s*process\.cwd\(\)/.test(runnerSrc);
eq('٣) مشغّل التستات بيمرّر AGRI_TREE للحراس', passesTree, true);

// ── AGP-074: مفتاح قديم غير مقروء ⇒ تحذير ─────────────────────────────────────────
if (safetyKey && typeof safetyKey.ensureSafetyKey === 'function') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp074-'));
  // ملف مفتاح بتاع تثبيت تاني (installId مختلف) ⇒ غير مقروء هنا
  fs.writeFileSync(safetyKey.keyFilePath(dir), JSON.stringify({ v: 2, installId: 'another-install', userDataPath: dir, protectedByOs: false, blob: 'x' }), { mode: 0o600 });
  const res = safetyKey.ensureSafetyKey(dir);
  console.log('  تحذير المفتاح:', String(res.warning || '').slice(0, 160));
  eq('٤) مفتاح جديد اتولّد', typeof res.key === 'string' && res.key.length > 0, true);
  // ١٧ ديسمبر: الشرط القديم كان بيمسك أي تحذير فيه «مش هتتفتح» — وتحذير «مفتاح مشتق من هوية
  // الجهاز» فيه نفس الكلمة، فكان بيطلع أخضر والتحذير الحقيقي (الملف القديم غير المقروء) غايب.
  // الشرط بقى على نص الحالة نفسها: «مفتاح تشفير النسخ القديم».
  eq('٥) وفيه تحذير بيقول إن مفتاح النسخ القديم مش مقروء', /مفتاح تشفير النسخ القديم/.test(String(res.warning || '')), true);
} else {
  eq('٤) وحدة مفتاح الأمان متاحة', false, true);
  eq('٥) وفيها ensureSafetyKey', false, true);
}

// ── AGP-080: المفتاح الخاص ما يتصدّرش بلا تشفير ───────────────────────────────────
const relSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'update-release.cjs'), 'utf8');
eq('٦) التصدير بيرفض بلا كلمة سر', /AGRI_UPDATE_KEY_PASSPHRASE/.test(relSrc) && /ما يتصدّرش بلا تشفير/.test(relSrc), true);
eq('٧) وبيستخدم cipher فعلاً', /cipher:\s*'aes-256-cbc'/.test(relSrc), true);
// إثبات إن التشفير نفسه شغال بنفس النداء
const { privateKey } = crypto.generateKeyPairSync('ed25519');
const enc = privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'a-long-enough-pass' }).toString();
eq('٨) PEM المشفّر مكتوب عليه ENCRYPTED', /ENCRYPTED/.test(enc), true);
// ١٧ ديسمبر: الفحص ٦/٧ كان بيدوّر على نص في الملف — وجود الكلمة في رسالة الخطأ كان كفاية
// حتى لو البوابة نفسها اتشالت. الفحص بقى **سلوكي**: بنشغّل السكربت الحقيقي.
const { spawnSync } = await import('node:child_process');
const kdir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp080-'));
const script = path.join(ROOT, 'scripts', 'update-release.cjs');
const noPass = spawnSync('node', [script, 'keygen', path.join(kdir, 'p.pem'), path.join(kdir, 'q.pem')], { cwd: kdir, encoding: 'utf8', env: { ...process.env, AGRI_UPDATE_KEY_PASSPHRASE: '' } });
eq('٩) تصدير المفتاح بلا كلمة سر بيفشل فعلاً', noPass.status !== 0, true);
eq('١٠) والرسالة بتقول ما يتصدّرش بلا تشفير', /ما يتصدّرش بلا تشفير/.test(String(noPass.stdout || '') + String(noPass.stderr || '')), true);
const withPass = spawnSync('node', [script, 'keygen', path.join(kdir, 'p2.pem'), path.join(kdir, 'q2.pem')], { cwd: kdir, encoding: 'utf8', env: { ...process.env, AGRI_UPDATE_KEY_PASSPHRASE: 'a-long-enough-pass' } });
eq('١١) وبكلمة سر بيكتب مفتاح مشفّر', withPass.status === 0 && /ENCRYPTED/.test(String(fs.readFileSync(path.join(kdir, 'p2.pem'), 'utf8'))), true);
fs.rmSync(kdir, { recursive: true, force: true });

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
