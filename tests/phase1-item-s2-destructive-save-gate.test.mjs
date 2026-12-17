/**
 * س2 (LETTER D): حمولة تعلن استبدال الجداول وفيها فاتورة واحدة من خمس كانت تُقبل وتُنزل
 * الفواتير من 7 إلى 1 بلا سؤال. القاعدة الآن: الحذف الواسع يحتاج نيّة صريحة (استعادة كاملة
 * أو «مسح كل البيانات»)، وإلا يُرفض الحفظ ويُقال للمحل كم صفاً بالضبط سيُمسح.
 *
 * العتبة **لكل جدول على حدة**: أكثر من 100 صف، أو أكثر من 20% من صفوفه بشرط 5 صفوف على الأقل.
 * الحذف التدريجي لا يتأثر، ومحل كبير في العملاء والأصناف لا يخفي فقد جدول صغير.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2 (د): بوابة الحذف الواسع ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-destructive-gate-'));
const OLD = '2026-11-02T09:15:00.000Z';

function invoices(n) {
  const list = [];
  for (let i = 0; i < n; i++) {
    list.push({
      id: 'i' + i, number: 'INV-' + String(i).padStart(6, '0'), customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }],
      subtotal: 150, discount: 0, total: 150, notes: '', date: '2026-11-02',
      createdAt: OLD, updatedAt: OLD
    });
  }
  return list;
}

const countInvoices = (db) => Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
const countAudit = (db) => Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n);

const { db } = loadDbModule({ tag: 'destructive-gate' });

try {
  await test('س2د.1 سبع فواتير وحمولة فيها فاتورة واحدة: الحفظ يُرفض بالعدد الصحيح ولا يكتب شيئاً', () => {
    const seeded = db.saveAllData(basePayload({ invoices: invoices(7) }), { replaceAll: true, fullRestore: true });
    assert.equal(seeded.success, true, 'تعذّر تجهيز القاعدة: ' + (seeded && seeded.error));
    assert.equal(countInvoices(db), 7);
    const auditBefore = countAudit(db);

    const res = db.saveAllData(basePayload({ invoices: invoices(1) }), { replaceAll: true });

    assert.equal(res.success, false, 'الحذف الواسع مضى بلا نيّة صريحة');
    assert.equal(res.needsDestructiveConfirmation, true, 'الرد لا يحمل طلب تأكيد: ' + JSON.stringify(res).slice(0, 300));
    assert.equal(res.removal && res.removal.invoices, 6, 'عدد الفواتير في الرد: ' + JSON.stringify(res.removal));
    // الأرقام تصل عربية أو لاتينية حسب المنصة — المهم أن الرقم الصحيح مذكور مع اسم الجدول.
    assert.match(String(res.error), /[٦6] من [٧7] فواتير/, 'الرسالة لا تقول «ست من سبع فواتير»: ' + res.error);
    assert.match(String(res.error), /لم يُكتب شيء/, 'الرسالة لا تطمئن أن شيئاً لم يُكتب: ' + res.error);
    assert.equal(countInvoices(db), 7, 'البيانات اتغيّرت رغم الرفض');
    assert.equal(countAudit(db), auditBefore, 'حفظ مرفوض كتب سطر تدقيق');
  });

  await test('س2د.2 النيّة الصريحة تفتح الطريق: استعادة كاملة، و«مسح كل البيانات»', () => {
    const restore = db.saveAllData(basePayload({ invoices: invoices(1) }), { replaceAll: true, fullRestore: true });
    assert.equal(restore.success, true, 'الاستعادة الكاملة الصريحة رُفضت: ' + (restore && restore.error));
    assert.equal(countInvoices(db), 1);

    db.saveAllData(basePayload({ invoices: invoices(7) }), { replaceAll: true, fullRestore: true });
    assert.equal(countInvoices(db), 7);

    const cleared = db.saveAllData(basePayload({
      invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [],
      payments: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [],
      openingInventoryAdjustments: [], auditLogs: []
    }), { replaceAll: true, intent: 'clear-all' });
    assert.equal(cleared.success, true, '«مسح كل البيانات» رُفض: ' + (cleared && cleared.error));
    assert.equal(countInvoices(db), 0);
  });

  const bigShop = (invCount) => {
    const customers = [];
    for (let i = 0; i < 20; i++) customers.push({ id: 'c' + i, name: 'عميل ' + i, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD });
    const products = [];
    for (let i = 0; i < 20; i++) products.push({ id: 'p' + i, name: 'صنف ' + i, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 5, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD });
    const list = invoices(invCount).map((inv) => ({ ...inv, customerId: 'c0', customerName: 'عميل 0' }));
    return basePayload({ customers, products, invoices: list, collections: [], stockMovements: [], inventoryLayers: [] });
  };

  await test('س2د.4 محل كبير: 20 عميلاً و20 صنفاً و7 فواتير، حذف 6 من 7 ⇒ مرفوض (كان يعدّي بـ12.8%)', () => {
    assert.equal(db.saveAllData(bigShop(7), { replaceAll: true, fullRestore: true }).success, true, 'تعذّر تجهيز المحل الكبير');
    assert.equal(countInvoices(db), 7);

    const res = db.saveAllData(bigShop(1), { replaceAll: true });
    assert.equal(res.success, false, 'حذف 6 من 7 فواتير مضى بصمت لأن المحل كبير في جداول أخرى');
    assert.equal(res.needsDestructiveConfirmation, true);
    assert.equal(res.removal && res.removal.invoices, 6);
    assert.match(String(res.error), /[٦6] من [٧7] فواتير/, 'الرسالة لا تقول «6 من 7 فواتير»: ' + res.error);
    assert.equal(countInvoices(db), 7, 'البيانات اتغيّرت رغم الرفض');
  });

  await test('س2د.5 نفس الحمولة مع إقرار المحل ⇒ تعدّي والصفوف صحيحة', () => {
    const res = db.saveAllData(bigShop(1), { replaceAll: true, destructiveConfirmed: true });
    assert.equal(res.success, true, 'الإقرار لم يفتح الطريق: ' + (res && res.error));
    assert.equal(countInvoices(db), 1);
  });

  await test('س2د.3 الحذف التدريجي لا يتأثر: 5,000 ← 4,999 و100 ← 99 يمرّان بلا سؤال', () => {
    const seeded = db.saveAllData(basePayload({ invoices: invoices(5000) }), { replaceAll: true, fullRestore: true });
    assert.equal(seeded.success, true, 'تعذّر تجهيز القاعدة: ' + (seeded && seeded.error));
    const one = db.saveAllData(basePayload({ invoices: invoices(4999) }), { replaceAll: true });
    assert.equal(one.success, true, 'حذف فاتورة واحدة رُفض: ' + (one && one.error));
    assert.equal(countInvoices(db), 4999);

    db.saveAllData(basePayload({ invoices: invoices(100) }), { replaceAll: true, fullRestore: true });
    const ninetyNine = db.saveAllData(basePayload({ invoices: invoices(99) }), { replaceAll: true });
    assert.equal(ninetyNine.success, true, 'حذف فاتورة من مئة رُفض: ' + (ninetyNine && ninetyNine.error));
    assert.equal(countInvoices(db), 99);
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
