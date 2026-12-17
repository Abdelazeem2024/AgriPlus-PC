/**
 * المرحلة 4 — حوار حارس الحذف: «الفرق مش معروف» ≠ «متساوية».
 *
 * كان `differencePhrase(d)` بيحوّل `d` بـ`Number(d) || 0`، فـNaN/∞ بقت صفراً، و`d < 0` و`d > 0`
 * غلط، فالدالة كانت ترجّع «المسجّلة مساوية لتكلفة الدفعات الباقية» — والحوار ده بيقرر حذف.
 * «متساوية» ادعاء، و«مش معروف» حقيقة.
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

const out = path.join(os.tmpdir(), `lcp-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(process.cwd(), 'src/lib/layerCostPhrase.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { differencePhrase } = await import(out);

console.log('\n=== المرحلة 4: الفرق المش معروف ===\n');

test('NaN ⇒ «غير معروف»، مش «متساوية»', () => {
  const s = differencePhrase(NaN);
  assert.match(s, /غير معروف/, 'الفرق NaN ما اتسمّاش غير معروف: ' + s);
  assert.doesNotMatch(s, /مساوية/, 'الفرق NaN اتدّعى «متساوية»: ' + s);
});
test('Infinity ⇒ «غير معروف»', () => {
  assert.match(differencePhrase(Infinity), /غير معروف/);
  assert.match(differencePhrase(-Infinity), /غير معروف/);
});
test('ضابط: الصفر الحقيقي ⇒ «متساوية»', () => {
  assert.equal(differencePhrase(0), 'المسجّلة مساوية لتكلفة الدفعات الباقية');
});
test('ضابط: السالب والموجب لسه بيتنطقوا بالرقم', () => {
  assert.match(differencePhrase(-50), /أقل من تكلفة الدفعات الباقية/);
  assert.match(differencePhrase(-50), /50\.00/);
  assert.match(differencePhrase(50), /أعلى من تكلفة الدفعات الباقية/);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
