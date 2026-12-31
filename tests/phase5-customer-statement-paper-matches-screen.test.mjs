/**
 * حارس رسم حقيقي لكشف العميل: **الشاشة ⇒ خيارات الطباعة ⇒ الورق**، والأرقام المتوقّعة من البيانات.
 * نفس نمط `phase5-rep-statement-paper-matches-screen`.
 *
 * بيسأل سؤال المالك: **هل فيه رقم بيطبع كأنه محسوم وهو فيه مستند مجهول؟**
 * نوع الحارس: بيشغّل المنتج (الصفحة + باني الورق). حد القياس: بديل React مصغّر — النص المرسوم،
 * مش البكسلات، ومفيش PDF فعلي.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cust-paper-'));
const REACT_STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');
const w = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p; };
const routerStub = w('router.js', 'export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({ id: "cust-1" });\nexport const useLocation = () => ({ pathname: "/", search: "" });\n');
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

const data = {
  settings: { name: 'محل الأخوة', phone: '', address: '', logo: '', currency: 'ج.م' },
  customers: [{ id: 'cust-1', name: 'أحمد السيد', phone: '0100', openingBalance: 0 }],
  invoices: [
    { id: 'inv-1111aaaa', number: 'INV-001', date: '2026-12-01', customerId: 'cust-1', total: 1000, items: [{ productId: 'p-1', productName: 'سيفين', quantity: 2, unitPrice: 500 }] },
    { id: 'inv-2222bbbb', number: 'INV-002', date: '2026-12-04', customerId: 'cust-1', total: 'غير مقروء', items: [{ productId: 'p-1', productName: 'سيفين', quantity: 3, unitPrice: 'غير مقروء' }] }
  ],
  collections: [{ id: 'col-3333cccc', date: '2026-12-06', customerId: 'cust-1', amount: 200, notes: 'تحصيل نقدي' }],
  returns: [], representatives: [], products: [{ id: 'p-1', name: 'سيفين', purchasePrice: 500, salePrice: 500 }],
  stockReceipts: [], representativeReturns: [], payments: [], openingInventoryDocs: []
};
globalThis.__DATA = data;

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

const tree = P.CustomerStatement();
const nodes = collect(tree);
const screenText = textOf(tree);
const unreadable = P.collectCustomerUnreadableAmounts(data.customers[0], data);
const printBtn = nodes.find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).includes('طباعة'));
assert.ok(printBtn, 'مفيش زر طباعة في كشف العميل');
printBtn.props.onClick();
await new Promise((r) => setImmediate(r)); // useWriteForm: الضغطة بتتنفذ في microtask (منع الضغط المتكرر)
const opts = globalThis.__PRINT_OPTS;
assert.ok(opts, 'زر الطباعة ما بعتش خيارات');
const paperHtml = await PAPER.buildReportHtml(opts, false);
const paperText = stripTags(paperHtml);
const bs = opts.balanceSummary;
const fmt = (n) => P.formatCurrency(n);

console.log('\nكشف العميل: الشاشة ⇒ الورق');
console.log('   مستندات غير مقروءة:', unreadable.total, '| صفوف الورق:', opts.rows.length);
console.log('   مدين', fmt(bs.totalDebit), '| دائن', fmt(bs.totalCredit), '| المتبقي على الورق:', bs.remaining, '| التسمية:', bs.remainingLabel || 'الرصيد الحالي');

test('١) صفوف الورق = صفوف الشاشة (٣: فاتورتين + تحصيل)', () => {
  assert.equal(opts.rows.length, 3, 'صفوف الورق ' + opts.rows.length);
});

test('٢) كل مستند على الشاشة موجود على الورق', () => {
  for (const ref of ['INV-001', 'INV-002']) assert.ok(paperText.includes(ref), 'الفاتورة ' + ref + ' مش على الورق');
  assert.ok(screenText.includes('INV-001') || screenText.includes('1000'), 'الشاشة مش عارضة الفواتير');
});

test('٣) مجاميع الشاشة = الورق، والأرقام المتوقّعة من البيانات (١٬٠٠٠ مدين · ٢٠٠ دائن)', () => {
  assert.equal(bs.totalDebit, 1000, 'إجمالي المدين اتغيّر: ' + bs.totalDebit);
  assert.equal(bs.totalCredit, 200, 'إجمالي الدائن اتغيّر: ' + bs.totalCredit);
  assert.ok(paperText.includes('1,000.00'), 'الورق مش بيعرض 1,000.00');
  assert.ok(paperText.includes('200.00'), 'الورق مش بيعرض 200.00');
});

test('٤) قرار ١١ ديسمبر: ورق العميل قاطع — مع مستند مجهول «غير معروف»، ممنوع رقم جزئي', () => {
  assert.ok(unreadable.total > 0, 'الحالة المفترضة فيها مستند مجهول');
  assert.ok(paperText.includes('مش محسوم'), 'الورق مش بيطبع «مش محسوم»');
  assert.ok(paperText.includes('المتبقي المعروف'), 'الورق مش بيسمّي الخانة «المتبقي المعروف»');
  assert.ok(!paperText.includes('الرصيد الحالي'), 'الورق بيقول «الرصيد الحالي» ومعاه مستند مجهول');
  assert.equal(String(bs.remaining), 'غير معروف',
    'ورق العميل بيطبع رقماً جزئياً (' + JSON.stringify(bs.remaining) + ') ومعه مستند مجهول — لازم «غير معروف»');
  assert.ok(paperText.includes('غير معروف'), 'الورق مش بيطبع «غير معروف»');
});

test('٥) الفرق المقيس عن كشف المندوب: العميل بيطبع الرقم، المندوب بيطبع «غير معروف»', () => {
  // مسجّل هنا كنص مقيس، مش كحكم: نفس الحالة، سلوكين.
  const printsNumber = typeof bs.remaining === 'number';
  console.log('   كشف العميل: remaining =', JSON.stringify(bs.remaining), '(', typeof bs.remaining, ') — كشف المندوب بيطبع «غير معروف» في نفس الحالة');
  assert.ok(printsNumber || bs.remaining === 'غير معروف', 'القيمة ' + JSON.stringify(bs.remaining) + ' مش رقم ولا «غير معروف»');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
