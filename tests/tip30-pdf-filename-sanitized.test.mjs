/**
 * ص15 · اسم ملف PDF: اللي الموظف بيشوفه في حوار الحفظ هو اللي بيطلع على القرص.
 *
 * المعيار (PHASE4-ACCEPTANCE-CRITERIA، سطر ٩٥) بيقيس ٥ أسماء: عميل فيه `/`، عميل فيه `:`،
 * اسم ٨٠ حرف عربي، اسم ٢٠٠ حرف، واسم بينتهي بمسافة. أحمر لو الاسم اللي في الحوار فيه رموز
 * ممنوعة، أو اللي على القرص مختلف عنه، أو التنضيف ما اشتغلش.
 *
 * المقاس هنا: (١) الدالة نفسها على الخمسة، (٢) `exportReportPdf` بيمرّر الاسم المنضَّف فعلاً
 * لـIPC (بقناة مزيّفة بتسجّل اللي وصل)، (٣) نسخة العملية الرئيسية في `main.cjs` بتطلّع نفس
 * الاسم بالحرف — فالحوار والقرص متطابقين.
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

const bundle = path.join(os.tmpdir(), `pdffn-${process.pid}.mjs`);
esbuild.buildSync({
  // بوابة المزامنة قبل التصدير: الحارس بيسجّل مزامنة ناجحة فارغة الطابور زي ما
  // storage.ts بيعمل في البرنامج، عشان المقاس يفضل اسم الملف/تحذير الخط.
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))}; export { registerFlush } from ${JSON.stringify(path.join(ROOT, 'src/lib/flushGate.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' }
});
const P = await import(bundle);
P.registerFlush(async () => ({ success: true, drained: true }));

/** نسخة العملية الرئيسية — بتتستخرج من الملف نفسه وبتتنفّذ، مش بنقارن نص. */
function mainSanitizer() {
  const src = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
  const start = src.indexOf('function sanitizeReportFileName(');
  assert.ok(start > 0, 'مفيش sanitizeReportFileName في main.cjs');
  let depth = 0, i = src.indexOf('{', start);
  const from = i;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  const body = src.slice(start, i + 1);
  const reserved = src.slice(src.lastIndexOf('const REPORT_RESERVED_NAMES', start), start).split('\n')[0];
  return new Function(`${reserved}\n${body}\nreturn sanitizeReportFileName;`)();
}

const NAMES = [
  ['أحمد/محمد', 'كشف-حساب-أحمد/محمد'],
  ['شركة: النور', 'شركة: النور'],
  ['٨٠ حرف عربي', 'ا'.repeat(80)],
  ['٢٠٠ حرف', 'ب'.repeat(200)],
  ['بينتهي بمسافة', 'كشف عميل ']
];

const forbidden = /[\\/:*?"<>|]/;
const OPTS = {
  companyName: 'محل المبيدات', companyPhone: '0100', companyAddress: 'القاهرة', companyLogo: '',
  title: 'كشف حساب', subtitle: '', headers: ['البند', 'القيمة'], rows: [['رصيد', '1,000.00 ج.م']], notes: []
};

await test('الدالة تنضّف الخمسة وتخرج .pdf', () => {
  for (const [label, raw] of NAMES) {
    const out = P.sanitizeReportFileName(raw);
    assert.ok(out.endsWith('.pdf'), `${label}: مفيش .pdf — ${out}`);
    assert.ok(!forbidden.test(out), `${label}: رمز ممنوع عدّى — ${out}`);
    assert.ok(Array.from(out).length <= 80, `${label}: أطول من ٨٠ — ${Array.from(out).length}`);
    assert.ok(out.length > 4, `${label}: اسم فاضي`);
  }
});

await test('مفيش مسافة أو نقطة قبل .pdf', () => {
  for (const [, raw] of NAMES) {
    const out = P.sanitizeReportFileName(raw);
    assert.ok(!/[\s.]\.pdf$/.test(out), `مسافة/نقطة قبل الامتداد — ${out}`);
  }
});

await test('أسماء ويندوز المحجوزة بتتسبق', () => {
  for (const raw of ['CON', 'nul', 'PRN.pdf', 'LPT1']) {
    const out = P.sanitizeReportFileName(raw);
    assert.ok(out.startsWith('_'), `${raw}: اسم محجوز عدّى — ${out}`);
  }
});

await test('exportReportPdf بيمرّر الاسم المنضَّف للقناة', async () => {
  const seen = [];
  // 11 ديسمبر (بند 42ب): `warnIfFontMissing` بينادي `window.alert` عبر dialogs.ts، فالستَب لازم يعرّفه وإلا الاختبار بيفشل بعيب بيئة مش بعيب كود.
  globalThis.window = { alert: () => {}, electronAPI: { exportHtmlToPdf: (html, name) => { seen.push(name); return { success: true }; } } };
  await P.exportReportPdf({ ...OPTS }, 'كشف-حساب-أحمد/محمد.pdf');
  assert.equal(seen.length, 1, 'النداء ما وصلش');
  assert.ok(!forbidden.test(seen[0]), 'الاسم اللي وصل فيه رمز ممنوع — ' + seen[0]);
  assert.equal(seen[0], P.sanitizeReportFileName('كشف-حساب-أحمد/محمد.pdf'));
});

await test('بدون اسم مقترح: العنوان المشتق بينضّف كمان', async () => {
  const seen = [];
  // 11 ديسمبر (بند 42ب): `warnIfFontMissing` بينادي `window.alert` عبر dialogs.ts، فالستَب لازم يعرّفه وإلا الاختبار بيفشل بعيب بيئة مش بعيب كود.
  globalThis.window = { alert: () => {}, electronAPI: { exportHtmlToPdf: (html, name) => { seen.push(name); return { success: true }; } } };
  await P.exportReportPdf({ ...OPTS, title: 'كشف: عميل/س' });
  assert.ok(seen.length === 1 && !forbidden.test(seen[0]), 'العنوان المشتق طلّع رمز ممنوع — ' + seen[0]);
});

await test('نسخة main.cjs بتطلّع نفس اسم الواجهة بالحرف', () => {
  const main = mainSanitizer();
  for (const [label, raw] of [...NAMES, ['محجوز', 'CON'], ['عادي', 'كشف حساب عميل']]) {
    assert.equal(main(raw), P.sanitizeReportFileName(raw), `${label}: نسخة main مختلفة — ${main(raw)} ≠ ${P.sanitizeReportFileName(raw)}`);
  }
});

console.log(`النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed === 0 ? 0 : 1);
