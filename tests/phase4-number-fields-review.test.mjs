/**
 * مراجعة صاحب المحل على الخانات — الستة اللي اتلقّطوا بعد ما الشاشات خلصت.
 * كل واحدة هنا ليها حالة مقيسة، والرقم قبل/بعد مكتوب في مكانه.
 *
 * ١) اللصق بمسافة: كان الصندوق **ما بيتغيّرش خالص** بلا رسالة (الفلتر بيرفض قبل `setText`)،
 *    فتلصق «1 500» في خانة فيها 12 ⇒ يتحفظ 12 والمحل فاكر إنه حفظ 1500.
 * ٢) `1,500` بتسأل في خانة معدَّل وتمشي 1500 في خانة مبلغ — الفرق لازم يبان للمحل بصوت.
 * ٤) سعر صنف قديم مخزَّن نص: الخانة كانت تتعرض فاضية (Number('1,250') = NaN ⇒ 0).
 * ٥) `minStock` كان `Math.max(0, Number(x) || 0)` ⇒ نص مجهول يبقى «صفر معلوم».
 * ٦) الأسهم فوق/تحت كانت بتزوّد الكمية في `type="number"` — لازم ترجع.
 * ٧) «٫» الفاصلة العشرية العربية — `150٫5` لازم تبقى 150.5 مش 1505.
 *
 * التشغيل: node phase4-number-fields-review.test.mjs <مسار الشجرة>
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
const { open } = await mountNumberField({ root: ROOT });
// القارئ الحقيقي من الشجرة — بيستخدم تحت في القسمين ٣ب و٨.
const amountsWork = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'am-'));
fs.writeFileSync(
  path.join(amountsWork, 'entry.js'),
  `export * from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'amounts.ts'))};\n`
);
const amountsBundle = path.join(amountsWork, 'amounts.cjs');
await (await import('esbuild')).default.build({
  entryPoints: [path.join(amountsWork, 'entry.js')], bundle: true, format: 'cjs', platform: 'node',
  outfile: amountsBundle, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' }
});
const A = await import('node:url').then((u) => import(u.pathToFileURL(amountsBundle).href));

// ───────────────── ١) النص الغامض بيفضل معروض ─────────────────
console.log('\n١) اللصق الغامض: الصندوق بيعرض اللي المحل حطه، والحكم على القارئ:');
for (const pasted of ['1 500', '(1500)', '1.500', '12abc']) {
  test(`لصق «${pasted}» ⇒ يظهر في الصندوق، ومفيش رقم بيتبعت`, () => {
    const r = open({ decimals: 4, fieldLabel: 'تكلفة' }).send(pasted);
    assert.deepEqual(r.sent, [], 'اتبعت رقم من نص مش مقروء: ' + JSON.stringify(r.sent));
    assert.equal(r.shown, pasted, 'الصندوق مش عارض النص: ' + JSON.stringify(r.shown));
    assert.deepEqual(r.raws, [pasted], 'النص الخام ما وصلش للحارس');
  });
}

test('لصق «1 500» في خانة فيها 12 ⇒ الصندوق بيبقى 1 500 مش 12', () => {
  const r = open({ decimals: 4, fieldLabel: 'تكلفة', value: 12 }).send('1 500');
  assert.deepEqual(r.sent, [], 'الرقم القديم فضل واتحفظ');
  assert.equal(r.shown, '1 500', 'الصندوق فضل على الرقم القديم: ' + JSON.stringify(r.shown));
});

// ───────────────── ٧) الفاصلة العشرية العربية ─────────────────
console.log('\n٧) «٫» الفاصلة العشرية العربية:');
test('«150٫5» ⇒ ١٥٠٫٥ (مش 1505)', () => {
  const r = open({ decimals: 4, fieldLabel: 'تكلفة' }).send('150٫5');
  assert.deepEqual(r.sent, [150.5], JSON.stringify(r.sent));
});
test('«1٫5» ⇒ ١٫٥ · «١٢٫٢٥» ⇒ ١٢٫٢٥', () => {
  assert.deepEqual(open({ decimals: 4 }).send('1٫5').sent, [1.5]);
  assert.deepEqual(open({ decimals: 4 }).send('١٢٫٢٥').sent, [12.25]);
});
test('«٬» فاصلة الآلاف العربية في خانة معدَّل: بتتحوّل فاصلة عادية ⇒ تسأل زي «1,500»', () => {
  // ملاحظة: الخانة بتحوّل «٬» لـ«,» قبل القراءة، فقانون المعدَّل بيسأل عنها (١٫٥ أو ١٥٠٠).
  // في خانة المبلغ بتتقرا ١٥٠٠ على طول. الاتنين مقيسين تحت.
  assert.deepEqual(open({ decimals: 4 }).send('1٬500').sent, []);
  assert.deepEqual(open({ fieldLabel: 'مبلغ' }).send('1٬500').sent, [1500]);
});

// ───────────────── ٣ب) رسالة الغموض ما تكذبش على النص ─────────────────
// «نص غلط» فيه مسافة، وكان بيطلع له «ده رقمين مش رقم واحد» — كلام مش صحيح عن نصه.
console.log('\n٣ب) رسالة النص غير المقروء:');
test('«نص غلط» ⇒ رسالة عامة، مش «رقمين»', () => {
  const msg = A.rateProblemMessage(A.readRate('نص غلط'));
  assert.ok(!/رقمين/.test(msg), 'الرسالة بتقول «رقمين» عن نص مش أرقام: ' + msg);
  assert.match(msg, /مش رقم/);
});
test('«150 200» (أرقام بمسافة) ⇒ الرسالة بتقول رقمين — لأنها صح هنا', () => {
  assert.equal(A.readRate('150 200').reason, 'spaced');
  assert.match(A.rateProblemMessage(A.readRate('150 200')), /رقمين/);
});
test('«1 500 جنيه» ⇒ مش «رقمين» (فيه كلام مع الأرقام)', () => {
  assert.equal(A.readRate('1 500 جنيه').reason, 'garbled');
  assert.ok(!/رقمين/.test(A.rateProblemMessage(A.readRate('1 500 جنيه'))));
});
test('رسالة الحارس (`unreadableRateMessage`) بتقول السبب الصح', () => {
  assert.match(A.unreadableRateMessage('الحد الأدنى', 'نص غلط', 'garbled'), /مش رقم واحد/);
  assert.match(A.unreadableRateMessage('الحد الأدنى', '150 200', 'spaced'), /رقمين/);
});

// ───────────────── ٢) المبلغ بيقول «هيتخزن» بصوت ─────────────────
console.log('\n٢) نفس النص، حكمين — والفرق بيبان للمحل:');
test('خانة معدَّل «1,500» ⇒ بتسأل (مفيش رقم)', () => {
  assert.deepEqual(open({ decimals: 4, fieldLabel: 'تكلفة', showStored: true }).send('1,500').sent, []);
});
test('خانة مبلغ «1,500» ⇒ ١٥٠٠، والخانة بتقول اللي هيتخزن بصوت (`showStored`)', () => {
  assert.deepEqual(open({ fieldLabel: 'مبلغ', showStored: true }).send('1,500').sent, [1500]);
  for (const f of ['src/pages/StockReceipts.tsx', 'src/pages/Collections.tsx', 'src/pages/RepPayments.tsx', 'src/pages/Customers.tsx']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.match(src, /<NumberInput[\s\S]{0,220}showStored/, `${f}: خانة المبلغ مش بتقول اللي هيتخزن`);
  }
});

// ───────────────── ٤) النص المخزَّن القديم بيظهر ─────────────────
console.log('\n٤) صنف قديم سعره مخزَّن نص:');
test('`initialText="1,250"` ⇒ الصندوق بيعرض «1,250» مش فاضي', () => {
  const r = open({ decimals: 4, fieldLabel: 'سعر الشراء', initialText: '1,250' }).send('1,250');
  assert.equal(r.shown, '1,250', 'الصندوق: ' + JSON.stringify(r.shown));
});
test('بدون initialText الصندوق فاضي (السلوك القديم للجديد)', () => {
  const r = open({ decimals: 4, fieldLabel: 'سعر الشراء' }).send('');
  assert.equal(r.shown, '', JSON.stringify(r.shown));
});

// ───────────────── ٦) الأسهم ─────────────────
console.log('\n٦) الأسهم فوق/تحت:');
test('ArrowUp من فاضي ⇒ ١، وArrowDown من ١٢ ⇒ ١١', () => {
  const up = open({ decimals: 4, fieldLabel: 'عدد العبوات', value: 0 }).key('ArrowUp');
  assert.deepEqual(up.sent, [1], JSON.stringify(up.sent));
  assert.equal(up.shown, '1');
  const down = open({ decimals: 4, fieldLabel: 'عدد العبوات', value: 12 }).key('ArrowDown');
  assert.deepEqual(down.sent, [11], JSON.stringify(down.sent));
});
test('السهم ما بينزلش تحت الحد الأدنى (min=0)', () => {
  const f = open({ decimals: 4, fieldLabel: 'عدد العبوات', value: 0, min: 0 });
  f.send('0');
  const r = f.key('ArrowDown');
  assert.ok(r.sent.every((v) => v >= 0), 'نزل تحت الصفر: ' + JSON.stringify(r.sent));
  assert.ok(!/-/.test(String(r.shown)), 'الصندوق بقى سالب: ' + r.shown);
});
test('السهم بيمنع السلوك الافتراضي وبيعرض الرقم الجديد', () => {
  const r = open({ decimals: 4, fieldLabel: 'عدد العبوات', value: 5 }).key('ArrowUp');
  assert.equal(r.prevented, true);
  assert.equal(r.shown, '6');
});

// ───────────────── ٥) الحد الأدنى ─────────────────
console.log('\n٥) الحد الأدنى من المخزون:');
const products = fs.readFileSync(path.join(ROOT, 'src/pages/Products.tsx'), 'utf8');
// التلات تأكيدات اللي تحت اتعدّلت (١١ ديسمبر): كانت بتقيس **شكل التنفيذ** (اسم المتغير، شكل الشرط،
// النداء المضموم في الحمولة) مش الخصيصة، فكانت بتحمر على شجرة سليمة. الخصيصة مغطاة سلوكياً في
// phase4-price-sign-refused. وكل تأكيد هنا لسه حارس: شيل الحارس/ارجع Math.max على الشجرة وهو بيحمر.
function payloadBlock(src) {
  const at = src.indexOf('const sanitized = {');
  assert.ok(at > 0, 'مفيش حمولة محفوظة (`const sanitized`) في الصفحة');
  const end = src.indexOf('\n    };', at);
  assert.ok(end > at, 'الحمولة مقطوعة');
  return src.slice(at, end);
}
function writtenExpr(block, key) {
  const m = new RegExp('\\b' + key + ':\\s*([^,\\n]+)').exec(block);
  assert.ok(m, `مفيش مفتاح ${key} في الحمولة`);
  return m[1].trim().replace(/\s+as\s+[A-Za-z_$][\w$<>\[\]|. ]*$/, '');
}
function rhsOf(src, ident) {
  const m = new RegExp('const\\s+' + ident + '\\s*=\\s*([^;]+);').exec(src);
  assert.ok(m, `مفيش تعريف لـ${ident}`);
  return m[1].trim();
}
test('الحد الأدنى: اللي بيتحفظ هو اللي القارئ رجّعه — مش قصّ ولا `Number(...) || 0`', () => {
  const expr = writtenExpr(payloadBlock(products), 'minStock');
  assert.match(expr, /^[A-Za-z_$][\w$]*$/, 'اللي بيتحفظ مش قيمة واحدة مسمّاة: ' + expr);
  const rhs = rhsOf(products, expr);
  assert.ok(!/Math\.(max|min)\(/.test(rhs), 'القيمة اللي بتتحفظ اتقصّت بصمت: ' + rhs);
  assert.ok(!/Number\(/.test(rhs), 'القيمة اللي بتتحفظ عدّت على Number: ' + rhs);
  assert.ok(!/\|\|\s*0|\?\?\s*0/.test(rhs), 'القيمة اللي بتتحفظ بتستبدل الفشل بصفر: ' + rhs);
  assert.match(rhs, /\.value$/, 'اللي بيتحفظ مش قراية القارئ: ' + rhs);
});
// ١١ ديسمبر (قرار، بعد قياس القارئ C): «-5» في الحد الأدنى كانت الفورم تعرضها والمتجر
// ياخد 0.0 — قصّ صامت، نفس عيب اليوم بشكل أنضف. القاعدة بتتقال، مش بتتنفّذ في السكوت.
test('سالب في الحد الأدنى ⇒ مرفوض برسالة بتسمّي الحقل والنص، مفيش قصّ', () => {
  const msg = A.negativeRateMessage('الحد الأدنى من المخزون', '-5');
  assert.match(msg, /الحد الأدنى من المخزون/, 'الرسالة مش بتسمّي الحقل: ' + msg);
  assert.match(msg, /-5/, 'الرسالة مش بتعرض النص اللي اتكتب: ' + msg);
  assert.match(msg, /لم يُحفظ شيء/, 'الرسالة مش بتقول إن مفيش حاجة اتحفظت: ' + msg);
  // والرفض على نفس القيمة اللي بتتحفظ، وقبل بناء الحمولة
  const ident = writtenExpr(payloadBlock(products), 'minStock');
  const refuseAt = products.indexOf(`if (${ident} < 0)`);
  assert.ok(refuseAt > 0, 'مفيش رفض للسالب على القيمة اللي بتتحفظ');
  assert.ok(products.indexOf('const sanitized = {') > refuseAt, 'الرفض بعد بناء الحمولة');
});

// ───────────────── ٨) الحمولة اللي بتوصل المتجر ─────────────────
// مراجعة ١١ ديسمبر: «سعر الشراء/البيع الافتراضي» في الأصناف كانت بتبعت النص الخام حتى لما
// القراية تنجح (`raw ?? value`). «1,5» ⇒ الشاشة قارياها ١٫٥، والمتجر يستلم نصاً، و`num()`
// اللي بتشيل الفاصلة تكتبها ١٥ — عشرة أضعاف بصامت.
console.log('\n٨) الحمولة للمتجر: القراية الناجحة رقم، والخام للغامض والفراغ بس:');
const shipped = (raw, mirror = 0) => A.storeValue(A.readUnitRate(raw), raw, mirror);

for (const [raw, want] of [['1,5', 1.5], ['٣', 3], ['150٫5', 150.5], ['1.0055', 1.0055], ['0', 0]]) {
  test(`«${raw}» ⇒ الحمولة رقم ${want} (مش نص)`, () => {
    const got = shipped(raw);
    assert.equal(typeof got, 'number', `الحمولة ${JSON.stringify(got)} — نص، والمتجر هيحوّلها بـnum()`);
    assert.equal(got, want, JSON.stringify(got));
  });
}
for (const raw of ['1.500', '1 500', '(1500)', '1,500']) {
  test(`«${raw}» ⇒ الحمولة نصها الخام (الحارس يسمّي السبب)`, () => {
    assert.equal(shipped(raw), raw, JSON.stringify(shipped(raw)));
  });
}
test('الفراغ ⇒ حمولة فاضية، مش صفر (حكمه في المتجر: «الفراغ لا يُحفظ صفراً»)', () => {
  assert.equal(shipped(''), '');
});
test('من غير نص خام، المرآة بتتبعت كما هي (المحل ما لمسش الخانة)', () => {
  // الشاشة بتقرا المرآة لما مفيش نص خام: `readUnitRate(raw ?? String(mirror))`.
  assert.equal(A.storeValue(A.readUnitRate(String(7)), null, 7), 7);
});

const productsSrc = fs.readFileSync(path.join(ROOT, 'src/pages/Products.tsx'), 'utf8');
test('الأصناف: السعران بيتحفظوا من قراية `storeValue` — مفيش نص خام جنبها', () => {
  for (const key of ['purchasePrice', 'salePrice']) {
    const expr = writtenExpr(payloadBlock(productsSrc), key);
    assert.match(expr, /^[A-Za-z_$][\w$]*$/, `${key} مش قيمة واحدة مسمّاة: ${expr}`);
    const rhs = rhsOf(productsSrc, expr);
    assert.match(rhs, /^storeValue\(/, `${key} مش جاي من storeValue: ${rhs}`);
  }
  assert.ok(!/\?\?\s*form\.(purchasePrice|salePrice)/.test(productsSrc), 'لسه `raw ?? value` في الحمولة');
});
test('النص الخام ما بيتبعتش كحمولة مخزَّنة — بيسافر في كيس الحارس بس', () => {
  // القاعدة الحقيقية (مش قائمة أسماء متجمَّدة): النص الخام مسموح **بس** جوه كيس الحارس
  // (الوسيط `{ ...Raw }` اللي بعد الحمولة)، وهو اللي المتجر بيقراه للرسالة. أي سطر بيحط النص
  // الخام جوه الحمولة نفسها (يعني قبل أي `, {`) بيتعلَّم — وده اللي بيمنع عودة العيب.
  const flagged = [];
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (!/node_modules|\.git/.test(e.name)) walk(full); }
      else if (/\.tsx?$/.test(e.name)) files.push(full);
    }
  };
  walk(path.join(ROOT, 'src'));
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/\b\w+Raw\s*\?\?/.test(line)) return;
      if (/\$\{/.test(line)) return;
      if (/read(Money|Rate|UnitRate|FieldMoney)\(/.test(line)) return;
      if (/String\(/.test(line)) return;
      const statement = lines.slice(Math.max(0, i - 8), i + 1).join('\n');
      if (statement.lastIndexOf(', {') >= 0) return;
      flagged.push(`${path.relative(ROOT, f)}: ${line.trim()}`);
    });
  }
  assert.deepEqual(flagged, [], 'سطور بتبعت نص خام جوه الحمولة المخزَّنة:\n' + flagged.join('\n'));
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل — ${ROOT}`);
process.exit(failed ? 1 : 0);
