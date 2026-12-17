/**
 *
 * **القاعدة:** الإغلاق ما يقطعش عملية كتابة شغالة، وbefore-quit ما يخرجش وهي شغالة، وبعد ما تخلص يتقفل.
 * حارس سلوكي — PC-084: الإغلاق كان بيفرض نفسه بعد ٢٫٥ ثانية ويقطع استيراداً/نسخة/مسحاً في نصّه،
 * و`before-quit` كان بيفتح البوابة فوراً فتتخطى الحفظ.
 * السيناريو: بتحمّل `electron/main.cjs` الحقيقي بـelectron مستعار، وبتحقن `isOperationInProgress`
 * على إنها true (زي عملية كتابة شغالة). المطلوب: النافذة **ما تتقفلش** قبل ما تخلص،
 * و`before-quit` يمنع الخروج، وبعد ما تخلص تتقفل عادي.
 * لو الإصلاح اتشال (مهلة قسريّة ثابتة)، الحارس بيفشل: النافذة بتتقفل والكتابة شغالة.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Module = require('module');
let SqliteCompat = null;
try { SqliteCompat = require((process.env.AGRI_TREE || process.cwd()) + '/tests/helpers/db-harness.mjs').SqliteCompat; } catch (e) { console.log('HARNESS_IMPORT ' + e.message); }
const path = require('path');
const os = require('os');
const fs = require('fs');
// بلا متغيّر بيئة الحارس بيرجع لشجرة الشغل الحالية — كان بيقع `path.join(undefined, ...)` لو حد شغّله
// من غير `AGRI_TREE`، وده كان بيخلي البوابة ترميه كخطأ مش كقياس.
const TREE = process.env.AGRI_SRC || process.env.AGRI_TREE || process.cwd();
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pc084-'));
const tag = process.env.AGRI_TAG || 'guard-pc084';
const events = { app: {}, win: {}, ipcOnce: {} };
const windows = [];
let closedCount = 0;
let lastPrevented = null;

function makeWin(opts) {
  const w = {
    opts, destroyed: false, listeners: {},
    on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); return this; },
    once(ev, fn) { return this.on(ev, fn); },
    removeListener() {}, removeAllListeners() {},
    show() {}, focus() {}, setMenu() {},
    isDestroyed() { return this.destroyed; },
    close() { closedCount++; this.destroyed = true; },
    loadFile() { return Promise.resolve(); },
    loadURL() { return Promise.resolve(); },
    webContents: { send() {}, on() {}, once() {}, removeListener() {}, removeAllListeners() {}, openDevTools() {}, setWindowOpenHandler() {}, executeJavaScript: async () => false, session: {} },
    isMinimized() { return false; }, restore() {}, isVisible() { return true; }
  };
  windows.push(w);
  return w;
}

const app = {
  isPackaged: true,
  commandLine: { appendSwitch() {}, appendArgument() {} },
  requestSingleInstanceLock: () => true,
  whenReady: () => Promise.resolve(),
  getPath: (k) => (k === 'userData' ? userData : path.join(userData, k)),
  getVersion: () => '1.7.40',
  getName: () => 'AgriPlus',
  setAppUserModelId() {}, disableHardwareAcceleration() {},
  quit() { events.app.quitCalls = (events.app.quitCalls || 0) + 1; },
  exit() {},
  on(ev, fn) { (events.app[ev] = events.app[ev] || []).push(fn); return app; },
  once(ev, fn) { return app.on(ev, fn); },
  removeListener() {}, removeAllListeners() {}
};
class BrowserWindow { constructor(o) { return makeWin(o); } static getAllWindows() { return windows.filter(w => !w.destroyed); } static fromWebContents() { return windows[0]; } }
const ipcMain = { handle() {}, on() {}, once() {}, removeHandler() {}, removeListener() {}, removeAllListeners() {} };
const dialog = { showMessageBoxSync: () => 0, showMessageBox: async () => ({ response: 0 }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) };
const shell = { openExternal: async () => {}, openPath: async () => '' };
const sess = { webRequest: { onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDisplayMediaRequestHandler() {}, protocol: { handle() {} }, cookies: { get() {}, set() {} } };
const session = { defaultSession: sess, fromPartition: () => sess };
const Menu = { setApplicationMenu() {}, buildFromTemplate: () => ({}), getApplicationMenu: () => null };

const stub = { app, BrowserWindow, ipcMain, dialog, shell, session, Menu };
global.__busy = false;
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return stub;
  if (request === 'better-sqlite3' && SqliteCompat) return SqliteCompat;
  const r = origLoad.apply(this, arguments);
  if (request && request.includes('backupArchive.cjs') && r && typeof r === 'object') {
    return new Proxy(r, { get(t, p) { if (p === 'isOperationInProgress') return () => global.__busy; const v = t[p]; return typeof v === 'function' ? v.bind(t) : v; } });
  }
  return r;
};

const mainPath = path.join(TREE, 'electron', 'main.cjs');
try { require(mainPath); } catch (e) { console.log('REQUIRE_ERR ' + (e && e.message)); }

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  await sleep(800);
  const win = windows[0];
  if (!win) { console.log('NO_WINDOW'); process.exit(2); }
  const closeFns = win.listeners['close'] || [];
  const quitFns = events.app['before-quit'] || [];
  const out = { closeHandlers: closeFns.length, quitHandlers: quitFns.length };
  if (!closeFns.length || !quitFns.length) { console.log('RESULT ' + JSON.stringify(out)); process.exit(3); }

  // A) عملية كتابة شغالة: الإغلاق ما يتمّش قبل ما تخلص
  global.__busy = true;
  const evA = { prevented: false, preventDefault() { this.prevented = true; } };
  try { closeFns[0](evA); } catch (e) { out.closeThrew = String(e && e.message); }
  await sleep(3200);
  out.closedWhileBusy = closedCount;
  // B) before-quit أثناء الكتابة
  const evB = { prevented: false, preventDefault() { this.prevented = true; } };
  try { quitFns[0](evB); } catch (e) { out.quitThrew = String(e && e.message); }
  out.quitPreventedWhileBusy = evB.prevented;
  // C) خلصت العملية: الإغلاق يتمّ
  global.__busy = false;
  await sleep(3000);
  out.closedAfterIdle = closedCount;
  const fail = [];
  { const __agriCond = (out.closedWhileBusy !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الإغلاق قطع كتابة شغالة: النافذة اتقفلت ${out.closedWhileBusy} مرة قبل ما العملية تخلص (مهلة ٢٫٥ ثانية القديمة)`); }
  { const __agriCond = (out.quitPreventedWhileBusy !== true); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('before-quit خرج والكتابة شغالة (event.preventDefault ما اتنفذش)'); }
  { const __agriCond = (out.closedAfterIdle !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`بعد ما الكتابة خلصت النافذة ما اتقفلتش (${out.closedAfterIdle}) — البوابة عالقة`); }
  if (fail.length) { console.error('FAIL: PC-084 — ' + fail.join(' · ')); process.exit(1); }
  console.log('PASS: PC-084 — الإغلاق استنى الكتابة الشغالة (${out.closedWhileBusy} إغلاق أثناءها)، before-quit اتمنع، وبعد ما خلصت قفل');
  process.exit(0);
})();
