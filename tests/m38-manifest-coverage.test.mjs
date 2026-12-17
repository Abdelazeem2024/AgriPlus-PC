/**
 * M-38 — تغطية بيان السلامة: كل ملف حساس في `electron/` مراقب، واللي برّه مذكور بالاسم وسببه.
 *
 * المقيس قبل: البيان ١٤ بصمة، وفي `electron/` تسعة عشر ملفاً — خمسة بره المراقبة، منهم
 * `licenseRecord.cjs` (سجل الترخيص) و`zipUtil.cjs` (فك الأرشيف) و`backup.cjs` و`closeGuard.cjs`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const integrity = require(path.join(ROOT, 'electron', 'integrity.cjs'));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'integrity-manifest.json'), 'utf8'));

// بره البيان **بالاسم وبسببه**. أي ملف تاني بره البيان = أحمر.
const EXCLUDED = {
  'aiVoice.cjs': 'ميزة صوتية (تحويل نص لكلام) — مش ترخيص ولا سلامة بيانات'
};
// ملفات مش كود: بتتولد من البناء وبتتقارن في مكانها.
const META = new Set(['build-id.json', 'integrity-manifest.json']);

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

// ١٥ ديسمبر: الفحص بقى **شجرياً** على كل مجلدات `electron/`، مش جذر + `updates/` بس.
// السبب: `electron/sync/` كله (٦ ملفات) كان بره البيان والحارس القديم ما شافهوش،
// وsafetyKey.cjs كان بره البيان كمان. أي مجلد فرعي جديد بيدخل دلوقتي على الحارس أوتوماتيك.
function walk(dir, prefix) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + '/' + ent.name : ent.name;
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'bin' || ent.name === 'whisper') continue;
      out.push(...walk(path.join(dir, ent.name), rel));
    } else if (/\.(cjs|json|js|ps1)$/.test(ent.name) && !META.has(rel)) {
      out.push(rel);
    }
  }
  return out;
}
const electronFiles = walk(path.join(ROOT, 'electron'), '');

test('كل ملف في electron/ إما مراقب أو مستثنى بالاسم', () => {
  const watched = new Set(integrity.WATCHED_FILES || []);
  const gaps = electronFiles.filter((f) => !watched.has(f) && !EXCLUDED[f]);
  assert.deepEqual(gaps, [], 'ملفات بره البيان وبره الاستثناء المسمّى: ' + gaps.join(', '));
});

test('الفحص الشجري شايف الملفات الحقيقية (مش قايمة فاضية بتعدّي)', () => {
  assert.ok(electronFiles.length >= 20, 'الفحص لقى ' + electronFiles.length + ' ملف بس — الفحص نفسه بايظ');
  assert.ok(electronFiles.includes('sync/syncQueue.cjs'), 'sync/syncQueue.cjs مش داخل في الفحص');
  assert.ok(electronFiles.includes('safetyKey.cjs'), 'safetyKey.cjs مش داخل في الفحص');
  const manifestKeys = Object.keys(manifest).filter((k) => !k.startsWith('_'));
  for (const f of electronFiles) {
    if (EXCLUDED[f]) continue;
    assert.ok(manifestKeys.includes(f), 'مراقب في القايمة بس مش محسوب في البيان: ' + f);
  }
});

test('كل ملف مراقب موجود على القرص', () => {
  for (const f of integrity.WATCHED_FILES || []) {
    assert.ok(fs.existsSync(path.join(ROOT, 'electron', f)), 'ملف مراقب مش موجود: ' + f);
  }
});

test('البيان على القرص بيغطي كل ملف مراقب', () => {
  for (const f of integrity.WATCHED_FILES || []) {
    assert.ok(Object.prototype.hasOwnProperty.call(manifest, f), 'البيان ناقص بصمة: ' + f);
  }
});

test('ملفات الترخيص والسلامة الحرجة كلها مراقبة', () => {
  const watched = new Set(integrity.WATCHED_FILES || []);
  for (const f of ['license.cjs', 'licenseState.cjs', 'licenseRecord.cjs', 'licenseReuse.cjs',
    'licenseRowRestore.cjs', 'oldFingerprint.cjs', 'activationExpiry.cjs', 'trialClock.cjs',
    'integrity.cjs', 'db.cjs', 'main.cjs', 'backupArchive.cjs', 'backup.cjs', 'zipUtil.cjs', 'closeGuard.cjs']) {
    assert.ok(watched.has(f), 'ملف حساس بره البيان: ' + f);
  }
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
