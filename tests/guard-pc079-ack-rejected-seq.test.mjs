/**
 *
 * **القاعدة:** إقرار التسلسل = آخر عملية متطبقة متصلة؛ المرفوضة ما بتتحسبش متطبقة ⇒ appliedSeq = ٠، والتعارض سطر واحد لكل (مستند، حقل، القيمتين).
 * حارس سلوكي — PC-079: إقرار التسلسل ما يتقدّمش فوق عملية **مرفوضة**، والتعارض يتسجل مرة واحدة.
 * لو الإصلاح اتشال: appliedSeq بيرجع 1 فوق seq=1 المرفوضة، وسطور التعارض بتتكرر مع كل محاولة.
 */
import { createRequire } from 'node:module';
import { SqliteCompat } from '../tests/helpers/db-harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(process.cwd() + '/package.json');
const store = require(process.cwd() + '/electron/sync/syncStore.cjs');
const q = require(process.cwd() + '/electron/sync/syncQueue.cjs');
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'g079-')), 'sync.db');
const db = new SqliteCompat(file);
store.ensureSyncSchema(db);
db.prepare("INSERT INTO sync_devices (id,label,token_hash,created_at,last_seq,applied_seq) VALUES ('d1','موبايل','h1','2026-12-14T09:00:00.000Z',0,0)").run();
db.exec("CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, name TEXT, phone TEXT, address TEXT, region TEXT, notes TEXT, updated_at TEXT)");
db.prepare("INSERT INTO customers (id,name,phone,address,region,notes,updated_at) VALUES ('c1','اسم المتجر','','','','','2026-12-14T12:00:00.000Z')").run();
const device = { id: 'd1', label: 'موبايل', lastSeq: 0 };
const op1 = { id: 'op-0001', seq: 1, kind: 'customer.update', at: '2026-12-14T10:00:00.000Z', payload: { customerId: 'c1', fields: { name: 'اسم من الموبايل' }, baseUpdatedAt: null } };
const op2 = { id: 'op-0002', seq: 2, kind: 'collection.create', at: '2026-12-14T11:00:00.000Z', payload: { customerId: 'c1', amount: 100, date: '2026-12-14' } };
const r1 = q.enqueueOps(db, device, [op1, op2], new Date('2026-12-14T13:00:00.000Z'));
q.enqueueOps(db, { ...device, lastSeq: r1.receivedSeq }, [op1], new Date('2026-12-14T13:00:00.000Z'));
q.enqueueOps(db, { ...device, lastSeq: r1.receivedSeq }, [op1], new Date('2026-12-14T13:00:00.000Z'));
const conflicts = db.prepare('SELECT id, entity_id, field FROM sync_conflicts').all();
const fail = [];
{ const __agriCond = (r1.appliedSeq !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`appliedSeq=${r1.appliedSeq} رغم إن seq=1 اترفضت (المفروض 0)`); }
const rejSeqs = (r1.rejectedSeqs || []).map(x => Number(x && x.seq ? x.seq : x));
{ const __agriCond = (!Array.isArray(r1.rejectedSeqs) || !rejSeqs.includes(1)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش rejectedSeqs بالاسم لـseq=1'); }
{ const __agriCond = (conflicts.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سطور التعارض ${conflicts.length} لمستند/حقل واحد (المفروض 1)`); }
if (fail.length) { console.error('FAIL: PC-079 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-079 — appliedSeq=0 فوق المرفوضة، rejectedSeqs=[1]، وتعارض واحد');
process.exit(0);
