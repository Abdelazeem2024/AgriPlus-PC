/**
 * حارس ورق حقيقي — كشف حساب **المندوب**: PDF فعلي، ونصه هو المقيس.
 *
 * المندوب بياخد كشفه وبيتحاسب عليه. فالورق لازم يقول نفس اللي الشاشة بتقوله: إجمالي البضاعة
 * المستلمة، والمرتجعات+المدفوعات، والمتبقي، والاتجاه (مين مدين لمين). **أي فرق بين الشاشة
 * والورق = فلوس بتتطالب غلط.**
 *
 * اللي بيعمله: بيركّب صفحة `RepresentativeStatement` الحقيقية، يدوس زر تصدير PDF الحقيقي
 * (`handleExportPdf` → `exportReportPdf` → `buildReportHtml`)، يمسك الـHTML اللي الصفحة
 * سلّمته للمُصدِّر على حدود الـIPC، يرندره Chromium، يطلع PDF على القرص، ويقرا نصه بـ`pdftotext`.
 * وبيقارن أرقام الورق بأرقام الشاشة المرسومة.
 *
 * حدّ القياس: الرندر بـChromium مش إلكترون نفسه (إلكترون مش مثبّت في الشجرة). اللي مش مقيس:
 * الطابعة الورقية وحوارات ويندوز.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-rep-pdf-'));
const pageSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'RepresentativeStatement.tsx'), 'utf8');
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
const router = path.join(dir, 'router.js');
fs.writeFileSync(router, "export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({ id: 'r1' });\nexport const useLocation = () => ({ pathname: '/representatives/r1/statement', search: '' });\n");
const jspdfStub = path.join(dir, 'jspdf-stub.js');
fs.writeFileSync(jspdfStub, "export function jsPDF() { throw new Error('jsPDF اتنادى — مسار التصدير مش المفروض يستخدمه'); }\nexport default { jsPDF };\n");
const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, [
  `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};`,
  `export { default as Page } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'RepresentativeStatement.tsx'))};`,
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
  // الخط الحقيقي: `empty` بيحزم الخط فاضي فتلاقي الورق بخط بديل (مقاس: ١٥٧٩٠١ ⇒ ٢٥٧٣٥٢ بايت بعد ما بقى dataurl).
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

const OLD = '2026-12-01T09:00:00.000Z';
const REP = { id: 'r1', name: 'مندوب النيل', phone: '01001234567', region: 'طنطا', notes: '', active: true, createdAt: OLD, updatedAt: OLD };
const P = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD };
// بضاعة مستلمة ٥٠٠ · مرتجع ١٠٠ · دفعة ٢٠٠ ⇒ الرصيد ٢٠٠ (المحل مدين للمندوب)
const RECEIPT = {
  id: 'sr1', representativeId: 'r1', representativeName: 'مندوب النيل', date: '2026-12-01', totalValue: 500,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }], notes: '', createdAt: OLD
};
const RETURN = {
  id: 'rr1', representativeId: 'r1', representativeName: 'مندوب النيل', date: '2026-12-02', totalValue: 100,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 50, costAtSale: 50 }], notes: '', createdAt: OLD
};
const PAY = { id: 'pay1', representativeId: 'r1', representativeName: 'مندوب النيل', date: '2026-12-03', amount: 200, notes: '', createdAt: OLD };
const base = {
  customers: [], representatives: [REP], products: [P], invoices: [], collections: [], returns: [],
  stockReceipts: [RECEIPT], inventoryLayers: [], representativeReturns: [RETURN], payments: [PAY],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  trialStart: new Date(Date.now() - 2 * 86400000).toISOString(),
  license: { activated: true, type: 'permanent', machineId: 'A' },
  settings: { name: 'شركة النيل للمبيدات', phone: '01000000000', address: 'طنطا', logo: '', currency: 'ج.م', profitPassword: '' }
};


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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rep-stmt-pdf-'));
const pdfPath = path.join(tmp, 'statement.pdf');
const stripMarks = (t) => t.replace(/[\u200e\u200f\u202a-\u202e\u061c]/g, '');
const MONEY = /[\d,]+\.\d{2}/g;
const moneyOf = (l) => [...l.matchAll(MONEY)].map((m) => m[0]);

async function renderRepStatement(dataOverrides = {}) {
  const mounted = await mountAppProvider({ bundlePath: outfile, initialData: { ...base, ...dataOverrides }, dbSave: async () => ({ success: true }) });
  let captured = null;
  mounted.api.exportHtmlToPdf = async (html, fileName, pageSpec) => {
    // المقاس اللي الصفحة بعته للقناة — نفس الوسيط التالت اللي `preload.cjs` بيمرّره
    // لـ`printToPDF`. الحارس بيرندر بالمقاس ده، مش بـA4 مكتوبة بالإيد.
    captured = { html, fileName, pageSpec };
    return { success: true, path: pdfPath };
  };
  const tree = mounted.mod.Page({});
  const buttons = collect(tree).filter((n) => n.type === 'button' && n.props && typeof n.props.onClick === 'function' && /PDF/.test(textOf(n)));
  assert.ok(buttons.length > 0, 'مفيش زر تصدير PDF في صفحة كشف المندوب');
  for (const b of buttons) { try { b.props.onClick(); } catch { /* زر تاني */ } await mounted.settle(40); }
  assert.ok(captured, 'الصفحة ما سلّمتش HTML للمُصدِّر — المسار مش هو مسار البرنامج');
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
  assert.equal(fs.readFileSync(pdfPath).subarray(0, 5).toString('latin1'), '%PDF-', 'الملف الناتج مش PDF');
  const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
  const screenText = textOf(mounted.mod.Page({})).replace(/\s+/g, ' ');
  return { text, flat: stripMarks(text).replace(/\s+/g, ' '), size, screenText, html: captured.html, pageSpec: captured.pageSpec, printOptions };
}

let rendered = null;
await test('الصفحة بتصدّر PDF حقيقي على القرص، والملف يبدأ بـ%PDF-', async () => {
  rendered = await renderRepStatement();
  console.log('     حجم PDF:', rendered.size, 'بايت');
});

await test('نص الـPDF فيه عنوان كشف المندوب واسمه', async () => {
  assert.ok(/كشف حساب مندوب/.test(rendered.flat), 'العنوان مش في الورق: ' + rendered.flat.slice(0, 200));
  assert.ok(rendered.flat.includes('مندوب النيل'), 'اسم المندوب مش في الورق');
});

const MONTHS = 'يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر';
// السنة ممكن تلتف لسطر تاني في كشف المندوب (٧ أعمدة) — فالصف بيتعرف باليوم والشهر،
// وشرط وجود مبلغ على نفس السطر هو اللي بيطلّع التذييل بره.
const ROW_DATE = new RegExp('\\d{1,2}\\s*(?:' + MONTHS + ')');
/** صفوف الكشف: سطر التاريخ + أقرب سطر فيه مبلغ قبله/بعده (الخلية اللي بيلتف نصها بتزحزح الرصيد). */
function dataRows(text) {
  const lines = stripMarks(text).split('\n');
  const isRow = (l) => ROW_DATE.test(l) && moneyOf(l).length > 0;
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i])) continue;
    const money = moneyOf(lines[i]);
    for (const dir of [-1, 1]) {
      for (let j = i + dir; j >= 0 && j < lines.length; j += dir) {
        if (ROW_DATE.test(lines[j])) break;
        const m = moneyOf(lines[j]);
        if (m.length) { money.push(...m); break; }
        if (lines[j].trim() === '' && Math.abs(j - i) > 4) break;
      }
    }
    rows.push({ line: lines[i].replace(/\s+/g, ' ').trim(), money });
  }
  return rows;
}

/** كارت الملخص: القيم من السطر اللي تحت العناوين، مش من أي مكان في الورقة. */
function summaryCard(text) {
  const lines = stripMarks(text).split('\n');
  const at = lines.findIndex((l) => /المتبقي/.test(l));
  assert.ok(at > -1, 'كارت الملخص مش في الورق');
  // (١٤ ديسمبر) نص الحكم بقى أطول (فيه السبب بين قوسين) فبياخد سطر لوحده — السطر اللي فيه
  // الأرقام هو أول سطر بعده فيه **مبلغين على الأقل**، مش أول سطر فيه رقم.
  const valueLine = lines.slice(at + 1).find((l) => moneyOf(l).length >= 2) || '';
  const money = moneyOf(valueLine);
  return { remaining: money[0] || '', credit: money[1] || '', debit: money[2] || '', valueLine };
}

await test('جسم الكشف على الورق: ٣ صفوف حركة (استلام · مرتجع · دفعة)', async () => {
  const rows = dataRows(rendered.text);
  assert.equal(rows.length, 3, 'عدد صفوف كشف المندوب على الورق ' + rows.length + ' بدل ٣: ' + JSON.stringify(rows.map((r) => r.line)));
});

await test('قيمة كل صف على الورق: ٥٠٠ مدين · ١٠٠ دائن · ٢٠٠ دائن، والرصيد الجاري ٥٠٠ · ٤٠٠ · ٢٠٠', async () => {
  const rows = dataRows(rendered.text);
  assert.equal(rows.length, 3, 'عدد الصفوف غلط قبل فحص القيم');
  // مقارنة **دقيقة** لكل صف: كل مبالغ الصف بالحرف. «فيه 500.00» بتعدّي لو الصف فيه مبلغ
  // زيادة (مقاس: مدين الصف بقى 501.00 والحارس فضل أخضر لأن الرصيد 500.00 لسه موجود).
  const expect = [
    ['500.00', '500.00'],   // استلام ٥٠٠ والرصيد ٥٠٠
    ['100.00', '400.00'],   // مرتجع ١٠٠ والرصيد ٤٠٠
    ['200.00', '200.00']    // دفعة ٢٠٠ والرصيد ٢٠٠
  ];
  rows.forEach((r, i) => {
    assert.deepEqual([...r.money].sort(), [...expect[i]].sort(), 'مبالغ صف ' + (i + 1) + ' على الورق: ' + r.line);
  });
});

await test('الإجماليات اللي المندوب بيتحاسب بيها على الورق: ٥٠٠ · ٣٠٠ · ٢٠٠', async () => {
  const card = summaryCard(rendered.text);
  assert.equal(card.debit, '500.00', 'إجمالي البضاعة المستلمة على الورق غلط: ' + card.valueLine.trim());
  assert.equal(card.credit, '300.00', 'إجمالي المرتجعات+المدفوعات على الورق غلط: ' + card.valueLine.trim());
  assert.equal(card.remaining, '200.00', 'المتبقي على الورق غلط: ' + card.valueLine.trim());
  assert.doesNotMatch(rendered.flat, /المستحق للمحل على المندوب/);
  assert.match(rendered.flat, /المستحق للمندوب على المحل/, 'الورق مش بيقول مين مدين لمين: ' + rendered.flat.slice(0, 400));
});

await test('الورق = الشاشة: نفس الأرقام في المرسوم على الشاشة', async () => {
  // الشاشة: كارت «الرصيد المتبقي» والقيم اللي جنبه.
  assert.ok(rendered.screenText.includes('500.00'), 'الشاشة مش بتقول 500.00 — نص الشاشة: ' + rendered.screenText.slice(0, 400));
  assert.ok(rendered.screenText.includes('300.00'), 'الشاشة مش بتقول 300.00');
  assert.ok(rendered.screenText.includes('200.00'), 'الشاشة مش بتقول 200.00');
  const card = summaryCard(rendered.text);
  for (const v of [card.debit, card.credit, card.remaining]) {
    assert.ok(rendered.screenText.includes(v), 'رقم على الورق (' + v + ') مش على الشاشة — فرق بين الشاشة والورق');
  }
});

await test('الخط العربي الحقيقي مضمَّن في الـPDF (مش خط بديل)', async () => {
  const out = execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' });
  assert.ok(/NotoNaskhArabic/i.test(out), 'الـPDF مش مضمَّن فيه NotoNaskhArabic — الورق اترسم بخط بديل:\n' + out);
});

// ── الحالة اللي كانت بلا حارس رسم: مستند قيمته غير معروفة ──
// قبل كده كان الحارس النصي بيقول «الصفحة بتبعت scopeNote» — وده مش إثبات إن الورق بيطبعه.
const UNKNOWN_RECEIPT = {
  id: 'sr2', representativeId: 'r1', representativeName: 'مندوب النيل', date: '2026-12-05', totalValue: null,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 3, unitCost: null }], notes: 'سعرها مش مقروء', createdAt: OLD
};
let unknownRendered = null;
await test('مستند مجهول ⇒ الورق بيقول «مش محسوم» و«المتبقي المعروف»، والرقم مش صفر', async () => {
  unknownRendered = await renderRepStatement({ stockReceipts: [RECEIPT, UNKNOWN_RECEIPT], __tag: 'unknown' });
  assert.match(unknownRendered.flat, /مش محسوم/, 'الورق مش بيقول «مش محسوم» مع مستند مجهول: ' + unknownRendered.flat.slice(-500));
  assert.match(unknownRendered.flat, /المتبقي المعروف/, 'الورق مش بيسمّي الخانة «المتبقي المعروف»');
  assert.ok(!/المتبقي \(الرصيد الحالي\)/.test(unknownRendered.flat), 'الورق لسه بيقول «الرصيد الحالي» وفيه مجهول');
  assert.match(unknownRendered.flat, /غير معروف/, 'المتبقي المفروض «غير معروف» مش رقم');
  // والشاشة بتقول نفس الحكم — مش الورق بس.
  assert.ok(unknownRendered.screenText.includes('مش محسوم'), 'الشاشة مش بتقول «مش محسوم»: ' + unknownRendered.screenText.slice(0, 300));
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
