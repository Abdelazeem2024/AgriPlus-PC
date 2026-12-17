/**
 * AGP-213 — اتجاه الورقة (landscape) لازم يتنفّذ، واسم ملف التقرير ما يتصادمش
 * =====================================================================
 * الورقة العريضة كانت بتتطبع طولي فبتقصّ الأعمدة (مقاس في مراجعة البكسلات ١٧ ديسمبر)،
 * واسم الملف المؤقت لازم يفرّق بين تقريرين مختلفين في نفس اللحظة.
 *
 * التشغيل: node tests/guard-agp213-paper-orientation.test.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `paper213-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', loader: { '.ttf': 'dataurl' } });
const PDF = await import(out);
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

const base = { title: 'ورقة الأصناف', companyName: 'محل', headers: ['أ', 'ب', 'ج'], rows: [['1', '2', '3']] };
const portrait = await PDF.buildReportHtml(base, false);
const landscape = await PDF.buildReportHtml({ ...base, landscape: true }, false);
check("الطولي بيفضل A4 portrait", /size:\s*A4\s*portrait/.test(portrait), (portrait.match(/@page[^}]*}/) || [''])[0].slice(0, 80));
check("والأفقي بقى A4 landscape", /size:\s*A4\s*landscape/.test(landscape), (landscape.match(/@page[^}]*}/) || [''])[0].slice(0, 80));
check('والجدول ما يتجاوزش عرض الورقة', /table-layout:\s*fixed/.test(landscape) && /max-width:\s*100%/.test(landscape), 'مفيش ضبط عرض');

console.log('\nاسم الملف: تقريران مختلفان ما يتصادموش');
const a = PDF.sanitizeReportFileName('كشف حساب - أحمد فتحي - 2026-12-01');
const b = PDF.sanitizeReportFileName('كشف حساب - أحمد فتحي - 2026-12-02');
check('الاسمان مختلفان', a !== b, a + ' / ' + b);
check('وما فيهمش محارف ممنوعة', !/[\\/:*?"<>|]/.test(a) && !/[\\/:*?"<>|]/.test(b), a);
check('والطول محدود', a.length <= PDF.REPORT_FILE_NAME_MAX, 'len=' + a.length);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
