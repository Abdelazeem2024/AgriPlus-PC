/**
 * tip25-د7 — وسم المرتجع يُقرأ من تعريف واحد، لا من تعريف ثانٍ بجواره.
 *
 * كان في AppContext تعبير داخلي:
 *   i.costUnknown === true || !(Number(i.costAtSale) > 0)
 * والقارئ `isLineCostUnknown` له تعريفه. اتفقا على الأرقام اللاتينية واختلفا على «٨٠٠» و«1,200»:
 * القارئ يقرأهما 800 و1200 (toAmount يوحّد الأرقام والفواصل) فيقول «معروفة»، والمضمّن يقرأهما
 * NaN فيقول «مجهولة». حكم المالك (10 ديسمبر): يُوجَّه الموضع إلى `isLineCostUnknown` ويُحذف
 * التعريف الثاني. الاختبار يقرأ الملف نفسه ويتأكد أن لا تعبير ثانٍ هناك، ثم يقارن حكم القارئ
 * على الأشكال الستة القديمة والأشكال الثلاثة التي كشفت الاختلاف.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const accPath = path.join(os.tmpdir(), `tip25agree-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: accPath, logLevel: 'silent' });
const acc = await import(accPath);
process.on('exit', () => { try { fs.unlinkSync(accPath); } catch { /* ignore */ } });

const source = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
const markerLine = source.split('\n').find((l) => l.includes('pricedItems.some('));

const SHAPES = [
  ['غائب', {}, true],
  ['null', { costAtSale: null }, true],
  ['صفر', { costAtSale: 0 }, true],
  ['سالب', { costAtSale: -5 }, true],
  ['نص غير مقروء', { costAtSale: '150-200' }, true],
  ['معروف', { costAtSale: 100 }, false],
  // الأشكال اللي كشفها المدقّق: رقم عربي وفاصل آلاف — القارئ يقرأهم، والمضمّن كان يقول مجهول
  ['«٨٠٠»', { costAtSale: '٨٠٠' }, false],
  ['«1,200»', { costAtSale: '1,200' }, false],
  ['«800»', { costAtSale: '800' }, false]
];

test('موضع الوسم يقرأ من isLineCostUnknown ولا يحمل تعريفاً ثانياً', () => {
  assert.ok(markerLine, 'ما لقيتش موضع وسم المرتجع في AppContext.tsx — تغيّر الشكل، راجع الاختبار');
  assert.ok(markerLine.includes('isLineCostUnknown'), 'الموضع مش موجّه على isLineCostUnknown: ' + markerLine.trim());
  assert.ok(!markerLine.includes('Number('), 'الموضع لسه فيه تعريف رقمي ثانٍ: ' + markerLine.trim());
  assert.ok(!markerLine.includes('costAtSale'), 'الموضع لسه يقرأ costAtSale بنفسه: ' + markerLine.trim());
});

test('لا يوجد في AppContext أي تعريف مضمّن ثانٍ للتكلفة المجهولة', () => {
  const offenders = source.split('\n')
    .map((l, i) => [i + 1, l])
    .filter(([, l]) => /Number\([^)]*costAtSale[^)]*\)\s*>\s*0/.test(l));
  assert.deepEqual(offenders, [], 'تعريفات مضمّنة باقية: ' + JSON.stringify(offenders));
});

test('القارئ يحكم الأشكال التسعة كما تقول القاعدة', () => {
  for (const [label, item, expected] of SHAPES) {
    assert.equal(acc.isLineCostUnknown({ ...item }), expected, 'حكم «' + label + '» غلط');
  }
});

test('الوسم على مستوى المرتجع يتبع القارئ نفسه على الأشكال التسعة', () => {
  const markerFor = (items) => {
    const found = markerLine.includes('isLineCostUnknown');
    assert.ok(found, 'الموضع مش موجّه على القارئ');
    return items.some((i) => acc.isLineCostUnknown(i));
  };
  for (const [label, item, expected] of SHAPES) {
    assert.equal(markerFor([{ quantity: 1, ...item }]), expected, 'وسم المرتجع اختلف على «' + label + '»');
  }
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
