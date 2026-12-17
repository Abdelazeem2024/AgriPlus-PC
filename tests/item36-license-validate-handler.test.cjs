/**
 * بند 36 — يحمّل main.cjs الحقيقي ببديل Electron (stub) ويستدعي معالج license-validate نفسه بعد 3 إقلاعات
 * على بيان غير مقروء. بديل Electron مش Electron: ما بيقيسش نافذة ولا Windows.
 * ما بيمسّش مجلد المشروع: userData مؤقت، والبيان بيتوجّه لملف تالف عبر integrity.configure.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const root = path.resolve(__dirname, '..');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i36-lv-'));
const handlers = {};
const noop = () => {};
const win = new Proxy(function () {}, { get: () => noop, apply: () => undefined, construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {} }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false }) });
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}),
  getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: true, getAppPath: () => root,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const electron = { app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }), ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: {}, shell: {}, session: { defaultSession: {} }, Menu: { setApplicationMenu: noop }, globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {} };
const orig = Module._load;
Module._load = function (req) { if (req === 'electron') return electron; return orig.apply(this, arguments); };

// بيان تالف + 3 إقلاعات (userData المؤقت): نفس سيناريو المدقق
const integrity = require(path.join(root, 'electron', 'integrity.cjs'));
const bad = path.join(userData, 'integrity-manifest.json');
fs.writeFileSync(bad, '{ تالف', 'utf8');
const cfg = { dir: path.join(root, 'electron'), manifestPath: bad, statePath: path.join(userData, 'integrity-state.json'), retryDelayMs: 1 };
integrity.configure(cfg);
const orig2 = integrity.configure; integrity.configure = function () { return orig2.call(this, cfg); }; // main.cjs ينادي configure بمساره: نثبّت مسارنا
for (let k = 0; k < 3; k++) integrity.checkIntegrity({ boot: true });

require(path.join(root, 'electron', 'main.cjs'));
Module._load = orig;
const h = handlers['license-validate'];
let failed = 0;
function t(name, fn) { try { fn(); console.log('  ✓', name); } catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); } }
assert.equal(typeof h, 'function', 'معالج license-validate ما اتسجّلش');
const r = h({}, '', 'm');
t('بعد 3 إقلاعات غير مقروءة: state=unknown ورسالة سبب السلامة (مقفول)، مش «كود التفعيل فارغ»', () => {
  assert.equal(r.state, 'unknown');
  assert.ok(/مقفول/.test(r.message), 'الرسالة: ' + r.message);
  assert.equal(/فارغ/.test(r.message), false, 'لسه رسالة الكود: ' + r.message);
  assert.equal(/أعد تثبيت/.test(r.message), false);
});
t('E4: فشل كتابة سجل الترخيص بيتسمّى ويترجع (recordPersisted:false + ملاحظة)، مش بيعدّي بصمت', () => {
  try { fs.unlinkSync(path.join(userData, 'license-record.json')); } catch { /* مفيش ملف */ }
  fs.chmodSync(userData, 0o555); // مجلد بيانات غير قابل للكتابة: إنشاء ملف السجل بيفشل
  let r2;
  try { r2 = h({}, '', 'm'); } finally { fs.chmodSync(userData, 0o755); }
  assert.equal(r2.recordPersisted, false, 'الكتابة الفاشلة ما اتسمّتش');
  assert.ok(/تعذّر حفظ سجل الترخيص/.test(r2.message), r2.message);
  assert.equal(r2.state, 'unknown');
});
console.log('\nالنتيجة:', failed ? 'فشل' : 'ناجح');
process.exit(failed ? 1 : 0);
