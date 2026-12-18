/**
 * مقاس صفحة PDF: الميكرون بيتحوّل لبوصة عند نقطة النداء.
 *
 * المقيس (١١ ديسمبر): `pageMicrons` بترجّع ميكرون، و`printToPDF({pageSize})` بياخد **بوصة**.
 * فالمقاس كان بيتبعت ٢١٠٬٠٠٠ × ٢٩٧٬٠٠٠ بوصة ⇒ `MediaBox 0 0 15119999 21384000` نقطة
 * = صفحة ٥٣٣ × ٧٥٤ متر. **الملف مش قابل للطباعة أصلاً.**
 *
 * الحارس بياخد المقاس من **نفس الدالة اللي المنتج بينادي عليها** (`electron/printPageSize.cjs`)،
 * بيرندر PDF حقيقي، وبيقرا `MediaBox` بـ`pdfinfo`. مفيش تحويل وحدات في التست — التحويل هو المقيس.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const { pdfPageSize } = require(path.join(ROOT, 'electron/printPageSize.cjs'));

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const PT_PER_INCH = 72;
const A4 = { widthMicrons: 210000, heightMicrons: 297000 };
const ROLL80 = { widthMicrons: 80000, heightMicrons: 200000 };

async function pdfSizePoints(size) {
  const puppeteer = (await import('puppeteer')).default;
  const paths = [process.env.AGRI_CHROME, await (async () => { try { return await puppeteer.executablePath(); } catch { return null; } })(), '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  const exe = paths.find((p) => fs.existsSync(p));
  assert.ok(exe, 'مفيش متصفح حقيقي — مش هعدّي الحارس. جرّبت: ' + paths.join(' · '));
  const browser = await puppeteer.launch({ executablePath: exe, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<html dir="rtl"><body><p>مقاس</p></body></html>', { waitUntil: 'load' });
    // الرقم جاي من دالة المنتج **بالبوصة**؛ اللاحقة `in` هي إعلان الوحدة اللي بنقيسها،
    // مش تحويل (بـpuppeteer الرقم المجرّد = بكسل).
    const withUnit = (v) => (typeof v === 'number' ? v + 'in' : v);
    const buf = await page.pdf({ width: withUnit(size.width), height: withUnit(size.height), printBackground: true });
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pdfsize-')), 'x.pdf');
    fs.writeFileSync(file, buf);
    const info = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
    const m = /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(info);
    assert.ok(m, 'pdfinfo ما قراش المقاس: ' + info.slice(0, 200));
    return { w: Number(m[1]), h: Number(m[2]) };
  } finally { await browser.close(); }
}

console.log('\n=== مقاس PDF: ميكرون ⇒ بوصة عند نقطة النداء ===\n');

await test('١) A4: المقاس اللي المنتج بيبعته ⇒ ٥٩٥ × ٨٤٢ نقطة (٢١٠ × ٢٩٧ مم)', async () => {
  const size = pdfPageSize(A4);
  assert.notEqual(size, 'A4', 'الدالة رجّعت A4 للمقاس المخصص');
  const got = await pdfSizePoints(size);
  assert.ok(Math.abs(got.w - 595.28) < 1.5, 'العرض ' + got.w + ' نقطة مش 595 — الوحدة غلط');
  assert.ok(Math.abs(got.h - 841.89) < 1.5, 'الطول ' + got.h + ' نقطة مش 842 — الوحدة غلط');
});

await test('٢) رول ٨٠ مم: العرض ٢٢٧ نقطة (٨٠ مم) مش ٢١٠', async () => {
  const got = await pdfSizePoints(pdfPageSize(ROLL80));
  assert.ok(Math.abs(got.w - 226.77) < 2, 'عرض الرول ' + got.w + ' نقطة مش ٢٢٧');
  assert.ok(got.w < 400, 'الرول طلع بعرض ورقة عادية: ' + got.w);
});

await test('٣) ضابط: إرسال الميكرون كبوصة (العيب القديم) بيدي صفحة عملاقة — القياس حساس', async () => {
  let got = null, refused = false;
  try { got = await pdfSizePoints({ width: A4.widthMicrons + 'px', height: A4.heightMicrons + 'px' }); }
  catch (e) { refused = /Printing failed|PrintToPDF/i.test(String(e && e.message || e)); }
  // المحرك بيرفض يرندر صفحة بالمقاس القديم أصلاً — وده نفس اللي المستخدم بيشوفه: ملف مش
  // قابل للطباعة. لو رندر، لازم يطلع بعرض عملاق (تأكيد تاني إن الوحدة هي الفرق).
  assert.ok(refused || (got && got.w > 10000),
    'القياس مش حساس للوحدة — العيب القديم ما كانش هيبان: ' + JSON.stringify(got));
});

await test('٤) والمنتج بيبعت للـAPI ناتج الدالة، مش الميكرون', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
  assert.match(mainSrc, /pageSize:\s*pdfPageSize\(pageSpec\)/, 'نداء التصدير مش بياخد المقاس من الدالة');
  assert.equal(/pageSize\.widthMicrons|width:\s*pageSpec\.widthMicrons/.test(mainSrc), false,
    'main.cjs لسه بيبعت ميكرون للـAPI');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
