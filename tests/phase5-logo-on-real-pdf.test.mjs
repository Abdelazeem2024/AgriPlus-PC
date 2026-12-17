/**
 * حارس الشعار على **ورق حقيقي**: يولّد الورق بـ`buildReportHtml` الحقيقي، يطبع PDF بـChrome
 * headless، ويقرا **نص الـPDF** بـ`pdftotext` — يعني اللي بيتسلّم للعميل، مش نص المصدر.
 *
 * السؤال: هل أي جزء من قيمة الشعار بيتفسّر كـHTML ويبان على الورق؟
 * القياس (١١ ديسمبر، `e020d240`):
 *   - شعار فيه محاولة حقن (`x"><b id="pwn33">PWN</b><img src="`) ⇒ **مفيش `<img>` أصلاً**، ونص الـPDF
 *     فيه **صفر** «PWN» وصفر «<».
 *   - SVG بصيغة نصية ⇒ مرفوض، صفر «PWN».
 *   - شعار SVG base64 **بيرسم كلمة بنفسه** ⇒ الكلمة بتظهر في نص الـPDF مرة واحدة، لأنها **رسمة
 *     الشعار نفسها** (Chrome بيرسم SVG-جوه-img كفيكتور)، مش وسم اتفُسّر كـHTML. مسجّلة هنا كحدّ.
 *   - شعار PNG سليم ⇒ الصورة موجودة في الـPDF (كائن صورة) والنص نظيف.
 *
 * نوع الحارس: بيشغّل المنتج + متصفح حقيقي + قارئ PDF. حد القياس: محتاج `google-chrome` و
 * `pdftotext` على الجهاز؛ لو مش موجودين الحارس **يفشل بصوت** (ما يعدّيش أخضر).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = (n, f) => { try { f(); console.log('  ✓', n); passed++; } catch (e) { console.log('  ✗', n); console.log('     ', e && e.message ? e.message : e); failed++; } };

const CHROME = [process.env.AGRI_CHROME, process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean).find((p) => fs.existsSync(p));
assert.ok(CHROME, 'مفيش Chrome على الجهاز — الحارس مش هيقدر يقيس ورق حقيقي');
try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); } catch { throw new Error('مفيش pdftotext — الحارس مش هيقدر يقرا الورق'); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logo-pdf-'));
const bundle = path.join(dir, 'pdf.mjs');
await esbuild.build({
  stdin: { contents: `export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent', external: ['electron'],
  plugins: [{ name: 'f', setup(b) { b.onLoad({ filter: /\.(ttf|otf|woff2?)$/ }, () => ({ contents: 'export default ""', loader: 'js' })); } }]
});
const { buildReportHtml } = await import(pathToFileURL(bundle).href);

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SVG_TEXT = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#eee"/><text x="6" y="26" font-size="18">PWNLOGO</text></svg>').toString('base64');
const PAYLOAD = 'x"><b id="pwn33">PWN</b><img src="';
// ١١ ديسمبر (قارئ A): حمولة واحدة بتحمي شكل واحد. الحمولات اللي تحت مالهاش نص ظاهر — وده
// الشكل اللي بيعدّي لما الحارس بيقيس «مفيش كلمة PWN» بس.
const PAYLOADS = {
  visible: PAYLOAD,
  attrOnly: 'x" onerror="document.body.setAttribute(\'data-pwn34\',\'1\')" src="y',
  jsUrl: 'javascript:document.title=\'PWN35\'',
  styleInject: 'x" style="position:fixed;inset:0;background:red" data-pwn36="1"',
  closing: '"><script>window.__pwn37=1</script><b>'
};
const TEXTUAL_SVG = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><text>PWN</text></svg>';

const paperFor = async (name, logo) => {
  const html = await buildReportHtml({
    title: 'كشف حساب — تجربة الشعار', companyName: 'محل الأخوة', companyPhone: '0100 123 4567',
    companyAddress: 'القاهرة', companyLogo: logo, headers: ['الصنف', 'الكمية'], rows: [['سيفين', '٢']]
  }, false);
  const htmlPath = path.join(dir, name + '.html');
  const pdfPath = path.join(dir, name + '.pdf');
  fs.writeFileSync(htmlPath, html, 'utf8');
  execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-pdf-header-footer',
    `--print-to-pdf=${pdfPath}`, 'file://' + htmlPath], { stdio: 'ignore', timeout: 90000 });
  const text = execFileSync('pdftotext', [pdfPath, '-'], { encoding: 'utf8', timeout: 60000 });
  return { html, text, pdfPath };
};

const png = await paperFor('png', PNG);
const injected = await paperFor('payload', PAYLOAD);
const attrOnly = await paperFor('attrOnly', PAYLOADS.attrOnly);
const jsUrl = await paperFor('jsUrl', PAYLOADS.jsUrl);
const styleInject = await paperFor('styleInject', PAYLOADS.styleInject);
const closing = await paperFor('closing', PAYLOADS.closing);
const textual = await paperFor('textualsvg', TEXTUAL_SVG);
const svgText = await paperFor('svgtext', SVG_TEXT);

console.log('\nالشعار على ورق حقيقي (PDF مقروء بـpdftotext)');
console.log('   PNG سليم: صورة في الورق، ونص الـPDF طوله', png.text.length, 'حرف');
console.log('   محاولة حقن: «PWN» في الورق =', (injected.text.match(/PWN/g) || []).length);
console.log('   SVG نصي: «PWN» في الورق =', (textual.text.match(/PWN/g) || []).length);
console.log('   SVG base64 بيرسم كلمة: «PWNLOGO» في الورق =', (svgText.text.match(/PWNLOGO/g) || []).length);

test('١) محاولة الحقن في الشعار: مفيش وسم في الورق ولا عنصر متولّد', () => {
  assert.ok(!/<img[^>]+class="logo"/.test(injected.html), 'الحقن عدّى كـ`<img>`');
  assert.ok(!injected.html.includes('id="pwn33"'), 'العنصر الخبيث دخل الورق');
  assert.equal((injected.text.match(/PWN/g) || []).length, 0, 'نص الشعار الخبيث مطبوع على الورق');
  assert.equal((injected.text.match(/</g) || []).length, 0, 'وسم باين كنص على الورق');
});

test('١-ب) حمولات بلا نص ظاهر: مفيش صفة/سكربت/ستايل دخل الورق', () => {
  for (const [name, r] of Object.entries({ attrOnly, jsUrl, styleInject, closing })) {
    assert.ok(!/data-pwn3[4-7]/.test(r.html), `${name}: صفة خبيثة دخلت الورق`);
    assert.ok(!/<script/i.test(r.html), `${name}: سكربت دخل الورق`);
    assert.ok(!/javascript:/i.test(r.html), `${name}: javascript: دخل الورق`);
    assert.ok(!/style="position:fixed/i.test(r.html), `${name}: ستايل خبيث دخل الورق`);
    assert.ok(!/__pwn37/.test(r.text), `${name}: اسم السكربت ظهر في نص الورق`);
  }
});

test('٢) SVG بصيغة نصية: مرفوض، ومفيش نص منه على الورق', () => {
  assert.ok(!/<img[^>]+class="logo"/.test(textual.html), 'SVG النصي عدّى كصورة');
  assert.equal((textual.text.match(/PWN/g) || []).length, 0, 'نص SVG النصي مطبوع');
});

test('٣) الشعار السليم: الصورة موجودة على الورق والنص نظيف', () => {
  assert.ok(/<img[^>]+class="logo"[^>]+src="data:image\/png;base64,/.test(png.html), 'الشعار السليم مش في الورق');
  assert.ok(png.pdfPath && fs.statSync(png.pdfPath).size > 20000, 'الـPDF مش اتولّد');
  assert.equal((png.text.match(/PWN/g) || []).length, 0, 'نص غريب على ورق سليم');
});

test('٤) الحدّ المقيس: كلمة **داخل رسمة** الشعار بتظهر في نص الـPDF مرة واحدة (مش وسم)', () => {
  const n = (svgText.text.match(/PWNLOGO/g) || []).length;
  assert.equal(n, 1, 'كلمة الشعار ظهرت ' + n + ' مرة — الحدّ اتغيّر، راجع القياس');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
