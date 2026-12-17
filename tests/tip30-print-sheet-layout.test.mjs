/**
 * tip30-15 (حكم المالك، 11 ديسمبر): الورقة المطبوعة على A4.
 *
 * ثلاث عيوب على الورق الحقيقي:
 *   ١) السالب بيتطبع «320.00-» — العلامة في الآخر. ورقة المحاسب لازم تقرا «-320.00 ج.م».
 *   ٢) الشعار (pill) والتاريخ بيتقصّوا على حرف الصفحة الشمال، والمحتوى بيتعدّى عرض الصفحة.
 *      السبب المقيس: العلامة المائية كانت مربّع مايل بـ rotate(-24deg) على الصندوق نفسه،
 *      فحدود الصندوق بقت 854px جوه صفحة 794px ⇒ الورق بيسحب 30px بره الصفحة ويقصّ الحرف.
 *   ٣) «السبب مش معروف» بيطبع والبرنامج عنده السجل.
 *
 * القياس هنا على الشجرة (HTML) مش على بكسل: البكسل اتقاس بكروم حقيقي
 * (scrollWidth 824 ← 794 بعد الإصلاح)، والاختبار ده بيثبّت الشكل اللي بيمنع الرجوع.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = path.join(ROOT, `.tip30print-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { buildReportHtml } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/pdf.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent',
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' }
});
const A = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const opts = {
  title: 'ورقة تكلفة المبيعات',
  companyName: 'مؤسسة أجري بلس',
  headers: ['البند', 'القيمة'],
  rows: [['تكلفة المبيعات', '720.00 ج.م'], ['فرق المعادلة الرباعية', '\u200E-120.00 ج.م']]
};
const html = await A.buildReportHtml(opts, false);
const htmlPhone = await A.buildReportHtml({ ...opts, companyPhone: '0100 123 4567', companyAddress: '12 شارع الجلاء، القاهرة' }, false);
const htmlPrint = await A.buildReportHtml(opts, true);
const htmlEmpty = await A.buildReportHtml({ title: 'كشف', headers: ['أ','ب','ج','د','هـ'], rows: [] }, false);
const await0 = (v) => v;

const watermarkRule = html.slice(html.indexOf('.watermark {'), html.indexOf('.watermark > span'));
const spanRule = html.slice(html.indexOf('.watermark > span'), html.indexOf('.watermark > span') + 400);

test('العلامة المائية: الدوران على النص مش على الصندوق (صندوق مايل = ورق مقصوص)', () => {
  assert.ok(!/transform\s*:\s*rotate/.test(watermarkRule), 'الدوران لسه على الصندوق:\n' + watermarkRule);
  assert.match(spanRule, /transform\s*:\s*rotate\(-24deg\)/, 'الدوران مش على النص:\n' + spanRule);
  assert.match(html, /<div class="watermark"><span>/, 'المية مش جوّه span');
});

test('الطباعة: الصفحة ما بتتعداش أفقياً والجدول بيتقسم على العرض', () => {
  const print = html.slice(html.indexOf('@media print'));
  assert.match(print, /overflow-x:\s*hidden/, 'مفيش منع تعدي أفقي');
  assert.match(print, /table-layout:\s*fixed/, 'الجدول مش مثبّت العرض');
  assert.match(print, /\.header \{[^}]*flex-wrap:\s*wrap/, 'الهيدر ما بيلفّش، فالشعار بيتقصّ');
});

test('السالب على الورق: علامة في الأول مع LTR، مش «320.00-»', () => {
  const sheet = A.buildCostSheet({
    fromDate: '2026-12-01', toDate: '2026-12-31', costOfSales: 720,
    valuation: { value: 800, unknownLayers: 0, layers: 1, unknownLayerProductIds: [] },
    openingStock: { value: 0, units: 0, lines: 0, heldByRepsValue: 0, unknownLines: 0 },
    purchases: { value: 1400, receipts: 1, unknownReceipts: 0, unknownNames: [] }
  });
  const row = sheet.rows.find(r => String(r[0]).includes('فرق المعادلة'));
  assert.ok(row, 'مفيش سطر فرق: ' + JSON.stringify(sheet.rows));
  const text = String(row[1]);
  const plain = text.replace(/\u200E/g, '');
  assert.ok(plain.startsWith('-'), 'العلامة مش في الأول: ' + JSON.stringify(text));
  assert.ok(!/[\d.]-/.test(plain), 'العلامة في الآخر: ' + JSON.stringify(text));
  assert.match(plain, /^-120\.00 /, 'الرقم غلط: ' + plain);
});

test('سطر الفرق بعد حذف استلام: بيسمّي الحذف بأرقامه، ومفيش «مش معروف»', () => {
  const sheet = A.buildCostSheet({
    fromDate: '2026-12-01', toDate: '2026-12-31', costOfSales: 720,
    valuation: { value: 800, unknownLayers: 0, layers: 1, unknownLayerProductIds: [] },
    openingStock: { value: 0, units: 0, lines: 0, heldByRepsValue: 0, unknownLines: 0 },
    purchases: { value: 1400, receipts: 1, unknownReceipts: 0, unknownNames: [] },
    deletedReceipts: [{ label: 'SR-2', date: '2026-12-02', details: 'القيمة: 480.00 ج.م | أثر الحذف على الوحدات المباعة: 5 وحدات' }]
  });
  const line = sheet.scope.find(x => x.includes('فرق قائم')) || '';
  assert.match(line, /استلام محذوف/, 'الحذف مش مسمّى: ' + line);
  assert.match(line, /SR-2/, 'الاستلام مش مسمّى برقمه: ' + line);
  assert.match(line, /5 وحدات/, 'أثر الحذف مش مكتوب: ' + line);
  assert.ok(!line.includes('السبب مش معروف'), 'لسه بيقول مش معروف: ' + line);
});


test('التليفون على الورق: مجموعاته بترتيبها مش مقلوبة (bidi)', () => {
  const withPhone = await0(htmlPhone);
  const span = withPhone.match(/<span dir="ltr" style="unicode-bidi:isolate[^"]*">0100 123 4567<\/span>/);
  assert.ok(span, 'التليفون مش معزول LTR:\n' + (withPhone.match(/.{0,120}0100 123 4567.{0,40}/) || [''])[0]);
  assert.ok(!/📞|📍/.test(withPhone), 'فيه حرف رمزي بيطلع مربع فاضي');
  assert.ok(/<svg/.test(withPhone), 'الأيقونات مش مرسومة');
});


test('مسار التصدير (printToPDF بهوامش صفر): الهامش في الـbody مش في @page', () => {
  assert.match(html, /<body class="export-sheet">/, 'نسخة التصدير مش معلّمة');
  assert.match(html, /body\.export-sheet \{ padding: 10mm 10mm 12mm; \}/, 'مفيش هامش في الـbody');
  const printed = await0(htmlPrint);
  assert.match(printed, /<body>/, 'نسخة الطباعة اتعلّمت غلط');
});

test('تسمية المعادلة واحدة في الصف والملاحظة', () => {
  const sheet = A.buildCostSheet({
    fromDate: '2026-12-01', toDate: '2026-12-31', costOfSales: 720,
    valuation: { value: 800, unknownLayers: 0, layers: 1, unknownLayerProductIds: [] },
    openingStock: { value: 0, units: 0, lines: 0, heldByRepsValue: 0, unknownLines: 0 },
    purchases: { value: 1400, receipts: 1, unknownReceipts: 0, unknownNames: [] },
    returnsToStock: { value: 100, count: 1 }
  });
  const row = sheet.rows.find(r => String(r[0]).includes('فرق المعادلة')) || [];
  const note = sheet.scope.find(x => x.includes('المعادلة الرباعية')) || '';
  for (const part of ['أول المدة', 'المشتريات', 'آخر المخزون', 'تكلفة المبيعات']) {
    assert.ok(String(row[0]).includes(part), 'الصف مش بيقول «' + part + '»: ' + row[0]);
    assert.ok(note.includes(part), 'الملاحظة مش بتقول «' + part + '»: ' + note);
  }
  assert.ok(!String(row[0]).includes('− المخزون'), 'الصف لسه بيقول «المخزون» لوحدها');
});


test('صف «لا توجد بيانات» بياخد عدد الأعمدة الفعلي مش 99', () => {
  const empty = await0(htmlEmpty);
  assert.match(empty, /colspan="5"/, 'الـcolspan مش بعدد الأعمدة: ' + (empty.match(/colspan="\d+"/) || [''])[0]);
  assert.ok(!/colspan="99"/.test(empty), 'لسه فيه colspan=99');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
