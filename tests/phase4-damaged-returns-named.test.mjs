/**
 * ٤٢ (١١ ديسمبر) — المرتجع التالف بيتسمّى بعدّده ومبلغه، زي الفاتورة التالفة.
 *
 * العيب: مرتجع تالف (بنوده لا تُقرأ) كان بيتعدّ في «بنود تكلفتها غير معروفة» وبيأثر في الربح
 * المعروف، والشاشة بتسمّي **الفاتورة** التالفة بعدّدها ومبلغها وبتسكت عن المرتجع. فالمحل يقرا
 * «١٢ بند» ومش عارف منهم كام مرتجع ولا قيمتهم.
 *
 * النوع: (أ) و(ب) **بيشغّلوا منطق المنتج** (ملخص الأرباح الحقيقي وجملة العدد)، (ج) **بيقرا المصدر**
 * (الشاشة بتعرض البلوك من نفس الحقول).
 *
 * التشغيل: node phase4-damaged-returns-named.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dmgret-'));
fs.writeFileSync(path.join(work, 'acc.js'), `export * from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'accounting.ts'))};\n`);
fs.writeFileSync(path.join(work, 'cnt.js'), `export * from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'arabicCount.ts'))};\n`);
const outAcc = path.join(work, 'acc.cjs');
const outCnt = path.join(work, 'cnt.cjs');
await esbuild.build({ entryPoints: [path.join(work, 'acc.js')], bundle: true, format: 'cjs', platform: 'node', outfile: outAcc, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' } });
await esbuild.build({ entryPoints: [path.join(work, 'cnt.js')], bundle: true, format: 'cjs', platform: 'node', outfile: outCnt, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' } });
const A = await import(pathToFileURL(outAcc).href);
const C = await import(pathToFileURL(outCnt).href);

const PRODUCTS = [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 150, currentStock: 10, minStock: 0, category: 'عام', createdAt: '2026-12-01' }];
const damagedReturn = (id, total) => ({ id, number: 'RET-' + id, customerId: 'c1', customerName: 'أحمد', date: '2026-12-05', items: [], total, dataDamaged: true });
const healthyReturn = (id, total) => ({ id, number: 'RET-' + id, customerId: 'c1', customerName: 'أحمد', date: '2026-12-05', items: [{ productId: 'p1', quantity: 1, unitPrice: 150, total: 150 }], total });

console.log('\nأ) ملخص الأرباح بيعرف المرتجع التالف ويعدّه ويسمّي مبلغه:');
test('مرتجع تالف واحد: العدّ ١، المبلغ ٤٠٠، ورقمه متسمّى', () => {
  const s = A.getProfitSummary([], [damagedReturn('r1', 400)], PRODUCTS);
  assert.equal(s.damagedReturnCount, 1, 'العدّ: ' + s.damagedReturnCount);
  assert.equal(s.damagedReturnValue, 400, 'المبلغ: ' + s.damagedReturnValue);
  assert.deepEqual(s.damagedReturnNumbers, ['RET-r1'], JSON.stringify(s.damagedReturnNumbers));
});
test('مرتجع سليم ما بيتعدّش مرتجعاً تالفاً', () => {
  const s = A.getProfitSummary([], [healthyReturn('r2', 150)], PRODUCTS);
  assert.equal(s.damagedReturnCount, 0, 'العدّ: ' + s.damagedReturnCount);
  assert.equal(s.damagedReturnValue, 0, 'المبلغ: ' + s.damagedReturnValue);
});

console.log('\nب) جملة العدد بالعربي في كل حالة (واحد · اتنين · ٣-١٠ · ١١+):');
for (const [n, must] of [[1, /مرتجع واحد/], [2, /مرتجعين/], [5, /5 مرتجعات/], [12, /12 مرتجعاً/]]) {
  test(`«${n}»: ${must}`, () => {
    const msg = C.damagedReturnsNotice(n);
    assert.match(msg, must, msg);
    assert.ok(msg.includes('لا تُقرأ'), 'الجملة مش بتقول السبب: ' + msg);
  });
}
test('المثنى فعل وضمير مثنى (ما ينقلبش لمفرد في آخر الجملة)', () => {
  const msg = C.damagedReturnsNotice(2);
  assert.match(msg, /يُصلَحا/, msg);
  assert.match(msg, /افتحهما/, msg);
});

console.log('\nج) الشاشة بترسم البلوك من نفس الحقول:');
test('Profits.tsx بياخد العدّ والمبلغ والأرقام من الملخص وبيعرض الجملة', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
  for (const k of ['damagedReturnCount', 'damagedReturnNumbers', 'damagedReturnValue']) {
    assert.ok(src.includes(k), 'الشاشة مش بتقرا ' + k);
  }
  assert.match(src, /damagedReturnsNotice\(damagedReturnCount\)/, 'الجملة مش معروضة');
  assert.match(src, /formatCurrency\(damagedReturnValue\)/, 'المبلغ مش معروض');
});

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
if (failed) process.exit(1);
