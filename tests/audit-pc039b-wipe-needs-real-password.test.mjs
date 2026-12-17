/**
 * PC-039 (قرار عبدالعظيم ١٤ ديسمبر): **مفيش كلمة سر افتراضية** على مستوى قاعدة البيانات.
 *  - مفيش مخزَّن ⇒ مفيش دخول، والحالة «تعيين مطلوب».
 *  - «مسح كل البيانات» مرفوض قبل التعيين (ومرفوض بالرقم القديم).
 *  - التعيين الأول بلا كلمة قديمة، والكلمة الجديدة بتفتح، والقديمة مابتفتحش.
 *  - صف قديم مخزَّن فيه «1234» (نص أو مجزَّأ) بيتقرأ «لسه ما اتعيّنتش» وبيرفض الدخول.
 */
import assert from 'node:assert/strict';
/** PC-039 (مقاس ١٤ ديسمبر): «مسح كل البيانات» كان بيتفتح بالكلمة الافتراضية. */
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
const baseData = () => ({ customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D });
db.saveAllData(baseData());
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const v0 = db.verifyProfitPassword('1234');
console.log(`  تحقق «1234» بلا كلمة مخزّنة: ${JSON.stringify(v0)}`);
eq('١) «1234» مابتفتحش الأرباح قبل التعيين', v0.valid, false);
eq('٢) الحالة «تعيين مطلوب» (hasPassword=false)', { hasPassword: v0.hasPassword, needsSetup: v0.needsSetup }, { hasPassword: false, needsSetup: true });
const wipe0 = await db.clearAllDataVerified('1234');
console.log(`  مسح قبل التعيين: ${JSON.stringify({ success: wipe0.success, error: wipe0.error })}`);
eq('٣) المسح قبل التعيين مرفوض', wipe0.success, false);
eq('٤) الرسالة بتقول يعيّن كلمة مرور', /كلمة مرور الأرباح/.test(String(wipe0.error || '')), true);
eq('٥) البيانات لسه موجودة', db.loadAllData().customers.length, 1);
eq('٦) «1234» مرفوضة ككلمة جديدة', db.setProfitPassword('', '1234').success, false);
eq('٧) كلمة قصيرة مرفوضة', db.setProfitPassword('', 'abc').success, false);
const set = db.setProfitPassword('', 'strong-pass-9');
eq('٨) تعيين كلمة جديدة (٨+) من غير كلمة قديمة نجح', set.success, true);
eq('٩) الكلمة الجديدة بتفتح', db.verifyProfitPassword('strong-pass-9').valid, true);
eq('١٠) «1234» بقت غلط', db.verifyProfitPassword('1234').valid, false);
eq('١١) المسح بالكلمة الحقيقية متاح (الكلمة صح)', /غير صحيحة/.test(String((await db.clearAllDataVerified('1234')).error || '')), true);

assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
