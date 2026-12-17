/**
 * بند 36 — الكوميت السادس: دليل الترخيص الواحد (حكم المالك 10 ديسمبر 19:49 + 20:51).
 * دالة نقية: licenseStateInput/licenseEvidence/evaluateLicenseState بلا Electron وبلا قاعدة بيانات.
 * يُشغَّل بـ: node tests/item36-i6-evidence-test.mjs
 * ما بيقيسش: الواجهة، ولا مسار القراءة على قاعدة حقيقية (ده في item36-license-row-real).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ls = require('../electron/licenseState.cjs');

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '\n     ', e && e.message ? e.message : e); failed++; }
};

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const HASH = 'h-this-machine';
const record = (o) => ({ machineIdHash: HASH, ...o });
const rowOf = (o) => ({ activated: true, type: 'permanent', expiresAt: null, ...o });
const okIntegrity = { checked: true, ok: true, degraded: false, escalated: false, mismatches: [] };
const V = (reason, extra) => ({ valid: reason === 'code_valid', reason, ...extra });

const run = (storedLicense, verification, opts = {}) => {
  const built = ls.licenseStateInput({
    integrityResult: opts.integrityResult || okIntegrity,
    record: opts.record || record({}),
    machineIdHash: opts.machineIdHash || HASH,
    storedLicense,
    verification,
    now: opts.now || NOW
  });
  const state = ls.evaluateLicenseState({ ...built.input, now: opts.now || NOW });
  return { state, codeStatus: built.codeStatus };
};

console.log('\nس) الصف دليل دفع والكود دليله — أربع سلال');
test('س1) مفعّل + كود تالف (توقيع) → unknown/code_unverified، مش valid، والكتابة مسموحة 7 أيام', () => {
  const r = run(rowOf({ type: 'yearly', expiresAt: '2027-06-01T00:00:00.000Z' }), V('code_unverified'));
  assert.equal(r.state.state, 'unknown', r.state.state);
  assert.ok(r.state.reasons.includes('code_unverified'), JSON.stringify(r.state.reasons));
  assert.equal(r.state.canWrite, true);
  assert.equal(r.codeStatus, 'rejected');
  const later = run(rowOf({}), V('code_unverified'), { record: record({ firstUnknownByReason: { code_unverified: new Date(NOW - 8 * DAY).toISOString() } }) });
  assert.equal(later.state.canWrite, false, 'كود غير متحقق ما صعّدش بعد 7 أيام');
});
test('س2) مفعّل + بلا كود → unknown/code_missing، مش valid', () => {
  const r = run(rowOf({}), V('code_missing'));
  assert.equal(r.state.state, 'unknown');
  assert.ok(r.state.reasons.includes('code_missing'), JSON.stringify(r.state.reasons));
  assert.equal(r.codeStatus, 'absent');
  const later = run(rowOf({}), V('code_missing'), { record: record({ firstUnknownByReason: { code_missing: new Date(NOW - 8 * DAY).toISOString() } }) });
  assert.equal(later.state.canWrite, false, 'code_missing ما صعّدش بعد 7 أيام');
});
test('س3) مفعّل + كود صالح → valid (دائم/بتاريخ)، والكتابة مسموحة', () => {
  const perm = run(rowOf({ type: 'permanent' }), V('code_valid'));
  assert.equal(perm.state.state, 'valid'); assert.equal(perm.state.canWrite, true); assert.equal(perm.codeStatus, 'verified');
  const yearly = run(rowOf({ type: 'yearly', expiresAt: '2027-06-01T00:00:00.000Z' }), V('code_valid'));
  assert.equal(yearly.state.state, 'valid');
});
test('س4) كود منتهي → expired فوراً بلا مهلة ولا 7 أيام', () => {
  const r = run(rowOf({ type: 'yearly', expiresAt: '2025-06-01T00:00:00.000Z' }), V('code_expired'));
  assert.equal(r.state.state, 'expired', r.state.state);
  assert.equal(r.state.canWrite, false);
  assert.equal(r.state.graceDaysLeft, null);
});
test('س5) تثبيت جديد + صف منقول (كود جهاز تاني) → needs_reactivation، والـ14 يوم بتعدّ وبتنتهي', () => {
  const fresh = run(rowOf({ type: 'permanent' }), V('code_other_device'), { record: {}, now: NOW });
  assert.equal(fresh.state.state, 'needs_reactivation', fresh.state.state);
  assert.equal(fresh.state.canWrite, true);
  assert.equal(fresh.state.graceDaysLeft, 14);
  const afterGrace = run(rowOf({ type: 'permanent' }), V('code_other_device'), {
    record: record({ firstDifferedAt: new Date(NOW - 15 * DAY).toISOString() }), now: NOW
  });
  assert.equal(afterGrace.state.state, 'needs_reactivation');
  assert.equal(afterGrace.state.canWrite, false, 'مهلة الـ14 يوم ما انتهتش');
  assert.equal(afterGrace.state.graceDaysLeft, 0);
});
test('س6) لا صف → no_license_row؛ غير مفعّل → not_activated (قبل أي تحقق، مستثنى من التصعيد)', () => {
  const none = run(null, null);
  assert.equal(none.state.state, 'unknown'); assert.ok(none.state.reasons.includes('no_license_row'));
  const trial = run(rowOf({ activated: false, type: 'trial' }), null, { record: record({ firstUnknownByReason: { not_activated: new Date(NOW - 30 * DAY).toISOString() } }) });
  assert.equal(trial.state.state, 'unknown');
  assert.ok(trial.state.reasons.includes('not_activated'), JSON.stringify(trial.state.reasons));
  assert.equal(trial.state.canWrite, true, 'صف تجربة اتصعّد');
});
test('س7) النوع القديم full: الاسم لوحده ما بيديش ترخيص · الكود المتحقق بيدي دائم', () => {
  const verified = run(rowOf({ type: 'full' }), V('code_valid'));
  assert.equal(verified.state.state, 'valid', verified.state.state);
  const noCode = run(rowOf({ type: 'full' }), V('code_missing'));
  assert.equal(noCode.state.state, 'unknown');
});
test('س8) تعديل الملفات ما بيديش ترخيصاً: tampered بيغلب أي كود صالح', () => {
  const r = run(rowOf({ type: 'permanent' }), V('code_valid'), {
    integrityResult: { checked: true, ok: false, degraded: false, escalated: false, mismatches: ['license.cjs'] }
  });
  assert.equal(r.state.state, 'tampered');
  assert.equal(r.state.canWrite, false);
});
test('س9) حالة الكود مفصولة عن حالة الجهاز: verified/rejected/absent', () => {
  assert.equal(ls.codeStatusFrom(V('code_valid')), 'verified');
  assert.equal(ls.codeStatusFrom(V('code_unverified')), 'rejected');
  assert.equal(ls.codeStatusFrom(V('code_expired')), 'rejected');
  assert.equal(ls.codeStatusFrom(V('code_other_device')), 'rejected');
  assert.equal(ls.codeStatusFrom(V('code_missing')), 'absent');
  assert.equal(ls.codeStatusFrom(null), 'absent');
});
test('س10) بنّاء مدخل السلامة واحد: نفس الشكل من نتيجة حقيقية', () => {
  const input = ls.integrityInput({ checked: true, ok: false, mismatches: ['main.cjs'], escalated: false, degraded: false });
  assert.deepEqual(input, { status: 'mismatch', kind: undefined, message: undefined, files: ['main.cjs'], reason: undefined });
  const locked = ls.integrityInput({ checked: true, ok: true, escalated: true, kind: 'integrity_unreadable', message: 'مقفول', mismatches: [], degraded: true });
  assert.equal(locked.status, 'unverified'); assert.equal(locked.message, 'مقفول');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
