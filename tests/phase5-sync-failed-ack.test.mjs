/**
 * حد الـ٥ محاولات: هل العملية الفاشلة بتحبس إقرار الموبايل، وهل المحل يقدر يشوفها ويجدّدها؟
 *
 * الخلفية: `syncQueue.markApplied` بقى يخلّي العملية `pending` مع سبب عند الفشل (إصلاح مقيس)،
 * وبعد ٥ محاولات بيحوّلها `failed`. السؤال المقيس هنا: عند اللحظة دي، `appliedSeq` بيتحرك ولا لأ،
 * والعملية الفاشلة يوصلها المحل من الشاشة ولا لأ.
 *
 * تشغيل من جذر الشجرة: node tests/phase5-sync-failed-ack.test.mjs
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { mountApp } from './helpers/appcontext-harness.mjs';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const store = require('../electron/sync/syncStore.cjs');
const queue = require('../electron/sync/syncQueue.cjs');
const NOW = '2026-12-11T10:00:00.000Z';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db: dbMod } = loadDbModule({ tag: 'sync-failed-ack' });
const database = dbMod.initDatabase();
const seeded = dbMod.saveAllData(basePayload(), {});
if (seeded && seeded.success === false) throw new Error('تجهيز القاعدة فشل: ' + seeded.error);
const { code } = store.createPairCode(database);
const paired = store.pairDevice(database, { code, label: 'موبايل المحل', ip: '192.168.1.50', now: NOW });
const OP_ID = 'op-attempts-1';
queue.enqueueOps(database, { id: paired.deviceId, lastSeq: 0 }, [{
  id: OP_ID, seq: 1, kind: 'invoice.create', at: NOW,
  payload: {
    customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150 }],
    discount: 0, paidAmount: 0, date: '2026-12-10'
  }
}], NOW);

let syncCb = null;
const ctx = await mountApp({
  data: dbMod.loadAllData(),
  electronAPI: {
    dbSave: async () => ({ success: false, error: 'تعذّر الكتابة على القرص (محاكاة)' }),
    syncPendingOps: async () => ({ ops: queue.pendingOps(database) }),
    syncMarkApplied: async (ids, failure) => queue.markApplied(database, ids, NOW, failure || null),
    onSyncEvent: (cb) => { syncCb = cb; return () => {}; }
  }
});

const row = () => database.prepare('SELECT status, attempts, reason FROM sync_ops WHERE op_id = ?').get(OP_ID);
const ack = () => queue.ackFor(database, paired.deviceId).appliedSeq;

const steps = [];
await ctx.flush(600);
steps.push({ n: 1, ...row(), appliedSeq: ack() });
for (let i = 2; i <= 6; i++) {
  if (syncCb) syncCb({ kind: 'ops-pending' });
  await ctx.flush(500);
  steps.push({ n: i, ...row(), appliedSeq: ack() });
}
const notice = ctx.app() && ctx.app().saveNotice;
await ctx.unmount();

console.log('المحاولات:', JSON.stringify(steps));
const firstFour = steps.slice(0, 4);
const fifth = steps.find((s) => s.n === 5) || {};
const last = steps[steps.length - 1] || {};

test('١) المحاولات ١..٤: العملية pending وappliedSeq صفر', () => {
  for (const s of firstFour) {
    assert.equal(s.status, 'pending', 'المحاولة ' + s.n + ': الحالة ' + s.status);
    assert.equal(s.appliedSeq, 0, 'المحاولة ' + s.n + ': appliedSeq بقى ' + s.appliedSeq);
    assert.ok(s.attempts >= 1, 'المحاولة ' + s.n + ': عدّاد المحاولات ' + s.attempts);
  }
});

test('٢) المحاولة ٥: appliedSeq ما بيتحركش', () => {
  assert.equal(fifth.appliedSeq, 0, 'المحاولة ٥: appliedSeq بقى ' + fifth.appliedSeq + ' والفاتورة ما اتحفظتش — الموبايل بياخد إقرار كاذب');
});

test('٣) بعد الرفض النهائي: العملية لسه ماسكة الإقرار', () => {
  assert.equal(last.appliedSeq, 0, 'بعد ' + last.attempts + ' محاولات appliedSeq = ' + last.appliedSeq);
});

test('٤) العملية الفاشلة يوصلها المحل من الشاشة (مسار في preload)', () => {
  const preload = fs.readFileSync('electron/preload.cjs', 'utf8');
  assert.match(preload, /syncRetryFailed|syncFailedOps|syncRetry/, 'مفيش أي قناة في preload للعمليات الفاشلة أو إعادة المحاولة');
});

test('٥) إعادة المحاولة من الواجهة موجودة', () => {
  const sync = fs.readFileSync('src/pages/Sync.tsx', 'utf8');
  assert.match(sync, /retry|أعد المحاولة|failed/i, 'شاشة الربط ما فيهاش عرض للفاشل ولا زرار إعادة محاولة');
});

console.log('\n' + (failed === 0 ? 'أخضر' : 'أحمر') + ': ' + passed + ' ناجح / ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
