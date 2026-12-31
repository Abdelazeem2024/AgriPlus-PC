/**
 * PDF16 (2026-12-30): حارس بنود الإصلاح الستة عشر، بنداً بنداً.
 * البند 11 توثيق في التقرير فقط (لا كود له هنا)، والبند 15 exact-money
 * موجود أصلاً في guard-bigsim-20009 ويُتحقق بتشغيله، وحصص البند 12 هنا
 * تثبت جمع القرش بالضبط كشاهد إضافي.
 * أرقام بالإيد: استلام 10×50، بيع 3 ⇒ صافي 7 · مرتجع سطوره 100+50=150
 * وإجماليه الصافي 135 وخصم فاتورته 30 ⇒ خصم مختوم 15 وحصص 1000+500 قرش.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mount, libs, emptyData } from './super/harness.mjs';
import { buildAll } from './super/build.mjs';

await buildAll();
const L = libs();
let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, m + ` — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const src = (rel) => fs.readFileSync(path.resolve(rel), 'utf8');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf16-'));
let fileSeq = 0;
function baseFile(over = {}) {
  return {
    settings: { name: 'محل PDF16', phone: '0100', address: '', currency: 'ج.م', logo: null },
    exportMeta: { kind: 'transfer-json', costsStripped: true, simulated: true },
    customers: [{ id: 'c1', name: 'عميل', phone: '0100', openingBalance: 0, createdAt: '2026-01-01T10:00:00.000Z', notes: '' }],
    representatives: [{ id: 'rep1', name: 'شركة', phone: '0100', createdAt: '2026-01-01T10:00:00.000Z' }],
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', category: 'insecticide', purchasePrice: 50, salePrice: 80, createdAt: '2026-01-01T10:00:00.000Z' }],
    invoices: [], collections: [], customerSettlements: [], returns: [],
    stockReceipts: [], payments: [], expenses: [], representativeReturns: [],
    inventoryLayers: [], auditLogs: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    ...over
  };
}
const receiptDoc = {
  id: 'rc1', representativeId: 'rep1', representativeName: 'شركة',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 50 }],
  totalValue: 500, paidAmount: 0, date: '2026-01-05', notes: '', createdAt: '2026-01-05T09:00:00.000Z'
};
const saleDoc = {
  id: 'i1', number: 'P16-1', customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 80, total: 240, costAtSale: 50 }],
  subtotal: 240, discount: 0, total: 240, paid: 0, notes: '', date: '2026-01-10',
  createdAt: '2026-01-10T10:00:00.000Z', updatedAt: '2026-01-10T10:00:00.000Z'
};
const layer7 = { id: 'l1', productId: 'p1', quantity: 7, unitCost: 50, date: '2026-01-05', receiptId: 'rc1', seq: 1 };
async function importFile(tag, file) {
  const m = await mount({ tag });
  const fp = path.join(tmpDir, `f${++fileSeq}.json`);
  fs.writeFileSync(fp, JSON.stringify(file));
  const res = m.db.importJsonFromFile(fp, {
    sanitizedConfirmed: true, noFingerprintConfirmed: true,
    differencesConfirmed: true, destructiveConfirmed: true
  });
  return { m, res, warnings: (res.warnings || []).join(' | ') };
}

// ── ١/٢) variants A–F: مصالحة رصيد كل صنف لوحده ──
{
  // A: غايب + طبقات ⇒ الملء من الطبقات
  const { m, res, warnings } = await importFile('p16a', baseFile({ inventoryLayers: [layer7] }));
  eq(res.success, true, 'A نجح: ' + JSON.stringify(res.message || res.error));
  eq(m.db.loadAllData().products[0].currentStock, 7, 'A غايب اتملأ من طبقاته 7');
  ok(warnings.includes('غايبة من الملف واتملت') && warnings.includes('مبيد'), 'A تحذير مسمّى: ' + warnings);
}
{
  // B: غايب + لا طبقات + مستندات، وسط صنف تاني رصيده صريح مطابق (per-product)
  const file = baseFile({
    products: [
      { id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, createdAt: '2026-01-01T10:00:00.000Z' },
      { id: 'p2', name: 'سماد', unit: 'شيكارة', purchasePrice: 10, salePrice: 20, currentStock: 4, createdAt: '2026-01-01T10:00:00.000Z' }
    ],
    stockReceipts: [receiptDoc], invoices: [saleDoc]
  });
  const { m, res, warnings } = await importFile('p16b', file);
  eq(res.success, true, 'B نجح: ' + JSON.stringify(res.message || res.error));
  const d = m.db.loadAllData();
  eq(d.products.find(p => p.id === 'p1').currentStock, 7, 'B غايب اتملأ صافي مستنداته 10−3=7 رغم وجود صنف برصيد');
  eq(d.products.find(p => p.id === 'p2').currentStock, 4, 'B الصريح المطابق ما اتمسّش');
  ok(d.inventoryLayers.some(l => l.productId === 'p1' && l.quantity === 7), 'B طبقة p1 اتبنت 7');
  ok(warnings.includes('مبيد'), 'B تحذير مسمّى');
}
{
  // C: غايب + لا مستندات/طبقات ⇒ صفر معلن مش صامت
  const { m, res, warnings } = await importFile('p16c', baseFile());
  eq(res.success, true, 'C نجح');
  eq(m.db.loadAllData().products[0].currentStock, 0, 'C صفر');
  ok(warnings.includes('غايبة من الملف واتملت'), 'C الملء بصفر مسمّى: ' + warnings);
}
{
  // D: صريح غير صفر مخالف ⇒ تحذير مسمّى وبلا كتابة فوقه وبلا بناء طبقات
  const file = baseFile({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, currentStock: 5, createdAt: '2026-01-01T10:00:00.000Z' }],
    stockReceipts: [receiptDoc], invoices: [saleDoc]
  });
  const { m, res, warnings } = await importFile('p16d', file);
  eq(res.success, true, 'D نجح');
  const d = m.db.loadAllData();
  eq(d.products[0].currentStock, 5, 'D الصريح 5 فضل كما هو (صافي المستندات 7)');
  eq(d.inventoryLayers.length, 0, 'D لا بناء طبقات فوق رصيد مخالف');
  ok(warnings.includes('تخالف') && warnings.includes('مبيد') && warnings.includes('5') && warnings.includes('7'),
    'D تحذير مسمّى بالرقمين: ' + warnings);
}
{
  // E: صفر صريح + طبقات ⇒ الملء من الطبقات بتحذير
  const file = baseFile({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, currentStock: 0, createdAt: '2026-01-01T10:00:00.000Z' }],
    inventoryLayers: [layer7]
  });
  const { m, res, warnings } = await importFile('p16e', file);
  eq(res.success, true, 'E نجح');
  eq(m.db.loadAllData().products[0].currentStock, 7, 'E صفر صريح اتملأ من طبقاته 7');
  ok(warnings.includes('صفراً صريحاً'), 'E تحذير الصفر الصريح: ' + warnings);
}
{
  // F: صفر صريح + لا طبقات + صافي مستندات ⇒ بناء + ملء + تحذير
  const file = baseFile({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, currentStock: 0, createdAt: '2026-01-01T10:00:00.000Z' }],
    stockReceipts: [receiptDoc], invoices: [saleDoc]
  });
  const { m, res, warnings } = await importFile('p16f', file);
  eq(res.success, true, 'F نجح');
  const d = m.db.loadAllData();
  eq(d.products[0].currentStock, 7, 'F صفر صريح اتملأ صافي مستنداته 7');
  ok(d.inventoryLayers.some(l => l.quantity === 7), 'F الطبقات اتبنت');
  ok(warnings.includes('صفراً صريحاً'), 'F تحذير مسمّى');
  // F-full حرفي (مسار renderer): الصفر الصريح في الكامل يفضل، والتحذير مسمّى
  const re = L.reallocateImportCosts(
    { products: file.products, invoices: [saleDoc], stockReceipts: [receiptDoc], inventoryLayers: [], returns: [], openingInventoryDocs: [], openingInventoryAdjustments: [], representativeReturns: [] },
    { rawProducts: file.products, fullMode: true }
  );
  ok(!re.data.products || re.data.products[0].currentStock === 0, 'F-full الصفر الحرفي ما اتكتبش فوقه');
  ok(re.warnings.some(w => w.includes('تخالف') && w.includes('مبيد')), 'F-full تحذير اختلاف مسمّى');
}

// ── ٣) سقوف أول المدة + دمج + لصق ──
{
  const prod = [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, currentStock: 0 }];
  const overQty = L.validateOpeningDocument(
    { id: 'od1', openingDate: '2026-01-01', status: 'draft', items: [{ productId: 'p1', productName: 'مبيد', quantity: 10000001, unitCost: 50 }] },
    prod, {}
  );
  ok(overQty.errors.some(e => e.code === 'OVER_LIMIT'), '٣ كمية فوق السقف مرفوضة OVER_LIMIT');
  const mergeOver = L.validateOpeningDocument(
    { id: 'od2', openingDate: '2026-01-01', status: 'draft', items: [
      { productId: 'p1', productName: 'مبيد', quantity: 6000000, unitCost: 10 },
      { productId: 'p1', productName: 'مبيد', quantity: 6000000, unitCost: 10 }
    ] },
    prod, {}
  );
  ok(mergeOver.warnings.some(w => w.code === 'DUPLICATE_MERGE_OVER_LIMIT'),
    '٣ تحذير دمج فوق السقف مسمّى: ' + JSON.stringify(mergeOver.warnings));
  let pasteErr = '';
  try {
    L.parseCsvOrTsvText('الصنف,الكمية\n' + Array.from({ length: 10001 }, () => 'مبيد,1').join('\n'), prod, []);
  } catch (e) { pasteErr = String(e.message || e); }
  ok(pasteErr.includes('10000') || pasteErr.includes('10,000'), '٣ سقف صفوف اللصق برسالة عربية: ' + pasteErr);
  ok(src('src/components/OpeningInventoryModal.tsx').includes('OVER_LIMIT'), '٣ الدمج يُرفض في الشاشة عند تجاوز السقف');
}

// ── ٤) سقوف الاستلام إضافة/تعديل ──
{
  const h = await mount({ tag: 'p16receipt', initialData: emptyData({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, currentStock: 0, minStock: 0, createdAt: '2026-01-01T10:00:00.000Z' }],
    representatives: [{ id: 'rep1', name: 'شركة', phone: '0100', createdAt: '2026-01-01T10:00:00.000Z' }]
  }) });
  const bad = await h.ctx().addStockReceipt({
    representativeId: 'rep1', representativeName: 'شركة', date: '2026-01-05', notes: '', paidAmount: 0,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10000001, unitCost: 50 }]
  });
  eq(bad, false, '٤ استلام فوق سقف الكمية مرفوض');
  ok(h.alerts.join(' ').includes('أقصى قيمة'), '٤ رسالة السقف: ' + h.alerts.join(' '));
  eq(h.ctx().data.stockReceipts.length, 0, '٤ ما اتحفظش استلام');
  const good = await h.ctx().addStockReceipt({
    representativeId: 'rep1', representativeName: 'شركة', date: '2026-01-05', notes: '', paidAmount: 0,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 50 }]
  });
  eq(good, true, '٤ استلام سليم اتحفظ');
  await h.settle(50);
  const rid = h.ctx().data.stockReceipts[0].id;
  const badEdit = await h.ctx().updateStockReceipt(rid, {
    date: '2026-01-05', paidAmount: 0,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 100000001 }]
  });
  eq(badEdit, false, '٤ تعديل استلام فوق سقف تكلفة الوحدة مرفوض');
  eq(h.ctx().data.stockReceipts[0].totalValue, 500, '٤ الاستلام الأصلي ما اتمسّش');
}

// ── ٥) updateProduct whitelist + minStock ──
{
  const h = await mount({ tag: 'p16prod', initialData: emptyData({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, currentStock: 7, minStock: 1, createdAt: '2026-01-01T10:00:00.000Z' }]
  }) });
  eq(await h.ctx().updateProduct('p1', { currentStock: 99 }), false, '٥ تعديل رصيد مباشر مرفوض');
  ok(h.alerts.join(' ').includes('رصيد المخزون'), '٥ الرفض مسمّى بالحقل');
  eq(await h.ctx().updateProduct('p1', { id: 'pX' }), false, '٥ تعديل id مرفوض');
  eq(await h.ctx().updateProduct('p1', { createdAt: '2020-01-01T00:00:00.000Z' }), false, '٥ تعديل createdAt مرفوض');
  eq(await h.ctx().updateProduct('p1', { hackerField: 1 }), false, '٥ حقل خارج القائمة مرفوض');
  eq(await h.ctx().updateProduct('p1', { minStock: -1 }), false, '٥ minStock سالب مرفوض');
  eq(await h.ctx().updateProduct('p1', { name: 'مبيد جديد', minStock: 2 }), true, '٥ تعديل مسموح يعدّي');
  await h.settle(50);
  const p = h.ctx().data.products[0];
  eq(p.name, 'مبيد جديد', '٥ الاسم اتعدّل');
  eq(p.currentStock, 7, '٥ الرصيد ما اتمسّش');
  eq(p.minStock, 2, '٥ minStock اتعدّل');
}

// ── ٦) تأكيد الخصم قبل القص + sync بلا قص صامت + تحذير inline ──
{
  const h = await mount({ tag: 'p16disc', initialData: emptyData({
    customers: [{ id: 'c1', name: 'عميل', phone: '0100', openingBalance: 0, createdAt: '2026-01-01T10:00:00.000Z' }],
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, currentStock: 10, minStock: 0, createdAt: '2026-01-01T10:00:00.000Z' }],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 50, date: '2026-01-01', receiptId: 'rc0', seq: 1 }]
  }) });
  const before = h.confirms.length;
  const inv = await h.ctx().addInvoice({
    customerId: 'c1', customerName: 'عميل', date: '2026-01-10', discount: 500, paidAmount: 0,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 80, total: 80 }]
  });
  ok(inv, '٦ الفاتورة اتحفظت بعد التأكيد');
  ok(h.confirms.length > before && h.confirms.join(' ').includes('500'),
    '٦ تأكيد قبل القص مسمّى بالرقم: ' + h.confirms.join(' '));
  await h.settle(50);
  const saved = h.ctx().data.invoices[0];
  eq(saved.discount, 80, '٦ الخصم اتقيد لإجمالي البنود بعد التأكيد');
  eq(saved.total, 0, '٦ الإجمالي صفر');
  const sync = src('src/lib/syncApply.ts');
  ok(!sync.includes('Math.min(Math.max(0, discount), subtotal)'), '٦ syncApply بلا قص صامت');
  ok(sync.includes('discountWarning') && src('src/store/AppContext.tsx').includes('discountWarning'), '٦ متوسط٣١: تحذير الخصم حي ويعرضه المتجر');
  ok(src('src/pages/NewInvoice.tsx').includes('data-discount-over-subtotal'), '٦ تحذير inline في فاتورة جديدة');
  ok(src('src/pages/EditInvoice.tsx').includes('data-discount-over-subtotal'), '٦ تحذير inline في تعديل فاتورة');
}

// ── ٧) بنود null/empty = ربح غير معروف + تحذير استيراد ──
{
  const inv = { id: 'i9', number: 'P16-9', customerId: 'c1', customerName: 'عميل', date: '2026-01-10', items: [], subtotal: 1000, discount: 0, total: 1000 };
  const ret = { id: 'r9', number: 'P16-R9', customerId: 'c1', customerName: 'عميل', date: '2026-01-11', items: null, total: 500 };
  const sum = L.getProfitSummary([inv], [ret], [], 0);
  eq(sum.unknownCostSales, 1000, '٧ فاتورة بلا بنود: مبيعاتها مجهولة التكلفة');
  eq(sum.unknownCostReturns, 500, '٧ مرتجع بنوده null: مجهول');
  eq(sum.knownNetProfit, 0, '٧ الربح المؤكد صفر مش 500 وهمي');
  const rows = L.getCustomerProfitRows([inv], [ret], []);
  eq(rows[0].unknownCostSales, 1000, '٧ صف العميل زي البطاقة');
  const lines = L.getUnknownCostSaleLines([inv], [ret], []);
  eq(lines.count, 2, '٧ المستبعدان معدودان ومسمّيان');
  ok(lines.names.join(' ').includes('P16-9'), '٧ اسم الفاتورة المستبعدة');
  // مرتجع قديم بتكلفة مختومة مقروءة يفضل معروفاً (دليل مش صفر)
  eq(L.getReturnCost({ id: 'r10', items: [], total: 500, totalCost: 300 }, []).unknown, false,
    '٧ مختوم مقروء = معروف');
  const { res, warnings } = await importFile('p16empty', baseFile({ invoices: [{ ...saleDoc, items: [], total: 1000, subtotal: 1000 }] }));
  eq(res.success, true, '٧ استيراد بنود فارغة يعدّي بتحذير');
  ok(warnings.includes('بنوده غايبة أو فارغة') && warnings.includes('غير معروف'),
    '٧ تحذير استيراد مسمّى: ' + warnings);
}

// ── ٨) بنود string = رفض عربي ──
{
  const { res } = await importFile('p16str', baseFile({ invoices: [{ ...saleDoc, items: '[{"productId":"p1"}]' }] }));
  eq(res.success, false, '٨ بنود نصية مرفوضة في المتدفق');
  ok(String(res.message || res.error).includes('نصاً مش قائمة بنود'), '٨ الرفض عربي مسمّى: ' + (res.message || res.error));
  const web = await L.importFromJSONAsync(JSON.stringify(baseFile({ invoices: [{ ...saleDoc, items: 'نص' }] })));
  eq(web.success, false, '٨ بنود نصية مرفوضة في مسار renderer');
  ok(String(web.message).includes('نصاً مش قائمة بنود'), '٨ رسالة renderer عربية');
  ok(src('src/lib/syncApply.ts').includes('مش قائمة (جاية نصاً)'), '٨ حارس sync عربي');
}

// ── ٩) تحذير المستقبل بالأعداد والـbuckets ──
{
  const future = '2999-01-01';
  const file = baseFile({
    expenses: [{ id: 'e1', category: 'نقل', amount: 10, date: future, createdAt: '2026-01-01T10:00:00.000Z' }],
    openingInventoryDocs: [{ id: 'od1', docNumber: 'OP-1', openingDate: future, status: 'draft', items: [], groups: [], totalValuedAmount: 0, itemCount: 0, totalQuantity: 0, unknownCostCount: 0, createdBy: 'أدمن', entryMode: 'manual', notes: '', createdAt: '2026-01-01T10:00:00.000Z', updatedAt: '2026-01-01T10:00:00.000Z' }]
  });
  const { res, warnings } = await importFile('p16future', file);
  eq(res.success, true, '٩ استيراد مستقبلي يعدّي بتحذير: ' + JSON.stringify(res.message || res.error));
  ok(warnings.includes('مصروفات: 1') && warnings.includes('مستندات أول مدة: 1'),
    '٩ buckets المصروفات وأول المدة في التحذير: ' + warnings);
  const report = { future: [
    { label: 'فاتورة', id: 'i1', raw: future, value: future },
    { label: 'فاتورة', id: 'i2', raw: future, value: future },
    { label: 'مصروف', id: 'e1', raw: future, value: future }
  ], invalid: [], ancient: [] };
  const note = L.futureDatesWarning(report);
  ok(note.includes('3 مستند') && note.includes('فاتورة: 2') && note.includes('مصروف: 1'),
    '٩ تحذير renderer بالأعداد والـbuckets: ' + note);
}

// ── ١٠) تحذير سعة قبل التطبيق من الأعداد، بنفس assessOpenCapacity ──
{
  const dbSrc = src('electron/db.cjs');
  ok(dbSrc.includes('function stagedCapacityWarning'), '١٠ دالة تحذير السعة موجودة');
  ok(dbSrc.includes('assessOpenCapacity(resulting'), '١٠ إعادة استخدام حارس الفتح بلا rewrite');
  ok(dbSrc.includes('...(capacityWarning ? [capacityWarning] : []),\n      ...returnFixes'),
    '١٠ التحذير داخل بوابة التأكيد قبل الكتابة');
  const m = await mount({ tag: 'p16cap' });
  const cap = m.db.assessOpenCapacity(200000, 1024 * 1024 * 1024, 0);
  eq(cap.state, 'warn', '١٠ 200 ألف فاتورة على 1GB = warn (حد ' + cap.limit + ' جدار ' + cap.wall + ')');
  eq(m.db.assessOpenCapacity(1000, 8 * 1024 * 1024 * 1024, 0).state, 'normal', '١٠ عدد صغير = normal بلا تحذير');
}

// ── ١٢) ختم خصم/حصص المرتجع + قاعدة السطر الإجمالي ──
{
  const inv = { ...saleDoc, id: 'i12', number: 'P16-12',
    items: [
      { productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 75, total: 150, costAtSale: 50 },
      { productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 75, total: 150, costAtSale: 50 }
    ],
    subtotal: 300, discount: 30, total: 270 };
  const ret = { id: 'r12', number: 'P16-R12', invoiceId: 'i12', customerId: 'c1', customerName: 'عميل',
    date: '2026-01-12', total: 135, createdAt: '2026-01-12T10:00:00.000Z',
    items: [
      { productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 50 },
      { productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 50, total: 50, costAtSale: 25 }
    ] };
  const { m, res, warnings } = await importFile('p16ret', baseFile({ invoices: [inv], returns: [ret] }));
  eq(res.success, true, '١٢ استيراد نجح: ' + JSON.stringify(res.message || res.error));
  const saved = m.db.loadAllData().returns[0];
  eq(saved.total, 135, '١٢ الإجمالي الصافي زي ما هو');
  eq(saved.discount, 15, '١٢ الخصم اتختم 150−135=15 (يفسّره خصم الفاتورة 30)');
  eq(saved.items[0].discountSharePi, 1000, '١٢ حصة السطر الأول 10.00');
  eq(saved.items[1].discountSharePi, 500, '١٢ حصة السطر الثاني 5.00');
  eq(saved.items.reduce((a, it) => a + it.discountSharePi, 0), 1500, '١٢ الحصص تجمع الخصم بالقرش');
  ok(warnings.includes('اتختم خصمه'), '١٢ الختم مسمّى في التحذيرات');
}

// ── ١٣) حركة عكسية بتاريخ المستند + ملاحظة تنفيذ (3 مسارات حذف) ──
{
  const h = await mount({ tag: 'p16del', initialData: emptyData({
    customers: [{ id: 'c1', name: 'عميل', phone: '0100', openingBalance: 0, createdAt: '2026-01-01T10:00:00.000Z' }],
    representatives: [{ id: 'rep1', name: 'شركة', phone: '0100', createdAt: '2026-01-01T10:00:00.000Z' }],
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 50, salePrice: 80, currentStock: 7, minStock: 0, createdAt: '2026-01-01T10:00:00.000Z' }],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 7, unitCost: 50, date: '2026-01-01', receiptId: 'rc1', seq: 1 }],
    invoices: [{ ...saleDoc }],
    stockReceipts: [{ ...receiptDoc }],
    representativeReturns: [{ id: 'rr1', representativeId: 'rep1', representativeName: 'شركة', date: '2026-01-08',
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 50, unitCost: 50, total: 50 }],
      totalValue: 50, paidAmount: 0, notes: '', createdAt: '2026-01-08T10:00:00.000Z' }]
  }) });
  await h.ctx().deleteInvoice('i1');
  await h.settle(30);
  let mv = h.ctx().data.stockMovements.find(x => String(x.notes || '').includes('إلغاء فاتورة'));
  ok(mv, '١٣ حركة إلغاء فاتورة موجودة');
  eq(mv.date, '2026-01-10', '١٣ تاريخها تاريخ الفاتورة مش النهارده');
  ok(mv.notes.includes('اتنفذ الحذف'), '١٣ ملاحظة التنفيذ موجودة: ' + mv.notes);
  await h.ctx().deleteStockReceipt('rc1');
  await h.settle(30);
  mv = h.ctx().data.stockMovements.find(x => String(x.notes || '').includes('إلغاء استلام'));
  ok(mv && mv.date === '2026-01-05' && mv.notes.includes('اتنفذ الحذف'),
    '١٣ إلغاء الاستلام بتاريخه + ملاحظة تنفيذ: ' + JSON.stringify(mv));
  await h.ctx().deleteRepresentativeReturn('rr1');
  await h.settle(30);
  mv = h.ctx().data.stockMovements.find(x => String(x.notes || '').includes('إلغاء مرتجع مندوب'));
  ok(mv && mv.date === '2026-01-08' && mv.notes.includes('اتنفذ الحذف'),
    '١٣ إلغاء مرتجع المندوب بتاريخه + ملاحظة تنفيذ: ' + JSON.stringify(mv));
}

// ── ١٤) تسمية عدد الحركات: إجمالي/مقطوع ──
{
  const reports = src('src/pages/Reports.tsx');
  ok(reports.includes('إجمالي الكتاب') && reports.includes('إجمالي الفترة'), '١٤ تسميات الإجمالي موجودة');
  ok(reports.includes('العدد المحمّل مقطوع'), '١٤ حالة القطع مسمّاة');
  ok(reports.includes('data-movement-count-label'), '١٤ بطاقة العدد موسومة');
}

// ── ١٦) رقم فاتورة محلي احتياطي متسلسل ──
{
  const now = new Date(2026, 0, 15, 10, 0, 0);
  eq(L.nextLocalInvoiceNumber([], now), 'INV-260115-0001', '١٦ أول رقم متسلسل');
  eq(L.nextLocalInvoiceNumber(
    [{ number: 'INV-260115-0007' }, { number: 'MOB-9999' }, { number: 'INV-260114-0099' }], now),
    'INV-260115-0100', '١٦ أعلى لاحقة في الكتاب +1 (99 من امبارح) وMOB مستبعد');
  eq(L.nextLocalInvoiceNumber(['INV-260115-0001', 'INV-260115-0002'], now),
    'INV-260115-0003', '١٦ يقبل نصوصاً ويتخطى المستخدم');
  ok(!src('src/store/AppContext.tsx').includes('generateInvoiceNumber()'),
    '١٦ المتجر ما بيولّدش رقماً عشوائياً');
}

console.log(`guard-pdf16-fixes: ${checks} checks passed`);
process.exit(0);
