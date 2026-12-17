/**
 * tip31-شرط٢ — صف الفاتورة على شاشة الأرباح لما مرتجع مرتبط **إجماليه** غير مقروء.
 *
 * القياس (القارئ C على `e6830123`): فاتورة ٩٠٠ تكلفتها ٢٠٠ · مرتجع ٣٠٠ تكلفته ٢٠٠، وإجماليه
 * بقى نصاً غير مقروء ⇒ الكارت ٧٠٠ · ٧٨٪ وصف الفاتورة **٩٠٠ · ١٠٠٪** — ربح = مبيعات، وتكلفة صفر.
 * السبب: `toAmount(total)` للمرتجع = ٠، فربح المرتجع = ٠ − ٢٠٠ = −٢٠٠، والصف بيخصمه فبيزوّد ٢٠٠.
 *
 * الحكم: إيراد مجهول ما يتحسبش صفراً ولا تتكسب تكلفته بالعكس. الصف يا يطابق الكارت يا يقول
 * «غير معروف». والحالة السليمة (٦٠٠ · ٦٧٪) تفضل زي ما هي.
 *
 * التشغيل: node tip31-invoice-row-unknown-return-total.test.mjs <مسار الشجرة>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.argv[2] || process.cwd();
const DAY = '2026-12-09';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// الدالة الحقيقية من الشاشة نفسها — مش نسخة من الحكم
// الحزمة جوه الشجرة عشان `react` يتحل من node_modules بتاعها (والمسار مش متعقّب)
fs.mkdirSync(path.join(ROOT, 'node_modules', '.tmp'), { recursive: true });
const out = path.join(ROOT, 'node_modules', '.tmp', `tip31-profits-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { returnProfitByInvoice, invoiceRowShowsUnknown, invoiceRowUnknownReason } from ${JSON.stringify(path.join(ROOT, 'src/pages/Profits.tsx'))};`,
    resolveDir: ROOT,
    loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  loader: { '.tsx': 'tsx', '.ts': 'ts' }
});
const P = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const products = [{ id: 'p1', name: 'مبيد', purchasePrice: 200, salePrice: 300 }];
const invoice = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', date: DAY, total: 900, subtotal: 900, discount: 0, items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 300, total: 900, costAtSale: 200 }] };
const healthyReturn = { id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع', date: DAY, total: 300, totalCost: 200, items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 300, total: 300, costAtSale: 200 }] };
const damagedReturn = { ...healthyReturn, total: 'غير مخزَّن' };

test('الحالة السليمة: صف الفاتورة = الكارت (٩٠٠ − ٢٠٠ − ١٠٠ = ٦٠٠)', () => {
  const r = P.returnProfitByInvoice([healthyReturn], products);
  assert.equal(r.map['i1'], 100, 'ربح المرتجع السليم: ' + JSON.stringify(r.map));
  assert.equal(900 - 200 - r.map['i1'], 600, 'ربح الصف السليم');
  assert.equal(r.unknownByInvoiceId['i1'] || 0, 0, 'مرتجع سليم اتوسم مجهول');
});

test('إجمالي مرتجع غير مقروء: ما يدخلش رقم الصف بالعكس، ويتوسم مجهولاً', () => {
  const r = P.returnProfitByInvoice([damagedReturn], products);
  assert.equal(r.map['i1'] || 0, 0, 'إيراد مجهول دخل الصف كأنه صفر واتكسبت تكلفته: ' + JSON.stringify(r.map));
  assert.equal(r.unknownByInvoiceId['i1'], 1, 'المرتجع ما اتوسمش مجهول — الصف هيقول ربح كامل');
  const rowInput = { unknownLines: 0, unreadableAmount: false, linkedUnknownReturns: r.unknownByInvoiceId['i1'] };
  assert.equal(P.invoiceRowShowsUnknown(rowInput), true, 'الصف مش هيقول غير معروف');
  assert.match(P.invoiceRowUnknownReason(rowInput), /مرتجع/, 'السبب مش مسمّى: ' + P.invoiceRowUnknownReason(rowInput));
});

test('ربح الصف ما يساويش المبيعات لما التكلفة أكبر من صفر (مستحيل حسابياً)', () => {
  const r = P.returnProfitByInvoice([damagedReturn], products);
  const rowProfit = (900 - 200) - (r.map['i1'] || 0);
  assert.ok(!(rowProfit === 900), 'ربح = مبيعات مع تكلفة ٢٠٠ — الصف بيكدب');
});


test('سطر الغائب ما يطبعش 0.00 — بيسجّل النص المخزَّن', () => {
  const r = P.returnProfitByInvoice([damagedReturn], products);
  const row = r.unknownRows[0];
  assert.ok(row, 'مفيش سطر للغائب');
  assert.ok(!/^0\.00/.test(String(row.amountText || '')), 'السطر طبع صفراً: ' + row.amountText);
  assert.ok(row.amountText && row.amountText.length > 0, 'السطر مفيهوش نص مخزَّن');
});

test('تكلفة صف الفاتورة تفضل معروضة لما تكون معروفة (المرتجع المجهول بيجهّل الربح مش التكلفة)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/Profits.tsx'), 'utf8');
  assert.match(src, /costUnknown\s*\n?\s*\?\s*<span className="text-amber-700 dark:text-amber-400">غير معروفة<\/span>/, 'خلية التكلفة مش مربوطة بحالة التكلفة نفسها');
  assert.doesNotMatch(src, /\{unknown\s*\n\s*\?\s*<span className="text-amber-700 dark:text-amber-400">غير معروفة<\/span>/, 'خلية التكلفة لسه بتجهّل التكلفة المعروفة');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
