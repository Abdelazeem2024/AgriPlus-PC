/**
 * 41 · النسخ التلقائي بلا مجلد: نصّان لحالة واحدة.
 *
 * المقيس قبل على الشجرة: `normalizeConfig({enabled:true})` ⇒ `enabled:true, backupPath:''` ·
 * `isBackupDue` ⇒ false · `getNextScheduledBackupInfo` ⇒ «النسخ التلقائي غير مُفعَّل» ·
 * والشاشة بتقرا `enabled` لوحدها وبتقول **«مُفعَّل»**. يعني المفتاح بيقول حاجة والجدول بيقول عكسها.
 *
 * بعد: الحالة المحسوبة (`getAutoBackupState`) هي مصدر الشاشة والجدول الاتنين، والمفتاح المُفعَّل
 * بلا مجلد ليه جملته اللي بتسمّي الناقص.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const B = require(process.cwd() + '/electron/backup.cjs');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const enabledNoPath = B.normalizeConfig({ enabled: true });
const enabledWithPath = B.normalizeConfig({ enabled: true, backupPath: '/tmp/agri-backups', encryptAutoBackup: true, autoBackupPasswordEnc: 'enc' });
const plainWithPath = B.normalizeConfig({ enabled: true, backupPath: '/tmp/agri-backups' });
const off = B.normalizeConfig({ enabled: false, backupPath: '/tmp/agri-backups' });

test('التجهيز: مُفعَّل بلا مجلد بيفضل بلا مجلد بعد التطبيع', () => {
  assert.equal(enabledNoPath.enabled, true);
  assert.equal(enabledNoPath.backupPath, '');
});

test('الحالة المحسوبة: مُفعَّل بلا مجلد ≠ مُفعَّل', () => {
  const s = B.getAutoBackupState(enabledNoPath);
  assert.equal(s.state, 'enabled-no-path');
  assert.equal(s.label, 'مُفعَّل بلا مجلد');
  assert.equal(s.scheduling, false);
  assert.ok(s.hint && s.hint.includes('مفيش مجلد'), 'التحذير مش بيسمّي الناقص: ' + s.hint);
});

test('الجدول بيسكت؟ لأ — بيسمّي السبب', () => {
  const info = B.getNextScheduledBackupInfo(enabledNoPath);
  assert.ok(!info.nextDateText.includes('غير مُفعَّل'), 'الجدول بيقول «غير مُفعَّل» والمفتاح مُفعَّل: ' + info.nextDateText);
  assert.ok(info.nextDateText.includes('مفيش مجلد'), 'الجدول مش بيسمّي السبب: ' + info.nextDateText);
  assert.equal(info.nextIso, null);
});

test('ومع ذلك مفيش نسخة مستحقة (الجدول مرفوض برسالة مسمّاة)', () => {
  assert.equal(B.isBackupDue(enabledNoPath), false);
});

test('مُفعَّل بمجلد: الحالة «مُفعَّل» والجدول بيرجّع تاريخاً', () => {
  const s = B.getAutoBackupState(enabledWithPath);
  assert.equal(s.state, 'enabled');
  assert.equal(s.label, 'مُفعَّل');
  assert.equal(s.scheduling, true);
  const info = B.getNextScheduledBackupInfo(enabledWithPath);
  assert.ok(!info.nextDateText.includes('غير مُفعَّل'), 'مُفعَّل بمجلد اتقرا غير مُفعَّل');
});

test('موقَف: الحالة «موقَف» والجدول «غير مُفعَّل» — متسقين', () => {
  const s = B.getAutoBackupState(off);
  assert.equal(s.state, 'off');
  assert.equal(s.label, 'موقَف');
  assert.ok(B.getNextScheduledBackupInfo(off).nextDateText.includes('غير مُفعَّل'));
});

test('الرد للواجهة بيحمل الحالة المحسوبة (وظيفة + توصيل)', () => {
  const src = require('node:fs').readFileSync(process.cwd() + '/electron/main.cjs', 'utf8');
  assert.ok(src.includes('autoBackupState: autoState.state'), 'الرد مش بيحمل الحالة');
  assert.ok(src.includes('autoBackupLabel: autoState.label'), 'الرد مش بيحمل النص');
});

test('إعداد قديم مكشوف: حالة ترحيل مسماة لا صمت', () => { const s=B.getAutoBackupState(plainWithPath); assert.equal(s.state,'enabled-needs-password'); assert.equal(s.scheduling,false); assert.ok(s.hint.includes('كلمة سر البرنامج')); });
console.log(`النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed === 0 ? 0 : 1);
