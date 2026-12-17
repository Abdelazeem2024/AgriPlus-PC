/**
 * PC-002 (قرار ١٤ ديسمبر): وضع «ترخيص فقط» ما يعلنش نجاح حفظ لبيانات محل.
 * مقاس: قاعدة `canWrite:false` + حمولة فيها فاتورة ⇒ لازم `success:false` ورسالة صريحة،
 * والفاتورة **مش** على القرص.
 */
import assert from 'node:assert/strict';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-14';
const empty = { customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, trialStart: D };
// هوك مقصود: setLicenseReadOnly(true) في licenseState (موثّق في tests/README.md)
b.load('licenseState.cjs').setLicenseReadOnly(true);
db.saveAllData({ ...empty, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } });
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
// حمولة فيها فاتورة، والترخيص في وضع «قراءة فقط» (canWrite:false)
const payload = {
  ...empty,
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [], subtotal: 100, discount: 0, total: 100, notes: '', date: D, createdAt: D, updatedAt: D }],
  license: { activated: false, type: 'trial', machineId: '', state: 'expired', canWrite: false }
};
const res = db.saveAllData(payload, { replaceAll: false });
console.log('  نتيجة الحفظ:', JSON.stringify({ success: res && res.success, licenseOnly: res && res.licenseOnly, error: String((res && (res.error || res.message)) || '').slice(0, 120) }));
eq('١) الحفظ رجع فشل (مش نجاح صامت)', res && res.success, false);
eq('٢) الرسالة بتقول إن البيانات مش هتتحفظ', /مش هتتحفظ|مش مفعّل/.test(String((res && (res.error || res.message)) || '')), true);
eq('٣) الفاتورة مش على القرص', (db.loadAllData().invoices || []).length, 0);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
