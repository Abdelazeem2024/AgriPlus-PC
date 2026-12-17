/**
 * ١٥ ديسمبر (قياس المشرف): **حفظ عادي بعد كل دالة كتابة** في `syncStore`/`syncQueue`.
 *
 * القاعدة: أي دالة بتكتب في قاعدة المحل لازم تجدّد الختم، وإلا أول حفظ عادي بعدها يترفض
 * «البيانات اتغيّرت من برّه البرنامج». التجديد المكتوب **بعد** `return` كود ميت — والحارس ده
 * بيمشي دالة دالة ويحفظ بعدها فعلاً، فالكود الميت بيبان.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadDbModule } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const NOW = '2026-12-11T10:00:00.000Z';
const { db: dbMod } = loadDbModule({ tag: 'sync-seal-per-writer' });
const store = require('../electron/sync/syncStore.cjs');
const queue = require('../electron/sync/syncQueue.cjs');

const SEED = () => ({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
  representatives: [], products: [{ id: 'p1', name: 'مبيد', unit: 'كجم', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, createdAt: NOW, updatedAt: NOW }],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: NOW }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: NOW
});

// حفظ عادي (نفس مسار المحل: بلا internal وبلا fullRestore) — ده اللي بيتقاس بعد كل دالة
function plainSave(label) {
  const res = dbMod.saveAllData(dbMod.loadAllData(), {});
  return { ok: !!(res && res.success !== false), err: String((res && res.error) || '').slice(0, 80), label };
}

let pass = 0, fail = 0;
const report = [];

function measure(name, action) {
  // قاعدة نضيفة + ختم نضيف، وتأكيد إن البداية سليمة (حفظ عادي قبل أي كتابة)
  const seeded = dbMod.saveAllData(SEED(), { internal: true, replaceAll: true, fullRestore: true });
  assert.equal(seeded && seeded.success, true, 'البذر فشل');
  dbMod.resignDbSeal(dbMod.initDatabase());
  const baseline = plainSave('قبل');
  if (!baseline.ok) {
    report.push(`${name}: ✗ خط الأساس نفسه مكسور (${baseline.err}) — القياس غير صالح`);
    fail++;
    return;
  }
  const database = dbMod.initDatabase();
  let threw = '';
  try { action(database); } catch (e) { threw = (e && e.message) || String(e); }
  const after = plainSave('بعد');
  const ok = after.ok;
  globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); if (ok) pass++; else fail++;
  report.push(`${name}: ${ok ? '✓ الحفظ نجح' : '✗ الحفظ اترفض'}${threw ? ' (الدالة رمت: ' + threw.slice(0, 40) + ')' : ''}${ok ? '' : ' — ' + after.err}`);
}

function pairOnce(database) {
  const { code } = store.createPairCode(database, NOW);
  return store.pairDevice(database, { code, label: 'موبايل', ip: '192.168.1.50', now: NOW });
}
function enqueueOne(database, deviceId, seq = 1) {
  return queue.enqueueOps(database, { id: deviceId, lastSeq: 0, label: 'موبايل' },
    [{ id: 'op-' + seq, seq, kind: 'invoice.create', at: NOW, payload: { customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150 }], discount: 0, paidAmount: 300, date: '2026-12-10', notes: '' } }], NOW);
}

// ── كل دوال الكتابة الخمسة عشر، واحدة واحدة ──
measure('ensureSyncSchema', (d) => store.ensureSyncSchema(d));
measure('setMeta', (d) => store.setMeta(d, 'probe', '1'));
measure('ensureStockBaseline', (d) => store.ensureStockBaseline(d));
measure('recordStockDeltas', (d) => store.recordStockDeltas(d, []));
measure('createPairCode', (d) => store.createPairCode(d, NOW));
measure('pairDevice', (d) => pairOnce(d));
measure('rememberRejection', (d) => store.rememberRejection(d, 'dev-x', 7, 'op-x', 'local_newer', 'سبب', NOW));
measure('clearRejection', (d) => store.clearRejection(d, 'dev-x', 7));
measure('createTestDevice', (d) => store.createTestDevice(d, { label: 'تجريبي', now: NOW }));
measure('authenticate', (d) => { const p = pairOnce(d); store.authenticate(d, p.token, { ip: '192.168.1.50', now: NOW }); });
measure('revokeDevice', (d) => { const p = pairOnce(d); store.revokeDevice(d, p.deviceId, NOW); });
measure('enqueueOps', (d) => { const p = pairOnce(d); enqueueOne(d, p.deviceId, 1); });
measure('retryFailed', (d) => { const p = pairOnce(d); queue.retryFailed(d, ['op-none']); });
measure('markApplied', (d) => { const p = pairOnce(d); enqueueOne(d, p.deviceId, 1); queue.markApplied(d, ['op-1'], NOW, null); });
measure('reviewConflict', (d) => { const p = pairOnce(d); queue.reviewConflict(d, 'conf-none', 'ملاحظة', NOW); });

console.log(report.join('\n'));
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗ من ١٥ دالة`);
process.exit(fail > 0 ? 3 : 0);
