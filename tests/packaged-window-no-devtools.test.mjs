/**
 * النسخة المبنية ما بتفتحش DevTools وما بتنزّلش قائمة تطبيق.
 * المقيس على 1.7.30 (قارئ H): `webPreferences` بلا `devTools:false` وصفر `setApplicationMenu(null)`
 * ⇒ أي موظف Alt ← View ← Toggle Developer Tools ويقرا تكلفة كل سطر بيع ويكتب بـ`dbSave`.
 * قفل الأرباح بيتلغي بالكامل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const SELF = new URL(import.meta.url).pathname;

if (process.argv[2] === '--child') {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-win-'));
  const Module = (await import('node:module')).default;
  const { createRequire } = Module;
  const req = createRequire(import.meta.url);
  const noop = () => {};
  const windows = [];
  const menuCalls = [];
  class BrowserWindow {
    constructor(opts) { windows.push(opts || {}); this.webContents = { on: noop, once: noop, send: noop, setWindowOpenHandler: noop, session: {}, openDevTools: noop, executeJavaScript: () => Promise.resolve(false) }; }
    loadFile() { return Promise.resolve(); } loadURL() { return Promise.resolve(); }
    isDestroyed() { return false; } destroy() {} show() {} hide() {} once() {} on() {} close() {} focus() {} maximize() {} minimize() {} setMenu() {}
    static getAllWindows() { return []; }
  }
  const app = { requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => Promise.resolve(), getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.30', isPackaged: true, getAppPath: () => ROOT, commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop, setAsDefaultProtocolClient: noop };
  const electron = {
    app, BrowserWindow,
    ipcMain: { handle: noop, on: noop, once: noop, removeHandler: noop },
    dialog: { showSaveDialog: async () => ({ canceled: true }) },
    shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }),
    Menu: { setApplicationMenu: (m) => menuCalls.push(m), buildFromTemplate: () => ({}) },
    globalShortcut: { register: noop, unregisterAll: noop },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 800 } }) },
    powerMonitor: { on: noop }, clipboard: {},
    Tray: function () { return { setToolTip: noop, setContextMenu: noop, on: noop }; },
    Notification: function () { return { show: noop }; }
  };
  const origLoad = Module._load;
  Module._load = function (r) { if (r === 'electron') return electron; return origLoad.apply(this, arguments); };
  req(path.join(ROOT, 'electron', 'main.cjs'));
  await new Promise((r) => setTimeout(r, 1500));
  console.log('RESULT ' + JSON.stringify({
    windows: windows.map((w) => ({ devTools: w.webPreferences ? w.webPreferences.devTools : 'missing' })),
    menuCalls
  }));
  process.exit(0);
}

const r = spawnSync(process.execPath, [SELF, '--child'], { encoding: 'utf8', cwd: ROOT, timeout: 90000 });
const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) نافذة النسخة المبنية بتفتح بـdevTools:false', () => {
  assert.ok(line, 'المسبار ما رجّعش نتيجة: ' + String(r.stderr || r.stdout).slice(0, 300));
  const out = JSON.parse(line.slice(7));
  assert.ok(out.windows.length > 0, 'مفيش نافذة اتفتحت');
  const main = out.windows.find((w) => w.devTools !== 'missing');
  assert.ok(main, 'webPreferences بلا مفتاح devTools — DevTools مفتوحة');
  assert.equal(main.devTools, false, 'devTools = ' + String(main.devTools) + ' في النسخة المبنية');
});

test('٢) قائمة التطبيق بتتشال في المبنى (setApplicationMenu(null))', () => {
  const out = JSON.parse(line.slice(7));
  assert.ok(out.menuCalls.length > 0, 'setApplicationMenu ما اتناداش خالص');
  assert.equal(out.menuCalls[out.menuCalls.length - 1], null, 'القائمة لسه موجودة في المبنى');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
