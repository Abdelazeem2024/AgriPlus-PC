/**
 * tip31 — كشف المندوب: الرصيد والحكم ما يتقالوش محسومين وفيه مستند قيمته غير معروفة.
 *
 * القياس قبل الإصلاح: كارت «بضاعة مستلمة» بيقول «الرقم ده مش شامل N مستند»، وكارت «مرتجعات ومدفوعات»
 * بيعرض رقم كامل بلا كلمة، وكارت «الرصيد المتبقي» بيقول حكماً نهائياً («مستحق» / «مسدد») على
 * رصيد ناقص مستنداً.
 *
 * الحكم: كل كارت يقول جانبه هو (مش عدّاد كلي)، والحكم يتغيّر لـ«مش محسوم» لما فيه مستند مجهول.
 *
 * التشغيل: node tip31-statement-unknown-verdict.test.mjs <مسار الشجرة>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] || process.cwd();
const SRC = path.join(ROOT, 'src/pages/RepresentativeStatement.tsx');

let passed = 0, failed = 0;
// غلاف بيستنى الـcallback: الـasync ما بيسيبش رفضه يضيع (كان بيكدب ✓ على وعد لسه ما خلصش).
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const src = fs.readFileSync(SRC, 'utf8');

// تحويل من نص إلى سلوك (١١/١٢): الحساب اتنقل لـ`buildRepresentativeStatement`، فالعدّاد
// بيتقاس بمُدخل حقيقي — مستند مدين مجهول ومستند دائن مجهول، وكل واحد بيتعدّ في جانبه.
await test('العدّاد مقسوم على الجانبين — مش عدّاد واحد', async () => {
  const esbuild = (await import('esbuild')).default;
  const out = path.join(ROOT, 'node_modules', '.tmp', `verdict-lib-${process.pid}.mjs`);
  esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  const lib = await import(out);
  try { fs.unlinkSync(out); } catch { /* ignore */ }
  const rep = { id: 'r1', name: 'حسن' };
  const base = { products: [], stockReceipts: [], representativeReturns: [], payments: [] };
  const debitUnknown = lib.buildRepresentativeStatement(rep, { ...base, stockReceipts: [{ id: 's1', representativeId: 'r1', date: '2026-12-01', items: [{ productId: 'p', productName: 'صنف', quantity: 1, unitCost: 'غير مقروء' }], total: 'غير مقروء' }] }, '', '');
  const creditUnknown = lib.buildRepresentativeStatement(rep, { ...base, payments: [{ id: 'p1', representativeId: 'r1', date: '2026-12-02', amount: 'غير مقروء' }] }, '', '');
  assert.equal(debitUnknown.unknownDebit, 1, 'مفيش عدّاد للمدين');
  assert.equal(debitUnknown.unknownCredit, 0, 'المدين اتعدّ في جانب الدائن');
  assert.equal(creditUnknown.unknownCredit, 1, 'مفيش عدّاد للدائن');
  assert.equal(creditUnknown.unknownDebit, 0, 'الدائن اتعدّ في جانب المدين');
});

await test('كارت الدائن بيقول إن رقمه مش شامل المجهول', () => {
  assert.match(src, /unknownCredit > 0 && \(/, 'كارت الدائن بلا وسم');
  assert.match(src, /data-statement-unknown-credit/, 'مفيش علامة على وسم الدائن');
});

await test('الحكم على الرصيد بيتغيّر لما فيه مستند مجهول', () => {
  assert.match(src, /data-statement-verdict=\{statement\.unknownRows > 0 \? 'unsettled' : 'settled'\}/, 'الحكم مش مربوط بالمجهول');
  assert.match(src, /مش محسوم/, 'مفيش نص «مش محسوم»');
  // الحكم القديم المطلق ما يفضلش شرطاً وحيداً
  const verdictBlock = src.slice(src.indexOf('data-statement-verdict'));
  assert.ok(verdictBlock.includes('statement.unknownRows > 0'), 'الحكم مش بيتفرّع على المجهول');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
