/**
 * tip25-ج — مستند بنوده لا تُقرأ = مستند تكلفته غير معروفة (حكم المالك، 10 ديسمبر).
 *
 * المدقّق قاس `getProfitSummary` على تركيبة فيها فاتورة تالفة (`items` = 'null,null'، إجمالي 400)
 * بجوار فاتورتين سليمتين: sales 950، cost 260، netProfit 690، knownNetProfit 690، unknownCostLines 0.
 * أي أن إيراد 400 دخل الربح المعروف بتكلفة صفر — نفس عطل «صفر قراءة فاشلة يُقرأ تكلفة معروفة».
 *
 * الحكم: ما يحسب الربح يعامل المستند التالف كما يعامل سطراً بلا costAtSale — خارج الربح المعروف،
 * معدوداً ومسمّى. إيراده يبقى في المبيعات، وتكلفته غير معروفة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `tip25dmg-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const acc = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const DAY = '2026-12-09';
const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 0, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const inv = (id, number, total, items, extra = {}) => ({
  id, number, customerId: 'c1', customerName: 'عميل', date: DAY, type: 'cash',
  items, subtotal: total, discount: 0, total, paidAmount: 0, status: 'confirmed', createdAt: DAY, ...extra
});
const sound1 = inv('i1', '1', 500, [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 250, total: 500, costAtSale: 100 }]);
const sound2 = inv('i2', '2', 450, [{ productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 150, total: 450, costAtSale: 100 }]);
const damaged = inv('i6', '6', 400, [], { dataDamaged: true });

test('الفاتورة التالفة لا تدخل الربح المعروف، وتُعدّ وتُسمّى', () => {
  const r = acc.getProfitSummary([sound1, sound2, damaged], [], [product]);
  assert.equal(r.sales, 1350, 'إيراد الفاتورة التالفة لازم يفضل في المبيعات: ' + r.sales);
  // تعديل مقصود ١٢/١٢: بعد TX-04 `netProfit` هو الربح المؤكد (850 − 400 التالفة = 450)،
  // والمعادلة الخام اسمها `netProfitIncludingUnknown`. الشرط زي ما هو: إيراد التالفة في المبيعات
  // ومسمّى، ومش داخل الربح المؤكد.
  assert.equal(r.netProfit, 450, 'الربح المؤكد غلط: ' + r.netProfit);
  assert.equal(r.netProfitIncludingUnknown, 850, 'المعادلة الخام اتغيّرت: ' + r.netProfitIncludingUnknown);
  assert.equal(r.unknownCostLines, 1, 'الفاتورة التالفة مش معدودة كمستند تكلفته غير معروفة: ' + r.unknownCostLines);
  assert.equal(r.unknownCostSales, 400, 'إيرادها مش مستبعد من الربح المعروف: ' + r.unknownCostSales);
  assert.equal(r.knownNetProfit, 450, 'الربح المعروف لسه شامل 400 بتكلفة صفر: ' + r.knownNetProfit);
  assert.deepEqual(r.damagedDocumentNumbers, ['6'], 'المستند التالف مش مسمّى: ' + JSON.stringify(r.damagedDocumentNumbers));
});

test('ضابط: بلا مستندات تالفة الأرقام كما كانت', () => {
  const r = acc.getProfitSummary([sound1, sound2], [], [product]);
  assert.equal(r.knownNetProfit, 450, 'الربح المعروف غلط في التركيبة السليمة: ' + r.knownNetProfit);
  assert.equal(r.unknownCostLines, 0, 'عدّاد المجهول اشتغل بلا سبب');
  assert.deepEqual(r.damagedDocumentNumbers, [], 'مستندات تالفة في تركيبة سليمة؟');
});

test('ضابط: سطر بلا costAtSale ما زال يُعدّ مجهولاً كما قبل التغيير', () => {
  const unknownLine = inv('i3', '3', 300, [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150, total: 300 }]);
  const r = acc.getProfitSummary([sound1, unknownLine], [], [product]);
  assert.equal(r.unknownCostLines, 1, 'السطر المجهول ما اتعدّش');
  assert.equal(r.knownNetProfit, 300, 'الربح المعروف ما استبعدش السطر المجهول: ' + r.knownNetProfit);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
