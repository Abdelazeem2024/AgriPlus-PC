/**
 * المرحلة 1 — البند ص3: نسخ ملف agri-plus.db وحده يُنتج قاعدة سليمة وفارغة.
 *
 * العيب (سكربت المراجع p1-s3): القاعدة في وضع WAL، والمخطط والصفوف تبقى في agri-plus.db-wal حتى نقطة
 * اندماج. فنيّ ينسخ ملف agri-plus.db وحده (أو نسخة تُؤخذ والبرنامج يعمل) يحصل على ملف 4 كيلوبايت، صحيح
 * السلامة، بلا جدول واحد — فيفتحه البرنامج ويُنشئ عليه قاعدة جديدة، ويظنّ المحل أن بياناته ضاعت.
 *
 * الإصلاح: يُدمج الذيل في الملف بعد فتح القاعدة وبعد كل حفظ ناجح، فيكون الملف وحده هو الحقيقة وقت السكون.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص3: نسخة الملف وحده قاعدة كاملة ===\n');

const NOW = '2026-12-09T10:00:00.000Z';
function shopPayload(nInv, nMov) {
  const customers = Array.from({ length: 20 }, (_, i) => ({
    id: 'cust-' + i, name: 'عميل ' + i, phone: '', address: '', region: '', notes: '', status: 'active',
    openingBalance: 0, createdAt: NOW, updatedAt: NOW
  }));
  const products = Array.from({ length: 20 }, (_, i) => ({
    id: 'prod-' + i, name: 'صنف ' + i, tradeName: '', activeIngredient: '', concentration: '', company: '',
    unit: 'عبوة', purchasePrice: 10, salePrice: 15, minStock: 0, currentStock: 1000, category: 'insecticide',
    notes: '', createdAt: NOW, updatedAt: NOW
  }));
  const invoices = Array.from({ length: nInv }, (_, i) => ({
    id: 'inv-' + i, number: 'INV-' + String(i).padStart(7, '0'), customerId: 'cust-' + (i % 20),
    customerName: 'عميل ' + (i % 20),
    items: [{ productId: 'prod-1', productName: 'صنف 1', quantity: 2, unitPrice: 15, total: 30, costAtSale: 10 }],
    subtotal: 30, discount: 0, total: 30, notes: '', date: '2026-01-01', createdAt: NOW, updatedAt: NOW
  }));
  const stockMovements = Array.from({ length: nMov }, (_, i) => ({
    id: 'mov-' + i, productId: 'prod-' + (i % 20), productName: 'صنف ' + (i % 20), type: 'out',
    quantity: 1, reference: 'INV', date: '2026-01-01', notes: ''
  }));
  return basePayload({ customers, products, invoices, stockMovements });
}

function inspect(file) {
  const c = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = c.prepare("select count(*) c from sqlite_master where type='table'").get().c;
    const integrity = c.prepare('pragma integrity_check').get().integrity_check;
    let invoices = null, customers = null;
    try { invoices = c.prepare('select count(*) c from invoices').get().c; } catch { invoices = 'لا جدول فواتير'; }
    try { customers = c.prepare('select count(*) c from customers').get().c; } catch { customers = 'لا جدول عملاء'; }
    return { tables, integrity, invoices, customers };
  } finally { c.close(); }
}

await test('ص3.1 نسخة الملف وحده بعد حفظ عادي: قاعدة كاملة (٥٠٠ فاتورة، ٢٠ عميلاً)، لا فارغة', () => {
  const { db, userData, work } = loadDbModule({ tag: 's3copy' });
  assert.equal(db.saveAllData(shopPayload(500, 1000), { replaceAll: true }).success, true);
  const livePath = db.getDbPath();
  const copyPath = path.join(work, 'lone', 'agri-plus.db');
  fs.mkdirSync(path.dirname(copyPath), { recursive: true });
  fs.copyFileSync(livePath, copyPath);

  const seen = inspect(copyPath);
  console.log('     قياس: ملف ' + (fs.statSync(copyPath).size / 1024).toFixed(0) + ' كيلوبايت، جداول ' +
    seen.tables + '، فواتير ' + seen.invoices + '، عملاء ' + seen.customers + '، سلامة ' + seen.integrity);
  assert.ok(seen.tables >= 10, 'نسخة الملف وحده فيها ' + seen.tables + ' جدولاً فقط — قاعدة فارغة');
  assert.equal(seen.invoices, 500, 'نسخة الملف وحده لا تحمل الفواتير: ' + seen.invoices);
  assert.equal(seen.customers, 20, 'نسخة الملف وحده لا تحمل العملاء: ' + seen.customers);
  assert.equal(seen.integrity, 'ok', 'سلامة نسخة الملف وحده: ' + seen.integrity);
});

await test('ص3.2 حفظ ثانٍ بعد النسخة الأولى: الملف وحده يلحق بالحفظ الجديد', () => {
  const { db, work } = loadDbModule({ tag: 's3copy' });   // نفس القاعدة المحمّلة في هذه العملية
  assert.equal(db.saveAllData(shopPayload(600, 1000), { replaceAll: true }).success, true);
  const copyPath = path.join(work, 'lone2', 'agri-plus.db');
  fs.mkdirSync(path.dirname(copyPath), { recursive: true });
  fs.copyFileSync(db.getDbPath(), copyPath);
  const seen = inspect(copyPath);
  assert.equal(seen.invoices, 600, 'نسخة الملف وحده بعد الحفظ الثاني: ' + seen.invoices);
});

await test('ص3.3 الحارس: الحفظ نفسه ما زال ينجح والاندماج لا يغيّر النتيجة', () => {
  const { db } = loadDbModule({ tag: 's3copy' });
  const loaded = db.loadAllData();
  assert.equal(loaded.invoices.length, 600, 'القراءة بعد الاندماج: ' + loaded.invoices.length);
  assert.equal(loaded.customers.length, 20, 'العملاء بعد الاندماج: ' + loaded.customers.length);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
