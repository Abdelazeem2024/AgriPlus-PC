/**
 * المجهول مش صفر — على شاشة الأصناف، في العرض وفي الكتابة.
 *
 * العيب اللي بيقفله (مقيس على 1.7.16):
 *  - صنف سعر بيعه NULL (قاعدة قديمة/استيراد) كان الشاشة بتعرضه **0**: قارئ الفراغ
 *    (`readRate(null)`) بيرجّع `{value:0, ok:true}`، فالخانة كانت بتطبع «0» على سعر مجهول.
 *    المحل بيقرا «السعر صفر» ويبيع ببلاش.
 *  - تعديل اسم نفس الصنف كان بيبعت السعر صفراً (أو النص «null») للمتجر، فيستبدل المجهول برقم.
 *    قاعدة المالك: «الكتابة عمرها ما تستبدل نصاً مخزَّناً بصفر» — والمجهول أولى.
 *
 * المقاس هنا **بيشغّل الشاشة الحقيقية** جوه `AppProvider`: قايمة الأصناف بتترسم، وضغطة
 * «تعديل» بتفتح الفورم، و`onSubmit` بيتمادى زي الزرار. لو العرض رجع يعرض صفر أو التعديل كتب
 * صفراً، الحارس بيحمر.
 *
 * التشغيل: node tests/products-unknown-price.test.mjs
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

async function buildPages(pageNames) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unknown-price-'));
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
    "export const useNavigate = () => () => {};\nexport const useParams = () => ({});\n" +
    "export const useLocation = () => ({ pathname: '/', search: '' });\n");
  const jsxStub = path.join(dir, 'jsx-runtime-stub.js');
  fs.writeFileSync(jsxStub,
    "import { __noteProviderValue } from 'react';\n" +
    "export const Fragment = Symbol('Fragment');\n" +
    "export function jsx(type, props) { const p = props || {}; if (type && type.__isProvider) { type.__ctx._value = p.value; __noteProviderValue(p.value); } return { type, props: p }; }\n" +
    "export const jsxs = jsx;\nexport const jsxDEV = jsx;\n");
  const entry = path.join(dir, 'entry.js');
  fs.writeFileSync(entry, [
    `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};`,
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
const { textOf } = await import(path.join(ROOT, 'tests/helpers/page-harness.mjs'));

const settings = { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: false };
const license = { activated: false, type: 'trial', machineId: '' };
const unknownPriceProduct = {
  id: 'p1', name: 'سماد ورقي', tradeName: '', activeIngredient: 'نيتروجين', concentration: '', company: 'شركة',
  unit: 'عبوة', purchasePrice: null, salePrice: null, minStock: 1, currentStock: 5, category: 'fertilizer',
  notes: '', createdAt: DAY, updatedAt: DAY
};
function initialData() {
  return {
    customers: [], representatives: [], products: [unknownPriceProduct], invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [], settings, license, auditLogs: [], trialStart: DAY
  };
}

function nodes(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => nodes(n, out)); return out; }
  if (node.props) { out.push(node); if (node.props.children !== undefined) [].concat(node.props.children).forEach((c) => nodes(c, out)); }
  return out;
}

const PAGE = 'page:Products';
const render = (m) => { m.stub.__beginRender(PAGE); return m.mod.ProductsPage({}); };
const productsOf = (m) => m.ctx().data.products || [];
const lastSaved = (m) => (m.saveCalls.length ? m.saveCalls[m.saveCalls.length - 1] : null);

const bundlePath = await buildPages(['Products']);
const mount = async () => {
  const m = await mountAppProvider({ bundlePath, initialData: initialData() });
  await m.settle(60);
  return m;
};

console.log('\n=== المجهول مش صفر: شاشة الأصناف ===\n');

await test('عرض سعر البيع: صنف سعره NULL بيقول «غير معروف»، مش 0', async () => {
  const m = await mount();
  const cell = nodes(render(m)).find((n) => n.props && n.props.className === 'p-4 text-xs text-slate-500');
  assert.ok(cell, 'مفيش خانة سعر البيع في القايمة');
  assert.equal(textOf(cell).trim(), 'غير معروف', 'خانة السعر بتقول: ' + JSON.stringify(textOf(cell)));
});

await test('ضابط: صنف سعره 0 صريح بيتعرض 0 (الصفر الحقيقي ما اتغيّرش)', async () => {
  const data = initialData();
  data.products = [{ ...unknownPriceProduct, id: 'p2', salePrice: 0 }];
  const m = await mountAppProvider({ bundlePath, initialData: data });
  await m.settle(60);
  const cell = nodes(render(m)).find((n) => n.props && n.props.className === 'p-4 text-xs text-slate-500');
  assert.ok(cell, 'مفيش خانة سعر البيع');
  assert.equal(textOf(cell).trim(), '0', 'الصفر الصريح اتلغى: ' + JSON.stringify(textOf(cell)));
});

await test('تعديل الاسم على صنف سعره مجهول: الاسم بيتغيّر والسعرين بيفضلوا NULL (مش صفر)', async () => {
  const m = await mount();
  // ضغطة «تعديل» على السطر — الزرار اللي جوه الخانة الأخيرة (hover:bg-slate-100)
  const editBtn = nodes(render(m)).find((n) => n.props && typeof n.props.onClick === 'function'
    && String(n.props.className || '').includes('hover:bg-slate-100'));
  assert.ok(editBtn, 'مفيش زرار تعديل في السطر');
  editBtn.props.onClick({ preventDefault() {}, stopPropagation() {} });

  const nameInput = nodes(render(m)).find((n) => n.props && n.props.placeholder === 'اسم الصنف');
  assert.ok(nameInput, 'مفيش خانة اسم الصنف في الفورم');
  nameInput.props.onChange({ target: { value: 'سماد سائل' } });

  const form = nodes(render(m)).find((n) => n.props && typeof n.props.onSubmit === 'function');
  assert.ok(form, 'مفيش فورم');
  await form.props.onSubmit({ preventDefault() {} });
  await m.settle(80);

  const saved = productsOf(m).find((p) => p.id === 'p1');
  assert.ok(saved, 'الصنف اختفى من الحالة');
  assert.equal(saved.name, 'سماد سائل', 'الاسم ما اتغيّرش — التعديل ما اتحفظش');
  assert.equal(saved.purchasePrice, null, 'سعر الشراء اتحوّل لـ' + JSON.stringify(saved.purchasePrice) + ' (المفروض يفضل مجهول)');
  assert.equal(saved.salePrice, null, 'سعر البيع اتحوّل لـ' + JSON.stringify(saved.salePrice) + ' (المفروض يفضل مجهول)');

  const payload = lastSaved(m);
  assert.ok(payload, 'مفيش حفظ اتبعت للمتجر');
  const sent = (payload.products || []).find((p) => p.id === 'p1');
  assert.equal(sent.purchasePrice, null, 'اللي اتبعت للمتجر سعر شراء ' + JSON.stringify(sent.purchasePrice));
  assert.equal(sent.salePrice, null, 'اللي اتبعت للمتجر سعر بيع ' + JSON.stringify(sent.salePrice));
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
