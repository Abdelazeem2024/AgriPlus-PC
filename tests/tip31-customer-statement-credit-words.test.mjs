/**
 * حارس: العميل اللي له رصيد عند المحل. الكشف كان بيطبع «-30.00» عريانة تحت عنوان
 * «إجمالي المديونية على العميل» — العميل بيقرا رقم سالب تحت عنوان بيقول إنه هو المدين.
 * الشرط: الرصيد السالب يتسمّى بكلام («رصيد دائن للعميل») والرقم يطبع مطلق، على الشاشة وعلى الورق.
 *
 * نوع الحارس: بيشغّل المنتج (صفحة كشف العميل الحقيقية + باني الورق الحقيقي).
 * حد القياس: بديل React مصغّر (النص المرسوم، مش البكسلات)، ومفيش PDF فعلي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = (n, f) => { try { f(); console.log('  ✓', n); passed++; } catch (e) { console.log('  ✗', n); console.log('     ', e && e.message ? e.message : e); failed++; } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cust-credit-'));
const REACT_STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');
const w = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p; };
const routerStub = w('router.js', 'export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({ id: globalThis.__CUST_ID || "cust-1" });\nexport const useLocation = () => ({ pathname: "/", search: "" });\n');
const lucideStub = w('lucide.js', 'const C = () => null;\nexport const ArrowRight = C, Printer = C, FileDown = C;\nexport default {};\n');
const jsxStub = w('jsx.js', 'export const Fragment = Symbol("Fragment");\nexport function jsx(type, props) { return { type, props: props || {} }; }\nexport const jsxs = jsx;\nexport const jsxDEV = jsx;\n');
const appStub = w('app.js', 'export const useApp = () => ({ data: globalThis.__DATA, resolveMoneyMark: () => {} });\nexport default {};\n');
const moneyMarkStub = w('mm.js', 'export const moneyMarkNodes = () => null;\n');
const pdfStub = w('pdf.js', 'globalThis.__PRINT_OPTS = null;\nexport function printRtlReport(opts) { globalThis.__PRINT_OPTS = opts; return Promise.resolve(); }\nexport function exportReportPdf(opts) { globalThis.__PRINT_OPTS = opts; return Promise.resolve({ success: true }); }\nexport function shareReportPdfWhatsapp(opts) { globalThis.__PRINT_OPTS = opts; return Promise.resolve({ success: true }); }\n');
const entry = w('entry.js', `export { default as CustomerStatement } from ${JSON.stringify(path.join(ROOT, 'src/pages/CustomerStatement.tsx'))};\nexport { formatCurrency } from ${JSON.stringify(path.join(ROOT, 'src/lib/utils.ts'))};\nexport { collectCustomerUnreadableAmounts } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`);
const pageBundle = path.join(dir, 'page.cjs');
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: pageBundle, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: REACT_STUB, external: true }));
    b.onResolve({ filter: /^react-dom/ }, () => ({ path: REACT_STUB, external: true }));
    b.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: routerStub }));
    b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucideStub }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsxStub }));
    b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsxStub }));
    b.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: appStub }));
    b.onResolve({ filter: /components\/MoneyMarkList$/ }, () => ({ path: moneyMarkStub }));
    b.onResolve({ filter: /lib\/pdf$/ }, () => ({ path: pdfStub }));
  } }]
});
const P = require(pageBundle);

const paperBundle = path.join(dir, 'paper.mjs');
await esbuild.build({
  stdin: { contents: `export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: paperBundle, logLevel: 'silent',
  plugins: [{ name: 'ttf', setup(b) { b.onLoad({ filter: /\.(ttf|otf|woff2?)$/ }, () => ({ contents: 'export default ""', loader: 'js' })); } }]
});
const PAPER = await import(pathToFileURL(paperBundle).href);

const baseSettings = { name: 'محل الأخوة', phone: '', address: '', logo: '', currency: 'ج.م' };
const products = [{ id: 'p-1', name: 'سيفين', purchasePrice: 200, salePrice: 200 }];

// حالة الرصيد الدائن: فاتورة 200 وتحصيل 230 ⇒ العميل له 30 عند المحل.
const creditData = {
  settings: baseSettings,
  customers: [{ id: 'cust-1', name: 'أحمد السيد', phone: '0100', openingBalance: 0 }],
  invoices: [{ id: 'inv-aaaa1111', number: 'INV-001', date: '2026-12-01', customerId: 'cust-1', total: 200, items: [{ productId: 'p-1', productName: 'سيفين', quantity: 1, unitPrice: 200 }] }],
  collections: [{ id: 'col-bbbb2222', date: '2026-12-06', customerId: 'cust-1', amount: 230, notes: 'تحصيل نقدي' }],
  returns: [], representatives: [], products, stockReceipts: [], representativeReturns: [], payments: [], openingInventoryDocs: []
};
// ضابط موجب: نفس الشكل برصيد على العميل — الكلام القديم لازم يفضل زي ما هو.
const debitData = {
  ...creditData,
  customers: [{ id: 'cust-1', name: 'أحمد السيد', phone: '0100', openingBalance: 0 }],
  invoices: [{ id: 'inv-aaaa1111', number: 'INV-001', date: '2026-12-01', customerId: 'cust-1', total: 700, items: [{ productId: 'p-1', productName: 'سيفين', quantity: 1, unitPrice: 700 }] }],
  collections: [{ id: 'col-bbbb2222', date: '2026-12-06', customerId: 'cust-1', amount: 200, notes: 'تحصيل نقدي' }]
};

const collect = (node, out = []) => {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => collect(n, out)); return out; }
  out.push(node);
  if (node.props && node.props.children !== undefined) collect(node.props.children, out);
  if (node.children) collect(node.children, out);
  return out;
};
const textOf = (node) => {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  const fromProps = node.props && node.props.children !== undefined ? textOf(node.props.children) : '';
  return fromProps || (node.children ? textOf(node.children) : '');
};
const stripTags = (h) => h.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

const render = async (data) => {
  globalThis.__DATA = data;
  globalThis.__CUST_ID = 'cust-1';
  const tree = P.CustomerStatement();
  const nodes = collect(tree);
  const btn = nodes.find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).includes('طباعة'));
  assert.ok(btn, 'مفيش زر طباعة في كشف العميل');
  globalThis.__PRINT_OPTS = null;
  btn.props.onClick();
  await new Promise((r) => setImmediate(r)); // useWriteForm microtask
  const opts = globalThis.__PRINT_OPTS;
  assert.ok(opts, 'زر الطباعة ما بعتش خيارات');
  const paperText = stripTags(await PAPER.buildReportHtml(opts, false));
  return { screenText: textOf(tree), opts, paperText };
};

const credit = await render(creditData);
const debit = await render(debitData);

console.log('\nكشف العميل — الرصيد الدائن');
console.log('   المتبقي على الورق:', JSON.stringify(credit.opts.balanceSummary.remaining), '| التسمية:', credit.opts.balanceSummary.remainingLabel || '(افتراضي)', '| العنوان:', credit.opts.balanceSummary.label);

test('١) الحالة المفترضة رصيد دائن ٣٠ فعلاً (مش صفر ولا موجب)', () => {
  assert.ok(credit.opts.balanceSummary, 'مفيش ملخص رصيد على الورق');
  assert.equal(credit.opts.balanceSummary.remaining, 30, 'المتبقي على الورق ' + JSON.stringify(credit.opts.balanceSummary.remaining));
});

test('٢) الورق بيسمّي الرصيد الدائن بكلام — «رصيد دائن للعميل»', () => {
  assert.ok(credit.paperText.includes('رصيد دائن للعميل'), 'الورق مش بيقول «رصيد دائن للعميل» — نص الورق: ' + credit.paperText.slice(-300));
  assert.equal(credit.opts.balanceSummary.remainingLabel, 'رصيد دائن للعميل');
});

test('٣) الورق ما بيطبعش رقم سالب عريان (لا -30.00 ولا −30.00)', () => {
  assert.ok(!credit.paperText.includes('-30.00'), 'الورق بيطبع -30.00 سالبة');
  assert.ok(!credit.paperText.includes('−30.00'), 'الورق بيطبع −30.00 سالبة');
  assert.ok(credit.paperText.includes('30.00'), 'الورق مش بيطبع 30.00 مطلقة');
});

test('٤) عنوان الورق ما بيقولش «مديونية على العميل» والرصيد له', () => {
  assert.ok(!credit.paperText.includes('إجمالي المديونية على العميل'), 'العنوان بيقول مديونية والرصيد دائن للعميل');
  assert.ok(credit.opts.balanceSummary.label.includes('رصيد دائن للعميل'), 'عنوان الملخص: ' + credit.opts.balanceSummary.label);
});

test('٥) الشاشة بتقول نفس الكلام — «رصيد دائن للعميل» و30.00', () => {
  assert.ok(credit.screenText.includes('رصيد دائن للعميل'), 'الشاشة مش بتسمّي الرصيد الدائن');
  assert.ok(credit.screenText.includes('30.00'), 'الشاشة مش بتعرض 30.00');
  assert.ok(!credit.screenText.includes('-30.00') && !credit.screenText.includes('−30.00'), 'الشاشة بتعرض رقم سالب');
});

test('٦) ضابط: رصيد على العميل ٥٠٠ — الكلام القديم ما اتغيّرش', () => {
  assert.equal(debit.opts.balanceSummary.remaining, 500, 'المتبقي ' + JSON.stringify(debit.opts.balanceSummary.remaining));
  assert.ok(debit.opts.balanceSummary.label.includes('إجمالي المديونية على العميل'), 'عنوان الضابط: ' + debit.opts.balanceSummary.label);
  assert.ok(!debit.opts.balanceSummary.remainingLabel, 'الضابط أخد تسمية الرصيد الدائن');
  assert.ok(debit.paperText.includes('500.00'), 'الورق مش بيعرض 500.00');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
