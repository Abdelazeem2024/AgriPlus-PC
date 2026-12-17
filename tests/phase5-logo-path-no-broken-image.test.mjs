/**
 * حارس شعار التقرير: **خانة الشعار بتعرض صورة أو مفيش** — أي قيمة مش صورة معروفة (data URL
 * base64) ما توصلش الورق خالص، والإعدادات تقول للمالك «الشعار مش مقروء — ارفعه تاني».
 *
 * العيب المقيس (١١ ديسمبر، `e020d240`): شعار بمسار ملف (`/logos/mark.svg`) كان بيعدّي كـ«صورة
 * مقروءة» ويتحط `<img src="/logos/mark.svg">`. الورق بيتكتب في ملف مؤقت في Temp وبيتحمّل بـ
 * `loadFile` (`electron/main.cjs:634-640`)، فالمسار بيتحلّ لـ`file:///C:/logos/mark.svg` **مش
 * موجود** ⇒ **أيقونة صورة مكسورة** على هيدر التقرير (مقيس في Chrome حقيقي: صورة الشاشة
 * `/downloads/logo-path-broken.png` مقابل `/downloads/logo-dataurl-ok.png`، والـ`naturalWidth` صفر).
 *
 * نوع الحارس: (أ) **بيشغّل المنتج** — بينادي `buildReportHtml` و`logoStatus` الحقيقيين ويقيس
 * الورق الناتج. (ب) **بيقرا المصدر** — يتأكد إن شاشة الإعدادات بتعرض الرسالة للقيمة دي.
 * حد القياس: مفيش تشغيل لـChrome جوه الاختبار (القياس البصري اتاخد مرة واحدة واتحفظ كصورة)؛
 * واللي مقيس هنا إن الصورة المكسورة **مستحيلة** لأن `<img>` مش بيتولد أصلاً.
 *
 * إثبات الأحمر: المتحوّل: `logoStatus` يرجّع `ok` لمسار ملف (زي ما كان) ⇒ «مسار ⇒ مفيش شعار»
 * بيسقط و«الورق = ترويسة بلا شعار» بيسقط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
};

const out = path.join(os.tmpdir(), `logo-path-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/pdf.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' }
});
const P = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const opts = (logo) => ({
  title: 'تقرير مبيعات', companyName: 'محل الأخوة', companyPhone: '0100 123 4567', companyAddress: 'القاهرة',
  companyLogo: logo, headers: ['الصنف', 'الكمية', 'القيمة'], rows: [['سيفين', '٣', '٤٥٠٫٠٠']]
});
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const header = (html) => {
  const i = html.indexOf('<header');
  const j = html.indexOf('</header>');
  return i >= 0 && j > i ? html.slice(i, j) : html.slice(0, 1200);
};

console.log('\nشعار التقرير: مسار ملف ما يوصلش الورق');
let htmlPath, htmlNone, htmlData;
await Promise.resolve(P.buildReportHtml(opts('/logos/mark.svg'), false)).then(h => { htmlPath = h; });
await Promise.resolve(P.buildReportHtml(opts(''), false)).then(h => { htmlNone = h; });
await Promise.resolve(P.buildReportHtml(opts(PNG), false)).then(h => { htmlData = h; });

test('١) مسار ملف ⇒ مفيش `<img>` شعار خالص (مش صورة مكسورة)', () => {
  assert.ok(!/<img[^>]+class="logo"/.test(htmlPath), 'مسار ملف لسه بيتحط كصورة — على الورق بيطلع أيقونة مكسورة');
  assert.ok(!htmlPath.includes('/logos/mark.svg'), 'المسار نفسه لسه مطبوع في الورق');
});

test('٢) الورق بشعار مسار = الورق بلا شعار، حرفياً', () => {
  assert.equal(header(htmlPath), header(htmlNone), 'الترويسة اختلفت — يعني المسار أثر في الورق');
});

test('٣) ضابط: data URL صورة ⇒ `<img>` موجود فعلاً (الإصلاح مش بيمنع الشعار الحقيقي)', () => {
  assert.ok(/<img[^>]+class="logo"[^>]+src="data:image\/png;base64,/.test(htmlData), 'الشعار الصحيح اترفض بالغلط');
});

test('٤) تصنيف خانة الشعار: مسار ⇒ unreadable (والرسالة تظهر في الإعدادات)', () => {
  assert.equal(P.logoStatus('/logos/mark.svg'), 'unreadable');
  assert.equal(P.logoStatus('logos/mark.png'), 'unreadable');
  assert.equal(P.logoStatus('C:\\logos\\mark.png'), 'unreadable');
  assert.equal(P.logoStatus(PNG), 'ok');
  assert.equal(P.logoStatus(''), 'none');
  const settings = fs.readFileSync(path.join(ROOT, 'src/components/../pages/Settings.tsx'), 'utf8');
  assert.ok(settings.includes('LOGO_UNREADABLE_HINT'), 'شاشة الإعدادات مش بتعرض «الشعار مش مقروء»');
  assert.ok(/logoUnreadable/.test(settings), 'الإعدادات مش بتفرّق بين صورة وقيمة مش صورة');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
