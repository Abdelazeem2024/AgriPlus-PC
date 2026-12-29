/**
 * PC-036 (قرار المدقق ١٤ ديسمبر): تحقق استيراد JSON كان بيغطي **الروابط** بس.
 * السالبات (مبلغ/كمية/سعر تحت الصفر) والإجماليات غير المتسقة (إجمالي ≠ بنود − خصم)
 * كانت بتدخل بلا فحص. المطلوب: الملف يُرفض كله بالاسم، ومفيش صف بيتكتب.
 */
import assert from 'node:assert/strict';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
const base = { customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D };
db.saveAllData(base);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const run = (payload) => db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });

// ١) مبلغ سالب في تحصيل
const negCollection = run({ ...base, collections: [{ id: 'c9', customerId: 'c1', customerName: 'عميل', amount: -50, date: D, notes: '', createdAt: D }] });
console.log(`  تحصيل سالب: ${JSON.stringify(String(negCollection.message || '')).slice(0, 140)}`);
eq('١) تحصيل بمبلغ سالب مرفوض', negCollection.success, false);
eq('٢) الرسالة بتسمّي القيمة السالبة', /-50/.test(String(negCollection.message || '')), true);
eq('٣) ومفيش صف اتكتب', (db.loadAllData().collections || []).length, 0);

// ٢) كمية سالبة في بند فاتورة
const negQty = run({ ...base, invoices: [{ id: 'i9', number: 'INV-9', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: -3, unitPrice: 100, total: -300 }], subtotal: -300, discount: 0, total: -300, date: D, notes: '', createdAt: D, updatedAt: D }] });
eq('٤) فاتورة بكمية سالبة مرفوضة', negQty.success, false);
eq('٥) والرسالة بتسمّي الفاتورة', /INV-9/.test(String(negQty.message || '')), true);

// ٣) إجمالي ≠ بنود − خصم
const badTotal = run({ ...base, invoices: [{ id: 'i8', number: 'INV-8', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200 }], subtotal: 200, discount: 0, total: 500, date: D, notes: '', createdAt: D, updatedAt: D }] });
console.log(`  إجمالي غلط: ${JSON.stringify(String(badTotal.message || '')).slice(0, 160)}`);
eq('٦) إجمالي غير متسق: الاستيراد يكتمل معلّمًا (M11 لا رفض ولا صمت)', badTotal.success, true);
eq('٧) والتحذير بيقول الفرق بالرقمين', /اختلاف إجمالي مستند/.test((badTotal.warnings || []).join(' ')) && /مخزَّن 500/.test((badTotal.warnings || []).join(' ')) && /سطوره 200/.test((badTotal.warnings || []).join(' ')), true);

// ٤) مجموع البنود ≠ الإجمالي قبل الخصم
const badSum = run({ ...base, invoices: [{ id: 'i7', number: 'INV-7', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200 }], subtotal: 900, discount: 0, total: 900, date: D, notes: '', createdAt: D, updatedAt: D }] });
eq('٨) مجموع بنود مخالف: يكتمل معلّمًا بتحذير مسمّى', badSum.success === true && /اختلاف إجمالي مستند/.test((badSum.warnings || []).join(' ')), true);

// ٥) الفرق الصغير (قرش/قرشين من التقريب) ما يرفضش
const rounding = run({ ...base, invoices: [{ id: 'i6', number: 'INV-6', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 3, unitPrice: 33.33, total: 99.99 }], subtotal: 99.99, discount: 0, total: 100, date: D, notes: '', createdAt: D, updatedAt: D }] });
eq('٩) فرق قرش من التقريب مايرفضش الملف', rounding.success, true);

// ٦) ملف سليم بيعدي زي الأول
const clean = run({ ...base, invoices: [{ id: 'i5', number: 'INV-5', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200 }], subtotal: 200, discount: 20, total: 180, date: D, notes: '', createdAt: D, updatedAt: D }] });
eq('١٠) الفاتورة السليمة بتعدي', clean.success, true);
eq('١١) والصف اتكتب', (db.loadAllData().invoices || []).length, 1);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
