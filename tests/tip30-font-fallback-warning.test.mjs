/**
 * 42 (ب) · التحذير الغائب عند فشل تحميل الخط العربي.
 *
 * المقيس قبل: `getArabicFontBase64` بيمسك فشل التحميل ويرجّع `null` بصمت (`pdf.ts:52-68`)،
 * و`buildReportHtml` بيسيب `fontFace` فاضي، والورق بيطلع بخط بديل **بلا أي كلمة على الشاشة**.
 * المعيار: أحمر لو التصدير عدّى والخط بديل ومفيش تحذير.
 *
 * بعد: الحالة محسوبة (`getLastReportFontStatus`)، والتحذير بيتقال قبل الطباعة وقبل التصدير.
 * القياس هنا بالسلوك: بنكسر `fetch` فعلاً، وبنقرا اللي وصل الشاشة.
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

const bundle = path.join(os.tmpdir(), `fontwarn-${process.pid}.mjs`);
esbuild.buildSync({
  // بوابة المزامنة قبل التصدير: الحارس بيسجّل مزامنة ناجحة فارغة الطابور زي ما
  // storage.ts بيعمل في البرنامج، عشان المقاس يفضل اسم الملف/تحذير الخط.
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))}; export { registerFlush } from ${JSON.stringify(path.join(ROOT, 'src/lib/flushGate.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'binary', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' }
});
const P = await import(bundle);
P.registerFlush(async () => ({ success: true, drained: true }));

const OPTS = {
  companyName: 'محل المبيدات', companyPhone: '0100', companyAddress: 'القاهرة', companyLogo: '',
  title: 'كشف حساب', subtitle: '', headers: ['البند', 'القيمة'], rows: [['رصيد', '1,000.00 ج.م']], notes: []
};

const alerts = [];
globalThis.document = { activeElement: null };
function stubWindow(extra = {}) {
  globalThis.window = {
    alert: (m) => alerts.push(String(m)),
    electronAPI: { showMessageSync: (m) => alerts.push(String(m)), ...extra }
  };
}
stubWindow({ exportHtmlToPdf: () => ({ success: true }) });

await test('الخط فشل: الحالة «مش مضمَّن» والسبب مذكور', async () => {
  globalThis.fetch = async () => { throw new Error('getaddrinfo ENOTFOUND fonts.googleapis.com'); };
  alerts.length = 0;
  const html = await P.buildReportHtml(OPTS, false);
  assert.ok(!/@font-face/.test(html), 'الورق فيه @font-face والخط مش موجود');
  const st = P.getLastReportFontStatus();
  assert.equal(st.ok, false, 'الحالة بتقول الخط موجود وهو مش موجود');
  assert.ok(st.reason.includes('ENOTFOUND') || st.reason.length > 0, 'السبب فاضي');
});

await test('الطباعة بتقول كلمة قبل الورق البديل', async () => {
  globalThis.fetch = async () => { throw new Error('offline'); };
  alerts.length = 0;
  await P.buildReportHtml(OPTS, true);
  // printRtlReport بيبني الورق تاني ويحذّر — بنستدعي الدالة الحقيقية بالكامل
  const before = alerts.length;
  await P.printRtlReport(OPTS);
  assert.ok(alerts.length > before, 'مفيش تحذير قبل الطباعة');
  assert.ok(alerts.some((m) => m.includes('خط بديل')), 'التحذير مش بيقول إن الورق بخط بديل: ' + JSON.stringify(alerts));
});

await test('التصدير بيفشل؟ لأ — بيكمل، بس بكلمة', async () => {
  globalThis.fetch = async () => { throw new Error('offline'); };
  alerts.length = 0;
  stubWindow({ exportHtmlToPdf: () => ({ success: true }) });
  const res = await P.exportReportPdf(OPTS, 'كشف.pdf');
  assert.equal(res.success, true, 'التصدير ما اكملش');
  assert.ok(alerts.some((m) => m.includes('خط بديل')), 'التصدير عدّى بلا تحذير');
});

await test('الخط موجود: مفيش تحذير', async () => {
  // نسخة موديول جديدة: كاش الخط في النسخة الأولى اتحسم على «فشل» (وهو الصح — الفشل بيفضل
  // فشل للجلسة كلها). عشان نقيس الفرع التاني لازم نسخة نضيفة.
  const P2 = await import(bundle + '?fresh=1');
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([0, 1, 2, 3]).buffer });
  alerts.length = 0;
  const html = await P2.buildReportHtml(OPTS, false);
  assert.ok(/@font-face/.test(html), 'الخط موجود والورق مفيهوش تضمين');
  assert.equal(P2.getLastReportFontStatus().ok, true);
  await P2.printRtlReport(OPTS);
  assert.equal(alerts.filter((m) => m.includes('خط بديل')).length, 0, 'تحذير كاذب والخط موجود');
});

console.log(`النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed === 0 ? 0 : 1);
