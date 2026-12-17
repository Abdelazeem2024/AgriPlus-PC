/**
 * س2: مجلدات العمل المؤقتة التي خلّفها إغلاق غير مكتمل.
 *
 * العيب (قياس المراجع): كل عملية تُنشئ مجلد agriplus-* في مجلد النظام المؤقت ولا تحذفه إن ماتت
 * في منتصفها. عند المراجع 83 مجلداً بـ3.8 جيجابايت. الإصلاح: تنظيف مرة عند الإقلاع، وسطر واحد
 * للمحل يقول ماذا نُظّف — بجملة يكتبها المنتج نفسه (db.cjs) لا نصّاً من تأليف الاختبار.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const backupArchive = require('../electron/backupArchive.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: تنظيف مجلدات العمل المؤقتة عند الإقلاع ===\n');

function makeDir(root, name, bytes, ageMs) {
  const full = path.join(root, name);
  fs.mkdirSync(full, { recursive: true });
  fs.writeFileSync(path.join(full, 'payload.bin'), Buffer.alloc(bytes, 1));
  const when = new Date(Date.now() - ageMs);
  fs.utimesSync(full, when, when);
  return full;
}

await test('س2ن.1 يحذف بقايا الإغلاق القديم، ويترك ما هو قيد العمل ومجلد عملية حيّة', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agriplus-cleanup-test-'));
  const old1 = makeDir(root, 'agriplus-restore-OLD1', 2 * 1024 * 1024, 3 * 60 * 60 * 1000);
  const old2 = makeDir(root, 'agriplus-export-OLD2', 1024 * 1024, 3 * 60 * 60 * 1000);
  const fresh = makeDir(root, 'agriplus-restore-FRESH', 1024 * 1024, 60 * 1000);
  const other = makeDir(root, 'not-ours', 1024 * 1024, 5 * 60 * 60 * 1000);
  // مجلد قديم جداً لكن صاحبه حيّ (نسخة ثانية من البرنامج تسترجع الآن) — لا يُمسّ.
  const live = makeDir(root, 'agriplus-restore-LIVE', 1024 * 1024, 6 * 60 * 60 * 1000);
  fs.writeFileSync(path.join(live, '.owner-pid'), String(process.pid), 'utf8');

  const res = backupArchive.cleanupStaleStageDirs(root, 2 * 60 * 60 * 1000);

  assert.equal(res.removedDirs, 2, 'عدد المجلدات المحذوفة: ' + res.removedDirs);
  assert.ok(res.freedBytes >= 3 * 1024 * 1024, 'المساحة المحررة: ' + res.freedBytes);
  assert.equal(fs.existsSync(old1), false, 'مجلد قديم لم يُحذف');
  assert.equal(fs.existsSync(old2), false, 'مجلد قديم لم يُحذف');
  assert.equal(fs.existsSync(fresh), true, 'مجلد قيد العمل حُذف — خطر');
  assert.equal(fs.existsSync(other), true, 'مجلد ليس لنا حُذف — خطر');
  assert.equal(fs.existsSync(live), true, 'مجلد عملية حيّة حُذف — خطر');
  // بقايا عملية ميّتة: تُمحى فوراً مهما كان عمرها (ثانيتان هنا) لأنها تحمل نصاً غير مشفّر للقاعدة.
  const freshDead = makeDir(root, 'agriplus-restore-DEAD', 1024 * 1024, 2 * 1000);
  fs.writeFileSync(path.join(freshDead, '.owner-pid'), '999999', 'utf8');
  const freshAlive = makeDir(root, 'agriplus-verify-ALIVE', 1024 * 1024, 2 * 1000);
  fs.writeFileSync(path.join(freshAlive, '.owner-pid'), String(process.pid), 'utf8');
  const freshNoOwner = makeDir(root, 'agriplus-verify-NOOWNER', 1024 * 1024, 2 * 1000);
  const res2 = backupArchive.cleanupStaleStageDirs(root, 2 * 60 * 60 * 1000);
  assert.equal(fs.existsSync(freshDead), false, 'بقايا عملية ميّتة بقيت على القرص');
  assert.equal(fs.existsSync(freshAlive), true, 'مجلد عملية حيّة عمره دقيقتان حُذف');
  assert.equal(fs.existsSync(freshNoOwner), true, 'مجلد بلا مالك عمره دقيقتان حُذف');
  fs.rmSync(root, { recursive: true, force: true });
});

await test('س2ن.2 سطر المحل يصل مع الفتح، بجملة عربية كاملة وبأرقام عربية', async () => {
  const { db, userData } = loadDbModule({ tag: 's2cleanup' });
  db.saveAllData(basePayload(), { replaceAll: true });
  // ملف الإشعار يجاور قاعدة البيانات (path.dirname(getDbPath()))، لا في جذر userData.
  const noticePath = path.join(path.dirname(db.getDbPath()), 'temp-cleanup-notice.json');
  fs.mkdirSync(path.dirname(noticePath), { recursive: true });
  fs.writeFileSync(noticePath, JSON.stringify({ at: new Date().toISOString(), count: 83, bytes: Math.round(3.8 * 1024 * 1024 * 1024) }), 'utf8');

  const data = db.loadAllData();
  assert.ok(data.tempCleanupNotice, 'لم يصل أي سطر للمحل');
  const msg = String(data.tempCleanupNotice.message);
  console.log('     الجملة: ' + msg);
  assert.ok(msg.includes('٨٣'), 'الأرقام ليست عربية: ' + msg);
  assert.ok(msg.includes('جيجابايت') || msg.includes('ميجابايت'), 'لا حجم في الجملة: ' + msg);
  assert.ok(msg.includes('لم تُمس'), 'الجملة لا تطمئن على البيانات: ' + msg);
  assert.equal(fs.existsSync(noticePath), false, 'الملف لم يُمحَ بعد العرض');

  const again = db.loadAllData();
  assert.equal(again.tempCleanupNotice, undefined, 'السطر تكرّر في فتحة ثانية');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
