/**
 * المرحلة 4 · بند 14: ورقة فاتورة البيع.
 *
 * بيثبت الحالات اللي اتقاست على الشجرة، وكل حالة ليها شرط قبول برقم:
 *   ١. A4 (الافتراضي)      ⇒ `@page { size: A4; margin: 12mm; }` + سكربت الطباعة التلقائي
 *   ٢. A5 (بارامتر واحد)   ⇒ `@page { size: A5; margin: 8mm; }` وبلا سكربت طباعة في وضع التصدير
 *   ٣. الخط العربي          ⇒ `@font-face` مضمَّن في نفس الورقة (نفس محرك التقارير)
 *   ٤. مدفوع/متبقي          ⇒ 150.00 و250.00، والتحصيل اللي على فاتورة تانية **مش محسوب**
 *   ٥. الصفوف والإجماليات   ⇒ ٥ صفوف، صف الإجماليات = آخر صف، والخصم بالسالب
 *   ٦. سطر مبلغه مش رقم    ⇒ رفض برسالة تسمّي السطر
 *   ٧. بنود تالفة          ⇒ رفض
 *   ٨. فاتورة بلا سطور     ⇒ رفض
 *   ٩. مفيش قناة طباعة     ⇒ رفض برسالة «الطباعة غير متاحة»، ومفيش استثناء
 *
 * وطبقة المقاس (المقاس من الإعدادات، مش من الكود):
 *  ١٠. إعدادات بلا مقاس / قيمة غريبة ⇒ A4
 *  ١١. A5 من الإعدادات            ⇒ `@page` A5 بهامش ٨ مم وخط أصغر وهامش تصدير ٠
 *  ١٢. ٨٠ مم من الإعدادات          ⇒ `@page` بعرض ٨٠ مم وطول محسوب، والعلامة المائية متشالة
 *  ١٣. طول الرول                  ⇒ بيكبر مع السطور (مش مقاس ثابت)
 *  ١٤. القايمة في الإعدادات         ⇒ A4 · A5 · 80mm بالظبط، و٥٨ مم مش مكتوب
 *  ١٥. كل مقاس في الخريطة          ⇒ بيطلع ورقة بمقاسه وهامشه وخطه
 *
 * التشغيل: node tests/phase4-item-14-invoice-sheet.test.mjs
 * (زي باقي التستات: بيباندل الملف المستهدف بـesbuild وبعدها بينادي الدوال الحقيقية.)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0;
let failed = 0;
// الاختبارات هنا async: تجميع + انتظار في الآخر. `try { fn(); }` على دالة async بيطبع ✓
// فوراً ويسيب الـassertions جوّه وعد مش منتظَر — شاهد كاذب (اتصلح ١١ ديسمبر).
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const bundlePath = path.join(os.tmpdir(), `agri-item14-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.resolve('src/lib/invoicePrint.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundlePath,
  loader: { '.ts': 'ts', '.ttf': 'dataurl', '.png': 'dataurl' },
  logLevel: 'error'
});

// بيئة المتصفح اللي الملف بيلمسها: window للتنبيهات، وbtoa/fetch للخط.
globalThis.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');

const alerts = [];
const sheet = await import(bundlePath);

// window بعد الاستيراد: jspdf بياخد الكائن ده وقت التحميل وبيحتاج atob/btoa عليه.
globalThis.window = {
  atob: globalThis.atob,
  btoa: globalThis.btoa,
  alert: (m) => alerts.push(String(m)),
  electronAPI: {
    showMessageSync: (m) => alerts.push(String(m)),
    focusWindow: () => {}
  }
};

const data = {
  settings: { name: 'أجري بلس', phone: '0100 000 0000', address: 'القاهرة', logo: '' },
  collections: [
    { id: 'c1', invoiceId: 'inv1', amount: 100 },
    { id: 'c2', invoiceId: 'inv1', amount: 50 },
    { id: 'c3', invoiceId: 'other', amount: 999 }
  ]
};
const inv = {
  id: 'inv1', number: '1024', customerId: 'cu1', customerName: 'أحمد/محمد',
  items: [
    { productId: 'p1', productName: 'صنف أ', quantity: 3, unitPrice: 120, total: 360 },
    { productId: 'p2', productName: 'صنف ب', quantity: 1, unitPrice: 90, total: 90 }
  ],
  subtotal: 450, discount: 50, total: 400, notes: 'تسليم المحل',
  date: '2026-12-10', createdAt: '', updatedAt: ''
};

const a4 = await sheet.buildInvoiceSheetHtml(inv, data, { forPrint: true });
const a5 = await sheet.buildInvoiceSheetHtml(inv, data, { forPrint: false, pageSize: 'A5' });
const pageRule = (html) => (String(html).match(/@page\s*\{[^}]*\}/i) || [''])[0];

console.log('\n=== بند 14: ورقة فاتورة البيع ===\n');

test('14.1 المقاس الافتراضي A4 وهامش 12mm', () => {
  assert.equal(a4.ok, true, 'الورقة اترفضت: ' + (a4.message || ''));
  assert.equal(pageRule(a4.html), '@page { size: A4; margin: 12mm; }');
});

test('14.2 وضع الطباعة بيحمل سكربت الطباعة التلقائي', () => {
  assert.match(a4.html, /window\.print\(/);
});

test('14.3 التحويل لـA5 من بارامتر واحد، وبلا سكربت طباعة في وضع التصدير', () => {
  assert.equal(a5.ok, true);
  assert.equal(pageRule(a5.html), '@page { size: A5; margin: 8mm; }');
  assert.doesNotMatch(a5.html, /window\.print\(/);
});

test('14.4 الخط العربي مضمَّن في نفس الورقة', () => {
  assert.match(a4.html, /@font-face/);
  assert.match(a4.html, /data:font\//);
});

test('14.5 المدفوع والمتبقي من تحصيلات الفاتورة نفسها فقط', () => {
  const notes = sheet.buildInvoiceSheet(inv, data).options.notes.join(' | ');
  // تغيير ليبل مقصود ١١/١٢ (قرار المالك ١٧:١٥): «المدفوع» بقى «المدفوع على الفاتورة» و«المتبقي»
  // «المتبقي عليها» — عشان ما يتلخبطش مع مدفوع/متبقي الحساب في السطر اللي بعده. الرقمين زي ما هما.
  assert.match(notes, /المدفوع على الفاتورة 150\.00/);
  assert.match(notes, /المتبقي عليها 250\.00/);
  // تحصيل ٩٩٩ على فاتورة تانية ماينفعش يظهر — بنفحص النصوص مش الـHTML (خط الورق base64 فيه أرقام)
  assert.equal(notes.includes('999'), false, 'تحصيل فاتورة تانية دخل الورقة');
});

test('14.6 الصفوف: بندان + إجمالي + خصم + صافي، وصف الإجماليات هو الأخير', () => {
  const opts = sheet.buildInvoiceSheet(inv, data).options;
  assert.equal(opts.rows.length, 5);
  assert.deepEqual(opts.rows[2], ['الإجمالي', '', '', '450.00 ج.م']);
  // الشرطة لازم تكون جوّه الرقم مع LRM — قبل كده كانت حرف ملزوق بيتقري شرطة سايبة في خلية عربية
  assert.deepEqual(opts.rows[3], ['الخصم', '', '', '\u200E-50.00 ج.م']);
  assert.deepEqual(opts.rows[4], ['الصافي', '', '', '400.00 ج.م']);
  assert.equal(opts.totalsRowIndex, opts.rows.length - 1);
});

test('14.7 سطر مبلغه نص (1,250) بيترفض والرسالة بتسمّي السطر', () => {
  const bad = sheet.buildInvoiceSheet({ ...inv, items: [{ productId: 'p', productName: 'صنف س', quantity: 1, unitPrice: '1,250', total: '1,250' }] }, data);
  assert.equal(bad.ok, false);
  assert.match(bad.message, /صنف س/);
  assert.match(bad.message, /1 سطر/);
});

test('14.8 بنود تالفة (dataDamaged) بترفض', () => {
  const r = sheet.buildInvoiceSheet({ ...inv, dataDamaged: true }, data);
  assert.equal(r.ok, false);
  assert.match(r.message, /بنودها لا تُقرأ/);
});

test('14.9 فاتورة بلا سطور بترفض', () => {
  const r = sheet.buildInvoiceSheet({ ...inv, items: [] }, data);
  assert.equal(r.ok, false);
  assert.match(r.message, /مافيهاش سطور/);
});

test('14.10 مفيش قناة طباعة ⇒ رسالة «غير متاحة» وبلا استثناء', async () => {
  const saved = globalThis.window.electronAPI.printHtmlReport;
  delete globalThis.window.electronAPI.printHtmlReport;
  const before = alerts.length;
  const r = await sheet.printInvoiceSheet(inv, data);
  assert.equal(r.ok, false);
  assert.equal(alerts.length, before + 1);
  assert.match(alerts[alerts.length - 1], /الطباعة غير متاحة/);
  if (saved) globalThis.window.electronAPI.printHtmlReport = saved;
});

// ── طبقة المقاس (المرحلة 4 · بند 14، بعد قرار «المقاس من الإعدادات») ──
const withSize = (size) => ({ ...data, settings: { ...data.settings, invoicePaperSize: size } });
const manyItems = Array.from({ length: 20 }, (_, i) => ({
  productId: 'p' + i, productName: 'صنف رقم ' + (i + 1) + ' طويل الاسم شوية',
  quantity: 2, unitPrice: 100 + i, total: 200 + 2 * i
}));
const longInv = { ...inv, items: manyItems, subtotal: 4000, discount: 0, total: 4000 };

console.log('\n--- طبقة المقاس ---\n');

test('14.11 إعدادات بلا مقاس ⇒ A4 (الافتراضي)', () => {
  assert.equal(sheet.resolveInvoicePageSize({}), 'A4');
  assert.equal(sheet.resolveInvoicePageSize(undefined), 'A4');
  assert.equal(sheet.resolveInvoicePageSize({ invoicePaperSize: '' }), 'A4');
});

test('14.12 قيمة غريبة في الإعدادات (a3 / كلام) ⇒ A4 مش استثناء', () => {
  assert.equal(sheet.resolveInvoicePageSize({ invoicePaperSize: 'a3' }), 'A4');
  assert.equal(sheet.resolveInvoicePageSize({ invoicePaperSize: 'كبير' }), 'A4');
  assert.equal(sheet.resolveInvoicePageSize({ invoicePaperSize: 'a5' }), 'A5', 'المقاس بحروف صغيرة ما اتعرفش');
});

test('14.13 A5 من الإعدادات (مش من بارامتر) ⇒ @page A5 وهامش 8mm وخط أصغر', async () => {
  const r = await sheet.buildInvoiceSheetHtml(inv, withSize('A5'), { forPrint: false });
  assert.equal(r.ok, true, r.message || '');
  assert.equal(r.pageSize, 'A5');
  assert.equal(pageRule(r.html), '@page { size: A5; margin: 8mm; }');
  assert.match(r.html, /body \{ font-size: 11\.5px; \}/);
  // تصحيح تيست (١١ ديسمبر) — بالقياس على الورق مش على سطر CSS:
  // A5 تصدير عبر Chrome headless (`--print-to-pdf`)، أول نص على yMin = 22.32pt = **7.87mm**
  // من حد الورقة، ومسار الطباعة نفس الرقم بالظبط. يعني الهامش موجود من `@page` مرة واحدة،
  // و`padding: 0` على `body.export-sheet` مقصود حتى ما يتضاعفش (كان بيعمل هامش مضاعف).
  // التيست القديم كان بيطلب `padding: 8mm` — CSS، مش قياس. المطلوب: الهامش ما يتضاعفش.
  assert.match(r.html, /body\.export-sheet \{ padding: 0; \}/, 'الـpadding رجع يتضاعف مع هامش @page');
});

test('14.14 ٨٠ مم من الإعدادات ⇒ @page بعرض 80mm وطول محسوب', async () => {
  const r = await sheet.buildInvoiceSheetHtml(inv, withSize('80mm'), { forPrint: true });
  assert.equal(r.ok, true, r.message || '');
  assert.equal(r.pageSize, '80mm');
  const m = pageRule(r.html).match(/size: 80mm (\d+)mm/);
  assert.ok(m, 'قاعدة @page مش بعرض ٨٠ مم: ' + pageRule(r.html));
  const h = Number(m[1]);
  assert.ok(h >= 60 && h <= 1000, 'الطول المحسوب بره المدى: ' + h);
  assert.match(r.html, /\.watermark \{ display: none; \}/, 'العلامة المائية لسه على الرول');
});

test('14.15 طول الرول بيكبر مع عدد السطور (مش مقاس ثابت)', async () => {
  const short = await sheet.buildInvoiceSheetHtml(inv, withSize('80mm'), { forPrint: true });
  const long = await sheet.buildInvoiceSheetHtml(longInv, withSize('80mm'), { forPrint: true });
  const height = (r) => Number(pageRule(r.html).match(/size: 80mm (\d+)mm/)[1]);
  assert.ok(height(long) > height(short) + 50,
    `الطول ما اتحركش: ${height(short)}mm قصيرة · ${height(long)}mm طويلة`);
});

test('14.16 قايمة المقاسات في الإعدادات: A4 · A5 · 80mm بالظبط', () => {
  const ids = sheet.INVOICE_SELECTABLE_SIZES.map((s) => s.id);
  assert.deepEqual(ids, ['A4', 'A5', '80mm']);
  assert.equal(Object.keys(sheet.INVOICE_PAGE_SPECS).length, 3, 'خريطة المقاسات فيها مقاس زيادة');
  for (const s of sheet.INVOICE_SELECTABLE_SIZES) {
    assert.ok(s.marginMm > 0 && s.baseFontPx > 0 && s.label.length > 3, 'مواصفات ناقصة للمقاس ' + s.id);
    assert.equal(s.columns, 4);
  }
  // ٥٨ مم مش مكتوب (قرار المالك: مفيش طابعة). قيمة قديمة لو ظهرت في نسخة احتياطية بترجع A4
  assert.equal(sheet.INVOICE_PAGE_SPECS['58mm'], undefined);
  assert.equal(sheet.resolveInvoicePageSize({ invoicePaperSize: '58mm' }), 'A4');
});

test('14.17 كل مقاس في الخريطة بيطلع ورقة بمقاسه (الخريطة هي المكان الوحيد)', async () => {
  for (const spec of sheet.INVOICE_SELECTABLE_SIZES) {
    const r = await sheet.buildInvoiceSheetHtml(inv, withSize(spec.id), { forPrint: false });
    assert.equal(r.ok, true, spec.id + ': ' + (r.message || ''));
    assert.equal(r.pageSize, spec.id);
    const rule = pageRule(r.html);
    assert.match(rule, new RegExp('margin: ' + spec.marginMm + 'mm'));
    if (spec.thermal) assert.match(rule, new RegExp('size: ' + spec.widthMm + 'mm \\d+mm'));
    else assert.match(rule, new RegExp('size: ' + spec.id + ';'));
    const font = String(spec.baseFontPx).replace('.', '\\.');
    assert.match(r.html, new RegExp('body \\{ font-size: ' + font + 'px; \\}'));
  }
});

test('14.18 اسم العميل مكتوب مرة واحدة على الورقة (مش في بلوك الملاحظات)', () => {
  const opts = sheet.buildInvoiceSheet(inv, data).options;
  assert.match(opts.subtitle, /العميل: أحمد\/محمد/, 'العميل مش في السطر فوق الجدول');
  assert.equal(opts.notes.some((n) => n.includes('العميل')), false,
    'العميل مكرر في بلوك الملاحظات: ' + opts.notes.join(' | '));
});

test('14.19 على الرول: الملاحظات سطرين بالظبط والصندوق الرمادي متشال', async () => {
  const opts80 = sheet.buildInvoiceSheet(inv, withSize('80mm')).options;
  assert.equal(opts80.notes.length, 2, 'ملاحظات الرول مش سطرين: ' + opts80.notes.join(' | '));
  assert.match(opts80.notes[0], /فاتورة 1024/);
  assert.match(opts80.notes[1], /مدفوع على الفاتورة 150\.00 · متبقي 250\.00/);
  const r = await sheet.buildInvoiceSheetHtml(inv, withSize('80mm'), { forPrint: true });
  // الستايل في المحرك inline، فالتجاوز لازم يكون !important وإلا ما بيأثرش
  assert.match(r.html, /\.report-notes \{ margin: 2px 0 !important; padding: 2px 4px !important;.*background: none !important/);
  // وعلى A4: البلوك ٤ سطور لما فيه صف عميل (رقم · تاريخ · مدفوع/متبقي على الفاتورة · حساب العميل)،
  // و٣ سطور لو صف العميل مش موجود (فاتورة عميله اتحذف) — سطر الحساب بيتشال بدل ما يطبع أصفار.
  const withCustomer = {
    ...data,
    customers: [{ id: 'cu1', name: 'أحمد', openingBalance: 0 }],
    invoices: [inv]
  };
  const a4Notes = sheet.buildInvoiceSheet(inv, withCustomer).options.notes;
  assert.equal(a4Notes.length, 4, 'A4 مع صف عميل مش ٤ سطور: ' + a4Notes.join(' | '));
  assert.match(a4Notes[3], /^حساب العميل: إجمالي 400\.00/);
  assert.equal(sheet.buildInvoiceSheet(inv, data).options.notes.length, 3,
    'بلا صف عميل المفروض ٣ سطور: ' + sheet.buildInvoiceSheet(inv, data).options.notes.join(' | '));
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
try { fs.unlinkSync(bundlePath); } catch { /* ignore */ }
process.exit(failed === 0 ? 0 : 1);
