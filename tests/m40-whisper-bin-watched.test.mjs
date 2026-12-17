/**
 * M-40 — ثنائيات whisper بقت في بيان السلامة.
 *
 * المقيس قبل: `build/whisper-bin` (2.5MB: whisper-cli.exe، whisper.dll، ggml.dll، ggml-base.dll)
 * بتتشحن في الحزمة وبتتنفّذ، و`integrity-manifest.json` ما كانش فيه ولا واحد منها — تبديل
 * الملف ده تنفيذ كود في سياق البرنامج بلا كشف.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const integrity = require(path.join(ROOT, 'electron', 'integrity.cjs'));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'integrity-manifest.json'), 'utf8'));
const RES = ['whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll'];
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('الأربعة كلهم معلنين في البيان ببصمة', () => {
  for (const f of RES) {
    const key = 'res:whisper-bin/' + f;
    assert.ok(Object.prototype.hasOwnProperty.call(manifest, key), 'مش في البيان: ' + key);
    assert.match(manifest[key], /^[0-9a-f]{64}$/, 'بصمة غلط لـ' + key);
  }
});

test('البصمة المعلنة = بصمة الملف على القرص', () => {
  for (const f of RES) {
    const p = path.join(ROOT, 'build', 'whisper-bin', f);
    assert.ok(fs.existsSync(p), 'الملف مش موجود: ' + f);
    assert.equal(manifest['res:whisper-bin/' + f], sha(p), 'بصمة ' + f + ' مش مطابقة للملف');
  }
});

test('تبديل ثنائي whisper بيتكشف كعدم تطابق', () => {
  // نسخة من الشجرة: البيان + الثنائيات في مكانها، ونبدّل بايت في whisper-cli.exe
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm40-'));
  const electronDir = path.join(tmp, 'electron');
  const binDir = path.join(tmp, 'build', 'whisper-bin');
  fs.mkdirSync(electronDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'electron', 'integrity-manifest.json'), path.join(electronDir, 'integrity-manifest.json'));
  fs.copyFileSync(path.join(ROOT, 'electron', 'build-id.json'), path.join(electronDir, 'build-id.json'));
  // باقي الملفات المراقبة في مكانها كمان — عشان القياس يبقى على الثنائي بس
  for (const f of integrity.WATCHED_FILES) {
    fs.mkdirSync(path.dirname(path.join(electronDir, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'electron', f), path.join(electronDir, f));
  }
  for (const f of RES) fs.copyFileSync(path.join(ROOT, 'build', 'whisper-bin', f), path.join(binDir, f));
  const target = path.join(binDir, 'whisper-cli.exe');
  const buf = fs.readFileSync(target);
  buf[buf.length - 1] = buf[buf.length - 1] ^ 0xFF;
  fs.writeFileSync(target, buf);
  const r = integrity.checkIntegrity({ dir: electronDir, manifestPath: path.join(electronDir, 'integrity-manifest.json'), packaged: false });
  assert.equal(r.ok, false, 'تبديل الثنائي عدّى بلا كشف');
  assert.ok((r.mismatches || []).some((m) => m.includes('whisper-cli.exe')), 'التقرير مش بيسمّي الملف: ' + JSON.stringify(r.mismatches));
});

test('غياب الثنائيات (تخطيط حزمة مختلف) مش «tampered»', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm40b-'));
  const electronDir = path.join(tmp, 'electron');
  fs.mkdirSync(electronDir, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'electron', 'integrity-manifest.json'), path.join(electronDir, 'integrity-manifest.json'));
  fs.copyFileSync(path.join(ROOT, 'electron', 'build-id.json'), path.join(electronDir, 'build-id.json'));
  for (const f of integrity.WATCHED_FILES) {
    fs.mkdirSync(path.dirname(path.join(electronDir, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'electron', f), path.join(electronDir, f));
  }
  // الثنائيات مش موجودة في التخطيط ده — لازم يتخطى بهدوء مش يحمرّ
  const r = integrity.checkIntegrity({ dir: electronDir, manifestPath: path.join(electronDir, 'integrity-manifest.json'), packaged: false });
  const named = (r.mismatches || []).filter((m) => m.includes('whisper') || m.includes('ggml'));
  assert.deepEqual(named, [], 'غياب الثنائيات اتحوّل لعدم تطابق: ' + JSON.stringify(named));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
