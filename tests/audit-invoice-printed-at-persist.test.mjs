import assert from 'node:assert/strict';
/**
 * D-01 (مقاس ١٤ ديسمبر) — «آخر مرة اتطُبعت فيها الورقة» بيضيع عند إعادة التشغيل.
 *
 * `AppContext.tsx:1341` بيكتب `printedAt` على الفاتورة، و`invoicePrint.ts:480` بيقراه
 * ليعلّم الورقة «اتعدّلت بعد الطبع». جدول `invoices` مكانش فيه العمود أصلاً، ولا الـINSERT
 * ولا الـSELECT بيعرفوه — فكل إعادة تشغيل بتمسح الوسم، والورقة بتطلع كأنها ما اتطبعتش.
 *
 * قبل الإصلاح: `printedAt` بعد التحميل = undefined (فشل).
 * بعد الإصلاح: نفس القيمة بالحرف بعد الحفظ والتحميل.
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const D = '2026-12-13';
const printedAt = '2026-12-13T09:15:00.000Z';
const updatedAt = '2026-12-13T10:00:00.000Z';
db.saveAllData({
  customers: [], representatives: [], products: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: D,
  invoices: [{
    id: 'inv-print-1', number: 'INV-900', customerId: 'c1', customerName: 'مزارع أ',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }],
    subtotal: 100, discount: 0, total: 100, notes: '', date: D,
    createdAt: D, updatedAt, printedAt
  }]
});
const back = db.loadAllData();
const inv = (back.invoices || []).find(i => i.id === 'inv-print-1');
const got = inv && inv.printedAt;
console.log(`  محفوظ: ${printedAt} · بعد إعادة التحميل: ${JSON.stringify(got)}`);
const editedAfterPrint = !!(inv && inv.printedAt && inv.updatedAt && new Date(inv.updatedAt).getTime() > new Date(inv.printedAt).getTime());
console.log(`  وسم «اتعدّلت بعد الطبع» بعد التحميل: ${editedAfterPrint}`);
let fail = 0;
const eq = (name, a, b2) => { const ok = JSON.stringify(a) === JSON.stringify(b2); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  if (!ok) fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(b2)} · مقاس ${JSON.stringify(a)}`}`); };
eq('١) printedAt بيفضل بعد الحفظ والتحميل', got, printedAt);
eq('٢) وسم «اتعدّلت بعد الطبع» بيشتغل بعد إعادة التشغيل', editedAfterPrint, true);
eq('٣) updatedAt زي ما هو', inv && inv.updatedAt, updatedAt);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${2 - fail + 1} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
