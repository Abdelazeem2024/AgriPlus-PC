/**
 * tip31 — ورق كشف المندوب ما يطمّنش المحل غلط لما فيه مستند قيمته غير معروفة.
 *
 * المقيس (قارئ C، ١١ ديسمبر ١٧:١٩): مستند وحيد قيمته غير مقروءة ⇒ الورق كان يطبع
 * «مسدد — مفيش مستحق» وجنبه «المتبقي (الرصيد الحالي) غير معروف»، والشاشة تقول «مش محسوم».
 * السبب: العنوان بيتحسب من المعروف بس (صفر = صفر ⇒ «مسدد») — `accounting.ts`
 * `statementDirectionLabel(balance, name)`.
 *
 * القاعدة: وجود مستند مجهول يغلب إشارة الرصيد. العنوان «مش محسوم» ويسمّي العدد،
 * والصفر الحقيقي (بلا مجهول) يفضل «مسدد»، والموجب/السالب يفضلوا زي ما هما.
 *
 * التيست بيقيس الدالة اللي الشاشة والورق بيقروا منها — نفس المصدر الواحد، مش نسخة تانية.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `tip31-repheader-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { statementDirectionLabel } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.png': 'empty', '.svg': 'text' }
});
const { statementDirectionLabel } = await import(out);
// ورّق كشف المندوب نفسه — نفس مولّد الورق اللي الشاشة بتطبعه.
const outPdf = path.join(os.tmpdir(), `tip31-reppdf-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: outPdf, logLevel: 'silent',
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.png': 'empty', '.svg': 'text' }
});
const { buildReportHtml } = await import(outPdf);
const statementPaper = async (balanceSummary) => {
  const html = await buildReportHtml({
    title: 'كشف حساب مندوب — مندوب', subtitle: 'المندوب: مندوب',
    headers: ['التاريخ', 'النوع', 'المرجع', 'مدين', 'دائن', 'الرصيد', 'ملاحظات'],
    rows: [['9 ديسمبر 2026', 'استلام بضاعة', 'sr1', 'غير معروف', '', 'بعد مستند غير معروف (0.00 ج.م)', '']],
    companyName: 'محل', companyPhone: '', companyAddress: '', companyLogo: '', notes: [],
    balanceSummary
  }, false);
  return String(html).replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
};

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

// ── الحالة اللي فتحت البند: كل المستندات مجهولة ⇒ الرصيد المعروف صفر ──
test('رصيد معروف صفر + مستند مجهول ⇒ «مش محسوم» مش «مسدد»', () => {
  const label = statementDirectionLabel(0, 'مندوب', 1);
  assert.ok(/^مش محسوم/.test(label), `العنوان طلع «${label}» — ورقة مجهولة بتقول مسدد`);
  assert.ok(/1 مستند/.test(label), 'العنوان مش بيسمّي عدد المستندات المجهولة: ' + label);
  assert.ok(!/مسدَّد|مسدد/.test(label), 'كلمة «مسدَّد» لسه في عنوان ورقة فيها مجهول: ' + label);
});

test('موجب + مجهول ⇒ «مش محسوم» (الرقم المعروف مش إذن بالطمأنة)', () => {
  const label = statementDirectionLabel(3800, 'مندوب', 2);
  assert.ok(/^مش محسوم/.test(label), `العنوان طلع «${label}»`);
  assert.ok(/2 مستند/.test(label), 'العدد مش مذكور: ' + label);
});

test('سالب + مجهول ⇒ «مش محسوم» (الاتجاه مش معروف برضه)', () => {
  const label = statementDirectionLabel(-300, 'مندوب', 1);
  assert.ok(/^مش محسوم/.test(label), `العنوان طلع «${label}»`);
});

// ── الضوابط: اللي كان صح يفضل صح ──
test('ضابط: صفر بلا مجهول ⇒ «مسدَّد بالكامل»', () => {
  // (١٤ ديسمبر) النص النهائي المطابق للهاتف.
  assert.equal(statementDirectionLabel(0, 'مندوب', 0), 'مسدَّد بالكامل');
  assert.equal(statementDirectionLabel(0, 'مندوب'), 'مسدَّد بالكامل', 'النداء القديم (بلا عدّاد) لازم يفضل شغال');
});

// تعديل مقصود ١٢/١٢ (بإذن المسار، تدقيق عدائي): العنوان كان «المديونية على المحل تجاه المندوب»
// لنفس الرصيد الموجب اللي الحكم في الكشف بيقول عنه «المستحق للمحل على المندوب» — صياغتين
// متعاكستين لنفس الاتجاه على ورقين. العنوان بقى بنفس جملة الحكم، والحارس بيثبّت الجملة الموحّدة.
test('ضابط: موجب بلا مجهول ⇒ «إجمالي المستحق للمندوب على المحل»', () => {
  assert.equal(statementDirectionLabel(200, 'مندوب', 0), 'إجمالي المستحق للمندوب على المحل (استلم بضاعة ودفع أقل): مندوب');
});

test('ضابط: سالب بلا مجهول ⇒ «إجمالي المستحق للمحل على المندوب»', () => {
  assert.equal(statementDirectionLabel(-300, 'مندوب', 0), 'إجمالي المستحق للمحل على المندوب (دفع أكتر مما استلم): مندوب');
});

// ── الورق نفسه: الخانة ما تطبعش صفر مكان المجهول، وتسمّي نفسها «المعروف» ──
test('ورق: رصيد مجهول ⇒ «المتبقي المعروف» + «غير معروف»، ومفيش 0.00', async () => {
  const txt = await statementPaper({
    label: 'مش محسوم — فيه 1 مستند قيمته غير معروفة',
    totalDebit: 0, totalCredit: 0, remaining: 'غير معروف',
    debitLabel: 'إجمالي بضاعة مستلمة', creditLabel: 'إجمالي مرتجعات + مدفوعات',
    scopeNote: 'مش محسوم — فيه 1 مستند قيمته غير معروفة، والأرقام دي للمعروف بس',
    remainingLabel: 'المتبقي المعروف'
  });
  assert.ok(/المتبقي المعروف/.test(txt), 'الخانة مش مسمّاة «المتبقي المعروف»: ' + (txt.match(/المتبقي[^\d]{0,30}/) || [''])[0]);
  assert.ok(/غير معروف/.test(txt), 'القيمة مش «غير معروف»');
  assert.ok(!/المتبقي المعروف\s*0\.00/.test(txt), 'الورق طبع 0.00 مكان المجهول');
  assert.ok(/والأرقام دي للمعروف بس/.test(txt), 'سطر النطاق مش مطبوع جنب الإجماليات');
});

test('ضابط ورق: رصيد سليم ⇒ «المتبقي (الرصيد الحالي)» برقمه', async () => {
  const txt = await statementPaper({
    label: 'إجمالي المستحق للمحل على المندوب', totalDebit: 200, totalCredit: 0, remaining: 200,
    debitLabel: 'إجمالي بضاعة مستلمة', creditLabel: 'إجمالي مرتجعات + مدفوعات'
  });
  assert.ok(/المتبقي \(الرصيد الحالي\)/.test(txt), 'التسمية الافتراضية اتغيّرت');
  assert.ok(/200\.00/.test(txt), 'الرقم مش مطبوع');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log(`  ✅ ${name}`); passed += 1; }
  catch (e) { console.log(`  ❌ ${name}\n     ${e.message}`); failed += 1; }
}
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل\n`);
if (failed > 0) process.exit(1);
