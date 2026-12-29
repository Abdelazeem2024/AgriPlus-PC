/**
 * جرد مسارات الكتابة في القاعدة وختمها — طلب المشرف (١٥ ديسمبر):
 * «أي مسار كتابة بيعدّل القاعدة بره `withSeal` = نفس عيب «البيانات اتغيّرت من برّه» هيظهر في لحظة تانية».
 *
 * العيب الأصلي (مقاس): بعد «مسح كل البيانات» وأي كتابة مباشرة في `meta`/`license`، أول `saveAllData`
 * كان بيترفض برسالة تعديل خارجي. الحارس ده بيمرّ على **كل مسار كتابة مُصدَّر** ويقيس اللي بعد كده:
 * هل الحفظ العادي شغال، ولا البرنامج قفل على المحل؟
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const { db, userData } = loadDbModule({ tag: 'guard-seal-paths' });
const now = new Date().toISOString();
let PWD = 'shop-pass-2026';
const payload = () => ({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], collections: [],
  invoices: [], returns: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  trialStart: now
});

db.saveAllData(payload(), { internal: true, replaceAll: true, fullRestore: true });
db.setProfitPassword('', PWD);

/** كل مسار: بينفّذ الكتابة، وبعدها الحفظ العادي لازم ينجح (مش «تعديل خارجي»). */
async function measure(label, run) {
  await run();
  const res = db.saveAllData(payload());
  assert.equal(res && res.externalModification, undefined, `${label}: الحفظ اتوقف بدعوى تعديل خارجي بعد كتابة شرعية`);
  assert.equal(res.success, true, `${label}: الحفظ بعد الكتابة فشل — ${res.error || res.message || ''}`);
}

await test('١) كتابة meta مختومة (بداية ساعة التجربة) ⇒ الحفظ بعدها شغال', async () => {
  await measure('meta/trial_start', () => db.writeMetaValueSealed('trial_start', now));
});

await test('٢) تعيين كلمة مرور الأرباح ⇒ الحفظ بعدها شغال', async () => {
  await measure('setProfitPassword', () => { db.setProfitPassword(PWD, 'new-strong-pass'); PWD = 'new-strong-pass'; });
});

await test('٣) تجاهل إشعار الترحيل ⇒ الحفظ بعده شغال', async (t) => {
  if (typeof db.dismissMigrationNotice !== 'function') { t.skip('db.dismissMigrationNotice مش مُصدَّرة في الشجرة دي'); return; }
  await measure('dismissMigrationNotice', () => db.dismissMigrationNotice());
});

await test('٤) تنظيف روابط المناديب اليتيمة ⇒ الحفظ بعده شغال', async (t) => {
  if (typeof db.clearOrphanRepresentativeLinks !== 'function') { t.skip('db.clearOrphanRepresentativeLinks مش مُصدَّرة في الشجرة دي'); return; }
  await measure('clearOrphanRepresentativeLinks', () => db.clearOrphanRepresentativeLinks(db.initDatabase()));
});

await test('٥) رفع عدّاد أرقام الفواتير في الملف ⇒ الحفظ بعده شغال', async (t) => {
  if (typeof db.raiseInvoiceSeqInFile !== 'function') { t.skip('db.raiseInvoiceSeqInFile مش مُصدَّرة في الشجرة دي'); return; }
  await measure('raiseInvoiceSeqInFile', () => db.raiseInvoiceSeqInFile(db.getDbPath(), 7));
});

await test('٦) وسم صف قديم كمدفوع ⇒ الحفظ بعده شغال', async (t) => {
  if (typeof db.markLegacyPaidRow !== 'function') { t.skip('db.markLegacyPaidRow مش مُصدَّرة في الشجرة دي'); return; }
  await measure('markLegacyPaidRow', () => db.markLegacyPaidRow('machine-x', Date.now()));
});

await test('٧) مسح كل البيانات ⇒ الحفظ بعده شغال (العيب الأصلي)', async () => {
  await measure('clearAllDataVerified', async () => {
    const r = await db.clearAllDataVerified(PWD);
    assert.equal(r.success, true, 'المسح فشل: ' + JSON.stringify(r.error));
  });
});

await test('٨) استيراد ملف ⇒ الحفظ بعده شغال', async () => {
  const exported = db.exportJson();
  await measure('importJson', () => db.importJson(exported, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }));
});

await test('٩) والختم على القرص بيطابق القاعدة بعد كل ده', () => {
  const sealFile = path.join(path.dirname(db.getDbPath()), 'db-seal.json');
  assert.equal(fs.existsSync(sealFile), true, 'ملف الختم مش موجود: ' + sealFile);
  assert.equal(!!db.loadAllData().externalModification, false, 'القراءة بتقول تعديل خارجي في الآخر');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed > 0 ? 1 : 0);
