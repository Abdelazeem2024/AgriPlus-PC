/**
 * ختم القاعدة بعد «مسح كل البيانات» — عيب منتج اتكشف بعد ما التستات بقت تنتظر المسح فعلاً.
 *
 * المقاس قبل الإصلاح: بعد `clearAllDataVerified` ناجح، **أول `saveAllData` بعده كان بيترفض**
 * برسالة «البيانات اتغيّرت من برّه البرنامج (تعديل على ملف القاعدة بأداة تانية)» — لأن المسح
 * بيكتب في القاعدة وما بيجدّدش الختم (`db-seal.json`)، فالحفظ اللي بعده بيقرا الختم القديم.
 * المحل كان هيمسح بياناته وبعدين يقفل عليه الحفظ.
 *
 * الحارس ده بيمنع الرجوع: المسح ⇒ حفظ فاتورة ⇒ لازم ينجح، والختم يبقى مطابق.
 */
import assert from 'node:assert/strict';
import { loadDbModule } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const { db } = loadDbModule({ tag: 'guard-clear-seal' });
const now = new Date().toISOString();
const PWD = 'shop-pass-2026';
const customer = { id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now };
const base = () => ({
  customers: [customer],
  representatives: [], products: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], collections: [],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150, total: 300 }], subtotal: 300, discount: 0, total: 300, date: '2026-12-10', notes: '', createdAt: now, updatedAt: now }],
  returns: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  trialStart: now
});

let clearRes = null;
db.saveAllData(base(), { internal: true, replaceAll: true, fullRestore: true });
db.setProfitPassword('', PWD);

await test('١) المسح نفسه ينجح', async () => {
  clearRes = await db.clearAllDataVerified(PWD);
  assert.equal(clearRes.success, true, 'المسح فشل: ' + JSON.stringify(clearRes.error));
});

await test('٢) أول حفظ بعد المسح ينجح (الختم اتجدد — مش «تعديل خارجي»)', () => {
  const payload = base();
  const res = db.saveAllData(payload);
  assert.equal(res && res.externalModification, undefined, 'الحفظ اتوقف بدعوى تعديل خارجي بعد المسح');
  assert.equal(res.success, true, 'الحفظ بعد المسح فشل: ' + (res.error || res.message || ''));
});

await test('٣) والبيانات اتكتبت فعلاً بعد المسح', () => {
  const live = db.loadAllData();
  assert.equal((live.customers || []).length, 1, 'العميل ما اتكتبش بعد المسح');
  assert.equal((live.invoices || []).length, 1, 'الفاتورة ما اتكتبتش بعد المسح');
});

await test('٤) والقراءة بعد الحفظ ما بتقولش «اتغيّرت من برّه»', () => {
  assert.equal(!!db.loadAllData().externalModification, false, 'القاعدة بتقول تعديل خارجي بعد مسح + حفظ شرعيين');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed > 0 ? 1 : 0);
