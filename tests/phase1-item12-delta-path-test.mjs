/**
 * المرحلة 1 — البند 12 (إثبات مسار الفروق على الحالات الأربع التي طلبها المراجع)
 *
 * تغيير الحفظ إلى فروق + لقطة كاملة تعلن نفسها يمسّ المسار الذي يمر منه كل حفظ،
 * فتُثبت الحالات الأربع صراحةً:
 *   أ) حفظ لا ينقص منه شيء      ب) حفظ ينقص منه شيء
 *   ج) حفظ بعد استعادة           د) حفظ من نسخة المتصفح بلا IPC
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 12: مسار الفروق على الحالات الأربع ===\n');

const { db } = loadDbModule({ tag: 'item12delta' });
const seed = basePayload();
seed.customers.push({ ...seed.customers[0], id: 'c2', name: 'مزارع ثانٍ' });
seed.products.push({ ...seed.products[0], id: 'p2', name: 'مبيد ثانٍ' });
seed.invoices.push({ ...seed.invoices[0], id: 'i2', number: 'INV-261102-0002' });
db.saveAllData(seed, { replaceAll: true });

await test('أ) حفظ لا ينقص منه شيء: لا حذف ولا رفض ولا إعادة ترقيم', async () => {
  const payload = db.loadAllData();
  payload.customers[0].phone = '01111111111';
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'حفظ كامل فشل: ' + (res.error || ''));
  const after = db.loadAllData();
  assert.equal(after.customers.length, 2, 'عدد العملاء تغيّر في حفظ كامل');
  assert.equal(after.products.length, 2, 'عدد الأصناف تغيّر في حفظ كامل');
  assert.equal(after.invoices.length, 2, 'عدد الفواتير تغيّر في حفظ كامل');
  assert.equal(after.customers.find((c) => c.id === 'c1').phone, '01111111111', 'التعديل لم يُحفظ');
  assert.equal((res.rejected || []).length, 0, 'حفظ سليم رفض صفوفاً: ' + JSON.stringify(res.rejected));
  assert.equal((res.renumbered || []).length, 0, 'حفظ سليم أعاد ترقيم فواتير');
});

await test('ب) حفظ ينقص منه جدول: يُرفض قبل أي كتابة ولا يمسّ القاعدة', async () => {
  const before = db.loadAllData();
  const payload = db.loadAllData();
  delete payload.stockMovements;
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'حفظ ناقص الجداول نجح بدل أن يُرفض');
  assert.match(String(res.error || ''), /stockMovements/, 'الرفض لم يسمِّ الجدول الناقص');
  const after = db.loadAllData();
  assert.equal(after.stockMovements.length, before.stockMovements.length, 'حركات المخزون تغيّرت بعد حفظ مرفوض');
  assert.equal(after.invoices.length, before.invoices.length, 'الفواتير تغيّرت بعد حفظ مرفوض');
});

await test('ج) حفظ بعد استعادة: الاستعادة الجزئية لا تُسقط الغائب والحفظ التالي لا يمسحه', async () => {
  const before = db.loadAllData();
  const json = { customers: before.customers, products: before.products, invoices: before.invoices, settings: before.settings };
  const imported = db.importJson(JSON.stringify(json), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(imported.success, true, 'استيراد/استعادة جزئية فشلت: ' + (imported.error || ''));
  const mid = db.loadAllData();
  assert.equal(mid.stockMovements.length, before.stockMovements.length, 'الاستعادة الجزئية مسحت حركات المخزون');
  assert.ok(mid.auditLogs.length >= before.auditLogs.length, 'الاستعادة الجزئية مسحت سجل التدقيق');

  mid.customers[0].notes = 'بعد الاستعادة';
  const res = db.saveAllData(mid);
  assert.equal(res.success, true, 'الحفظ بعد الاستعادة فشل: ' + (res.error || ''));
  const after = db.loadAllData();
  assert.equal(after.stockMovements.length, before.stockMovements.length, 'الحفظ بعد الاستعادة مسح حركات المخزون');
  assert.equal(after.customers.find((c) => c.id === 'c1').notes, 'بعد الاستعادة', 'تعديل ما بعد الاستعادة لم يُحفظ');
});

await test('د) حفظ من نسخة المتصفح بلا IPC: ينجح ويُبقي البيانات في التخزين المحلي', async () => {
  const bundlePath = await buildAppContextBundle();
  const h = await mountAppProvider({ bundlePath });
  delete h.env.win.electronAPI;
  const before = h.ctx().data.customers.length;
  const pending = h.ctx().addCustomer({ name: 'عميل المتصفح', phone: '', address: '', openingBalance: 0 });
  await h.settle(250);
  const res = await pending;
  assert.notEqual(res, false, 'الحفظ من المتصفح أعلن الفشل رغم عدم وجود IPC');
  assert.equal(h.ctx().data.customers.length, before + 1, 'العميل لم يُضف في نسخة المتصفح');
  const stored = JSON.parse(h.storage.getItem('agri-plus-data') || '{}');
  assert.ok((stored.customers || []).some((c) => c.name === 'عميل المتصفح'), 'الحفظ من المتصفح لم يصل إلى التخزين المحلي');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
