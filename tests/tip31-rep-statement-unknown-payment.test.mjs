/**
 * دفعة المندوب غير المقروءة: كانت بتفضل نصاً خاماً ⇒ العدّاد صفر مجهول، والجمع النصّي
 * «0غير معروف»، والمتبقي NaN ⇒ الورق يطبع 0.00 والحكم «مسدد».
 * الحارس بيقيس الحساب نفسه (buildRepresentativeStatement) والورق (buildReportHtml).
 * التشغيل: node tests/tip31-rep-statement-unknown-payment.test.mjs [الشجرة]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.argv[2] || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = path.join(ROOT, 'node_modules', '.tmp');
fs.mkdirSync(tmp, { recursive: true });
const bundle = (name, src) => {
  const out = path.join(tmp, `${name}-${process.pid}.mjs`);
  esbuild.buildSync({ stdin: { contents: src, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', loader: { '.ttf': 'dataurl' } });
  return out;
};
const stOut = bundle('tip31-repstmt', `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};`);
const pdfOut = bundle('tip31-repstmt-pdf', `export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};`);
const ST = await import(stOut);
const PDF = await import(pdfOut);
process.on('exit', () => { for (const p of [stOut, pdfOut]) { try { fs.unlinkSync(p); } catch { /* ignore */ } } });

const rep = { id: 'rep1', name: 'محمود' };
const data = (paymentAmount) => ({
  products: [{ id: 'p1', name: 'صنف', purchasePrice: 200, salePrice: 250 }],
  stockReceipts: [{ id: 'rec1', representativeId: 'rep1', date: '2026-12-09', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitCost: 200 }], total: 200 }],
  representativeReturns: [],
  payments: [{ id: 'pay1', representativeId: 'rep1', date: '2026-12-10', amount: paymentAmount, notes: 'دفعة' }]
});

const clean = ST.buildRepresentativeStatement(rep, data(50), '', '');
const bad = ST.buildRepresentativeStatement(rep, data('غير مقروء'), '', '');

assert.equal(clean.unknownRows, 0, 'الحالة النضيفة اتعدّت مجهولة');
assert.equal(clean.remainingText, '150', 'الحالة النضيفة: المتبقي غلط');
// قرار مسمّى (تصحيح المالك): الموجب = المستحق للمندوب على المحل
assert.equal(clean.verdictText, 'المستحق للمندوب على المحل (استلم بضاعة ودفع أقل)', 'الحالة النضيفة: الحكم غلط');

assert.equal(bad.unknownCredit, 1, 'الدفعة غير المقروءة ما اتعدّتش مجهولة (credit مش null)');
assert.equal(bad.unknownRows, 1, 'unknownRows لسه صفر — الجمع النصّي بيفسد الحكم');
assert.equal(bad.remainingText, 'غير معروف', 'المتبقي لسه رقم — لازم «غير معروف»');
assert.match(bad.verdictText, /مش محسوم/, 'الحكم لسه بيقول مسدد');
assert.ok(Number.isFinite(bad.totalCredit), 'totalCredit مش رقم — الجمع النصّي رجع');

const html = await PDF.buildReportHtml({
  title: 'كشف حساب مندوب — تجربة',
  headers: ['التاريخ', 'النوع', 'المرجع', 'مدين', 'دائن', 'الرصيد', 'ملاحظات'],
  rows: [['2026-12-09', 'استلام', 'R-1', '200.00', '', '200.00', '']],
  balanceSummary: {
    label: 'إجمالي المديونية على المحل تجاه المندوب: محمود',
    totalDebit: bad.totalDebit, totalCredit: bad.totalCredit,
    remaining: bad.remainingText,
    debitLabel: 'إجمالي بضاعة مستلمة', creditLabel: 'إجمالي مرتجعات + مدفوعات'
  }
}, true);
assert.match(html, /غير معروف/, 'الورق مش بيطبع «غير معروف»');
assert.ok(!/0\.00<\/span>\s*<\/div>\s*<div class="balance-item/.test(html), 'الورق لسه بيطبع 0.00 في خانة المتبقي');

console.log(`\nالنتيجة: نجح (${5} فحوص)`);
