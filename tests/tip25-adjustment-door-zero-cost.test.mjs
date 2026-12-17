/**
 * tip25-د7 / البند 1 — باب التسوية يحكم بتكلفة الصفر بنفس حكم باب الاعتماد.
 *
 * باب الاعتماد (`validateOpeningDocument`) يرفض سطراً تكلفته صفر بلا وسم بـ ZERO_COST،
 * بينما باب التسوية (`applyOpeningAdjustmentToData`) كان يقبل الصفر ويكتب طبقة بلا وسم —
 * أي «تكلفة معروفة صفر». البابان على نفس البيانات بحكمين، وهذا هو الشكل الذي جعل عطل
 * المتوسط ممكناً: الطبقة المجهولة تظهر معروفة، فيُحسب ربح كامل على بضاعة لا نعرف تكلفتها.
 *
 * الاختبار يطلب من البابين نفس الشيء على نفس الحالة:
 *  - صفر بلا وسم: مرفوض برسالة تسمّي الخيارين.
 *  - فراغ: مرفوض.
 *  - «١.٥٠٠» الغامض: مرفوض بقراءتيه.
 *  - صفر بوسم «غير معروفة»: مقبول، والطبقة تحمل الوسم، والتقييم يعدّها مجهولة لا صفراً.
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

async function bundle(entry, tag) {
  const out = path.join(os.tmpdir(), `tip25adj-${tag}-${process.pid}.mjs`);
  esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, entry))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  const mod = await import(out);
  process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });
  return mod;
}

const oi = await bundle('src/lib/openingInventory.ts', 'oi');
const acc = await bundle('src/lib/accounting.ts', 'acc');

const DAY = '2026-12-09';
function shop() {
  const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
  const doc = {
    id: 'doc1', docNumber: 'OP-1', openingDate: DAY, status: 'approved', createdAt: DAY, updatedAt: DAY,
    createdBy: 'مدير', approvedBy: 'مدير', approvedAt: DAY, notes: '',
    items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 100, supplierCompany: 'غير محدد', representativeName: 'غير محدد', costUnknown: false }],
    totalQuantity: 10, totalValue: 1000, itemCount: 1
  };
  return {
    customers: [], representatives: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
    products: [product],
    inventoryLayers: [{ id: 'lay1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'opening:doc1', date: DAY, seq: 1, createdAt: DAY }],
    openingInventoryDocs: [doc],
    openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: DAY
  };
}

const baseInput = (line) => ({
  docId: 'doc1', adjustmentType: 'extra_batch', reason: 'دفعة زائدة', adjustedBy: 'مدير', date: DAY,
  lines: [{ productId: 'p1', deltaQuantity: 5, ...line }]
});

test('صفر بلا وسم: باب التسوية يرفض، ورسالته تسمّي «التكلفة غير معروفة»', () => {
  const res = oi.applyOpeningAdjustmentToData(shop(), baseInput({ unitCost: 0 }));
  assert.equal(res.ok, false, 'باب التسوية قبل تكلفة صفر بلا وسم — نفس الصفر يرفضه باب الاعتماد');
  assert.match(res.error, /صفر/, 'الرسالة لازم تقول إن الصفر هو المشكلة: ' + res.error);
  assert.match(res.error, /غير معروفة/, 'الرسالة لازم تدلّ على وسم «التكلفة غير معروفة»: ' + res.error);
});

test('فراغ: مرفوض لا يُحفظ صفراً', () => {
  const res = oi.applyOpeningAdjustmentToData(shop(), baseInput({ unitCost: '' }));
  assert.equal(res.ok, false, 'الفراغ اتقبل — الفراغ مش صفر');
});

test('«١.٥٠٠» الغامض: مرفوض بقراءتيه كما في باب الاعتماد', () => {
  const res = oi.applyOpeningAdjustmentToData(shop(), baseInput({ unitCost: '1.500' }));
  assert.equal(res.ok, false, 'النص الغامض اتقبل');
  assert.match(res.error, /1\.5/, 'الرسالة لازم تعرض القراءة الأولى: ' + res.error);
  assert.match(res.error, /1,500|1500/, 'الرسالة لازم تعرض القراءة الثانية: ' + res.error);
});

test('صفر بوسم «غير معروفة»: مقبول، والطبقة تحمل الوسم لا تكلفة صفر معروفة', () => {
  const res = oi.applyOpeningAdjustmentToData(shop(), baseInput({ unitCost: 0, costUnknown: true }));
  assert.equal(res.ok, true, 'الوسم اترفض: ' + (res.ok ? '' : res.error));
  const added = res.nextData.inventoryLayers.filter((l) => String(l.receiptId || '').startsWith('opening-adj:'));
  assert.equal(added.length, 1, 'الطبقة ما اتضافتش');
  assert.equal(added[0].costUnknown, true, 'الطبقة اتكتبت بلا وسم — يعني تكلفة معروفة صفر');
  const val = acc.getInventoryValuation(res.nextData.inventoryLayers);
  assert.equal(val.unknownLayers, 1, 'التقييم ما عدّهاش مجهولة');
  const adjItem = res.nextData.openingInventoryAdjustments[0].items[0];
  assert.equal(adjItem.costUnknown, true, 'بند التسوية ما حملش الوسم');
});

test('تكلفة موجبة: مقبولة والطبقة بلا وسم، والتقييم يحسبها', () => {
  const res = oi.applyOpeningAdjustmentToData(shop(), baseInput({ unitCost: 120 }));
  assert.equal(res.ok, true, 'تكلفة سليمة اترفضت: ' + (res.ok ? '' : res.error));
  const added = res.nextData.inventoryLayers.filter((l) => String(l.receiptId || '').startsWith('opening-adj:'));
  assert.equal(added[0].costUnknown, undefined, 'طبقة بتكلفة معروفة اتوسمت مجهولة');
  assert.equal(added[0].unitCost, 120, 'التكلفة ما اتكتبتش');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
