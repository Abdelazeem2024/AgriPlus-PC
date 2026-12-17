/**
 * قرار المالك: «العدد مش النوع» على رسالة رفض حذف المندوب.
 *
 * قبل الإصلاح كانت الرسالة تقول «لوجود توريدات أو تحصيلات أو مرتجعات» **بلا أعداد**، وهي القاعدة
 * اللي مطبّقة على الصنف (`AppContext.tsx:934`) والعميل (`:627`) — وعلى المندوب لأ. المحل بيعرف
 * إن فيه حاجة واقفة، مش قد إيه.
 *
 * الحارس بيشغّل المتجر الحقيقي: مندوب عليه ٢ توريد و١ تحصيل ⇒ الرسالة لازم تذكر الرقمين.
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const OLD = '2026-12-01T08:00:00.000Z';
const rep = { id: 'rep1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: OLD, updatedAt: OLD };
const receipt = (id) => ({ id, representativeId: 'rep1', supplierCompany: 'شركة', date: '2026-12-02', items: [], totalCost: 100, paidAmount: 0, createdAt: OLD, updatedAt: OLD });
const payment = (id) => ({ id, representativeId: 'rep1', amount: 50, date: '2026-12-02', notes: '', createdAt: OLD, updatedAt: OLD });

function seed(extra = {}) {
  return {
    customers: [], representatives: [rep], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
    stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'شركة', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: OLD,
    ...extra
  };
}

const bundle = await buildAppContextBundle();

console.log('\n=== رفض حذف المندوب: الأعداد في الرسالة ===\n');

await test('٢ توريد و١ تحصيل ⇒ الرسالة فيها الرقمين', async () => {
  const h = await mountAppProvider({
    bundlePath: bundle, dbSave: async () => ({ success: true }),
    initialData: seed({ stockReceipts: [receipt('r1'), receipt('r2')], payments: [payment('p1')] })
  });
  const ok = await h.ctx().deleteRepresentative('rep1');
  await h.settle(120);
  assert.equal(ok, false, 'الحذف اتنفّذ رغم وجود مستندات');
  const msg = String(h.alerts.at(-1) || '');
  assert.match(msg, /2 توريد/, 'الرسالة مش بتقول عدد التوريدات: ' + msg);
  assert.match(msg, /1 تحصيل/, 'الرسالة مش بتقول عدد التحصيلات: ' + msg);
  assert.doesNotMatch(msg, /توريدات أو تحصيلات أو مرتجعات/, 'الرسالة رجعت للنوع بلا عدد');
});

await test('ضابط: مندوب بلا مستندات بيتحذف عادي', async () => {
  const h = await mountAppProvider({ bundlePath: bundle, dbSave: async () => ({ success: true }), initialData: seed() });
  const ok = await h.ctx().deleteRepresentative('rep1');
  await h.settle(120);
  assert.equal(ok, true, 'الحذف اترفض لمندوب فاضي: ' + (h.alerts.at(-1) || ''));
});

await test('ضابط: مرتجع واحد بس ⇒ الرسالة تقول «1 مرتجع»', async () => {
  const h = await mountAppProvider({
    bundlePath: bundle, dbSave: async () => ({ success: true }),
    initialData: seed({ representativeReturns: [{ id: 'rr1', representativeId: 'rep1', date: '2026-12-02', items: [], total: 10, createdAt: OLD, updatedAt: OLD }] })
  });
  const ok = await h.ctx().deleteRepresentative('rep1');
  await h.settle(120);
  assert.equal(ok, false, 'الحذف اتنفّذ رغم وجود مرتجع');
  assert.match(String(h.alerts.at(-1) || ''), /1 مرتجع/, 'الرسالة مش بتقول عدد المرتجعات');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
