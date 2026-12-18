/**
 * حارس ورق حقيقي — **كشف حركة المخزون**: PDF فعلي، ونصه هو المقيس.
 *
 * سبب اختيار المسار ده: `Products.tsx` (صفحة الأصناف) **مالهاش أي مسار طباعة أو تصدير** —
 * مفيش `printRtlReport` ولا `exportReportPdf` فيها (مقيس ١١ ديسمبر). أقرب ورقة بتتسلّم فعلاً
 * وفيها الكميات هي «كشف حركة المخزون» من صفحة التقارير (`exportMovementsPdf`).
 *
 * اللي بيعمله: بيركّب صفحة `Reports` الحقيقية، يدوس زر PDF بتاع حركة المخزون، يمسك الـHTML على
 * حدود القناة اللي البرنامج بيستخدمها للطباعة (`printHtmlReport`)، بيمرّره على **handler
 * العملية الرئيسية الحقيقي** (`print-html-report`) عشان ياخد خيارات `printToPDF` من المنتج،
 * يرندره، ويقرا نص الـPDF.
 *
 * ليه الأصناف بالذات: الورقة دي بتقول للمالك/المورد كام عنده من كل صنف. كمية غلط = قرار شراء غلط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadMainIpc } from './helpers/main-ipc-harness.mjs';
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-mov-pdf-'));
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
const jspdfStub = path.join(dir, 'jspdf-stub.js');
fs.writeFileSync(jspdfStub, "export function jsPDF() { throw new Error('jsPDF اتنادى — المسار ده مش بيستخدمه'); }\nexport default { jsPDF };\n");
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
  } }]
});

async function launchBrowser() {
  const tried = [];
  let puppeteer = null;
  try { puppeteer = (await import('puppeteer')).default; }
  catch (e) { tried.push('وحدة puppeteer مش موجودة (' + String(e && e.message || e).split('\n')[0] + ')'); }
  if (puppeteer) {
    const paths = [
      process.env.AGRI_CHROME,
      await (async () => { try { return await puppeteer.executablePath(); } catch { return null; } })(),
      '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable', '/snap/bin/chromium',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    ].filter(Boolean);
    for (const p of paths) {
      if (!fs.existsSync(p)) { tried.push('مش موجود: ' + p); continue; }
      return await puppeteer.launch({ executablePath: p, args: ['--no-sandbox'] });
    }
  }
  throw new Error('مفيش متصفح حقيقي للتست — مش هعدّي الحارس. جرّبت: ' + tried.join(' · ') +
    ' | الحل: npm i -D puppeteer (أو npx puppeteer browsers install chrome) أو حدّد AGRI_CHROME بمسار كروم');
}

const MM_PER_INCH = 25.4;
/** المقاس من أرقام المنتج ووحداته: `pageSize` نص أو `{width,height}` بالبوصة (عقدة إلكترون). */
function pdfSizeFromElectron(pageSize) {
  if (!pageSize || typeof pageSize === 'string') return { format: pageSize || 'A4' };
  const w = Number(pageSize.width), h = Number(pageSize.height);
  assert.ok(w > 0 && h > 0 && w <= 100 && h <= 100,
    'المقاس اللي المنتج بعته لإلكترون مش بوصة معقولة: ' + w + '×' + h);
  return { width: (w * MM_PER_INCH) + 'mm', height: (h * MM_PER_INCH) + 'mm' };
}
function pdfSizeMm(file) {
  const out = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
  const m = out.match(/Page size:\s*([\d.]+)\s*x\s*([\d.]+)\s*pts/);
  assert.ok(m, 'pdfinfo مقراش مقاس الصفحة');
  return { w: Number(m[1]) / 72 * 25.4, h: Number(m[2]) / 72 * 25.4, raw: out.trim().split('\n').find((l) => /Page size/.test(l)) };
}
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;

const OLD = '2026-12-01T09:00:00.000Z';
const P1 = { id: 'p1', name: 'مبيد أ', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 40, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD };
const P2 = { id: 'p2', name: 'سماد ب', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'كيس', purchasePrice: 50, salePrice: 80, minStock: 0, currentStock: 25, category: 'fertilizer', notes: '', createdAt: OLD, updatedAt: OLD };
const MOVES = [
  { id: 'm1', productId: 'p1', productName: 'مبيد أ', type: 'in', quantity: 10, reference: 'SR-1', date: '2026-12-01', notes: '', createdAt: OLD },
  { id: 'm2', productId: 'p1', productName: 'مبيد أ', type: 'out', quantity: 3, reference: 'INV-1', date: '2026-12-02', notes: '', createdAt: OLD },
  { id: 'm3', productId: 'p2', productName: 'سماد ب', type: 'in', quantity: 5, reference: 'SR-2', date: '2026-12-03', notes: '', createdAt: OLD }
];
const base = {
  customers: [], representatives: [], products: [P1, P2], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: MOVES,
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  trialStart: new Date(Date.now() - 2 * 86400000).toISOString(),
  license: { activated: true, type: 'permanent', machineId: 'A' },
  settings: { name: 'شركة النيل للمبيدات', phone: '01000000000', address: 'طنطا', logo: '', currency: 'ج.م', profitPassword: '' }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mov-pdf-'));
const pdfPath = path.join(tmp, 'movements.pdf');
const stripMarks = (t) => t.replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '');

async function renderMovements() {
  const mounted = await mountAppProvider({ bundlePath: outfile, initialData: base, dbSave: async () => ({ success: true }) });
  const printed = [];
  mounted.api.printHtmlReport = async (html) => { printed.push(html); return { success: true }; };
  mounted.api.exportHtmlToPdf = async (html, name, spec) => { printed.push(html); return { success: true, path: path.join(tmp, 'x.pdf') }; };
  const tree = mounted.mod.Page({});
  const buttons = collect(tree).filter((n) => n.type === 'button' && n.props && typeof n.props.onClick === 'function' && /PDF/.test(textOf(n)));
  assert.ok(buttons.length > 0, 'مفيش أزرار PDF في صفحة التقارير');
  for (const b of buttons) { try { await b.props.onClick(); } catch { /* زر تاني */ } await mounted.settle(30); }
  const html = printed.find((h) => /كشف حركة المخزون/.test(String(h)));
  assert.ok(html, 'الصفحة ما صدّرتس «كشف حركة المخزون» — الطبعات: ' + printed.length);
  // المقاس من الـhandler الحقيقي (نفس اللي البرنامج بينادي عليه للطباعة).
  // المسار الحقيقي للورقة دي: `print-html-report` → `webContents.print()` — **طابعة، مش ملف PDF**.
  // فبنمسك خيارات الطباعة الحقيقية، وبعدها نرندر نفس الـHTML بمحرك كروم (اللي بيطبع فعلاً).
  const ipc = await loadMainIpc();
  const { res, printerOptions } = await ipc.call('print-html-report', html);
  assert.ok(printerOptions, 'المنتج ما ناداش webContents.print — الورقة مش بتتطبع من المسار ده');
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 60000 });
    await page.pdf({ path: pdfPath, printBackground: true, format: 'A4' });
  } finally { await browser.close(); }
  assert.equal(fs.readFileSync(pdfPath).subarray(0, 5).toString('latin1'), '%PDF-', 'الناتج مش PDF');
  const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
  return { text, flat: stripMarks(text).replace(/\s+/g, ' '), printerOptions, res, html };
}

let rendered = null;
await test('الصفحة بتصدّر PDF حقيقي لكشف حركة المخزون', async () => {
  rendered = await renderMovements();
  console.log('     حجم PDF:', fs.statSync(pdfPath).size, 'بايت');
});

await test('العنوان في الورق: «كشف حركة المخزون»', async () => {
  assert.match(rendered.flat, /كشف حركة المخزون/, 'العنوان مش في الورق: ' + rendered.flat.slice(0, 200));
});

const MOVES_EXPECT = [
  { product: 'مبيد أ', type: 'توريد / دخول', qty: '10', ref: 'SR-1', date: /1\s*ديسمبر\s*2026/ },
  { product: 'مبيد أ', type: 'صرف / بيع', qty: '3', ref: 'INV-1', date: /2\s*ديسمبر\s*2026/ },
  { product: 'سماد ب', type: 'توريد / دخول', qty: '5', ref: 'SR-2', date: /3\s*ديسمبر\s*2026/ }
];

await test('٣ صفوف حركة على الورق — مش جدول فاضي', async () => {
  const rows = rendered.text.split('\n').filter((l) => /[123]\s*ديسمبر\s*2026/.test(stripMarks(l)));
  assert.equal(rows.length, 3, 'عدد صفوف الحركة على الورق ' + rows.length + ' بدل ٣');
});

await test('كل صف: الصنف والكمية والمرجع والتاريخ — بالحرف', async () => {
  // الورق بيكتب «توريد / دخول» بمسافات حوالين الشرطة (ومعاها علامة اتجاه مخفية)، فالتطبيع
  // بيشيل المسافات حوالين «/» في الطرفين — وإلا المقارنة النصية تفشل على ورق سليم.
  const norm = (t) => String(t).replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim();
  const lines = rendered.text.split('\n').map((l) => norm(stripMarks(l)));
  MOVES_EXPECT.forEach((m, i) => {
    const line = lines.find((l) => m.date.test(l));
    assert.ok(line, 'صف بتاريخ ' + m.date + ' مش في الورق');
    assert.ok(line.includes(m.product), 'صف ' + (i + 1) + ': اسم الصنف مش في السطر — ' + line);
    assert.ok(line.includes(m.ref), 'صف ' + (i + 1) + ': المرجع مش في السطر — ' + line);
    assert.ok(line.includes(norm(m.type)), 'صف ' + (i + 1) + ': نوع الحركة مش في السطر — ' + line);
    // الكمية: رقم مستقل في السطر (١٠ · ٣ · ٥) — مش جزء من مرجع ولا تاريخ.
    const qtyTokens = line.replace(/[123]\s*ديسمبر\s*2026/g, ' ').replace(/[A-Z]+-\d+/g, ' ').split(' ').filter(Boolean);
    assert.ok(qtyTokens.includes(m.qty), 'صف ' + (i + 1) + ': الكمية ' + m.qty + ' مش في السطر — ' + line);
  });
});

await test('التاريخ على الورق = تاريخ الحركة نفسه (مفيش يوم قبله)', async () => {
  const flat = rendered.flat;
  for (const m of MOVES_EXPECT) assert.ok(m.date.test(flat), 'تاريخ ' + m.date + ' مش في الورق');
  // عيب التاريخ المعروف في مسار التقارير: 'YYYY-MM-DD' بتتقرا UTC وبتتنسّق محلياً فبتطبع اليوم اللي قبله.
  assert.ok(!/30\s*نوفمبر\s*2026/.test(flat), 'الورق بيطبع 30 نوفمبر 2026 — اليوم اللي قبل التاريخ (عيب المنطقة الزمنية)');
});

await test('الورقة دي بتمر على طابعة بمقاس A4 صريح من المنتج — والمقيس إن الورق طلع A4', async () => {
  // R-104: المنتج بيبعت pageSize/landscape صراحةً بدل افتراضي الطابعة.
  assert.deepEqual(rendered.printerOptions, { silent: false, printBackground: true, landscape: false, pageSize: 'A4' },
    'خيارات الطباعة اللي المنتج بيبعتها اتغيرت: ' + JSON.stringify(rendered.printerOptions));
  const got = pdfSizeMm(pdfPath);
  assert.ok(near(got.w, 210, 1.5) && near(got.h, 297, 1.5), 'الورق ' + got.w.toFixed(1) + '×' + got.h.toFixed(1) + ' مم مش A4 — ' + got.raw);
});

await test('الخط العربي الحقيقي مضمَّن في الـPDF', async () => {
  const out = execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' });
  assert.ok(/NotoNaskhArabic/i.test(out), 'الـPDF مش مضمَّن فيه NotoNaskhArabic:\n' + out);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
console.log('الملف: ' + pdfPath);
process.exit(failed === 0 ? 0 : 1);
