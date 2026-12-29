/**
 * المرحلة 1 — البند 11: «استعادة نسخة JSON قديمة تمسح حركة المخزون وسجل التدقيق»
 *
 * غياب جدول من ملف الاستيراد ليس أمراً بمسحه: تُبقى صفوفه كما هي ويُبلَّغ عنها.
 * ووجود الجدول فارغاً صراحةً يبقى أمراً بالمسح (لا نقلب الخطأ إلى عكسه).
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
    passed++;
  } catch (e) {
    console.log('  ✗', name);
    console.log('     ', e && e.message ? e.message : e);
    failed++;
  }
}

console.log('\n=== البند 11: استيراد JSON لا يمسح ما لا يحمله الملف ===\n');

const { db } = loadDbModule({ tag: 'item11' });
db.saveAllData(basePayload(), { replaceAll: true });

const counts = () => {
  const d = db.loadAllData();
  return {
    invoices: d.invoices.length,
    collections: d.collections.length,
    stockMovements: d.stockMovements.length,
    inventoryLayers: d.inventoryLayers.length,
    auditLogs: d.auditLogs.length
  };
};

const before = counts();

test('11.1 ملف قديم بلا stockMovements ولا auditLogs يُبقي الحركات والسجل', () => {
  const payload = basePayload();
  delete payload.stockMovements;
  delete payload.auditLogs;
  delete payload.inventoryLayers;
  const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res.success, true, 'الاستيراد فشل: ' + (res.message || ''));
  const after = counts();
  assert.equal(after.stockMovements, before.stockMovements, 'حركة المخزون اختفت بعد استيراد ملف لا يحملها');
  assert.equal(after.auditLogs, before.auditLogs, 'سجل التدقيق اختفى بعد استيراد ملف لا يحمله');
  assert.equal(after.inventoryLayers, before.inventoryLayers, 'طبقات التكلفة اختفت بعد استيراد ملف لا يحملها');
  assert.equal(after.invoices, before.invoices, 'الفواتير تغيّرت رغم أن الملف يحملها');
});

test('11.2 الاستيراد يسمّي الجداول التي أبقى بياناتها', () => {
  const payload = basePayload();
  delete payload.stockMovements;
  const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  const said = JSON.stringify(res.warnings || []);
  assert.match(said, /stockMovements/, 'تقرير الاستيراد لا يذكر الجدول الذي أُبقيت بياناته');
});

test('11.3 الحركات والتدقيق: الحفظ العادي والاستيراد الجزئي لا يمسّانها، والاستعادة الكاملة تطابق الملف', () => {
  const payload = basePayload();
  payload.stockMovements = [];
  const before = db.loadAllData().stockMovements.length;
  const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res.success, true, 'الاستيراد فشل: ' + (res.error || ''));
  assert.equal(db.loadAllData().stockMovements.length, before, 'استيراد جزئي مسح حركات المخزون');
  const beforeIds = db.loadAllData().auditLogs.map((a) => a.id);
  const restorePayload = { ...db.loadAllData(), stockMovements: [], auditLogs: [] };
  const restoreRes = db.saveAllData(restorePayload, { replaceAll: true, fullRestore: true });
  assert.equal(restoreRes.success, true, 'الاستعادة الكاملة فشلت: ' + (restoreRes.error || ''));
  assert.equal(db.loadAllData().stockMovements.length, 0, 'الاستعادة الكاملة أبقَت حركات لا يقول بها الملف');
  const afterIds = db.loadAllData().auditLogs.map((a) => a.id);
  assert.ok(!afterIds.some((id) => beforeIds.includes(id)), 'الاستعادة الكاملة أبقَت سجلات تدقيق لا يقول بها الملف');
});

console.log(`\n  النتيجة: ${passed} ناجح، ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
