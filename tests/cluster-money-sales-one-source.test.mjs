/**
 * حارس عنقود الفلوس — إجمالي المبيعات: مصدر واحد (قرار المالك، ١٢ ديسمبر).
 *
 * العيب (المراجع العدائي): شاشة التقارير وشاشة الأرباح بيعرضوا **رقمين** لنفس الفترة، والملاحظة
 * المطبوعة بتقول «مستبعدة … مبالغها غير محسوبة» والرقم جواها محسوب.
 *  - `Reports.tsx` كان بيجمع بنفسه (`sumMoneyRows`) فبيشمل الفاتورة التالفة.
 *  - `Profits.tsx` كان بيمرّر `healthyInvoices` فبيستبعدها ⇒ 1,000.00 مقابل 1,500.00 لنفس الشهر.
 *
 * القرار: **الإيراد شامل** (البيع حصل ومبلغ الفاتورة التالفة مخزَّن ومقروء، والتلف في بنودها فبيأثر
 * على التكلفة والربح)، و`getProfitSummary` هي المصدر الواحد، ومعاها `damagedSales` و`damagedCount`
 * صريحين، والملاحظة تقول الحقيقة.
 *
 * السيناريو المقيس: فاتورة 1,000.00 سليمة + فاتورة 500.00 بنودها تالفة + فاتورة 700.00 سطرها «150-200».
 *
 * التشغيل: node tests/cluster-money-sales-one-source.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { collect, textOf } from './helpers/page-harness.mjs';

const ROOT = process.cwd();
const DAY = '2026-12-10';
let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const out = path.join(os.tmpdir(), `sales-one-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const acc = await import(out);

const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 50, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const customer = { id: 'c1', name: 'أحمد', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY };

const inv = (id, total, extra = {}) => ({
  id, number: 'INV-' + id, customerId: 'c1', customerName: 'أحمد', date: DAY,
  subtotal: total, discount: 0, total, paidAmount: 0, notes: '',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: total, total, costAtSale: 100 }],
  ...extra
});
function invoices() {
  const list = [inv('1', 1000), inv('2', 500, { dataDamaged: true }), inv('3', 700)];
  // التالت: سطر سعره نص غير مقروء ⇒ مبلغ غير مقروء ⇒ مستبعد من الإيراد والتكلفة الاتنين
  list[2].items = [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: '150-200', total: '150-200' }];
  return list;
}

console.log('\n=== عنقود الفلوس: إجمالي المبيعات من مصدر واحد ===\n');

test('getProfitSummary: الإيراد شامل التالف، والتالف مسمّى بحقوله', () => {
  const s = acc.getProfitSummary(invoices(), [], [product]);
  console.log(`      مبيعات ${s.sales} · تالف ${s.damagedCount} بمبلغ ${s.damagedSales} · تكلفة ${s.cost} · ربح ${s.netProfit} · مؤكد ${s.knownNetProfit}`);
  assert.equal(s.sales, 1500, 'إجمالي المبيعات');
  assert.equal(s.damagedCount, 1, 'عدّاد التالف');
  assert.equal(s.damagedSales, 500, 'مبلغ التالف');
  assert.equal(s.cost, 100, 'التكلفة: الفاتورة السليمة بس (التالفة تكلفتها غير معروفة)');
  // الربح المؤكد = إيراد السليمة 1,000 − تكلفتها 100 = 900؛ إيراد التالف 500 خارج المؤكد ومسمّى
  assert.equal(s.knownNetProfit, 900, 'الربح المؤكد');
  assert.equal(s.netProfitIncludingUnknown, 1400, 'الربح الإجمالي (إيراد شامل)');
});

test('شاشة الأرباح: كارت إجمالي المبيعات = 1,500.00 (زي التقارير)', async () => {
  const bundlePath = await buildPages(['Profits']);
  const h = await mountAppProvider({
    bundlePath,
    initialData: {
      customers: [customer], representatives: [], products: [product], invoices: invoices(), collections: [], returns: [],
      stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
      openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], trialStart: DAY,
      license: { activated: true, type: 'permanent', machineId: 'A' },
      settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '1234' }
    }
  });
  h.api.authVerifyProfitPassword = async (pw) => ({ success: true, valid: String(pw) === '1234', hasPassword: true });
  const { mod, stub } = h;
  let tree = (() => { stub.__beginRender('page:Profits'); return mod.ProfitsPage({}); })();
  const inp = collect(tree).find(n => n.props && n.props.placeholder === 'كلمة المرور');
  assert.ok(inp, 'الصفحة ما عرضتش قفل كلمة السر');
  inp.props.onChange({ target: { value: '1234' } });
  await h.settle(30);
  tree = (() => { stub.__beginRender('page:Profits'); return mod.ProfitsPage({}); })();
  const form = collect(tree).find(n => n.type === 'form');
  form.props.onSubmit({ preventDefault() {} });
  await h.settle(80);
  stub.__beginRender('page:Profits');
  const txt = textOf(mod.ProfitsPage({})).replace(/\s+/g, ' ');
  // الرقم اللي **بعد تسمية الكارت** مباشرة — مش أي 1,500 في الصفحة
  const afterLabel = txt.split('إجمالي المبيعات')[1] || '';
  const shown = (afterLabel.match(/[\d,]+\.\d{2}/) || [])[0] || '(مفيش رقم)';
  console.log(`      كارت إجمالي المبيعات: ${shown}`);
  assert.equal(shown.replace(/,/g, ''), '1500.00', 'كارت المبيعات مش 1,500.00');
});

test('شاشة التقارير: نفس الرقم، والملاحظة تقول «داخل إجمالي المبيعات» مش «مستبعدة»', async () => {
  const bundlePath = await buildPages(['Reports']);
  const h = await mountAppProvider({
    bundlePath,
    initialData: {
      customers: [customer], representatives: [], products: [product], invoices: invoices(), collections: [], returns: [],
      stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
      openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], trialStart: DAY,
      license: { activated: true, type: 'permanent', machineId: 'A' },
      settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }
    }
  });
  const { mod, stub } = h;
  stub.__beginRender('page:Reports');
  const txt = textOf(mod.ReportsPage({}));
  const flat = txt.replace(/\s+/g, ' ');
  const totalLine = flat.split('إجمالي المبيعات')[1] || '';
  console.log('      بعد «إجمالي المبيعات»: ' + totalLine.slice(0, 60));
  assert.match(totalLine.replace(/,/g, '').slice(0, 40), /1500\.00/, 'إجمالي التقارير مش 1,500.00');
  // الملاحظة بتتنفّذ على الورق/الإكسل (scope الـPDF) مش على الشاشة، فبتتقاس من نص المصدر:
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/Reports.tsx'), 'utf8');
  assert.ok(/داخل إجمالي المبيعات/.test(src), 'الملاحظة ما بتقولش إن الإيراد داخل الإجمالي');
  assert.ok(!/فاتورة مستبعدة من إجمالي المبيعات \(بنودها لا تُقرأ\)/.test(src), 'الملاحظة لسه بتقول «مستبعدة» والرقم جواها');
});

async function buildPages(names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-pages-'));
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
    ...names.map(f => `export { default as ${f}Page } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', f + '.tsx'))};`)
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

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
