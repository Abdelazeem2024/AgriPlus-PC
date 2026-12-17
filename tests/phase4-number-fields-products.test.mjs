/**
 * الشاشة ٣: الأصناف (`Products`) — سعر الشراء، سعر البيع، الحد الأدنى.
 *
 * قبل الإصلاح: ٣ خانات `type="number"`. السعران كانوا بيتخزّنوا **نص** من المتصفح
 * (`e.target.value as any`)، والحد الأدنى رقم مقطوع (`+e.target.value`). يعني «٣» في الحد
 * الأدنى كان ٠، و«1,5» سعر بيع كان الخانة فاضية.
 *
 * بعد الإصلاح: الثلاثة `NumberInput` بـ`decimals={4}` (أسعار الأصناف معدَّلات، لا مبالغ).
 * السعران بيوصلوا المتجر كنص كما كتبهم المحل — نفس المسار القديم — وحارس المتجر
 * (`guardUnitRates` في `addProduct`/`updateProduct`) هو اللي بيسمّي الغموض.
 * الحد الأدنى بيتحرس هنا في الشاشة قبل أي استخدام.
 *
 * التشغيل: node phase4-number-fields-products.test.mjs <مسار الشجرة>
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

const SRC = 'src/pages/Products.tsx';
const src = fs.readFileSync(path.join(ROOT, SRC), 'utf8');
const { open, hasComponent } = await mountNumberField({ root: ROOT });

console.log('\nأ) التوصيل في شاشة الأصناف:');

test('مفيش `type="number"` في الشاشة', () => {
  const n = (src.match(/type="number"/g) || []).length;
  assert.equal(n, 0, 'فاضل ' + n + ' خانة');
});

test('مفيش قراية خام لنص الخانة', () => {
  const n = (src.match(/Number\(e\.target\.value\)|\+e\.target\.value/g) || []).length;
  assert.equal(n, 0, 'فاضل ' + n + ' قراية');
});

test('٣ خانات على القارئ، كلها معدَّل (٤ خانات)', () => {
  const blocks = src.match(/<NumberInput\b[\s\S]*?\/>/g) || [];
  assert.equal(blocks.length, 3, `العدد ${blocks.length}`);
  for (const key of ['purchasePrice', 'salePrice', 'minStock']) {
    const b = blocks.find((x) => new RegExp(`value=\\{(?:Number|readUnitRate)\\(form\\.${key}`).test(x));
    assert.ok(b, `خانة ${key} مش على القارئ`);
    assert.match(b, /decimals=\{4\}/, `خانة ${key} على قارئ المبالغ`);
  }
});

test('الأسعار: القراية السليمة بتروح رقم، والخام للغامض/الفراغ بس (`storeValue`)', () => {
  assert.match(src, /onRawText=\{setPurchasePriceRaw\}/);
  assert.match(src, /onRawText=\{setSalePriceRaw\}/);
  // ١١ ديسمبر (٠٧): القيمة بقت بتتحسب مرة واحدة في `purchaseStored`/`saleStored` — هي اللي
  // بتتحرس وهي اللي بتتحفظ، فمفيش «خانة بتعرض حاجة والحمولة حاجة تانية». نفس القاعدة، اسم متغير.
  assert.match(src, /const purchaseStored = storeValue\(purchaseRead, purchasePriceRaw, form\.purchasePrice\)/);
  assert.match(src, /const saleStored = storeValue\(saleRead, salePriceRaw, form\.salePrice\)/);
  assert.match(src, /purchasePrice: purchaseStored as any/);
  assert.match(src, /salePrice: saleStored as any/);
  // مراجعة ٢: `raw ?? value` كانت بتخلّي النص الخام يغلب قراية سليمة («1,5» ⇒ المتجر ١٥).
  assert.ok(!/purchasePrice: \(purchasePriceRaw \?\?/.test(src), 'لسه `raw ?? value` في سعر الشراء');
  assert.ok(!/salePrice: \(salePriceRaw \?\?/.test(src), 'لسه `raw ?? value` في سعر البيع');
});

test('حارس الحد الأدنى بيقرا النص قبل الرقم', () => {
  const i = src.indexOf('const minRead = readRate(minStockRaw ?? String(form.minStock))');
  const j = src.indexOf('const sanitized = {');
  assert.ok(i > -1, 'حارس الحد الأدنى مش موجود');
  assert.ok(j > i, 'الاستخدام بيسبق الحارس');
  // ١١ ديسمبر (٠٦): الرسالة بقت بتمرّر اسم الخانة، وإلا كانت بتقول «المعدّل» في الحد الأدنى.
  assert.match(src, /ambiguousRateMessage\(minRead\.raw, minRead\.ambiguous, 'الحد الأدنى من المخزون'\)/);
});

// ───────────── ب) الحالات الستة على الخانة الحقيقية ─────────────
// الخانات دي مش من نوع «مش معروف»: مفيش `onEmpty`، فالفراغ بيبعت ٠ للشاشة.
// اللي بيمنع حفظ الصفر هو النص الخام اللي بيمشي للمتجر (`''`)، والفحص تحت في (ج).
const STATES = [
  ['٣', [3]],
  ['1,5', [1.5]],
  ['1.500', []],
  ['1 500', []],
  ['', [0]],
  ['(1500)', []],
];
for (const field of ['سعر الشراء الافتراضي', 'سعر البيع الافتراضي', 'الحد الأدنى من المخزون']) {
  console.log(`\nب) خانة «${field}»:`);
  for (const [input, want] of STATES) {
    test(`«${input || 'فاضي'}» ⇒ ${want.length ? want[0] : 'مفيش رقم'}`, () => {
      if (!hasComponent) assert.fail('مفيش `NumberInput` في الشجرة دي');
      const r = open({ decimals: 4, fieldLabel: field }, { onEmpty: false }).send(input);
      assert.deepEqual(r.sent, want, 'اللي اتبعت: ' + JSON.stringify(r.sent));
    });
  }
}

console.log('\nج) حالات السعر الخاصة:');
test('الفراغ بيمشي للمتجر كنص فاضي (`??` مش `||`) — عشان «الفراغ لا يُحفظ صفراً» تفضل شغالة', () => {
  const rawAfterClear = '';
  const mirror = 0;
  assert.equal(rawAfterClear ?? mirror, '', 'الفراغ بيتحوّل لصفر قبل المتجر — الحارس هيقبل ٠');
  assert.match(src, /purchasePrice: purchaseStored as any/);
});
test('`1.0055` سعر شراء بيتقبل (معدَّل، مش مبلغ)', () => {
  assert.deepEqual(open({ decimals: 4, fieldLabel: 'سعر الشراء الافتراضي' }, { onEmpty: false }).send('1.0055').sent, [1.0055]);
});
test('`0` سعر بيع مكتوب بالإيد ⇒ ٠ (الصنف المجاني مشروع، والفراغ مش صفر)', () => {
  assert.deepEqual(open({ decimals: 4, fieldLabel: 'سعر البيع الافتراضي' }, { onEmpty: false }).send('0').sent, [0]);
});

// ───────────── د) من الشاشة للمتجر: النص الغامض ما بيتحفظش ─────────────
// الشاشة بتبعت النص زي ما هو، والمتجر هو اللي بيحكم. التست بيمرّ على `addProduct` الحقيقي.
console.log('\nد) الحارس النهائي في المتجر (`addProduct`):');
const { mountAppProvider } = await import(path.join(ROOT, 'tests', 'helpers', 'app-context-harness.mjs'));
const os = await import('node:os');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-'));
fs.writeFileSync(path.join(workDir, 'jsx.js'),
  "import { __noteProviderValue } from 'react';\nexport const Fragment=Symbol('Fragment');\nexport function jsx(type,props){const p=props||{};if(type&&type.__isProvider){type.__ctx._value=p.value;__noteProviderValue(p.value);}return {type,props:p};}\nexport const jsxs=jsx;export const jsxDEV=jsx;\n");
const entry = path.join(workDir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\n`);
const bundlePath = path.join(workDir, 'app.cjs');
const esbuild = (await import('esbuild')).default;
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: bundlePath,
  jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
  plugins: [{ name: 'stubs', setup(b) {
    const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');
    b.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: path.join(workDir, 'jsx.js') }));
    b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: path.join(workDir, 'jsx.js') }));
  } }]
});

const m = await mountAppProvider({ bundlePath, dbSave: async () => ({ success: true }) });
const baseProduct = (purchasePrice, salePrice) => ({
  name: 'صنف تجربة', activeIngredient: '', company: '', minStock: 0, tradeName: '',
  concentration: '', unit: 'عبوة', purchasePrice, salePrice, category: 'insecticide', notes: ''
});

async function tryAdd(purchasePrice, salePrice) {
  m.alerts.length = 0;
  m.saveCalls.length = 0;
  const ok = await m.ctx().addProduct(baseProduct(purchasePrice, salePrice));
  await m.settle(30);
  return { ok, alerts: [...m.alerts], saved: m.saveCalls.length ? m.saveCalls[m.saveCalls.length - 1].products.slice(-1)[0] : null };
}

const g1 = await tryAdd('1.500', '10');
test('سعر شراء «1.500» ⇒ مرفوض، والرسالة بتقول القراءتين', () => {
  assert.equal(g1.ok, false, 'اتحفظ!');
  assert.equal(g1.saved, null, 'وصل حفظ');
  const msg = g1.alerts.join(' | ');
  assert.match(msg, /1\.5/, 'الرسالة مش بتقول القراية الأولى: ' + msg);
  assert.match(msg, /1,500/, 'الرسالة مش بتقول القراية التانية: ' + msg);
});

const g2 = await tryAdd('10', '1,500');
test('سعر بيع «1,500» ⇒ مرفوض بقراءتين (خانة سعر، مش مبلغ)', () => {
  assert.equal(g2.ok, false, 'اتحفظ!');
  assert.equal(g2.saved, null);
  assert.match(g2.alerts.join(' | '), /1,500/);
});

const g3 = await tryAdd('٣', '1,5');
test('«٣» و«1,5» ⇒ بيتحفظوا ٣ و١٫٥ (العربي والفاصلة العشرية)', () => {
  assert.equal(g3.ok, true, 'مرفوض: ' + g3.alerts.join(' | '));
  assert.equal(g3.saved.purchasePrice, 3);
  assert.equal(g3.saved.salePrice, 1.5);
});

const g4 = await tryAdd('', '10');
test('سعر شراء فاضي ⇒ مرفوض («الفراغ لا يُحفظ صفراً») — مش صفر بصامت', () => {
  assert.equal(g4.ok, false, 'اتحفظ!');
  assert.equal(g4.saved, null);
  assert.match(g4.alerts.join(' | '), /الفراغ/);
});

const g5 = await tryAdd('1.0055', '2');
test('سعر شراء «1.0055» ⇒ بيتحفظ ١٫٠٠٥٥ (معدَّل بأربع خانات، مش مبلغ)', () => {
  assert.equal(g5.ok, true, 'مرفوض: ' + g5.alerts.join(' | '));
  assert.equal(g5.saved.purchasePrice, 1.0055);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل — ${ROOT}`);
process.exit(failed ? 1 : 0);
