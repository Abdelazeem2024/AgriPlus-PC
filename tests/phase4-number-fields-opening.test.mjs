/**
 * الشاشة ١: «أول المدة» (`OpeningInventoryModal`) — الخانات الرقمية كلها على قارئ واحد.
 *
 * الحالة قبل الإصلاح على الشجرة النظيفة `/tmp/base`: ٨ خانات `type="number"` و٦ قراءات
 * `Number(e.target.value)`. المتصفح نفسه هو اللي بيقرا: `٣` ⇒ `NaN` بصمت، و`1.500` ⇒ ١٫٥
 * تخمين، و`1,5` ⇒ ١٥، و`(1500)` ⇒ ٠. والكمية كانت بتتحرس بـ`Number.isFinite` على رقم
 * مقطوع أصلاً، فالحارس بيشوف `NaN` ومش شايف النص اللي كتبه المستخدم.
 *
 * بعد الإصلاح: كل خانة `NumberInput` بـ`decimals={4}` (خانة معدَّل: سعر/تكلفة/كمية،
 * القارئ `readRate`)، والنص الخام بيتبلّغ للحارس عبر `onRawText`، والغامض بيترفض بمسمّاه.
 * الخانتين اللي الفراغ فيهم معناه «التكلفة غير معروفة» عندهم `onEmpty` صريح،
 * عشان الفراغ مايتحولش لصفر بصامت.
 *
 * التشغيل: node phase4-number-fields-opening.test.mjs <مسار الشجرة>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';
import { mountNumberField } from './helpers/number-field-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function bundleOf(entry, tag) {
  const out = path.join(ROOT, 'node_modules', '.cache', `fields-${tag}-${process.pid}.mjs`);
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
const AMT = await bundleOf('src/lib/amounts.ts', 'amt');
const MODAL = 'src/components/OpeningInventoryModal.tsx';
const src = fs.readFileSync(path.join(ROOT, MODAL), 'utf8');

// على شجرة «قبل» مفيش `readFieldRate` — نسجّل السبب بدل ما نرمي استثناء غامض.
const readRateField = NI.readFieldRate
  ? NI.readFieldRate
  : () => ({ ok: false, value: null, reason: 'مفيش قارئ معدَّل في الخانة (readFieldRate)' });

// ───────────────────────── أ) التوصيل في الشاشة ─────────────────────────
console.log('\nأ) التوصيل — كل خانة على القارئ، مفيش خانة بتقرا لوحدها:');

test('مفيش `type="number"` باقي في الشاشة', () => {
  const n = (src.match(/type="number"/g) || []).length;
  assert.equal(n, 0, 'فاضل ' + n + ' خانة type=number');
});

// ١١ ديسمبر: كانت ٨ — واحدة منهم كانت جوّه فرع ميّت (خانة تكلفة بشرط وسم «غير معروفة» على
// قائمة الأخطاء، والوسم بيتحط في التحذيرات بس) وما كانتش بتترسم أبداً. اتشالت، فالفعلية ٧.
test('٧ خانات فعّالة على `NumberInput` (الثامنة كانت في فرع ميّت واتشالت)', () => {
  const n = (src.match(/<NumberInput\b/g) || []).length;
  assert.equal(n, 7, `العدد ${n} مش ٧`);
});

test('كل السبع `decimals={4}` (خانة معدَّل، مش مبلغ)', () => {
  const blocks = src.match(/<NumberInput\b[\s\S]*?\/>/g) || [];
  assert.equal(blocks.length, 7, `العدد ${blocks.length} مش ٧`);
  const bad = blocks.filter((b) => !/decimals=\{4\}/.test(b));
  assert.equal(bad.length, 0, `${bad.length} خانة على قارئ المبالغ (قرشين) في شاشة معدَّلات`);
});

test('الكمية بتسلّم نصها الخام للحارس (addQty)', () => {
  const block = (src.match(/<NumberInput\b[\s\S]*?\/>/g) || []).find((b) => /value=\{addQty\}/.test(b));
  assert.ok(block, 'مفيش خانة addQty');
  assert.match(block, /onRawText=\{setAddQtyRaw\}/);
});

test('حارس كمية السطر بيقرا النص قبل الرقم', () => {
  const i = src.indexOf('const qtyRead = readRate(addQtyRaw ?? String(addQty))');
  const j = src.indexOf('if (!Number.isFinite(addQty) || addQty <= 0)');
  assert.ok(i > -1, 'حارس النص مش موجود');
  assert.ok(j > i, 'حارس الرقم بيسبق حارس النص');
});

test('حارس كمية التسوية بيقرا adjQtyRaw', () => {
  assert.match(src, /const adjQtyRead = readRate\(adjQtyRaw\)/);
  // ١١ ديسمبر (٠٦): الرسالة بقت بتمرّر اسم الخانة — الشكل القديم بلا اسم كان بيرجّع «المعدّل»
  // في خانة كمية. الحارس نفسه ما اتغيّرش: النص الغامض بيوقف قبل الرقم.
  assert.match(src, /ambiguousRateMessage\(adjQtyRead\.raw, adjQtyRead\.ambiguous, adjType === 'extra_batch'/);
});

test('الخانة اللي الفراغ فيها = «مش معروف» عندها onEmpty (والتانية كانت في الفرع الميّت)', () => {
  const blocks = src.match(/<NumberInput\b[\s\S]*?\/>/g) || [];
  const withEmpty = blocks.filter((b) => /onEmpty=\{/.test(b));
  assert.equal(withEmpty.length, 1, `${withEmpty.length} خانة`);
  assert.ok(withEmpty.every((b) => /unitCost: null/.test(b)), 'onEmpty مش بيرجّع التكلفة null');
});

test('onEmpty بيتنادى قبل أي كتابة صفر', () => {
  const s = fs.readFileSync(path.join(ROOT, 'src/components/NumberInput.tsx'), 'utf8');
  const i = s.indexOf("if (normalized.trim() === '' && onEmpty)");
  const j = s.indexOf('if (read.value !== null) {', i);
  assert.ok(i > -1, 'شرط الفراغ مش موجود');
  assert.ok(j > i, 'شرط الفراغ بعد الكتابة — الصفر هيتحفظ');
});

// ───────────────────────── ب) الحالات الستة ─────────────────────────
// الخانة بتقرر بـ`readFieldRate`، والحارس بيعيد القراءة بـ`readRate` — الاتنين نفس القانون.
const STATES = [
  ['عربي `٣`', '٣', { ok: true, value: 3 }],
  ['فاصلة `1,5`', '1,5', { ok: true, value: 1.5 }],
  ['`1.500` غامض', '1.500', { ambiguous: [1.5, 1500] }],
  ['مسافة جوه الرقم `1 500`', '1 500', { reason: 'spaced' }],
  ['فاضي', '', { ok: true, value: 0 }],
  ['`(1500)`', '(1500)', { reason: 'garbled' }],
  ['`1,500` آلاف صريحة (معدَّل: غامضة)', '1,500', { ambiguous: [1.5, 1500] }],
  ['`1.0055` تكلفة بأربع خانات', '1.0055', { ok: true, value: 1.0055 }],
];

console.log('\nب) الحالات في خانة معدَّل (كمية/تكلفة/سعر):');
for (const [label, input, want] of STATES) {
  test(label, () => {
    const got = readRateField(input);
    if ('ambiguous' in want) {
      assert.equal(got.ok, false, `قبل رقم ${got.value} — الغامض لازم يترفض`);
      assert.deepEqual(got.ambiguous, want.ambiguous);
    } else if ('reason' in want) {
      assert.equal(got.ok, false, `قبل رقم ${got.value} — المفروض يترفض بمسمّاه`);
      assert.equal(got.reason, want.reason);
    } else {
      assert.equal(got.ok, true, `مرفوض: ${got.reason || JSON.stringify(got.ambiguous)}`);
      assert.equal(got.value, want.value);
    }
  });
}

console.log('\nج) نفس الحالات على حارس الكمية (`readRate` مباشرة):');
for (const [label, input, want] of STATES) {
  test(label, () => {
    const got = AMT.readRate(input);
    if ('ambiguous' in want) {
      assert.deepEqual(got.ambiguous, want.ambiguous, `قراءات ${JSON.stringify(got)}`);
    } else if ('reason' in want) {
      assert.equal(got.ok, false, `قبل رقم ${got.value}`);
    } else if (input === '') {
      // الفراغ في خانة كمية مش صفر معروف — الحارس بيوقفه على `> 0`.
      assert.ok(got.ok === false || got.value === 0, JSON.stringify(got));
    } else {
      assert.equal(got.ok, true, `مرفوض: ${got.reason}`);
      assert.equal(got.value, want.value);
    }
  });
}

// ───────────── د) الخانة نفسها: نضرب `onChange` الحقيقي ونشوف بعتت إيه ─────────────
// مش قراءة قارئ لوحده — المكوّن بيمرّ على نفس السطر اللي بيشتغل في التطبيق:
// `onEmpty` قبل أي رقم، والنص الغامض بيفضل معروض وما بيتبعتش ولا صفر.
const { open, hasComponent } = await mountNumberField({ root: ROOT });

console.log('\nد) سلوك الخانة نفسها (اللي بيحصل عند الكتابة، مش قراءة دالة):');
if (!hasComponent) {
  test('الخانة بتستقبل النص وتقرا بنفسها', () => {
    assert.fail('مفيش `NumberInput` في الشجرة دي');
  });
} else {
  const rate = () => open({ decimals: 4, fieldLabel: 'تكلفة' });
  const money = () => open({ fieldLabel: 'مبلغ' }); // بدون decimals = الافتراضي

  test('الخانة `type="text"` بـ`inputMode=decimal` (مش نوع بيبلع العربي)', () => {
    assert.equal(rate().type, 'text', 'نوع الخانة ' + rate().type);
  });

  test('`٣` ⇒ ٣ وبيتبعت رقم', () => {
    const r = rate().send('٣');
    assert.deepEqual(r.sent, [3], JSON.stringify(r.sent));
    assert.deepEqual(r.raws, ['٣'], 'النص الخام ' + JSON.stringify(r.raws));
  });

  test('`1,5` ⇒ ١٫٥', () => {
    assert.deepEqual(rate().send('1,5').sent, [1.5]);
  });

  test('`1.500` ⇒ مفيش رقم خالص (ولا ١٫٥ ولا ٠) والنص الخام بيوصل للحارس', () => {
    const r = rate().send('1.500');
    assert.deepEqual(r.sent, [], 'اتبعت رقم: ' + JSON.stringify(r.sent));
    assert.deepEqual(r.raws, ['1.500']);
  });

  test('`1 500` ⇒ مفيش رقم', () => {
    assert.deepEqual(rate().send('1 500').sent, []);
  });

  test('`(1500)` ⇒ مفيش رقم (ولا صفر)', () => {
    assert.deepEqual(rate().send('(1500)').sent, []);
  });

  test('فاضي ⇒ `onEmpty` بيتنادى ومفيش صفر بيتبعت', () => {
    const r = rate().send('');
    assert.deepEqual(r.sent, [], 'اتبعت رقم على الفراغ: ' + JSON.stringify(r.sent));
    assert.equal(r.empties.length, 1, 'onEmpty ما اتناداش');
  });

  test('`1,500` في خانة معدَّل ⇒ مفيش رقم (غامضة)، وفي خانة مبلغ ⇒ ١٥٠٠', () => {
    assert.deepEqual(rate().send('1,500').sent, [], 'المعدَّل خمّن');
    assert.deepEqual(money().send('1,500').sent, [1500], 'المبلغ ما قراش الآلاف الصريحة');
  });

  test('`1.0055` ⇒ بتتقبل في المعدَّل، ومرفوضة في المبلغ (قرشين)', () => {
    assert.deepEqual(rate().send('1.0055').sent, [1.0055]);
    assert.deepEqual(money().send('1.0055').sent, [], 'المبلغ قبل أربع خانات');
  });

  // الطلب الحرفي من المالك (١١ ديسمبر): إثبات إن الافتراضي مااتوسّعش.
  // لو الخانة بقت بتقبل أربع خانات في كل مكان، يبقى قارئ المبالغ اتوسّع في السكوت.
  test('الافتراضي (بدون decimals) بيعامل الخانة كمبلغ: ٤ خانات مرفوضة، والآلاف الصريحة مقروءة', () => {
    assert.deepEqual(money().send('12.3456').sent, [], 'خانة مبلغ قبلت ٤ خانات عشرية');
    assert.deepEqual(money().send('1,500').sent, [1500], 'خانة مبلغ ما قرأتش الآلاف الصريحة');
    assert.deepEqual(money().send('1.500').sent, [], 'خانة مبلغ خمّنت «1.500» بدل ما تسأل');
  });

  test('`0` مكتوب بالإيد ⇒ ٠ بيتبعت (الصفر المشروع مش هو الفراغ)', () => {
    const r = rate().send('0');
    assert.deepEqual(r.sent, [0]);
    assert.deepEqual(r.empties, [], 'الصفر اتحسب فراغ');
  });
}

// ───────────────── هـ) Enter في خانات السطور ─────────────────
// مراجعة صاحب المحل (١١ ديسمبر): `onKeyDown` كان في ٣ خانات إضافة بس، وخانات السطور
// (كمية/تكلفة) ما كانش ليها `onKeyDown` خالص — فـEnter كان بيضيع.
console.log('\nهـ) Enter في خانات السطور:');
test('الخانة بتسلّم Enter لصاحبها (ما بتاكلوش زي الأسهم)', () => {
  let got = null;
  const f = open({ decimals: 4, fieldLabel: 'كمية السطر', onKeyDown: (e) => { got = e.key; } });
  f.key('Enter');
  assert.equal(got, 'Enter', 'Enter ما وصلش لصاحب الخانة');
});
test('خانات السطور موصولة بـ`commitRowCell` + الخانة بتعتمد (blur) مش تضيف سطر', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/OpeningInventoryModal.tsx'), 'utf8');
  const wired = (src.match(/onKeyDown=\{commitRowCell\}/g) || []).length;
  // ٢ في جدول السطور (كمية/تكلفة). التالتة كانت خانة التكلفة في الفرع الميّت واتشالت معاه.
  assert.equal(wired, 2, `الخانات الموصولة: ${wired}`);
  assert.match(src, /const commitRowCell = /);
  assert.match(src, /if \(e\.key !== 'Enter'\) return;/);
  assert.match(src, /el\.blur\(\)/, 'الاعتماد مش بيحصل');
  const body = src.slice(src.indexOf('const commitRowCell'), src.indexOf('const handleUpdateRow'));
  assert.ok(!/handleAddRow/.test(body), 'Enter في خانة سطر بينادي إضافة سطر');
});

// ───────────────── و) تلاتة من مراجعة القارئ C (١١ ديسمبر) ─────────────────
console.log('\nو) الإجمالي، الفرع الميّت، وباب التطوير:');

// (١) دالة الإجمالي الحقيقية من الشجرة
const libOut = path.join(ROOT, 'node_modules', '.cache', `opening-lib-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/openingInventory.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: libOut, logLevel: 'silent'
});
const LIB = await import(libOut);

test('سطر «-5» بيدخل الإجمالي زي ما هو — مش صفر بصامت', () => {
  const t = LIB.recalcOpeningDocTotals([
    { quantity: -5, unitCost: 10, costUnknown: false },
    { quantity: 8, unitCost: 2, costUnknown: false }
  ]);
  assert.equal(t.totalQuantity, 3, `إجمالي الكمية ${t.totalQuantity} (المفروض -5+8=3)`);
  assert.equal(t.totalValuedAmount, -34, `إجمالي القيمة ${t.totalValuedAmount} (المفروض -50+16=-34)`);
});
test('مفيش `Math.max(0, …)` في حساب الإجمالي', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/lib/openingInventory.ts'), 'utf8');
  const start = src.indexOf('export function recalcOpeningDocTotals');
  const end = src.indexOf('\n}', start);
  const body = src.slice(start, end);
  assert.ok(start > 0, 'الدالة مش موجودة');
  assert.ok(!/Math\.max\(0/.test(body), 'لسه بيقصّ السالب في الإجمالي');
});
test('السالب في الكمية بيتسمّى خطأ في التحقق (مش يتقصّ)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/lib/openingInventory.ts'), 'utf8');
  assert.match(src, /item\.quantity <= 0/);
  assert.match(src, /الكمية يجب أن تكون أكبر من صفر/);
});

// (٢) الفرع الميّت: خانة التكلفة كانت متحوّطة بـ`UNKNOWN_COST` في مسار الأخطاء، والوسم في warnings
test('الفرع الميّت اتشال — مفيش خانة متحوّطة بـ`UNKNOWN_COST`', () => {
  const modal = fs.readFileSync(path.join(ROOT, 'src/components/OpeningInventoryModal.tsx'), 'utf8');
  assert.ok(!/err\.code === 'UNKNOWN_COST'/.test(modal), 'الفرع الميّت لسه في المودال');
  const lib = fs.readFileSync(path.join(ROOT, 'src/lib/openingInventory.ts'), 'utf8');
  const hits = lib.split('\n').filter((l) => l.includes("'UNKNOWN_COST'"));
  assert.equal(hits.length, 1, 'UNKNOWN_COST في أكتر من مكان: ' + hits.join(' | '));
  const at = lib.indexOf("code: 'UNKNOWN_COST'");
  assert.ok(
    lib.lastIndexOf('warnings.push(', at) > lib.lastIndexOf('errors.push(', at),
    'UNKNOWN_COST بيتحط في errors — يبقى الفرع مكانه صح'
  );
});

// (٣) باب التطوير: بناء production حقيقي ⇒ الاسم نفسه مش في الحزمة
const seamBundles = {};
for (const env of ['production', 'test']) {
  const out = path.join(ROOT, 'node_modules', '.cache', `seam-${env}-${process.pid}.cjs`);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'src/components/OpeningInventoryModal.tsx')],
    bundle: true, format: 'cjs', platform: 'node', outfile: out, minify: true, jsx: 'automatic',
    logLevel: 'silent', define: { 'process.env.NODE_ENV': JSON.stringify(env) },
    loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' }
  });
  seamBundles[env] = fs.readFileSync(out, 'utf8');
}
test('حزمة الإنتاج مفيهاش `testSeam` خالص', () => {
  const n = (seamBundles.production.match(/testSeam/g) || []).length;
  assert.equal(n, 0, `الوصلة لسه في حزمة الإنتاج (${n})`);
});
test('وحزمة الاختبار فيها الوصلة (التستات لسه بتشتغل)', () => {
  assert.ok((seamBundles.test.match(/testSeam/g) || []).length > 0, 'الوصلة اتشالت من الاختبار كمان');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل — ${ROOT}`);
process.exit(failed ? 1 : 0);
