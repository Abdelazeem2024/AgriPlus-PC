/**
 * حارس عنقود الفلوس — نموذج فاتورة الشراء ما يبدأش بصفر (M-73).
 *
 * العيب (تقرير ١٢ ديسمبر): «خانة التكلفة في النموذج بتبدأ بصفر، فالشراء ممكن يتحفظ بتكلفة صفر
 * بالغلط». والمتبقي: «الحفظ بقى يرفض الشراء لو التكلفة فاضية، لكن النموذج لسه بيبدأ بصفر،
 * فالتوحيد بين الإضافة والتعديل ما كملش».
 *
 * الحارس بيشغّل شاشة `StockReceipts` الحقيقية على الهارنس:
 *  - صنف سعر شرائه NULL (جديد) ⇒ الخانة فاضية ⇒ «إضافة» ترفض برسالة بتسمّي الصنف، وما فيش سطر.
 *  - الصفر اللي بيكتبه المحل بيده (0 صريح) يعدّي — الصفر المخزَّن الحقيقي ما اتمسحش.
 *
 * التشغيل: node tests/cluster-money-M73-receipt-blank-cost.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { collect, textOf, unlockProfitGate } from './helpers/page-harness.mjs';

const ROOT = process.cwd();
/**
 * حزمة الصفحة: نفس بناء `page-harness`، بس بديل `lucide-react` بيلم أسماء **كل** الصفحات
 * والمكوّنات — `StockReceipts` بتستدعي `OpeningInventoryModal` (lazy) اللي بيستورد أيقونات أكتر،
 * فبديل مبني على صفحة واحدة بس بيفشل البناء.
 */
async function buildStockReceiptsBundle() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm73-pages-'));
  const lucide = new Set();
  const scan = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { scan(full); continue; }
      if (!/\.tsx?$/.test(e.name)) continue;
      const src = fs.readFileSync(full, 'utf8');
      for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
        m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0]).filter(Boolean).forEach(n => lucide.add(n));
      }
    }
  };
  scan(path.join(ROOT, 'src', 'pages'));
  scan(path.join(ROOT, 'src', 'components'));
  const lucideStub = path.join(dir, 'lucide-stub.js');
  fs.writeFileSync(lucideStub, [...lucide].map(n => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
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
    `export { default as StockReceiptsPage } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'StockReceipts.tsx'))};`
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

const DAY = '2026-12-09';
let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const rep = { id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active' };
const productNoPrice = {
  id: 'p1', name: 'مبيد جديد', tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'عبوة', purchasePrice: null, salePrice: 150, minStock: 0, currentStock: 0, category: 'insecticide',
  notes: '', createdAt: DAY, updatedAt: DAY
};
const initialData = {
  customers: [], representatives: [rep], products: [productNoPrice], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], trialStart: DAY,
  settings: { openingCostSelfEntryAckAt: '2026-12-09', name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: 'shop-pass-1', hasProfitPassword: true },
  license: { activated: false, type: 'trial', machineId: '' }
};

const bundlePath = await buildStockReceiptsBundle();
const PAGE = 'page:StockReceipts';

async function openForm() {
  const m = await mountAppProvider({ bundlePath, initialData });
  const render = () => { m.stub.__beginRender(PAGE); return m.mod.StockReceiptsPage({}); };
  await unlockProfitGate(render, m.settle);
  let tree = render();
  // زرار «فاتورة شراء جديدة»
  const newBtn = collect(tree).find(n => n.type === 'button' && typeof n.props.onClick === 'function'
    && textOf(n).includes('فاتورة شراء جديدة'));
  assert.ok(newBtn, 'زرار فاتورة شراء جديدة مش موجود');
  newBtn.props.onClick();
  await m.settle(20);
  tree = render();
  // اختيار المندوب والصنف من القوائم الحقيقية
  const selects = collect(tree).filter(n => n.props && typeof n.props.onPick === 'function');
  assert.equal(selects.length, 2, 'قوائم الاختيار (مندوب/صنف) مش موجودة');
  selects[0].props.onPick('r1');
  selects[1].props.onPick('p1', productNoPrice.name);
  await m.settle(20);
  tree = render();
  const findAdd = (t) => collect(t).find(n => n.type === 'button' && typeof n.props.onClick === 'function'
    && textOf(n).includes('إضافة'));
  const findCost = (t) => collect(t).find(n => n.props && n.props.fieldLabel === 'سعر شراء العبوة' && typeof n.props.onChange === 'function');
  assert.ok(findAdd(tree), 'زرار إضافة السطر مش موجود');
  assert.ok(findCost(tree), 'خانة سعر الشراء مش موجودة');
  return {
    m,
    render,
    // كل ضغطة بتاخد عُقد الشجرة **بعد** آخر رسم — الكلوزر بيتقفل على حالة الرسم اللي اتولد فيه
    clickAdd() { const b = findAdd(render()); assert.ok(b, 'زرار إضافة السطر مش موجود'); b.props.onClick(); },
    typeCost(raw) {
      const f = findCost(render());
      assert.ok(f, 'خانة سعر الشراء مش موجودة');
      f.props.onRawText(raw);
      f.props.onChange(Number(raw));
    }
  };
}

console.log('\n=== عنقود الفلوس: نموذج فاتورة الشراء ما يبدأش بصفر (M-73) ===\n');

test('إضافة سطر والتكلفة فاضية ⇒ مرفوضة برسالة بتسمّي الصنف، وما فيش سطر', async () => {
  const { m, render, clickAdd } = await openForm();
  clickAdd();
  await m.settle(20);
  const txt = textOf(render());
  const alert = m.alerts.join(' | ');
  console.log(`      الرسالة: ${alert || '(مفيش)'}`);
  console.log(`      فيه جدول أصناف في الفاتورة؟ ${txt.includes('إجمالي الأصناف')} · الإجمالي المرسوم: ${(txt.match(/إجمالي الأصناف\s*([\d.,]+)/) || [])[1] || '—'}`);
  assert.ok(alert, 'مافيش رسالة رفض — السطر اتضاف بصامت');
  assert.match(alert, /مبيد جديد/, 'الرسالة مش بتسمّي الصنف: ' + alert);
  assert.match(alert, /الفراغ/, 'الرسالة مش بتقول إن الفراغ مش صفر: ' + alert);
  assert.ok(!txt.includes('إجمالي الأصناف'), 'السطر اتضاف بتكلفة صفر');
});

test('صفر مكتوب بيد المحل (0 صريح) يعدّي — الصفر المخزَّن الحقيقي ما اتمسحش', async () => {
  const { m, render, clickAdd, typeCost } = await openForm();
  typeCost('0');
  await m.settle(20);
  clickAdd();
  await m.settle(20);
  const txt = textOf(render());
  console.log(`      الرسالة: ${m.alerts.join(' | ') || '(مفيش)'} · فيه سطر؟ ${txt.includes('إجمالي الأصناف')}`);
  assert.equal(m.alerts.length, 0, 'رفض صفراً مكتوباً بيد المحل: ' + m.alerts.join(' | '));
  assert.ok(txt.includes('إجمالي الأصناف'), 'السطر ما اتضافش');
});

test('ضابط: تكلفة 100 عادية تعدّي والإجمالي 1×100 = 100.00', async () => {
  const { m, render, clickAdd, typeCost } = await openForm();
  typeCost('100');
  await m.settle(20);
  clickAdd();
  await m.settle(20);
  const txt = textOf(render());
  assert.equal(m.alerts.length, 0, 'رفض تكلفة سليمة: ' + m.alerts.join(' | '));
  assert.match(txt.replace(/,/g, ''), /100\.00/, 'الإجمالي مش 100.00');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
