/**
 * المرحلة 1 — البند ص8: فشل النسخة التلقائية غير مرئي.
 *
 * العيب (سكربت المراجع p1-s8): `listBackupsInFolder` تردّ `{exists:false}` نفسه لثلاث حالات مختلفة:
 * «لم يُضبط مجلد»، و«المجلد محذوف/القرص مفصول»، و«مجلد موجود». فيُعرض للمحل «لا نسخ» وهو يظن أنه يحفظ،
 * أو يُقال له إن القرص مفصول وهو لم يضبط مجلداً أصلاً. الحالة يجب أن تُقال باسمها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const backup = require('../electron/backup.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص8: مجلد النسخ غير المتاح ليس «لا نسخ» ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s8-'));
const emptyFolder = path.join(work, 'backups');
fs.mkdirSync(emptyFolder, { recursive: true });
const missingShare = path.join(work, 'no-such-share', 'backups');

await test('ص8.1 ثلاث حالات مختلفة: لم يُضبط / غير متاح / موجود', () => {
  const notConfigured = backup.listBackupsInFolder('');
  const unreachable = backup.listBackupsInFolder(missingShare);
  const ok = backup.listBackupsInFolder(emptyFolder);

  console.log('     لم يُضبط: ' + JSON.stringify(notConfigured));
  console.log('     غير متاح: ' + JSON.stringify(unreachable));
  console.log('     موجود:    ' + JSON.stringify(ok));

  assert.equal(notConfigured.state, 'not-configured', 'حالة «لم يُضبط» ليست مميّزة: ' + JSON.stringify(notConfigured));
  assert.equal(unreachable.state, 'unreachable', 'حالة «غير متاح» ليست مميّزة: ' + JSON.stringify(unreachable));
  assert.equal(ok.state, 'ok', 'حالة «موجود» ليست مميّزة: ' + JSON.stringify(ok));
  assert.notEqual(JSON.stringify(notConfigured), JSON.stringify(unreachable),
    'الحالتان متطابقتان — المحل لا يستطيع التمييز بين «لم أضبط مجلداً» و«القرص مفصول»');
});

await test('ص8.2 الرسالة تقول للمحل ما يفعله، وتسمّي المجلد', () => {
  const unreachable = backup.listBackupsInFolder(missingShare);
  assert.match(String(unreachable.error || ''), /غير متاح/, 'لا نص يقول إن المجلد غير متاح: ' + unreachable.error);
  assert.ok(String(unreachable.error || '').includes(missingShare), 'الرسالة لا تسمّي المجلد: ' + unreachable.error);
});

await test('ص8.3 مجلد موجود فيه نسخة: الحالة ok والعدد صحيح', () => {
  const f = path.join(emptyFolder, 'auto-backup-2026-12-09_1000.agpbackup');
  fs.writeFileSync(f, 'x');
  const seen = backup.listBackupsInFolder(emptyFolder);
  assert.equal(seen.state, 'ok');
  assert.equal(seen.count, 1, 'العدد: ' + seen.count);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
