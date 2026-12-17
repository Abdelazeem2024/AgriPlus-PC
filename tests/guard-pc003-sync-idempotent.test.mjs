/**
 *
 * **القاعدة:** نفس العملية (نفس opId) تتطبّق مرة واحدة ⇒ تحصيل واحد بقيمة ٢٠٠ مهما اتكررت.
 * حارس سلوكي — PC-003: عملية مزامنة واحدة ما تتسجلش مرتين لو انقطع البرنامج بين التطبيق والتعليم.
 * بيدفع نفس العملية (نفس opId) للطابور دورتين زي إعادة التشغيل، ولازم النتيجة تكون مستند واحد.
 * لو الإصلاح اتشال (مفيش idempotency على opId)، الحارس بيفشل بمستندين.
 */
import { mount, seedHistory, L } from './super/common.mjs';
const today = L.todayLocalDate();
const op = { opId: 'op-idem-1', kind: 'collection.create', at: new Date().toISOString(),
  payload: { customerId: 'c1', customerName: 'مزارع أ', amount: 200, date: today, notes: 'من الموبايل' } };
globalThis.__syncOps = () => [op];
globalThis.__syncMarks = [];
const m = await mount({ initialData: seedHistory(), tag: 'guard-pc003' });
await m.settle(600);
const afterFirst = (m.saved().collections || []).length;
if (globalThis.__syncFire) globalThis.__syncFire({ kind: 'ops-pending' });
await m.settle(600);
const s = m.saved();
const cols = s.collections || [];
const total = cols.reduce((t, c) => t + Number(c.amount || 0), 0);
const fail = [];
{ const __agriCond = (afterFirst !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الدورة الأولى عملت ${afterFirst} كولكشن بدل 1`); }
{ const __agriCond = (cols.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`نفس العملية اتسجلت ${cols.length} مرة (${JSON.stringify(cols.map(c=>c.amount))}) — مفيش منع تكرار على opId`); }
{ const __agriCond = (Math.abs(total - 200) > 0.004); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`إجمالي التحصيل ${total} بدل 200`); }
if (fail.length) { console.error('FAIL: PC-003 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-003 — نفس العملية اتعرضت مرتين واتسجلت مرة واحدة بقيمة ' + total);
process.exit(0);
