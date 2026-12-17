/**
 * السعر الغامض على السطر: `1.500` بيتحسم إزاي على 1.7.21؟
 *
 * المقيس على مكوّن الخانة الحقيقي (`NumberInput`): القراءتين المعروضتين، اللي بيتبعت للمخزن
 * قبل الحسم وبعده، وإن الحسم على السطر نفسه مش في حوار.
 *
 * تشغيل من جذر الشجرة: node tests/phase5-ambiguous-price-on-line.test.mjs
 */
import assert from 'node:assert/strict';
import { mountNumberField } from './helpers/ambiguous-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { open } = await mountNumberField({ root: ROOT });
const money = () => open({ decimals: 2, fieldLabel: 'سعر الوحدة', showStored: true });

const amb = money().send('1.500');
console.log('1.500 ⇒ أزرار الحسم:', JSON.stringify(amb.picks.map((b) => b.props['data-ambiguous-pick'])), '· اللي اتبعت للمخزن:', JSON.stringify(amb.sent), '· التلميح:', (amb.hint || '').slice(0, 120));
const plain = money().send('1.5');
const thousands = money().send('1,500');
console.log('1.5 ⇒', JSON.stringify(plain.sent), '· 1,500 ⇒', JSON.stringify(thousands.sent));

test('١) «1.500» ما بيتبعتش رقم للمخزن قبل الحسم', () => {
  assert.deepEqual(amb.sent, [], 'اتبعت رقم بصامت: ' + JSON.stringify(amb.sent));
});

test('٢) الخانة بتعرض القراءتين كأزرار حسم: 1.5 و1500', () => {
  const values = amb.picks.map((b) => Number(b.props['data-ambiguous-pick'])).sort((a, b) => a - b);
  assert.deepEqual(values, [1.5, 1500], 'الأزرار: ' + JSON.stringify(values));
});

test('٣) مفيش نص «يتحدد عند الحفظ» — الحسم على السطر', () => {
  assert.ok(!/يتحدد عند الحفظ/.test(amb.hint || ''), 'التلميح لسه بيقول «يتحدد عند الحفظ»');
});

test('٤) اختيار 1500 بيبعت 1500 ويعرضه في الخانة', () => {
  const f = money();
  f.send('1.500');
  const r = f.pick(1500);
  assert.deepEqual(r.sent, [1500], 'اللي اتبعت بعد اختيار 1500: ' + JSON.stringify(r.sent));
  assert.match(String(r.shown), /1[,.]?500/, 'الظاهر في الخانة بعد الاختيار: ' + r.shown);
  assert.equal(r.picks.length, 0, 'أزرار الحسم لسه ظاهرة بعد ما اتحسم');
});

test('٥) اختيار 1.5 بيبعت 1.5', () => {
  const f = money();
  f.send('1.500');
  const r = f.pick(1.5);
  assert.deepEqual(r.sent, [1.5], 'اللي اتبعت بعد اختيار 1.5: ' + JSON.stringify(r.sent));
});

test('٦) «1.5» و«1,500» ما بيعرضوش اختيار (مش غامضين)', () => {
  assert.deepEqual(plain.sent, [1.5], '1.5 ⇒ ' + JSON.stringify(plain.sent));
  assert.equal(plain.picks.length, 0, '1.5 عرضت أزرار حسم');
  assert.deepEqual(thousands.sent, [1500], '1,500 ⇒ ' + JSON.stringify(thousands.sent));
  assert.equal(thousands.picks.length, 0, '1,500 عرضت أزرار حسم');
});

console.log('\n' + (failed === 0 ? 'أخضر' : 'أحمر') + ': ' + passed + ' ناجح / ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
