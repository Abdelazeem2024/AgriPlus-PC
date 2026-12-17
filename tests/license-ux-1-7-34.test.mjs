/**
 * شاشة الترخيص في 1.7.34 (tip34-ب): بند ظاهر · مؤشر انتهاء · شرح التجربة · شريط سفلي ما يغطيش.
 * تغيير عرض ونصوص بس — والحارس ده بيقيس الدالة اللي الهيدر بيقرا بيها + وصل الشاشات.
 * التشغيل: node tests/license-ux-1-7-34.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `licux-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/licenseUi.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const DAY = 86400000;
const NOW = Date.parse('2026-12-12T12:00:00Z');

test('١) الترخيص السنوي البعيد ⇒ «ساري» بلون عادي', () => {
  const n = m.licenseExpiryNotice({ type: 'yearly', expiresAt: '2027-06-01T00:00:00Z', now: NOW });
  assert.equal(n.tone, 'ok', JSON.stringify(n));
  assert.match(n.label, /ساري حتى/);
});

test('٢) قبل الانتهاء بأقل من ١٤ يوم ⇒ تحذير «soon» بالأيام', () => {
  const n = m.licenseExpiryNotice({ type: 'yearly', expiresAt: new Date(NOW + 10 * DAY).toISOString(), now: NOW });
  assert.equal(n.tone, 'soon', JSON.stringify(n));
  assert.match(n.label, /متبقي 10 يوم/);
});

test('٣) بعد الانتهاء ⇒ «ended» برسالة تفعيل', () => {
  const n = m.licenseExpiryNotice({ type: 'yearly', expiresAt: new Date(NOW - 2 * DAY).toISOString(), now: NOW });
  assert.equal(n.tone, 'ended');
  assert.match(n.label, /انتهى/);
});

test('٤) دائم/بلا تاريخ ⇒ مفيش مؤشر (مش صفر كدّاب)', () => {
  assert.equal(m.licenseExpiryNotice({ type: 'permanent', expiresAt: null, now: NOW }).tone, 'none');
});

test('٥) بند «الترخيص» في القائمة الجانبية ومرساة في الإعدادات', () => {
  const sidebar = read('src/components/Sidebar.tsx');
  assert.match(sidebar, /label: 'الترخيص'/, 'مفيش بند ترخيص في القائمة');
  assert.match(sidebar, /\/settings#license/, 'البند مش بيوصل لقسم الترخيص');
  const settings = read('src/pages/Settings.tsx');
  assert.match(settings, /id="license-card"/, 'مفيش مرساة license-card');
  assert.match(settings, /location\.hash === '#license'/, 'مفيش تمرير للمرساة');
});

test('٦) الهيدر بيعرض المؤشر وشارة التجربة بتفتح شرح', () => {
  const top = read('src/components/TopBar.tsx');
  assert.match(top, /licenseExpiryNotice/, 'الهيدر مش بيحسب المؤشر');
  assert.match(top, /data-license-indicator/, 'مفيش مؤشر ترخيص في الهيدر');
  assert.match(top, /data-trial-help/, 'مفيش لوحة شرح للتجربة');
  // ١٣ ديسمبر (قرار القائد): الحارس كان بيقيس وجود كلمة «قراءة فقط» — والنص ده بقى ممنوع
  // لأنه بيوعد بحرية قراءة، والسلوك الفعلي قفل كامل (locksWorkNow). القياس بقى على النص نفسه
  // مقابل السلوك: مفيش وعد بتصدير/نسخة احتياطية، وفيه «الحفظ بيتوقف»، وفيه مدة التجربة.
  assert.match(top, /TRIAL_HELP_TEXT/, 'الشرح مش قاري من المكتبة');
  assert.match(m.TRIAL_HELP_TEXT, /الحفظ بيتوقف|الحفظ متوقف/, 'الشرح مش بيقول إن الحفظ بيتوقف');
  assert.ok(!/نسخة احتياطية|تصدّر|تصدر|التصدير/.test(m.TRIAL_HELP_TEXT), 'الشرح بيوعد بتصدير/نسخة احتياطية والسلوك بيقفلهم');
  assert.match(m.TRIAL_HELP_TEXT, /٣٠ يوماً|30 يوماً/, 'الشرح مش بيذكر مدة التجربة');
});

test('٧) الشريط السفلي ما يغطيش آخر أزرار الصفحة', () => {
  const layout = read('src/components/Layout.tsx');
  assert.match(layout, /<main[^>]*pb-16/, 'مفيش مساحة تحت المحتوى للشريط السفلي');
});

console.log('\nالنتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
