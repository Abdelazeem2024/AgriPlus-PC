/**
 *
 * **القاعدة:** عملية مزامنة بلا أساس (baseUpdatedAt) وأقدم من تعديل الكمبيوتر ما تطبّقش صامتة — تترفض أو تتسجل تعارض.
 * حارس سلوكي — PC-035: عملية مزامنة بلا baseUpdatedAt ما تحسمش صامتة لصالح الموبايل.
 * صف اتعدّل على الكمبيوتر الساعة 12:00، وعملية الموبايل أقدم (10:00) بلا أساس:
 * لازم تترفض أو تتسجل تعارض — مش تطبّق الحقل بصمت.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const q = require(process.cwd() + '/electron/sync/syncQueue.cjs');
const row = { id:'c1', name:'اسم المتجر (معدّل على الكمبيوتر)', phone:'', address:'', region:'', notes:'', updated_at:'2026-12-14T12:00:00.000Z' };
const op = { ok:true, entity:'customer', row, payload:{ id:'c1', fields:{ name:'اسم من الموبايل' }, baseUpdatedAt: null } };
const fail = [];

// (١) الموبايل **أقدم** (١٠:٠٠) بلا أساس: ما يتطبّقش ويتسجّل تعارض
{
  const res = q.resolveUpdates({}, op, 'phone', '2026-12-14T10:00:00.000Z', '2026-12-14T13:00:00.000Z');
  const applied = res.applied || {};
  const conflicts = (res.conflicts || []).length;
  { const __agriCond = (applied.name === 'اسم من الموبايل'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(١) عملية أقدم بلا baseUpdatedAt دهست تعديل الكمبيوتر بصمت'); }
  { const __agriCond = (conflicts === 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(١) مفيش تعارض مسجّل'); }
}

// (٢) الموبايل **أحدث بالساعة** (١٣:٠٠) بلا أساس — دي الحالة اللي الحارس القديم ما كانش بيقيسها
// (كان بيقيس الأقدم بس، فكان أخضر وPC-035 مفتوح). الساعة مش أساس: ما يتطبّقش ويتسجّل تعارض.
{
  const res = q.resolveUpdates({}, op, 'phone', '2026-12-14T13:00:00.000Z', '2026-12-14T13:05:00.000Z');
  const applied = res.applied || {};
  const conflicts = res.conflicts || [];
  { const __agriCond = (applied.name === 'اسم من الموبايل'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(٢) «الساعة تحكم»: عملية أحدث بلا أساس طبّقت صامتة'); }
  { const __agriCond = (conflicts.length === 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(٢) مفيش تعارض مسجّل للحالة الأحدث'); }
  if (conflicts.length && String(conflicts[0].localValue) !== 'اسم المتجر (معدّل على الكمبيوتر)') {
    globalThis.__agriCheck?.(0, 1); fail.push('(٢) التعارض مش حامل القيمة المحلية للمراجعة');
  }
}

// (٣) **بأساس** والموبايل أحدث: يتطبّق (القاعدة المكتوبة: أساس موجود ⇒ الأحدث يفوز)
{
  const opBase = { ...op, payload: { ...op.payload, baseUpdatedAt: '2026-12-14T11:00:00.000Z' } };
  const res = q.resolveUpdates({}, opBase, 'phone', '2026-12-14T13:00:00.000Z', '2026-12-14T13:05:00.000Z');
  { const __agriCond = ((res.applied || {}).name !== 'اسم من الموبايل'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(٣) بأساس والموبايل أحدث: المفروض يتطبّق'); }
}

if (fail.length) { console.error('FAIL: PC-035 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-035 — بلا أساس: لا أقدم ولا أحدث بيتطبّق صامت (تعارض مسجّل) · بأساس: الأحدث يفوز');
process.exit(0);
