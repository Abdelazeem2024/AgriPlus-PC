/**
 * استيراد نفس ملف JSON مرتين: الاستيراد استبدال، مش إضافة.
 *
 * العيب المحتمل: لو الاستيراد تجميعي، استيراد نفس الملف مرتين بيضاعف العملاء والأصناف والفواتير
 * والتحصيلات. هنا بنقيس من ملف القاعدة نفسه بوصلة قراءة مستقلة قبل وبعد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const date = now.slice(0, 10);
db.saveAllData({
  customers: [
    { id: 'c1', name: 'عميل أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now },
    { id: 'c2', name: 'عميل تاني', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }
  ],
  representatives: [],
  products: [
    { id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now },
    { id: 'p2', name: 'سبراي', unit: 'عبوة', purchasePrice: 50, salePrice: 90, minStock: 0, currentStock: 20, createdAt: now, updatedAt: now }
  ],
  invoices: [
    { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل أول', date, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 }], subtotal: 200, discount: 0, total: 200, paidAmount: 0, notes: '', createdAt: now, updatedAt: now },
    { id: 'i2', number: 'INV-2', customerId: 'c2', customerName: 'عميل تاني', date, items: [{ productId: 'p2', productName: 'سبراي', quantity: 1, unitPrice: 90, total: 90, costAtSale: 50 }], subtotal: 90, discount: 0, total: 90, paidAmount: 0, notes: '', createdAt: now, updatedAt: now }
  ],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'عميل أول', amount: 50, date, notes: '', createdAt: now }],
  returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
const dbFile = path.join(b.userData, 'data', 'agri-plus.db');
const count = (table) => {
  const reader = new b.DatabaseSync(dbFile, { readOnly: true });
  try { return Number(Object.values(reader.prepare(`SELECT COUNT(*) FROM ${table}`).get())[0]); } finally { reader.close(); }
};
const snapshot = () => ({
  customers: count('customers'), products: count('products'),
  invoices: count('invoices'), collections: count('collections')
});

let passed = 0, failed = 0;
const check = (name, cond, detail) => { try { assert.ok(cond, detail || name); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '—', e.message); failed++; } };

// exportJson بيرجّع نص JSON جاهز — مش كائن.
const exported = db.exportJson();
const before = snapshot();
console.log('  قبل: ' + JSON.stringify(before));

const first = db.importJson(exported, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
check('استيراد أول مرة: نجح', first && first.success !== false, JSON.stringify(first).slice(0, 160));
const afterFirst = snapshot();
check('استيراد أول مرة: الأعداد زي ما هي (استبدال بنفس البيانات)',
  JSON.stringify(afterFirst) === JSON.stringify(before), JSON.stringify(afterFirst));

const second = db.importJson(exported, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
check('استيراد تاني لنفس الملف: نجح', second && second.success !== false, JSON.stringify(second).slice(0, 160));
const afterSecond = snapshot();
check('استيراد تاني: الأعداد ما اتضاعفتش',
  JSON.stringify(afterSecond) === JSON.stringify(before), JSON.stringify(afterSecond));

// ملف فيه عميل واحد بس: استبدال حقيقي (مش إضافة) — العدد ينزل لواحد، ومش يبقى ٣
const parsed = JSON.parse(exported);
const tampered = db.importJson(JSON.stringify({ ...parsed, customers: [parsed.customers[0]] }), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
check('ملف كامل معدّل بعد التصدير: مرفوض بالبصمة', tampered && tampered.success === false && /بصمة المحتوى/.test(JSON.stringify(tampered)), JSON.stringify(tampered).slice(0, 200));
const { exportMeta: _meta, ...legacyParsed } = parsed;
const oneCustomer = { ...legacyParsed, customers: [parsed.customers[0]] };
const third = db.importJson(JSON.stringify(oneCustomer), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
if (third && third.success !== false) {
  check('ملف بعميل واحد: النتيجة عميل واحد (استبدال مش إضافة)', count('customers') === 1, 'العدد=' + count('customers'));
} else {
  check('ملف بعميل واحد: مرفوض بسبب مراجع معلّقة (سلوك محفوظ)', /غير موجود|معلّق|لم يُستبدل|بيشاور/.test(JSON.stringify(third)), JSON.stringify(third).slice(0, 200));
}

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
