/**
 * 1.7.54: كود استرداد كلمة مرور الأرباح + كود مطوّر يومي.
 * هاش فقط، تدوير يبطل القديم، قفل محاولات، تصدير كامل يحفظه والمنقّح يحذفه،
 * لا كود ثابت ظاهر: كود يومي مشتق يُستهلك مرة واحدة.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
};
console.log('\n=== استرداد كلمة مرور الأرباح 1.7.54 ===\n');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-recovery1754-'));
const { db } = loadDbModule({ tag: 'recovery1754', work: path.join(ROOT, 'a') });
assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
const conn = () => db.initDatabase();
const meta = (k) => conn().prepare('SELECT value FROM meta WHERE key=?').get(k)?.value || '';
let code1 = '', code2 = '';

test('أول تعيين يولّد كودًا عالي الإنتروبيا ويُخزَّن هاشه فقط', () => {
  const res = db.setProfitPassword('', 'shop-pass-123');
  assert.equal(res.success, true, JSON.stringify(res));
  assert.match(res.recoveryCode, /^AGP-RCV-([0-9A-Z]{4}-){5}[0-9A-Z]{4}$/);
  code1 = res.recoveryCode;
  assert.ok(meta('profit_recovery_hash').startsWith('scrypt:'));
  assert.ok(!meta('profit_recovery_hash').includes(code1.replace(/-/g, '')));
  assert.equal(db.verifyProfitPassword('shop-pass-123').hasRecoveryCode, true);
});

test('تغيير كلمة المرور يبقي كود الاسترداد، وإعادة التوليد تبطل القديم', () => {
  const ch = db.setProfitPassword('shop-pass-123', 'shop-pass-456');
  assert.equal(ch.success, true); assert.equal(ch.recoveryCode, undefined);
  const bad = db.regenerateProfitRecoveryCode('wrong-pass');
  assert.equal(bad.success, false);
  const regen = db.regenerateProfitRecoveryCode('shop-pass-456');
  assert.equal(regen.success, true); code2 = regen.recoveryCode;
  assert.notEqual(code2, code1);
  assert.equal(db.resetProfitPasswordWithRecoveryCode(code1, 'new-pass-789').success, false);
});

test('الاسترداد بالكود يفتح كلمة جديدة ويدوّر الكود (القديم يبطل)', () => {
  const res = db.resetProfitPasswordWithRecoveryCode(code2.toLowerCase(), 'recovered-123');
  assert.equal(res.success, true, JSON.stringify(res));
  assert.match(res.recoveryCode, /^AGP-RCV-/);
  assert.equal(db.verifyProfitPassword('recovered-123').valid, true);
  assert.equal(db.verifyProfitPassword('shop-pass-456').valid, false);
  assert.equal(db.resetProfitPasswordWithRecoveryCode(code2, 'another-123').success, false);
  code1 = res.recoveryCode;
  const audits = conn().prepare("SELECT action FROM audit_logs WHERE entity='profit_password'").all().map((r) => r.action);
  assert.ok(audits.includes('profit_password_recovered_code'));
  assert.ok(audits.includes('profit_recovery_regenerated'));
});

test('قفل محاولات الاسترداد بعد ٥ أخطاء', () => {
  for (let i = 0; i < 5; i++) db.resetProfitPasswordWithRecoveryCode('AGP-RCV-0000-0000-0000-0000-0000-0000', 'whatever-123');
  const locked = db.resetProfitPasswordWithRecoveryCode(code1, 'whatever-123');
  assert.equal(locked.success, false); assert.equal(locked.locked, true);
  // فك القفل يدويًا لبقية الحارس (محاكاة مرور الوقت)
  conn().prepare("UPDATE meta SET value='0' WHERE key IN ('profit_recovery_fail_count','profit_recovery_locked_until')").run();
  try { db.resignDbSeal(conn()); } catch { /* */ }
});

test('تصدير كامل يحمل هاش الاسترداد حرفيًا والمنقّح يحذفه، والاستيراد يعيده', () => {
  const full = path.join(ROOT, 'full.json');
  assert.equal(db.exportJsonToFile(full, { mode: 'full' }).success, true);
  const fullText = fs.readFileSync(full, 'utf8');
  assert.ok(fullText.includes('profit_recovery_hash'));
  assert.ok(!fullText.includes(code1));
  const san = path.join(ROOT, 'san.json');
  assert.equal(db.exportJsonToFile(san, { mode: 'sanitized' }).success, true);
  assert.ok(!fs.readFileSync(san, 'utf8').includes('profit_recovery_hash'));
  const hashBefore = meta('profit_recovery_hash');
  assert.equal(db.importJsonFromFile(full, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true }).success, true);
  assert.equal(meta('profit_recovery_hash'), hashBefore);
  const res = db.resetProfitPasswordWithRecoveryCode(code1, 'after-import-1');
  assert.equal(res.success, true, JSON.stringify(res));
  code1 = res.recoveryCode;
});

test('كود المطوّر اليومي: صحيح اليوم، خطأ غيره، ويُستهلك مرة واحدة', () => {
  const fmt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = db.deriveDeveloperDailyCode(fmt(new Date()));
  const otherDay = db.deriveDeveloperDailyCode('2030-01-15');
  assert.notEqual(today, otherDay);
  // 1.7.56 بقرار المالك: ثابت يليه مباشرة (اليوم+الشهر+٥) رقمان فقط، بلا شرطة وبلا حرف تحقق ولا مولّد
  const nowD = new Date();
  const daily = String(nowD.getDate() + (nowD.getMonth() + 1) + 5).padStart(2, '0');
  assert.match(today, /^[0-9A-Z]{6}\d{2}$/, 'شكل الكود اليومي ليس ثابتًا يليه رقمان بلا شرطة: ' + today);
  assert.equal(today.slice(6), daily, 'الجزء اليومي ليس اليوم+الشهر+٥');
  assert.equal(db.deriveDeveloperDailyCode('2026-12-28').slice(6), '45');
  assert.equal(db.deriveDeveloperDailyCode('2026-01-01').slice(6), '07');
  // الصيغة القديمة بحرف تحقق (٣ خانات بعد الشرطة) لا تفتح
  assert.equal(db.resetProfitPasswordWithDeveloperCode(today + '6', 'dev-reset-123').success, false);
  assert.equal(db.resetProfitPasswordWithDeveloperCode(today.slice(0, 6) + '-' + today.slice(6), 'dev-reset-123').success, false, 'الصيغة بشرطة فتحت');
  assert.equal(db.resetProfitPasswordWithDeveloperCode(otherDay, 'dev-reset-123').success, false);
  assert.equal(db.resetProfitPasswordWithDeveloperCode('00000-00000-0', 'dev-reset-123').success, false);
  const res = db.resetProfitPasswordWithDeveloperCode(today, 'dev-reset-123');
  assert.equal(res.success, true, JSON.stringify(res));
  assert.match(res.recoveryCode, /^AGP-RCV-/);
  assert.equal(db.verifyProfitPassword('dev-reset-123').valid, true);
  assert.equal(db.resetProfitPasswordWithDeveloperCode(today, 'dev-reset-456').success, false);
  const audits = conn().prepare("SELECT action FROM audit_logs WHERE entity='profit_password'").all().map((r) => r.action);
  assert.ok(audits.includes('profit_password_recovered_developer'));
});

test('واجهة: نسخ بأيقونة وتأكيد، مكانان آمنان، رسالة حاسمة، رقم جهاز للمطوّر', () => {
  const ui = fs.readFileSync(path.join(process.cwd(), 'src/components/ProfitRecovery.tsx'), 'utf8');
  assert.match(ui, /Copy/); assert.match(ui, /تم النسخ/);
  assert.match(ui, /مكانين آمنين/);
  assert.match(ui, /لن تستطيع الدخول لصفحة الأرباح نهائيًا/);
  assert.match(ui, /كود المطوّر اليومي/);
  const profits = fs.readFileSync(path.join(process.cwd(), 'src/pages/Profits.tsx'), 'utf8');
  assert.match(profits, /RecoveryCodeReveal/);
  assert.match(profits, /ForgotProfitPassword/);
  assert.match(profits, /إعادة توليد كود الاسترداد/);
});


// محاكاة ٢٠ تاريخًا مختلفًا: كود اليوم الصحيح يفتح، وكود يوم آخر لا يفتح،
// وإعادة استخدام نفس التاريخ لا تفتح مرة تانية.
test('محاكاة ٢٠ تاريخًا: الصحيح يفتح والخاطئ/المكرر لا يفتح', () => {
  const fmt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const dates = [
    '2026-01-01','2026-01-31','2026-02-28','2026-03-15','2026-04-30',
    '2026-05-09','2026-06-21','2026-07-04','2026-08-19','2026-09-30',
    '2026-10-11','2026-11-25','2026-12-28','2026-12-31','2027-01-01',
    '2027-02-14','2027-06-06','2028-02-29','2028-12-31','2030-07-17'
  ];
  assert.equal(dates.length, 20);
  conn().prepare("DELETE FROM meta WHERE key='profit_dev_code_used_dates'").run();
  try { db.resignDbSeal(conn()); } catch { /* */ }
  let opens = 0, blocked = 0;
  dates.forEach((ds, i) => {
    const [y, m, d] = ds.split('-').map(Number);
    const now = new Date(y, m - 1, d, 12, 0, 0);
    const wrong = db.deriveDeveloperDailyCode(fmt(new Date(y, m - 1, d + 10)));
    assert.equal(db.resetProfitPasswordWithDeveloperCode(wrong, 'sim-pass-' + i, now).success, false, ds + ' wrong opened');
    blocked++;
    const right = db.deriveDeveloperDailyCode(ds);
    const res = db.resetProfitPasswordWithDeveloperCode(right, 'sim-pass-' + i, now);
    assert.equal(res.success, true, ds + ' right did not open: ' + JSON.stringify(res));
    assert.equal(db.verifyProfitPassword('sim-pass-' + i).valid, true, ds + ' new password does not open page');
    opens++;
    assert.equal(db.resetProfitPasswordWithDeveloperCode(right, 'sim-pass-x' + i, now).success, false, ds + ' reuse opened');
    blocked++;
  });
  assert.equal(opens, 20); assert.equal(blocked, 40);
  console.log('     محاكاة التواريخ: ٢٠ فتح صحيح · ٤٠ رفض (خاطئ/مكرر) · الشكل ثابت يليه رقمان بلا شرطة وبلا حرف تحقق');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed) process.exit(1);
