/**
 * AGP-050/ب (مقاس ١٥ ديسمبر) — مسار التقارير ما بيحمّلش jsPDF خالص، وورق التقرير بيطلع زي ما هو.
 *
 * العيب المقيس على `62dc04da6520`: `src/lib/pdf.ts` كان بيستورد `jspdf` و`jspdf-autotable`
 * عشان تلات دوال مصدّرة محدش بينادي عليها (`createArabicPdf` · `addPdfHeader` · `addPdfTable`)،
 * فالمكتبتين (jspdf ^2.5.2 الميتة) كانوا بيدخلوا حزمة البرنامج: ١٣ أثر `jsPDF` في
 * `dist/assets/index-*.js` المسلَّم. التقارير كلها بتتبني HTML وتتطبع من محرك كروم — jsPDF
 * مش مستخدم في ورقة واحدة.
 *
 * الحارس بيمشي المسار الحقيقي: بيركّب صفحة «التقارير» الحقيقية ويطبع «كشف حركة المخزون» فعلاً
 * (نفس مسار البرنامج: صفحة ← `print-html-report` ← كروم ← PDF)، وبيستبدل `jspdf` بوحدة
 * **بتفشل لحظة التحميل** — فلو أي مسار في الصفحة لسه بيستوردها، الصفحة نفسها ما تقومش.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(ROOT, '.agp050b-'));
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

const pageSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Reports.tsx'), 'utf8');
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
fs.writeFileSync(router, "export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({});\nexport const useLocation = () => ({ pathname: '/reports', search: '' });\n");
// jsPDF: بيفشل لحظة التحميل — ده الفرق عن «اتنادى»: العيب هو إن المكتبة نفسها بتتحمّل وتتشحن.
const jspdfStub = path.join(dir, 'jspdf-stub.js');
fs.writeFileSync(jspdfStub,
  "throw new Error('AGP-050: jspdf اتحمّل في مسار التقارير — المكتبة الميتة رجعت للحزمة');\n" +
  "export function jsPDF() { throw new Error('AGP-050: jsPDF'); }\nexport default { jsPDF };\n");

const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\nexport { default as Page } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'Reports.tsx'))};`);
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
    b.onResolve({ filter: /^jspdf$/ }, () => ({ path: jspdfStub }));
    b.onResolve({ filter: /^jspdf-autotable$/ }, () => ({ path: jspdfStub }));
  } }]
});

const { mountAppProvider } = await import(path.join(ROOT, 'tests', 'helpers', 'app-context-harness.mjs'));
const { loadMainIpc } = await import(path.join(ROOT, 'tests', 'helpers', 'main-ipc-harness.mjs'));
const { collect, textOf } = await import(path.join(ROOT, 'tests', 'helpers', 'page-harness.mjs'));

const OLD = '2026-12-01T09:00:00.000Z';
const P1 = { id: 'p1', name: 'مبيد أ', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 40, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD };
const MOVES = [
  { id: 'm1', productId: 'p1', productName: 'مبيد أ', type: 'in', quantity: 10, reference: 'SR-1', date: '2026-12-01', notes: '', createdAt: OLD },
  { id: 'm2', productId: 'p1', productName: 'مبيد أ', type: 'out', quantity: 3, reference: 'INV-1', date: '2026-12-02', notes: '', createdAt: OLD },
];
const base = {
  customers: [], representatives: [], products: [P1], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: MOVES,
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  trialStart: new Date(Date.now() - 2 * 86400000).toISOString(),
  license: { activated: true, type: 'permanent', machineId: 'A' },
  settings: { name: 'شركة النيل للمبيدات', phone: '01000000000', address: 'طنطا', logo: '', currency: 'ج.م', profitPassword: '' }
};

const pdfPath = path.join(dir, 'movements.pdf');
const stripMarks = (t) => t.replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '');

async function launchBrowser() {
  const tried = [];
  let puppeteer = null;
  try { puppeteer = (await import('puppeteer')).default; }
  catch (e) { tried.push('وحدة puppeteer مش موجودة (' + String(e && e.message || e).split('\n')[0] + ')'); }
  if (puppeteer) {
    const paths = [
      process.env.AGRI_CHROME,
      await (async () => { try { return await puppeteer.executablePath(); } catch { return null; } })(),
      '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'
    ].filter(Boolean);
    for (const p of paths) { if (!fs.existsSync(p)) { tried.push('مش موجود: ' + p); continue; } return await puppeteer.launch({ executablePath: p, args: ['--no-sandbox'] }); }
  }
  throw new Error('مفيش متصفح حقيقي للتست — مش هعدّي الحارس. جرّبت: ' + tried.join(' · '));
}

// الرفض ممكن يطلع من بروميس مش منتظر جوه الصفحة — بنلتقطه وبنحوّله لسطر فشل مقروء.
const asyncFailures = [];
process.on('unhandledRejection', (e) => { asyncFailures.push(String((e && e.message) || e)); });

let rendered = null;
await test('صفحة التقارير الحقيقية بتقوم من غير ما تحمّل jsPDF، وبتصدّر كشف حركة المخزون', async () => {
  const mounted = await mountAppProvider({ bundlePath: outfile, initialData: base, dbSave: async () => ({ success: true }) });
  const printed = [];
  mounted.api.printHtmlReport = async (html) => { printed.push(html); return { success: true }; };
  mounted.api.exportHtmlToPdf = async (html) => { printed.push(html); return { success: true, path: path.join(dir, 'x.pdf') }; };
  const tree = mounted.mod.Page({});
  const buttons = collect(tree).filter((n) => n.type === 'button' && n.props && typeof n.props.onClick === 'function' && /PDF/.test(textOf(n)));
  assert.ok(buttons.length > 0, 'مفيش أزرار PDF في صفحة التقارير');
  for (const b of buttons) { try { await b.props.onClick(); } catch { /* زر تاني */ } await mounted.settle(30); }
  assert.equal(asyncFailures.length, 0, 'مسار التقارير وقع: ' + asyncFailures[0]);
  const html = printed.find((h) => /كشف حركة المخزون/.test(String(h)));
  assert.ok(html, 'الصفحة ما صدّرتس «كشف حركة المخزون» — الطبعات: ' + printed.length);
  const ipc = await loadMainIpc();
  const { printerOptions } = await ipc.call('print-html-report', html);
  assert.ok(printerOptions, 'المنتج ما ناداش webContents.print — الورقة مش بتتطبع من المسار ده');
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 60000 });
    await page.pdf({ path: pdfPath, printBackground: true, format: 'A4' });
  } finally { await browser.close(); }
  assert.equal(fs.readFileSync(pdfPath).subarray(0, 5).toString('latin1'), '%PDF-', 'الناتج مش PDF');
  const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
  rendered = { text, flat: stripMarks(text).replace(/\s+/g, ' ') };
  console.log('     حجم PDF: ' + fs.statSync(pdfPath).size + ' بايت');
});

await test('الورق نفسه سليم: العنوان وصفوف الحركة بتاريخها', async () => {
  assert.ok(rendered, 'التست اللي قبله ما اشتغلش');
  assert.match(rendered.flat, /كشف حركة المخزون/, 'العنوان مش في الورق');
  for (const d of [/1\s*ديسمبر\s*2026/,/2\s*ديسمبر\s*2026/]) assert.ok(d.test(rendered.flat), 'تاريخ ' + d + ' مش في الورق');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
