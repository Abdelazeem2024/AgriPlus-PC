// كشف مندوب بمشهد **متسق** (الأرقام محسوبة من الدوال الحقيقية، مش مكتوبة بالإيد):
// استلام 1,000 − مرتجع 300 − مدفوع 0 = 700. وبنسخة تانية فيها مرتجع تكلفته غير معروفة.
// التشغيل: node scripts/render-rep-statement.mjs
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = '/downloads/paper-sheets';
fs.mkdirSync(outDir, { recursive: true });
const tmp = path.join(ROOT, 'node_modules', '.tmp', 'repstmt-' + process.pid + '.mjs');
fs.mkdirSync(path.dirname(tmp), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent', loader: { '.ttf': 'dataurl' }
});
const ACC = await import(tmp);
const money = (n) => Number(n).toFixed(2);
const now = '2026-12-01T00:00:00.000Z';

// مشهد متسق: نفس المستندات اللي الورق بيعرضها موجودة في البيانات
const base = {
  representatives: [{ id: 'rp1', name: 'مندوب الشركة' }],
  products: [{ id: 'p1', name: 'سماد ورقي ٥٠٠ مل', purchasePrice: 100, salePrice: 150 }],
  stockReceipts: [{ id: 'rc1', representativeId: 'rp1', representativeName: 'مندوب الشركة', date: '2026-12-02',
    items: [{ productId: 'p1', productName: 'سماد ورقي ٥٠٠ مل', quantity: 10, unitCost: 100, total: 1000 }], totalValue: 1000, paidAmount: 0 }],
  representativeReturns: [{ id: 'rr1', representativeId: 'rp1', representativeName: 'مندوب الشركة', date: '2026-12-03',
    items: [{ productId: 'p1', productName: 'سماد ورقي ٥٠٠ مل', quantity: 3, unitPrice: 100, total: 300, costAtSale: 100 }], totalValue: 300, paidAmount: 0 }],
  payments: [], invoices: [], collections: [], returns: [], customers: [], inventoryLayers: [],
  settings: { currency: 'ج.م' }
};

// نسخة تالتة: المرتجع تكلفته غير معروفة (وسم صريح) ⇒ الحكم «مش محسوم» بييجي من البيانات
const unknownCost = JSON.parse(JSON.stringify(base));
unknownCost.representativeReturns[0].items[0].costUnknown = true;
unknownCost.representativeReturns[0].items[0].costAtSale = undefined;
unknownCost.representativeReturns[0].totalValue = 0;

const build = (data, name) => {
  const bal = ACC.getRepresentativeBalance('rp1', data);
  const rows = [];
  for (const rec of data.stockReceipts) rows.push([rec.date, 'توريد بضاعة', money(ACC.getStockReceiptValue(rec, data.products))]);
  for (const ret of data.representativeReturns) {
    const v = ACC.getRepresentativeReturnValue(ret, data.products);
    rows.push([ret.date, 'مرتجع بضاعة', v == null ? 'غير معروف' : money(v)]);
  }
  for (const pay of data.payments) rows.push([pay.date, 'مدفوع للمندوب', money(pay.amount)]);
  const hand = {
    received: Number(bal.receivedValue), returned: Number(bal.returnedValue), paid: Number(bal.paid), balance: Number(bal.balance)
  };
  console.log('--- ' + name + ' ---');
  console.log('   بالإيد: توريد ' + money(hand.received) + ' − مرتجع ' + money(hand.returned) + ' − مدفوع ' + money(hand.paid) + ' = ' + money(hand.balance));
  console.log('   الكارت:  أخذ ' + money(bal.receivedValue) + ' · دفع ' + money(bal.paid) + ' · المتبقي ' + money(bal.balance));
  const unknown = data.representativeReturns.some((r) => (r.items || []).some((i) => i.costUnknown === true));
  return {
    name,
    html: null,
    rows, hand, bal, unknown
  };
};

const sheets = [build(base, 'rep-statement-consistent'), build(unknownCost, 'rep-statement-unknown-cost')];
for (const s of sheets) {
  s.html = await ACC.buildReportHtml({
    title: 'كشف حساب مندوب', companyName: 'محل الأمان',
    subtitle: 'مندوب الشركة — من 2026-12-01 إلى 2026-12-31',
    headers: ['التاريخ', 'البيان', 'القيمة'], rows: s.rows,
    balanceSummary: {
      label: ACC.statementDirectionLabel(Number(s.bal.balance), 'مندوب الشركة'),
      totalDebit: Number(s.bal.receivedValue), totalCredit: Number(s.bal.paid), remaining: Number(s.bal.balance),
      ...(s.unknown ? {
        scopeNote: 'مش محسوم — فيه 1 مستند قيمته غير معروفة، والأرقام دي للمعروف بس',
        remainingLabel: 'المتبقي المعروف'
      } : {})
    }
  }, false);
}

const puppeteer = (await import('puppeteer')).default;
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
for (const s of sheets) {
  const file = path.join(outDir, s.name + '.html');
  fs.writeFileSync(file, s.html, 'utf8');
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1400, deviceScaleFactor: 2 });
  await page.goto('file://' + file, { waitUntil: 'networkidle0' });
  await page.pdf({ path: path.join(outDir, s.name + '.pdf'), format: 'A4', printBackground: true });
  console.log('   PDF: ' + path.join(outDir, s.name + '.pdf'));
  await page.close();
}
await browser.close();
