/**
 * حارس عنقود الفلوس — تقريب المال متماثل حول الصفر (M-84).
 *
 * العيب المقيس (دفعة القياس ٢٢): `roundMoney` كانت `Math.round((n + EPSILON) * 100) / 100`،
 * و`Math.round` بيقرّب النصف ناحية +∞ ⇒ السالب بيتقرّب ناحية الصفر:
 *   −1.005 → −1.00 · −2.675 → −2.67   بينما   1.005 → 1.01 · 2.675 → 2.68
 * يعني نفس الرقم بيتقرّب في اتجاهين حسب إشارته — فالمرتجع والخصم والتسوية بالسالب بيفرقوا.
 *
 * الحارس بيقيس الستة موجب وسالب، وبيتحقق إن كل دوال التقريب في الشجرة بتقرا من قاعدة واحدة.
 *
 * التشغيل: node tests/cluster-money-M84-rounding.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `m84-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/utils.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/amounts.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const M = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

// الرقم · الصح (نصف بعيد عن الصفر)
const CASES = [
  [1.005, 1.01], [2.675, 2.68], [100.004, 100], [0.125, 0.13], [1234.565, 1234.57], [0.005, 0.01],
  [-1.005, -1.01], [-2.675, -2.68], [-100.004, -100], [-0.125, -0.13], [-1234.565, -1234.57], [-0.005, -0.01]
];

console.log('\n=== عنقود الفلوس: تقريب المال متماثل حول الصفر (M-84) ===\n');

test('roundMoney: الستة موجب والستة سالب — نصف بعيد عن الصفر', () => {
  const wrong = [];
  for (const [input, want] of CASES) {
    const got = M.roundMoney(input);
    if (got !== want) wrong.push(`${input} → ${got} (الصح ${want})`);
  }
  console.log('      ' + CASES.map(([i]) => `${i} → ${M.roundMoney(i)}`).join(' · '));
  assert.deepEqual(wrong, [], 'تقريب غلط: ' + wrong.join(' · '));
});

test('التماثل: roundMoney(−x) = −roundMoney(x) لكل الحالات', () => {
  const broken = CASES.filter(([i]) => M.roundMoney(i) !== -M.roundMoney(-i));
  console.log(`      ${CASES.length} حالة · غير متماثلة: ${broken.length}`);
  assert.deepEqual(broken.map(([i]) => i), [], 'حالات غير متماثلة');
});

test('دوال التقريب التانية بتقرا من نفس القاعدة (مصدر واحد)', () => {
  const rows = [
    ['roundMoneyValue(1.005)', M.roundMoneyValue(1.005), 1.01],
    ['roundMoneyValue(−1.005)', M.roundMoneyValue(-1.005), -1.01],
    ['roundRate4(1.00005)', M.roundRate4(1.00005), 1.0001],
    ['roundRate4(−1.00005)', M.roundRate4(-1.00005), -1.0001],
    ['openingInventory.roundRate(−2.00005)', M.roundRate(-2.00005), -2.0001]
  ];
  console.log('      ' + rows.map(([n, got]) => `${n} = ${got}`).join(' · '));
  const bad = rows.filter(([, got, want]) => got !== want);
  assert.deepEqual(bad.map(([n]) => n), [], 'دالة بتقرّب بقاعدة تانية');
});

test('ضابط: الصفر والفراغ واللانهائي', () => {
  assert.equal(M.roundMoney(0), 0);
  assert.equal(M.roundMoney(-0), 0);
  assert.equal(M.roundMoney(NaN), 0);
  assert.equal(M.roundMoney(100), 100);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
