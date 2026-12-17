/**
 * **القاعدة:** وسم عملية المزامنة (`syncOpId`) بيعيش **على القرص** مع المستند. بعد إعادة التشغيل،
 * نفس العملية اللي لسه في الطابور بتتجاهل — مش تتطبق تاني.
 *
 * حارس سلوكي — PC-003ب: التكرار بعد إعادة الفتح.
 * السيناريو: تحصيل ٢٠٠ بنفس الـopId · حفظ في SQLite · «إعادة تشغيل» (قراءة القاعدة من جديد
 * وتحميلها في متجر جديد) · نفس العملية تاني ⇒ **تحصيل واحد ٢٠٠** مش ٢٠٠+٢٠٠.
 * وفاتورة ٢ وحدة بنفس الـopId · نفس الدورة ⇒ **فاتورة واحدة** والمخزون نقص ٢ مرة واحدة.
 */
import { mount, seedHistory } from './super/common.mjs';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

const fail = [];
const m = await mount({ initialData: seedHistory(), tag: 'g003b' });
const ctx = m.ctx();
if (typeof ctx.applyQueuedSyncOps !== 'function') {
  console.error('FAIL: PC-003ب — خطاف تطبيق الطابور مش موجود');
  process.exit(1);
}

const colOp = {
  opId: 'op-persist-0001', seq: 1, kind: 'collection.create', at: '2026-12-14T10:00:00.000Z',
  payload: { customerId: 'c1', customerName: 'مزارع أ', amount: 200, date: '2026-12-14' }
};
const invOp = {
  opId: 'op-persist-0002', seq: 2, kind: 'invoice.create', at: '2026-12-14T11:00:00.000Z',
  payload: { customerId: 'c2', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150 }], paidAmount: 0, discount: 0, date: '2026-12-14' }
};

await ctx.applyQueuedSyncOps([colOp]);
await m.settle(400);
await ctx.applyQueuedSyncOps([invOp]);
await m.settle(500);

// (١) الحفظ على القرص ثم قراءة العمود الخام — الوسم لازم يكون في القاعدة نفسها
await m.db.saveAllData(m.saved(), { internal: true });
await m.settle(300);
const dbPath = m.db.getDbPath();
const raw = new DatabaseSync(dbPath);
let colRow = [];
let invRow = [];
try {
  colRow = raw.prepare('SELECT sync_op_id FROM collections').all();
  invRow = raw.prepare('SELECT sync_op_id FROM invoices').all();
} catch (e) {
  globalThis.__agriCheck?.(0, 1); fail.push('عمود sync_op_id مش موجود في القاعدة أصلاً: ' + String(e.message || e).slice(0, 80));
} finally { raw.close(); }
if (!colRow.some((r) => String(r.sync_op_id || '') === 'op-persist-0001')) {
  globalThis.__agriCheck?.(0, 1); fail.push(`عمود collections.sync_op_id مش فيه الوسم على القرص: ${JSON.stringify(colRow)}`);
}
if (!invRow.some((r) => String(r.sync_op_id || '') === 'op-persist-0002')) {
  globalThis.__agriCheck?.(0, 1); fail.push(`عمود invoices.sync_op_id مش فيه الوسم على القرص: ${JSON.stringify(invRow)}`);
}

// (٢) «إعادة تشغيل»: قراءة القاعدة من جديد وتحميلها في متجر جديد، ثم نفس العمليتين
const reloaded = m.db.loadAllData();
const persistedCols = (reloaded.collections || []).filter((c) => String(c.syncOpId || '') === 'op-persist-0001');
const persistedInvs = (reloaded.invoices || []).filter((i) => String(i.syncOpId || '') === 'op-persist-0002');
{ const __agriCond = (persistedCols.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الوسم مش راجع مع التحصيل بعد القراءة (${persistedCols.length})`); }
{ const __agriCond = (persistedInvs.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الوسم مش راجع مع الفاتورة بعد القراءة (${persistedInvs.length})`); }

const m2 = await mount({ initialData: reloaded, tag: 'g003b-restart' });
const ctx2 = m2.ctx();
await ctx2.applyQueuedSyncOps([colOp, invOp]);
await m2.settle(600);
const s2 = m2.saved();
const cols = (s2.collections || []).filter((c) => c.customerId === 'c1');
const colTotal = cols.reduce((a, c) => a + Number(c.amount || 0), 0);
const invs = (s2.invoices || []).filter((i) => String(i.customerId || '') === 'c2');
const stock = Number((s2.products || []).find((p) => p.id === 'p1')?.currentStock);
const stockBefore = Number((reloaded.products || []).find((p) => p.id === 'p1')?.currentStock);

{ const __agriCond = (cols.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بعد إعادة التشغيل: التحصيلات ${cols.length} بدل 1 (العملية اتطبّقت تاني)`); }
{ const __agriCond = (colTotal !== 200); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بعد إعادة التشغيل: إجمالي التحصيل ${colTotal} بدل 200`); }
{ const __agriCond = (invs.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بعد إعادة التشغيل: الفواتير ${invs.length} بدل 1`); }
{ const __agriCond = (stockBefore - stock !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بعد إعادة التشغيل: المخزون نقص ${stockBefore - stock} بدل 0 (خصم مضاعف)`); }

if (fail.length) { console.error('FAIL: PC-003ب — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: PC-003ب — الوسم محفوظ على القرص (collections + invoices) وبعد إعادة التشغيل: تحصيل واحد 200 · فاتورة واحدة · المخزون زي ما هو (${stock})`);
process.exit(0);
