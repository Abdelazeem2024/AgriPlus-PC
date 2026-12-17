/**
 * مجلد النسخ بيتعرض مرة واحدة صح — التنضيف من المصدر.
 *
 * تشغيل حقيقي (١١ ديسمبر): مسار مجلد النسخ ظهر على الشاشة «//tmp/backups» بشرطتين.
 * الفاصل المكرّر بيتبني في المسار نفسه، فتنضيفه في العرض بيسيب القاعدة ملوّثة (كل قارئ
 * تاني للمسار هيشوف الشرطتين). التنضيف بقى في `normalizeConfig` — المصدر اللي كل شاشة بتقرا منه.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(path.join(ROOT, 'x.js'));
const backup = require(path.join(ROOT, 'electron/backup.cjs'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const sep = process.platform === 'win32' ? '\\' : '/';
const norm = (p) => backup.normalizeConfig({ backupPath: p }).backupPath;

console.log('\n=== مسار مجلد النسخ ===\n');

test('١) فاصل مكرّر في الأول بيتحوّل لواحد', () => {
  const out = norm(`${sep}${sep}tmp${sep}backups`);
  assert.equal(out.startsWith(sep + sep), false, 'لسه بشرطتين في الأول: ' + out);
  assert.equal(out, `${sep}tmp${sep}backups`, 'المسار: ' + out);
});

test('٢) فاصل مكرّر في النص بيتحوّل لواحد', () => {
  assert.equal(norm(`${sep}tmp${sep}${sep}backups`), `${sep}tmp${sep}backups`);
});

test('٣) فاصل في الآخر بيتشال', () => {
  assert.equal(norm(`${sep}tmp${sep}backups${sep}`), `${sep}tmp${sep}backups`);
});

test('٤) المسار النضيف ما بيتغيّرش', () => {
  assert.equal(norm(`${sep}tmp${sep}backups`), `${sep}tmp${sep}backups`);
});

test('٥) الجذر بيفضل جذر', () => {
  assert.equal(norm(sep), sep, 'الجذر اتمسح: ' + JSON.stringify(norm(sep)));
});

test('٦) مسار فاضي بيفضل فاضي (مفيش مجلد متسجّل)', () => {
  assert.equal(norm(''), '');
  assert.equal(backup.normalizeConfig({}).backupPath, '');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
