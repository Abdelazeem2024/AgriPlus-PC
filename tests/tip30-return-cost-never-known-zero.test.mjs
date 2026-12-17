/**
 * tip30: التكلفة المجهولة ما تتقراش صفراً معلوماً — في أي قارئ.
 *
 * قبل: `getReturnCost` بترجّع `{cost: 0, unknown: false}` في حالتين:
 *   - مرتجع سطوره كلها موسومة `costUnknown` (الوسم بيقول «مش عارف» والدالة بتقول «صفر»).
 *   - مرتجع بلا بنود وبلا رقم مخزَّن (`totalCost` غايب/NULL) — الغياب اتحوّل صفراً.
 * والأثر بيوصل شاشة الأرباح: مرتجع 450 بلا رقم ⇒ `netProfit = -150` بلا أي عدّاد مجهول.
 *
 * بعد: الوسم بيحكم، والغياب مش صفر. والضوابط: بنود [] + رقم مخزَّن ⇒ معروف،
 * ومرتجع مختلط ⇒ بنوده المعروفة بتتقيّم (50) والموسومة بتتعدّ عند المنادي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(ROOT, `.rcost-bundle-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' }
});
const A = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const base = { id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'م', total: 450, refundAmount: 0, date: '2026-12-09', createdAt: 'x' };
const cost = (o) => A.getReturnCost({ ...base, ...o }, []);

const allFlagged = cost({ items: [{ costUnknown: true, quantity: 1, total: 450 }], totalCost: 450 });
const noNumber = cost({ items: [], totalCost: null });
const missingNumber = cost({ items: [] });
const storedNumber = cost({ items: [], totalCost: 450 });
const mixed = cost({ items: [{ quantity: 1, total: 100, costAtSale: 50 }, { costUnknown: true, quantity: 1, total: 350 }], totalCost: 50 });
console.log('      سطور كلها موسومة ⇒', JSON.stringify(allFlagged), '| بلا رقم ⇒', JSON.stringify(noNumber), '| رقم مخزَّن ⇒', JSON.stringify(storedNumber), '| مختلط ⇒', JSON.stringify(mixed));

test('مرتجع سطوره كلها موسومة ⇒ مجهول، مش صفر معلوم', () => {
  assert.equal(allFlagged.unknown, true, 'الوسم اتحوّل صفراً معلوماً: ' + JSON.stringify(allFlagged));
  assert.equal(allFlagged.cost, 0);
});

test('مرتجع بلا بنود وبلا رقم مخزَّن (NULL) ⇒ مجهول', () => {
  assert.equal(noNumber.unknown, true, 'الغياب اتحوّل صفراً: ' + JSON.stringify(noNumber));
});

test('مرتجع بلا بنود وبلا حقل رقم أصلاً ⇒ الحكم للوسم (والقارئ بيوسمه)', () => {
  // تعديل مقصود (11 ديسمبر): غياب الحقل من كائن مبني باليد مش حكم قراءة. القارئ الحقيقي
  // (electron/db.cjs:1316) بيوسم المرتجع القديم `costUnknown` لما total_cost يكون NULL وبنوده [].
  // الشكل المخزَّن (NULL) متغطي فوق، والوسم نفسه في tip30-silent-writers-named. وغياب الحقل
  // ما يقلبش رقم شاشة اتقبل (صف العميل ٥٠٠ لا ١٠٠٠).
  assert.equal(missingNumber.unknown, false, 'غياب الحقل بقى حكماً بالجهل: ' + JSON.stringify(missingNumber));
  assert.equal(missingNumber.cost, 0);
});

test('الضابط: بنود [] + رقم مخزَّن 450 ⇒ معروف 450', () => {
  assert.equal(storedNumber.unknown, false, 'الرقم المخزَّن اتحوّل مجهول: ' + JSON.stringify(storedNumber));
  assert.equal(storedNumber.cost, 450);
});

test('الضابط: مرتجع مختلط ⇒ بنوده المعروفة بتتقيّم (50) والوسم ما بيلغيهاش', () => {
  assert.equal(mixed.unknown, false, 'المختلط بقى مجهول كله: ' + JSON.stringify(mixed));
  assert.equal(mixed.cost, 50, 'التكلفة المعروفة: ' + mixed.cost);
});

// الأثر على رقم الشاشة
const inv = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'م', items: [{ productId: 'p1', quantity: 1, unitPrice: 500, total: 500, costAtSale: 200 }], subtotal: 500, discount: 0, total: 500, date: '2026-12-09' };
const s = A.getProfitSummary([inv], [{ ...base, items: [], totalCost: null }], []);
console.log('      أرباح: unknownCostLines =', s.unknownCostLines, '| unknownCostReturns =', s.unknownCostReturns, '| netProfit =', s.netProfit, '| knownNetProfit =', s.knownNetProfit);

test('مرتجع بلا رقم ⇒ بيتعدّ مجهولاً في الأرباح، والربح المعروف ما بيتلوثش', () => {
  assert.equal(s.unknownCostLines, 1, 'المرتجع مش معدود: ' + s.unknownCostLines);
  assert.equal(s.unknownCostReturns, 450, 'مبلغه المجهول: ' + s.unknownCostReturns);
  // الربح «المعروف» هو الرقم الخام + المبالغ المجهولة المستبعدة (التصحيح المعلن).
  // المطلوب إن المبلغ يتعدّ ويظهر — مش إن الرقمين يتساووا.
  // تعديل مقصود ١٢/١٢: بعد TX-04 `netProfit` هو الربح المؤكد، والخام اسمه `netProfitIncludingUnknown`.
  // الحارس كان بيثبّت هوية (`known = netProfit + unk`) بتفضل صحيحة تحت المعنيين — يعني ما كانتش
  // بتقيس حاجة. بقى يثبّت **الأرقام نفسها**: الخام −150 (المرتجع 450 اتخصم كأنه مقيّم)، والمؤكد
  // 300 (المبلغ المجهول اتعدّ واتشال من المؤكد، مش صفر صامت).
  assert.equal(s.netProfitIncludingUnknown, -150, 'الخام اتغيّر: ' + s.netProfitIncludingUnknown);
  assert.equal(s.netProfit, 300, 'الربح المؤكد اتغيّر: ' + s.netProfit);
  assert.equal(s.knownNetProfit, 300, 'الربح المعروف اتغيّر: ' + s.knownNetProfit);
});

// من قاعدة حقيقية: total_cost = NULL
const { db } = loadDbModule({ tag: 'return-cost-null' });
const handle = db.initDatabase();
const OLD = '2026-12-01T09:00:00.000Z';
const seeded = db.saveAllData(basePayload({
  returns: [{
    id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 450, total: 450, costAtSale: 100 }],
    total: 450, refundAmount: 450, totalCost: 100, date: '2026-12-09', notes: '', createdAt: OLD, updatedAt: OLD
  }]
}), { replaceAll: true, fullRestore: true });
handle.prepare("UPDATE returns SET items_json = '[]', total_cost = NULL WHERE id = 'r1'").run();
const loaded = db.loadAllData();
const row = (loaded.returns || []).find((r) => String(r.id) === 'r1');
const read = A.getReturnCost(row, []);
console.log('      من القاعدة: totalCost =', row && row.totalCost, '| costUnknown =', row && row.costUnknown, '| القارئ ⇒', JSON.stringify(read));

test('صف حقيقي total_cost = NULL ⇒ القارئ بيقول مجهول (مش صفر)', () => {
  assert.ok(row, 'الصف مش موجود');
  assert.equal(read.unknown, true, 'الصف اتحوّل صفراً معلوماً: ' + JSON.stringify({ row: { totalCost: row.totalCost, costUnknown: row.costUnknown }, read }));
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
