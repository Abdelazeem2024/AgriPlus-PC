import assert from 'node:assert/strict';
/** PC-004 (مقاس ١٤ ديسمبر): هل مسار «البصمة القديمة» شغال؟ ده اللي الترحيل هيقوم عليه. */
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot();
const { acceptOnce } = b.load('oldFingerprint.cjs');
const code = 'AGRI2.payload.sig';
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const verify = (c, machineId) => (c === code && machineId === 'OLD-FP-1')
  ? { valid: true, reason: 'code_valid', type: 'permanent' }
  : { valid: false, reason: 'code_other_device' };
const record = { machineId: 'OLD-FP-1', licenseCode: code };
// PC-005 (قرار ١٤ ديسمبر): `acceptOnce` بقى بيمرّ على `anchorDecision` قبل أي قبول، وبيطلب
// البصمة الحالية ومرساة الجهاز. التست كان بيبعته بلا `currentMachineId` ⇒ «no_current_fingerprint»
// في كل الفحوصات. ده تحديث للتست على السلوك الحالي، مش إصلاح منتج.
const anchor = { machineId: 'OLD-FP-1' };
const CURRENT = 'OLD-FP-1';
const other = { valid: false, reason: 'code_other_device' };
const r1 = acceptOnce({ verification: other, record, code, verify, currentMachineId: CURRENT, anchor });
console.log(`  بعد تغيير البصمة: ${JSON.stringify({ accepted: r1.accepted, reason: r1.reason, old: r1.oldMachineId })}`);
eq('١) البصمة القديمة بتتقبل مرة واحدة', { accepted: r1.accepted, reason: r1.reason }, { accepted: true, reason: 'accepted' });
eq('٢) التحقق تم فعلاً على البصمة القديمة', r1.verification && r1.verification.valid, true);
eq('٣) المرة التانية already_used', (() => { const r = acceptOnce({ verification: other, record: { ...record, oldAcceptedAt: '2026-12-14T00:00:00Z' }, code, verify, currentMachineId: CURRENT, anchor }); return { accepted: r.accepted, reason: r.reason }; })(), { accepted: false, reason: 'already_used' });
// سجل بلا بصمة: المرساة بترفضه قبل فحص البصمة القديمة (سجل مش من الجهاز ده)
eq('٤) سجل بلا بصمة ⇒ record_not_from_this_device', (() => { const r = acceptOnce({ verification: other, record: {}, code, verify, currentMachineId: CURRENT, anchor }); return { accepted: r.accepted, reason: r.reason }; })(), { accepted: false, reason: 'record_not_from_this_device' });
eq('٥) كود منتهي مش بصمة قديمة', (() => { const r = acceptOnce({ verification: { valid: false, reason: 'code_expired' }, record, code, verify, currentMachineId: CURRENT, anchor }); return { accepted: r.accepted, reason: r.reason }; })(), { accepted: false, reason: 'not_other_device' });
eq('٦) كود صالح عادي: ما بيتدخلش', (() => { const r = acceptOnce({ verification: { valid: true, reason: 'code_valid' }, record, code, verify, currentMachineId: CURRENT, anchor }); return { accepted: r.accepted, reason: r.reason }; })(), { accepted: false, reason: 'not_needed' });
// سجل منسوخ من جهاز تاني: المرساة بترفضه (PC-005) قبل ما البصمة القديمة تتفحص
eq('٧) سجل من جهاز تاني ⇒ record_not_from_this_device', (() => { const r = acceptOnce({ verification: other, record: { machineId: 'OTHER-FP' }, code, verify, currentMachineId: CURRENT, anchor }); return { accepted: r.accepted, reason: r.reason }; })(), { accepted: false, reason: 'record_not_from_this_device' });
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
