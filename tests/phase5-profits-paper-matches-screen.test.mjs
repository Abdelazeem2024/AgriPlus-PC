/**
 * حارس «ورق = شاشة» لكشف الحسابات: الملاحظات اللي بتتطبع لازم تسمّي **نفس** السجلات اللي الشاشة
 * بتسمّيها، بنفس السبب.
 *
 * العيب (مقاس على `e020d240`): الشاشة بعد الإصلاح بتقول «مستبعد بسبب بنود لا تُقرأ: 1 — INV-6»،
 * والورق (`Reports.tsx` → `salesExclusionNotes` → `exportPdf`) كان بيسمّي **المبلغ غير المقروء بس**،
 * فالفاتورة التالفة بتخرج من الإجمالي على الورق **بلا ذكر**. المحاسب بيوفّق الورق، فورقة بإجمالي
 * ماله تفسير عيب.
 *
 * نوع الحارس: **بيشغّل المنتج** — بيركّب صفحة `Reports` الحقيقية، بيدوس زر «تصدير PDF» بتاع
 * المبيعات، وبيمسك النداء اللي بيروح للمُصدِّر (`exportPdf`) ويقرا `notes` اللي هتتطبع.
 * (المُصدِّر نفسه مستبدل بواحد بيسجّل، لأن jsPDF بيحتاج DOM للحفظ — اللي بيتقاس هو **نص الورق**.)
 *
 * إثبات الأحمر (مقاس، ١١ ديسمبر على `e020d240`): المتحوّل: الملاحظة التالتة اتشالت من
 * `salesExclusionNotes` ⇒ النتيجة: الاختبار بيسقط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { collect, textOf } from './helpers/page-harness.mjs';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();
const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// حزمة خاصة: نفس حزمة الصفحات، بس `lib/pdf` متبدّل بواحد بيسجّل النداء (نص الورق)
const dir = fs.mkdtempSync(path.join(ROOT, '.paper-'));
const pdfStub = path.join(dir, 'pdf-stub.js');
fs.writeFileSync(pdfStub, `
export const calls = [];
export function exportPdf(title, headers, rows, fileName, companyName, companyPhone, companyAddress, companyLogo, notes) {
  calls.push({ title, headers, rows, notes: notes || [] });
}
export async function printRtlReport(opts) { calls.push({ title: opts && opts.title, notes: (opts && opts.notes) || [] }); }
export async function exportReportPdf(opts) { calls.push({ title: opts && opts.title, notes: (opts && opts.notes) || [] }); }
export async function shareReportPdfWhatsapp(opts) { calls.push({ title: opts && opts.title, notes: (opts && opts.notes) || [] }); return { success: true }; }
// الاسم اللي \`Reports.exportPdf\` بينادي عليه فعلاً هو \`exportArabicTablePdf\` — والستَب كان
// بيرجّع نجاح من غير ما يسجّل، فالحارس كان بيقول «مفيش نداء» وهو مش شايف النداء (١١ ديسمبر).
export async function exportArabicTablePdf(opts) {
  const o = opts || {};
  calls.push({ title: o.title, headers: o.headers, rows: o.rows, notes: o.notes || [] });
  return { success: true };
}
export async function exportHtmlToPdf() { return { success: true }; }
export async function buildReportHtml() { return '<html></html>'; }
export function rtl(t) { return String(t == null ? '' : t); }
export function getLastReportFontStatus() { return 'ok'; }
`);
const lucide = path.join(dir, 'lucide.js');
const names = new Set();
for (const f of fs.readdirSync(path.join(ROOT, 'src', 'components'))) {
  if (!f.endsWith('.tsx')) continue;
  const src = fs.readFileSync(path.join(ROOT, 'src', 'components', f), 'utf8');
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) m[1].split(',').map(x => x.trim()).filter(Boolean).forEach(n => names.add(n));
}
const repSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Reports.tsx'), 'utf8');
for (const m of repSrc.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) m[1].split(',').map(x => x.trim()).filter(Boolean).forEach(n => names.add(n));
fs.writeFileSync(lucide, [...names].map(n => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
const jsxStub = path.join(dir, 'jsx-runtime.js');
fs.writeFileSync(jsxStub,
  "import { __noteProviderValue } from 'react';\n" +
  "export const Fragment = Symbol('Fragment');\n" +
  "export function jsx(type, props) { const p = props || {}; if (type && type.__isProvider) { type.__ctx._value = p.value; __noteProviderValue(p.value); } return { type, props: p }; }\n" +
  "export const jsxs = jsx;\nexport const jsxDEV = jsx;\n");
const router = path.join(dir, 'router.js');
fs.writeFileSync(router, "export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({});\nexport const useLocation = () => ({ pathname: '/', search: '' });\n");
const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\nexport { default as ReportsPage } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'Reports.tsx'))};\nexport * as pdfStub from ${JSON.stringify(pdfStub)};`);
const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucide }));
    b.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: router }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsxStub }));
    b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsxStub }));
    b.onResolve({ filter: /lib\/pdf$/ }, () => ({ path: pdfStub }));
  } }]
});

const P = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 160, minStock: 5, currentStock: 400, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const C = { id: 'c1', name: 'أحمد', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
// تاريخ الفواتير = النهارده: صفحة التقارير بتفتح على فترة حوالين «الآن» الحقيقي، وفاتورة
// بتاريخ ثابت (١٠ ديسمبر) كانت بتقع بره الفترة ⇒ الصفوف فاضية ⇒ زر التصدير بيرجع قبل ما
// ينادي المُصدِّر ⇒ الحارس كان بيقول «مفيش نداء» وهو مش بيسأل السؤال الصح (١١ ديسمبر).
const TODAY = new Date().toLocaleDateString('en-CA');
const inv = (id, number, damaged, total) => ({
  id, number, customerId: 'c1', customerName: 'أحمد', date: TODAY,
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: total, total, costAtSale: 100 }],
  subtotal: total, discount: 0, total, paidAmount: 0, notes: '', createdAt: TODAY, updatedAt: TODAY,
  ...(damaged ? { dataDamaged: true } : {})
});
const base = {
  customers: [C], representatives: [], products: [P], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [], auditLogs: [], trialStart: '2026-12-01',
  license: { activated: true, type: 'permanent', machineId: 'A' }
};

await test('الورق بيسيب مستند مستبعد بلا ذكر؟ لأ: الفاتورة التالفة بتتسمّى في ملاحظات الورق', async () => {
  const mounted = await mountAppProvider({
    bundlePath: outfile, dbSave: async () => ({ success: true }),
    initialData: { ...base, invoices: [inv('i1', 'INV-1', false, 1000), inv('i6', 'INV-6', true, 400)], damagedInvoiceIds: ['i6'], settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '1234' } }
  });
  const { mod, stub } = mounted;
  stub.__beginRender('page:Reports');
  const tree = mod.ReportsPage({});
  const pdfButtons = collect(tree).filter(n => n.type === 'button' && n.props && typeof n.props.onClick === 'function' && textOf(n).includes('PDF'));
  assert.ok(pdfButtons.length > 0, 'مفيش زر تصدير PDF في صفحة التقارير');
  for (const b of pdfButtons) { try { b.props.onClick(); } catch { /* زر تاني */ } await mounted.settle(10); }
  const calls = mod.pdfStub.calls;
  const sales = calls.find(c => Array.isArray(c.headers) && c.headers.some(h => String(h).includes('رقم الفاتورة')));
  assert.ok(sales, 'زر PDF ما ناداش المُصدِّر بالجدول: ' + JSON.stringify(calls.map(c => c.title)));
  // ١١ ديسمبر (تلميح القارئ A): الحارس كان بيقيس **ملاحظات** المُصدِّر بس — أرقام الورق نفسها
  // مش مقيسة. الورق بيبني خلاياه بـ`moneyCellText` (نفس قارئ الشاشة، tip24)، فالتأكيد ده بيقيس
  // الخلايا المرسومة: مبلغ كل فاتورة على الورق = مبلغها المخزَّن، والتالفة مش صفر.
  const rows = sales.rows || [];
  const rowOf = (num) => rows.find((r) => String(r && r[0]) === num);
  const r1 = rowOf('INV-1');
  const r6 = rowOf('INV-6');
  assert.ok(r1, 'فاتورة INV-1 مش على الورق: ' + JSON.stringify(rows));
  assert.ok(r6, 'الفاتورة التالفة INV-6 اتشالت من الورق — المستبعد بيتسمّى ما بيتشالش');
  assert.strictEqual(String(r1[5]).replace(/\s+/g, ' ').trim(), '1,000.00 ج.م', 'صافي INV-1 على الورق: ' + r1[5]);
  assert.strictEqual(String(r6[5]).replace(/\s+/g, ' ').trim(), '400.00 ج.م', 'صافي INV-6 على الورق: ' + r6[5]);
  assert.notStrictEqual(String(r6[5]).replace(/\s+/g, ' ').trim(), '0.00 ج.م', 'الفاتورة التالفة اطبع مبلغها صفر — رقم كاذب على ورق محاسب');

  const notes = (sales.notes || []).join(' | ');
  assert.ok(/بنودها لا تُقرأ/.test(notes), 'ملاحظات الورق مفيهاش سبب «بنود لا تُقرأ»: ' + notes);
  assert.ok(notes.includes('INV-6'), 'ملاحظات الورق مش بتسمّي الفاتورة: ' + notes);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
