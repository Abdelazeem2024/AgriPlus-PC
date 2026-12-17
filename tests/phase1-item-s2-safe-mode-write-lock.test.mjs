/**
 * س2: الوضع الآمن لا يكتب. الحارس عند نقطة الكتابة نفسها (saveAllData) لا عند الواجهة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: الوضع الآمن يقفل الكتابة ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-safe-write-'));
const COUNT = 5000;

function shaOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }

function bigPayload() {
  const invoices = [];
  for (let i = 0; i < COUNT; i++) {
    invoices.push({
      id: 'i' + i, number: 'INV-' + String(i).padStart(6, '0'), customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }],
      subtotal: 150, discount: 0, total: 150, notes: '', date: '2026-11-02',
      createdAt: '2026-11-02T09:15:00.000Z', updatedAt: '2026-11-02T09:15:00.000Z'
    });
  }
  return basePayload({ invoices, stockMovements: [] });
}

function emptyFullPayload() {
  return basePayload({
    customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
    inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: []
  });
}

const { db } = loadDbModule({ tag: 'safewrite', work });
const dbPath = path.join(work, 'userData', 'data', 'agri-plus.db');

try {
  const seeded = db.saveAllData(bigPayload(), { replaceAll: true });
  assert.equal(seeded.success, true, 'تعذّر تجهيز القاعدة: ' + (seeded && seeded.error));
  db.initDatabase().pragma('wal_checkpoint(TRUNCATE)');

  await test('س2س.1 الوضع الآمن: الحفظ يُرفض والقاعدة تبقى بايتاً بايت', () => {
    const before = shaOf(dbPath);
    const beforeCount = Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
    assert.equal(beforeCount, COUNT);
    process.env.AGRI_OPEN_GUARD_FORCE = 'safe';
    try {
      const loaded = db.loadAllData();
      assert.deepEqual(loaded.invoices, [], 'الوضع الآمن لم يُفرّغ الشاشات');
      assert.equal(loaded.safeMode && loaded.safeMode.message ? true : false, true, 'لا لافتة وضع آمن');
      // نيّة معلنة (استعادة كاملة) عمداً: القفل يجب أن يرفض رغم النيّة، لأن القفل يسبق بوابة الحذف.
      const res = db.saveAllData(emptyFullPayload(), { replaceAll: true, fullRestore: true });
      assert.equal(res.safeMode, true, 'الرفض لم يأتِ من القفل بل من بوابة أخرى: ' + JSON.stringify(res).slice(0, 300));
      assert.equal(res.success, false, 'الحفظ نجح في الوضع الآمن — القاعدة تُمسح');
      assert.match(String(res.error), /الوضع الآمن/, 'الرسالة: ' + res.error);
      db.initDatabase().pragma('wal_checkpoint(TRUNCATE)');
      const afterCount = Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
      assert.equal(afterCount, COUNT, 'عدد الفواتير تغيّر بعد حفظ مرفوض: ' + afterCount);
      assert.equal(shaOf(dbPath), before, 'ملف القاعدة تغيّر بعد حفظ مرفوض');
    } finally { delete process.env.AGRI_OPEN_GUARD_FORCE; }
  });

  await test('س2س.2 خارج الوضع الآمن الحفظ يعمل (الحارس لا يمنع الحذف المشروع)', () => {
    // نيّة معلنة: هذه تهيئة تمسح 5,000 فاتورة عمداً، والغرض هنا قفل الوضع الآمن وحده.
    const res = db.saveAllData(basePayload(), { replaceAll: true, fullRestore: true });
    assert.equal(res.success, true, 'الحفظ العادي فشل: ' + (res && res.error));
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
