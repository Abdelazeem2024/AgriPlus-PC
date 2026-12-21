/**
 * باند B4 (P1–P13 شاشات/ورق) + B5 (صورة إعلان، عدّاد تجربة، تحيات، بلا شرح).
 * أمثلة محسوبة: فاتورة 400 بلا خصم على رول ⇒ صافي بس؛ بخصم 50 ⇒ إجمالي+خصم+صافي.
 * إكسل: ‎-1,250.00 ر.س ⇒ رقم -1250 بتنسيق ر.س، و«150-200» ⇒ موسوم غير مقروء.
 * مساعد: «سماد بكام» غموض لا اختيار صامت، «بكام سماد ب» سعر، «سعر مبيد» سعر الصنف الوحيد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { importTs } from './helpers/repro/_harness.mjs';
import { signAnnouncements, canonicalAnnouncements } from '../tools/sign-announcements.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const src = (p) => fs.readFileSync(p, 'utf8');

import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b4b5-'));
const libBundle = path.join(tmp, 'lib.mjs');
esbuild.buildSync({
  stdin: {
    contents: `
      export * as PDF from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};
      export * as INV from ${JSON.stringify(path.join(ROOT, 'src/lib/invoicePrint.ts'))};
      export * as ANN from ${JSON.stringify(path.join(ROOT, 'src/lib/announcements.ts'))};
      export * as XL from ${JSON.stringify(path.join(ROOT, 'src/lib/excelExport.ts'))};
      export * as FT from ${JSON.stringify(path.join(ROOT, 'src/lib/fieldTexts.ts'))};
      export * as UT from ${JSON.stringify(path.join(ROOT, 'src/lib/utils.ts'))};
      export * as AM from ${JSON.stringify(path.join(ROOT, 'src/lib/amounts.ts'))};
    `, resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: libBundle, logLevel: 'error',
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' }
});
const { PDF, INV, ANN, XL, FT, UT, AM } = await import(pathToFileURL(libBundle).href);
const Q = await importTs(ROOT, 'src/lib/ai/queryExecutor.ts');

const D = '2026-12-01';
const invData = (size, currency = 'ر.س') => ({
  settings: { name: 'محل', phone: '', address: '', currency, invoicePaperSize: size },
  customers: [{ id: 'c1', name: 'عميل أ', openingBalance: 0 }],
  invoices: [], returns: [], collections: []
});
const mkInv = (over = {}) => ({
  id: 'i1', number: 'INV-9', customerId: 'c1', customerName: 'عميل أ',
  items: [{ productId: 'p1', productName: 'سماد ب', quantity: 2, unitPrice: 200, total: 400 }],
  subtotal: 400, discount: 0, total: 400, notes: '', date: D, createdAt: D, ...over
});

await test('P1+P2+P3: سطر تعريف في thead، إجماليات tbody منفصل break-inside، علامة fixed', async () => {
  const html = await PDF.buildReportHtml({
    title: 'كشف حساب — عميل أ', subtitle: 'العميل: عميل أ',
    headers: ['التاريخ', 'المبلغ'], rows: [['x', '1'], ['الإجمالي', '400'], ['الصافي', '400']],
    totalsStartIndex: 1, totalsRowIndex: 2
  }, false);
  assert.match(html, /<thead><tr class="identity-row"><th colspan="2">كشف حساب — عميل أ — العميل: عميل أ<\/th><\/tr>/);
  assert.match(html, /<tbody class="totals-body">/);
  assert.doesNotMatch(html, /<tfoot/);
  assert.match(html, /tbody\.totals-body \{ break-inside: avoid/);
  assert.match(html, /\.watermark \{\s*\/\*[^]*?position: fixed;/);
});

await test('P4: رول بلا خصم صافي بس وعملة مرة في الملاحظات؛ بخصم إجمالي+خصم+صافي', () => {
  const roll = INV.buildInvoiceSheet(mkInv(), invData('80mm')).options;
  const labels = roll.rows.map(r => r[0]);
  assert.deepEqual(labels, ['سماد ب', 'الصافي']);
  assert.equal((roll.notes.join(' ').match(/ر\.س/g) || []).length, 1, roll.notes.join(' | '));
  assert.equal(roll.identityLine, 'فاتورة INV-9 — العميل: عميل أ');
  const disc = INV.buildInvoiceSheet(mkInv({ discount: 50, total: 350 }), invData('80mm')).options;
  assert.deepEqual(disc.rows.map(r => r[0]), ['سماد ب', 'الإجمالي', 'الخصم', 'الصافي']);
  assert.equal(disc.totalsStartIndex, 1);
  const a4 = INV.buildInvoiceSheet(mkInv(), invData('A4')).options;
  assert.match(a4.rows[1][3], /400\.00 ر\.س/);
});

await test('P5+P6+P11: تقارير — ورق منسق/إكسل خام، مخزون+مصروفات PDF أفقي، أسماء عربية بتاريخ وامتداد', () => {
  const r = src('src/pages/Reports.tsx');
  assert.match(r, /salesExcelRows[\s\S]*?slice\(0, 10\)/);
  assert.match(r, /formatDate\(inv\.date\)/);
  assert.match(r, /exportStockPdf[\s\S]*?orientation: 'landscape'[\s\S]*?colWidths:/);
  assert.match(r, /exportExpensesPdf/);
  assert.match(r, /onClick=\{exportStockPdf\}/);
  assert.match(r, /onClick=\{exportExpensesPdf\}/);
  for (const name of ['تقرير-المبيعات-', 'تقرير-المخزون-', 'تقرير-المصروفات-', 'حركة-المخزون-', 'مرتجعات-المندوبين-']) {
    assert.ok(r.includes(name), name);
  }
  assert.doesNotMatch(r, /`sales-|`stock-|`movements-|`rep-returns-|'expenses'\)/);
  const pdf = src('src/lib/pdf.ts');
  assert.match(pdf, /colWidths: opts\.colWidths/);
});

await test('P7: عملة المحل الحالية في formatMoney وmoneyCellText وبطاقة الرصيد', async () => {
  UT.setCurrentShopCurrency('ر.س');
  assert.equal(UT.formatMoney(1250), '1,250.00 ر.س');
  assert.equal(AM.moneyCellText(-50), '\u200E-50.00 ر.س');
  const html = await PDF.buildReportHtml({
    title: 'كشف', headers: ['x'], rows: [['y']], currency: 'ر.س',
    balanceSummary: { label: 'رصيد', totalDebit: 400, totalCredit: 500, remaining: 100, remainingLabel: 'رصيد دائن للعميل' }
  }, false);
  assert.match(html, /400\.00 ر\.س/);
  UT.setCurrentShopCurrency('ج.م');
});

await test('P13: إكسل أرقام خام، سالب رقم، غير مقروء موسوم، تنسيق عملة المحل', () => {
  const { aoa, moneyCells, moneyFormat } = XL.buildExcelSheetData(
    [['التاريخ', 'المبلغ'], ['2026-12-01', '\u200E-1,250.00 ر.س'], ['2026-12-02', '«150-200»'], ['2026-12-03', 300]],
    { currency: 'ر.س', moneyColumns: [1] }
  );
  assert.equal(aoa[1][1], -1250);
  assert.equal(aoa[2][1], '«150-200» (غير مقروء)');
  assert.equal(aoa[3][1], 300);
  assert.equal(moneyFormat, '#,##0.00 "ر.س"');
  assert.deepEqual(moneyCells, [{ r: 1, c: 1 }, { r: 3, c: 1 }]);
});

await test('P12: رسائل صفر/سالب بتسمي المشكلة', () => {
  assert.match(FT.quantityProblemMessage('عدد العبوات', 0), /صفر/);
  assert.match(FT.quantityProblemMessage('عدد العبوات', -2), /سالبة \(-2\)/);
  assert.match(FT.priceProblemMessage('سعر البيع', -5), /سعر البيع سالب \(-5\)/);
  assert.match(FT.amountProblemMessage('مبلغ التحصيل', 0), /صفر/);
  assert.doesNotMatch(src('src/pages/NewInvoice.tsx'), /أدخل عدد العبوات المباعة|appAlert\('أدخل سعر البيع'\)/);
});

// ── المساعد P8/P9/P10 + تحيات ──
const prod = (id, name, stock, sale) => ({
  id, name, tradeName: '', unit: 'كيس', purchasePrice: 100, salePrice: sale,
  minStock: 0, currentStock: stock, createdAt: D, updatedAt: D
});
const aiData = {
  customers: [], representatives: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], expenses: [],
  products: [prod('p1', 'سماد ب', 13, 150), prod('p2', 'سماد أ', 2, 120), prod('p3', 'مبيد حشري', 0, 80)],
  invoices: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ر.س', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, trialStart: D
};
const ask = (q) => Q.runAssistantQuerySync(q, aiData, { now: new Date('2026-12-14T10:00:00Z') }).result;

await test('P8+P9: بكام=سعر، جزئي غامض يتوضح، جزئي وحيد يطابق، أرقام لاتينية', () => {
  assert.equal(ask('بكام سماد ب').intent, 'product_price');
  assert.equal(ask('سماد ب بكام').intent, 'product_price');
  assert.match(String(ask('سعر سماد ب').summary), /الرصيد الحالي 13 كيس/);
  assert.doesNotMatch(JSON.stringify(ask('سعر سماد ب')), /[٠-٩]/);
  const amb = ask('سماد بكام');
  assert.equal(amb.intent, 'product_price');
  assert.match(String(amb.title), /أكثر من صنف/);
  assert.equal(ask('سعر مبيد').intent, 'product_price');
  assert.match(String(ask('سعر مبيد').summary), /مبيد حشري/);
  assert.equal(ask('مخزون سماد ب').intent, 'product_stock');
});

await test('P9: ازاي + فعل تشغيلي = مساعدة بموضوعها', () => {
  assert.equal(ask('ازاي أعمل فاتورة').intent, 'operational_help');
  assert.match(String(ask('ازاي أضيف عميل').title), /إضافة عميل/);
  assert.match(String(ask('كيف أضيف صنف').title), /إضافة صنف/);
  assert.equal(ask('ازاي أحسب الربح').intent, 'operational_help');
});

await test('P10: صفر ومثنى وصفة مطابقة', () => {
  assert.match(String(ask('كام صنف متاح').summary), /يوجد صنفان متاحان/);
  assert.match(String(ask('مبيعات النهارده').summary), /من دون فواتير/);
  assert.doesNotMatch(String(ask('مبيعات النهارده').summary), /0 فاتورة/);
});

await test('تحيات كل الأشكال بتترد', () => {
  for (const q of ['السلام عليكم', 'صباح الخير', 'مساء الخير', 'أخبارك إيه', 'ازيك', 'عامل ايه', 'مرحبا', 'هلا', 'نهارك سعيد', 'صباح الخير ازيك']) {
    const r = ask(q);
    assert.equal(r.understood, true, q);
    assert.equal(r.title, 'أهلاً بيك', q);
  }
});

await test('B5 صورة إعلان: توقيع الأداة يتحقق، تبديل الصورة يكسره، http مرفوض، قديم بلا صورة صالح', async () => {
  const seed = crypto.randomBytes(32).toString('hex');
  const withImg = [{ id: 'a1', title: 'عرض', body: 'نص', date: '2026-12-18', imageUrl: 'https://abdelazeem2024.github.io/AgriPlus-Announcements/x.png' }];
  const { file, pubHex } = signAnnouncements(withImg, seed);
  assert.equal(await ANN.verifyAnnouncements(file.announcements, file.signature, pubHex), true);
  const tampered = [{ ...withImg[0], imageUrl: 'https://abdelazeem2024.github.io/AgriPlus-Announcements/y.png' }];
  assert.equal(await ANN.verifyAnnouncements(tampered, file.signature, pubHex), false);
  assert.equal(ANN.canonicalAnnouncements(withImg), canonicalAnnouncements(withImg));
  assert.throws(() => signAnnouncements([{ ...withImg[0], imageUrl: 'http://example.com/x.png' }], seed), /https/);
  assert.equal(ANN.isValidAnnouncementImageUrl('http://example.com/x.png'), false);
  assert.equal(ANN.isValidAnnouncementImageUrl('https://example.com/x.png'), false, 'أصل أجنبي مرفوض (CSP مضيّقة)');
  assert.match(src('index.html'), /img-src 'self' data: blob: https:\/\/abdelazeem2024\.github\.io;/);
  assert.match(src('index.html'), /connect-src 'self' https:\/\/abdelazeem2024\.github\.io;/);
  const old = signAnnouncements([{ id: 'a0', title: 'قديم', body: '', date: '2026-12-01' }], seed);
  assert.equal(await ANN.verifyAnnouncements(old.file.announcements, old.file.signature, pubHex), true);
  const top = src('src/components/TopBar.tsx');
  assert.ok(top.indexOf('a.imageUrl') < top.indexOf('{a.title}'), 'الصورة فوق النص في الجرس');
});

await test('B5 عدّاد تجربة حرفي مرة واحدة أعلى الشاشة + بلا فقرات شرح', () => {
  const dash = src('src/pages/Dashboard.tsx');
  assert.doesNotMatch(dash, /data-trial-countdown|licenseBadge\(/);
  assert.match(src('src/components/TopBar.tsx'), /licenseBadge\([\s\S]*?badge\.label/);
  assert.doesNotMatch(src('src/pages/Reports.tsx'), /ملخصات محاسبية \+ تصدير/);
  assert.doesNotMatch(src('src/components/OpeningInventoryModal.tsx'), /تتيح لك هذه الشاشة/);
  assert.doesNotMatch(src('src/pages/Rewards.tsx'), /تُحتسب الدعوة بعد تسجيل/);
});

console.log(`\nB4/B5 guard: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
