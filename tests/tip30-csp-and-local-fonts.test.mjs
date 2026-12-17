/**
 * 31 · لا سياسة CSP وخطوط من الإنترنت في كل تشغيل.
 *
 * المقيس قبل: `index.html` كان فيه ٣ وسوم لـ`fonts.googleapis.com` / `fonts.gstatic.com`
 * (preconnect + stylesheet)، و**مفيش** `Content-Security-Policy` في الصفحة ولا في ورق التقرير.
 * يعني كل تشغيل بيطلب خط من الشبكة: محل بلا نت بياخد خط تاني وشكل تاني، والصفحة بلا سياسة
 * أمان محتوى.
 *
 * المقاس هنا (على الشجرة): مفيش أي مرجع خارجي في HTML التطبيق ولا في CSS، والخط محزوم من
 * `src/assets/fonts`، وسياسة CSP موجودة في الاتنين، وهاش السكربت المضمَّن في السياسة مطابق
 * للسكربت الفعلي (أي تعديل في السكربت من غير تعديل الهاش بيسقّط التست).
 *
 * **مش مقاس هنا:** إن البرنامج فعلاً مابيعملش طلب شبكة وقت التشغيل — ده بيتقاس على المثبَّت.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
const pdf = fs.readFileSync(path.join(ROOT, 'src/lib/pdf.ts'), 'utf8');

test('index.html مفيهوش أي خط من الإنترنت', () => {
  assert.ok(!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(html), 'لسه فيه مرجع لخطوط جوجل');
  assert.ok(!/https?:\/\/[^\s"']*\.(woff2?|ttf|otf)/i.test(html), 'لسه فيه خط من رابط خارجي');
});

test('الخط محزوم من ملف في المشروع', () => {
  assert.ok(/@font-face/.test(css), 'مفيش @font-face');
  const m = css.match(/url\(["']?([^"')]+)["']?\)/);
  assert.ok(m, 'مفيش url في @font-face');
  const rel = m[1].replace(/^\.\//, '');
  assert.ok(!/^https?:/i.test(m[1]), 'الخط لسه من رابط: ' + m[1]);
  assert.ok(fs.existsSync(path.join(ROOT, 'src', rel)), 'ملف الخط مش موجود في الشجرة: ' + rel);
});

test('سياسة CSP موجودة في التطبيق وبتحبس المصادر', () => {
  const m = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  assert.ok(m, 'مفيش CSP في index.html');
  const csp = m[1];
  assert.ok(/default-src 'self'/.test(csp), 'مفيش default-src self');
  assert.ok(/object-src 'none'/.test(csp), 'مفيش object-src none');
  assert.ok(/frame-ancestors 'none'/.test(csp), 'مفيش frame-ancestors none');
  assert.ok(!/default-src \*/.test(csp), 'السياسة مفتوحة على الكل');
});

test('هاش السكربت المضمَّن مطابق للسكربت الفعلي', () => {
  const csp = html.match(/content="([^"]*sha256-[^"]*)"/)[1];
  const declared = csp.match(/sha256-([A-Za-z0-9+/=]+)/)[1];
  // المتصفح بيحسب هاش **محتوى العنصر كامل** — بالأسطر والمسافات اللي جوّه `<script>`.
  // الـregex القديم كان بيشيل الـ`\n` اللي بعد `<script>` والـ`\n    ` اللي قبل `</script>`،
  // فبيحسب هاش نص مقصوص ويطابق الهاش المعلن اللي اتولد بنفس القصّة — والتست يعدّي والسياسة
  // بتحجب السكربت فعلاً (ومضة بيضاء + خطأ CSP في الكونسول).
  const script = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(script, 'السكربت المضمَّن مش موجود');
  const actual = crypto.createHash('sha256').update(script[1], 'utf8').digest('base64');
  assert.equal(declared, actual, 'هاش CSP مش مطابق للسكربت — السكربت هيتقفل');
});

test('ورق التقرير ليه سياسته كمان', () => {
  assert.ok(/Content-Security-Policy/.test(pdf), 'ورق التقرير بلا سياسة');
  assert.ok(/default-src 'none'/.test(pdf), 'سياسة الورق مش مقفولة');
});

console.log(`النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed === 0 ? 0 : 1);
