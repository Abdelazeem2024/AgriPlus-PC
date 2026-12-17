/**
 * PC-039 (قرار ١٤ ديسمبر) — ترحيل الافتراضي القديم:
 * صف قديم مخزَّن فيه «1234» (نص أو مجزَّأ) يُقرأ «لسه ما اتعيّنتش»: ما بيفتحش، و«مسح كل البيانات»
 * مرفوض بيه، والتعيين فوقه بلا كلمة قديمة شغّال.
 */
import assert from 'node:assert/strict';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
const dataWith = (pwd) => ({ customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: pwd }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D });
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

db.saveAllData(dataWith('1234'));
const legacy = db.verifyProfitPassword('1234');
console.log(`  صف قديم «1234»: ${JSON.stringify(legacy)}`);
eq('١) المخزَّن القديم «1234» ما بيفتحش', legacy.valid, false);
eq('٢) وبيتعامل «تعيين مطلوب»', { hasPassword: legacy.hasPassword, needsSetup: legacy.needsSetup }, { hasPassword: false, needsSetup: true });
eq('٣) الشاشة تقرا hasProfitPassword=false', db.loadAllData().settings.hasProfitPassword, false);
const wipe = await db.clearAllDataVerified('1234');
eq('٤) المسح مرفوض بالرقم القديم', wipe.success, false);
eq('٥) البيانات لسه موجودة', db.loadAllData().customers.length, 1);
const legacySet = db.setProfitPassword('', 'new-strong-pass');
eq('٦) التعيين فوق صف قديم بلا كلمة قديمة نجح', legacySet.success, true);
eq('٧) والكلمة الجديدة بتفتح', db.verifyProfitPassword('new-strong-pass').valid, true);
eq('٨) والرقم القديم لسه غلط', db.verifyProfitPassword('1234').valid, false);
eq('٩) والشاشة بقت تقرا hasProfitPassword=true', db.loadAllData().settings.hasProfitPassword, true);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
