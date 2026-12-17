/**
 * tip29-ب (G3) — معرّف البناء مثبّت برّه البيان.
 *
 * المشكلة: المولّد كان بيخترع معرّف جديد كل مرة، فإعادة توليد البيان بتغيّر البيان **والمعرّف** مع
 * بعض، والفحص ما بيفرقش بين بيان اتغيّر وبيان اتولد. الحل: `electron/build-id.json` متعقَّب في
 * الشجرة، والمولّد بيعيد استخدامه، فإعادة توليد البيان لوحدها بتخلّي نفس الهوية ببصمة مختلفة.
 *
 * الاختبار بيقيس سلوك الموديول نفسه على مجلد مؤقت: توليد بلا معرّف صريح، قراءة المصدر الخارجي،
 * وإن الملف المتعقَّب موجود في الشجرة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const integrity = require('../electron/integrity.cjs');
const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function shop() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tip29-'));
  for (const f of integrity.WATCHED_FILES) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), `// ${f}\n`, 'utf8');
  }
  return { dir, manifestPath: path.join(dir, 'integrity-manifest.json'), statePath: path.join(dir, 'userData', 'integrity-state.json'), watchedFiles: integrity.WATCHED_FILES, retryDelayMs: 1, attempts: 2 };
}

test('١. معرّف البناء متعقَّب في الشجرة وبيتشحن', () => {
  const p = path.join(ROOT, 'electron/build-id.json');
  assert.ok(fs.existsSync(p), 'electron/build-id.json مش موجود في الشجرة');
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(typeof raw.buildId, 'string');
  assert.ok(raw.buildId.length > 3, 'buildId فاضي');
});

test('٢. المولّد بلا معرّف صريح بيعيد استخدام المعرّف الموجود، مش بيخترع واحد', () => {
  const cfg = shop();
  fs.writeFileSync(path.join(cfg.dir, 'build-id.json'), JSON.stringify({ buildId: 'PIN-1' }), 'utf8');
  const manifest = integrity.generateManifest(cfg);
  assert.equal(manifest['_buildId'], 'PIN-1', 'المولّد اخترع معرّف جديد بدل الموجود');
  fs.rmSync(cfg.dir, { recursive: true, force: true });
});

test('٣. الفحص بيقرا المعرّف من الملف الخارجي (buildIdSource=external)', () => {
  const cfg = shop();
  integrity.generateManifest({ ...cfg, buildId: 'PIN-2' });
  fs.writeFileSync(path.join(cfg.dir, 'build-id.json'), JSON.stringify({ buildId: 'PIN-2' }), 'utf8');
  const r = integrity.checkIntegrity({ ...cfg, boot: true });
  assert.equal(r.ok, true, 'الفحص فشل: ' + (r.message || ''));
  assert.equal(r.buildIdSource, 'external', 'المعرّف مش بيتقرا من الملف الخارجي: ' + r.buildIdSource);
  fs.rmSync(cfg.dir, { recursive: true, force: true });
});

test('٤. نفس المعرّف ببصمة ملف مختلفة = تعديل مكشوف', () => {
  const cfg = shop();
  integrity.generateManifest({ ...cfg, buildId: 'PIN-3' });
  fs.writeFileSync(path.join(cfg.dir, 'build-id.json'), JSON.stringify({ buildId: 'PIN-3' }), 'utf8');
  assert.equal(integrity.checkIntegrity({ ...cfg, boot: true }).ok, true);
  fs.writeFileSync(path.join(cfg.dir, integrity.WATCHED_FILES[0]), '// tampered\n', 'utf8');
  const r = integrity.checkIntegrity({ ...cfg, boot: true });
  assert.equal(r.ok, false, 'التعديل ما اتكشفش');
  assert.ok(String(r.message).includes(integrity.WATCHED_FILES[0]), 'الملف المتأثر مش مسمّى: ' + r.message);
  fs.rmSync(cfg.dir, { recursive: true, force: true });
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed ? 1 : 0);
