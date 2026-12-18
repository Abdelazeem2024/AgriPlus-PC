/**
 * M3 (باند B2): كاش محتجز مع العميل لا يتمسح عند الحفظ.
 * مرتجع اتعدّل من ٤٠٠ لـ٢٠٠ ومسترده ٢٠٠ والعميل محتجز ٢٠٠ (وسم مطابق):
 * الحفظ وإعادة التحميل بيحتفظوا بالـ٢٠٠ — سقف `total − refund = ٠` كان بيمسحها.
 * وقيمة مزوّرة بلا وسم بتفضل محفوظة كعمود لكن القارئ ما بيحسبهاش مديونية.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';

const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const data = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 1, createdAt: now, updatedAt: now }],
  invoices: [], collections: [],
  returns: [
    { id: 'ret1', customerId: 'c1', customerName: 'عميل', invoiceId: 'i1', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200, costAtSale: 60 }], total: 200, totalCost: 60, refundAmount: 200, cashNotReturned: 200, notes: '[كاش لم يُرَد: 200.00]', date: '2026-12-03', createdAt: now },
    { id: 'ret2', customerId: 'c1', customerName: 'عميل', invoiceId: 'i1', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200, costAtSale: 60 }], total: 200, totalCost: 60, refundAmount: 200, cashNotReturned: 9999, notes: '', date: '2026-12-03', createdAt: now }
  ],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
};
db.saveAllData(data);
let loaded = db.loadAllData();
eq('١) الكاش المحتجز ٢٠٠ فضل بعد الحفظ وإعادة التحميل', loaded.returns.find((r) => r.id === 'ret1')?.cashNotReturned, 200);
// حفظ تاني غير متعلق (زي أي تعديل في البرنامج) ما يمسحوش
db.saveAllData(loaded);
loaded = db.loadAllData();
eq('٢) وحفظ لاحق غير متعلق ما مسحوش', loaded.returns.find((r) => r.id === 'ret1')?.cashNotReturned, 200);
eq('٣) والوسم المطابق فضل في الملاحظات', String(loaded.returns.find((r) => r.id === 'ret1')?.notes || '').includes('[كاش لم يُرَد: 200.00]'), true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
