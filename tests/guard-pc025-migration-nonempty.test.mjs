/**
 * حارس — PC-025: قاعدة فيها حركة (مرتجع مندوب) مش «فاضية» ⇒ الترحيل المحلي ما يشتغلش عليها.
 *
 * **القاعدة:** الترحيل المحلي للبيانات القديمة بيشتغل بس على قاعدة فاضية تمامًا — أي حركة موجودة (ولو مرتجع مندوب واحد) تمنعه.
 */
import { mount, seedHistory, L } from './super/common.mjs';
const today = L.todayLocalDate();
const realDb = {
  customers: [], products: [], invoices: [], representatives: [], stockReceipts: [], collections: [], openingInventoryDocs: [],
  representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب أ', date: today, amount: 300, items: [], notes: 'مرتجع حقيقي', createdAt: new Date().toISOString() }],
  payments: [], inventoryLayers: [], returns: [], stockMovements: [], openingInventoryAdjustments: [], auditLogs: []
};
const m = await mount({ initialData: realDb, tag: 'g025' });
await m.settle(300);
const oldLocal = seedHistory();
oldLocal.representativeReturns = [{ id: 'rr-old', representativeId: 'r1', representativeName: 'مندوب أ', date: today, amount: 999, items: [], notes: 'نسخة محلية قديمة', createdAt: new Date().toISOString() }];
m.storage.setItem('agri-plus-data', JSON.stringify(oldLocal));
try { await L.loadDataAsync(); } catch (e) { /* تُقاس النتيجة على القرص */ }
await m.settle(300);
const after = m.saved();
const fail = [];
{ const __agriCond = ((after.representativeReturns || []).length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`المرتجعات بقت ${(after.representativeReturns || []).length} — الترحيل المحلي اشتغل على قاعدة فيها حركة`); }
{ const __agriCond = ((after.customers || []).length !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`العملاء بقوا ${(after.customers || []).length} — صفوف النسخة المحلية القديمة دخلت`); }
if (fail.length) { console.error('FAIL: PC-025 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-025 — القاعدة فيها مرتجع واحد، والترحيل المحلي ما اشتغلش');
process.exit(0);
