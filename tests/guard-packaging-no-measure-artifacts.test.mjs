/**
 * عيب تعبئة — أدوات قياس داخلية بتتشحن جوّه النسخة اللي في إيد العميل.
 *
 * المقاس على الزيب المسلَّم `04a47638`: `public/__measure-invoice.html` موجود، وبيتبني في
 * `dist/__measure-invoice.html` كمان — صفحة قياس بتعمل iframe لشاشة الفاتورة وتقرا الـDOM
 * بتاعها (`contentDocument`)، أي إنها بتوصل لواجهة البرنامج من نفس الأصل. ومعاها في `tools/`
 * سكربتات قياس (`measure-open.mjs`) اتشحنت في نفس الزيب.
 *
 * الحارس بيقيس الأصول اللي بتتبني في التطبيق (`public/` و`dist/`) وسكربتات القياس في `tools/`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

test('مفيش ملف قياس (`__*`) في public/ — الأصول اللي بتتبني في التطبيق', () => {
  const bad = list(path.join(ROOT, 'public')).filter((n) => n.startsWith('__'));
  assert.equal(bad.length, 0, 'أدوات قياس في أصول التطبيق: ' + bad.join(', '));
});

test('مفيش ملف قياس (`__*`) في dist/ — الباندل المبني', () => {
  const bad = list(path.join(ROOT, 'dist')).filter((n) => n.startsWith('__'));
  assert.equal(bad.length, 0, 'أدوات قياس في الباندل: ' + bad.join(', '));
});

test('مفيش خرائط مصدر (`.map`) في dist/assets', () => {
  const assets = list(path.join(ROOT, 'dist', 'assets'));
  const bad = assets.filter((n) => n.endsWith('.map'));
  assert.equal(bad.length, 0, 'خرائط مصدر في الباندل: ' + bad.join(', '));
});

test('مفيش سكربتات قياس (`measure-*`) في tools/', () => {
  const bad = list(path.join(ROOT, 'tools')).filter((n) => /^measure[-_.]/.test(n));
  assert.equal(bad.length, 0, 'سكربتات قياس بتتشحن: ' + bad.join(', '));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
