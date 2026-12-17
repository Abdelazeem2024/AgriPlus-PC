/** D-05 (قياس ١٤ ديسمبر): استيراد ملف ناقص representativeReturns و auditLogs — هل بيمسحهم؟ */
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
const base = { customers: [{ id: 'c1', name: 'مزارع أ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }], representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: '', region: '', notes: '', createdAt: D, updatedAt: D }], products: [{ id: 'p1', name: 'صنف أ', unit: 'كيس', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 3, createdAt: D, updatedAt: D }], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 60, total: 120 }], totalValue: 120, paidAmount: 0, date: D, notes: '', createdAt: D }], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [{ id: 'a1', action: 'create', entity: 'invoice', entityId: 'x', details: 'اختبار', createdAt: D, timestamp: D }], trialStart: D };
const saveRes = db.saveAllData(base);
console.log('save:', JSON.stringify(saveRes).slice(0,400));
const before = db.loadAllData();
console.log(`قبل: مرتجعات مندوب=${(before.representativeReturns || []).length} · سجل تدقيق=${(before.auditLogs || []).length}`);
// نفس ملف التصدير بس من غير الجدولين
const payload = JSON.parse(JSON.stringify(before));
delete payload.representativeReturns;
delete payload.auditLogs;
const res = db.importJson(JSON.stringify(payload));
console.log(`نتيجة الاستيراد: success=${res.success} · رسالة=${JSON.stringify(res.message || res.error || '')} · تحذيرات=${JSON.stringify(res.warnings || [])} · جداول غايبة=${JSON.stringify(res.absentSections || [])}`);
const after = db.loadAllData();
console.log(`بعد: مرتجعات مندوب=${(after.representativeReturns || []).length} · سجل تدقيق=${(after.auditLogs || []).length}`);
process.exit(0);
