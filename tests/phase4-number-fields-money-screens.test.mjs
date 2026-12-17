/**
 * الشاشات ٤–٦: التحصيلات · مدفوعات المندوبين · رصيد العميل الافتتاحي.
 *
 * الثلاثة خانات **مبالغ** (قرشين) مش معدَّلات، فبتروح على القارئ الافتراضي `readMoney`.
 * وقبل الإصلاح كانت `type="number"`: «٣» ⇒ الخانة فاضية والرقم ٠، و«1,5» ⇒ ١٥ جنيه،
 * و«1.500» ⇒ ١٫٥ جنيه. والرسالة اللي كان المحل بيسمعها «اختر عميلاً وأدخل مبلغاً صحيحاً»
 * والنص اللي كتبه لسه قدامه.
 *
 * المتجر أصلاً بيحرس المبالغ دي باسمها (`guardAmbiguousMoney`: «مبلغ التحصيل»، «مبلغ الدفعة»،
 * «الرصيد الافتتاحي»). اللي كان ناقص إن النص الغامض يوصل له — فالخانة بتبعت النص الخام.
 *
 * التشغيل: node phase4-number-fields-money-screens.test.mjs <مسار الشجرة>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { mountNumberField } from './helpers/number-field-harness.mjs';

const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { open, hasComponent } = await mountNumberField({ root: ROOT });

// القارئ نفسه (مُحزَّم، لأن ملفات المصدر بتستورد بلا امتداد)
const amtOut = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'amt-')), 'a.mjs');
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/amounts.ts')], bundle: true, format: 'esm', platform: 'node', outfile: amtOut, logLevel: 'silent' });
const { readMoney } = await import(amtOut);

console.log('\nأ) التوصيل في الثلاث شاشات:');
const SCREENS = [
  ['src/pages/Collections.tsx', 'مبلغ التحصيل'],
  ['src/pages/RepPayments.tsx', 'مبلغ الدفعة'],
  ['src/pages/Customers.tsx', 'الرصيد الافتتاحي'],
];
for (const [file, label] of SCREENS) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  test(`${label}: مفيش type="number" ومفيش قراية خام`, () => {
    assert.equal((src.match(/type="number"/g) || []).length, 0, 'فاضل خانة type=number');
    assert.equal((src.match(/Number\(e\.target\.value\)|\+e\.target\.value/g) || []).length, 0, 'فاضل قراية خام');
  });
  test(`${label}: خانة واحدة على القارئ، مبلغ (بدون decimals)`, () => {
    const blocks = src.match(/<NumberInput\b[\s\S]*?\/>/g) || [];
    assert.equal(blocks.length, 1, `العدد ${blocks.length}`);
    assert.ok(!/decimals=/.test(blocks[0]), 'خانة مبلغ اتوسّعت لأربع خانات');
    assert.match(blocks[0], /fieldLabel="/);
    assert.match(blocks[0], /onRawText=\{set/);
  });
}

test('التحصيل والدفعة بيحرسوا النص قبل الرقم', () => {
  for (const file of ['src/pages/Collections.tsx', 'src/pages/RepPayments.tsx']) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const i = src.indexOf('const amountRead = readMoney(amountRaw ?? String(amount))');
    const j = src.indexOf('amount <= 0');
    assert.ok(i > -1 && j > i, `${file}: الحارس مش قبل الرقم`);
    assert.match(src, /amount: \(amountRead\.ok \? amountRead\.value : amountRaw\) as any/, `${file}: النص الغامض مش بيوصل للمتجر`);
  }
});

test('رصيد العميل: النص بيتبعت بس لما الرقم ما يحملهوش (عشان سطر التدقيق ما يكذبش)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/Customers.tsx'), 'utf8');
  assert.match(src, /const balanceRead = readMoney\(openingBalanceRaw \?\? form\.openingBalance\)/);
  assert.match(src, /openingBalance: \(balanceRead\.ok \? form\.openingBalance : openingBalanceRaw\) as any/);
});

console.log('\nب) الحالات الستة على خانة المبلغ الحقيقية:');
const STATES = [
  ['٣', [3]],
  ['1,5', [1.5]],
  ['1.500', []],
  ['1 500', []],
  ['', [0]],      // الفراغ في مبلغ = صفر (مفيش onEmpty هنا)
  ['(1500)', []],
];
for (const [input, want] of STATES) {
  test(`«${input || 'فاضي'}» ⇒ ${want.length ? want[0] : 'مفيش رقم'}`, () => {
    if (!hasComponent) assert.fail('مفيش `NumberInput` في الشجرة دي');
    const r = open({ fieldLabel: 'مبلغ' }, { onEmpty: false }).send(input);
    assert.deepEqual(r.sent, want, 'اللي اتبعت: ' + JSON.stringify(r.sent));
  });
}
test('«1,500» في مبلغ ⇒ ١٥٠٠ (آلاف صريحة، عكس خانة المعدَّل)', () => {
  assert.deepEqual(open({ fieldLabel: 'مبلغ' }, { onEmpty: false }).send('1,500').sent, [1500]);
});
test('«1.0055» في مبلغ ⇒ مرفوض (قرشين)', () => {
  assert.deepEqual(open({ fieldLabel: 'مبلغ' }, { onEmpty: false }).send('1.0055').sent, []);
});

// ───────────── ج) من الشاشة للمتجر ─────────────
console.log('\nج) الحارس النهائي في المتجر:');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-'));
fs.writeFileSync(path.join(workDir, 'jsx.js'),
  "import { __noteProviderValue } from 'react';\nexport const Fragment=Symbol('Fragment');\nexport function jsx(type,props){const p=props||{};if(type&&type.__isProvider){type.__ctx._value=p.value;__noteProviderValue(p.value);}return {type,props:p};}\nexport const jsxs=jsx;export const jsxDEV=jsx;\n");
const entry = path.join(workDir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\n`);
const bundlePath = path.join(workDir, 'app.cjs');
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

const DAY = '2026-12-10';
const m = await mountAppProviderWith({
  bundlePath,
  initialData: {
    customers: [{ id: 'c1', name: 'عميل تجربة', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY }],
    representatives: [{ id: 'r1', name: 'مندوب تجربة', phone: '', company: '', createdAt: DAY }]
  }
});

async function mountAppProviderWith(opts) {
  const { mountAppProvider } = await import(path.join(ROOT, 'tests', 'helpers', 'app-context-harness.mjs'));
  return mountAppProvider({ ...opts, dbSave: async () => ({ success: true }) });
}

async function attempt(fn) {
  m.alerts.length = 0;
  m.saveCalls.length = 0;
  const ok = await fn();
  await m.settle(30);
  return { ok, alerts: [...m.alerts], saves: m.saveCalls.length };
}

const c1 = await attempt(() => m.ctx().addCollection({ customerId: 'c1', customerName: 'عميل تجربة', amount: '1.500', date: DAY, notes: '' }));
test('تحصيل «1.500» ⇒ مرفوض باسم «مبلغ التحصيل» والقراءتين', () => {
  assert.equal(c1.ok, false, 'اتحفظ!');
  assert.equal(c1.saves, 0);
  const msg = c1.alerts.join(' | ');
  assert.match(msg, /مبلغ التحصيل/, msg);
  assert.match(msg, /1,500/, 'الرسالة مش بتقول القراية الكبيرة: ' + msg);
});

// الشاشة بتبعت الرقم المقروء لما النص سليم — «1,500» = ١٥٠٠.
const amount1500 = readMoney('1,500');
// ١٥ ديسمبر: بوابة A-01/AGP-062 بترفض تحصيل لعميل رصيده صفر (دفعة مقدمة مش مقصودة). الشاشة
// بتسأل وبتنده بـ`overpayConfirmed` بعد التأكيد. الملف ده بيقيس **قراية الرقم**، فبيمشي زي الشاشة.
const c2 = await attempt(() => m.ctx().addCollection({ customerId: 'c1', customerName: 'عميل تجربة', amount: amount1500.value, date: DAY, notes: '' }, { overpayConfirmed: true }));
test('تحصيل «1,500» زي ما الشاشة بتبعته ⇒ ١٥٠٠ بيتحفظ', () => {
  assert.equal(amount1500.ok, true, 'القارئ رفض 1,500');
  assert.equal(c2.ok, true, 'مرفوض: ' + c2.alerts.join(' | '));
  const saved = m.saveCalls[m.saveCalls.length - 1].collections.slice(-1)[0];
  assert.equal(saved.amount, 1500);
});

// كان هنا عيب موثَّق: `addCollection` كان بيقرا النص في الحارس وبعدها يكتب بـ`roundMoney(c.amount)`،
// و`roundMoney` على نص فيه فاصلة بيرجّع NaN، فالرفض بيقول «أكبر من صفر» بدل ما يسمّي الرقم.
// العيب ده اتصحح (الفرع: `readMoney` في `addCollection`)، فالتيست بقى يثبت السلوك الجديد:
// المستدعي اللي بيبعت نص «1,500» بياخد نفس قراية الشاشة (١٥٠٠) وبيتخزّن **رقم**، مش نص خام.
const c3 = await attempt(() => m.ctx().addCollection({ customerId: 'c1', customerName: 'عميل تجربة', amount: '1,500', date: DAY, notes: '' }, { overpayConfirmed: true }));
test('نص «1,500» من مستدعي غير الواجهة ⇒ ١٥٠٠ (نفس قراية الشاشة)، ومخزَّن رقم', () => {
  assert.equal(c3.ok, true, 'مرفوض: ' + c3.alerts.join(' | '));
  const saved = m.saveCalls[m.saveCalls.length - 1].collections.slice(-1)[0];
  assert.equal(saved.amount, 1500, 'المبلغ: ' + JSON.stringify(saved.amount));
  assert.equal(typeof saved.amount, 'number', 'اتخزّن نص خام: ' + JSON.stringify(saved.amount));
});

// الحالة السلبية: نص غير مقروء (لا رقم فيه) ⇒ مرفوض. «1,5» مش هي الحالة دي —
// القياس: `readMoney('1,5')` بيرجّع ١٫٥ (فاصلة عشرية عربية)، وده الصح مش عيب.
const c4 = await attempt(() => m.ctx().addCollection({ customerId: 'c1', customerName: 'عميل تجربة', amount: 'غير محدد', date: DAY, notes: '' }));
test('نص غير مقروء «غير محدد» من مستدعي غير الواجهة ⇒ مرفوض، ومفيش كتابة', () => {
  assert.equal(c4.ok, false, 'اتحفظ! ' + JSON.stringify(m.saveCalls[m.saveCalls.length - 1]));
  assert.equal(c4.saves, 0, 'اتكتب في القاعدة');
  const msg = c4.alerts.join(' | ');
  assert.match(msg, /مبلغ التحصيل/, msg);
});

const p1 = await attempt(() => m.ctx().addPayment({ representativeId: 'r1', representativeName: 'مندوب تجربة', amount: '1.500', date: DAY, notes: '' }));
test('دفعة «1.500» ⇒ مرفوضة باسم «مبلغ الدفعة»', () => {
  assert.equal(p1.ok, false, 'اتحفظت!');
  assert.match(p1.alerts.join(' | '), /مبلغ الدفعة/);
});

const k1 = await attempt(() => m.ctx().addCustomer({ name: 'عميل جديد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: '1.500' }));
test('رصيد افتتاحي «1.500» ⇒ مرفوض باسم «الرصيد الافتتاحي»', () => {
  assert.equal(k1.ok, false, 'اتحفظ!');
  assert.match(k1.alerts.join(' | '), /الرصيد الافتتاحي/);
});

const k2 = await attempt(() => m.ctx().addCustomer({ name: 'عميل جديد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: '' }));
test('رصيد افتتاحي فاضي ⇒ مرفوض «الفراغ لا يُحفظ صفراً»', () => {
  assert.equal(k2.ok, false, 'اتحفظ!');
  assert.match(k2.alerts.join(' | '), /الفراغ/);
});

const k3 = await attempt(() => m.ctx().addCustomer({ name: 'عميل سالب', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: '-250,50' }));
test('رصيد سالب «-250,50» ⇒ بيتحفظ -٢٥٠٫٥ (سالب = له)', () => {
  assert.equal(k3.ok, true, 'مرفوض: ' + k3.alerts.join(' | '));
  const saved = m.saveCalls[m.saveCalls.length - 1].customers.slice(-1)[0];
  assert.equal(saved.openingBalance, -250.5);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل — ${ROOT}`);
process.exit(failed ? 1 : 0);
