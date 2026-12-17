/**
 * AGP-055 (مقاس ١٥ ديسمبر) — بلوك «حساب العميل» على ورق الفاتورة: مكوناته تجمع للمتبقي المطبوع.
 *
 * العيب الموصوف في التقرير (PC-095 / R-087): `invoicePrint.ts:457-460` كان بيطبع المكوّنات
 * بفحص `total/amount` فقط وبلا سطر «كاش محتجز»، والمتبقي من `getCustomerBalance` اللي **بيجمعه**؛
 * فمرتجع ملغي عليه كاش ١٥٠ كان الورق يطبع مكونات تجمع ٦٠٠ ومتبقي ٧٥٠ بلا تفسير.
 *
 * الحارس بيمشي المسار الحقيقي: بيركّب صفحة «الفواتير»، بيدوس زر «طباعة الفاتورة»، بيمسك الـHTML
 * اللي بيروح للطابعة، وبيجمع أرقام البلوك المطبوع ويقارنها بالمتبقي المطبوع.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(ROOT, '.agp055-'));
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

const pageSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Invoices.tsx'), 'utf8');
const lucideNames = new Set();
for (const m of pageSrc.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
  m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => lucideNames.add(n));
}
for (const f of fs.readdirSync(path.join(ROOT, 'src', 'components'))) {
  if (!f.endsWith('.tsx')) continue;
  const s2 = fs.readFileSync(path.join(ROOT, 'src', 'components', f), 'utf8');
  for (const m of s2.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
    m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => lucideNames.add(n));
  }
}
const lucide = path.join(dir, 'lucide.js');
fs.writeFileSync(lucide, [...lucideNames].map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
const jsxStub = path.join(dir, 'jsx-runtime.js');
fs.writeFileSync(jsxStub,
  "import { __noteProviderValue } from 'react';\n" +
  "export const Fragment = Symbol('Fragment');\n" +
  "export function jsx(type, props) { const p = props || {}; if (type && type.__isProvider) { type.__ctx._value = p.value; __noteProviderValue(p.value); } return { type, props: p }; }\n" +
  "export const jsxs = jsx;\nexport const jsxDEV = jsx;\n");
const router = path.join(dir, 'router.js');
fs.writeFileSync(router, "export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({});\nexport const useLocation = () => ({ pathname: '/invoices', search: '' });\n");

const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\nexport { default as Page } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'Invoices.tsx'))};`);
const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.ttf': 'dataurl', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucide }));
    b.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: router }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsxStub }));
    b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsxStub }));
  } }]
});

const { mountAppProvider } = await import(path.join(ROOT, 'tests', 'helpers', 'app-context-harness.mjs'));
const { collect } = await import(path.join(ROOT, 'tests', 'helpers', 'page-harness.mjs'));

const D = '2026-12-05';
const inv = {
  id: 'i1', number: 'INV-001', customerId: 'c1', customerName: 'مزارع النور', date: D, createdAt: D,
  items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 1000, total: 1000 }],
  subtotal: 1000, discount: 0, total: 1000, notes: ''
};
// السيناريو الموصوف: فاتورة ١٠٠٠، ومرتجع اتلغى بعد ما الكاش خرج للعميل (١٥٠ فضلت معاه)
const cancelledReturn = {
  id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع النور',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100 }],
  total: 100, totalCost: 60, refundAmount: 0, date: '2026-12-06', createdAt: '2026-12-06',
  notes: '[ملغي 2026-12-10 — العميل رجّع البضاعة] [كاش لم يُرَد: 150.00]',
  cancelled: true, cancelledAt: '2026-12-10', cancelReason: 'العميل رجّع البضاعة', cashNotReturned: 150,
};
const data = {
  settings: { name: 'شركة النيل للمبيدات', phone: '01000000000', address: 'طنطا', logo: '', currency: 'ج.م' },
  customers: [{ id: 'c1', name: 'مزارع النور', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 600, salePrice: 1000, minStock: 0, currentStock: 10, category: 'عام', createdAt: D }],
  invoices: [inv], collections: [], returns: [cancelledReturn], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], representatives: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  license: { activated: true, type: 'permanent', machineId: 'A' }, trialStart: D,
};

const stripMarks = (t) => String(t).replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '');
const num = (s) => Number(String(s).replace(/,/g, ''));

async function printInvoice(override) {
  const mounted = await mountAppProvider({ bundlePath: outfile, initialData: override || data, dbSave: async () => ({ success: true }) });
  const printed = [];
  mounted.api.printHtmlReport = async (html) => { printed.push(html); return { success: true }; };
  mounted.api.exportHtmlToPdf = async (html) => { printed.push(html); return { success: true, path: path.join(dir, 'x.pdf') }; };
  const tree = mounted.mod.Page({});
  const btn = collect(tree).find((n) => n.type === 'button' && n.props && n.props.title === 'طباعة الفاتورة' && typeof n.props.onClick === 'function');
  assert.ok(btn, 'زر «طباعة الفاتورة» مش في صفحة الفواتير');
  try { await btn.props.onClick(); } catch (e) { /* الشاشة بتلتقط الأخطاء بنفسها */ }
  await mounted.settle(60);
  const html = printed.find((h) => /حساب العميل/.test(stripMarks(String(h))));
  assert.ok(html, 'الورق المطبوع مفيهوش بلوك «حساب العميل» — الطبعات: ' + printed.length);
  return stripMarks(String(html));
}

let html = null;
await test('ورق الفاتورة بيطلع من زر الطباعة الحقيقي وفيه بلوك حساب العميل', async () => {
  html = await printInvoice();
  assert.match(html, /حساب العميل/, 'البلوك مش في الورق');
});

// بلوك الحساب: «حساب العميل: إجمالي X · مرتجعات Y · مسترد Z · كاش محتجز … C · مدفوع P · المتبقي R»
function parseAccount(text) {
  const flat = text.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const m = flat.match(/حساب العميل:([^<]*?)(?:مرتبط بالفاتورة|$)/);
  const block = (m ? m[1] : flat).trim();
  const pick = (re) => { const x = block.match(re); return x ? num(x[1]) : null; };
  return {
    block,
    total: pick(/إجمالي\s*([\d,]+(?:\.\d+)?)/),
    returns: pick(/مرتجعات\s*([\d,]+(?:\.\d+)?)/),
    refunds: pick(/مسترد\s*([\d,]+(?:\.\d+)?)/),
    cashKept: pick(/كاش محتجز[^·]*?([\d,]+(?:\.\d+)?)/),
    paid: pick(/مدفوع\s*([\d,]+(?:\.\d+)?)/),
    remaining: pick(/المتبقي\s*(?:غير معروف[^·]*|([\d,]+(?:\.\d+)?))/),
    remainingUnknown: /المتبقي\s*غير معروف/.test(block),
  };
}

let acc = null;
await test('البلوك بيسمّي الكاش المحتجز (١٥٠) بدل ما يسيبه بلا تفسير', async () => {
  acc = parseAccount(html);
  console.log('     البلوك المطبوع: ' + acc.block.slice(0, 240));
  assert.ok(acc.cashKept !== null, 'البلوك مش فيه سطر «كاش محتجز» — المكونات هتفضل أقل من المتبقي');
  assert.equal(acc.cashKept, 150, 'الكاش المحتجز المطبوع ' + acc.cashKept + ' بدل ١٥٠');
});

await test('مكونات البلوك تجمع للمتبقي المطبوع (إجمالي − مرتجعات + مسترد − مدفوع + كاش محتجز)', async () => {
  assert.ok(acc, 'التست اللي قبله ما اشتغلش');
  assert.ok(!acc.remainingUnknown, 'المتبقي مطبوع «غير معروف» رغم إن كل المبالغ مقروءة');
  const sum = (acc.total || 0) - (acc.returns || 0) + (acc.refunds || 0) - (acc.paid || 0) + (acc.cashKept || 0);
  const diff = Math.abs(sum - acc.remaining);
  console.log('     المجموع من المكونات: ' + sum.toFixed(2) + ' · المتبقي المطبوع: ' + acc.remaining.toFixed(2));
  assert.ok(diff <= 0.05, 'المكونات تجمع ' + sum.toFixed(2) + ' والمتبقي المطبوع ' + acc.remaining.toFixed(2) + ' — فرق ' + diff.toFixed(2));
});

await test('المتبقي المطبوع = رصيد العميل الحقيقي (١٠٠٠ + ١٥٠ كاش محتجز)', async () => {
  assert.ok(acc, 'التست اللي قبله ما اشتغلش');
  assert.equal(acc.remaining, 1150, 'المتبقي ' + acc.remaining + ' بدل ١١٥٠');
});

await test('سيناريو تاني بكل المكونات: مرتجع ساري ٢٠٠ بمسترد ٥٠ + كاش محتجز ١٥٠', async () => {
  const live = {
    id: 'r2', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع النور',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 200, total: 200 }],
    total: 200, totalCost: 120, refundAmount: 50, date: '2026-12-07', createdAt: '2026-12-07', notes: '',
  };
  const html2 = await printInvoice({ ...data, returns: [live, cancelledReturn] });
  const a2 = parseAccount(html2);
  console.log('     البلوك: ' + a2.block.slice(0, 200));
  const sum2 = (a2.total || 0) - (a2.returns || 0) + (a2.refunds || 0) - (a2.paid || 0) + (a2.cashKept || 0);
  console.log('     المجموع: ' + sum2.toFixed(2) + ' · المتبقي: ' + a2.remaining.toFixed(2));
  assert.ok(Math.abs(sum2 - a2.remaining) <= 0.05, 'المكونات تجمع ' + sum2.toFixed(2) + ' والمتبقي ' + a2.remaining.toFixed(2));
  assert.equal(a2.remaining, 1000, 'المتبقي ' + a2.remaining + ' بدل ١٠٠٠ (١٠٠٠ − ٢٠٠ + ٥٠ + ١٥٠)');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
