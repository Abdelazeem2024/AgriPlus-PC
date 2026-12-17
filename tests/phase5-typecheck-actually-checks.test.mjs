/**
 * «tsc = 0» لازم يعني إن فيه ملفات اتفحصت فعلاً.
 *
 * ١١ ديسمبر: القارئ A قال `tsc = 0` على 1.7.17 وأنا لقيت `TS2353` على نفس الكوميت. الاتنين
 * صح — بأمرين مختلفين:
 *   `npm run typecheck` = `tsc -b --pretty false`      ⇒ **أحمر** (TS2353 في AppContext:2925)
 *   `tsc --noEmit`                                      ⇒ **أخضر** وهو **مش بيفحص ولا ملف**
 * لأن `tsconfig.json` عنده `"files": []` و`references` بس؛ بلا `-b` مفيش مشروع بيتفتح.
 * حارس أخضر بلا فحص = أسوأ من أحمر، فالقاعدة هنا: أي أمر نوعيات بيتقال عليه «صفر» لازم يكون
 * بيفحص مشاريع الـreferences فعلاً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const tsconfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'tsconfig.json'), 'utf8'));

console.log('\n=== «tsc = 0» بيفحص فعلاً؟ ===\n');

test('١) سكربت typecheck بيستخدم `-b` (مش فحص فاضي)', () => {
  const script = String((pkg.scripts || {}).typecheck || '');
  assert.match(script, /tsc\b/, 'مفيش سكربت typecheck: ' + script);
  assert.match(script, /\s-b\b|\s--build\b/, 'السكربت بلا `-b` — مع `files: []` و`references` ده بيفحص صفر ملف: ' + script);
});

test('٢) ولو `tsconfig.json` بلا ملفات، لازم يكون فيه references (وإلا مفيش حاجة تتفحص)', () => {
  const hasFiles = Array.isArray(tsconfig.files) && tsconfig.files.length > 0;
  const refs = Array.isArray(tsconfig.references) ? tsconfig.references : [];
  assert.ok(hasFiles || refs.length > 0, 'tsconfig بلا ملفات وبلا references — أي فحص هيكون فاضي');
});

test('٣) كل مشروع في الـreferences موجود على القرص', () => {
  for (const r of tsconfig.references || []) {
    const p = path.join(ROOT, String(r.path || ''));
    assert.ok(fs.existsSync(p), 'مشروع مش موجود: ' + r.path);
  }
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
