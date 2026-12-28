/**
 * المرحلة 1 — البند ص10: الساعة.
 *
 * العيب (النصف الأول من سكربت المراجع p1-s10، وأعدت إنتاجه): ختم نسخة في المستقبل — ساعة الجهاز كانت
 * مقدَّمة ثم صُحّحت — يجعل `isBackupDue` كاذبة إلى الأبد في الجدول الأسبوعي، فلا نسخة تلقائية بعدها،
 * وشاشة الإعدادات تعرض «النسخة القادمة: 2030-01-08».
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bak = require('../electron/backup.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص10: الساعة ===\n');

const mk = (o) => bak.normalizeConfig(Object.assign({ enabled: true, backupPath: '/tmp/agri-bk', frequency: 'weekly', encryptAutoBackup: true, autoBackupPasswordEnc: 'enc-test' }, o));
const now = new Date('2026-12-09T20:00:00+02:00');

await test('ص10.1 ختم في المستقبل لا يجمّد الجدول: مستحق بعد تصحيح الساعة', () => {
  const cfg = mk({ lastBackupAt: '2030-01-01T10:00:00.000Z', lastBackupDate: '2030-01-01' });
  const due = bak.isBackupDue(cfg, now);
  const info = bak.getNextScheduledBackupInfo(cfg, now);
  console.log('     isBackupDue=' + due + ' | النسخة القادمة: ' + info.nextDateText);
  assert.equal(due, true, 'الجدول ما زال مجمّداً بختم مستقبلي');
  assert.equal(/2030/.test(info.nextDateText), false, 'الشاشة ما زالت تعرض موعداً في 2030: ' + info.nextDateText);
});

await test('ص10.2 لا إنذار كاذب: نسخة قبل ثلاثة أيام لا تُعدّ مستحقة', () => {
  const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 3600 * 1000);
  const cfg = mk({ lastBackupAt: threeDaysAgo.toISOString(), lastBackupDate: bak.todayStr(threeDaysAgo) });
  assert.equal(bak.isBackupDue(cfg, now), false, 'نسخة قبل ثلاثة أيام عُدّت مستحقة');
});

await test('ص10.3 فروق الساعة الصغيرة لا تُنتج نسخاً متكررة', () => {
  const tenMinutesAhead = new Date(now.getTime() + 10 * 60 * 1000);
  const cfg = mk({ lastBackupAt: tenMinutesAhead.toISOString(), lastBackupDate: bak.todayStr(tenMinutesAhead) });
  assert.equal(bak.isBackupDue(cfg, now), false, 'فارق عشر دقائق في الساعة أنتج نسخة إضافية');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
