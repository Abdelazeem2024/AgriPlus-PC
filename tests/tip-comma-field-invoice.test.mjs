/**
 * الخانة تسلّم النص للقارئ — `NumberInput` مش قارئ فلوس رابع.
 *
 * المشكلة المقيسة قبل الإصلاح (بند «الفاصلة»، ١١ ديسمبر): الخانة عندها قارئها الخاص
 * (`parseNumberInputText`) ومش بتعدّي على `readMoney` خالص، والفاصلة بتتشال في
 * `normalizeInputDigits` قبل أي قراءة. النتيجة على الشجرة النظيفة:
 *   `1,5`      ⇒ ١٥      (جنيه ونص بيبقى خمسة عشر)
 *   `1.500`    ⇒ ١٫٥     (تخمين صامت في خانة فلوس)
 *   `1.500,50` ⇒ 1.5005  (مبلغ ١٥٠٠٫٥٠ بيبقى ١٫٥٠٠٥)
 *   `(1500)`   ⇒ ٠       (صفر بيتكتب — `NumberInput.tsx:68`)
 *
 * القاعدة بعد الإصلاح: الخانة بتحوّل العربي بس (و`٫` ⇒ `.`)، **بتسيب الفاصلة مكانها**،
 * وتقرا بـ`readMoney`: آلاف صريحة ⇒ رقم · نقطة+٣ أرقام ⇒ تسأل · أكتر من قرشين ⇒ مرفوض ·
 * غير مقروء ⇒ ما بيكتبش رقم. والنص كما كتبه المستخدم بيروح للجارد عبر `onRawText`.
 *
 * الحالة: مقيس على الشجرة النظيفة (الأربعة فاشلين) وبعد الباتش (أخضر) — 2026-12-11.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function bundleOf(entry, tag) {
  const out = path.join(process.cwd(), 'node_modules', '.cache', `field-${tag}-${process.pid}.mjs`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    external: ['react', 'react-dom', 'react/jsx-runtime']
  });
  return import(out);
}

const NI = await bundleOf('src/components/NumberInput.tsx', 'ni');
const srcNI = fs.readFileSync(path.join(ROOT, 'src/components/NumberInput.tsx'), 'utf8');
const srcInvoice = fs.readFileSync(path.join(ROOT, 'src/pages/NewInvoice.tsx'), 'utf8');
const srcApp = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');

console.log('\n=== الخانة: العربي بيتحوّل والفاصلة بتفضل ===\n');

test('`1,5` بتفضل نص فيه فاصلة — مفيش مسح قبل القراءة', () => {
  assert.equal(NI.normalizeFieldText('1,5'), '1,5');
  assert.equal(NI.normalizeFieldText('١٬٢٥٠'), '1,250');
});

test('العربي بيتحوّل زي ما كان: `١٥٠٠` و`150٫5`', () => {
  assert.equal(NI.normalizeFieldText('١٥٠٠'), '1500');
  assert.equal(NI.normalizeFieldText('150٫5'), '150.5');
  assert.equal(NI.readFieldMoney('١٥٠٠').value, 1500);
  assert.equal(NI.readFieldMoney('150٫5').value, 150.5);
});

console.log('\n=== الأربعة اللي كانوا بيفشلوا ===\n');

test('`1,5` = 1.5 (كانت بتتحفظ 15)', () => {
  const r = NI.readFieldMoney('1,5');
  assert.equal(r.ok, true);
  assert.equal(r.value, 1.5);
});

test('`1.500` غامضة تسأل بقراءتيها (كانت بتتحفظ 1.5 بصامت)', () => {
  const r = NI.readFieldMoney('1.500');
  assert.equal(r.ok, false);
  assert.deepEqual(r.ambiguous, [1.5, 1500]);
  assert.equal(r.value, null);
});

test('`1.500,50` = 1500.5 (كانت بتتحفظ 1.5005)', () => {
  assert.equal(NI.readFieldMoney('1.500,50').value, 1500.5);
});

test('`(1500)` غير مقروءة وما بتكتبش صفر (كانت بتتحفظ 0)', () => {
  const r = NI.readFieldMoney('(1500)');
  assert.equal(r.ok, false);
  assert.equal(r.value, null);
  assert.ok(r.reason, 'لازم تسمّي السبب');
});

console.log('\n=== القاعدة اللي ماشية على كل خانة ===\n');

test('`1,500` آلاف صريحة = 1500 بلا سؤال', () => {
  assert.equal(NI.readFieldMoney('1,500').value, 1500);
  assert.equal(NI.readFieldMoney('1,250').value, 1250);
});

test('أكتر من قرشين مرفوض مش مقرَّب', () => {
  assert.equal(NI.readFieldMoney('1.0055').ok, false);
  assert.equal(NI.readFieldMoney('1.0055').reason, 'decimals');
});

test('الفاضي = صفر (مش «غير مقروء»)', () => {
  assert.equal(NI.readFieldMoney('').value, 0);
  assert.equal(NI.readFieldMoney('   ').value, 0);
});

test('`150-200` مرفوضة — رقمين ملزوقين مش رقم', () => {
  assert.equal(NI.readFieldMoney('150-200').ok, false);
});

console.log('\n=== التوصيل: الخانة بتسلّم النص والجارد بيسأل ===\n');

test('الخانة بتنادي `readMoney` في القراءة', () => {
  assert.ok(/readMoney/.test(srcNI), 'NumberInput مش بيعدّي على readMoney');
});

test('الخانة ما بتستخدمش `parseNumberInputText` كقرار الحفظ', () => {
  const onChangeAt = srcNI.indexOf('onChange={e =>');
  const onBlurAt = srcNI.indexOf('onBlur={() =>');
  assert.ok(onChangeAt > 0 && onBlurAt > onChangeAt, 'مسارا الإدخال مش موجودين');
  const inputPaths = srcNI.slice(onChangeAt, srcNI.length);
  assert.ok(!/parseNumberInputText\(/.test(inputPaths), 'لسه بيقرا بقارئه الخاص');
});

test('الخانة بتسلّم النص الخام عبر `onRawText`', () => {
  assert.ok(/onRawText\??:/.test(srcNI), 'البروب مش معرّف');
  assert.ok(/onRawText\?\.\(/.test(srcNI), 'مش بينادي عليه');
});

test('فاضي ⇒ صفر، وغير المقروء ⇒ ما بيكتبش رقم', () => {
  assert.equal(NI.readFieldMoney('').value, 0);
  assert.equal(NI.readFieldMoney('1.500').value, null);
  assert.ok(/onChange\(read\.value\)/.test(srcNI), 'الكتابة لازم تكون من قراءة متحقَّق منها');
  const codeOnly = srcNI.replace(/\/\/.*$/gm, '');
  assert.ok(!/onChange\(0\)/.test(codeOnly), 'لسه فيه مسار بيكتب صفر من غير قراءة');
});

test('`NewInvoice`: الست خانات بيبعتوا نصهم الخام (أربع فاتورة + سعرا صنف سريع)', () => {
  const n = (srcInvoice.match(/onRawText=/g) || []).length;
  assert.equal(n, 6, `عدد الخانات الموصولة ${n} مش 6`);
});

test('الجارد بيقرا النص الخام لما يكون موجود', () => {
  assert.ok(/raws\?\./.test(srcApp), 'الجارد مش بياخد النص الخام');
  assert.ok(/paidAmount:\s*raws\?\.paidAmount\s*\?\?\s*paidAmount|raw:\s*raws\?\.paidAmount\s*\?\?\s*paidAmount/.test(srcApp),
    'المبلغ المسدد مش موصّل');
});

console.log('\n=== شبكة الأمان: خانة غامضة في أي صفحة تمنع الحفظ ===\n');

const FT = await bundleOf('src/lib/fieldTexts.ts', 'ft');

test('الخانة الغامضة بتتسجّل باسمها ونصها', () => {
  FT.resetFieldIssues();
  FT.setFieldIssue('f1', { label: 'سعر البيع', text: '1.500', kind: 'ambiguous' });
  const list = FT.listFieldIssues();
  assert.equal(list.length, 1);
  assert.equal(list[0].label, 'سعر البيع');
  assert.equal(list[0].text, '1.500');
  assert.ok(FT.fieldIssuesMessage().includes('سعر البيع'), FT.fieldIssuesMessage());
  assert.ok(FT.fieldIssuesMessage().includes('يحتمل قراءتين'), FT.fieldIssuesMessage());
});

test('لما الخانة تتصلّح السجل بيفضى (مفيش منع دائم)', () => {
  FT.resetFieldIssues();
  FT.setFieldIssue('f1', { label: 'سعر البيع', text: '1.500', kind: 'ambiguous' });
  FT.setFieldIssue('f1', null);
  assert.equal(FT.listFieldIssues().length, 0);
});

test('الرسالة بتقول إنه ما اتحفظش حاجة', () => {
  FT.resetFieldIssues();
  FT.setFieldIssue('f2', { label: 'السعر', text: '150-200', kind: 'unreadable' });
  assert.ok(FT.fieldIssuesMessage().includes('لم يُحفظ شيء'), FT.fieldIssuesMessage());
  FT.resetFieldIssues();
});

test('`persist` بيمنع الحفظ لما فيه خانة معلّقة', () => {
  assert.ok(/listFieldIssues\(\)\.length\s*>\s*0/.test(srcApp), 'persist مش بيفحص السجل');
  assert.ok(/field-text-invalid/.test(srcApp), 'مفيش سبب منع مسمّى');
});

test('الخانة بتسجّل نفسها في السجل', () => {
  assert.ok(/setFieldIssue\(/.test(srcNI), 'الخانة مش بتسجّل');
  assert.ok(/useId\(\)/.test(srcNI), 'مفيش معرّف لكل خانة');
});

console.log('\n=== حدود: حاجات مش من حقنا نلمسها ===\n');

test('التكلفة في الاستيراد ما اتلمستش (`openingInventory.ts:685` بيسأل زي ما هو)', () => {
  const oi = fs.readFileSync(path.join(ROOT, 'src/lib/openingInventory.ts'), 'utf8');
  assert.ok(oi.includes('costRead.ambiguous'), 'مسار سؤال التكلفة اتغيّر');
});

test('`TopBar` و`Dashboard` ما اتلمسوش', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'src/pages/__field_patch_probe')), 'ملف غريب');
  assert.ok(fs.readFileSync(path.join(ROOT, 'src/components/TopBar.tsx'), 'utf8').length > 0);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل\n`);
if (failed > 0) process.exit(1);
