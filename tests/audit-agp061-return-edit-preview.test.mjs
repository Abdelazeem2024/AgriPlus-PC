/**
 * AGP-061 (مقاس ١٥ ديسمبر) — معاينة تعديل المرتجع: المرتجع اللي بيتعدّل مش «سابق» ولا «لسه موجود».
 *
 * العيب الموصوف (A-NEW-2 / R-112): في `src/pages/CustomerReturns.tsx` سطرا المعاينة كانوا بيحسبوا
 * المرتجع الجاري تعديله مرتين: صافي المعاينة كان بيمرّر كل مرتجعات الفاتورة بما فيها القديم
 * (`182-191`)، و«الرصيد بعد هذا المرتجع» = الرصيد الحالي (شامل أثر القديم) − صافي الجديد + كاشه
 * بلا رد أثر القديم (`533-543`). مثال التقرير: عميل رصيده ٠ بعد مرتجع ١٠٠ (فاتورة ١٠٠ مدفوعة
 * ومرتجعة بالكامل) — فتح تعديله **دون تغيير** كان يطبع «الرصيد بعد هذا المرتجع: −100» والصح ٠.
 *
 * الحارس بيمشي المسار الحقيقي: بيركّب صفحة «مرتجعات العملاء»، بيدوس زر «تعديل المرتجع»، وبقرا
 * سطر المعاينة المطبوع على الشاشة — من غير أي تغيير في البيانات.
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

const dir = fs.mkdtempSync(path.join(ROOT, '.agp061-'));
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

const pageSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'CustomerReturns.tsx'), 'utf8');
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
fs.writeFileSync(router, "export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({});\nexport const useLocation = () => ({ pathname: '/returns', search: '' });\n");

const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\nexport { default as Page } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'CustomerReturns.tsx'))};`);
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
const { collect, textOf } = await import(path.join(ROOT, 'tests', 'helpers', 'page-harness.mjs'));

const D = '2026-12-05';
const P = { id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 0, category: 'عام', createdAt: D };
// مثال التقرير: فاتورة ١٠٠ مدفوعة بالكامل، ومرتجع ١٠٠ اتصرف كاش ⇒ رصيد العميل ٠
const invoice = {
  id: 'i1', number: 'INV-001', customerId: 'c1', customerName: 'مزارع النور', date: D, createdAt: D,
  items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100 }],
  subtotal: 100, discount: 0, total: 100, notes: ''
};
const ret = {
  id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع النور',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100 }],
  total: 100, totalCost: 60, refundAmount: 100, date: '2026-12-06', createdAt: '2026-12-06', notes: '',
};
const data = {
  settings: { name: 'شركة النيل', phone: '0100', address: 'طنطا', logo: '', currency: 'ج.م' },
  customers: [{ id: 'c1', name: 'مزارع النور', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  products: [P],
  invoices: [invoice],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع النور', amount: 100, invoiceId: 'i1', date: D, notes: '', createdAt: D }],
  returns: [ret], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], representatives: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  license: { activated: true, type: 'permanent', machineId: 'A' }, trialStart: D,
};

const stripMarks = (t) => String(t).replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '');
const num = (s) => Number(String(s).replace(/[^\d.-]/g, ''));

const mounted = await mountAppProvider({ bundlePath: outfile, initialData: data, dbSave: async () => ({ success: true }) });

function renderPage() {
  mounted.stub.__beginRender('returns');
  return mounted.mod.Page({});
}

let preview = null;
await test('صفحة مرتجعات العملاء بتفتح نموذج تعديل المرتجع القائم', async () => {
  const tree = renderPage();
  const editBtn = collect(tree).find((n) => n.type === 'button' && n.props && n.props['data-edit-return'] === '1' && typeof n.props.onClick === 'function');
  assert.ok(editBtn, 'زر «تعديل المرتجع» مش في الصفحة');
  await editBtn.props.onClick();
  await mounted.settle(80);
  const after = renderPage();
  const line = collect(after).find((n) => n.props && n.props['data-balance-after-return'] === '1');
  assert.ok(line, 'سطر «الرصيد بعد هذا المرتجع» مش ظاهر بعد فتح التعديل');
  preview = stripMarks(textOf(line));
  console.log('     سطر المعاينة: ' + preview);
});

await test('فتح تعديل مرتجع قائم بدون أي تغيير: الرصيد بعده = الرصيد الحالي (٠)، مش −١٠٠', async () => {
  assert.ok(preview, 'التست اللي قبله ما اشتغلش');
  const m = preview.match(/(-?[\d,]+(?:\.\d+)?)/g);
  assert.ok(m && m.length, 'مفيش رقم في سطر المعاينة: ' + preview);
  const shown = num(m[m.length - 1]);
  assert.equal(shown, 0, 'المعاينة قالت «الرصيد بعد هذا المرتجع: ' + shown + '» والصح ٠ — المرتجع القديم اتحسب مرتين');
});

await test('الكاش المسترد ١٠٠ بيغطي المرتجع ⇒ «الباقي خصم» صفر (مش ١٠٠ مديونية جديدة)', async () => {
  const after = renderPage();
  const onAccount = collect(after).find((n) => n.props && n.props['data-on-account'] === '1');
  assert.ok(onAccount, 'سطر «الباقي خصم على الحساب» مش ظاهر');
  const raw = stripMarks(textOf(onAccount));
  const nums = raw.match(/-?[\d,]+(?:\.\d+)?/g) || [];
  const shown = nums.length ? num(nums[0]) : NaN;
  console.log('     الباقي خصم: ' + raw + '  (اتقرا: ' + shown + ')');
  assert.equal(shown, 0, 'المعاينة بتحسب الباقي خصم ' + shown + ' — المتوقع ٠ (صافي ١٠٠ − كاش ١٠٠)');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
