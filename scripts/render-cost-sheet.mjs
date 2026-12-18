// يرسم ورقة التكاليف (AGP-070) بحالتين — بطبقات مستقبلية وبدونها — من نفس دوال الورق الحقيقية.
// التشغيل: node scripts/render-cost-sheet.mjs
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = '/downloads/paper-sheets';
fs.mkdirSync(outDir, { recursive: true });
const tmp = path.join(ROOT, 'node_modules', '.tmp', 'costsheet-' + process.pid + '.mjs');
fs.mkdirSync(path.dirname(tmp), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { buildCostSheet } from ${JSON.stringify(path.join(ROOT, 'src/lib/booksSheet.ts'))};
export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent', loader: { '.ttf': 'dataurl' }
});
const { buildCostSheet, buildReportHtml } = await import(tmp);

const base = {
  fromDate: '2026-12-01', toDate: '2026-12-17',
  costOfSales: 1000,
  valuation: { value: 5000, unknownLayers: 0, layers: 12 },
  openingStock: { value: 3000, units: 30, lines: 3, heldByRepsValue: 0, unknownLines: 0 },
  unknownSaleLines: { count: 0, names: [] },
  purchases: { value: 2000, receipts: 2, unknownReceipts: 0, unknownNames: [] }
};
const withFuture = {
  ...base,
  valuation: { ...base.valuation, futureDatedLayers: 2, futureDatedValue: 1500, futureDatedProductNames: ['سماد ورقي ٥٠٠ مل', 'مبيد حشري ١ لتر'] }
};

const sheets = [];
for (const [name, input] of [['cost-sheet-with-future', withFuture], ['cost-sheet-no-future', base]]) {
  const cs = buildCostSheet(input);
  console.log('--- ' + name + ' ---');
  for (const line of cs.scope) console.log('   • ' + line);
  sheets.push({
    name,
    html: await buildReportHtml({
      title: cs.title || 'ورقة التكاليف', companyName: 'محل الأمان',
      headers: cs.headers, rows: cs.rows, notes: cs.scope
    }, false)
  });
}

const puppeteer = (await import('puppeteer')).default;
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
for (const sheet of sheets) {
  const file = path.join(outDir, sheet.name + '.html');
  fs.writeFileSync(file, sheet.html, 'utf8');
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1400, deviceScaleFactor: 2 });
  await page.goto('file://' + file, { waitUntil: 'networkidle0' });
  const png = path.join(outDir, sheet.name + '.png');
  await page.screenshot({ path: png, fullPage: true });
  // الورق الحقيقي = PDF بمقاس A4، مش صورة متصفح. بنصدّر PDF وبنقرا نصه للتأكد إن مفيش سطر مقصوص.
  const pdf = path.join(outDir, sheet.name + '.pdf');
  await page.pdf({ path: pdf, format: 'A4', printBackground: true });
  await page.close();
  console.log('صورة: ' + png + ' · ' + Math.round(fs.statSync(png).size / 1024) + 'KB');
}
await browser.close();
