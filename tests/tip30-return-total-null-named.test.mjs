/**
 * tip30: مرتجع إجماليه مش مخزَّن (NULL) — مجهول مسمّى، مش صفر صامت.
 *
 * قياس المدقق على شاشة الأرباح (`0ab36865`): مرتجع ٣٠٠ على فاتورة ٩٠٠ بتكلفة ٢٠٠ ⇒
 * **قيمة المرتجعات 0.00 وصافي الربح 900.00**، والبلوك الكهرماني بيقول «2 بند بتكلفة غير معروفة»
 * لكن **مفيش سطر بيقول إن إجمالي المرتجع نفسه مش مقروء**. الـ٣٠٠ مش موجودة في أي خانة.
 *
 * السبب: `normalizeLoadedAmounts` (db.cjs) بيعدّي `returns.total` على `numKeepAmbiguous`،
 * و`num(null)` = 0 ⇒ القيمة الغائبة بتوصل «صفر معلوم»؛ و`isAmountUnreadable(null)` = false
 * فما فيش استبعاد ولا تسمية.
 *
 * بعد: الغياب يفضل غياباً، و`returnHasUnreadableAmount` بتعدّه مجهولاً، فالمرتجع بيتستبعد من
 * الأرباح **ويتسمّى** في `unreadableAmounts` («غير مخزَّن») — زي أي مبلغ غير مقروء.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(ROOT, `.tip30retnull-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { getProfitSummary, getCustomerProfitRows, returnHasUnreadableAmount } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const A = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const NOW = new Date().toISOString();
const { db } = loadDbModule({ tag: 'ret-total-null' });
const ret = { id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي', total: 300, totalCost: 200, refundAmount: 0, date: '2026-12-01', notes: '', items: [], createdAt: NOW, updatedAt: NOW };
const saved = db.saveAllData(basePayload({ returns: [ret] }), { replaceAll: true });
assert.equal(saved.success, true, 'التجهيز فشل: ' + JSON.stringify(saved).slice(0, 200));
const h = db.initDatabase();
h.exec('PRAGMA foreign_keys = OFF');
h.prepare("UPDATE returns SET total = NULL WHERE id = 'r1'").run();

const data = db.loadAllData();
const loaded = data.returns.find((r) => r.id === 'r1');
const s = A.getProfitSummary(data.invoices, data.returns, data.products);
const rows = A.getCustomerProfitRows(data.invoices, data.returns, data.products);
console.log('      total =', JSON.stringify(loaded.total), '| hasUnreadable =', A.returnHasUnreadableAmount(loaded),
  '| returnsTotal =', s.returnsTotal, '| excludedReturns =', s.unreadableExcludedReturns,
  '| named =', JSON.stringify(s.unreadableAmounts));

test('الغيب مش صفر: total بيوصل null مش 0', () => {
  assert.equal(loaded.total, null, 'الغياب اتحوّل رقم: ' + JSON.stringify(loaded.total));
});

test('والمرتجع بيتعدّ مجهولاً مش معلوماً', () => {
  assert.equal(A.returnHasUnreadableAmount(loaded), true, 'المرتجع الغائب إجماليه اتقرا معلوماً');
});

test('والأرباح بتستبعده وتسمّيه «غير مخزَّن» بدل ما تخصمه صفراً', () => {
  assert.equal(s.unreadableExcludedReturns, 1, 'مفيش استبعاد مسمّى: ' + JSON.stringify({ ex: s.unreadableExcludedReturns, amounts: s.unreadableAmounts }));
  const named = (s.unreadableAmounts || []).find((u) => u.table === 'returns' && u.field === 'total');
  assert.ok(named, 'المرتجع مش مسمّى في القايمة: ' + JSON.stringify(s.unreadableAmounts));
  assert.equal(named.raw, 'غير مخزَّن');
});

test('وصف العميل بيمشي على نفس الحكم (مفيش صفر صامت على صف)', () => {
  const row = rows.find((r) => r.customerId === 'c1');
  assert.ok(row, 'صف العميل مش موجود');
  assert.equal(row.returns, 0, 'الصف خصم مبلغاً من مرتجع إجماليه مش مخزَّن: ' + JSON.stringify(row));
});

test('الضابط: نفس المرتجع بإجمالي ٣٠٠ مخزَّن ⇒ داخل الحساب ومفيش استبعاد', () => {
  h.prepare("UPDATE returns SET total = 300 WHERE id = 'r1'").run();
  const d2 = db.loadAllData();
  const s2 = A.getProfitSummary(d2.invoices, d2.returns, d2.products);
  console.log('      الضابط: returnsTotal =', s2.returnsTotal, '| excludedReturns =', s2.unreadableExcludedReturns);
  assert.equal(s2.returnsTotal, 300, 'المخزَّن ما اتقراش');
  assert.equal(s2.unreadableExcludedReturns, 0, 'مرتجع سليم اتستبعد');
});

// ── (٢) إجمالي غايب + سطور مقروءة ⇒ يتجمع من السطور (مش استبعاد) ──
// قياس المراجع على `0ab36865`: مرتجع بسطر `{quantity:1, price:300, cost:200}` وإجمالي NULL
// كان `total = 0` و«معلوم» — المبلغ موجود في السطور وبيتقرا، فاستبعاده بيستبعد فلوس موجودة.
{
  const { db: db3 } = loadDbModule({ tag: 'ret-total-null-lines' });
  const line = { productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, price: 300, total: 300, costAtSale: 200 };
  const inv = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 900, total: 900, costAtSale: 200 }], subtotal: 900, discount: 0, total: 900, date: '2026-12-01', createdAt: NOW, updatedAt: NOW };
  const r = { id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي', total: 300, totalCost: 200, refundAmount: 0, date: '2026-12-02', notes: '', items: [line], createdAt: NOW, updatedAt: NOW };
  const saved3 = db3.saveAllData(basePayload({ invoices: [inv], returns: [r] }), { replaceAll: true });
  assert.equal(saved3.success, true, 'التجهيز فشل: ' + JSON.stringify(saved3).slice(0, 160));
  const h3 = db3.initDatabase();
  h3.exec('PRAGMA foreign_keys = OFF');
  h3.prepare("UPDATE returns SET total = NULL WHERE id = 'r1'").run();
  const d3 = db3.loadAllData();
  const r3 = d3.returns.find((x) => x.id === 'r1');
  const s3 = A.getProfitSummary(d3.invoices, d3.returns, d3.products);
  console.log('      سطور مقروءة: total =', JSON.stringify(r3.total), '| returnsTotal =', s3.returnsTotal,
    '| netProfit =', s3.netProfit, '| excluded =', s3.unreadableExcludedReturns);

  test('إجمالي غايب وسطور مقروءة ⇒ بيتجمع من السطور (٣٠٠)، مفيش استبعاد ولا تسمية', () => {
    assert.equal(r3.total, 300, 'المبلغ اللي في السطور ما اتجمعش: ' + JSON.stringify(r3.total));
    assert.equal(s3.returnsTotal, 300, 'قيمة المرتجعات مش ٣٠٠: ' + s3.returnsTotal);
    assert.equal(s3.unreadableExcludedReturns, 0, 'مرتجع مبلغه مقروء اتستبعد');
    assert.equal((s3.unreadableAmounts || []).length, 0, 'اتسمّى غير مخزَّن وهو مقروء: ' + JSON.stringify(s3.unreadableAmounts));
  });

  test('والربح بيطلع صح: ٩٠٠ − ٢٠٠ − ٣٠٠ + ٢٠٠ = ٦٠٠', () => {
    assert.equal(s3.netProfit, 600, 'الربح مش ٦٠٠: ' + s3.netProfit);
  });

  test('وسطر غير مقروء بين السطور ⇒ مجهول مسمّى، مش جمع نصّي', () => {
    h3.prepare("UPDATE returns SET items_json = ? WHERE id = 'r1'").run(JSON.stringify([{ ...line, total: 'غير محدد' }]));
    const d4 = db3.loadAllData();
    const r4 = d4.returns.find((x) => x.id === 'r1');
    const s4 = A.getProfitSummary(d4.invoices, d4.returns, d4.products);
    console.log('      سطر غير مقروء: total =', JSON.stringify(r4.total), '| excluded =', s4.unreadableExcludedReturns);
    assert.equal(r4.total, null, 'اتجمع من سطر غير مقروء: ' + JSON.stringify(r4.total));
    assert.equal(s4.unreadableExcludedReturns, 1, 'ما اتستبعدش');
  });
}

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
