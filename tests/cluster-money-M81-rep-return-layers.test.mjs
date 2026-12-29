/**
 * حارس عنقود الفلوس — مرتجع المندوب بيرجّع نفس الطبقات (M-81).
 *
 * العيب (تقرير ١٢ ديسمبر): «حذف مرتجع المندوب بيرجّع الكمية بسعر البيع، والطبقات اللي اتصرفت ما
 * بتتحفظش على المرتجع، فمش بتتعاد بعينها». المتبقي: «الطبقات اللي اتصرفت لسه ما بتتحفظش على
 * المرتجع».
 *
 * السيناريو المقيس: طبقتان — ٥ وحدات بـ١٠٠ (قديمة) و٥ بـ٢٠٠ (أحدث). مرتجع مندوب ٦ وحدات بياخد
 * ٥ من الأولى و١ من التانية. حذف المرتجع لازم يرجّع نفس الطبقتين بنفس الهوية.
 *   قبل: طبقة جديدة ٦ وحدات بقيمة **غير معروفة** (الطبقة القديمة ٥×١٠٠ = 500.00 بتضيع).
 *   بعد: ٥×١٠٠ + ٥×٢٠٠ = 1,500.00، وصفر وحدات مجهولة.
 *
 * التشغيل: node tests/cluster-money-M81-rep-return-layers.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `cluster-m81-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const acc = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const DAY = '2026-12-01';
const rep = { id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active' };
const product = {
  id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'عبوة', purchasePrice: 150, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide',
  notes: '', createdAt: DAY, updatedAt: DAY
};
const L1 = { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01', seq: 1, createdAt: DAY };
const L2 = { id: 'L2', productId: 'p1', quantity: 5, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2, createdAt: DAY };

const initialData = () => ({
  customers: [], representatives: [rep], products: [{ ...product }], invoices: [], collections: [], returns: [],
  // 1.7.56: مرتجع مندوب استلم صفراً ممنوع — استلامات الطبقتين من المندوب نفسه
  stockReceipts: [
    { id: 'R1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-01', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: DAY },
    { id: 'R2', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-20', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 200 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: DAY }
  ], inventoryLayers: [{ ...L1 }, { ...L2 }], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], trialStart: DAY,
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }
});

const repReturn = () => ({
  representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 6, unitPrice: 150 }], totalValue: 0, paidAmount: 0
});

const valuation = (layers) => acc.getInventoryValuation(layers);

console.log('\n=== عنقود الفلوس: مرتجع المندوب بيرجّع نفس الطبقات (M-81) ===\n');

test('المرتجع بيحفظ الأجزاء اللي اتخصمت من الطبقات بهويتها', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  const ok = await h.ctx().addRepresentativeReturn(repReturn());
  await h.settle(40);
  assert.equal(ok, true, 'المرتجع ما اتحفظش: ' + h.alerts.join(' | '));
  const saved = h.ctx().data.representativeReturns[0].items[0];
  const parts = saved.consumedLayers || [];
  console.log('      الأجزاء المحفوظة: ' + JSON.stringify(parts.map(p => ({ id: p.layerId, q: p.quantity, c: p.unitCost }))));
  assert.equal(parts.length, 2, 'عدد الأجزاء المحفوظة');
  assert.equal(parts[0].layerId, 'L1');
  assert.equal(parts[0].quantity, 5);
  assert.equal(parts[0].unitCost, 100);
  assert.equal(parts[1].layerId, 'L2');
  assert.equal(parts[1].quantity, 1);
  assert.equal(parts[1].unitCost, 200);
});

test('حذف المرتجع بيرجّع نفس الطبقتين بنفس الـid والتكلفة — وصفر وحدات مجهولة', async () => {
  const h = await mountAppProvider({ initialData: initialData() });
  await h.ctx().addRepresentativeReturn(repReturn());
  await h.settle(40);
  const id = h.ctx().data.representativeReturns[0].id;
  // الحذف مش بيرجّع وعد الحفظ: الحفظ مؤجَّل ١٥٠ مللي في `saveData`، فالسكون لازم يغطيه
  await h.ctx().deleteRepresentativeReturn(id);
  await h.settle(400);
  const layers = h.ctx().data.inventoryLayers || [];
  const v = valuation(layers);
  const unknown = acc.collectUnknownCostLayers(layers);
  console.log('      الطبقات بعد الحذف: ' + JSON.stringify(layers.map(l => ({ id: l.id, q: l.quantity, c: l.unitCost, unk: l.costUnknown === true }))));
  console.log(`      قيمة المخزون ${v.value} · وحدات مجهولة ${unknown.quantity} · رصيد الصنف ${h.ctx().data.products[0].currentStock}`);
  assert.equal(h.ctx().data.products[0].currentStock, 10, 'الرصيد ما رجعش');
  assert.equal(unknown.quantity, 0, 'وحدات رجعت بقيمة غير معروفة');
  assert.equal(v.value, 1500, 'قيمة المخزون بعد الحذف (٥×١٠٠ + ٥×٢٠٠)');
  const ids = layers.map(l => l.id).sort();
  assert.deepEqual(ids, ['L1', 'L2'], 'الطبقات رجعت بهوية مختلفة: ' + ids.join(','));
  assert.equal(layers.find(l => l.id === 'L1').unitCost, 100, 'تكلفة الطبقة القديمة');
  assert.equal(layers.find(l => l.id === 'L2').quantity, 5, 'كمية الطبقة الأحدث');
});

test('ضابط: مرتجع قديم (بلا أجزاء محفوظة) يفضل على السلوك المسمّى — ما بيرميش', async () => {
  const h = await mountAppProvider({
    initialData: {
      ...initialData(),
      representativeReturns: [{
        id: 'rr-old', representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '',
        items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150 }], totalValue: 300, paidAmount: 0,
        createdAt: DAY
      }],
      products: [{ ...product, currentStock: 8 }],
      inventoryLayers: [{ ...L2, quantity: 8 }]
    }
  });
  await h.ctx().deleteRepresentativeReturn('rr-old');
  await h.settle(400);
  const layers = h.ctx().data.inventoryLayers || [];
  const v = valuation(layers);
  console.log(`      قيمة المخزون ${v.value} · عدد الطبقات ${layers.length} · الرصيد ${h.ctx().data.products[0].currentStock}`);
  assert.equal(h.ctx().data.products[0].currentStock, 10, 'الرصيد ما رجعش');
  assert.ok(layers.length >= 1, 'الكمية ضاعت بلا طبقة');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
