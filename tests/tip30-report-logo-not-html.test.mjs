/**
 * tip30-شعار — شعار التقرير كان بيتحقن كـHTML في نافذة الطباعة بلا تهريب:
 * `<img class="logo" src="${logo}">`. أي محتوى في `settings.logo` (وممكن ييجي من استيراد نسخة
 * احتياطية) كان يقدر يخرج من الخاصية وينفّذ وسوم.
 * tip30-شعار-ب (حكم المالك 11 ديسمبر): **خانة الشعار بتعرض صورة أو مفيش**. الصورة المعروفة
 * النوع تفضل بايت ببايت، وأي قيمة تانية (نص، وسوم، data URL نصية، base64 مش صورة) ⇒ **مفيش
 * شعار خالص** — ما تتطبعش لا صورة ولا نص. الرسالة للمالك مكانها الإعدادات، مش الورق.
 * كان قبل كده النص بيتعرض `<span class="logo-text">`، والـSVG base64 كان بيطبع جدار base64
 * في الهيدر ويكسر الترويسة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `logoh-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/pdf.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' }
});
const P = await import(bundle);
process.on('exit', () => { try { fs.unlinkSync(bundle); } catch { /* ignore */ } });

const opts = (logo) => ({
  companyName: 'محل المبيدات', companyPhone: '0100 123 4567', companyAddress: 'القاهرة',
  companyLogo: logo, title: 'تقرير', subtitle: '', headers: ['البند', 'القيمة'],
  rows: [['إيراد', '1,000.00 ج.م']], notes: []
});

// شعار حقيقي من الشجرة: PNG حقيقي، مش نص متشكّل
const realPng = 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'src/assets/hero.png')).toString('base64');

await test('شعار PNG حقيقي: يتحط بايت ببايت زي ما هو', async () => {
  const html = await P.buildReportHtml(opts(realPng), false);
  assert.ok(html.includes(`src="${realPng}"`), 'الشعار اتغيّر أو اتهرّب — لازم يفضل بايت ببايت');
  assert.ok(html.includes('<img class="logo"'), 'الشعار مش صورة في الورق');
});

await test('شعار فيه وسوم HTML: مفيش شعار خالص، والوسم ما بيتطبعش', async () => {
  const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const html = await P.buildReportHtml(opts(evil), false);
  console.log('      فيه <script> حقيقي؟', html.includes('<script>alert(2)</script>'));
  assert.ok(!html.includes('<script>alert(2)</script>'), 'وسم script اتنفّذ في الورق');
  assert.ok(!html.includes('<img class="logo"'), 'قيمة مش صورة اتحوّلت لصورة');
  assert.ok(!html.includes('src="<img src=x'), 'الوسم دخل مكان الشعار كـHTML');
  assert.ok(!html.includes('onerror'), 'الـpayload اتنقل للورق بأي شكل');
});

await test('محاولة كسر الخاصية: data URL مزيّف + onerror ⇒ مفيش شعار', async () => {
  const evil = 'data:image/png;base64,AAAA" onerror="alert(1)';
  const html = await P.buildReportHtml(opts(evil), false);
  assert.ok(!/onerror="alert\(1\)"/.test(html), 'الخاصية اتكسرت و onerror دخل كخاصية');
  assert.ok(!html.includes('<img class="logo"'), 'قيمة مزيّفة عدّت كصورة');
});

// ١١ ديسمبر: التوقّع ده اتغيّر بقياس. الورق بيتحمّل من ملف مؤقت في Temp، فمسار زي
// `/logos/shop.png` بيتحلّ لـ`file:///C:/logos/shop.png` مش موجود ⇒ أيقونة مكسورة على الهيدر
// (مقيس في Chrome على `e020d240`). قاعدة المالك: صورة أو مفيش ⇒ المسار بقى «مش صورة».
await test('مسار ملف (مش data URL) ⇒ مفيش شعار، مش صورة مكسورة', async () => {
  const html = await P.buildReportHtml(opts('/logos/shop.png'), false);
  assert.ok(!html.includes('<img class="logo"'), 'مسار ملف لسه بيتحط كصورة — بيطلع أيقونة مكسورة على الورق');
});

await test('نص عادي (مش صورة) ⇒ مفيش شعار، والنص ما بيتطبعش في الورق', async () => {
  const html = await P.buildReportHtml(opts('شعار المحل & شركاه'), false);
  assert.ok(!html.includes('<img class="logo"'), 'نص اتحوّل لصورة');
  assert.ok(!html.includes('شعار المحل'), 'النص اتحط مكان الشعار في الورق');
  assert.ok(html.includes('محل المبيدات'), 'اسم الشركة نفسه اختفى — لازم يفضل');
});

await test('شعار SVG بصيغة base64: يتحط صورة، بايت ببايت، ومتهرّب', async () => {
  const svgB64 = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>').toString('base64');
  const html = await P.buildReportHtml(opts(svgB64), false);
  assert.ok(html.includes(`src="${svgB64}"`), 'SVG base64 ما اتحطش بايت ببايت');
  assert.ok(html.includes('<img class="logo"'), 'SVG base64 اترفض بالغلط');
});

await test('SVG بصيغة نصية (data:image/svg+xml,<svg…>) ⇒ مفيش شعار', async () => {
  const textual = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  const html = await P.buildReportHtml(opts(textual), false);
  assert.ok(!html.includes('<img class="logo"'), 'SVG نصية عدّت كصورة');
  assert.ok(!html.includes('<script>'), 'سكربت دخل الورق');
});

await test('ترويسة الورق بالشعار البايظ = ترويسة بلا شعار، حرفياً', async () => {
  const headerOf = (html) => html.slice(html.indexOf('<div class="header">'), html.indexOf('<div class="title-band">'));
  const withBad = headerOf(await P.buildReportHtml(opts('شعار المحل & شركاه'), false));
  const withNone = headerOf(await P.buildReportHtml(opts(''), false));
  console.log('      طول الترويسة:', withBad.length, 'مقابل', withNone.length);
  assert.equal(withBad, withNone, 'شعار بايظ غيّر ترويسة الورق');
  // مفيش كسر سطور: الاسم والتليفون والعنوان كلهم موجودين كاملين، والبريدج في مكانه
  assert.ok(withNone.includes('محل المبيدات'), 'اسم الشركة مش كامل');
  assert.ok(withNone.includes('0100 123 4567'), 'التليفون اتقسم');
  assert.ok(withNone.includes('القاهرة'), 'العنوان اختفى');
  assert.ok(withNone.includes('brand-badge'), 'البادج اختفى');
});

await test('تصنيف خانة الشعار: none / ok / unreadable', async () => {
  assert.equal(P.logoStatus(''), 'none');
  assert.equal(P.logoStatus(null), 'none');
  assert.equal(P.logoStatus(realPng), 'ok');
  // ١١ ديسمبر: مسار الملف مش صورة مقروءة — بيتحلّ من جذر القرص ومش موجود ⇒ أيقونة مكسورة.
  assert.equal(P.logoStatus('/logos/shop.png'), 'unreadable');
  assert.equal(P.logoStatus('/logos/shop.svg'), 'unreadable');
  assert.equal(P.logoStatus('شعار المحل'), 'unreadable');
  assert.equal(P.logoStatus('data:image/svg+xml,<svg/>'), 'unreadable');
  assert.equal(P.logoStatus('javascript:alert(1)'), 'unreadable');
  assert.equal(P.logoStatus('data:text/html;base64,PHNjcmlwdD4='), 'unreadable');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
