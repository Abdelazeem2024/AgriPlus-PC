/**
 * حارس رسم حقيقي لكشف المندوب: **الشاشة ⇒ خيارات الطباعة الحقيقية ⇒ الورق الحقيقي**.
 *
 * الفرق عن الحارس القديم (`tip31-statement-paper-verdict`): هناك الورق بيتبني بخيارات
 * مكتوبة بإيد في الاختبار، والحكم على الصفحة بيتقاس بـregex على نص `RepresentativeStatement.tsx`.
 * هنا بنشغّل الصفحة نفسها (بديل React المصغّر)، بنقرا اللي على الشاشة، وبنضغط زر «طباعة»
 * الحقيقي فبيمسك خيارات الورق اللي الصفحة بتبعتها، وبعدها بنولّد الورق بـ`buildReportHtml`
 * الحقيقي ونقارن النصين.
 *
 * نوع الحارس: **بيشغّل المنتج** (الصفحة + باني الورق)، مش بيقرا المصدر.
 * حد القياس: بديل React مصغّر (مفيش DOM ولا تخطيط)، فالمقيس **النص المرسوم** مش البكسلات،
 * ومفيش PDF فعلي. المقاس (A4/٨٠مم) بيتقاس من `pageMicrons` و`@page` الحقيقيين، مش من ورق مطبوع.
 *
 * التشغيل: node tests/phase5-rep-statement-paper-matches-screen.test.mjs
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
// ١٧ ديسمبر (حارس no-silent-pass): الغلاف async — استدعاء callback async جوه try متزامن
// كان بيبلع أي فشل بعد أول await.
const queue = [];
const test = (name, fn) => { queue.push([name, fn]); };
async function runQueue() {
  for (const [name, fn] of queue) {
    try { await fn(); console.log('  ✓', name); passed++; }
    catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
  }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rep-paper-'));

/* ── ١) حزمة الصفحة: الصفحة الحقيقية + بدائل للخارج (React، الراوتر، الأيقونات، الستور، الورق) ── */
const REACT_STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');
const routerStub = path.join(dir, 'router.js');
fs.writeFileSync(routerStub, [
  'export const Link = () => null;',
  'export const NavLink = () => null;',
  'export const useNavigate = () => () => {};',
  "export const useParams = () => ({ id: 'rep-1' });",
  "export const useLocation = () => ({ pathname: '/', search: '' });"
].join('\n'));
const lucideStub = path.join(dir, 'lucide.js');
fs.writeFileSync(lucideStub, 'const C = () => null;\nexport const ArrowRight = C, FileText = C, Printer = C, FileDown = C;\nexport default {};\n');
const jsxStub = path.join(dir, 'jsx.js');
fs.writeFileSync(jsxStub, [
  'export const Fragment = Symbol("Fragment");',
  'export function jsx(type, props) { return { type, props: props || {} }; }',
  'export const jsxs = jsx;',
  'export const jsxDEV = jsx;'
].join('\n'));
const appStub = path.join(dir, 'app.js');
fs.writeFileSync(appStub, 'export const useApp = () => ({ data: globalThis.__DATA });\nexport default {};\n');
const pdfStub = path.join(dir, 'pdf.js');
fs.writeFileSync(pdfStub, [
  'globalThis.__PRINT_OPTS = null;',
  'export function printRtlReport(opts) { globalThis.__PRINT_OPTS = opts; return Promise.resolve(); }',
  'export function exportReportPdf(opts) { globalThis.__PRINT_OPTS = opts; return Promise.resolve({ success: true }); }',
  'export function shareReportPdfWhatsapp(opts) { globalThis.__PRINT_OPTS = opts; return Promise.resolve({ success: true }); }',
  'export function buildReportHtml() { return Promise.resolve(""); }'
].join('\n'));

const pageEntry = path.join(dir, 'page-entry.js');
fs.writeFileSync(pageEntry, `export { default as RepStatement } from ${JSON.stringify(path.join(ROOT, 'src/pages/RepresentativeStatement.tsx'))};\nexport { buildRepresentativeStatement } from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};\nexport { formatCurrency } from ${JSON.stringify(path.join(ROOT, 'src/lib/utils.ts'))};`);
const pageBundle = path.join(dir, 'page.cjs');
await esbuild.build({
  entryPoints: [pageEntry], bundle: true, format: 'cjs', platform: 'node', outfile: pageBundle, jsx: 'automatic', logLevel: 'silent',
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
    b.onResolve({ filter: /lib\/pdf$/ }, () => ({ path: pdfStub }));
  } }]
});
const P = require(pageBundle);

/* ── ٢) حزمة الورق الحقيقي ── */
const paperBundle = path.join(dir, 'paper.mjs');
await esbuild.build({
  stdin: { contents: `export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};\nexport * from ${JSON.stringify(path.join(ROOT, 'src/lib/invoicePrint.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: paperBundle, logLevel: 'silent',
  plugins: [{ name: 'ttf', setup(b) { b.onLoad({ filter: /\.(ttf|otf|woff2?)$/ }, () => ({ contents: 'export default ""', loader: 'js' })); } }]
});
const PAPER = await import(pathToFileURL(paperBundle).href);

/* ── ٣) بيانات المحل: استلام معلوم + دفعة + استلام بتكلفة مجهولة ── */
const data = {
  settings: { name: 'محل الأخوة', phone: '0100 123 4567', address: 'القاهرة', logo: '', currency: 'ج.م' },
  representatives: [{ id: 'rep-1', name: 'محمود عبد الله', phone: '0111 222 3333', region: 'الجيزة' }],
  products: [
    { id: 'p-1', name: 'سيفين 50%', purchasePrice: 500, currentStock: 10 },
    { id: 'p-2', name: 'أوكسي كلور', purchasePrice: 300, currentStock: 5 }
  ],
  stockReceipts: [
    { id: 'rec-aaaa1111', date: '2026-12-01', representativeId: 'rep-1', items: [{ productId: 'p-1', productName: 'سيفين 50%', quantity: 2, unitCost: 500 }], notes: '' },
    { id: 'rec-bbbb2222', date: '2026-12-03', representativeId: 'rep-1', items: [{ productId: 'p-2', productName: 'أوكسي كلور', quantity: 4, unitCost: null, costUnknown: true }], notes: '' }
  ],
  representativeReturns: [],
  payments: [{ id: 'pay-cccc3333', date: '2026-12-05', representativeId: 'rep-1', amount: 200, notes: 'دفعة نقدية' }],
  customers: [], invoices: [], returns: [], collections: [], openingInventoryDocs: []
};
globalThis.__DATA = data;

/* ── ٤) نصوص الشاشة والورق ── */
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
const stripTags = (html) => html
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/\s+/g, ' ').trim();

const tree = P.RepStatement();
const nodes = collect(tree);
const screenText = textOf(tree);
const statement = P.buildRepresentativeStatement(data.representatives[0], data, '', '');

const printBtn = nodes.find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).includes('طباعة'));
assert.ok(printBtn, 'مفيش زر طباعة في الصفحة');
printBtn.props.onClick();
await new Promise((r) => setImmediate(r)); // useWriteForm: الضغطة بتتنفذ في microtask (منع الضغط المتكرر)
const opts = globalThis.__PRINT_OPTS;
assert.ok(opts, 'زر الطباعة ما بعتش خيارات للورق');
const paperHtml = await PAPER.buildReportHtml(opts, false);
const paperText = stripTags(paperHtml);

const fmt = (n) => P.formatCurrency(n);
const screenNumbers = (screenText.match(/[\d٬,]+\.\d{2}\s*[^\s]*/g) || []).map((s) => s.trim());

console.log('\nكشف المندوب: الشاشة ⇒ الورق');
console.log('   سطور الكشف:', statement.rows.length, '| مستندات مجهولة:', statement.unknownRows);
console.log('   مدين', fmt(statement.totalDebit), '| دائن', fmt(statement.totalCredit), '| متبقي', statement.unknownRows > 0 ? statement.remainingText : fmt(statement.balance));
console.log('   خيارات الورق: صفوف', opts.rows.length, '| scopeNote:', opts.balanceSummary.scopeNote ? 'موجود' : 'مفيش', '| remainingLabel:', opts.balanceSummary.remainingLabel || '—');

test('١) عدد صفوف الورق = عدد صفوف الشاشة', () => {
  assert.equal(opts.rows.length, statement.rows.length, `الورق ${opts.rows.length} سطر والشاشة ${statement.rows.length}`);
  // B4/P1: سطر تعريف (فاتورة/عميل) داخل thead بيتكرر كل صفحة ⇒ +2 (تعريف + عناوين أعمدة)
  assert.equal((paperHtml.match(/<tr/g) || []).length, statement.rows.length + 2, 'صفوف الجدول في الورق مش مطابقة');
  assert.match(paperHtml, /<thead><tr class="identity-row">/);
});

test('٢) كل صف على الشاشة موجود على الورق بمرجعه', () => {
  for (const r of statement.rows) {
    assert.ok(screenText.includes(r.ref), `المرجع ${r.ref} مش على الشاشة`);
    assert.ok(paperText.includes(r.ref), `المرجع ${r.ref} مش على الورق`);
  }
});

test('٣) مجاميع الشاشة = مجاميع الورق (مدين/دائن)', () => {
  assert.ok(screenText.includes(fmt(statement.totalDebit)), 'إجمالي المدين مش على الشاشة');
  assert.ok(paperText.includes(fmt(statement.totalDebit)), `إجمالي المدين ${fmt(statement.totalDebit)} مش على الورق`);
  assert.ok(paperText.includes(fmt(statement.totalCredit)), `إجمالي الدائن ${fmt(statement.totalCredit)} مش على الورق`);
});

test('٤) الرصيد المجهول: «غير معروف» على الشاشة، والحكم والخانة على الورق', () => {
  assert.ok(statement.unknownRows > 0, 'الحالة المفترضة فيها مستند مجهول');
  assert.ok(screenText.includes('غير معروف'), 'الشاشة مش بتقول «غير معروف»');
  assert.ok(paperText.includes('مش محسوم'), 'الورق مش بيطبع «مش محسوم»');
  assert.ok(paperText.includes('المتبقي المعروف'), 'الورق مش بيسمّي الخانة «المتبقي المعروف»');
  assert.ok(paperText.includes(`فيه ${statement.unknownRows} مستند`), 'عدد المستندات المجهولة مش على الورق');
  assert.ok(!new RegExp(`المتبقي[^<]{0,40}${fmt(statement.balance)}`).test(paperText), 'الورق بيطبع رصيداً جزئياً كأنه محسوم');
});

test('٦) الأرقام المتوقّعة من البيانات (مش من نفس الدالة): مدين ١٬٠٠٠ ودائن ٢٠٠ على الشاشة والورق', () => {
  // استلام ٢ × ٥٠٠ = ١٬٠٠٠ مدين · دفعة ٢٠٠ دائن · والاستلام المجهول ما بيتحسبش.
  assert.equal(statement.totalDebit, 1000, 'إجمالي المدين اتغيّر عن البيانات: ' + statement.totalDebit);
  assert.equal(statement.totalCredit, 200, 'إجمالي الدائن اتغيّر عن البيانات: ' + statement.totalCredit);
  assert.ok(screenText.includes('1,000.00'), 'الشاشة مش بتعرض 1,000.00');
  assert.ok(paperText.includes('1,000.00'), 'الورق مش بيعرض 1,000.00');
  assert.ok(paperText.includes('200.00'), 'الورق مش بيعرض 200.00');
});

test('٧) كونترول سالب: الحكم والخانة بييجوا من اللي الصفحة بعتته مش من راسم الورق', async () => {
  // لو الورق بيطبع «مش محسوم» من نفسه، التأكيد اللي فوق بيعدّي على صفحة ساكتة. هنا بنشيل
  // scopeNote/remainingLabel من نفس الخيارات اللي الصفحة بعتتها: النص لازم يختفي.
  const stripped = { ...opts, balanceSummary: { ...opts.balanceSummary } };
  delete stripped.balanceSummary.scopeNote;
  delete stripped.balanceSummary.remainingLabel;
  const bareHtml = await PAPER.buildReportHtml(stripped, false);
  const bareText = stripTags(bareHtml);
  console.log('       القياس: بلا scopeNote الورق فيه «مش محسوم» = ' + (bareText.includes('مش محسوم') ? 1 : 0)
    + ' (المطلوب 0) · «المتبقي المعروف» = ' + (bareText.includes('المتبقي المعروف') ? 1 : 0) + ' (المطلوب 0)');
  // البحث عن **بلوك الحكم** نفسه (class) مش عن الكلمة: كلمة «مش محسوم» بتظهر كمان في ملاحظة
  // صف تحصيل جوه البيانات، فالبحث النصّي العام كان بيقول «الورق بيخترع حكم» وهو مابيعملش كده.
  // البحث عن **عنصر** البلوك في الجسم (`<div class="balance-scope-note">`) مش عن اسم الكلاس:
  // الاسم موجود في الـCSS حتى لو الورق ما طبعش الحكم، فالبحث النصّي العام كان بيقول «بيخترع حكم» غلط.
  assert.ok(!bareHtml.includes('<div class="balance-scope-note">'), 'الورق بيطبع بلوك الحكم من نفسه — تأكيد التمريرة بيعدّي على صفحة ساكتة');
  assert.ok(bareHtml.includes('balance-item-value'), 'الورق مطلعش كارت الرصيد أصلاً — القياس مش بيقيس الحكم');
  assert.ok(!bareText.includes('المتبقي المعروف'), 'الورق بيسمّي الخانة من نفسه');
  assert.ok(paperText.includes('مش محسوم') && paperText.includes('المتبقي المعروف'), 'الخيارات الحقيقية مش شايلة الحكم');
});

test('٥) المقاس الفعلي: A4 و٨٠ مم من `pageMicrons` و`@page`', () => {
  const a4 = PAPER.pageMicrons(PAPER.INVOICE_PAGE_SPECS.A4);
  const thermalKey = Object.keys(PAPER.INVOICE_PAGE_SPECS).find((k) => PAPER.INVOICE_PAGE_SPECS[k].thermal);
  assert.ok(a4.widthMicrons === 210000 && a4.heightMicrons === 297000, `A4=${JSON.stringify(a4)}`);
  assert.ok(/@page\s*\{[^}]*size:\s*A4/.test(paperHtml), 'الورق مالوش @page A4');
  if (thermalKey) {
    const spec = PAPER.INVOICE_PAGE_SPECS[thermalKey];
    const t = PAPER.pageMicrons(spec);
    console.log('   رول', spec.id, ':', t.widthMicrons, 'ميكرون عرض ×', t.heightMicrons, 'طول (محسوب)');
  }
  console.log('   A4:', a4.widthMicrons, 'ميكرون ×', a4.heightMicrons);
});

await runQueue();
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
