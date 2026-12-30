/**
 * tip30-١ (حكم المالك، 10 ديسمبر): صف العميل والبطاقة رقم واحد.
 *
 * قبل: المرتجع اللي إجماليه مخزَّن نص غير مقروء («غير محدد») كان بيدخل صف العميل بصفر
 * (toAmount) وتتكسب تكلفته، فيطلع ربح العميل ٧٠٠٫٠٠ مقابل ٥٠٠٫٠٠ في البطاقة — والفرق ٢٠٠٫٠٠
 * هو تكلفة المرتجع بالظبط (خط الأساس المقيس على cc9dd942).
 * بعد: الصف من getCustomerProfitRows اللي بتستخدم تعريفات getProfitSummary نفسها، ومجموع
 * صفوف العملاء بيساوي رقم البطاقة بالبناء.
 *
 * حدّ الدليل: التست بيقيس الدالة اللي الصفحة بترسم بيها ويؤكد الربط في المصدر. الصفحة محمية
 * بكلمة مرور والهارنس مش بيكمّل الدخول، فالشاشة نفسها مقيسة في تقرير خط الأساس بالرندر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = path.join(ROOT, `.tip30rows-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { getCustomerProfitRows, getProfitSummary, getReturnCost } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const M = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const products = [{ id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 100, salePrice: 150 }];
const line = (o) => ({ productId: 'p1', productName: 'سكر', quantity: 1, price: 0, total: 0, ...o });
const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);

function parity(name, invoices, returns) {
  const s = M.getProfitSummary(invoices, returns, products);
  const rows = M.getCustomerProfitRows(invoices, returns, products);
  // تعديل مقصود ١٢/١٢: في 17593fa2 معنى `netProfit` في الملخص بقى «الربح المؤكد» (بلا بيع
  // مجهول التكلفة)، والمعادلة الخام اسمها بقى `netProfitIncludingUnknown`. الصف بيفضل يحمل
  // الاتنين: `profit` = الخام، و`knownProfit` = المؤكد. الحارس كان لسه بيقارن الخام بالمؤكد،
  // فبقى أحمر بعد ما اتغيّر المعنى — الشرط نفسه ما اتغيرش (كل حقل في الصف = الحقل اللي بنفس
  // معناه في البطاقة)، والمقارنة بقت على المعنى الصح.
  const checks = [
    ['sales', s.sales], ['cost', s.cost], ['returns', s.returnsTotal],
    ['profit', s.netProfitIncludingUnknown], ['knownProfit', s.knownNetProfit],
    ['unknownCostLines', s.unknownCostLines], ['unknownCostSales', s.unknownCostSales],
    ['unknownCostReturns', s.unknownCostReturns]
  ];
  for (const [field, card] of checks) {
    const rowSum = field === 'returns' ? sum(rows, r => r.returns) : sum(rows, r => r[field]);
    assert.ok(Math.abs(rowSum - card) < 0.005,
      `${name}: مجموع الصفوف «${field}» = ${rowSum} والمقصورة في البطاقة = ${card}`);
  }
  return { s, rows };
}

// ── ١) خط الأساس: مرتجع إجماليه غير مقروء ───────────────────────────────────
{
  const invoices = [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل أ', total: 1000, date: '2026-12-05', items: [] }];
  const returns = [
    { id: 'r1', number: 'RET-1', customerId: 'c1', customerName: 'عميل أ', total: 500, date: '2026-12-06', items: [] },
    { id: 'r2', number: 'RET-2', customerId: 'c1', customerName: 'عميل أ', total: 'غير محدد', date: '2026-12-07', items: [line({ costAtSale: 100, quantity: 2 })] }
  ];
  const { s, rows } = parity('مرتجع مجهول', invoices, returns);

  // حسم 1.7.67 لتعارض PDF16 (٧) مع حكم القارئ الموقَّع (§٢٠/tip30):
  // الفاتورة [] بإجمالي ١٠٠٠ مجهولة التكلفة فتخرج من المؤكد، أما المرتجع
  // [] الصريحة بلا وسم فحكمه للوسم/المختوم (قارئ القاعدة يوسم غير المختوم
  // في البيانات الحقيقية) — تكلفته المعروفة صفر. الخام ٥٠٠ (١٠٠٠−٥٠٠)،
  // والمؤكد −٥٠٠ (الخام − مبيعات مجهولة ١٠٠٠ + مرتجعات مجهولة صفر)،
  // والصف = البطاقة في الاتنين — وهو شرط هذا الحارس الأصلي.
  test('مرتجع مجهول: المؤكد −٥٠٠ في البطاقة والصف، والخام ٥٠٠ — مفيش فرق ٢٠٠', () => {
    assert.equal(s.netProfit, -500);
    assert.equal(s.unknownCostSales, 1000);
    assert.equal(s.unknownCostReturns, 0);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].knownProfit, -500);
    assert.equal(rows[0].profit, 500);
    assert.equal(rows[0].returns, 500);
  });

  test('مرتجع مجهول: مسمّى على صف عميله بعدّاده، مش صفر صامت', () => {
    assert.equal(rows[0].excludedUnreadableReturns, 1);
  });

  test('مرتجع مجهول: تكلفته (٢٠٠) مش داخلة ربح العميل بأي إشارة', () => {
    assert.equal(M.getReturnCost(returns[1], products).cost, 200);
    assert.equal(rows[0].knownProfit, -500); // حسم 1.7.67 فوق: فاتورة [] مجهولة، مرتجع [] بلا وسم معروف صفر
  });
}

// ── ٢) فاتورة تالفة بتكلفة مسجّلة + بند تكلفته غير معروفة ───────────────────
{
  const invoices = [
    { id: 'n1', number: 'INV-9', customerId: 'c1', customerName: 'عميل أ', total: 900, date: '2026-12-08', items: [line({ costAtSale: 500, price: 900, total: 900 })] },
    { id: 'd1', number: 'INV-10', customerId: 'c2', customerName: 'عميل ب', total: 800, date: '2026-12-09', dataDamaged: true, items: [line({ costAtSale: 500, price: 800, total: 800 })] },
    { id: 'u1', number: 'INV-11', customerId: 'c2', customerName: 'عميل ب', total: 300, date: '2026-12-10', items: [line({ price: 300, total: 300 })] }
  ];
  const returns = [{ id: 'r9', number: 'RET-9', customerId: 'c2', customerName: 'عميل ب', total: 100, date: '2026-12-11', dataDamaged: true, items: [] }];
  const { rows } = parity('تالف + بند مجهول', invoices, returns);

  test('كل عميل ليه صف، ومجموع الأرباح = صافي البطاقة', () => {
    assert.equal(rows.length, 2);
    const total = rows.reduce((t, r) => t + r.knownProfit, 0);
    // تعديل مقصود ١٢/١٢: «صافي البطاقة» اللي الشاشة بتعرضه مع بنود مجهولة هو `knownNetProfit`
    // (البطاقة نفسها بتعرضه من سطر ٤٤٥ في Profits.tsx)، و`netProfit` بقى هو نفسه بعد 17593fa2.
    // الصف بيقابل كارت الربح بـ`knownProfit` — المقارنة بقت على الحقل اللي بنفس المعنى.
    assert.ok(Math.abs(total - M.getProfitSummary(invoices, returns, products).knownNetProfit) < 0.005);
  });
}

// ── ٣) الربط في الصفحة: الصف بيرسم من الدالة، والوسم موجود في الخلية ────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
  test('الصفحة بتبني الصفوف من getCustomerProfitRows (مفيش حساب تاني في الشاشة)', () => {
    // تعديل مقصود ١٢/١٢: الصفحة بقت بتمرّر `filteredInvoices` — نفس المدخلات اللي الملخص
    // بياخدها (سطر ١٩٨–٢٠٠: كان الملخص بياخد healthyInvoices فيطلع رقمين لنفس الفترة).
    // الشرط نفسه ما اتغيرش: الصفوف من الدالة، ومفيش حساب تاني في الشاشة.
    assert.match(src, /getCustomerProfitRows\(filteredInvoices, filteredReturns, data\.products\)/);
    assert.doesNotMatch(src, /row\.returnsProfit \+=/);
  });
  test('خلية المرتجع بتسمّي المستبعد بعدّه على صف العميل', () => {
    assert.match(src, /c\.excludedUnreadableReturns > 0/);
    assert.match(src, /مرتجع مجهول الإجمالي — خارج الصف/);
  });
}

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
