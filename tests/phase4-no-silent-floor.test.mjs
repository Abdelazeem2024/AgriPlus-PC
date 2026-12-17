/**
 * ٤٠ (١١ ديسمبر) — القصّ الصامت عند الخروج من الخانة.
 *
 * `NumberInput.tsx` عند `onBlur` كان:
 *   `const final = min != null ? Math.max(min, read.value) : read.value;`
 * يعني أي خانة فيها `min={0}`: المحل يكتب «-5»، يشوفها «-5» في الصندوق، **وأول ما يخرج من الخانة
 * بقت «0» واتبعت 0** — بلا كلمة. وبعدها الحفظ يمرّ ويكتب صفراً، والمحل شايف رقمه هو. وده بيلغي
 * إصلاح الحد الأدنى كله: الضغط على «حفظ» بيخرج من الخانة الأول، فالرسالة ما بتظهرش أبداً.
 *
 * الحكم هنا: الخانة **ما بتغيّرش اللي المحل كتبه في السكوت**، والسبب بيتسمّى باسم الخانة والقيمة
 * والحد، ومفيش رقم مقصوص بيتبعت. والقياس على `NumberInput` نفسه (٣ خانات بحدود مختلفة)، مش على
 * شاشة واحدة.
 *
 * التشغيل: node phase4-no-silent-floor.test.mjs [مسار الشجرة]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { mountNumberField } from './helpers/number-field-harness.mjs';

const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
// القارئ الحقيقي كمان: المخزَّن والرسالة بيتقاسوا من نفس الدوال اللي الشاشة بتناديها.
const amtWork = fs.mkdtempSync(path.join(os.tmpdir(), 'floor-amt-'));
fs.writeFileSync(path.join(amtWork, 'entry.js'), `export * from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'amounts.ts'))};\n`);
const amtBundle = path.join(amtWork, 'amounts.cjs');
await esbuild.build({
  entryPoints: [path.join(amtWork, 'entry.js')], bundle: true, format: 'cjs', platform: 'node',
  outfile: amtBundle, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
});
const A = await import(pathToFileURL(amtBundle).href);

const F = await mountNumberField({ root: ROOT });
const { open, listFieldIssues, resetFieldIssues, fieldIssuesMessage } = F;

// ثلاث خانات حقيقية بحدود مختلفة — مش شاشة واحدة.
const FIELDS = [
  { label: 'الحد الأدنى من المخزون', min: 0, bad: '-5', floor: '0' },
  { label: 'سعر بيع الصنف', min: 0, bad: '-12.5', floor: '0' },
  { label: 'كمية الصنف', min: 1, bad: '0', floor: '1' },
];

console.log('\nأ) الخروج من الخانة مابيقصّش اللي المحل كتبه:');
for (const f of FIELDS) {
  test(`${f.label} (min=${f.min}): «${f.bad}» بتفضل معروضة، ومفيش رقم مقصوص بيتبعت`, () => {
    resetFieldIssues();
    const field = open({ min: f.min, fieldLabel: f.label, decimals: 4 });
    field.send(f.bad);
    const after = field.blur();
    assert.equal(after.shown, f.bad, `الصندوق اتغيّر عند الخروج: «${after.shown}»`);
    assert.deepEqual(after.sent, [], 'اتبعت رقم مقصوص عند الخروج: ' + JSON.stringify(after.sent));
  });
}

console.log('\nب) السبب بيتسمّى: الخانة والقيمة والحد، والحفظ بيتوقف:');
for (const f of FIELDS) {
  test(`${f.label}: الرسالة فيها الاسم «${f.label}» والقيمة «${f.bad}» والحد ${f.min}`, () => {
    resetFieldIssues();
    const field = open({ min: f.min, fieldLabel: f.label, decimals: 4 });
    field.send(f.bad);
    field.blur();
    const issues = listFieldIssues();
    assert.equal(issues.length, 1, 'عدد المشاكل ' + issues.length + ': ' + JSON.stringify(issues));
    assert.equal(issues[0].kind, 'below-min', 'النوع ' + issues[0].kind);
    assert.equal(issues[0].label, f.label);
    assert.equal(issues[0].text, f.bad);
    assert.equal(issues[0].min, f.min);
    const msg = fieldIssuesMessage();
    for (const part of [f.label, f.bad, `الحد الأدنى ${f.min}`, 'لم يُحفظ شيء']) {
      assert.ok(msg.includes(part), `الرسالة مش فيها «${part}»: ${msg}`);
    }
  });
}

console.log('\nج) الرقم السليم بيمرّ عادي (الحارس مش بيمنع الصح):');
for (const f of FIELDS) {
  test(`${f.label}: «${f.floor}» بيتبعت ويتعرض، ومفيش مشكلة مسجّلة`, () => {
    resetFieldIssues();
    const field = open({ min: f.min, fieldLabel: f.label, decimals: 4 });
    field.send(f.floor);
    const after = field.blur();
    assert.equal(after.shown, f.floor, 'الصندوق اتغيّر: ' + after.shown);
    assert.deepEqual(after.sent, [Number(f.floor)], 'الرقم السليم ما اتبعتش: ' + JSON.stringify(after.sent));
    assert.deepEqual(listFieldIssues(), [], 'مشكلة مسجّلة على رقم سليم');
  });
}

console.log('\nد) قيمة قديمة تحت الحد (مش مكتوبة بإيد المحل) ما بتمنعش الحفظ من أول ما الشاشة تفتح:');
test('خانة قيمتها -3 وحدها 0: مفيش مشكلة مسجّلة قبل ما المحل يكتب حاجة', () => {
  resetFieldIssues();
  open({ min: 0, value: -3, fieldLabel: 'كمية الصنف', decimals: 4 });
  assert.deepEqual(listFieldIssues(), [], 'سطر قديم قفل الحفظ من غير ما المحل يكتب');
});

console.log('\nهـ) السهم: الرقم بيتغيّر قدام عين المحل (مش صامت) — والحد بيتمسك:');
test('سهم تحت عند الحد (0) مابينزلش سالب: بيفضل 0', () => {
  resetFieldIssues();
  const field = open({ min: 0, fieldLabel: 'الحد الأدنى من المخزون', decimals: 4 });
  field.send('0');
  const k = field.key('ArrowDown');
  assert.equal(k.shown, '0', 'السهم نزّل تحت الحد: ' + k.shown);
  assert.deepEqual(k.sent, [0], 'السهم بعت رقم غلط: ' + JSON.stringify(k.sent));
});
test('سهم فوق من «-5» بينزل على الحد 0 — تغيير ظاهر، ومفيش سالب بيتبعت', () => {
  resetFieldIssues();
  const field = open({ min: 0, fieldLabel: 'الحد الأدنى من المخزون', decimals: 4 });
  field.send('-5');
  const k = field.key('ArrowUp');
  assert.equal(k.shown, '0', 'السهم طلع فوق الحد: ' + k.shown);
  assert.deepEqual(k.sent, [0], 'السهم بعت سالب: ' + JSON.stringify(k.sent));
});

console.log('\nو) السعر السالب: رفض مسمّى، والخانة عرضت اللي هيتحفظ:');
for (const [label, bad] of [['سعر البيع', '-50'], ['سعر الشراء', '-12.5'], ['الحد الأدنى من المخزون', '-5']]) {
  test(`${label} «${bad}»: الخانة بتعرضه، والرسالة بتسمّي الخانة والقيمة`, () => {
    resetFieldIssues();
    const field = open({ min: 0, fieldLabel: label, decimals: 4 });
    field.send(bad);
    const after = field.blur();
    assert.equal(after.shown, bad, `الخانة عرضت «${after.shown}» بدل «${bad}»`);
    const msg = A.negativeRateMessage(label, bad);
    assert.ok(msg.startsWith(`${label} «${bad}»`), 'الرسالة مش بادئة بالاسم والقيمة: ' + msg);
    assert.ok(msg.includes('سالب') && msg.includes('لم يُحفظ شيء'), 'الرسالة مش بتقول السبب: ' + msg);
  });
}

console.log('\nز) اللي الخانة بتعرضه هو اللي هيتحفظ (مفيش رقمين لنفس الحاجة):');
const CASES = [['-50', 0], ['0', 3], ['1,5', 0], ['12', 12], ['-12.5', 7]];
for (const [text, mirror] of CASES) {
  test(`كتب «${text}» (القيمة قبلها ${mirror}): المخزَّن = المعروض`, () => {
    resetFieldIssues();
    const shown = open({ min: 0, fieldLabel: 'سعر البيع', decimals: 4, value: mirror }).send(text).shown;
    const read = A.readUnitRate(text);
    const stored = A.storeValue(read, text, mirror);
    if (read.ok && read.value !== null) {
      // القراية السليمة **بتتحفظ رقم**. لو رجعت نصاً، الخانة عرضت رقم والمخزَّن نص تاني —
      // وده بالظبط عيب «الخانة 0 والحمولة -50». (النسخة الأولى من السطر ده كانت بتعدّي
      // لما `storeValue` ترجّع النص الخام — قياس مزيّن، اتصلح.)
      assert.equal(typeof stored, 'number', 'قراية سليمة اتحفظت نصاً: ' + JSON.stringify(stored));
      assert.equal(stored, read.value, `المخزَّن ${stored} والقارئ بيقرا ${read.value}`);
      const plain = /^-?\d+(\.\d+)?$/.test(String(shown));
      if (plain) assert.equal(Number(shown), stored, `الخانة «${shown}» والمخزَّن ${stored}`);
      else assert.equal(A.readUnitRate(shown).value, stored, `الخانة «${shown}» مش بتقرا ${stored}`);
    } else {
      assert.equal(shown, text, 'نص غير مقروء لازم يفضل معروض زي ما هو');
      assert.equal(stored, text, 'النص الخام لازم هو اللي يتحفظ (الحارس يسمّيه)');
    }
  });
}

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
if (failed) process.exit(1);
