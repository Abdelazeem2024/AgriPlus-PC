/**
 * tip30: ترويسة الورق — كل قيمة جاية من إعدادات المحل (أو من نسخة مستوردة) متهرّبة.
 *
 * الشعار اتقفل في tip30-شعار (صورة أو مفيش). الباقي في نفس الترويسة: اسم المحل، التليفون،
 * العنوان، عنوان التقرير، العنوان الفرعي، والملاحظات. القيم دي بتتخزَّن نصاً وبتيجي من
 * الاستيراد كمان، فأي واحدة فيها `<` أو `"` كانت تقدر تخرج من سياقها.
 *
 * القياس: buildReportHtml على مدخلات فيها وسوم، وبنقرا الـHTML الناتج — مش نص المصدر.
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

const bundle = path.join(os.tmpdir(), `hdr-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/pdf.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' }
});
const P = await import(bundle);
process.on('exit', () => { try { fs.unlinkSync(bundle); } catch { /* ignore */ } });

const base = {
  companyName: 'محل المبيدات', companyPhone: '0100', companyAddress: 'القاهرة',
  companyLogo: '', title: 'تقرير الأرباح', subtitle: '', headers: ['البند', 'القيمة'],
  rows: [['إيراد', '1,000.00 ج.م']], notes: []
};

const evil = {
  ...base,
  companyName: '<script>alert(1)</script>محل "الاختبار"',
  companyPhone: '"><img src=x onerror=alert(2)>',
  companyAddress: "بيت 'العميل' <b>",
  title: '<img src=y onerror=alert(3)>',
  subtitle: '<iframe src="//evil"></iframe>',
  notes: ['<script>alert(4)</script>']
};

const html = await P.buildReportHtml(evil, false);
const clean = await P.buildReportHtml(base, false);
console.log('      evil: script =', /<script/i.test(html), '| onerror =', /onerror=/i.test(html),
  '| iframe =', /<iframe/i.test(html), '| img =', (html.match(/<img/gi) || []).length);

await test('اسم المحل: الوسم متهرّب والنص ظاهر', () => {
  assert.ok(!/<script/i.test(html), 'وسم script دخل الورق كما هو');
  assert.match(html, /&lt;script&gt;/, 'النص مش مهرّب: ' + (html.match(/company-name[^<]*<?[^<]{0,80}/) || [''])[0]);
  assert.match(html, /&quot;الاختبار&quot;/, 'علامة التنصيص مش مهرّبة');
});

await test('التليفون: محاولة كسر الخاصية ما بتطلعش خاصية جديدة', () => {
  // النص نفسه بيفضل نصاً مهرّباً (فكلمة onerror جوه نص مهرّب مش خاصية). المهم: مفيش وسم،
  // والاقتباس اتحوّل &quot; فما قدرش يقفل الخاصية.
  assert.ok(!/<img/i.test(html), 'وسم img اتحقن من التليفون');
  assert.match(html, /&quot;&gt;&lt;img src=x/, 'الاقتباس/الوسم مش مهرّبين في خانة التليفون');
});

await test('العنوان والعنوان الفرعي: مفيش iframe ولا img', () => {
  assert.ok(!/<iframe/i.test(html), 'iframe دخل من العنوان الفرعي');
  assert.ok(!/<img src=y/i.test(html), 'img دخل من عنوان التقرير');
});

await test('الملاحظات: مهرّبة', () => {
  assert.ok(!/<script>alert\(4\)/i.test(html), 'سكربت الملاحظة دخل الورق كوسم');
  assert.match(html, /&lt;script&gt;alert\(4\)/, 'الملاحظة مش مهرّبة');
});

await test('الضابط: مدخلات نظيفة ما بتتغيّرش (التهريب ما بيكسر العربي)', () => {
  assert.match(clean, /محل المبيدات/, 'اسم المحل النظيف مش في الورق');
  assert.match(clean, /تقرير الأرباح/, 'عنوان التقرير النظيف مش في الورق');
  assert.ok(!clean.includes('&lt;'), 'مدخلات نظيفة اتغيّرت');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
