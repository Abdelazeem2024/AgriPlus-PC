/**
 * المرحلة 1 — البند ص8 (تكملة، بقياس المدقق): النسخة التلقائية تُنشئ مجلدها بصمت.
 *
 * القياس: مجلد مُعدّ تحت مسار غير موجود (شكل مجلد مشترك غير موصول). الشاشة قالت «غير متاح»، ثم أنشأ
 * `mkdir -p` المجلد على القرص نفسه، وكُتب أرشيف 5,981 بايت، ونُقلت الحالة إلى «نجحت آخر نسخة» — فالمحل
 * يظن أن له نسخة تنجو من تعطّل القرص، وهي على القرص نفسه. ثم الرسالة الثانية تمحو الأولى.
 * الحكم: المسار لا يُنشأ بصمت. غياب المجلد وأبيه = رفض بالنص نفسه. وإن أُنشئ المجلد وحده (أبوه موجود)
 * يُسمّى ذلك في النتيجة والنص. ورسالة النظام الإنجليزية لا تظهر في كلام المحل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => os.tmpdir(), isPackaged: true }, safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (v) => Buffer.from('enc:' + v, 'utf8'),
    decryptString: (b) => Buffer.from(b).toString('utf8').replace(/^enc:/, '')
  } };
  return origLoad.call(this, request, ...rest);
};
const backup = require('../electron/backup.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص8: لا إنشاء صامت لمجلد النسخ ===\n');

function setup(tag, backupPath) {
  const { db, userData, work } = loadDbModule({ tag });
  const payload = basePayload(); payload.settings = { ...payload.settings, profitPassword: 'shop-pass-1' };
  db.saveAllData(payload, { replaceAll: true });
  const cfg = backup.loadConfig(userData);
  cfg.enabled = true;
  cfg.frequency = 'daily';
  cfg.backupPath = backupPath;
  backup.saveConfig(cfg, userData);
  backup.setAutoBackupPassword('shop-pass-1', true, userData);
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'm1' }, userDataDir: userData, appVersion: '1.7.6', appInstallDir: '' };
  return { ctx, userData, work };
}

await test('ص8ب.1 مجلد غير موجود وأبوه غير موجود: رفض، ولا يُنشأ شيء، ولا نجاح مسجّل', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s8b-'));
  const share = path.join(work, 'no-such-share', 'backups');
  const { ctx, userData } = setup('s8b1', share);
  const res = await backup.runAutoBackupNow(ctx, { manualTrigger: false });
  const after = backup.loadConfig(userData);
  console.log('     النتيجة: ' + JSON.stringify({ ran: res.ran, success: res.success, state: res.state }) +
    ' | الحالة: ' + after.lastBackupStatus);
  assert.equal(res.success, false, 'النسخة «نجحت» في مجلد غير موجود');
  assert.equal(fs.existsSync(path.join(work, 'no-such-share')), false, 'أُنشئ المسار الغائب — وهذا ما يجعل نسخة القرص المفقود تبدو نجاحاً');
  assert.equal(after.lastBackupOk, false, 'سُجّل نجاح لنسخة لم تُكتب');
  assert.match(String(after.lastBackupStatus || ''), /غير متاح/, 'الحالة لا تقول إن المجلد غير متاح: ' + after.lastBackupStatus);
});

await test('ص8ب.2 المجلد غائب وأبوه موجود: يُنشأ وحده، ويُسمّى ذلك في النتيجة والنص', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s8b-'));
  const leaf = path.join(work, 'backups');
  const { ctx, userData } = setup('s8b2', leaf);
  const res = await backup.runAutoBackupNow(ctx, { manualTrigger: false });
  const after = backup.loadConfig(userData);
  assert.equal(res.success, true, 'الفشل: ' + res.error);
  assert.equal(res.folderCreated, true, 'النتيجة لا تسمّي أن المجلد أُنشئ في هذه النسخة');
  assert.match(String(after.lastBackupStatus || ''), /أُنشئ مجلد النسخ/, 'النص لا يقول إن المجلد أُنشئ: ' + after.lastBackupStatus);
  assert.ok(fs.existsSync(leaf), 'المجلد لم يُنشأ');
});

await test('ص8ب.3 المسار ملف لا مجلد: رسالة عربية بلا ENOTDIR ولا مسار ملف', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s8b-'));
  const asFile = path.join(work, 'backups');
  fs.writeFileSync(asFile, 'x');
  const { ctx, userData } = setup('s8b3', asFile);
  const res = await backup.runAutoBackupNow(ctx, { manualTrigger: false });
  const after = backup.loadConfig(userData);
  console.log('     الحالة: ' + after.lastBackupStatus);
  assert.equal(res.success, false, 'نجحت نسخة في مسار ملف');
  assert.equal(/ENOTDIR|not a directory|EACCES|ENOENT/.test(String(after.lastBackupStatus || '')), false,
    'رسالة النظام الإنجليزية وصلت إلى كلام المحل: ' + after.lastBackupStatus);
  assert.match(String(after.lastBackupStatus || ''), /[\u0600-\u06FF]/, 'لا جملة عربية في الحالة: ' + after.lastBackupStatus);
});

await test('ص8ب.4 كلمة سر غير متزامنة: رفض قبل إنشاء أي مجلد', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s8b-'));
  const leaf = path.join(work, 'backups');
  const { ctx, userData } = setup('s8b4', leaf);
  backup.setAutoBackupPassword('other-pass-9', true, userData);
  const res = await backup.runAutoBackupNow(ctx, { manualTrigger: false });
  assert.equal(res.success, false, 'نسخة بكلمة سر قديمة نجحت');
  assert.equal(res.passwordDesync, true, 'الرفض لم يُسمَّ عدم تزامن كلمة السر: ' + JSON.stringify(res));
  assert.equal(fs.existsSync(leaf), false, 'أُنشئ مجلد النسخ رغم رفض كلمة السر');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
