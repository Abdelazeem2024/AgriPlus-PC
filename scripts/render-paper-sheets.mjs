// يرسم أوراق المحل الأربعة من نفس دوال الورق الحقيقية، ويحوّلها صور PNG للمراجعة البصرية.
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
import { fileURLToPath } from 'node:url';
const { boot } = await import('../tests/helpers/repro/_harness.mjs');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const accOut = path.join(ROOT, 'node_modules', '.tmp', 'paper-acc-' + process.pid + '.mjs');
const pdfOut = path.join(ROOT, 'node_modules', '.tmp', 'paper-pdf-' + process.pid + '.mjs');
fs.mkdirSync(path.dirname(accOut), { recursive: true });
esbuild.buildSync({ stdin: { contents: 'export * from ' + JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts')) + ';', resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: accOut, logLevel: 'silent' });
esbuild.buildSync({ stdin: { contents: 'export * from ' + JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts')) + ';', resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: pdfOut, logLevel: 'silent', loader: { '.ttf': 'dataurl' } });
const ACC = await import(accOut); const PDF = await import(pdfOut);

// بيانات محل صغير حقيقي: بضاعة أول المدة ٤ دفعات + بيع + مرتجع + تحصيل + مندوب
const money = (n) => Number(n).toFixed(2);
const layers = [
  { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'open-1', date: '2026-12-01' },
  { id: 'L2', productId: 'p1', quantity: 5, unitCost: 120, receiptId: 'open-1', date: '2026-12-01' },
  { id: 'L3', productId: 'p1', quantity: 5, unitCost: 140, receiptId: 'open-1', date: '2026-12-01' },
  { id: 'L4', productId: 'p1', quantity: 5, unitCost: 0, receiptId: 'open-1', date: '2026-12-01', costUnknown: true },
  { id: 'L5', productId: 'p2', quantity: 10, unitCost: 50, receiptId: 'open-1', date: '2026-12-01' }
];
const products = [
  { id: 'p1', name: 'مبيد حشري ١ لتر', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 3, currentStock: 20, createdAt: now, updatedAt: now },
  { id: 'p2', name: 'سماد ورقي ٥٠٠ مل', unit: 'عبوة', purchasePrice: 50, salePrice: 120, minStock: 5, currentStock: 10, createdAt: now, updatedAt: now }
];
const invoices = [
  { id: 'i1', number: 'INV-1', customerId: 'c2', customerName: 'أحمد فتحي', items: [{ productId: 'p1', productName: 'مبيد حشري ١ لتر', quantity: 3, unitPrice: 300, total: 900, costAtSale: 100 }], subtotal: 900, discount: 0, total: 900, notes: '', date: '2026-12-02', createdAt: now, updatedAt: now },
  { id: 'i2', number: 'INV-2', customerId: 'c2', customerName: 'أحمد فتحي', items: [{ productId: 'p2', productName: 'سماد ورقي ٥٠٠ مل', quantity: 4, unitPrice: 120, total: 480, costAtSale: 50 }], subtotal: 480, discount: 0, total: 480, notes: '', date: '2026-12-03', createdAt: now, updatedAt: now }
];
const returns = [{ id: 'r1', number: 'RET-1', customerId: 'c2', customerName: 'أحمد فتحي', invoiceId: 'i1', items: [{ productId: 'p1', productName: 'مبيد حشري ١ لتر', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100 }], total: 300, refundAmount: 0, notes: '', date: '2026-12-04', createdAt: now, updatedAt: now }];
const collections = [{ id: 'col1', customerId: 'c2', customerName: 'أحمد فتحي', amount: 500, date: '2026-12-05', notes: '', createdAt: now }];
const stockReceipts = [{ id: 'rc1', representativeId: 'rp1', representativeName: 'مندوب الشركة', date: '2026-12-02', items: [{ productId: 'p2', productName: 'سماد ورقي ٥٠٠ مل', quantity: 10, unitCost: 100 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: now }];
db.saveAllData({
  customers: [
    { id: 'c1', name: 'عميل نقدي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now },
    { id: 'c2', name: 'أحمد فتحي', phone: '01000000000', address: 'القاهرة', region: 'المعادي', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }
  ],
  representatives: [{ id: 'rp1', name: 'مندوب الشركة', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products, invoices, returns, collections, stockReceipts, representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: layers, openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل الأمان', companyName: 'محل الأمان', phone: '0100', address: 'القاهرة', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const data = db.loadAllData();
const outDir = '/downloads/paper-sheets';
fs.mkdirSync(outDir, { recursive: true });
const sheets = [];

// ١) ورقة الأرباح
const sum = ACC.getProfitSummary(data.invoices, data.returns, data.products);
sheets.push({ name: 'profits', html: await PDF.buildReportHtml({
  title: 'تقرير الأرباح', companyName: 'محل الأمان', subtitle: 'من 2026-12-01 إلى 2026-12-31',
  headers: ['البيان', 'القيمة'],
  rows: [['إجمالي المبيعات', money(sum.sales)], ['تكلفة البضاعة المباعة', money(sum.cost)], ['قيمة المرتجعات', money(sum.returnsTotal)], ['تكلفة المرتجعات', money(sum.returnsCost)], ['صافي الربح المعروف', money(sum.netProfit)]],
  totalsRowIndex: 4,
  // ١٧ ديسمبر (ملاحظة المالك): الكارت لازم يتطابق بالآلة الحاسبة وبكلام أرباح، مش كلام كشف عميل.
  balanceSummary: {
    label: 'صافي الربح المعروف',
    debitLabel: 'المبيعات بعد المرتجعات',
    creditLabel: 'التكلفة بعد المرتجعات',
    totalDebit: Number(sum.sales) - Number(sum.returnsTotal),
    totalCredit: Number(sum.cost) - Number(sum.returnsCost),
    remaining: Number(sum.netProfit),
    remainingLabel: 'صافي الربح المعروف'
  }
}, false) });

// ٢) كشف العميل
const cust = data.customers.find((c) => c.id === 'c2');
const custRows = [
  ...data.invoices.filter((i) => i.customerId === 'c2').map((i) => [i.date, 'فاتورة ' + i.number, money(i.total), '—']),
  ...data.returns.filter((r) => r.customerId === 'c2').map((r) => [r.date, 'خصم على الحساب (مرتجع)', '—', money(r.total)]),
  ...data.collections.filter((c) => c.customerId === 'c2').map((c) => [c.date, 'تحصيل نقدي', '—', money(c.amount)])
].sort((a, b2) => String(a[0]).localeCompare(String(b2[0])));
const custBalance = ACC.getCustomerBalance(cust, data);
sheets.push({ name: 'customer-statement', html: await PDF.buildReportHtml({
  title: 'كشف حساب عميل', companyName: 'محل الأمان', subtitle: cust.name + ' — من 2026-12-01 إلى 2026-12-31',
  headers: ['التاريخ', 'البيان', 'مدين', 'دائن'], rows: custRows,
  balanceSummary: {
    label: Number(custBalance) > 0 ? 'إجمالي المديونية على العميل' : (Number(custBalance) < 0 ? 'رصيد دائن للعميل' : 'الحساب مسدَّد'),
    totalDebit: custRows.reduce((s, r) => s + Number(r[2] === '—' ? 0 : r[2]), 0),
    totalCredit: custRows.reduce((s, r) => s + Number(r[3] === '—' ? 0 : r[3]), 0),
    remaining: custBalance
  }
}, false) });

// ٣) كشف المندوب
const repCalc = ACC.getRepresentativeBalance('rp1', data);
const rep = data.representatives.find((r) => r.id === 'rp1');
sheets.push({ name: 'rep-statement', html: await PDF.buildReportHtml({
  title: 'كشف حساب مندوب', companyName: 'محل الأمان', subtitle: rep.name + ' — من 2026-12-01 إلى 2026-12-31',
  headers: ['التاريخ', 'البيان', 'القيمة'],
  rows: [['2026-12-02', 'توريد بضاعة', money(repCalc.receivedValue)], ['2026-12-02', 'مدفوع للمندوب', money(repCalc.paid)]],
  balanceSummary: { label: ACC.statementDirectionLabel(Number(repCalc.balance), rep.name), totalDebit: Number(repCalc.receivedValue), totalCredit: Number(repCalc.paid), remaining: Number(repCalc.balance) }
}, false) });

// ٣ب) كشف مندوب فيه مستند بتكلفة غير معروفة — الحكم والخانة بييجوا من الصفحة (tip31)
sheets.push({ name: 'rep-statement-unknown', html: await PDF.buildReportHtml({
  title: 'كشف حساب مندوب', companyName: 'محل الأمان', subtitle: rep.name + ' — من 2026-12-01 إلى 2026-12-31',
  headers: ['التاريخ', 'البيان', 'القيمة'],
  rows: [['2026-12-02', 'توريد بضاعة', money(repCalc.receivedValue)], ['2026-12-03', 'مرتجع بضاعة', money(300)], ['2026-12-04', 'مدفوع للمندوب', money(repCalc.paid)]],
  balanceSummary: {
    label: ACC.statementDirectionLabel(Number(repCalc.balance), rep.name),
    totalDebit: Number(repCalc.receivedValue), totalCredit: Number(repCalc.paid), remaining: Number(repCalc.balance),
    scopeNote: 'مش محسوم — فيه 1 مستند قيمته غير معروفة، والأرقام دي للمعروف بس',
    remainingLabel: 'المتبقي المعروف'
  }
}, false) });

// ٤) ورقة الأصناف
const stock = ACC.buildStockReportRows(data.products, data.inventoryLayers);
sheets.push({ name: 'items-sheet', html: await PDF.buildReportHtml({
  title: 'ورقة الأصناف والمخزون', companyName: 'محل الأمان', landscape: true, firstColumnEmphasis: true, headers: stock.headers, colWidths: [30, 7, 7, 8, 6, 6, 7, 8, 8, 8, 8], rows: stock.rows.map((r) => r.map((c) => (typeof c === 'number' ? money(c) : String(c))))
}, false) });

const puppeteer = (await import('puppeteer')).default;
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
for (const sheet of sheets) {
  const file = path.join(outDir, sheet.name + '.html');
  fs.writeFileSync(file, sheet.html, 'utf8');
  const page = await browser.newPage();
  await page.setViewport({ width: sheet.name === 'items-sheet' ? 1280 : 900, height: 1200, deviceScaleFactor: 2 });
  await page.goto('file://' + file, { waitUntil: 'networkidle0' });
  const png = path.join(outDir, sheet.name + '.png');
  await page.screenshot({ path: png, fullPage: true });
  // الورق الحقيقي = PDF بمقاس A4. الصور من المتصفح بتضلّل لما العرض يبقى أضيق من الورقة.
  await page.pdf({ path: path.join(outDir, sheet.name + '.pdf'), format: 'A4', printBackground: true });
  await page.close();
  console.log('صورة: ' + png + ' · ' + Math.round(fs.statSync(png).size / 1024) + 'KB');
}
await browser.close();
console.log('الأرقام: مبيعات=' + money(sum.sales) + ' تكلفة=' + money(sum.cost) + ' ربح=' + money(sum.netProfit) + ' · رصيد العميل=' + money(custBalance) + ' · رصيد المندوب=' + money(repCalc.balance));
process.exit(0);
