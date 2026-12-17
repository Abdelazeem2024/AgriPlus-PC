/**
 * tip30-20 (حكم المالك، 11 ديسمبر): دالة فلوس واحدة للبرنامج كله.
 *
 * كان فيه أربع دوال: booksSheet.money (toFixed بلا فاصل آلاف)، pdf.cardMoney (en-US)،
 * utils.formatCurrency (ar-EG عربي-هندي)، amounts.moneyCellText (toLocaleString ar-EG).
 * النتيجة: نفس الورقة فيها `1,480.00` جنب `١٬٤٨٠٫٠٠`، والسالب في الجدول بيتطبع `٣٬٥٢٠٫٠٠-`
 * لأن الأرقام العربية-هندية فئتها bidi هي AN، فعلامة السالب بتنزل آخر الرقم.
 *
 * القاعدة: أرقام لاتينية، فاصل آلاف `,`، منزلتين دايماً، العملة بعد مسافة، السالب في الأول،
 * صفر = 0.00. والحكم (النص غير المقروء بين علامتين) يفضل في moneyCellText مش في الفورماتر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
// الرَنر بينتظر: تست async بيرمي بره try/catch، وده كان بيخلّي تست فاشل يعدّي
const queue = [];
function test(name, fn) { queue.push([name, fn]); }
async function runAll() {
  for (const [name, fn] of queue) {
    try { await fn(); console.log('  ✓', name); passed++; }
    catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
  }
}

const tmp = path.join(ROOT, `.tip30money-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { formatMoney, formatCurrency, formatDate } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/utils.ts'))};
export { moneyCellText } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/amounts.ts'))};
export { buildReportHtml } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/pdf.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent',
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' }
});
const A = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const stripLrm = (s) => String(s).replace(/\u200E/g, '');
const ARABIC_DIGITS = /[\u0660-\u0669\u066B\u066C]/;

test('formatMoney: لاتيني، فاصل آلاف، منزلتين، العملة بعد مسافة', () => {
  assert.equal(A.formatMoney(0), '0.00 ج.م');
  assert.equal(A.formatMoney(1480), '1,480.00 ج.م');
  assert.equal(A.formatMoney(1234567.891), '1,234,567.89 ج.م');
  assert.equal(A.formatMoney(100, 'USD'), '100.00 USD');
});

test('formatMoney: السالب بعلامة في الأول، ومفيش رقم عربي-هندي', () => {
  const neg = A.formatMoney(-3520);
  assert.equal(stripLrm(neg), '-3,520.00 ج.م');
  assert.ok(stripLrm(neg).startsWith('-'), 'العلامة مش في الأول: ' + neg);
  assert.ok(!ARABIC_DIGITS.test(neg), 'فيه رقم عربي-هندي: ' + neg);
});

test('formatCurrency هي نفس الدالة الواحدة', () => {
  assert.equal(A.formatCurrency(1480), A.formatMoney(1480));
  assert.equal(A.formatCurrency(-3520), A.formatMoney(-3520));
});

test('moneyCellText: الحكم باقي — النص غير المقروء بين علامتين، والتنسيق من الدالة الواحدة', () => {
  assert.equal(A.moneyCellText('غير محدد'), '«غير محدد»');
  assert.equal(A.moneyCellText(-3520), A.formatMoney(-3520));
});

test('formatDate: نفس الشكل، أرقام لاتينية', () => {
  const d = A.formatDate('2026-12-02');
  assert.match(d, /2/, 'اليوم مش ظاهر: ' + d);
  assert.ok(!ARABIC_DIGITS.test(d), 'فيه رقم عربي-هندي في التاريخ: ' + d);
});

test('ورقة كشف بسالب في الجدول وفي الكارت: نفس السلسلة، ومفيش عربي-هندي في الـHTML', async () => {
  const neg = A.moneyCellText(-3520);
  const html = await A.buildReportHtml({
    title: 'كشف حساب مندوب', companyName: 'شركة', headers: ['التاريخ', 'البيان', 'مدين', 'دائن', 'الرصيد'],
    rows: [['2 ديسمبر 2026', 'دفعة', A.moneyCellText(5000), '0.00 ج.م', neg]],
    balanceSummary: { label: 'إجمالي المديونية', totalDebit: 1480, totalCredit: 5000, remaining: -3520 },
    footerNote: 'اتعمل في 11 ديسمبر 2026'
  }, false);
  assert.ok(!ARABIC_DIGITS.test(html), 'فيه أرقام عربي-هندية في الورق');
  const cell = html.match(/<td[^>]*>\u200E-3,520\.00 ج\.م<\/td>/);
  const card = html.match(/balance-item-value[^>]*>\u200E-3,520\.00 ج\.م</);
  assert.ok(cell, 'خلية الجدول مش بالسلسلة الموحّدة');
  assert.ok(card, 'كارت الملخص مش بالسلسلة الموحّدة');
});

test('ورقة التكلفة: مفيش أرقام عربي-هندية ولا فاصل عربي', () => {
  const sheet = A.buildCostSheet({
    fromDate: '2026-12-01', toDate: '2026-12-31', costOfSales: 720,
    valuation: { value: 800, unknownLayers: 0, layers: 1, unknownLayerProductIds: [] },
    openingStock: { value: 1480, units: 0, lines: 0, heldByRepsValue: 0, unknownLines: 0 },
    purchases: { value: 1400, receipts: 1, unknownReceipts: 0, unknownNames: [] }
  });
  const all = JSON.stringify(sheet.rows) + JSON.stringify(sheet.scope);
  assert.ok(!ARABIC_DIGITS.test(all), 'فيه أرقام عربي-هندية في ورقة التكلفة: ' + all.slice(0, 200));
  assert.ok(all.includes('1,480.00 ج.م'), 'أول المدة مش بفاصل آلاف: ' + all.slice(0, 300));
});


test('التلاتة مع بعض: غير صالح ⇒ «غير معروف»، صفر حقيقي ⇒ 0.00، سليم ⇒ رقمه بالحرف', () => {
  // الضابط الأول: غير الصالح ما يبقاش صفر
  for (const bad of [NaN, Infinity, -Infinity, undefined]) {
    const out = A.formatMoney(bad);
    assert.equal(out, 'غير معروف', 'قيمة غير صالحة طلعت ' + JSON.stringify(out) + ' لـ' + String(bad));
  }
  assert.equal(A.moneyCellText(NaN), 'غير معروف');
  // الضابط التاني: الصفر الحقيقي يفضل صفر — فيه بنود تكلفتها صفر فعلاً
  assert.equal(A.formatMoney(0), '0.00 ج.م');
  assert.equal(A.moneyCellText(0), '0.00 ج.م');
  assert.equal(A.formatMoney(-0), '0.00 ج.م');
  // الضابط التالت: الرقم السليم بالحرف
  assert.equal(A.formatMoney(1480), '1,480.00 ج.م');
  assert.equal(A.moneyCellText(1480), '1,480.00 ج.م');
  assert.equal(A.formatMoney(-3520), '\u200E-3,520.00 ج.م');
});

await runAll();
console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
