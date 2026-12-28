/**
 * مسار التطبيق الكامل لربط الموبايل — حارس سلوكي على الشاشة الحقيقية والقاعدة الحقيقية.
 *
 * المسار: sync_ops (عملية MOB) ⇒ الهوك اللي بيسحب الطابور ⇒ addInvoice ⇒ الحفظ ⇒ تعليم applied.
 * المكوّنات حقيقية: SQLite عبر db.cjs · الطابور عبر syncQueue.cjs · المخزن/الشاشة عبر AppProvider.
 * المستبدل حدود IPC بس: `dbSave` و`dbLoad`، و`syncPendingOps`/`syncMarkApplied` بينادوا الطابور الحقيقي.
 *
 * البنود المقيسة:
 *  ١) العملية اتسجّلت في sync_ops برقم فاتورة موبايل
 *  ٢) addInvoice وصلت القيم الصح (كمية · سعر · خصم · تاريخ · مسدد)
 *  ٣) الحفظ حصل فعلًا والفاتورة جوه الحمولة
 *  ٤) العملية اتعلّمت applied بعد نجاح الحفظ
 *  ٥) appliedSeq اتحرّك بعد الحفظ، مش قبله
 *  ٦) لو الحفظ فشل: العملية تفضل pending، وappliedSeq ما يتحركش، ومفيش «تم» كذّاب
 *
 * تشغيل من جذر الشجرة: node tests/phase5-sync-apply-path.test.mjs
 */
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mountApp } from './helpers/appcontext-harness.mjs';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const store = require('../electron/sync/syncStore.cjs');
const queue = require('../electron/sync/syncQueue.cjs');

const NOW = '2026-12-11T10:00:00.000Z';
const OP_ID = 'op-mob-inv-1';
const PAYLOAD = {
  customerId: 'c1',
  customerName: 'مزارع تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 3, unitPrice: 150 }],
  discount: 20,
  paidAmount: 130,
  date: '2026-12-10',
  notes: 'من الموبايل'
};

function seed(tag) {
  const { db: dbMod } = loadDbModule({ tag });
  const database = dbMod.initDatabase();
  const saved = dbMod.saveAllData(basePayload(), {});
  if (saved && saved.success === false) throw new Error('تجهيز القاعدة فشل: ' + saved.error);
  const { code } = store.createPairCode(database);
  const paired = store.pairDevice(database, { code, label: 'موبايل المحل', ip: '192.168.1.50', now: NOW });
  if (!paired.ok) throw new Error('الربط فشل: ' + paired.reason);
  return { dbMod, database, deviceId: paired.deviceId };
}

function enqueueInvoice(database, deviceId) {
  const op = { id: OP_ID, seq: 1, kind: 'invoice.create', at: NOW, payload: PAYLOAD };
  const res = queue.enqueueOps(database, { id: deviceId, lastSeq: 0, label: 'موبايل المحل' }, [op], NOW);
  if (!res.accepted.length) throw new Error('العملية اترفضت عند الاستلام: ' + JSON.stringify(res.rejected));
  return { ops: queue.pendingOps(database), mobileNumber: res.accepted[0].invoiceNumber };
}

const opRow = (database) => database.prepare('SELECT op_id, status, reason FROM sync_ops WHERE op_id = ?').get(OP_ID);
const appliedSeqNow = (database, deviceId) => queue.ackFor(database, deviceId).appliedSeq;

async function phaseOk() {
  const { dbMod, database, deviceId } = seed('sync-guard-ok');
  const { mobileNumber } = enqueueInvoice(database, deviceId);
  const events = [];
  const saves = [];
  let appliedSeqDuringSave = null;
  let markAppliedArgs = null;

  const ctx = await mountApp({
    data: dbMod.loadAllData(),
    electronAPI: {
      dbSave: async (payload, options) => {
        events.push('save:start');
        appliedSeqDuringSave = appliedSeqNow(database, deviceId);
        const out = dbMod.saveAllData(payload, options || {});
        saves.push({ payload, out });
        events.push('save:end:' + (out && out.success === false ? 'fail' : 'ok'));
        return out;
      },
      syncPendingOps: async () => { events.push('pendingOps'); return { ops: queue.pendingOps(database) }; },
      syncMarkApplied: async (ids, failure) => {
        markAppliedArgs = { ids, failure: failure || null };
        events.push('markApplied');
        return queue.markApplied(database, ids, NOW, failure || null);
      },
      onSyncEvent: () => () => {}
    }
  });
  await ctx.flush(600);
  const app = ctx.app();
  const invoice = ((app && app.data && app.data.invoices) || []).find((i) => i && i.number === mobileNumber) || null;
  const savedInvoices = saves.length ? (saves[0].payload.invoices || saves[0].payload.__delta?.tables?.invoices?.upsert || []) : [];
  const out = {
    mobileNumber,
    invoice: invoice && {
      quantity: invoice.items[0].quantity, unitPrice: invoice.items[0].unitPrice, lineTotal: invoice.items[0].total,
      subtotal: invoice.subtotal, discount: invoice.discount, total: invoice.total,
      date: invoice.date, customerId: invoice.customerId, number: invoice.number
    },
    paidCollection: (((app && app.data && app.data.collections) || [])
      .filter((c) => c && c.invoiceId === (invoice && invoice.id)))
      .reduce((sum, c) => sum + (Number(c.amount) || 0), 0),
    saves: saves.length,
    saveOk: !!(saves[0] && saves[0].out && saves[0].out.success !== false),
    invoiceInPayload: savedInvoices.some((i) => i && i.number === mobileNumber),
    markAppliedArgs,
    row: opRow(database),
    appliedSeqDuringSave,
    appliedSeqAfter: appliedSeqNow(database, deviceId),
    saveNotice: app && app.saveNotice
  };
  await ctx.unmount();
  return out;
}

async function phaseFail(recover = false) {
  const { dbMod, database, deviceId } = seed(recover ? 'sync-guard-recover' : 'sync-guard-fail');
  const { mobileNumber } = enqueueInvoice(database, deviceId);
  const events = [];
  let diskBroken = true;
  let syncCb = null;
  const ctx = await mountApp({
    data: dbMod.loadAllData(),
    electronAPI: {
      dbSave: async (payload, options) => {
        if (diskBroken) { events.push('save:fail'); return { success: false, error: 'تعذّر الكتابة على القرص (محاكاة)' }; }
        events.push('save:retry');
        return dbMod.saveAllData(payload, options || {});
      },
      syncPendingOps: async () => { events.push('pendingOps'); return { ops: queue.pendingOps(database) }; },
      syncMarkApplied: async (ids, failure) => {
        events.push('markApplied');
        return queue.markApplied(database, ids, NOW, failure || null);
      },
      onSyncEvent: (cb) => { syncCb = cb; return () => {}; }
    }
  });
  await ctx.flush(600);
  let afterRecovery = null;
  if (recover) {
    diskBroken = false;
    if (syncCb) syncCb({ kind: 'ops-pending' });
    await ctx.flush(700);
    const diskAfter = dbMod.loadAllData().invoices || [];
    afterRecovery = {
      row: opRow(database),
      pendingLeft: queue.pendingOps(database).length,
      appliedSeq: appliedSeqNow(database, deviceId),
      invoiceSaved: diskAfter.some((i) => i && i.number === mobileNumber),
      events: events.slice()
    };
  }
  const app = ctx.app();
  const disk = dbMod.loadAllData().invoices || [];
  const out = {
    afterRecovery,
    mobileNumber,
    row: opRow(database),
    pendingLeft: queue.pendingOps(database).length,
    appliedSeq: appliedSeqNow(database, deviceId),
    invoicesOnDisk: disk.length,
    invoiceSaved: disk.some((i) => i && i.number === mobileNumber),
    saveNotice: app && app.saveNotice,
    events
  };
  await ctx.unmount();
  return out;
}

// ── التشغيل ────────────────────────────────────────────────────────────
if (process.argv[2] === 'fail') {
  console.log(JSON.stringify(await phaseFail(false)));
  process.exit(0);
}
if (process.argv[2] === 'recover') {
  console.log(JSON.stringify(await phaseFail(true)));
  process.exit(0);
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const ok = await phaseOk();
console.log('المسار الناجح:', JSON.stringify(ok));

test('١) العملية اتسجّلت في الطابور برقم فاتورة موبايل', () => {
  assert.ok(ok.mobileNumber, 'مفيش رقم فاتورة موبايل');
  assert.match(String(ok.mobileNumber), /^MOB-/, 'رقم الموبايل مش بالصيغة: ' + ok.mobileNumber);
});

test('٢) addInvoice وصلت القيم الصح', () => {
  assert.ok(ok.invoice, 'الفاتورة مش موجودة في المخزن بعد السحب');
  assert.equal(ok.invoice.quantity, 3, 'الكمية');
  assert.equal(ok.invoice.unitPrice, 150, 'سعر الوحدة');
  assert.equal(ok.invoice.lineTotal, 450, 'إجمالي البند');
  assert.equal(ok.invoice.subtotal, 450, 'الإجمالي قبل الخصم');
  assert.equal(ok.invoice.discount, 20, 'الخصم');
  assert.equal(ok.invoice.total, 430, 'الصافي');
  assert.equal(ok.paidCollection, 130, 'المسدد (تحصيل مربوط بالفاتورة)');
  assert.equal(ok.invoice.date, '2026-12-10', 'التاريخ');
  assert.equal(ok.invoice.customerId, 'c1', 'العميل');
  assert.equal(ok.invoice.number, ok.mobileNumber, 'رقم الفاتورة لازم ياخد رقم الموبايل');
});

test('٣) الحفظ حصل والفاتورة جوه الحمولة', () => {
  assert.ok(ok.saves >= 1, 'مفيش نداء حفظ');
  assert.equal(ok.saveOk, true, 'الحفظ رجّع فشل');
  assert.equal(ok.invoiceInPayload, true, 'الفاتورة مش في الحمولة المحفوظة');
});

test('٤) العملية اتعلّمت applied بعد الحفظ', () => {
  assert.deepEqual(ok.markAppliedArgs && ok.markAppliedArgs.ids, [OP_ID], 'التعليم اتنادى بعملية تانية: ' + JSON.stringify(ok.markAppliedArgs));
  assert.equal(ok.markAppliedArgs.failure, null, 'التعليم اتم بفشل في مسار ناجح');
  assert.equal(ok.row && ok.row.status, 'applied', 'حالة العملية: ' + (ok.row && ok.row.status));
});

test('٥) appliedSeq اتحرّك بعد الحفظ مش قبله', () => {
  assert.equal(ok.appliedSeqDuringSave, 0, 'appliedSeq كان ' + ok.appliedSeqDuringSave + ' وقت الحفظ — يعني الموبايل اتقال له «اتطبقت» قبل الحفظ');
  assert.equal(ok.appliedSeqAfter, 1, 'appliedSeq بعد التعلم: ' + ok.appliedSeqAfter);
});

// المرحلة الثانية في عملية منفصلة: موديول db.cjs بيتكاش، فقاعدة تانية في نفس العملية = قاعدة غلط.
const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'fail'], { encoding: 'utf8', timeout: 240000, cwd: process.cwd() });
const line = (child.stdout || '').trim().split('\n').filter((l) => l.startsWith('{')).pop();
if (!line) {
  console.log('  ✗ ٦) مسار فشل الحفظ: المرحلة التانية ما طلعتش نتيجة');
  console.log('     ', (child.stderr || '').slice(-600));
  failed++;
} else {
  const fail = JSON.parse(line);
  console.log('مسار فشل الحفظ:', JSON.stringify(fail));
  test('٦) لو الحفظ فشل: العملية تفضل pending', () => {
    assert.equal(fail.row && fail.row.status, 'pending', 'حالة العملية بعد فشل الحفظ: ' + (fail.row && fail.row.status) + ' (المطلوب pending)');
    assert.equal(fail.pendingLeft, 1, 'عدد العمليات اللي لسه في الطابور: ' + fail.pendingLeft);
  });
  test('٧) لو الحفظ فشل: appliedSeq ما يتحركش', () => {
    assert.equal(fail.appliedSeq, 0, 'appliedSeq بقى ' + fail.appliedSeq + ' والفاتورة ما اتحفظتش — الموبايل هيشيلها من طابوره');
  });
  test('٨) لو الحفظ فشل: مفيش فاتورة على القرص', () => {
    assert.equal(fail.invoiceSaved, false, 'فاتورة اتحفظت والحفظ رجّع فشل');
  });
  test('٩) لو الحفظ فشل: فيه إشعار على الشاشة', () => {
    assert.ok(fail.saveNotice && String(fail.saveNotice).length > 10, 'مفيش إشعار للمحل: ' + fail.saveNotice);
  });
}

const rec = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'recover'], { encoding: 'utf8', timeout: 240000, cwd: process.cwd() });
const recLine = (rec.stdout || '').trim().split('\n').filter((l) => l.startsWith('{')).pop();
if (!recLine) {
  console.log('  ✗ ١٠) بعد رجوع القرص: المرحلة التالتة ما طلعتش نتيجة');
  console.log('     ', (rec.stderr || '').slice(-600));
  failed++;
} else {
  const rr = JSON.parse(recLine);
  const a = rr.afterRecovery || {};
  console.log('بعد رجوع القرص:', JSON.stringify(rr));
  test('١٠) بعد رجوع القرص: العملية اتطبقت لوحدها', () => {
    assert.equal(a.row && a.row.status, 'applied', 'حالة العملية بعد رجوع القرص: ' + (a.row && a.row.status));
    assert.equal(a.invoiceSaved, true, 'الفاتورة ما اتحفظتش بعد رجوع القرص');
  });
  test('١١) بعد رجوع القرص: appliedSeq اتحرك مرة واحدة', () => {
    assert.equal(a.appliedSeq, 1, 'appliedSeq بعد رجوع القرص: ' + a.appliedSeq);
    assert.equal(a.pendingLeft, 0, 'لسه فيه ' + a.pendingLeft + ' عملية pending');
  });
}

console.log('\n' + (failed === 0 ? 'أخضر' : 'أحمر') + ': ' + passed + ' ناجح / ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
