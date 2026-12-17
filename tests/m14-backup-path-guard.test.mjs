/**
 * M-14 — مسار النسخ الاحتياطي بيتفحص في كل المسارات، من مكان واحد.
 *
 * المقيس قبل: المنتقي والنسخ التلقائي بيفحصوا إن المسار مش جوه مجلد التثبيت، لكن
 * `backup-config-update` كان بيقبل `backupPath` بلا فحص — مسار التثبيت يدخل من هناك.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const { backupPathRefusal, INSTALL_DIR_REFUSAL } = require(path.join(ROOT, 'electron', 'backupPathGuard.cjs'));
const backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

await test('مسار جوه مجلد التثبيت ⇒ مرفوض برسالة مسمّاة', () => {
  const msg = backupPathRefusal(path.join('/opt', 'agri', 'backups'), '/opt/agri', backupArchive.isPathInsideDir);
  assert.equal(msg, INSTALL_DIR_REFUSAL, 'المسار عدّى: ' + msg);
});

await test('مسار بره مجلد التثبيت ⇒ مقبول', () => {
  assert.equal(backupPathRefusal('/home/shop/Documents/backups', '/opt/agri', backupArchive.isPathInsideDir), null);
});

await test('مفيش مسار أو مفيش مجلد تثبيت ⇒ مقبول (مفيش حكم)', () => {
  assert.equal(backupPathRefusal('', '/opt/agri', backupArchive.isPathInsideDir), null);
  assert.equal(backupPathRefusal('/home/shop/x', '', backupArchive.isPathInsideDir), null);
});

// ١٥ ديسمبر (مقاس على 74549096d320): الفحص القديم كان بيدوّر على النص
// `ipcMain.handle('backup-config-update'` — وكل المعالجات اتلفّت في `handle()` (بوابة مرسل IPC)،
// فالحارس بقى أحمر والكود سليم. القاعدة: الحارس بينادي **المعالج نفسه** ويقرا رده، مش نص في الملف.
const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'm14-'));
const installDir = path.join(work, 'ProgramFiles', 'AgriPlus');
const userData = path.join(work, 'userData');
fs.mkdirSync(installDir, { recursive: true });
fs.mkdirSync(userData, { recursive: true });

const handlers = {};
const noop = () => {};
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}),
  getPath: (k) => (k === 'exe' ? path.join(installDir, 'Agri Plus.exe') : k === 'userData' ? userData : work),
  getName: () => 'agri', getVersion: () => '1.7.40', isPackaged: true, getAppPath: () => ROOT,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const win = new Proxy(function () {}, { get: () => noop, apply: () => undefined, construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {} }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false }) });
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: {}, shell: { openExternal: async () => {} }, session: { defaultSession: {} }, Menu: { setApplicationMenu: noop },
  globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};
const Module = require('node:module');
const { SqliteCompat } = await import('./helpers/db-harness.mjs');
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'electron') return electron;
  if (req === 'better-sqlite3') return SqliteCompat;
  return origLoad.apply(this, arguments);
};
// الاستبدال بيفضل شغّال لحد آخر الملف: المعالجات بتعمل `require('electron')` وقت النداء نفسه
// (مش وقت التحميل)، فلو رجّعنا `_load` بدري بيقع على إلكترون الحقيقي.
require(path.join(ROOT, 'electron', 'main.cjs'));
process.on('exit', () => { Module._load = origLoad; });

await test('main.cjs: معالج backup-config-update موجود ومربوط', () => {
  assert.equal(typeof handlers['backup-config-update'], 'function', 'المعالج مش مسجّل');
});

await test('مسار جوه مجلد التثبيت عبر المعالج ⇒ مرفوض برسالة', async () => {
  const res = await handlers['backup-config-update']({}, { backupPath: path.join(installDir, 'backups') });
  assert.equal(res && res.success, false, 'المعالج قبل مسار التثبيت: ' + JSON.stringify(res));
  assert.equal(res && res.rejected, true, 'الرفض مش بيرجّع rejected');
  assert.match(String(res && res.error), /مجلد تثبيت البرنامج/, 'الرسالة مش بتسمّي السبب: ' + (res && res.error));
});

await test('مسار عادي عبر المعالج ⇒ مقبول', async () => {
  const safe = path.join(work, 'Documents', 'backups');
  fs.mkdirSync(safe, { recursive: true });
  const res = await handlers['backup-config-update']({}, { backupPath: safe });
  assert.notEqual(res && res.success, false, 'مسار عادي اترفض: ' + JSON.stringify(res));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
