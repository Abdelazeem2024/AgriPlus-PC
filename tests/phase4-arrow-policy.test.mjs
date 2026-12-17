/**
 * سياسة الأسهم على النص غير المقروء — ملف منفصل عن باتش الأرقام عن قصد.
 *
 * السبب: `NumberInput.tsx` سطر `const base = read.value ?? 0` هو نفسه اللي المنفّذ بيمسكه
 * (٦ مواضع `.value` من غير فحص `ok`). فالسياسة هنا لوحدها، عشان تُطبَّق أو تُرمى من غير تعارض.
 *
 * القياس (قارئ B، متصفح ويندوز حقيقي، على باتش `833d7ea84c48d699`):
 *  - خانة فيها «1,500» (غامض، والحفظ واقف) + سهم فوق ⇒ الخانة بقت «1»، واتبع 1، والتحذير
 *    اتمسح. ضغطة سهم واحدة كانت بتحوّل الغامض لصفر وتبني عليه.
 *  - سهم تحت على «الرصيد الافتتاحي» الفاضي ⇒ «-1» (يعني «له جنيه»).
 *
 * السياسة: السهم بيمشي على **قراية القارئ** — والسالب مشروع في خانة الرصيد (سالب = له)،
 * فالحد الأدنى مش هو الحل؛ الحل إن السهم ما يخترعش من العدم.
 */
import assert from 'node:assert/strict';
import { mountNumberField } from './helpers/number-field-harness.mjs';

const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
const { open } = await mountNumberField({ root: ROOT });

console.log('\nأ) السهم على نص غير مقروء أو غامض — ما بيخمّنش:');
for (const raw of ['1 500', '1,500', '1.500', '(1500)', '12abc', 'نص غلط']) {
  test(`«${raw}» + ArrowUp ⇒ مفيش رقم، مفيش خام، والنص زي ما هو`, () => {
    const f = open({ decimals: 4, fieldLabel: 'تكلفة' });
    f.send(raw);
    const r = f.key('ArrowUp');
    assert.deepEqual(r.sent, [], 'اتبعت رقم من نص غير مقروء: ' + JSON.stringify(r.sent));
    assert.deepEqual(r.raws, [], 'اتبعت خام: ' + JSON.stringify(r.raws));
    assert.equal(r.shown, raw, 'الصندوق اتغيّر: ' + JSON.stringify(r.shown));
  });
}
test('سهم تحت على نفس النصوص ⇒ برضه مفيش حاجة', () => {
  const f = open({ decimals: 4, fieldLabel: 'تكلفة' });
  f.send('1 500');
  const r = f.key('ArrowDown');
  assert.deepEqual(r.sent, [], JSON.stringify(r.sent));
  assert.equal(r.shown, '1 500');
});

console.log('\nب) السهم على نص مقروء — بيزوّد على القراية:');
test('«1,5» + ArrowUp ⇒ ٢٫٥ (والنص الجديد هو اللي بيتبعت خام)', () => {
  const f = open({ decimals: 4, fieldLabel: 'تكلفة' });
  f.send('1,5');
  const r = f.key('ArrowUp');
  assert.deepEqual(r.sent, [2.5], JSON.stringify(r.sent));
  assert.deepEqual(r.raws, ['2.5'], JSON.stringify(r.raws));
});
test('«٣» + ArrowUp ⇒ ٤ (العربي بيتقرا)', () => {
  const f = open({ decimals: 4, fieldLabel: 'كمية' });
  f.send('٣');
  assert.deepEqual(f.key('ArrowUp').sent, [4]);
});
test('-250٫5 + ArrowUp ⇒ -249.5 (السالب مشروع في الرصيد)', () => {
  const f = open({ fieldLabel: 'الرصيد الافتتاحي' });
  f.send('-250٫5');
  assert.deepEqual(f.key('ArrowUp').sent, [-249.5]);
});

console.log('\nج) السهم من خانة فاضية:');
test('ArrowUp من فاضي ⇒ ١ (زي الأول)', () => {
  assert.deepEqual(open({ decimals: 4, fieldLabel: 'عدد' }).key('ArrowUp').sent, [1]);
});
test('ArrowDown من فاضي ⇒ مفيش رقم (ما بيخترعش «-1» يعني «له جنيه»)', () => {
  const r = open({ fieldLabel: 'الرصيد الافتتاحي' }).key('ArrowDown');
  assert.deepEqual(r.sent, [], 'اخترع سالب من خانة فاضية: ' + JSON.stringify(r.sent));
});
test('ArrowDown من ١٢ ⇒ ١١ (السلوك العادي)', () => {
  const f = open({ decimals: 4, fieldLabel: 'عدد' });
  f.send('12');
  assert.deepEqual(f.key('ArrowDown').sent, [11]);
});
test('السهم ما بينزلش تحت الحد الأدنى (min=0)', () => {
  const f = open({ decimals: 4, fieldLabel: 'عدد', min: 0 });
  f.send('0');
  assert.deepEqual(f.key('ArrowDown').sent, [0]);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل — ${ROOT}`);
process.exit(failed ? 1 : 0);
