import assert from 'node:assert/strict';
/**
 * PC-036 (مقاس ١٤ ديسمبر): فحص الروابط كان بيغطي **الصفوف المحفوظة** اللي الملف مش حاملها بس.
 * صفوف **جوه الملف** مربوطة بأب مش موجود في الملف كانت بتعدّي: مرتجع بفاتورة `i9` غير موجود +
 * تحصيل بفاتورة `i8` غير موجود ⇒ الاستيراد ينجح ويخزّن مرجعاً ميتاً بلا رفض ولا تسمية.
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
const base = { customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D };
db.saveAllData(base);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const payload = {
  ...base,
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  invoices: [], // مفيش فواتير في الملف
  returns: [{ id: 'ret-x', invoiceId: 'i9', customerId: 'c1', customerName: 'عميل', items: [], total: 10, totalCost: 0, date: D, notes: '', createdAt: D }],
  collections: [{ id: 'col-x', customerId: 'c1', customerName: 'عميل', amount: 5, invoiceId: 'i8', date: D, notes: '', createdAt: D }]
};
const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
console.log(`  نتيجة الاستيراد: success=${res.success} · رسالة=${JSON.stringify(String(res.message || res.error || '')).slice(0, 220)}`);
eq('١) الاستيراد مرفوض', res.success, false);
const problems = res.danglingRefs || [];
console.log(`  الصفوف المعلّقة: ${JSON.stringify(problems.map(p => `${p.table}.${p.field}×${p.count}`))}`);
eq('٢) الرفض سمّى المرتجع المعلّق', problems.some(p => p.table === 'returns' && p.field === 'invoiceId'), true);
eq('٣) الرفض سمّى التحصيل المعلّق', problems.some(p => p.table === 'collections' && p.field === 'invoiceId'), true);
const after = db.loadAllData();
eq('٤) مفيش صف اتكتب', (after.returns || []).length + (after.collections || []).length, 0);

// PC-001 (قرار ١٤ ديسمبر): النص يسمّي المصدر الصح — الحالة دي صفوف **جوّه الملف**.
const fileMsg = String(res.message || res.error || '');
eq('٥) المصدر «file» متسجَّل على كل مشكلة', problems.every(p => p.source === 'file'), true);
eq('٦) النص بيقول «صفوف جوّه الملف»', /صفوف جوّه الملف مربوطة بسجلات مش موجودة فيه/.test(fileMsg), true);
eq('٧) والنص مابيدّعيش «محفوظة عندك» في الحالة دي', /محفوظة عندك/.test(fileMsg), false);
eq('٨) النص بيقول «لم يُستبدل شيء ولم تُمس بياناتك»', /لم يُستبدل شيء ولم تُمس بياناتك/.test(fileMsg), true);

// الحالة التانية: صف محفوظ عند العميل، الملف مش حامل الجدول ⇒ المصدر «stored» والنص يسمّيها.
db.saveAllData({ ...base, customers: payload.customers, invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [], subtotal: 10, discount: 0, total: 10, date: D, notes: '', createdAt: D, updatedAt: D }], collections: [{ id: 'col-s', customerId: 'c1', customerName: 'عميل', amount: 5, invoiceId: 'i-missing', date: D, notes: '', createdAt: D }] });
const storedPayload = { ...payload };
delete storedPayload.returns;
delete storedPayload.collections; // الملف مش حامل الجدولين خالص (مش فاضيين) — فالصفوف المخزَّنة هي اللي بتتفحص
const res2 = db.importJson(JSON.stringify(storedPayload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
const problems2 = res2.danglingRefs || [];
const storedMsg = String(res2.message || res2.error || '');
console.log(`  حالة المخزَّن: success=${res2.success} · رسالة=${JSON.stringify(storedMsg).slice(0, 200)}`);
eq('٩) الحالة التانية مرفوضة كمان', res2.success, false);
eq('١٠) المصدر «stored» متسجَّل', problems2.length > 0 && problems2.every(p => p.source === 'stored'), true);
eq('١١) النص بيقول «محفوظة عندك هتفضل مربوطة»', /صفوف محفوظة عندك هتفضل مربوطة بسجلات مش في الملف/.test(storedMsg), true);
eq('١٢) ومابيدّعيش «جوّه الملف» في الحالة دي', /جوّه الملف/.test(storedMsg), false);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
