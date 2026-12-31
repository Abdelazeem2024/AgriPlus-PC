/**
 * حارس: الزيب لازم يطابق المصدر بالحرف — أي ملف ناقص يفشل باسمه.
 *
 * السبب (١٢ ديسمبر): زيب 1.7.25 اتسلّم ناقص `electron/license.cjs` (ضاع في خطوة الـzip) ⇒ البرنامج
 * على جهاز العميل بيرمي `Cannot find module` عند أول تحميل. الفحص بقى سكربت إلزامي:
 * `scripts/verify-zip-contents.mjs`، مربوط بـ`npm run zip:verify` و`zip:build`.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CANONICAL = require(path.join(process.cwd(), 'scripts/gitattributes-gate.cjs')).CANONICAL_GITATTRIBUTES;

const ROOT = process.cwd();
const SCRIPT = path.join(ROOT, 'scripts', 'verify-zip-contents.mjs');
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const run = (args) => {
  try { return { code: 0, out: execFileSync('node', [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { return { code: e.status || 1, out: String((e.stdout || '') + (e.stderr || '')) }; }
};

test('السكربت موجود ومربوط في package.json', () => {
  assert.ok(fs.existsSync(SCRIPT), 'سكربت التحقق مش موجود');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts && pkg.scripts['zip:verify'], 'مفيش npm run zip:verify');
  assert.ok(pkg.scripts && pkg.scripts['zip:build'], 'مفيش npm run zip:build');
});

test('زيب ناقص ملف ⇒ فشل باسم الملف', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zipverify-'));
  const zip = path.join(dir, 'broken.zip');
  // مصدر صغير: مجلد فيه ملفين، والزيب فيه واحد
  const src = path.join(dir, 'src');
  fs.mkdirSync(path.join(src, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(src, '.gitattributes'), CANONICAL);
  fs.writeFileSync(path.join(src, 'electron', 'license.cjs'), 'x');
  fs.writeFileSync(path.join(src, 'electron', 'db.cjs'), 'y');
  execFileSync('zip', ['-q', zip, '.gitattributes', 'electron/license.cjs'], { cwd: src });
  const r = run([zip, '--source', src]);
  assert.equal(r.code, 1, 'الزيب الناقص عدّى: ' + r.out);
  assert.ok(r.out.includes('electron/db.cjs'), 'الفشل مش بيسمّي الملف الناقص: ' + r.out);
});

test('زيب مطابق ⇒ نجاح', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zipverify2-'));
  const src = path.join(dir, 'src');
  fs.mkdirSync(path.join(src, 'electron'), { recursive: true });
  fs.mkdirSync(path.join(src, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(src, '.gitattributes'), CANONICAL);
  fs.writeFileSync(path.join(src, 'electron', 'license.cjs'), 'x');
  fs.copyFileSync(path.join(ROOT, 'scripts/build-stamp.cjs'), path.join(src, 'scripts/build-stamp.cjs'));
  const stamp = require(path.join(src, 'scripts/build-stamp.cjs'));
  const hash = stamp.srcHash(src);
  fs.writeFileSync(path.join(src, 'electron/build-id.json'),
    JSON.stringify({ buildId: '1.7.67-' + hash.slice(0, 12), srcHash: hash, commit: '' }) + '\n');
  const zip = path.join(dir, 'ok.zip');
  execFileSync('zip', ['-qr', zip, '.'], { cwd: src });
  const r = run([zip, '--source', src]);
  assert.equal(r.code, 0, 'زيب مطابق فشل: ' + r.out);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
