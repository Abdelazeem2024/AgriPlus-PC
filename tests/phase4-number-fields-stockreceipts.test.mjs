/**
 * الشاشة ٢: فاتورة الشراء (`StockReceipts`) — عدد العبوات وسعر الشراء والمبلغ المسدد.
 *
 * قبل الإصلاح: ٣ خانات `type="number"` بتقراها بالمتصفح، و٣ قراءات `Number(e.target.value)`.
 * النتيجة: «٣» عبوة ⇒ الخانة فاضية والرقم ٠، و`1,5` ⇒ ١٥ عبوة، و`1.500` ⇒ ١٫٥ سعر شراء،
 * و`(1500)` ⇒ ٠ مسدد. ولأن الرقم المقطوع هو اللي بيوصل الحارس، رسالة «أدخل عدد العبوات»
 * كانت بتطلع والنص اللي كتبه المحل لسه قدامه.
 *
 * بعد الإصلاح: الثلاثة `NumberInput` — العدد والسعر بـ`decimals={4}` (معدَّل)،
 * والمسدد بدون `decimals` (مبلغ: قرشين). النص الخام بيروح للحارس في `addLine` و`submit`.
 *
 * التشغيل: node phase4-number-fields-stockreceipts.test.mjs <مسار الشجرة>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mountNumberField } from './helpers/number-field-harness.mjs';

const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const SRC = 'src/pages/StockReceipts.tsx';
const src = fs.readFileSync(path.join(ROOT, SRC), 'utf8');
const { open, hasComponent } = await mountNumberField({ root: ROOT });

// ───────────────────────── أ) التوصيل ─────────────────────────
console.log('\nأ) التوصيل في فاتورة الشراء:');

test('مفيش `type="number"` في الشاشة', () => {
  const n = (src.match(/type="number"/g) || []).length;
  assert.equal(n, 0, 'فاضل ' + n + ' خانة');
});

test('مفيش قراية خام لنص الخانة (`Number(...)` ولا `+e.target.value`)', () => {
  const n = (src.match(/Number\(e\.target\.value\)|\+e\.target\.value/g) || []).length;
  assert.equal(n, 0, 'فاضل ' + n + ' قراية');
});

test('٣ خانات على القارئ: العدد والسعر معدَّل (٤ خانات)، والمسدد مبلغ (بدون decimals)', () => {
  const blocks = src.match(/<NumberInput\b[\s\S]*?\/>/g) || [];
  // تعديل معلَّن (١١ ديسمبر، tip31): الخانة الرابعة اتضافت — خانة تكلفة السطر اللي تكلفته غير معروفة
  // في وضع التعديل (`StockReceipts:127`). الحارس الأصلي فضل زي ما هو: التلاتة الأساسيين بنفس القراءة
  // (`qty`/`unitCost`/`paidAmount`)، والرابعة بتتحرس بفحص إنها على القارئ كمان.
  assert.equal(blocks.length, 4, `العدد ${blocks.length}`);
  const qty = blocks.find((b) => /value=\{qty\}/.test(b));
  const cost = blocks.find((b) => /value=\{unitCost\}/.test(b));
  const paid = blocks.find((b) => /value=\{paidAmount\}/.test(b));
  assert.ok(qty && cost && paid, 'خانة ناقصة');
  assert.match(qty, /decimals=\{4\}/);
  assert.match(cost, /decimals=\{4\}/);
  assert.ok(!/decimals=/.test(paid), 'المسدد اتوسّع لأربع خانات');
});

test('الثلاثة بيسلّموا نصهم الخام للحارس', () => {
  assert.match(src, /onRawText=\{setQtyRaw\}/);
  assert.match(src, /onRawText=\{setUnitCostRaw\}/);
  assert.match(src, /onRawText=\{setPaidRaw\}/);
});

test('حارس الإضافة بيقرا نص العبوات والسعر قبل الرقم', () => {
  const i = src.indexOf('const qtyRead = readRate(qtyRaw ?? String(qty))');
  const j = src.indexOf('if (qty <= 0)');
  assert.ok(i > -1 && j > i, 'حارس العدد مش قبل الرقم');
  const k = src.indexOf('const costRead = readRate(unitCostRaw ?? String(unitCost))');
  const l = src.indexOf('if (unitCost < 0)');
  assert.ok(k > -1 && l > k, 'حارس السعر مش قبل الرقم');
});

test('حارس الحفظ بيقرا نص المبلغ المسدد قبل الرقم', () => {
  const i = src.indexOf('const paidRead = readMoney(paidRaw ?? String(paidAmount))');
  const j = src.indexOf('if (paidAmount < 0)');
  assert.ok(i > -1 && j > i, 'حارس المبلغ مش قبل الرقم');
  assert.match(src, /ambiguousMoneyMessage\(paidRead\.raw, paidRead\.ambiguous\)/);
  assert.match(src, /unreadableMoneyMessage\('المبلغ المسدد', paidRead\.raw\)/);
});

// ───────────────────────── ب) الحالات الستة لكل خانة ─────────────────────────
// نفس الحالات المطلوبة، على الخانة الحقيقية: بتقرا بنفسها، وبتبعت أو ما بتبعتش.
const RATE_STATES = [
  ['٣', [3]],
  ['1,5', [1.5]],
  ['1.500', []],
  ['1 500', []],
  ['', []],
  ['(1500)', []],   // القوس بيتوقف عند الكتابة نفسها — ما بيوصلش حتى للحارس
];
const MONEY_STATES = [
  ['٣', [3]],
  ['1,5', [1.5]],
  ['1.500', []],
  ['1 500', []],
  ['', [0]],          // الفراغ في «المسدد» معناه صفر مسدد — مش «مش معروف»
  ['(1500)', []],
];

const FIELDS = [
  ['عدد العبوات', { decimals: 4, fieldLabel: 'عدد العبوات' }, RATE_STATES],
  ['سعر شراء العبوة', { decimals: 4, fieldLabel: 'سعر شراء العبوة' }, RATE_STATES],
  ['المبلغ المسدد للمندوب', { fieldLabel: 'المبلغ المسدد للمندوب' }, MONEY_STATES],
];

for (const [name, props, states] of FIELDS) {
  console.log(`\nب) خانة «${name}»:`);
  for (const [input, want] of states) {
    test(`«${input || 'فاضي'}» ⇒ ${want.length ? want[0] : 'مفيش رقم'}`, () => {
      if (!hasComponent) assert.fail('مفيش `NumberInput` في الشجرة دي');
      const r = open(props, { onEmpty: props.decimals === 4 }).send(input);
      assert.deepEqual(r.sent, want, 'اللي اتبعت: ' + JSON.stringify(r.sent));
      // الخانة بتقبل أرقام ونقطة وفاصلة وناقص بس: القوس والمسافة بيتوقفوا عند الكتابة نفسها،
      // فمفيش نص خام بيتبلّغ. اللي بيتقبل بيتبلّغ زي ما اتكتب بالحرف.
      if (/^-?[\d.,]*$/.test(input)) assert.deepEqual(r.raws, [input], 'النص الخام: ' + JSON.stringify(r.raws));
    });
  }
}

console.log('\nج) حالات إضافية مقيَّدة بالمحل:');
test('صفر مكتوب بالإيد في العدد ⇒ ٠ بيتبعت (والحارس بيرفضه برسالته، مش بيتحوّل لـ٠٫٠١)', () => {
  const r = open({ decimals: 4, fieldLabel: 'عدد العبوات' }).send('0');
  assert.deepEqual(r.sent, [0]);
});
test('المسدد الفاضي ما بينشئش «مش معروف»: صفر مسدد = صفر (زيه زي قبل الإصلاح)', () => {
  const r = open({ fieldLabel: 'المبلغ المسدد للمندوب' }, { onEmpty: false }).send('');
  assert.deepEqual(r.sent, [0]);
  assert.deepEqual(r.empties, [], 'onEmpty اتنادى في خانة مبلغ');
});
test('سعر شراء بأربع خانات (1.0055) بيتقبل — التكلفة معدَّل مش مبلغ', () => {
  assert.deepEqual(open({ decimals: 4, fieldLabel: 'سعر شراء العبوة' }).send('1.0055').sent, [1.0055]);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل — ${ROOT}`);
process.exit(failed ? 1 : 0);
