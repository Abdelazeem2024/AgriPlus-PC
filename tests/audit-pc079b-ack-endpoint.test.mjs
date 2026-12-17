/**
 * **القاعدة:** `appliedSeq` = آخر عملية متطبقة **متصلة**، ومصدره القاعدة مش رد طلب واحد.
 * أي عملية مرفوضة (من أي فرع: تحقق · id_conflict · seq_taken · local_newer) بتوقف الإقرار عند
 * الرقم اللي قبلها حتى على `GET /v1/ack` اللي بيتقرأ بعد إعادة تشغيل الموبايل.
 *
 * حارس سلوكي — PC-079ب: مسار `/v1/ack` (بلا قائمة مرفوضات من الطلب)، لكل أنواع الرفض الأربعة.
 * لكل سيناريو: seq1 سليمة · seq2 مرفوضة (بالفرع المطلوب) · seq3 سليمة، والمقبولتين اتطبّقوا.
 *   المتوقع: `ackFor(db, deviceId)` بلا قائمة ⇒ appliedSeq = ١ والمرفوضة seq=2 مسمّاة.
 *   القديم كان بيرجّع ٣ في فروع الحسم (الرفض مكانش بيتخزن).
 */
import { createRequire } from 'node:module';
import { SqliteCompat } from './helpers/db-harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// خطاف الاختبار الموثّق: جهاز بتوكن معروف، وبلا مطابقة IP (AGRI_SYNC_TEST_DEVICE)
process.env.AGRI_SYNC_TEST_DEVICE = '1';

const require = createRequire(process.cwd() + '/package.json');
const store = require(process.cwd() + '/electron/sync/syncStore.cjs');
const q = require(process.cwd() + '/electron/sync/syncQueue.cjs');

const fail = [];

function freshDb(tag) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), tag + '-')), 'sync.db');
  const db = new SqliteCompat(file);
  store.ensureSyncSchema(db);
  db.prepare("INSERT INTO sync_devices (id,label,token_hash,created_at,last_seq,applied_seq) VALUES ('d1','موبايل','h1','2026-12-14T09:00:00.000Z',0,0)").run();
  db.exec('CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, name TEXT, phone TEXT, address TEXT, region TEXT, notes TEXT, updated_at TEXT)');
  db.prepare("INSERT INTO customers (id,name,phone,address,region,notes,updated_at) VALUES ('c1','اسم المتجر','','','','','2026-12-14T12:00:00.000Z')").run();
  db.prepare("INSERT INTO customers (id,name,phone,address,region,notes,updated_at) VALUES ('c2','اسم تاني','','','','','2026-12-14T12:00:00.000Z')").run();
  return { db, file };
}

const collect = (id, amount = 50) => ({ id, seq: 1, kind: 'collection.create', at: '2026-12-14T10:00:00.000Z', payload: { customerId: 'c1', amount } });
const third = { id: 'op-0003', seq: 3, kind: 'collection.create', at: '2026-12-14T10:10:00.000Z', payload: { customerId: 'c1', amount: 70 } };

/** يشغّل السيناريو ويرجّع تقرير الإقرار من مسار /v1/ack بلا قائمة. */
function runScenario(tag, { first, second }) {
  const { db } = freshDb(tag);
  const device = { id: 'd1', label: 'موبايل', lastSeq: 0 };
  const r1 = q.enqueueOps(db, device, [first, second, third], new Date('2026-12-14T13:00:00.000Z'));
  q.markApplied(db, (r1.accepted || []).map((a) => a.id), new Date('2026-12-14T13:01:00.000Z'));
  const ack = q.ackFor(db, 'd1');
  return { r1, ack };
}

// (١) رفض من فرع التحقق: مبلغ صفر
{
  const first = collect('op-0001');
  const second = { id: 'op-0002', seq: 2, kind: 'collection.create', at: '2026-12-14T10:05:00.000Z', payload: { customerId: 'c1', amount: 0 } };
  const { ack } = runScenario('g079b-val', { first, second });
  { const __agriCond = (ack.appliedSeq !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`تحقق (bad_amount): appliedSeq=${ack.appliedSeq} بدل 1`); }
  { const __agriCond = (!(ack.rejectedSeqs || []).some((x) => Number(x.seq) === 2)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('تحقق (bad_amount): seq=2 مش مسمّاة في /v1/ack'); }
}

// (٢) رفض من فرع id_conflict: نفس الـid بمحتوى مختلف
{
  const first = collect('op-0001');
  const dup = { ...collect('op-0001', 999), seq: 2 };
  const { ack } = runScenario('g079b-idc', { first, second: dup });
  { const __agriCond = (ack.appliedSeq !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`id_conflict: appliedSeq=${ack.appliedSeq} بدل 1`); }
  if (!(ack.rejectedSeqs || []).some((x) => Number(x.seq) === 2 && /id_conflict/.test(String(x.reason)))) {
    globalThis.__agriCheck?.(0, 1); fail.push('id_conflict: seq=2 مش مسمّاة بسببها في /v1/ack');
  }
}

// (٣) رفض من فرع seq_taken: رقم تسلسل محجوز لعملية تانية
{
  const first = collect('op-0001');
  const clash = { ...collect('op-0002', 60), seq: 1 };
  const { ack } = runScenario('g079b-seq', { first, second: clash });
  // seq_taken بيحصل على seq=1 (محجوز لعملية تانية) ⇒ الإقرار يقف عند ٠ والرفض يتسمّى
  { const __agriCond = (ack.appliedSeq !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`seq_taken: appliedSeq=${ack.appliedSeq} بدل 0 (الرفض على seq=1)`); }
  const named = (ack.rejectedSeqs || []).some((x) => Number(x.seq) === 1 && /seq_taken/.test(String(x.reason)));
  { const __agriCond = (!named); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('seq_taken: الرفض على seq=1 مش مسمّى في /v1/ack'); }
}

// (٤) رفض من فرع local_newer: الكمبيوتر أحدث
{
  // c2 اتعدّل على الكمبيوتر بعد وقت العملية ⇒ القيمة المحلية أحدث من الموبايل
  const { db } = freshDb('g079b-newer');
  db.prepare("UPDATE customers SET name = 'اسم محدّث على الكمبيوتر', updated_at = '2026-12-14T12:30:00.000Z' WHERE id = 'c2'").run();
  const device = { id: 'd1', label: 'موبايل', lastSeq: 0 };
  const first = collect('op-0001');
  const older = {
    id: 'op-0002', seq: 2, kind: 'customer.update', at: '2026-12-14T09:00:00.000Z',
    payload: { customerId: 'c2', fields: { name: 'اسم قديم من الموبايل' }, baseUpdatedAt: '2026-12-14T08:00:00.000Z' }
  };
  const r1 = q.enqueueOps(db, device, [first, older, third], new Date('2026-12-14T13:00:00.000Z'));
  q.markApplied(db, (r1.accepted || []).map((a) => a.id), new Date('2026-12-14T13:01:00.000Z'));
  const ack = q.ackFor(db, 'd1');
  const gotReject = (r1.rejected || []).some((r) => r.reason === 'local_newer');
  { const __agriCond = (!gotReject); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('local_newer: السيناريو ما ولّدش رفض local_newer (اختبار مش قايس)'); }
  { const __agriCond = (ack.appliedSeq !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`local_newer: appliedSeq=${ack.appliedSeq} بدل 1`); }
  if (!(ack.rejectedSeqs || []).some((x) => Number(x.seq) === 2 && /local_newer/.test(String(x.reason)))) {
    globalThis.__agriCheck?.(0, 1); fail.push('local_newer: seq=2 مش مسمّاة في /v1/ack');
  }
}

// (٥) «إعادة تشغيل»: اتصال جديد على نفس الملف، برضه بلا قائمة، وبعدين تصليح seq=2
{
  const { db, file } = freshDb('g079b-restart');
  const device = { id: 'd1', label: 'موبايل', lastSeq: 0 };
  const first = collect('op-0001');
  const bad = { id: 'op-0002', seq: 2, kind: 'collection.create', at: '2026-12-14T10:05:00.000Z', payload: { customerId: 'c-ghost', amount: 100 } };
  const r1 = q.enqueueOps(db, device, [first, bad, third], new Date('2026-12-14T13:00:00.000Z'));
  q.markApplied(db, (r1.accepted || []).map((a) => a.id), new Date('2026-12-14T13:01:00.000Z'));
  const db2 = new SqliteCompat(file);
  store.ensureSyncSchema(db2);
  const afterRestart = q.ackFor(db2, 'd1');
  { const __agriCond = (afterRestart.appliedSeq !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بعد إعادة التشغيل: appliedSeq=${afterRestart.appliedSeq} بدل 1 — الرفض ضاع`); }
  db2.close();
  const fixed = { ...bad, payload: { customerId: 'c1', amount: 100, date: '2026-12-14' } };
  const r2 = q.enqueueOps(db, { ...device, lastSeq: afterRestart.receivedSeq }, [fixed], new Date('2026-12-14T14:00:00.000Z'));
  q.markApplied(db, (r2.accepted || []).map((a) => a.id), new Date('2026-12-14T14:01:00.000Z'));
  const ack3 = q.ackFor(db, 'd1');
  { const __agriCond = (ack3.appliedSeq !== 3); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بعد تصليح seq=2: appliedSeq=${ack3.appliedSeq} بدل 3`); }
  { const __agriCond = ((ack3.rejectedSeqs || []).length !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الرفض فضل مخزّن بعد التصليح: ${JSON.stringify(ack3.rejectedSeqs)}`); }
}

if (fail.length) { console.error('FAIL: PC-079ب — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-079ب — الأربعة أنواع رفض (تحقق · id_conflict · seq_taken · local_newer) بتوقف /v1/ack قبل المرفوضة وتتسمّى · وبعد التصليح ٣ والرفض بيتشال');
process.exit(0);
