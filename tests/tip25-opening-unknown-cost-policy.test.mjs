/**
 * tip25 (بند D) — سياسة فتح مستند بتكلفة مجهولة.
 *
 * البابان (اعتماد أول المدة، وباب التسوية) بيعرفوا يوسموا البند `costUnknown`، والطبقة بتخرج موسومة
 * والتقييم بيستبعدها. الناقص كان الكلام: حركة المخزون كانت بتكتب «التكلفة: 0» على بند تكلفته مجهولة،
 * وسجل التدقيق كان بيسكت عن عدد البنود المجهولة في المستند. صفرٌ في الحركة يُقرأ تكلفةً معروفة،
 * والسكوت في السجل يُقرأ اكتمالاً.
 *
 * بعد: الحركة تقول «التكلفة: غير معروفة»، وسجل التدقيق يسمّي العدد والقيمة المعروفة للمستند،
 * وباب التسوية يقول تكلفة الكمية المضافة أو يقول إنها غير معروفة.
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

const stubPath = path.join(ROOT, `.open-stub-${process.pid}.tsx`);
const entryPath = path.join(ROOT, `.open-entry-${process.pid}.tsx`);
const out = path.join(ROOT, `.open-bundle-${process.pid}.mjs`);
fs.writeFileSync(stubPath, `import React from 'react';
export const __fixture: any = { current: null };
const noop = () => undefined;
export function useApp(): any {
  const data = __fixture.current || {};
  return new Proxy({ data }, { get(t: any, prop) { return prop in t ? t[prop] : noop; } });
}
export function AppProvider({ children }: { children: React.ReactNode }) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entryPath, `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { __fixture } from ${JSON.stringify('./' + path.basename(stubPath))};
import OpeningInventoryModal from './src/components/OpeningInventoryModal';
export function renderModal(d: any, seam: any) {
  __fixture.current = d;
  return renderToStaticMarkup(React.createElement(OpeningInventoryModal, { onClose: () => {}, testSeam: { financialUnlocked: true, ownerCostAck: true, ...seam } }));
}
`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory.ts'))};
export { getInventoryValuation, collectUnknownCostLayers, consumeFifoLayers, getProfitSummary } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
await esbuild.build({
  entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: path.join(ROOT, `.open-modal-${process.pid}.mjs`),
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  // ١١ ديسمبر: الوصلة (`testSeam`) بقت مقفولة في وضع الإنتاج (وبتتشال من حزمته)، والتست ده
  // بيقيس DOM المودال **عن طريقها**، فحزمته لازم تكون حزمة اختبار. غياب الوصلة من حزمة
  // الإنتاج مقيس لوحده في `phase4-number-fields-opening` (بناء production ⇒ صفر `testSeam`).
  define: { 'process.env.NODE_ENV': '"test"' },
  plugins: [{ name: 'alias-app-context', setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); } }]
});
const modal = await import(path.join(ROOT, `.open-modal-${process.pid}.mjs`));
const m = await import(out);
process.on('exit', () => {
  for (const p of [out, stubPath, entryPath, path.join(ROOT, `.open-modal-${process.pid}.mjs`)]) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
});

const DAY = '2026-12-09';
const product = (id, name) => ({ id, name, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 0, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY });
const withApprovedOpening = (products) => {
  // باب التسوية بيطلب مستند أول مدة معتمد موجود بالمعرّف — فبنعمل واحد بتكلفة معروفة الأول.
  const seeded = m.applyOpeningInventoryToData(emptyData(products), draft([
    { productId: products[0].id, productName: products[0].name, quantity: 1, unitCost: 100 }
  ]));
  if (!seeded.ok) throw new Error('تعذّر تجهيز مستند أول مدة: ' + seeded.error);
  return { data: seeded.nextData, docId: seeded.approvedDoc.id };
};
const emptyData = (products) => ({
  products, invoices: [], returns: [], customers: [], representatives: [], stockReceipts: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], payments: [], expenses: [], collections: [], settings: { openingCostSelfEntryAckAt: '2026-12-09', currency: 'ج.م' }
});

function draft(items) {
  const doc = m.createEmptyOpeningDocument('مدير النظام', 'manual');
  return {
    ...doc,
    openingDate: DAY,
    items: items.map((it, i) => ({
      id: 'it' + i, productId: it.productId, productName: it.productName, unit: 'عبوة',
      quantity: it.quantity, unitCost: it.unitCost ?? null, ...(it.costUnknown ? { costUnknown: true } : {}),
      supplierCompany: 'غير محدد', representativeName: 'غير محدد'
    }))
  };
}

test('مستند أول المدة فيه بند مجهول يُعتمد: طبقة موسومة، تقييم يستبعدها، قيمة المستند = المعروف، والبند مسمّى', () => {
  const products = [product('p1', 'سكر'), product('p2', 'مبيد')];
  const res = m.applyOpeningInventoryToData(emptyData(products), draft([
    { productId: 'p1', productName: 'سكر', quantity: 10, unitCost: 1400 },
    { productId: 'p2', productName: 'مبيد', quantity: 5, costUnknown: true }
  ]));
  assert.equal(res.ok, true, 'البند المجهول لسه بيمنع الاعتماد: ' + (res.ok ? '' : res.error));
  const doc = res.approvedDoc;
  assert.equal(doc.totalValuedAmount, 14000, 'قيمة المستند مش المعروف فقط: ' + doc.totalValuedAmount);
  assert.equal(doc.unknownCostCount, 1, 'المستند مش بيعدّ البند المجهول: ' + doc.unknownCostCount);
  const layer = res.nextData.inventoryLayers.find(l => l.productId === 'p2');
  assert.ok(layer && layer.costUnknown === true, 'طبقة الاعتماد مش موسومة');
  assert.equal(m.getInventoryValuation(res.nextData.inventoryLayers).value, 14000, 'التقييم شمل المجهول');
  const mv = res.nextData.stockMovements.find(x => x.productId === 'p2');
  assert.match(mv.notes, /التكلفة: غير معروفة/, 'الحركة مش بتقول إن التكلفة غير معروفة: ' + mv.notes);
  assert.match(res.nextData.auditLogs[0].details, /1 بند بتكلفة غير معروفة خارج قيمة المستند/, 'السجل مش بيسمّي المجهول: ' + res.nextData.auditLogs[0].details);
});

test('التحذير لا يمنع: validation.valid بيبقى true والبند المجهول في warnings مش في errors', () => {
  const products = [product('p2', 'مبيد')];
  const v = m.validateOpeningDocument(draft([
    { productId: 'p2', productName: 'مبيد', quantity: 5, costUnknown: true }
  ]), products, { existingDocs: [], earliestActivityDate: null });
  assert.equal(v.valid, true, 'البند المجهول لسه بيمنع الاعتماد: ' + JSON.stringify(v.errors));
  assert.equal(v.errors.filter(e => e.code === 'UNKNOWN_COST').length, 0, 'UNKNOWN_COST لسه في الأخطاء');
  const w = v.warnings.find(x => x.code === 'UNKNOWN_COST');
  assert.ok(w, 'مفيش تحذير UNKNOWN_COST');
  assert.match(w.message, /الكمية تُحسب/, 'التحذير مش بيقول إن الكمية تُحسب: ' + w.message);
  assert.match(w.message, /تُستبعد/, 'التحذير مش بيقول إن القيمة تُستبعد: ' + w.message);
  assert.equal('canApproveFinancial' in v, false, 'canApproveFinancial لسه موجودة وهي غير مقروءة في المشروع');
});

test('ضابط: مستند كله معروف — بلا تحذير UNKNOWN_COST', () => {
  const products = [product('p1', 'سكر')];
  const v = m.validateOpeningDocument(draft([
    { productId: 'p1', productName: 'سكر', quantity: 2, unitCost: 150 }
  ]), products, { existingDocs: [], earliestActivityDate: null });
  assert.equal(v.valid, true, 'مستند سليم مرفوض: ' + JSON.stringify(v.errors));
  assert.equal(v.warnings.filter(x => x.code === 'UNKNOWN_COST').length, 0, 'تحذير مجهول في مستند كله معروف');
});

test('صفر بلا وسم لسه مرفوض — الوسم هو الباب الشرعي الوحيد', () => {
  const products = [product('p1', 'سكر')];
  const v = m.validateOpeningDocument(draft([
    { productId: 'p1', productName: 'سكر', quantity: 2, unitCost: 0 }
  ]), products, { existingDocs: [], earliestActivityDate: null });
  assert.equal(v.valid, false, 'الصفر بلا وسم عدّى');
  assert.ok(v.errors.some(e => e.code === 'ZERO_COST'), 'مفيش رفض ZERO_COST: ' + JSON.stringify(v.errors));
});

test('السلسلة: بيع من الصنف بعد الاعتماد بتكلفة مجهولة ومستبعد من الربح المعروف', () => {
  const products = [product('p2', 'مبيد')];
  const approved = m.applyOpeningInventoryToData(emptyData(products), draft([
    { productId: 'p2', productName: 'مبيد', quantity: 5, costUnknown: true }
  ]));
  assert.equal(approved.ok, true, 'الاعتماد فشل: ' + (approved.ok ? '' : approved.error));
  const sold = m.consumeFifoLayers(approved.nextData.inventoryLayers, 'p2', 2, 0);
  assert.equal(sold.costUnknown, true, 'بيع من طبقة مجهولة رجع تكلفة معروفة: ' + sold.averageCost);
  const invoice = { id: 'i1', number: '1', customerId: 'c1', customerName: 'عميل', date: DAY, type: 'cash',
    items: [{ productId: 'p2', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 600, costAtSale: sold.costUnknown ? 0 : sold.averageCost, costUnknown: sold.costUnknown }],
    subtotal: 600, discount: 0, total: 600, paidAmount: 0, status: 'confirmed', createdAt: DAY };
  const sum = m.getProfitSummary([invoice], [], products);
  assert.equal(sum.unknownCostLines, 1, 'البيع المجهول مش معدود في الربح: ' + sum.unknownCostLines);
  assert.equal(sum.knownNetProfit, 0, 'الربح المعروف شمل بيعاً تكلفته مجهولة: ' + sum.knownNetProfit);
  assert.equal(sum.sales, 600, 'الإيراد اتشال من المبيعات: ' + sum.sales);
});

test('باب التسوية: الطبقة موسومة، والتقييم يستبعدها، والحركة والسجل يسمّوا المجهول', () => {
  const products = [product('p1', 'سكر')];
  const seeded = withApprovedOpening(products);
  const res = m.applyOpeningAdjustmentToData(seeded.data, {
    docId: seeded.docId, adjustmentType: 'reconcile', reason: 'جرد', date: DAY, adjustedBy: 'مدير النظام',
    lines: [{ productId: 'p1', deltaQuantity: 3, costUnknown: true }]
  });
  assert.equal(res.ok, true, 'التسوية فشلت: ' + (res.ok ? '' : res.error));
  // المستند المعتمد الأول حطّ طبقة بتكلفة معروفة؛ المطلوب هنا طبقة التسوية نفسها.
  const layer = res.nextData.inventoryLayers.find(l => String(l.receiptId || '').startsWith('opening-adj:'));
  assert.ok(layer && layer.costUnknown === true, 'طبقة التسوية مش موسومة: ' + JSON.stringify(layer));
  const val = m.getInventoryValuation(res.nextData.inventoryLayers);
  assert.equal(val.unknownLayers, 1, 'الطبقة المجهولة مش معدودة في التقييم: ' + val.unknownLayers);
  const mv = res.nextData.stockMovements[0];
  assert.match(mv.notes, /التكلفة: غير معروفة/, 'حركة التسوية مش بتقول إن التكلفة غير معروفة: ' + mv.notes);
  assert.ok(!/التكلفة: 0(?!\d)/.test(mv.notes), 'الحركة كتبت «التكلفة: 0»: ' + mv.notes);
  assert.match(res.nextData.auditLogs[0].details, /1 بند مضاف بتكلفة غير معروفة/, 'سجل التسوية مش بيسمّي المجهول: ' + res.nextData.auditLogs[0].details);
});

test('ضابط: تسوية بتكلفة معروفة — الحركة تقول الرقم والسجل ما بيدّعيش مجهولاً', () => {
  const products = [product('p1', 'سكر')];
  const seeded = withApprovedOpening(products);
  const res = m.applyOpeningAdjustmentToData(seeded.data, {
    docId: seeded.docId, adjustmentType: 'reconcile', reason: 'جرد', date: DAY, adjustedBy: 'مدير النظام',
    lines: [{ productId: 'p1', deltaQuantity: 2, unitCost: 150 }]
  });
  assert.equal(res.ok, true, 'التسوية فشلت: ' + (res.ok ? '' : res.error));
  assert.match(res.nextData.stockMovements[0].notes, /التكلفة: 150/, 'الحركة مش بتقول التكلفة: ' + res.nextData.stockMovements[0].notes);
  assert.ok(!/غير معروفة/.test(res.nextData.auditLogs[0].details), 'السجل ادّعى مجهولاً في تسوية معروفة');
});

test('ضابط: مستند اعتماد كله بتكلفة معروفة — الحركة تقول الرقم والسجل يقول إنها كلها معروفة', () => {
  const products = [product('p1', 'سكر')];
  const res = m.applyOpeningInventoryToData(emptyData(products), draft([
    { productId: 'p1', productName: 'سكر', quantity: 2, unitCost: 150 }
  ]));
  assert.equal(res.ok, true, 'الاعتماد فشل: ' + (res.ok ? '' : res.error));
  assert.match(res.nextData.stockMovements[0].notes, /التكلفة: 150/, 'الحركة مش بتقول التكلفة: ' + res.nextData.stockMovements[0].notes);
  assert.match(res.nextData.auditLogs[0].details, /كل البنود بتكلفة معروفة/, 'السجل مش بيقول إن كل البنود معروفة: ' + res.nextData.auditLogs[0].details);
});

test('DOM المودال: زر الاعتماد شغّال والتحذير ظاهر جنبه لمستند فيه بند مجهول', () => {
  const products = [product('p1', 'سكر'), product('p2', 'مبيد')];
  const draftDoc = { ...draft([
    { productId: 'p1', productName: 'سكر', quantity: 10, unitCost: 1400 },
    { productId: 'p2', productName: 'مبيد', quantity: 5, costUnknown: true }
  ]), status: 'draft' };
  const html = modal.renderModal({ ...emptyData(products), openingInventoryDocs: [] }, { screen: 'wizard', step: 4, draft: draftDoc });
  assert.ok(html.includes('data-opening-warning="1"'), 'مفيش بلوك تحذيرات في DOM المودال');
  assert.match(html, /تنبيهات لا تمنع الاعتماد/, 'عنوان التحذير مش في DOM');
  assert.match(html, /التكلفة غير معروفة/, 'نص التحذير مش في DOM');
  // زر الاعتماد: العنصر اللي بيحمل onClick={handleApprove} لازم يكون بلا disabled
  const approveBtn = html.split('<button').find(b => b.includes('handleApprove') || /اعتماد/.test(b) && /bg-emerald/.test(b));
  assert.ok(approveBtn, 'مش لاقي زر الاعتماد في DOM');
  assert.ok(!/disabled/.test(approveBtn), 'زر الاعتماد معطّل رغم أن البند المجهول صار تحذيراً: ' + approveBtn.slice(0, 200));
});

test('DOM المودال — ضابط: مستند كله معروف بلا بلوك تحذيرات', () => {
  const products = [product('p1', 'سكر')];
  const draftDoc = { ...draft([{ productId: 'p1', productName: 'سكر', quantity: 2, unitCost: 150 }]), status: 'draft' };
  const html = modal.renderModal({ ...emptyData(products), openingInventoryDocs: [] }, { screen: 'wizard', step: 4, draft: draftDoc });
  assert.ok(!html.includes('data-opening-warning="1"'), 'تحذير في مستند كله معروف');
});

console.log(`\n${passed} passed, ${failed} failed`);
