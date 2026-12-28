/**
 * ٤١ (١١ ديسمبر) — سعر سالب على صنف مابيتحفظش، والصفر بيتحفظ، والبيع بخسارة بيتحفظ.
 *
 * القياس هنا **بيشغّل المنتج**: شاشة «الأصناف» الحقيقية جوه `AppProvider`، بضغطة على «إضافة صنف»،
 * كتابة في الخانات، وضغط على `onSubmit` زي ما الزرار بيعمل. الرسالة اللي بتظهر للمحل هي
 * `appAlert` الحقيقي (مقروءة من حزمة الحوارات)، واللي بيتحفظ هو اللي في المتجر.
 *
 * ليه مش قراءة مصدر: القراءة من المصدر بتفضل خضراء لو الشاشة بقت تنادي حارس تاني أو ما تناديش.
 * هنا لو الحارس اتشال، الصنف بيتضاف فعلاً والتيست بيحمر.
 *
 * قاعدة المحاسب (١١ ديسمبر): «الخصم ليه خانته» — سعر بند سالب = خصم بلا خانة وبلا سقف.
 * فالسالب مرفوض، **والصفر مسموح** (هدية/عينة)، **والبيع بخسارة مسموح** (رقم موجب أقل من التكلفة).
 *
 * التشغيل: node phase4-price-sign-refused.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const DAY = '2026-12-09';
let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

// ── حزمة الشاشة الحقيقية + المزوّد ───────────────────────────────────────────
async function buildPages(pageNames, params = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'price-pages-'));
  const lucideNames = new Set();
  for (const f of pageNames) {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', f + '.tsx'), 'utf8');
    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
      m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => lucideNames.add(n));
    }
  }
  const lucideStub = path.join(dir, 'lucide-stub.js');
  fs.writeFileSync(lucideStub, [...lucideNames].map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
  const routerStub = path.join(dir, 'router-stub.js');
  fs.writeFileSync(routerStub,
    "export const Link = () => null;\nexport const NavLink = () => null;\n" +
    "export const useNavigate = () => () => {};\n" +
    `export const useParams = () => (${JSON.stringify(params)});\n` +
    "export const useLocation = () => ({ pathname: '/', search: '' });\n");
  const jsxStub = path.join(dir, 'jsx-runtime-stub.js');
  fs.writeFileSync(jsxStub,
    "import { __noteProviderValue } from 'react';\n" +
    "export const Fragment = Symbol('Fragment');\n" +
    "export function jsx(type, props) { const p = props || {}; if (type && type.__isProvider) { type.__ctx._value = p.value; __noteProviderValue(p.value); } return { type, props: p }; }\n" +
    "export const jsxs = jsx;\nexport const jsxDEV = jsx;\n");
  const entry = path.join(dir, 'entry.js');
  fs.writeFileSync(entry, [
    `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
    ...pageNames.map((f) => `export { default as ${f}Page } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', f + '.tsx'))};`)
  ].join('\n'));
  const outfile = path.join(dir, 'pages.cjs');
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
    plugins: [{
      name: 'stubs',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: path.join(ROOT, 'tests/helpers/react-stub.cjs'), external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: path.join(ROOT, 'tests/helpers/react-stub.cjs'), external: true }));
        build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucideStub }));
        build.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: routerStub }));
        build.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsxStub }));
        build.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsxStub }));
      }
    }]
  });
  return outfile;
}

const { mountAppProvider } = await import(path.join(ROOT, 'tests/helpers/app-context-harness.mjs'));
const { textOf, unlockProfitGate } = await import(path.join(ROOT, 'tests/helpers/page-harness.mjs'));

const settings = { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: 'shop-pass-1', hasProfitPassword: true };
const license = { activated: false, type: 'trial', machineId: '' };
function emptyData() {
  return {
    customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [],
    inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [],
    openingInventoryAdjustments: [], settings, license, auditLogs: [], trialStart: DAY
  };
}

function nodes(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => nodes(n, out)); return out; }
  if (node.props) { out.push(node); if (node.props.children) [].concat(node.props.children).forEach((c) => nodes(c, out)); }
  return out;
}

const PAGE = 'page:Products';
const render = (m) => { m.stub.__beginRender(PAGE); return m.mod.ProductsPage({}); };

/**
 * يفتح «إضافة صنف» ويكتب الاسم والخانات، وبعدين يدوس حفظ.
 * `fields`: { 'سعر البيع الافتراضي': ['-50', -50], ... } — النص اللي الخانة بتبعته للأعلى والقيمة معاه.
 */
async function submitProduct(m, fields, { name = 'مبيد تجربة' } = {}) {
  await unlockProfitGate(() => render(m), m.settle);
  let t = render(m);
  const add = nodes(t).find((n) => typeof n.props.onClick === 'function' && textOf(n).includes('إضافة صنف'));
  assert.ok(add, 'مفيش زرار «إضافة صنف»');
  add.props.onClick({ preventDefault() {}, stopPropagation() {} });
  t = render(m);
  const nameInput = nodes(t).find((n) => n.props.placeholder === 'اسم الصنف');
  assert.ok(nameInput, 'مفيش خانة اسم الصنف');
  nameInput.props.onChange({ target: { value: name } });
  for (const [label, [raw, value]] of Object.entries(fields)) {
    t = render(m);
    const field = nodes(t).find((n) => n.props.fieldLabel === label);
    assert.ok(field, 'مفيش خانة «' + label + '»');
    field.props.onRawText(raw);
    field.props.onChange(value);
  }
  t = render(m);
  const form = nodes(t).find((n) => typeof n.props.onSubmit === 'function');
  assert.ok(form, 'مفيش فورم');
  await form.props.onSubmit({ preventDefault() {} });
  await m.settle(40);
}

const productsOf = (m) => m.ctx().data.products || [];

// الحزمة بتتبني مرة واحدة: بناء الشاشة + المزوّد تمن مرات هو اللي كان بيخلي الملف يعدّي الدقيقة.
const BUNDLE = await buildPages(['Products']);
const mount = (m) => m;
const mountProducts = () => mountAppProvider({ bundlePath: BUNDLE, initialData: emptyData(), dbSave: async () => ({ success: true }) });
// تقسيم (١١ ديسمبر): النص التاني من `phase4-price-sign-refused` — الصفر والبيع بخسارة والسعر السليم
// مسموحين (الحارس مش بيمنع الصح). النص الأول (`-a-negative`) بياخد حالات الرفض.
// ── ب) الصفر مسموح، والبيع بخسارة مسموح (الحارس مش بيمنع الصح) ──────────────
test('سعر بيع = 0 (هدية/عينة): بيتحفظ صفر، مفيش رسالة', async () => {
  const m = await mountProducts();
  await submitProduct(m, { 'سعر البيع الافتراضي': ['0', 0] });
  const saved = productsOf(m);
  assert.equal(saved.length, 1, 'الصنف ما اتحفظش: ' + JSON.stringify(m.alerts));
  assert.equal(saved[0].salePrice, 0, 'السعر المخزَّن: ' + saved[0].salePrice);
});

test('بيع بخسارة (شراء 200 · بيع 100): بيتحفظ — الخسارة رقم موجب وبتظهر في الأرباح', async () => {
  const m = await mountProducts();
  await submitProduct(m, { 'آخر سعر شراء': ['200', 200], 'سعر البيع الافتراضي': ['100', 100] });
  const saved = productsOf(m);
  assert.equal(saved.length, 1, 'الصنف ما اتحفظش: ' + JSON.stringify(m.alerts));
  assert.equal(saved[0].salePrice, 100);
  assert.equal(saved[0].purchasePrice, 200);
});

test('سعر سليم (بيع 150 · حد أدنى 3): بيتحفظ باللي الخانة عرضته', async () => {
  const m = await mountProducts();
  await submitProduct(m, { 'سعر البيع الافتراضي': ['150', 150], 'الحد الأدنى من المخزون': ['3', 3] });
  const saved = productsOf(m);
  assert.equal(saved.length, 1, 'الصنف ما اتحفظش: ' + JSON.stringify(m.alerts));
  assert.equal(saved[0].salePrice, 150);
  assert.equal(saved[0].minStock, 3);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
// عملية التست ما بتقفلش لوحدها (مؤقتات المزوّد)، فالمدخل الرسمي كان بيقتلها ويسجّلها «فاشلة»
// وهي ناجحة. خروج صريح زي الـ٣ التانيين وزي ٢٣٣ ملف. (التلاتة التانيين كانوا صح؛ ده كان فيه
// الخروج في مكان غلط قبل اللوب — اتصلح ١١ ديسمبر.)
process.exit(failed ? 1 : 0);
