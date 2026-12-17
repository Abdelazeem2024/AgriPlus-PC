/**
 * حارس `readRate`: الفشل ما بيسيبش رقم.
 *
 * العيب اللي بيقفله (طلب المنسّق، ١١ ديسمبر): `readRate` كانت بترجّع `{ ok: false, value: 0 }` —
 * يعني أي مستدعي بيقرا `.value` لوحده بياخد **صفر معلوم** من نص مش مقروء. نفس عيب `readMoney`
 * اللي اتصلح، من باب تاني: القيمة نفسها كانت بتكذب على اللي بيقراها لوحدها.
 *
 * النوع: (أ) بيشغّل المنتج (بيدمج `src/lib/amounts.ts` الحقيقي ويستدعي `readRate`) ·
 *       (ب) بيقرا سطر النوع في المصدر — لأن قوة العقد الحقيقية إن `value` بقت `number | null`
 *       فأي مستدعي جديد مجبَر يبص قبل ما يستخدمها، وده مش بيتقاس بالتشغيل.
 *
 * المقاس بالحرف: كل أسباب الرفض (`garbled` · `spaced` · `trailing` · `grouping` · رقم غير منتهٍ)
 * ⇒ `ok:false` و`value === null` · والضوابط (`1500` · `1.5` · الفراغ · رقم) زي ما هي.
 *
 * الحد اللي ما بيتقاسش: إن الـTypeScript نفسه هيرفض `read.value` قبل الفحص — مفيش `@types/react`
 * في صندوقي فـ`tsc` على الشجرة كلها مش متاح؛ اللي متقاس هو النوع المكتوب + السلوك وقت التشغيل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const ROOT = process.cwd();
// مجلد مؤقت بره الريبو، وبيتشال في الآخر: تست بيسيب زبالة في جذر الشجرة بيلوّث تسليم
// اللي بعده (اتصلح ١١ ديسمبر بعد ما الفولدرات ظهرت في `git status`).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-readrate-'));
const outfile = path.join(dir, 'amounts.cjs');
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'lib', 'amounts.ts')],
  bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent'
});
const { readRate, readMoney } = await import(outfile);

const failures = [
  ['نص مش رقم', 'abc'],
  ['مسافة جوه الرقم', '150 200'],
  ['آخر الرقم فاصلة', '1.'],
  ['فواصل آلاف مش مظبوطة', '1,22,333'],
  ['رقم غير منتهٍ', NaN],
  ['علامة لوحدها', '-']
];

await test('كل أسباب الرفض: ok:false و value === null (مش صفر)', () => {
  for (const [label, input] of failures) {
    const r = readRate(input);
    assert.equal(r.ok, false, `${label} («${String(input)}») طلعت ok:true`);
    assert.equal(r.value, null, `${label} («${String(input)}») رجّعت ${JSON.stringify(r.value)} بدل null`);
  }
});

await test('مفيش فشل بيرجّع صفر — الصفر بيبان من الفشل (اللي كان بيضحك على المستدعي)', () => {
  for (const [label, input] of failures) {
    const r = readRate(input);
    assert.notEqual(r.value, 0, `${label} («${String(input)}») رجّعت صفر مع ok:false`);
    assert.ok(r.reason, `${label} («${String(input)}») مفيش سبب مسمّى`);
  }
});

await test('ضوابط: القرايات السليمة زي ما هي', () => {
  assert.deepEqual([readRate('1500').ok, readRate('1500').value], [true, 1500]);
  assert.deepEqual([readRate('1.5').ok, readRate('1.5').value], [true, 1.5]);
  // «1,500» في المعدَّل غامضة (1.5 أو 1500) — الفصل لصالح الآلاف حكم `readMoney` وحده
  assert.ok(readRate('1,500').ambiguous, '«1,500» بقت غير غامضة في المعدَّل');
  assert.deepEqual([readRate(2.5).ok, readRate(2.5).value], [true, 2.5]);
  // الفراغ: صفر بحكم المتجر («الفراغ لا يُحفظ صفراً»)، والقرار في المتجر مش هنا
  assert.deepEqual([readRate('').ok, readRate('').value], [true, 0]);
});

await test('الغموض لسه غموض: «1.500» بقراءتين و value مش صفر', () => {
  const r = readRate('1.500');
  assert.ok(r.ambiguous, 'الغموض اختفى');
  assert.equal(r.value, 1.5, 'القيمة المفروضة اتغيّرت');
});

await test('ضابط: readMoney (اللي اتصلح قبله) لسه بيرجّع null', () => {
  assert.equal(readMoney('abc').value, null);
  assert.equal(readMoney('abc').ok, false);
});

await test('العقد في المصدر: RateRead.value مكتوبة number | null', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'amounts.ts'), 'utf8');
  const block = src.slice(src.indexOf('export interface RateRead'), src.indexOf('export function readRate'));
  assert.ok(/value:\s*number \| null;/.test(block),
    'RateRead.value مش مكتوبة number | null — العقد رجع يسمح بصفر معلوم');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* تجاهل */ }
process.exit(failed === 0 ? 0 : 1);
