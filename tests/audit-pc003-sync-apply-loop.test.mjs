/**
 * **القاعدة:** عملية المزامنة الواحدة تتطبّق **مرة واحدة** — نفس `opId` مرتين ⇒ مستند واحد.
 * وطريق التطبيق اللي بيقيسه الهيكل هو نفسه اللي بيشتغل في البرنامج (نفس `syncApplyRef`).
 *
 * حارس سلوكي — PC-003: تطبيق الطابور من الهيكل عبر الخطاف الموثّق `ctx.applyQueuedSyncOps`.
 * السيناريو (الأرقام من السيناريو): عميل عليه ٥٠٠ · تحصيل ٢٠٠ من الموبايل بنفس الـopId يتطبّق
 * مرتين (دورة، وبعدها دورة تانية بعد «إعادة تشغيل») ⇒ **تحصيل واحد ٢٠٠** والرصيد ٣٠٠.
 * وفاتورة بنفس الـopId مرتين ⇒ فاتورة واحدة والمخزون ينقص مرة واحدة (مش خصم مضاعف).
 */
import { mount, seedHistory, L } from './super/common.mjs';

const m = await mount({ initialData: seedHistory(), tag: 'pc003' });
const ctx = m.ctx();
const fail = [];

if (typeof ctx.applyQueuedSyncOps !== 'function') {
  console.error('FAIL: PC-003 — خطاف تطبيق الطابور (ctx.applyQueuedSyncOps) مش موجود — الهيكل مش قادر يشغّل دورة التطبيق');
  process.exit(1);
}

const op = {
  opId: 'op-dup-0001',
  seq: 1,
  kind: 'collection.create',
  at: '2026-12-14T10:00:00.000Z',
  payload: { customerId: 'c1', customerName: 'مزارع أ', amount: 200, date: '2026-12-14' }
};

// (١) دورة أولى: العملية تتطبّق
const r1 = await ctx.applyQueuedSyncOps([op]);
await m.settle(400);
// (٢) دورة تانية بنفس العملية (زي ما الجهاز قفل قبل syncMarkApplied ورجع يقراها)
const r2 = await ctx.applyQueuedSyncOps([op]);
await m.settle(400);
// (٣) دورة تالتة — إعادة تشغيل: نفس العملية لسه في الطابور
const r3 = await ctx.applyQueuedSyncOps([op]);
await m.settle(400);

const s = m.saved();
const cols = (s.collections || []).filter((c) => c.customerId === 'c1');
const total = cols.reduce((a, c) => a + Number(c.amount || 0), 0);

{ const __agriCond = (!(r1[0] && r1[0].ok)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الدورة الأولى ما طبّقتش العملية (ok=false)'); }
{ const __agriCond = (cols.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`التحصيلات المسجلة ${cols.length} بدل 1 — العملية اتطبّقت أكتر من مرة`); }
{ const __agriCond = (Number(total) !== 200); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`إجمالي التحصيل ${total} بدل 200`); }

const cust = (s.customers || []).find((c) => c.id === 'c1') || {};
const balance = Number(cust.openingBalance || 0) - total;
{ const __agriCond = (balance !== 300); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`رصيد العميل ${balance} بدل 300 (٥٠٠ − ٢٠٠ مرة واحدة)`); }

// (٤) فاتورة من الموبايل بنفس الـopId مرتين ⇒ فاتورة واحدة والمخزون ينقص مرة واحدة
const invOp = {
  opId: 'op-dup-0002', seq: 2, kind: 'invoice.create', at: '2026-12-14T11:00:00.000Z',
  payload: { customerId: 'c2', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 150 }], paidAmount: 0, discount: 0, date: '2026-12-14' }
};
const before = Number((s.products || []).find((p) => p.id === 'p1')?.currentStock);
const ri1 = await ctx.applyQueuedSyncOps([invOp]);
await m.settle(500);
const ri2 = await ctx.applyQueuedSyncOps([invOp]);
await m.settle(500);
const s2 = m.saved();
// العميل c2 ما كانش عليه فواتير — فكل فاتورة عليه هي من العملية دي
const invs = (s2.invoices || []).filter((i) => String(i.customerId || '') === 'c2');
const after = Number((s2.products || []).find((p) => p.id === 'p1')?.currentStock);
{ const __agriCond = (invs.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`فواتير الموبايل المسجلة ${invs.length} بدل 1 (كل الفواتير ${(s2.invoices||[]).length} · نتائج التطبيق ${JSON.stringify(ri1)}/${JSON.stringify(ri2)})`); }
{ const __agriCond = (before - after !== 2); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`المخزون نقص ${before - after} بدل 2 (خصم مرة واحدة لكمية ٢)`); }

if (fail.length) { console.error('FAIL: PC-003 — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: PC-003 — نفس الـopId تلات دورات ⇒ تحصيل واحد 200 · الرصيد 300 · وفاتورة واحدة والمخزون نقص ٢ مرة واحدة`);
process.exit(0);
