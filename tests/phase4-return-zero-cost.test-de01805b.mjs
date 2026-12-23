/**
 * المرحلة 4 · §٢٠: الصفر الصامت في تكلفة مرتجع بلا بنود.
 *
 * بيثبت الحالات اللي اتقاست على الشجرة، وكل حالة ليها شرط قبول برقم:
 *   ٢٠.١ مرتجع بلا بنود وتكلفته المخزَّنة 0 بلا وسم ⇒ {0, unknown:true}  ← **الحالة اللي كانت غلط**
 *   ٢٠.٢ نفس الحالة في الأرباح ⇒ knownNetProfit = 40 والعدّاد = 1 (كانت -200 و0)
 *   ٢٠.٣ بلا بنود وتكلفة null ⇒ {0, unknown:true} (ما اتغيّرش)
 *   ٢٠.٤ بلا بنود وتكلفة 500 ⇒ {500, unknown:false} (ما اتغيّرش)
 *   ٢٠.٥ بلا بنود وموسوم totalCostUnreadable ⇒ {0, unknown:true} (ما اتغيّرش)
 *   ٢٠.٦ بنودها كلها مجهولة ⇒ {0, unknown:true} (ما اتغيّرش)
 *   ٢٠.٧ بنود بتكلفة معروفة 100 × 2 ⇒ {200, unknown:false} (ما اتغيّرش)
 *   ٢٠.٨ المرتجع بتكلفة معروفة 200 ⇒ الربح 0 زي ما هو (ما اتغيّرش)
 *   ٢٠.٩ الشكل اللي بتبعت به الشاشة (بنود موسومة) ⇒ knownNetProfit = 40 والعدّاد = 1 (ما اتغيّرش)
 *
 * 1.7.49 (A1): `getReturnCost` بيرجّع كمان `unknownAmount/estimatedAmount/estimatedCost`،
 * والتوقعات تحت بالشكل الكامل (المجهول مبلغه 240 = إجمالي المرتجع، والمقدَّر صفر).
 * التشغيل: node tests/phase4-return-zero-cost.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundlePath = path.join(os.tmpdir(), `agri-return-zero-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.resolve('src/lib/accounting.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundlePath,
  loader: { '.ts': 'ts', '.ttf': 'dataurl', '.png': 'dataurl' },
  logLevel: 'error'
});
const acc = await import(bundlePath);

// §٢٠ — تعديل موقَّع (حكم القارئ، ١١ ديسمبر): الإصلاح في **القارئ** (`electron/db.cjs`) مش في
// `getReturnCost`، فالحالتين ٢٠.١ و٢٠.٢ لازم يمرّوا على صف حقيقي في القاعدة، مش كائن مبني بإيد.
const { loadDbModule, basePayload } = await import('./helpers/db-harness.mjs');
const { db: db20 } = loadDbModule({ tag: 'p20-return-zero' });
/** صف مرتجع حقيقي بالشكل المقيس: items_json='[]' · total_cost=0 · cost_unknown=NULL */
function zeroNoMarkFromDb() {
  db20.saveAllData({ ...basePayload({}), returns: [{
    id: 'r1', invoiceId: 'inv1', customerId: 'c1', customerName: 'عميل',
    items: [], total: 240, totalCost: 0, refundAmount: 0, date: '2026-12-05', notes: '',
    createdAt: '2026-12-05T09:00:00.000Z', updatedAt: '2026-12-05T09:00:00.000Z'
  }] }, { replaceAll: true });
  const d = db20.loadAllData();
  const r = d.returns.find((x) => x.id === 'r1');
  assert.ok(r, 'المرتجع ما اتحمّلش من القاعدة');
  return r;
}

const product = {
  id: 'p1', name: 'صنف أ', tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'عبوة', purchasePrice: 100, salePrice: 120, minStock: 0, currentStock: 10,
  category: 'pesticide', notes: '', createdAt: '', updatedAt: ''
};
// فاتورة ٢ × ١٢٠ = ٢٤٠ بتكلفة ٢ × ١٠٠ = ٢٠٠ ⇒ ربح البيع ٤٠. المرتجع بيرجّع الـ٢، فالحقيقة ٠.
const invoice = {
  id: 'inv1', number: '1024', customerId: 'c1', customerName: 'عميل', date: '2026-12-01',
  items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 120, total: 240, costAtSale: 100 }],
  subtotal: 240, discount: 0, total: 240, notes: '', createdAt: '', updatedAt: ''
};
const mkReturn = (items, extra = {}) => ({
  id: 'r1', invoiceId: 'inv1', customerId: 'c1', customerName: 'عميل', date: '2026-12-05',
  items, total: 240, totalCost: 0, refundAmount: 0, notes: '', createdAt: '', ...extra
});
const zeroNoMark = mkReturn([], {});
const profitOf = (ret) => acc.getProfitSummary([invoice], ret ? [ret] : [], [product]);

console.log('\n=== §٢٠: الصفر الصامت في تكلفة مرتجع بلا بنود ===\n');

test('٢٠.١ مرتجع بلا بنود وتكلفته 0 بلا وسم ⇒ مجهولة (صف حقيقي من القاعدة)', () => {
  const r = zeroNoMarkFromDb();
  assert.equal(r.costUnknown, true, 'القارئ ما وسّمش الصف: ' + JSON.stringify(r));
  assert.deepEqual(acc.getReturnCost(r, [product]), { cost: 0, unknown: true, unknownAmount: 240, estimatedAmount: 0, estimatedCost: 0 });
});

test('٢٠.٢ الأرباح: الربح المعروف 40 (مش -200) والمرتجع معدود ومسمّى', () => {
  const p = profitOf(zeroNoMarkFromDb());
  assert.equal(p.knownNetProfit, 40, 'الربح المعروف طلع ' + p.knownNetProfit);
  assert.equal(p.unknownCostLines, 1, 'المرتجع مش معدود كسطر تكلفته غير معروفة');
  assert.equal(p.unknownCostReturns, 240);
  // تعديل مقصود ١٢/١٢: بعد TX-04 (قرار المالك) `netProfit` بقى هو الربح المؤكد نفسه،
  // والمعادلة الخام اسمها بقى `netProfitIncludingUnknown`. الشرط زي ما هو: الرقم الخام
  // بيفضل -200 (مش الرقم اللي المحل بيعتمد عليه) — بس الحقل اللي بيحمل الخام اتسمّى باسمه.
  assert.equal(p.netProfit, 40);
  assert.equal(p.netProfitIncludingUnknown, -200);
});

// الضابط المبني بإيد (مطلوب في التوقيع): **غياب الحقل** من كائن مبني بإيد مش حكم قراءة.
// القياس اللي بيحميه: صف العميل طلع ١٠٠٠ بدل ٥٠٠ لما اعتبرنا الغياب مجهولاً. لو الضابط ده اتشال،
// أول واحد هيعدّل getReturnCost كمان ويكسر القياس وهو فاكر إنه بيصلّح.
test('٢٠.١-ضابط: كائن مبني بإيد بلا حقل تكلفة ⇒ يفضل معروفاً (الحكم للوسم)', () => {
  const r = mkReturn([], {});
  delete r.totalCost;
  assert.deepEqual(acc.getReturnCost(r, [product]), { cost: 0, unknown: false, unknownAmount: 0, estimatedAmount: 0, estimatedCost: 0 });
});

test('٢٠.٣ بلا بنود وتكلفة null ⇒ مجهولة (ما اتغيّرش)', () => {
  assert.deepEqual(acc.getReturnCost(mkReturn([], { totalCost: null }), [product]), { cost: 0, unknown: true, unknownAmount: 240, estimatedAmount: 0, estimatedCost: 0 });
});

test('٢٠.٤ بلا بنود وتكلفة 500 معروفة ⇒ 500 (ما اتغيّرش)', () => {
  assert.deepEqual(acc.getReturnCost(mkReturn([], { totalCost: 500 }), [product]), { cost: 500, unknown: false, unknownAmount: 0, estimatedAmount: 0, estimatedCost: 0 });
});

test('٢٠.٥ بلا بنود وموسوم totalCostUnreadable ⇒ مجهولة (ما اتغيّرش)', () => {
  const r = mkReturn([], { totalCost: 300, totalCostUnreadable: true });
  assert.deepEqual(acc.getReturnCost(r, [product]), { cost: 0, unknown: true, unknownAmount: 240, estimatedAmount: 0, estimatedCost: 0 });
});

test('٢٠.٦ بنودها كلها مجهولة ⇒ مجهولة (ما اتغيّرش)', () => {
  const r = mkReturn([{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 120, total: 240, costUnknown: true }], { costUnknown: true });
  assert.deepEqual(acc.getReturnCost(r, [product]), { cost: 0, unknown: true, unknownAmount: 240, estimatedAmount: 0, estimatedCost: 0 });
});

test('٢٠.٧ بنود بتكلفة معروفة 100 × 2 ⇒ 200 (ما اتغيّرش)', () => {
  const r = mkReturn([{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 120, total: 240, costAtSale: 100 }], { totalCost: 200 });
  assert.deepEqual(acc.getReturnCost(r, [product]), { cost: 200, unknown: false, unknownAmount: 0, estimatedAmount: 0, estimatedCost: 0 });
});

test('٢٠.٨ مرتجع بتكلفة معروفة 200 ⇒ الربح 0 زي ما هو', () => {
  const r = mkReturn([{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 120, total: 240, costAtSale: 100 }], { totalCost: 200 });
  const p = profitOf(r);
  assert.equal(p.netProfit, 0);
  assert.equal(p.knownNetProfit, 0);
  assert.equal(p.unknownCostLines, 0);
});

test('٢٠.٩ الشكل اللي الشاشة بتبعت به ⇒ 40 والعدّاد 1 (ما اتغيّرش)', () => {
  const r = mkReturn([{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 120, total: 240, costUnknown: true }], { costUnknown: true });
  const p = profitOf(r);
  assert.equal(p.knownNetProfit, 40);
  assert.equal(p.unknownCostLines, 1);
});

test('٢٠.١٠ بدون أي مرتجع ⇒ 40 (خط الأساس)', () => {
  const p = profitOf(null);
  assert.equal(p.netProfit, 40);
  assert.equal(p.knownNetProfit, 40);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
try { fs.unlinkSync(bundlePath); } catch { /* ignore */ }
process.exit(failed === 0 ? 0 : 1);
