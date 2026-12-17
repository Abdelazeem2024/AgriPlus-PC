/**
 * م11 (شرط الرابعة ١) — حذف العميل: الرسالة بتسمّي العدد، زي حذف الصنف.
 *
 * نفس تيست الصنف (`tip30-m11-referenced-delete`) بس ببيانات عميل، وعلى الرسالة اللي المستخدم
 * بيشوفها فعلاً (AppContext)، مش على حارس القاعدة.
 *
 * قبل الإصلاح: «لا يمكن حذف هذا العميل لوجود فواتير أو تحصيلات أو مرتجعات مرتبطة به» — النوع بلا عدد،
 * والمحل مش عارف هو مربوط بفاتورة واحدة ولا بعشرين.
 *
 * بعد الإصلاح: «لا يمكن حذف هذا العميل: مستخدم في ١ فاتورة و٢ تحصيل و١ مرتجع».
 * والصفر بيتقال صريح، والجدول اللي مش محمّل بيتقال عنه «مش قادر أعدّ» مش صفر.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
const results = [];
async function check(name, fn) {
  try { await fn(); passed += 1; results.push('  ✓ ' + name); }
  catch (e) { failed += 1; results.push('  ✗ ' + name + ' — ' + (e && e.message ? e.message : e)); }
}

const DAY = '2026-12-09';
const customer = (id, name) => ({
  id, name, phone: '', address: '', region: '', notes: '', status: 'active',
  openingBalance: 0, createdAt: DAY, updatedAt: DAY
});
const line = (productId) => ({ productId, productName: productId, quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 });
const invoice = (id, customerId) => ({
  id, number: `INV-${id}`, customerId, customerName: 'عميل تجريبي', items: [line('p1')],
  subtotal: 150, discount: 0, total: 150, notes: '', date: DAY, createdAt: DAY, updatedAt: DAY
});
const collection = (id, customerId) => ({
  id, customerId, customerName: 'عميل تجريبي', amount: 100, date: DAY, notes: '', createdAt: DAY
});
const returnRow = (id, customerId) => ({
  id, invoiceId: '', customerId, customerName: 'عميل تجريبي', items: [line('p1')],
  total: 150, totalCost: 100, date: DAY, notes: '', createdAt: DAY
});

const baseData = (over = {}) => ({
  customers: [customer('c1', 'عميل له حركات'), customer('c2', 'عميل جديد')],
  representatives: [], products: [], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY,
  ...over
});

const refCase = async (label, build, expectParts) => {
  const h = await mountAppProvider({ initialData: build(baseData()) });
  const result = await h.ctx().deleteCustomer('c1');
  await h.settle(60);
  const msg = String(h.alerts[h.alerts.length - 1] || '');
  await check(label + ' — اترفض', () => assert.equal(result, false, 'الحذف عدّى'));
  await check(label + ' — الرسالة سمّت العدد', () => {
    for (const part of expectParts) assert.ok(msg.includes(part), 'الرسالة مافيهاش «' + part + '»: ' + msg);
  });
  await check(label + ' — العميل لسه في القائمة ومفيش حفظ', () => {
    const still = (h.ctx().data.customers || []).some(c => c.id === 'c1');
    assert.equal(still, true, 'العميل اتشال من الحالة');
    assert.equal(h.saveCalls.length, 0, 'اتكتب حفظ لحذف اترفض');
  });
};

console.log('\n=== م11: حذف عميل — الرسالة بتسمّي العدد ===\n');

await refCase('١ فاتورة', (b) => ({ ...b, invoices: [invoice('i1', 'c1')] }), ['١ فاتورة']);
await refCase('٢ تحصيل', (b) => ({ ...b, collections: [collection('co1', 'c1'), collection('co2', 'c1')] }), ['٢ تحصيل']);
await refCase('١ مرتجع', (b) => ({ ...b, returns: [returnRow('r1', 'c1')] }), ['١ مرتجع']);
await refCase('الثلاثة مع بعض', (b) => ({
  ...b,
  invoices: [invoice('i1', 'c1')],
  collections: [collection('co1', 'c1'), collection('co2', 'c1')],
  returns: [returnRow('r1', 'c1')]
}), ['١ فاتورة', '٢ تحصيل', '١ مرتجع']);

console.log('\n=== الرسالة ما بتعدّش حركات عميل تاني ===\n');

await check('حركات عميل تاني مش بتتحسب على العميل ده', async () => {
  const h = await mountAppProvider({ initialData: baseData({ invoices: [invoice('i9', 'c2')], collections: [collection('co9', 'c2')] }) });
  const result = await h.ctx().deleteCustomer('c1');
  await h.settle(60);
  assert.equal(result, true, 'الحذف اترفض رغم إن العميل مش مستخدم: ' + String(h.alerts[h.alerts.length - 1] || ''));
});

console.log('\n=== الصفر بيتقال صريح — مش «غير معروف» ===\n');

await check('عميل جديد: التأكيد بيقول «مش مستخدم في أي حاجة»', async () => {
  const h = await mountAppProvider({ initialData: baseData() });
  const result = await h.ctx().deleteCustomer('c2');
  await h.settle(60);
  const confirmMsg = String(h.confirms[h.confirms.length - 1] || '');
  assert.ok(/مش مستخدم في أي فاتورة ولا مرتجع ولا تحصيل/.test(confirmMsg), 'التأكيد مش بيقول صفر: ' + confirmMsg);
  assert.equal(result, true, 'حذف عميل مش مستخدم اترفض');
  assert.ok(h.saveCalls.length > 0, 'مافيش حفظ للحذف المسموح');
});

// قرار main ١٦ ديسمبر: «قيس على قاعدة حقيقية الأول — لو الحالة مش موجودة في التشغيل الحقيقي،
// صلّح الحارس». القياس: على قاعدة حقيقية، `loadAllData` بترجّع الجداول الستة **مصفوفات دايماً**
// (invoices/returns/collections/payments/stockReceipts/representativeReturns)، فحالة «جدول مش
// محمّل» مش موجودة في تشغيل حقيقي — اللي كان بيولّدها هو الهارنس بحقن `undefined`. فالحارس بقى
// بيقيس اللي بيهم: العدّ بيشوف كل الجداول، والحذف بيترفض بالاسم على عميل مشار إليه فعلاً.
await check('قاعدة حقيقية: العدّ بيشوف الجداول الستة كلها (مفيش جدول بيغيب)', async () => {
  const { loadDbModule, basePayload } = await import('./helpers/db-harness.mjs');
  const { db } = loadDbModule({ tag: 'delcount' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const d = db.loadAllData();
  const keys = ['invoices', 'returns', 'collections', 'payments', 'stockReceipts', 'representativeReturns'];
  const missing = keys.filter((k) => !Array.isArray(d[k]));
  assert.deepEqual(missing, [], 'جداول راجعة من القاعدة مش مصفوفات: ' + missing.join(' · '));
});

console.log('\n=== حدود: الحارس اللي في القاعدة ما اتلمسش ===\n');

await check('القاعدة لسه عندها حارسها المستقل للعميل', async () => {
  const fs = await import('node:fs');
  const db = fs.readFileSync('electron/db.cjs', 'utf8');
  assert.ok(/customerReferenceCounts/.test(db), 'حارس القاعدة اختفى');
  assert.ok(/describeReferencedRemoval/.test(db), 'وصف المنع في القاعدة اختفى');
});

await check('مفيش «عرض سعر» في البرنامج — مش بنعدّ حاجة مش موجودة', async () => {
  const fs = await import('node:fs');
  const db = fs.readFileSync('electron/db.cjs', 'utf8');
  const tables = [...db.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z_]+)/g)].map(m => m[1]);
  assert.ok(tables.length > 10, 'مقدرتش أقرا جداول القاعدة');
  assert.ok(!tables.some(t => /quote|quotation|offer/i.test(t)), 'فيه جدول عروض أسعار — البند محتاج مراجعة: ' + tables.join(','));
});

console.log(results.join('\n'));
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
