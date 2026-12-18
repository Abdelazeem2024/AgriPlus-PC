/**
 * حارس ورق حقيقي — كشف حساب العميل: **PDF فعلي، ونصه هو المقيس**.
 *
 * السبب: ١٦ حارس في الشجرة بيلمسوا مُصدِّر الورق، وصفر منهم بيعمل PDF (مقيس ١١ ديسمبر على
 * `986ed84b`: مفيش `new jsPDF` في أي تست، ومفيش تست بيقرا نص PDF). يعني الورقة اللي بتتسلّم
 * للعميل مش متقاسة ولا مرة — والورق هو اللي بيروح للعميل، مش الشاشة.
 *
 * اللي بيعمله:
 * 1. بيركّب صفحة `CustomerStatement` الحقيقية ويدوس زر تصدير PDF الحقيقي
 *    (`handleExportPdf` → `exportReportPdf` → `buildReportHtml`).
 * 2. بيمسك **الـHTML اللي الصفحة سلّمته للمُصدِّر** على حدود الـIPC (البديل الوحيد: قناة
 *    `webContents.printToPDF` بتاعة إلكترون، ومش موجودة في نود). نفس البايتات اللي بتروح للطابعة.
 * 3. بيرندره Chromium فعلي (نفس محرّك إلكترون) ويطلع **PDF على القرص**.
 * 4. بيقرا نص الـPDF بـ`pdftotext` ويأكّد على الأرقام: الإجمالي، المدفوع، المتبقي، والتاريخ.
 *
 * حدّ القياس: الرندر بـChromium مش إلكترون نفسه (إلكترون مش مثبّت في الشجرة)، والقياس على
 * PDF حقيقي مش على شاشة. اللي **مش** مقيس: الطابعة الورقية وحوارات ويندوز.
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
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); if (process.env.GUARD_STACK) console.log(e.stack); failed++; }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-paperpdf-'));
const pageSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'CustomerStatement.tsx'), 'utf8');
const lucideNames = new Set();
for (const m of pageSrc.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
  m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => lucideNames.add(n));
}
const lucide = path.join(dir, 'lucide.js');
fs.writeFileSync(lucide, [...lucideNames].map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
const jsxStub = path.join(dir, 'jsx-runtime.js');
fs.writeFileSync(jsxStub,
  "import { __noteProviderValue } from 'react';\n" +
  "export const Fragment = Symbol('Fragment');\n" +
  "export function jsx(type, props) { const p = props || {}; if (type && type.__isProvider) { type.__ctx._value = p.value; __noteProviderValue(p.value); } return { type, props: p }; }\n" +
  "export const jsxs = jsx;\nexport const jsxDEV = jsx;\n");
// jsPDF بيتستورد في أعلى `lib/pdf.ts` لمسار قديم (`createArabicPdf`) **مش** مسار التصدير:
// التصدير بيروح لـ`webContents.printToPDF` في إلكترون. بنيته في نود بتقع عند الاستيراد
// (بتحتاج DOM)، فبيتبدّل بواحد بيرمي لو استُخدم فعلاً — مسار الورق نفسه (buildReportHtml) حقيقي.
const jspdfStub = path.join(dir, 'jspdf-stub.js');
fs.writeFileSync(jspdfStub, "export function jsPDF() { throw new Error('jsPDF اتنادى — مسار التصدير مش المفروض يستخدمه'); }\nexport default { jsPDF };\n");
const router = path.join(dir, 'router.js');
fs.writeFileSync(router, "export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({ id: 'c1' });\nexport const useLocation = () => ({ pathname: '/customers/c1/statement', search: '' });\n");
const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, [
  `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};`,
  `export { default as Page } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'CustomerStatement.tsx'))};`,
  // المقاس الحقيقي اللي الفاتورة الحرارية بتحسبه — الحارس بيرندر بيه مش بـA4 مكتوبة بالإيد.
  `export { pageMicrons } from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'invoicePrint.ts'))};`
].join('\n'));
// دالة المقاس الحقيقية (`pageMicrons`) في حزمة مستقلة — الفاتورة الحرارية بتحسب بيها
// المقاس اللي بتبعته للقناة، فالحارس بيستخدم نفس الدالة بدل ما يكتب ٨٠ مم بإيده.
const invOut = path.join(dir, 'invoicePrint.mjs');
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'lib', 'invoicePrint.ts')], bundle: true, format: 'esm',
  platform: 'node', outfile: invOut, logLevel: 'silent', loader: { '.ttf': 'dataurl' }
});
const { pageMicrons, applyPageSpec, INVOICE_PAGE_SPECS } = await import('node:url').then((u) => import(u.pathToFileURL(invOut).href));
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

const OLD = '2026-12-01T09:00:00.000Z';
const C = { id: 'c1', name: 'أحمد الفلاح', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD };
const P = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD };
const inv = (n, total) => ({
  id: 'i' + n, number: 'INV-261201-000' + n, customerId: 'c1', customerName: 'أحمد الفلاح',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: total, total, costAtSale: 100 }],
  subtotal: total, discount: 0, total, notes: '', date: '2026-12-0' + n, createdAt: OLD, updatedAt: OLD
});
// ٣ فواتير (٣٠٠ · ٤٠٠ · ٥٠٠) وتحصيل ٢٠٠ ⇒ ٤ صفوف، والرصيد الجاري ٣٠٠ · ٧٠٠ · ١٢٠٠ · ١٠٠٠
const INVOICES = [inv(1, 300), inv(2, 400), inv(3, 500)];
const COL = { id: 'col1', customerId: 'c1', customerName: 'أحمد الفلاح', amount: 200, invoiceId: 'i1', date: '2026-12-04', notes: '', createdAt: OLD };
const base = {
  customers: [C], representatives: [], products: [P], invoices: INVOICES, collections: [COL], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  trialStart: new Date(Date.now() - 2 * 86400000).toISOString(),
  license: { activated: true, type: 'permanent', machineId: 'A' },
  settings: { name: 'شركة النيل للمبيدات', phone: '01000000000', address: 'طنطا', logo: '', currency: 'ج.م', profitPassword: '' }
};

/**
 * المتصفح: الحارس بيشتغل بمتصفح حقيقي، ومش بيعتبر غيابه «تخطّي».
 * `puppeteer` مش في `package.json` (مقيس ١١ ديسمبر) — فلو مش موجود، أو موجود بلا متصفح،
 * الحارس بيرجع **أحمر مسمّى** بالسطر اللي يتعمل، مش أخضر كدب.
 */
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


/**
 * المقاس: الحارس **ما بيحوّلش بنفسه**. بيمسك الرقم اللي `main.cjs` بيبعته لإلكترون في
 * `printToPDF` (بعد ما ينادي الـhandler الحقيقي)، وبيقراه بعقدة إلكترون نفسها:
 * `pageSize` يا نص ('A4') يا `{width, height}` **بالبوصة**. التحويل الوحيد هنا هو بوصة→مم،
 * وهو عقدة إلكترون المكتوبة، مش تحويل من عندنا.
 *
 * الدرس (مقاس ١١ ديسمبر): النسخة الأولى كانت بتحوّل ميكرون→مم في التست، فعدّت عيب حقيقي في
 * البرنامج (ميكرون بتتبعت كبوصة ⇒ صفحة ٢١٠٬٠٠٠ بوصة) وهي أخضر.
 */
const MM_PER_INCH = 25.4;
function pdfSizeFromElectron(pageSize) {
  if (!pageSize || typeof pageSize === 'string') return { format: pageSize || 'A4' };
  const w = Number(pageSize.width), h = Number(pageSize.height);
  // حماية من صفحة عملاقة: قبل ما نرندر ٢ مليون مم، نقول الرقم اللي وصل غلط.
  assert.ok(w > 0 && h > 0 && w <= 100 && h <= 100,
    'المقاس اللي المنتج بعته لإلكترون مش بوصة معقولة: ' + w + '×' + h + ' — printToPDF بيقرا pageSize بالبوصة');
  return { width: (w * MM_PER_INCH) + 'mm', height: (h * MM_PER_INCH) + 'mm' };
}
/** مقاس الصفحة الفعلي من الـPDF بالمليمتر (pdfinfo). */
function pdfSizeMm(file) {
  const out = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
  const m = out.match(/Page size:\s*([\d.]+)\s*x\s*([\d.]+)\s*pts/);
  assert.ok(m, 'pdfinfo مقراش مقاس الصفحة:\n' + out);
  return { w: Number(m[1]) / 72 * 25.4, h: Number(m[2]) / 72 * 25.4, raw: out.trim().split('\n').find((l) => /Page size/.test(l)) };
}
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stmt-pdf-'));
const pdfPath = path.join(tmp, 'statement.pdf');

async function renderStatementPdf() {
  const mounted = await mountAppProvider({ bundlePath: outfile, initialData: base, dbSave: async () => ({ success: true }) });
  let captured = null;
  mounted.api.exportHtmlToPdf = async (html, fileName, pageSpec) => {
    // المقاس اللي الصفحة بعته للقناة — نفس الوسيط التالت اللي `preload.cjs` بيمرّره
    // لـ`printToPDF`. الحارس بيرندر بالمقاس ده، مش بـA4 مكتوبة بالإيد.
    captured = { html, fileName, pageSpec };
    return { success: true, path: pdfPath };
  };
  const tree = mounted.mod.Page({});
  const buttons = collect(tree).filter((n) => n.type === 'button' && n.props && typeof n.props.onClick === 'function' && /PDF/.test(textOf(n)));
  assert.ok(buttons.length > 0, 'مفيش زر تصدير PDF في صفحة كشف العميل');
  for (const b of buttons) { try { b.props.onClick(); } catch { /* زر تاني */ } await mounted.settle(40); }
  assert.ok(captured, 'الصفحة ما سلّمتش HTML للمُصدِّر — المسار مش هو مسار البرنامج');
  assert.ok(captured.html.includes('<html'), 'اللي اتسلّم مش ورقة HTML كاملة');
  // المقاس من **مسار المنتج نفسه**: نفس الـhandler اللي `preload` بينادي عليه، بنفس الوسائط.
  const ipc = await loadMainIpc();
  const { printOptions } = await ipc.call('export-html-to-pdf', captured.html, 'statement.pdf', captured.pageSpec);
  assert.ok(printOptions, 'المنتج ما ناداش printToPDF');
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(captured.html, { waitUntil: 'load', timeout: 60000 });
    await page.pdf({ path: pdfPath, printBackground: true, ...pdfSizeFromElectron(printOptions.pageSize) });
  } finally { await browser.close(); }
  const size = fs.statSync(pdfPath).size;
  assert.ok(size > 2000, 'الملف الناتج مش PDF حقيقي: ' + size + ' بايت');
  const raw = fs.readFileSync(pdfPath);
  assert.equal(raw.subarray(0, 5).toString('latin1'), '%PDF-', 'الملف الناتج مش PDF');
  const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
  const flat = text.replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '').replace(/\s+/g, ' ');
  return { text, flat, size, html: captured.html, pageSpec: captured.pageSpec, printOptions };
}

let rendered = null;
await test('الصفحة بتصدّر PDF حقيقي على القرص، والملف يبدأ بـ%PDF-', async () => {
  rendered = await renderStatementPdf();
  console.log('     حجم PDF:', rendered.size, 'بايت');
});

await test('نص الـPDF فيه عنوان الكشف واسم العميل', async () => {
  assert.ok(/كشف حساب/.test(rendered.flat), 'العنوان مش في الورق: ' + rendered.flat.slice(0, 200));
  // الاسم الأول بس: `pdftotext` بيفكّ تركيبة لام-ألف («الفلاح» تطلع «الفالح»)، فمقارنة اسم
  // فيه لام-ألف بتفشل على ورق سليم. الرقم هو اللي بيتقاس، والاسم هنا للتأكد إن الورقة للعميل ده.
  assert.ok(rendered.flat.includes('أحمد'), 'اسم العميل مش في الورق');
});

await test('نص الـPDF فيه الإجمالي 1,200.00 والمدفوع 200.00', async () => {
  assert.ok(rendered.flat.includes('1,200.00'), 'الإجمالي مش في الورق');
  assert.ok(rendered.flat.includes('200.00'), 'المدفوع مش في الورق');
});

// الرقم لازم يتقري من **كارت الرصيد** نفسه، مش من أي مكان في الورقة: صف الحركة الأخير بيحمل
// نفس الرقم، فبحث عام عن «1,000.00» بعدي حارس فاشل (مقاس: كسر +100 في المتبقي عدّى الحارس
// الأول لأنه لقى الرقم في الصف). القيمة بتتقري من السطر اللي تحت عناوين الكارت.
function balanceCard(text) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /المتبقي/.test(l));
  assert.ok(at > -1, 'كارت الرصيد مش في الورق');
  // قيم الكارت ممكن تطلع في سطر واحد أو كل قيمة في سطر (تخطيط مكدّس) — بنجمع
  // أول ٣ مبالغ بعد عنوان الكارت وقبل سطر إنشاء التقرير، بنفس الترتيب.
  const region = lines.slice(at + 1);
  const end = region.findIndex((l) => /تم إنشاء هذا التقرير/.test(l));
  const valueLine = region.slice(0, end > -1 ? end : undefined).join(' ');
  const money = [...valueLine.matchAll(/[\d,]+\.\d{2}/g)].map((m) => m[0]);
  return { remaining: money[0] || '', credit: money[1] || '', debit: money[2] || '', valueLine };
}

await test('كارت الرصيد على الورق: المتبقي 1,000.00 · المدفوع 200.00 · الإجمالي 1,200.00', async () => {
  const card = balanceCard(rendered.text);
  assert.equal(card.remaining, '1,000.00', 'المتبقي في كارت الورق غلط: ' + card.valueLine.trim());
  assert.equal(card.credit, '200.00', 'المدفوع في كارت الورق غلط: ' + card.valueLine.trim());
  assert.equal(card.debit, '1,200.00', 'الإجمالي في كارت الورق غلط: ' + card.valueLine.trim());
});

await test('نص الـPDF فيه تاريخ الحركة (ديسمبر ٢٠٢٦)', async () => {
  assert.ok(/ديسمبر/.test(rendered.flat) && /2026/.test(rendered.flat), 'التاريخ مش في الورق');
});

// ── جسم الكشف: الصفوف نفسها، من نص الـPDF ──
// الكارت لوحده مش الكشف: حارس بيقيس كارت واحد بيعدّي حتى لو الجدول فاضي (مقاس: حذف كل
// الصفوف ⇒ الورق طبع «لا توجد بيانات لعرضها» والحارس فضل أخضر).
const MONTHS = 'يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر';
// علامات الاتجاه بتتشال قبل المطابقة: `pdftotext` بيسيب محارف مخفية بين الرقم واسم الشهر.
const stripMarks = (t) => t.replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '');
const ROW_DATE = new RegExp('\\d{1,2}\\s*(?:' + MONTHS + ')\\s*\\d{4}');
const MONEY = /[\d,]+\.\d{2}/g;
const moneyOf = (l) => [...l.matchAll(MONEY)].map((m) => m[0]);
/**
 * صفوف الكشف من نص الـPDF. الصف الواحد مش سطر واحد: الخانة اللي بيلتفّ نصها بتزحزح الرصيد
 * لسطر فوق أو تحت سطر التاريخ (مقاس: صف التحصيل طلع رصيده فوقه). فالصف = سطر التاريخ
 * + أقرب سطر فيه مبلغ قبله وبعده، بشرط ما يكونش سطر تاريخ تاني.
 */
function dataRows(text) {
  const lines = stripMarks(text).split('\n');
  const isRow = (l) => ROW_DATE.test(l) && moneyOf(l).length > 0;
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i])) continue;
    const money = moneyOf(lines[i]);
    for (const dir of [-1, 1]) {
      for (let j = i + dir; j >= 0 && j < lines.length; j += dir) {
        if (ROW_DATE.test(lines[j])) break;          // دخلنا صف تاني
        const m = moneyOf(lines[j]);
        if (m.length) { money.push(...m); break; }   // أقرب سطر فيه مبلغ في الاتجاه ده
        if (lines[j].trim() === '' && Math.abs(j - i) > 4) break;
      }
    }
    rows.push({ line: lines[i].replace(/\s+/g, ' ').trim(), money });
  }
  return rows;
}

await test('جسم الكشف على الورق: ٤ صفوف حركة — مش جدول فاضي', async () => {
  const rows = dataRows(rendered.text);
  assert.equal(rows.length, 4, 'عدد صفوف الكشف على الورق ' + rows.length + ' بدل ٤: ' + JSON.stringify(rows.map((r) => r.line)));
});

await test('قيمة كل صف على الورق: ٣٠٠ · ٤٠٠ · ٥٠٠ والتحصيل ٢٠٠، والرصيد الجاري ٣٠٠ · ٧٠٠ · ١٢٠٠ · ١٠٠٠', async () => {
  const rows = dataRows(rendered.text);
  assert.equal(rows.length, 4, 'عدد الصفوف غلط قبل فحص القيم');
  // مقارنة دقيقة: كل مبالغ الصف بالحرف — «فيه كذا» بتعدّي لو الصف فيه مبلغ زيادة.
  const expect = [
    ['300.00', '300.00'],   // فاتورة ٣٠٠ والرصيد بعدها ٣٠٠
    ['400.00', '700.00'],   // فاتورة ٤٠٠ والرصيد ٧٠٠
    ['500.00', '1,200.00'], // فاتورة ٥٠٠ والرصيد ١٢٠٠
    ['200.00', '1,000.00']  // تحصيل ٢٠٠ والرصيد ١٠٠٠
  ];
  rows.forEach((r, i) => {
    assert.deepEqual([...r.money].sort(), [...expect[i]].sort(), 'مبالغ صف ' + (i + 1) + ' على الورق: ' + r.line);
  });
});

await test('الخط العربي الحقيقي مضمَّن في الـPDF (مش خط بديل)', async () => {
  const out = execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' });
  assert.ok(/NotoNaskhArabic/i.test(out), 'الـPDF مش مضمَّن فيه NotoNaskhArabic — الورق اترسم بخط بديل:\n' + out);
});

// ── المقاس: الرقم اللي المنتج بيبعته لإلكترون، مش تحويل في التست ──
await test('المقاس اللي المنتج بيبعته لإلكترون للكشف: A4 (الكشف ما بيبعتش pageSpec)', async () => {
  const pageSize = rendered.printOptions.pageSize;
  assert.equal(pageSize, 'A4', 'المنتج بعت مقاس مخصص للكشف: ' + JSON.stringify(pageSize));
  const got = pdfSizeMm(pdfPath);
  assert.ok(near(got.w, 210, 1.5) && near(got.h, 297, 1.5), 'الورق ' + got.w.toFixed(1) + '×' + got.h.toFixed(1) + ' مم مش A4 — ' + got.raw);
});

await test('الحراري ٨٠ مم: المنتج بيبعته بالبوصة (٣٫١٥) مش بالميكرون — والورق ٨٠ مم', async () => {
  const opts = { title: 'كشف', headers: ['أ'], rows: [['1']] };
  const spec = pageMicrons(INVOICE_PAGE_SPECS['80mm'], opts);
  assert.equal(spec.widthMicrons, 80000, 'pageMicrons مرجّعتش ٨٠ مم: ' + JSON.stringify(spec));
  const ipc = await loadMainIpc();
  const { printOptions } = await ipc.call('export-html-to-pdf', rendered.html, 'thermal.pdf', spec);
  const pageSize = printOptions.pageSize;
  assert.ok(pageSize && typeof pageSize === 'object', 'المنتج بعت مقاس نص مش كائن: ' + JSON.stringify(pageSize));
  // إلكترون بيقرا pageSize **بالبوصة**: ٨٠ مم = ٣٫١٤٩٦ بوصة.
  assert.ok(near(pageSize.width, 80 / 25.4, 0.01),
    'عرض الورق اللي المنتج بعته ' + pageSize.width + ' — المفروض ' + (80 / 25.4).toFixed(4) + ' بوصة (٨٠ مم). الرقم ده ميكرون مش بوصة.');
  const thermalPdf = pdfPath.replace(/\.pdf$/, '-thermal.pdf');
  const thermalHtml = applyPageSpec(rendered.html, '80mm', opts);
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(thermalHtml, { waitUntil: 'load', timeout: 60000 });
    await page.pdf({ path: thermalPdf, printBackground: true, ...pdfSizeFromElectron(pageSize) });
  } finally { await browser.close(); }
  const got = pdfSizeMm(thermalPdf);
  assert.ok(near(got.w, 80, 1.5), 'عرض الورق الحراري ' + got.w.toFixed(1) + ' مم مش ٨٠ — ' + got.raw);
  assert.ok(!near(got.w, 210, 5), 'الورق الحراري طلع A4 (' + got.w.toFixed(1) + ' مم)');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
console.log('الملف: ' + pdfPath);
process.exit(failed === 0 ? 0 : 1);
