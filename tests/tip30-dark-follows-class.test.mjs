/**
 * tip30-غامق: `dark:` لازم يتبع كلاس `.dark` اللي التطبيق بيبدّله، مش إعداد النظام.
 *
 * قبل: Tailwind v4 الافتراضي بيربط `dark:` بـ`prefers-color-scheme`. التطبيق بيبدّل
 * بـ`.dark` على <html>. النتيجة: على ويندوز فاتح والتطبيق غامق، الـ155 يوتيليتي `dark:`
 * ميتين — `CustomerStatement` طلع «إجمالي» أبيض على أبيض (تباين 1.1:1 مقاس)؛ وعلى ويندوز
 * غامق والتطبيق فاتح، نفس الـ155 بيشتغلوا فوق تطبيق فاتح.
 *
 * البوابة بتقيس الباندل المبني نفسه (اللي بيتشحن)، مش النية في المصدر.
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

const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
const ctx = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');

test('التطبيق بيبدّل الوضع بكلاس .dark على <html>', () => {
  assert.match(ctx, /classList\.toggle\('dark'/, 'مفيش تبديل بـ.dark — البوابة دي مالهاش معنى ساعتها');
});

test('index.css بيعرّف المتغير dark على الكلاس (استراتيجية class مش media)', () => {
  assert.match(
    css,
    /@custom-variant\s+dark\s*\(\s*&:where\(\.dark\b/,
    'مفيش @custom-variant dark (&:where(.dark, .dark *)) في src/index.css'
  );
});

const distDir = path.join(ROOT, 'dist/assets');
const distCss = fs.existsSync(distDir)
  ? fs.readdirSync(distDir).filter((f) => f.endsWith('.css')).map((f) => path.join(distDir, f))
  : [];

test('الباندل المبني موجود (اللي بيتشحن)', () => {
  assert.ok(distCss.length > 0, 'مفيش dist/assets/*.css — البوابة لازم تقيس الباندل');
});

if (distCss.length) {
  const built = distCss.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const darkSelectors = (built.match(/\.dark\\:/g) || []).length;
  const mediaDark = (built.match(/prefers-color-scheme/g) || []).length;
  const classVariant = (built.match(/:where\(\.dark/g) || []).length;

  console.log('      الباندل: dark: =', darkSelectors, '| prefers-color-scheme =', mediaDark, '| :where(.dark =', classVariant);

  test('ولا يوتيليتي dark: واحد متبوع بـprefers-color-scheme في الباندل', () => {
    assert.equal(mediaDark, 0, 'الباندل لسه بيربط dark: بإعداد النظام (' + mediaDark + ' مرة)');
  });

  test('كل يوتيليتي dark: في الباندل متوصّل بكلاس .dark', () => {
    assert.ok(darkSelectors > 100, 'عدد يوتيليتي dark: في الباندل ' + darkSelectors);
    assert.ok(
      classVariant >= darkSelectors,
      'عدد :where(.dark =' + classVariant + ' أقل من يوتيليتي dark: =' + darkSelectors + ' — فيه قواعد مش متوصّلة بالكلاس'
    );
  });
}

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
