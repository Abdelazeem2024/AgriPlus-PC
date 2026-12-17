/**
 * PC-031 + PC-027 (قرار ١٤ ديسمبر): تعديل القاعدة من برّه البرنامج **يتم اكتشافه**،
 * والحفظ فوقه **يتوقف** برسالة صريحة. ومفيش تعديل ⇒ صفر تحذير.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-14';
const payload = (bal = 0) => ({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: bal, createdAt: D, updatedAt: D }],
  representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
});
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ١) حفظ ناجح ⇒ ختم، وفتح نظيف ⇒ صفر تحذير
const saved1 = db.saveAllData(payload(0));
eq('١) الحفظ الأول نجح', saved1 && saved1.success, true);
eq('٢) قاعدة سليمة ⇒ مفيش تحذير', db.loadAllData().externalModification, null);

// ٢) تعديل مباشر بأداة SQLite خارج البرنامج
db.closeDb();
const raw = new DatabaseSync(db.getDbPath());
raw.exec("UPDATE customers SET opening_balance = 99999 WHERE id = 'c1'");
raw.close();

// ٣) الحفظ فوق التعديل الخارجي لازم يتوقف
const saved2 = db.saveAllData(payload(0));
console.log('  نتيجة الحفظ بعد التعديل الخارجي:', JSON.stringify({ success: saved2 && saved2.success, err: String((saved2 && saved2.error) || '').slice(0, 90) }));
eq('٣) الحفظ اتوقف (مش دهس صامت)', saved2 && saved2.success, false);
eq('٤) الرسالة بتقول «اتغيّرت من برّه البرنامج»', /برّه البرنامج/.test(String((saved2 && saved2.error) || '')), true);
eq('٥) القيمة الخارجية فضلت زي ما هي (ما اتدعستش)', Number((db.loadAllData().customers || [])[0].openingBalance), 99999);
// ٦) التحذير عند **الفتح** من جديد (بعد إغلاق العملية): loadAllData لازم يرجّع externalModification
db.closeDb();
const raw2 = new DatabaseSync(db.getDbPath());
raw2.exec("UPDATE customers SET name = 'اتعدّل برّه' WHERE id = 'c1'");
raw2.close();
db.initDatabase();
const notice = db.loadAllData().externalModification;
console.log('  إشعار الفتح:', JSON.stringify(notice));
eq('٦) تحذير عند الفتح من جديد', !!(notice && notice.detected === true), true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
