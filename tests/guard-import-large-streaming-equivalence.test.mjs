/**
 * حارس تكافؤ تحسين الاستيراد الكبير (قياس ١٠٠ ألف فاتورة، ٣١ ديسمبر).
 *
 * القياس قبل التحسين: تصدير كامل ١٠٠٬٠٠١ فاتورة ٨٫١ ثانية دافئاً وذروة
 * ذاكرة ٢٥٧ ميجا (آمن)، واستيراده ٥٨–١٢٤ ثانية وذروة ذاكرة مقيمة
 * ٠٫٩٩–١٫٢٩ جيجا في العملية الرئيسية وحدها (غير آمن على جهاز محل ضعيف).
 * التحسينات المحافظة على المعنى:
 *  ١) ترقيم القطع المرحلية بمفتاح idx بدل OFFSET (يعيد مسح ما قبله).
 *  ٢) فحص سقف التسوية المربوطة يقرأ التسوية وفاتورتها وتحصيلات/مرتجعات
 *     تلك الفاتورة فقط بدل تحميل أربعة أقسام كاملة في مصفوفات.
 *  ٣) مصالحة مخزون الملف الكامل تجميع أحادي المرور لكل قسم بدل فكّ كل
 *     فاتورة مرة لكل صنف فيها.
 *  ٤) فهرس stage_items مركّب (section, product_id, row_id).
 *
 * الحارس سلوكي بأرقام محسوبة يدوياً، وكل حالة مصممة تسقط لو التصفية/
 * التجميع/الترقيم غيّر رقماً:
 *  - تسوية مربوطة بمعرّف فاتورة فيه مسافات وفوق المتبقي ⇒ رفض بالمتبقي
 *    الدقيق (التصفية لو نسيت trim هتفوّت المشكلة ويعدّي الاستيراد).
 *  - نفس التسوية بالمتبقي بالضبط ⇒ استيراد ناجح.
 *  - ملف كامل: استلام ١٠ وبندَا بيع لنفس الصنف ٢+٣ ⇒ صافي مستندات ٥
 *    بالحرف في تحذير اختلاف الرصيد، والرصيد الصريح لا يُكتب فوقه.
 *  - ٥٬٠٠١ فاتورة (عبور حد قطعة ٥٬٠٠٠) ⇒ العدد والمجموع بالقرش بعد
 *    الاستيراد، وعدّاد قسم التصدير بعده.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}

const { db, work } = loadDbModule({ tag: 'large-streaming' });
const CONFIRM = {
  destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true
};
const writeJson = (name, payload) => {
  const file = path.join(work, name);
  fs.writeFileSync(file, JSON.stringify(payload));
  return file;
};

// ── ١+٢: سقف التسوية المربوطة (متبقي = 1000 − 400 − (200 − 50) = 450) ──
function settlementPayload(settlementAmount) {
  const p = basePayload();
  p.invoices = [{
    id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 10, unitPrice: 100, total: 1000, costAtSale: 60 }],
    subtotal: 1000, discount: 0, total: 1000, notes: '', date: '2026-11-02',
    createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z'
  }];
  p.collections = [{
    id: 'col1', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 400,
    invoiceId: 'inv1', date: '2026-11-03', notes: '', createdAt: '2026-11-03T00:00:00.000Z'
  }];
  p.returns = [{
    id: 'ret1', invoiceId: 'inv1', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60 }],
    total: 200, totalCost: 120, refundAmount: 50, discount: 0, date: '2026-11-04',
    notes: '', createdAt: '2026-11-04T00:00:00.000Z'
  }];
  p.customerSettlements = [{
    id: 'set1', customerId: 'c1', customerName: 'مزارع تجريبي', amount: settlementAmount,
    invoiceId: ' inv1 ', invoiceNumber: 'INV-1', date: '2026-11-05', notes: '',
    createdAt: '2026-11-05T00:00:00.000Z'
  }];
  p.stockMovements = [];
  p.inventoryLayers = [{ id: 'l1', productId: 'p1', quantity: 8, unitCost: 60, receiptId: 'r1', date: '2026-11-01', seq: 1, createdAt: '2026-11-01T00:00:00.000Z' }];
  p.products[0].currentStock = 8;
  return p;
}

test('١) تسوية مربوطة 500 فوق متبقي 450 (معرّف بمسافات) ⇒ رفض بالمتبقي الدقيق', () => {
  const res = db.importJsonFromFile(writeJson('set-over.json', settlementPayload(500)), CONFIRM);
  assert.equal(res.success, false, 'الاستيراد عدّى رغم تسوية فوق المتبقي: ' + JSON.stringify(res).slice(0, 300));
  assert.ok(String(res.error).includes('أكبر من متبقي فاتورتها'),
    'الرفض مش بسبب سقف التسوية: ' + res.error);
  assert.ok(String(res.error).includes('(450)'),
    'المتبقي المعلن مش 450 بالحرف: ' + res.error);
});

test('٢) تسوية مربوطة 450 بالمتبقي بالضبط ⇒ استيراد ناجح والتسوية محفوظة', () => {
  const res = db.importJsonFromFile(writeJson('set-exact.json', settlementPayload(450)), CONFIRM);
  assert.equal(res.success, true, 'استيراد سليم اترفض: ' + (res.error || ''));
  const database = db.initDatabase();
  const row = database.prepare('SELECT amount, invoice_id FROM customer_settlements WHERE id = ?').get('set1');
  assert.ok(row, 'التسوية مش محفوظة');
  assert.equal(Number(row.amount), 450);
});

// ── ٣: مصالحة مخزون ملف كامل، بندان لنفس الصنف في فاتورة واحدة ──
test('٣) ملف كامل: استلام 10 − بيع (2+3) ⇒ تحذير صافي مستندات 5 والرصيد الصريح ثابت', () => {
  const p = basePayload();
  p.products = [{
    id: 'p-rec', name: 'صنف المصالحة', unit: 'عبوة', purchasePrice: 5, salePrice: 10,
    minStock: 0, currentStock: 0, category: 'x',
    createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z'
  }];
  p.invoices = [{
    id: 'i-rec', number: 'INV-REC-1', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [
      { productId: 'p-rec', productName: 'صنف المصالحة', quantity: 2, unitPrice: 10, total: 20, costAtSale: 5 },
      { productId: 'p-rec', productName: 'صنف المصالحة', quantity: 3, unitPrice: 10, total: 30, costAtSale: 5 }
    ],
    subtotal: 50, discount: 0, total: 50, notes: '', date: '2026-11-02',
    createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z'
  }];
  p.collections = [];
  p.customerSettlements = [];
  p.returns = [];
  p.stockMovements = [];
  p.stockReceipts = [{
    id: 'r1', representativeId: '', representativeName: '',
    items: [{ productId: 'p-rec', productName: 'صنف المصالحة', quantity: 10, unitCost: 5 }],
    totalValue: 50, paidAmount: 50, date: '2026-11-01', notes: '',
    createdAt: '2026-11-01T00:00:00.000Z'
  }];
  p.inventoryLayers = [];
  const save = db.saveAllData(p);
  assert.equal(save.success, true, 'حفظ التجهيزة فشل: ' + JSON.stringify(save).slice(0, 200));
  const fullFile = path.join(work, 'full-reconcile.json');
  const exp = db.exportJsonToFile(fullFile, { mode: 'full' });
  assert.equal(exp.success, true, 'تصدير كامل فشل: ' + (exp.error || ''));
  const res = db.importJsonFromFile(fullFile, CONFIRM);
  assert.equal(res.success, true, 'استيراد كامل فشل: ' + (res.error || ''));
  const warning = (res.warnings || []).find((w) => w.includes('صنف المصالحة'));
  assert.ok(warning, 'مفيش تحذير مصالحة للصنف: ' + JSON.stringify(res.warnings));
  assert.ok(warning.includes('رصيده في الملف 0 وصافي مستنداته 5'),
    'صافي المستندات مش 5 بالحرف (تجميع البندين غلط): ' + warning);
  const stock = db.initDatabase().prepare('SELECT current_stock FROM products WHERE id = ?').get('p-rec');
  assert.equal(Number(stock.current_stock), 0, 'الرصيد الصريح في ملف كامل اتكتب فوقه');
});

// ── ٤: عبور حد القطعة: 5,001 فاتورة × 10.25 = 51,260.25 ──
test('٤) 5,001 فاتورة: العدد والمجموع بالقرش بعد الاستيراد وعدّاد التصدير', () => {
  const N = 5001;
  const p = basePayload();
  p.invoices = Array.from({ length: N }, (_, i) => ({
    id: 'inv' + i, number: 'INV-' + String(i + 1).padStart(7, '0'),
    customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 10.25, total: 10.25, costAtSale: 5 }],
    subtotal: 10.25, discount: 0, total: 10.25, notes: '', date: '2026-11-02',
    createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z'
  }));
  p.collections = [];
  p.customerSettlements = [];
  p.returns = [];
  p.stockMovements = [];
  p.stockReceipts = [];
  p.inventoryLayers = [{ id: 'l1', productId: 'p1', quantity: 100000, unitCost: 5, receiptId: 'r1', date: '2026-11-01', seq: 1, createdAt: '2026-11-01T00:00:00.000Z' }];
  p.products[0].currentStock = 94999;
  const res = db.importJsonFromFile(writeJson('chunk-20001.json', p), CONFIRM);
  assert.equal(res.success, true, 'استيراد 5,001 فشل: ' + (res.error || ''));
  assert.equal(res.summary.invoices, N);
  const totals = db.initDatabase()
    .prepare('SELECT COUNT(*) AS n, ROUND(SUM(total), 2) AS tot FROM invoices').get();
  assert.equal(Number(totals.n), N, 'عدد الفواتير بعد الاستيراد غلط (ترقيم القطع أسقط/كرر)');
  assert.equal(Number(totals.tot), 51260.25, 'مجموع الفواتير مش بالقرش');
  const out = path.join(work, 'chunk-reexport.json');
  const exp = db.exportJsonToFile(out, { mode: 'full' });
  assert.equal(exp.success, true, 'إعادة التصدير فشلت: ' + (exp.error || ''));
  assert.equal(exp.sectionCounts.invoices, N, 'عدّاد قسم الفواتير في التصدير غلط');
  // إعادة استيراد الملف الكامل: بصمة v1 تُحسب من الصفوف المرحلية بترقيم
  // القطع نفسه — تكرار/سقوط صف عند حد القطعة يكسر البصمة ويُرفض الملف.
  const reimport = db.importJsonFromFile(out, CONFIRM);
  assert.equal(reimport.success, true, 'إعادة استيراد الملف الكامل فشلت: ' + (reimport.error || ''));
  const totals2 = db.initDatabase()
    .prepare('SELECT COUNT(*) AS n, ROUND(SUM(total), 2) AS tot FROM invoices').get();
  assert.equal(Number(totals2.n), N);
  assert.equal(Number(totals2.tot), 51260.25);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed ? 1 : 0);
