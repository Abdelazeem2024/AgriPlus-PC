/**
 * س2: حارس «فواتير موجودة ← صفر» عند نقطة الكتابة، بلا كسر حذف مشروع.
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
console.log('\n=== س2: حارس الحمولة الفارغة ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-empty-guard-'));
const dbPath = path.join(work, 'userData', 'data', 'agri-plus.db');
const { db } = loadDbModule({ tag: 'emptyguard', work });
const sha = () => crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');
const count = () => Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
const empty = () => basePayload({
  customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
  stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: []
});

try {
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  db.initDatabase().pragma('wal_checkpoint(TRUNCATE)');

  await test('س2ص.1 حمولة كاملة فارغة على محل فيه فاتورة تُرفض ولا تمسّ شيئاً', () => {
    const before = sha();
    const res = db.saveAllData(empty(), { replaceAll: true });
    assert.equal(res.success, false, 'الحفظ نجح بحمولة فارغة كاملة');
    assert.match(String(res.error), /صفر فواتير/, 'الرسالة: ' + res.error);
    db.initDatabase().pragma('wal_checkpoint(TRUNCATE)');
    assert.equal(count(), 1, 'الفواتير اتمسحت');
    assert.equal(sha(), before, 'ملف القاعدة تغيّر');
  });

  await test('س2ص.2 الاستيراد بحمولة فارغة يترفض كمان (نفس النقطة)', () => {
    const res = db.importJson(JSON.stringify(empty()), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
    assert.equal(res.success, false, 'الاستيراد نجح بحمولة فارغة: ' + JSON.stringify(res).slice(0, 160));
    assert.equal(count(), 1);
  });

  await test('س2ص.3 النيّة الصريحة (استعادة كاملة) تعدّي — الحذف المشروع لا يُكسر', () => {
    const res = db.saveAllData(empty(), { replaceAll: true, fullRestore: true });
    assert.equal(res.success, true, 'الاستعادة الكاملة اترفضت: ' + (res && res.error));
    assert.equal(count(), 0);
  });

  await test('س2ص.4 بعد ما المحل فضي، حفظ فاضٍ عادي لا يُرفض (الحارس لا يعاند)', () => {
    const res = db.saveAllData(empty(), { replaceAll: true });
    assert.equal(res.success, true, 'حفظ فاضٍ على محل فاضٍ اترفض: ' + (res && res.error));
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
