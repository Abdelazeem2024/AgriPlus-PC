/**
 * **القاعدة:** سجل ترخيص منسوخ على جهاز تاني **ما يقبلش ولا مرة** — القبول بيتحقق من مرساة
 * الجهاز (ملف في مجلد الحالة المشترك على مستوى الجهاز، مش جوه مجلد المستخدم) قبل أي كتابة.
 *
 * حارس سلوكي — PC-005. بيقيس دالة القبول الحقيقية `oldFingerprint.acceptOnce` بمرساة حقيقية
 * على القرص، مش دالة مساعدة:
 *  ١) جهاز جديد (مفيش مرساة) + سجل منسوخ ⇒ مرفوض، والمرساة بتتكتب بالبصمة الحالية.
 *  ٢) المرساة لبصمة جهاز تانية ⇒ مرفوض (النسخ)، والمرساة ما بتتغيّرش.
 *  ٣) نفس الجهاز اللي بصمته اتغيّرت (المرساة = البصمة الحالية = بصمة السجل القديمة) ⇒ مقبول **مرة واحدة**.
 *  ٤) المرساة = البصمة الحالية لكن السجل من جهاز تالت ⇒ مرفوض.
 *  ٥) القبول التاني لنفس السجل ⇒ مرفوض (`already_used`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(process.cwd() + '/package.json');
const oldFingerprint = require(process.cwd() + '/electron/oldFingerprint.cjs');
const anchorMod = require(process.cwd() + '/electron/deviceAnchor.cjs');

const fail = [];
const OTHER_DEVICE_CODE = 'AGRI2-OLD-DEVICE';
// تحقق وهمي: الكود بيتحقق للبصمة القديمة بس (نفس عقد verifyLicenseCode الحقيقي)
const verify = (code, machineId) => (
  code === OTHER_DEVICE_CODE && machineId === 'OLD-FP'
    ? { valid: true, reason: 'code_valid', type: 'permanent', message: 'ترخيص دائم صالح' }
    : { valid: false, reason: 'code_other_device', message: 'هذا الكود مخصص لجهاز آخر.' }
);

function run({ anchor, record, current, code = OTHER_DEVICE_CODE, dir }) {
  const anchorDir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'anchor-'));
  if (anchor) anchorMod.writeAnchor(anchorDir, anchor);
  const before = anchorMod.readAnchor(anchorDir);
  const result = oldFingerprint.acceptOnce({
    verify,
    code,
    record,
    verification: { valid: false, reason: 'code_other_device', message: 'هذا الكود مخصص لجهاز آخر.' },
    anchor: before,
    currentMachineId: current
  });
  // نفس اللي `main.cjs` بيعمله: لو الحكم طلب ربط المرساة بالبصمة الحالية، بتتكتب
  const verdict = result.anchorVerdict || {};
  if (verdict.writeAnchor) anchorMod.writeAnchor(anchorDir, verdict.writeAnchor);
  return { result, anchorDir, anchorAfter: anchorMod.readAnchor(anchorDir) };
}

// (١) جهاز جديد + سجل منسوخ ⇒ مرفوض
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchor-new-'));
  const { result, anchorAfter } = run({ record: { machineId: 'OLD-FP' }, current: 'NEW-FP', dir });
  { const __agriCond = (result.accepted); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('جهاز جديد: السجل المنسوخ اتقبل — لازم يترفض'); }
  { const __agriCond = (result.reason !== 'no_anchor'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`جهاز جديد: السبب ${result.reason} بدل no_anchor`); }
  { const __agriCond = (!anchorAfter || anchorAfter.machineId !== 'NEW-FP'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('جهاز جديد: المرساة ما اتكتبتش بالبصمة الحالية'); }
}

// (٢) المرساة لبصمة جهاز تانية ⇒ مرفوض والمرساة ثابتة
{
  const { result, anchorAfter } = run({ anchor: 'SOME-OTHER-FP', record: { machineId: 'OLD-FP' }, current: 'NEW-FP' });
  { const __agriCond = (result.accepted); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مرساة جهاز تانية: اتقبل — ده بالظبط النسخ اللي لازم يترفض'); }
  // R-137: الحكم بقى «السجل مش من الجهاز المُرسى» قبل مقارنة البصمة الحالية —
  // الرفض والمرساة الثابتة زي ما هما، اسم السبب بس هو اللي اتغيّر.
  { const __agriCond = (result.reason !== 'record_not_from_this_device'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`مرساة جهاز تانية: السبب ${result.reason} بدل record_not_from_this_device`); }
  { const __agriCond = (!anchorAfter || anchorAfter.machineId !== 'SOME-OTHER-FP'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مرساة جهاز تانية: المرساة اتغيّرت (ممنوع)'); }
}

// (٢ب) المرساة والسجل على البصمة القديمة والحالية جديدة (بصمة اتغيّرت على جهاز
// مُرسى أصلاً، R-137) ⇒ مقبول مرة واحدة والمرساة بتتحدّث للحالية
{
  const { result, anchorAfter } = run({ anchor: 'OLD-FP', record: { machineId: 'OLD-FP' }, current: 'NEW-FP' });
  { const __agriCond = (!result.accepted); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بصمة اتغيّرت على جهاز مُرسى: اترفض (${result.reason}) — ده مسار R-137 الحقيقي`); }
  { const __agriCond = (!anchorAfter || anchorAfter.machineId !== 'NEW-FP'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('بصمة اتغيّرت: المرساة ما اتحدّثتش للبصمة الحالية'); }
}

// (٣) نفس الجهاز اللي بصمته اتغيّرت ⇒ مقبول مرة واحدة
{
  const { result } = run({ anchor: 'OLD-FP', record: { machineId: 'OLD-FP' }, current: 'OLD-FP' });
  { const __agriCond = (!result.accepted); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`نفس الجهاز: اترفض (${result.reason}) — ده السلوك اللي المالك طلبه`); }
}

// (٤) المرساة = البصمة الحالية والسجل من جهاز تالت ⇒ مرفوض
{
  const { result } = run({ anchor: 'NEW-FP', record: { machineId: 'OLD-FP' }, current: 'NEW-FP' });
  { const __agriCond = (result.accepted); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('سجل من جهاز تالت: اتقبل — لازم يترفض'); }
  { const __agriCond = (result.reason !== 'record_not_from_this_device'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سجل من جهاز تالت: السبب ${result.reason} بدل record_not_from_this_device`); }
}

// (٥) نفس السجل بعد ما اتقبل مرة ⇒ مرفوض already_used
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchor-used-'));
  const first = run({ anchor: 'OLD-FP', record: { machineId: 'OLD-FP' }, current: 'OLD-FP', dir });
  { const __agriCond = (!first.result.accepted); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('المرة الأولى لنفس الجهاز ما اتقبلتش — القياس مش مضبوط'); }
  const second = run({ anchor: 'OLD-FP', record: { machineId: 'OLD-FP', oldAcceptedAt: new Date().toISOString() }, current: 'OLD-FP', dir });
  { const __agriCond = (second.result.accepted); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('نفس السجل اتقبل مرتين'); }
  { const __agriCond = (second.result.reason !== 'already_used'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`القبول التاني: السبب ${second.result.reason} بدل already_used`); }
}

if (fail.length) { console.error('FAIL: PC-005 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-005 — السجل المنسوخ مرفوض على جهاز جديد (no_anchor) وعلى مرساة جهاز تانية (record_not_from_this_device) · ونفس الجهاز بصمته اتغيّرت مقبول مرة واحدة · والتاني already_used');
process.exit(0);
