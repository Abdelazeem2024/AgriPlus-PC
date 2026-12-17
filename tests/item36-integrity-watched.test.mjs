/**
 * بند 36 — كل ملف بيحكم الترخيص أو التجربة مراقب بالنزاهة (حكم 16:24)
 * ===============================================================
 * المقاس اللي جاب البند: trialClock.cjs بيحكم بداية التجربة (ومكانها المشترك على الجهاز)
 * وكان بره WATCHED_FILES — يعني تعديله يفتح تجربة جديدة من غير ما فحص السلامة يشوفه.
 * نفس القاعدة على ملفات الترخيص اللي دخلت في 09/10/12.
 *
 * التشغيل: node tests/item36-integrity-watched.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const integrity = require(path.join(ROOT, 'electron', 'integrity.cjs'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

const MUST_WATCH = ['trialClock.cjs', 'oldFingerprint.cjs', 'licenseRowRestore.cjs', 'activationExpiry.cjs'];

function copyElectron() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-watched-'));
  for (const f of fs.readdirSync(path.join(ROOT, 'electron'))) {
    const src = path.join(ROOT, 'electron', f);
    if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(dir, f));
    // ١٥ ديسمبر: البيان بقى يغطي `sync/` كمان، فنسخة المجلد لازم تنقل المجلد الفرعي وإلا
    // الفحص بيقول «ملفات مراقبة مش معلنة» وهي مش موجودة في النسخة أصلاً (أحمر كاذب).
    else if (f === 'updates' || f === 'sync') fs.cpSync(src, path.join(dir, f), { recursive: true });
  }
  return dir;
}

console.log('\n=== بند 36: ملفات الترخيص والتجربة مراقبة ===\n');

test('١) الملفات الحاكمة كلها في WATCHED_FILES', () => {
  const watched = integrity.WATCHED_FILES || [];
  const missing = MUST_WATCH.filter((f) => !watched.includes(f));
  console.log('      المراقب: ' + watched.join(' · '));
  assert.deepEqual(missing, [], 'ملفات حاكمة بره المراقبة: ' + missing.join(', '));
});

test('٢) تعديل trialClock.cjs فعلاً بيتكشف كتعديل (بيان حقيقي على نسخة من مجلد البرنامج)', () => {
  const dir = copyElectron();
  // معرّف البناء من build-id.json اللي في المجلد نفسه (زي البناء الحقيقي).
  const cfg = { dir, manifestPath: path.join(dir, 'integrity-manifest.json'), statePath: path.join(dir, 'integrity-state.json'), retryDelayMs: 1 };
  integrity.configure(cfg);
  integrity.generateManifest(cfg);
  const clean = integrity.checkIntegrity(cfg);
  assert.equal(clean.ok, true, 'نسخة سليمة طلعت مش سليمة: ' + String(clean.message).slice(0, 160));
  fs.appendFileSync(path.join(dir, 'trialClock.cjs'), '\n// سطر زيادة = تعديل\n', 'utf8');
  integrity.invalidateIntegrityCache();
  const bad = integrity.checkIntegrity(cfg);
  console.log('      بعد التعديل: ok=' + bad.ok + ' · ' + String((bad.mismatches || []).join(', ')).slice(0, 120));
  assert.equal(bad.ok, false, 'تعديل trialClock.cjs عدّى من غير كشف');
  assert.ok((bad.mismatches || []).some((m) => String(m).includes('trialClock.cjs')), 'التعديل اتكشف بس مش مسمّى: ' + JSON.stringify(bad.mismatches));
});

test('٣) oldFingerprint.cjs كمان بيتكشف لو اتعدّل', () => {
  const dir = copyElectron();
  const cfg = { dir, manifestPath: path.join(dir, 'integrity-manifest.json'), statePath: path.join(dir, 'integrity-state.json'), retryDelayMs: 1 };
  integrity.configure(cfg);
  integrity.generateManifest(cfg);
  fs.appendFileSync(path.join(dir, 'oldFingerprint.cjs'), '\n// تعديل\n', 'utf8');
  integrity.invalidateIntegrityCache();
  const bad = integrity.checkIntegrity(cfg);
  assert.equal(bad.ok, false, 'تعديل oldFingerprint.cjs عدّى');
  assert.ok((bad.mismatches || []).some((m) => String(m).includes('oldFingerprint.cjs')));
});

test('٤) activationExpiry.cjs كمان بيتكشف لو اتعدّل (ملف ١٧)', () => {
  const dir = copyElectron();
  const cfg = { dir, manifestPath: path.join(dir, 'integrity-manifest.json'), statePath: path.join(dir, 'integrity-state.json'), retryDelayMs: 1 };
  integrity.configure(cfg);
  integrity.generateManifest(cfg);
  fs.appendFileSync(path.join(dir, 'activationExpiry.cjs'), '\n// تعديل\n', 'utf8');
  integrity.invalidateIntegrityCache();
  const bad = integrity.checkIntegrity(cfg);
  assert.equal(bad.ok, false, 'تعديل activationExpiry.cjs عدّى من غير كشف');
  assert.ok((bad.mismatches || []).some((m) => String(m).includes('activationExpiry.cjs')), 'التعديل اتكشف بس مش مسمّى: ' + JSON.stringify(bad.mismatches));
});

console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (' + passed + '/' + passed + ')' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
