/**
 * M-43 / LIC-05 — رجوع ساعة الجهاز ما يمدّدش ترخيصاً مدفوعاً.
 *
 * المقيس قبل: صف الترخيص ٨ أعمدة وصفر فيهم وقت مرجعي. بكود ٧ أيام موقَّع حقيقي: على الساعة
 * الحقيقية `expired` و`canWrite=false`، وبعد إرجاع الساعة ١٠ أيام ⇒ `valid` و`canWrite=true`.
 * الإصلاح: عمود `last_seen_at` في صف الترخيص، وهامش ساعتين، ورجوع الساعة ⇒ `needs_reactivation`
 * مش `valid` (قابل للعلاج بكود تفعيل، مش `tampered`).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadDbModule } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
const LS = await import(pathToFileURL(path.join(ROOT, 'electron', 'licenseState.cjs')).href);
const { db } = loadDbModule({ tag: 'm43' });

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-11T20:00:00.000Z');
const base = { integrity: { status: 'ok' }, fingerprint: { status: 'same' }, expiry: { status: 'valid', expiresAt: '2027-06-01' }, record: {} };

test('الساعة ماشية طبيعي ⇒ valid', () => {
  const st = LS.evaluateLicenseState({ ...base, now: T0, clock: LS.clockStatusFor(new Date(T0 - 3600000).toISOString(), T0) });
  assert.equal(st.state, 'valid');
});

test('الساعة رجعت ١٠ أيام ⇒ مش valid (needs_reactivation)', () => {
  const now = T0 - 10 * DAY;
  const st = LS.evaluateLicenseState({ ...base, now, clock: LS.clockStatusFor(new Date(T0).toISOString(), now) });
  assert.notEqual(st.state, 'valid', 'الحالة فضلت valid — رجوع الساعة بيمدّد الترخيص');
  assert.equal(st.state, 'needs_reactivation', 'الحالة المتوقعة needs_reactivation، طلعت ' + st.state);
  assert.equal(st.clockRolledBack, true, 'الحكم مش معلّم إن الساعة رجعت');
});

test('هامش ساعتين: فرق ساعة واحدة مش رجوع ساعة', () => {
  const now = T0 - 60 * 60 * 1000;
  assert.equal(LS.clockStatusFor(new Date(T0).toISOString(), now).status, 'ok');
});

test('صف الترخيص بيحمل last_seen_at، وكتابته ما بتنزلش أبداً', () => {
  const database = db.liveDatabase();
  const stamp = new Date(T0).toISOString();
  database.prepare('UPDATE license SET last_seen_at = ? WHERE id = 1').run(stamp);
  assert.equal(db.readLicenseLastSeen(database), stamp, 'العمود مش موجود أو مش بيتقرا');
  db.touchLicenseLastSeen(T0 - 10 * DAY, database); // ساعة مرجوعة
  assert.equal(db.readLicenseLastSeen(database), stamp, 'الكتابة نزّلت القيمة — الدليل ضاع');
  db.touchLicenseLastSeen(T0 + DAY, database);
  assert.equal(db.readLicenseLastSeen(database), new Date(T0 + DAY).toISOString(), 'الوقت الأحدث ما اتسجلش');
});

test('licenseStateInput بياخد الساعة من الصف المخزَّن', () => {
  const now = T0 - 10 * DAY;
  const built = LS.licenseStateInput({
    storedLicense: { activated: 1, type: 'yearly', expiresAt: '2027-06-01', lastSeenAt: new Date(T0).toISOString() },
    integrityResult: { status: 'ok' },
    record: {},
    machineIdHash: 'x',
    now
  });
  assert.equal(built.input.clock.status, 'rolled_back', 'الساعة ما اتقرأتش من الصف');
  assert.notEqual(LS.evaluateLicenseState(built.input).state, 'valid');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
