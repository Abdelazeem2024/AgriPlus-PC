/**
 * المرحلة 4 — الغياب مش صفر: `formatMoney(null)`.
 *
 * `Number(null) === 0`، فـ`null` كان بيعدّي من حارس `Number.isFinite` ويطبع «0.00 ج.م» —
 * يعني مبلغ مجهول بيتعرض للمحاسب كصفر معروف. والملف نفسه مكتوب فيه إن «صفر على ورقة محاسب كدبة».
 * القانون: null وundefined وNaN ⇒ «غير معروف»، والصفر الحقيقي 0 ⇒ «0.00».
 */
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import os from 'node:os';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `fmt-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(process.cwd(), 'src/lib/utils.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const U = await import(out);

console.log('\n=== المرحلة 4: الغياب مش صفر ===\n');

test('null ⇒ غير معروف (كان «0.00 ج.م»)', () => {
  assert.equal(U.formatMoney(null), 'غير معروف');
});
test('undefined ⇒ غير معروف', () => {
  assert.equal(U.formatMoney(undefined), 'غير معروف');
});
test('NaN ⇒ غير معروف', () => {
  assert.equal(U.formatMoney(NaN), 'غير معروف');
});
test('الصفر الحقيقي يفضل صفر — «0.00 ج.م»', () => {
  assert.equal(U.formatMoney(0), '0.00 ج.م');
});
test('formatCurrency هو نفس الدالة (مفيش فورماتر تاني)', () => {
  assert.equal(U.formatCurrency(null), 'غير معروف');
  assert.equal(U.formatCurrency(1234.5, 'ر.س'), '1,234.50 ر.س');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
