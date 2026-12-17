/**
 * tip31 — كشف المندوب على الورق: نفس حكم الشاشة، والرصيد التراكمي ما يكمّلش كأن المستند موجود.
 *
 * القياس (القارئ C على `ad857b7f`): الشاشة بتقول «مش محسوم — فيه ١ مستند قيمته غير معروفة»،
 * والورق بيطبع ٣٬٨٠٠ بلا كلمة (٨٬٥٨٣ حرف قِيسوا كامل)، وصف المستند المجهول في عمود الرصيد
 * التراكمي مكتوب فيه نفس رقم الصف اللي قبله بالحرف.
 *
 * الحارس هنا بيقيس إن الورق **يقدر** يحمل الحكم (بيتولد فعلاً من `buildReportHtml`).
 * تمريرة الصفحة ⇒ الورق (إن الصفحة بتبعت `scopeNote` و`remainingLabel` فعلاً) **بتتقاس في
 * `phase5-rep-statement-paper-matches-screen.test.mjs`**: هناك الصفحة بتشتغل، وزر «طباعة»
 * بيتضغط، وخيارات الورق اللي الصفحة بعتتها هي اللي بتتبني وتتقاس. الحارس ده ما بيقراهاش من
 * نص المصدر — القياس من المصدر اتحوّل لقياس على المُنفَّذ (قرار main، ١٦ ديسمبر).
 *
 * التشغيل: node tip31-statement-paper-verdict.test.mjs <مسار الشجرة>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
// الاختبارات هنا async: تجميع + انتظار في الآخر. `try { fn(); }` على دالة async بيطبع ✓
// فوراً ويسيب الـassertions جوّه وعد مش منتظَر — شاهد كاذب.
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

fs.mkdirSync(path.join(ROOT, 'node_modules', '.tmp'), { recursive: true });
const out = path.join(ROOT, 'node_modules', '.tmp', `tip31-paper-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  loader: { '.ttf': 'dataurl' }
});
const PDF = await import(out);

// حزمة المحاسبة للدوال المشتركة (عنوان الاتجاه) — نفس نمط باقي التيستات.
const accOut = path.join(ROOT, 'node_modules', '.tmp', `tip31-acc-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: accOut, logLevel: 'silent'
});
const acc = await import(accOut);
process.on('exit', () => { try { fs.unlinkSync(accOut); } catch { /* ignore */ } });
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const opts = (scopeNote) => ({
  title: 'كشف حساب مندوب — تجربة',
  headers: ['التاريخ', 'النوع', 'المرجع', 'مدين', 'دائن', 'الرصيد', 'ملاحظات'],
  rows: [['2026-12-09', 'استلام', 'R-1', '3,800.00', '', 'بعد مستند غير معروف (3,800.00)', '']],
  balanceSummary: {
    label: 'إجمالي المستحق للمندوب على المحل: تجربة',
    totalDebit: 3800, totalCredit: 0, remaining: 3800,
    debitLabel: 'إجمالي بضاعة مستلمة', creditLabel: 'إجمالي مرتجعات + مدفوعات',
    ...(scopeNote ? { scopeNote } : {})
  }
});

test('الورق بيحمل سطر الحكم لما يتبعت (مش موجود بالصدفة)', async () => {
  const withNote = await PDF.buildReportHtml(opts('مش محسوم — فيه ١ مستند قيمته غير معروفة، والأرقام دي للمعروف بس'), true);
  assert.match(withNote, /مش محسوم/, 'الورق مش بيطبع الحكم');
  assert.match(withNote, /مستند قيمته غير معروفة/, 'الحكم مش مسمّى');
  const withoutNote = await PDF.buildReportHtml(opts(null), true);
  assert.doesNotMatch(withoutNote, /مش محسوم/, 'الحكم بيظهر بلا سبب');
});


const opts2 = (extra) => ({
  title: 'كشف — تجربة',
  headers: ['التاريخ', 'النوع', 'المرجع', 'مدين', 'دائن', 'الرصيد', 'ملاحظات'],
  rows: [['2026-12-09', 'استلام', 'R-1', '3,800.00', '', '3,800.00', '']],
  balanceSummary: {
    label: 'إجمالي المديونية', totalDebit: 3800, totalCredit: 0, remaining: 3800,
    ...(extra || {})
  }
});

const stmt = fs.readFileSync(path.join(ROOT, 'src/pages/RepresentativeStatement.tsx'), 'utf8');


test('عنوان الكشف يتبع إشارة الرصيد — موجب للمندوب، سالب للمحل', () => {
  // ورقة عنوانها «المديونية على المحل» ورقمها -300 ما بتقولش مين مدين لمين.
  // تعديل مقصود ١٢/١٢: كان بيثبّت العنوان المقلوب لنفس الرصيد الموجب. الشرط ما اتغيرش
  // (العنوان يتبع إشارة الرصيد)، والنص المثبَّت بقى الجملة اللي حكم الكشف نفسه بيقولها.
  assert.equal(acc.statementDirectionLabel(3800, 'حسن'), 'إجمالي المستحق للمندوب على المحل (استلم بضاعة ودفع أقل): حسن');
  assert.equal(acc.statementDirectionLabel(-300, 'حسن'), 'إجمالي المستحق للمحل على المندوب (دفع أكتر مما استلم): حسن');
  // تغيير مقصود ١١/١٢ (قرار المالك): الصفر كان بيقع في فرع الموجب، فالورق يقول «المديونية على
  // المحل تجاه المندوب: حسن» وجنبه 0.00، والشاشة تقول «مسدد». الحالة الصفر بقت «مسدد — مفيش مستحق».
  // قرار مسمّى: صفر ⇒ «مسدَّد بالكامل» (اتغيّرت مع تصحيح اتجاه الكشف)
assert.equal(acc.statementDirectionLabel(0, 'حسن'), 'مسدَّد بالكامل');
  assert.match(stmt, /statementDirectionLabel\(statement\.balance/, 'الصفحة ما بتستخدمش العنوان حسب الإشارة');
  assert.doesNotMatch(stmt, /دائن لصالح الشركة/, 'صياغة الشاشة القديمة الغامضة لسه موجودة');
});

test('صندوق الملخص: عنوان الاتجاه والرقم يتفقوا — مفيش سالب تحت عنوان بيسمّي جهة', async () => {
  // القاعدة: العنوان بيسمّي الاتجاه، والرقم مقدار موجب. عمود الرصيد التراكمي يفضل بالإشارات.
  assert.equal(acc.statementDirectionLabel(-300, 'حسن'), 'إجمالي المستحق للمحل على المندوب (دفع أكتر مما استلم): حسن');
  // تحويل من نص إلى سلوك (١١/١٢): الصفحة بقت بتاخد النص من `statement.remainingText`/`verdictText`
  // اللي بيتحسبوا في lib، فالمقيس هو الرقم نفسه مش شكل السطر.
  const esbuild2 = (await import('esbuild')).default;
  const libOut = path.join(ROOT, 'node_modules', '.tmp', `paper-lib-${process.pid}.mjs`);
  esbuild2.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: libOut, logLevel: 'silent' });
  const lib = await import(libOut);
  try { fs.unlinkSync(libOut); } catch { /* ignore */ }
  const rep2 = { id: 'r2', name: 'حسن' };
  const paidMore = lib.buildRepresentativeStatement(rep2, { products: [], stockReceipts: [], representativeReturns: [], payments: [{ id: 'x', representativeId: 'r2', date: '2026-12-03', amount: 500 }] }, '', '');
  assert.equal(paidMore.remainingText, '500', 'صندوق الورق مش بياخد المقدار الموجب');
  assert.equal(paidMore.verdictText, 'المستحق للمحل على المندوب (دفع أكتر مما استلم)', 'الحكم مش بيسمّي الجهة');
  const html = await PDF.buildReportHtml({
    ...opts(null),
    balanceSummary: {
      label: acc.statementDirectionLabel(-300, 'حسن'),
      totalDebit: 200, totalCredit: 500, remaining: 300,
      debitLabel: 'إجمالي بضاعة مستلمة', creditLabel: 'إجمالي مرتجعات + مدفوعات'
    }
  }, true);
  const txt = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(txt, /إجمالي المستحق للمحل على المندوب[^:]*: حسن/, 'العنوان مش بيسمّي الجهة');
  assert.doesNotMatch(txt, /-300/, 'الرقم لسه بسالب تحت عنوان بيسمّي جهة');
  assert.match(txt, /300\.00/, 'الرقم الموجب مش على الورق');
});

test('عمود الرصيد التراكمي بيتسمّى عند المستند المجهول', () => {
  assert.match(stmt, /بعد مستند غير معروف/, 'الرصيد التراكمي بيكمّل برقم بلا وسم');
});


test('خانة المتبقي: «المتبقي المعروف» لما فيه مجهول، و«الحالي» لما مفيش — الحالة السليمة ما اتغيّرتش', async () => {
  const unknown = await PDF.buildReportHtml(opts2({ scopeNote: 'مش محسوم', remainingLabel: 'المتبقي المعروف' }), true);
  assert.match(unknown, /المتبقي المعروف/, 'الخانة لسه بتقول «الحالي» مع مستند مجهول');
  assert.doesNotMatch(unknown, /المتبقي \(الرصيد الحالي\)/, 'التسمية القديمة لسه ظاهرة مع المجهول');
  const healthy = await PDF.buildReportHtml(opts2(null), true);
  assert.match(healthy, /المتبقي \(الرصيد الحالي\)/, 'الحالة السليمة اتغيّرت');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
