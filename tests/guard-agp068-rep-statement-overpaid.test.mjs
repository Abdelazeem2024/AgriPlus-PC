/**
 * AGP-068 (B-NEW-10 · R-126) — «دفعة زيادة» في كشف المندوب: نطاق خاطئ وحكم مع مجهول وصياغة مضلّلة.
 *
 * المقاس في التقرير: الزيادة كانت بتتحسب بنطاق غلط (المطابقة الحرفية لنوع السطر كانت بترجّع صفر
 * مستلم ⇒ «الزيادة» تطلع كل المدفوع)، وكانت بتطلع **رقماً قاطعاً** تحت حكم «مش محسوم» لما فيه
 * مستند قيمته غير معروفة، والصياغة كانت مضلّلة.
 *
 * الحارس بيقيس `buildRepresentativeStatement` الحقيقي (نفس اللي الشاشة والورق بيقروا منه):
 *  ١) النطاق: مدفوع ٦٠٠ على (استلام ٥٠٠ − مرتجع ١٠٠) ⇒ الزيادة **٢٠٠** بتاريخ آخر دفعة.
 *  ٢) الرصيد: الزيادة **مش** داخلة في الإجماليات ولا الرصيد (الرصيد = ٥٠٠−١٠٠−٦٠٠ = −٢٠٠).
 *  ٣) مع مستند مجهول ⇒ مفيش رقم قاطع: `overpaid` فاضي، والحكم «مش محسوم»، والمتبقي «غير معروف».
 *  ٤) مدفوع أقل من المستحق ⇒ مفيش زيادة.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `agp068-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { buildRepresentativeStatement } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const D = '2026-12-01';
const rep = { id: 'r1', name: 'مندوب أ' };
const product = { id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300 };

const dataWith = ({ receiptTotal = 500, returnTotal = 100, payments = [], extraReceiptItems } = {}) => ({
  products: [product],
  stockReceipts: [{
    id: 'sr1', representativeId: 'r1', representativeName: 'مندوب أ', supplierName: 'مورد', date: D,
    items: extraReceiptItems || [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100, total: receiptTotal, unit: 'عبوة' }],
    totalValue: receiptTotal, paidAmount: 0, notes: '', paymentMethod: 'cash', createdAt: D
  }],
  representativeReturns: [{
    id: 'rr1', representativeId: 'r1', representativeName: 'مندوب أ', date: D,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: returnTotal, total: returnTotal, unit: 'عبوة' }],
    totalValue: returnTotal, paidAmount: 0, notes: '', type: 'cash', createdAt: D
  }],
  payments: payments.map((p, i) => ({ id: 'pay' + i, representativeId: 'r1', representativeName: 'مندوب أ', date: p.date || D, notes: '', method: 'cash', createdAt: D, amount: p.amount })),
  invoices: [], collections: [], returns: [], customers: []
});

test('النطاق: مدفوع ٦٠٠ على (٥٠٠ − ١٠٠) ⇒ الزيادة ٢٠٠ بتاريخ آخر دفعة', () => {
  const st = buildRepresentativeStatement(rep, dataWith({ payments: [{ amount: 300, date: '2026-12-05' }, { amount: 300, date: '2026-12-20' }] }), '', '');
  assert.ok(st, 'مفيش كشف');
  assert.ok(st.overpaid, 'الزيادة مش ظاهرة: ' + JSON.stringify(st.overpaid));
  assert.equal(st.overpaid.amount, 200, 'قيمة الزيادة غلط: ' + st.overpaid.amount);
  assert.equal(st.overpaid.date, '2026-12-20', 'تاريخ الزيادة مش تاريخ آخر دفعة: ' + st.overpaid.date);
});

test('الزيادة مش داخلة في الرصيد ولا الإجماليات', () => {
  const st = buildRepresentativeStatement(rep, dataWith({ payments: [{ amount: 600 }] }), '', '');
  assert.equal(st.balance, -200, 'الرصيد اتغيّر بسبب الزيادة: ' + st.balance);
  // الدائن = المرتجع (١٠٠) + الدفعات (٦٠٠) = ٧٠٠ — الزيادة نفسها مش سطر في الكشف.
  assert.equal(st.totalCredit, 700, 'إجمالي الدائن غلط: ' + st.totalCredit);
  assert.equal(st.totalDebit, 500, 'إجمالي المدين غلط: ' + st.totalDebit);
});

test('مع مستند مجهول ⇒ مفيش رقم قاطع، والحكم «مش محسوم» والمتبقي «غير معروف»', () => {
  const data = dataWith({ payments: [{ amount: 'غير مقروء' }] });
  const st = buildRepresentativeStatement(rep, data, '', '');
  assert.equal(st.unknownRows > 0, true, 'المستند المجهول ما اتحسبش');
  assert.equal(st.overpaid, null, 'فيه رقم «دفعة زيادة» قاطع مع بيانات ناقصة: ' + JSON.stringify(st.overpaid));
  assert.match(st.verdictText, /مش محسوم/, 'الحكم مش «مش محسوم»: ' + st.verdictText);
  assert.equal(st.remainingText, 'غير معروف', 'المتبقي مش «غير معروف»: ' + st.remainingText);
});

test('مدفوع أقل من المستحق ⇒ مفيش زيادة', () => {
  const st = buildRepresentativeStatement(rep, dataWith({ payments: [{ amount: 200 }] }), '', '');
  assert.equal(st.overpaid, null, 'طلعت زيادة في دفعة أقل من المستحق: ' + JSON.stringify(st.overpaid));
});

// (٥) المصدر الأشهر للجهل: **تكلفة غير معروفة في سطر** استلام/مرتجع — مش رقم غير مقروء في الدفعة.
// الحالتان اللي بيحكمهما `getStockReceiptValueBreakdown`: المخزَّن الموجب بيحكم ويسمّي السطر الناقص،
// وبلا مخزَّن المستند كله مجهول — فما ينفعش يطلع رقم «دفعة زيادة» قاطع تحته.
test('(٥) تكلفة غير معروفة في سطر استلام: المخزَّن الموجب بيحكم والزيادة قاطعة، وبلا مخزَّن الحكم «مش محسوم»', () => {
  const twoLines = [
    { productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100, total: 500, unit: 'عبوة' },
    { productId: 'p2', productName: 'سماد بلا تكلفة', quantity: 2, unit: 'كيس' }
  ];
  // (أ) المخزَّن ٥٠٠ مقروء ⇒ المستند معلوم، والسطر الناقص ملاحظة مسمّاة، والزيادة ٢٠٠ قاطعة.
  const known = buildRepresentativeStatement(rep, dataWith({ extraReceiptItems: twoLines, payments: [{ amount: 600 }] }), '', '');
  assert.equal(known.unknownRows, 0, 'مستند مخزَّنه موجب اتحسب مجهول: ' + known.unknownRows);
  assert.equal(known.totalDebit, 500, 'قيمة المستند غلط: ' + known.totalDebit);
  assert.ok(known.overpaid && known.overpaid.amount === 200, 'الزيادة مش قاطعة: ' + JSON.stringify(known.overpaid));
  const row = known.rows.find((r) => r.type === 'استلام بضاعة');
  assert.match(String(row.notes), /بلا تكلفة/, 'السطر الناقص ما اتسمّاش: ' + row.notes);
  assert.match(String(row.notes), /سماد بلا تكلفة/, 'اسم السطر الناقص مش في الملاحظة: ' + row.notes);

  // (ب) نفس السطور بلا مخزَّن ⇒ المستند مجهول، والحكم «مش محسوم» ومفيش رقم قاطع.
  const unknown = buildRepresentativeStatement(rep, dataWith({ extraReceiptItems: twoLines, receiptTotal: 0, payments: [{ amount: 600 }] }), '', '');
  assert.ok(unknown.unknownRows > 0, 'مستند بسطر بلا تكلفة وبلا مخزَّن ما اتحسبش مجهول');
  assert.equal(unknown.overpaid, null, 'رقم «زيادة» قاطع تحت مستند مجهول: ' + JSON.stringify(unknown.overpaid));
  assert.match(unknown.verdictText, /مش محسوم/, 'الحكم مش «مش محسوم»: ' + unknown.verdictText);
});

test('(٥ب) سعر غير معروف في سطر مرتجع مندوب: نفس القاعدة — مجهول ⇒ مفيش رقم قاطع', () => {
  const data = dataWith({ payments: [{ amount: 600 }] });
  data.representativeReturns[0].items = [{ productId: 'p1', productName: 'مبيد', quantity: 1, unit: 'عبوة' }];
  data.representativeReturns[0].totalValue = 0;
  const st = buildRepresentativeStatement(rep, data, '', '');
  assert.ok(st.unknownRows > 0, 'مرتجع بسطر بلا سعر ما اتحسبش مجهول');
  assert.equal(st.overpaid, null, 'رقم قاطع تحت مرتجع مجهول: ' + JSON.stringify(st.overpaid));
  assert.match(st.verdictText, /مش محسوم/, 'الحكم مش «مش محسوم»: ' + st.verdictText);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
