/**
 * تطبيق عملية الموبايل على القرص — **داخل نفس العملية** (تغطية بديلة عن `phase5-sync-apply-path`).
 *
 * السبب: `phase5` كان بيقيس «فشل حفظ ثم إعادة محاولة» جوه عملية node تانية على نفس القاعدة،
 * والأب ماسكها — فحارس الختم بيرفضها **بحق**. في الإنتاج المزامنة شغالة جوه العملية الرئيسية.
 *
 * القياس هنا على المكوّنات الحقيقية اللي بتشتغل جوه البرنامج: `syncQueue` + `db.cjs` — نفس
 * الطابور ونفس الحفظ. الفشل مفتعل عند حدود الحفظ (زي IPC بيرجع فشل)، والإعادة محاولة تانية
 * على نفس الطابور.
 *
 * العيب اللي الحارس ده اتكتب عشانه (مقاس): `syncQueue`/`syncStore` بيكتبوا `sync_ops` في نفس
 * قاعدة المحل **بلا تجديد ختم**، فأول حفظ بعد `markApplied` يترفض «البيانات اتغيّرت من برّه»
 * وتفضل العملية pending للأبد والفاتورة ما توصلش للقرص.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadDbModule } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const NOW = '2026-12-11T10:00:00.000Z';
const OP_ID = 'op-mob-inv-inproc';
const PAYLOAD = {
  customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 3, unitPrice: 150 }],
  discount: 20, paidAmount: 130, date: '2026-12-10', notes: 'من الموبايل'
};

const { db: dbMod } = loadDbModule({ tag: 'sync-inproc' });
const SEED = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
  representatives: [], products: [{ id: 'p1', name: 'مبيد تجريبي', unit: 'كجم', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, createdAt: NOW, updatedAt: NOW }],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: NOW }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  trialStart: NOW
};
const seeded = dbMod.saveAllData(SEED, { internal: true, replaceAll: true, fullRestore: true });
if (seeded && seeded.success === false) throw new Error('تجهيز القاعدة فشل: ' + seeded.error);

// وحدات المزامنة بتجهّز جداولها وقت التحميل (كتابة في القاعدة) — التحميل بعد التجهيز.
const store = require('../electron/sync/syncStore.cjs');
const queue = require('../electron/sync/syncQueue.cjs');

let database = dbMod.initDatabase();
const { code } = store.createPairCode(database);
const paired = store.pairDevice(database, { code, label: 'موبايل المحل', ip: '192.168.1.50', now: NOW });
if (!paired.ok) throw new Error('الربط فشل: ' + paired.reason);
const deviceId = paired.deviceId;

const accepted = queue.enqueueOps(database, { id: deviceId, lastSeq: 0, label: 'موبايل المحل' },
  [{ id: OP_ID, seq: 1, kind: 'invoice.create', at: NOW, payload: PAYLOAD }], NOW);
if (!accepted.accepted.length) throw new Error('العملية اترفضت: ' + JSON.stringify(accepted.rejected));
const mobileNumber = accepted.accepted[0].invoiceNumber;

const opRow = () => database.prepare('SELECT op_id, status, reason FROM sync_ops WHERE op_id = ?').get(OP_ID);
const appliedSeqNow = () => queue.ackFor(database, deviceId).appliedSeq;
const events = [];

/** محاولة تطبيق واحدة: تحوّل العملية لفاتورة وتحفظها (أو تفشل) ثم تعلّمها. */
function applyOnce({ forceSaveFailure = false } = {}) {
  const ops = queue.pendingOps(database);
  if (!ops.length) return { applied: 0 };
  const ids = [];
  for (const op of ops) {
    const p = op.payload || {};
    const data = dbMod.loadAllData();
    const items = (p.items || []).map((it) => ({
      productId: it.productId, productName: it.productName,
      quantity: Number(it.quantity) || 0, unitPrice: Number(it.unitPrice) || 0,
      total: Math.round((Number(it.quantity) || 0) * (Number(it.unitPrice) || 0) * 100) / 100
    }));
    const subtotal = items.reduce((s, i) => s + i.total, 0);
    const discount = Number(p.discount) || 0;
    const total = Math.max(0, subtotal - discount);
    data.invoices = [...(data.invoices || []), {
      id: `inv-${op.opId}`, number: mobileNumber, customerId: p.customerId, customerName: p.customerName,
      items, subtotal, discount, total, date: p.date, notes: p.notes || '', createdAt: NOW, updatedAt: NOW
    }];
    if (forceSaveFailure) {
      events.push('save:fail');
      queue.markApplied(database, [op.opId], NOW, { code: 'apply_failed', message: 'محاكاة فشل حفظ' });
      continue;
    }
    const saved = dbMod.saveAllData(data, {});
    // ١٥ ديسمبر: `saveAllData` بيعيد كتابة ملف القاعدة، فالمقبض القديم بقى على صورة قديمة.
    // المقبض الحيّ هو اللي بيفتحه `initDatabase()` — القراءة على القديم بتوري «pending» كذّاب.
    database = dbMod.initDatabase();
    if (saved && saved.success === false) {
      events.push('save:fail:' + String(saved.error || '').slice(0, 40));
      queue.markApplied(database, [op.opId], NOW, { code: 'apply_failed', message: saved.error });
      continue;
    }
    events.push('save:ok');
    queue.markApplied(database, [op.opId], NOW, null);
    ids.push(op.opId);
  }
  return { applied: ids.length };
}

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

// ١) محاولة أولى بفشل حفظ مفتعل
applyOnce({ forceSaveFailure: true });
test('١) بعد فشل الحفظ: العملية pending ومش applied كذّاب', () => {
  assert.equal(opRow().status, 'pending', 'الحالة: ' + opRow().status);
  assert.equal(appliedSeqNow(), 0, 'appliedSeq اتقدّم رغم فشل الحفظ');
  assert.equal(queue.pendingOps(database).length, 1, 'الطابور ضاع');
});

// ٢) إعادة المحاولة (زي ما البرنامج بيعمل لما الحفظ يرجع)
applyOnce({});

test('٢) بعد الإعادة: الفاتورة على القرص', () => {
  const disk = dbMod.loadAllData().invoices || [];
  assert.ok(disk.some((i) => i && i.number === mobileNumber), 'الفاتورة مش على القرص — ' + JSON.stringify(events));
});

test('٣) والعملية اتعلّمت applied', () => {
  assert.equal(opRow().status, 'applied', 'الحالة: ' + opRow().status + ' · ' + (opRow().reason || ''));
});

test('٤) وappliedSeq اتقدّم والطابور فضل فاضي', () => {
  assert.ok(appliedSeqNow() >= 1, 'appliedSeq = ' + appliedSeqNow());
  assert.equal(queue.pendingOps(database).length, 0, 'الطابور لسه فيه ' + queue.pendingOps(database).length);
});

test('٥) وإعادة المحاولة حصلت فعلاً', () => {
  assert.ok(events.includes('save:fail'), 'مفيش فشل مفتعل: ' + JSON.stringify(events));
  assert.ok(events.includes('save:ok'), 'مفيش حفظ ناجح بعد الإعادة: ' + JSON.stringify(events));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed > 0 ? 1 : 0);
