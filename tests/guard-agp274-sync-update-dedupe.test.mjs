/**
 * AGP-274 (مرتبط بـAGP-002 · PC-003) — نفس وسم منع التكرار على تعديل الصنف وتعديل العميل.
 *
 * المقاس: فلتر التكرار في `syncApplyRef` (AppContext) كان بيدوّر على `syncOpId` في
 * **الفواتير والمرتجعات والتحصيلات بس**. `product.update` و`customer.update` بيمرّوا من نفس
 * الدالة بلا وسم وبلا فحص ⇒ لو الجهاز قفل بين التطبيق و`syncMarkApplied`، العملية تفضل pending
 * وتتطبّق تاني في أول دورة بعد التشغيل، وكل تطبيق بيكتب سطر تدقيق جديد في سجل التغييرات
 * (وفيه الحالة «قبل ← بعد»)، فالسجل يقول إن المحل عدّل الصنف مرتين وهو عدّله مرة.
 *
 * الحارس بيشتغل على نفس الخطاف الموثّق اللي الحارس التاني بيقيسه (`ctx.applyQueuedSyncOps`)
 * وبيدفع نفس العملية مرتين — زي إعادة تشغيل. المطلوب: تطبيق واحد وسطر تدقيق واحد لكل مستند.
 *
 * أحمر قبل الإصلاح (سطرين تدقيق / تطبيقين)، أخضر بعده.
 */
import { mount, seedHistory } from './super/common.mjs';

const m = await mount({ initialData: seedHistory(), tag: 'agp274' });
const ctx = m.ctx();

if (typeof ctx.applyQueuedSyncOps !== 'function') {
  console.error('FAIL: AGP-274 — خطاف تطبيق الطابور (ctx.applyQueuedSyncOps) مش موجود — مش قادر أقيس');
  process.exit(1);
}

const prodOp = {
  opId: 'op-274-prod-1', seq: 1, kind: 'product.update', at: '2026-12-16T08:00:00.000Z',
  payload: { productId: 'p1', fields: { salePrice: 350 } }
};
const custOp = {
  opId: 'op-274-cust-1', seq: 2, kind: 'customer.update', at: '2026-12-16T08:00:01.000Z',
  payload: { customerId: 'c1', fields: { phone: '01099998888' } }
};

// (١) تطبيق أول — زي الدورة العادية
await ctx.applyQueuedSyncOps([prodOp, custOp]);
await m.settle(400);
// (٢) نفس العمليتين تاني — زي ما الجهاز قفل قبل التعليم ورجع يقرا الطابور
await ctx.applyQueuedSyncOps([prodOp, custOp]);
await m.settle(400);

const s = m.saved();
const logs = s.auditLogs || [];
const prodLogs = logs.filter((l) => l && l.entity === 'product' && l.entityId === 'p1');
const custLogs = logs.filter((l) => l && l.entity === 'customer' && l.entityId === 'c1');
const p1 = (s.products || []).find((p) => p.id === 'p1');
const c1 = (s.customers || []).find((c) => c.id === 'c1');

const fail = [];
{ const __agriCond = (!p1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الصنف p1 مش موجود بعد التطبيق');
else { const __agriCond = (Number(p1.salePrice) !== 350); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سعر بيع الصنف ${p1.salePrice} بدل 350`); } }
{ const __agriCond = (!c1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('العميل c1 مش موجود بعد التطبيق');
else { const __agriCond = (String(c1.phone) !== '01099998888'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`تليفون العميل ${c1.phone} بدل 01099998888`); } }
{ const __agriCond = (prodLogs.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سطور تدقيق تعديل الصنف ${prodLogs.length} بدل 1 — العملية اتطبّقت أكتر من مرة (مفيش وسم syncOpId على تعديل الصنف)`); }
{ const __agriCond = (custLogs.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سطور تدقيق تعديل العميل ${custLogs.length} بدل 1 — العملية اتطبّقت أكتر من مرة (مفيش وسم syncOpId على تعديل العميل)`); }
if (fail.length) { console.error('FAIL: AGP-274 — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: AGP-274 — نفس عملية تعديل الصنف ونفس عملية تعديل العميل اتطبّقت مرة واحدة: سطر تدقيق واحد لكل مستند (صنف ${prodLogs.length} · عميل ${custLogs.length}) · سعر البيع 350 · التليفون 01099998888`);
process.exit(0);
