/**
 * وضع التطوير ما بيفتحش شاشة فاضية: `localhost:5173` بيتفتح بس لما سيرفر التطوير موجود،
 * وDevTools ما بتتفتحش لوحدها.
 * المقيس على 1.7.30 (قارئ H): أي تشغيل غير مغلَّف بيفتح localhost:5173 ويفتح DevTools معاه —
 * مفيش سيرفر ⇒ شاشة فاضية بلا رسالة، ومفيش طلب ⇒ devtools مفتوحة على بيانات المحل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();

if (process.argv[2] === '--child') {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-devwin-'));
  const Module = (await import('node:module')).default;
  const { createRequire } = Module;
  const req = createRequire(import.meta.url);
  const noop = () => {};
  const seen = { loadURL: [], loadFile: [], devTools: 0 };
  class BrowserWindow {
    constructor() {
      this.webContents = {
        on: noop, once: noop, send: noop, setWindowOpenHandler: noop, session: {},
        openDevTools: () => { seen.devTools += 1; },
        executeJavaScript: () => Promise.resolve(false)
      };
    }
    // سيرفر التطوير مش شغّال في الابن: التحميل بيفشل زي ما بيفشل على جهاز بلا `npm run dev`.
    loadURL(u) { seen.loadURL.push(u); return Promise.reject(new Error('ERR_CONNECTION_REFUSED')); }
    loadFile(f) { seen.loadFile.push(f); return Promise.resolve(); }
    isDestroyed() { return false; } destroy() {} show() {} hide() {} once() {} on() {} close() {} focus() {} maximize() {} minimize() {} setMenu() {}
    static getAllWindows() { return []; }
  }
  const app = {
    requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop,
    whenReady: () => Promise.resolve(), getPath: () => userData, getName: () => 'agri',
    getVersion: () => '1.7.31', isPackaged: false, getAppPath: () => ROOT,
    commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop, setAsDefaultProtocolClient: noop
  };
  const electron = {
    app, BrowserWindow,
    ipcMain: { handle: noop, on: noop, once: noop, removeHandler: noop },
    dialog: { showSaveDialog: async () => ({ canceled: true }) },
    shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }),
    Menu: { setApplicationMenu: noop, buildFromTemplate: () => ({}) },
    globalShortcut: { register: noop, unregisterAll: noop },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 800 } }) },
    powerMonitor: { on: noop }, clipboard: {},
    Tray: function () { return { setToolTip: noop, setContextMenu: noop, on: noop }; },
    Notification: function () { return { show: noop }; }
  };
  // قاعدة البيانات الحقيقية محتاجة ABI الإلكترون — في الابن بنستبدلها بوحدة صامتة
  // عشان نوصل لقرار فتح الشاشة (اللي بنقيسه)، مش عشان نختبر القاعدة.
  const dbStub = new Proxy({}, { get: () => () => ({}) });
  const origLoad = Module._load;
  Module._load = function (r) {
    if (r === 'electron') return electron;
    if (typeof r === 'string' && /(^|\.\.?[\\/])(electron[\\/])?db\.cjs$/.test(r)) return dbStub;
    return origLoad.apply(this, arguments);
  };
  req(path.join(ROOT, 'electron', 'main.cjs'));
  await new Promise((r) => setTimeout(r, 1500));
  console.log('RESULT ' + JSON.stringify(seen));
  process.exit(0);
}

const runChild = (env) => {
  const r = spawnSync(process.execPath, [new URL(import.meta.url).pathname, '--child'], {
    encoding: 'utf8',
    env: { ...process.env, VITE_DEV_SERVER_URL: '', AGRI_DEVTOOLS: '', ...env }
  });
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `الابن ما رجّعش نتيجة: ${(r.stdout || '') + (r.stderr || '')}`.slice(0, 400));
  return JSON.parse(line.slice(7));
};

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) سيرفر التطوير مش شغّال ⇒ الشاشة ما تفضلش فاضية (بيفتح dist)', () => {
  const seen = runChild({});
  assert.equal(seen.loadURL.filter((u) => u.includes('localhost:5173')).length, 1, 'ما حاولش يفتح سيرفر التطوير أصلاً');
  assert.ok(seen.loadFile.some((f) => /dist[\\/]index\.html$/.test(f)), 'ما رجعش للمبنى في dist — نافذة فاضية: ' + JSON.stringify(seen.loadFile));
});

test('٢) غير مغلَّف وبلا طلب ⇒ DevTools ما بتتفتحش لوحدها', () => {
  const seen = runChild({});
  assert.equal(seen.devTools, 0, 'DevTools اتفتحت لوحدها');
});

test('٣) ضابط: طلب صريح ⇒ DevTools بتتفتح', () => {
  const seen = runChild({ AGRI_DEVTOOLS: '1' });
  assert.ok(seen.devTools >= 1, 'طلب DevTools الصريح ما اتفتحش');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
