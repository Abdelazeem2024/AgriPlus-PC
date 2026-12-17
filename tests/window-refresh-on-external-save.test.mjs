/**
 * نافذة تانية حفظت ⇒ الشاشة دي بتعيد التحميل (مفيش رقم قديم للأبد).
 * المقيس على 1.7.30 (قارئ L): البيانات بتتحمّل مرة واحدة عند فتح الشاشة، ومفيش أي إشعار بين
 * النوافذ ⇒ التاب التاني يفضل «١ فاتورة» للأبد والموظف يسجّلها تاني (إدخال مزدوج).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();

if (process.argv[2] === '--child') {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-winrefresh-'));
  const Module = (await import('node:module')).default;
  const { createRequire } = Module;
  const req = createRequire(import.meta.url);
  const noop = () => {};
  const handlers = new Map();
  const sent = [];
  const makeWin = (tag) => ({
    tag,
    webContents: {
      on: noop, once: noop, send: (channel, payload) => sent.push({ to: tag, channel, payload }),
      setWindowOpenHandler: noop, session: {}, openDevTools: noop, executeJavaScript: () => Promise.resolve(false)
    },
    loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(),
    isDestroyed: () => false, destroy: noop, show: noop, hide: noop, once: noop, on: noop, close: noop,
    focus: noop, maximize: noop, minimize: noop, setMenu: noop
  });
  const wins = [makeWin('sender'), makeWin('other')];
  class BrowserWindow {
    constructor() { this.webContents = makeWin('created').webContents; }
    loadFile() { return Promise.resolve(); } loadURL() { return Promise.resolve(); }
    isDestroyed() { return false; } destroy() {} show() {} hide() {} once() {} on() {} close() {} focus() {} maximize() {} minimize() {} setMenu() {}
    static getAllWindows() { return wins; }
  }
  const app = {
    requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop,
    whenReady: () => new Promise(() => {}), // ما بنحتاجش الإقلاع كامل
    getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.31', isPackaged: true,
    getAppPath: () => ROOT, commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop, setAsDefaultProtocolClient: noop
  };
  const electron = {
    app, BrowserWindow,
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: noop, once: noop, removeHandler: noop },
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
  // القاعدة الحقيقية محتاجة ABI الإلكترون — بنستبدلها بوحدة صامتة بتحفظ بنجاح.
  const dbStub = new Proxy({ saveAllData: () => ({ success: true }) }, { get: (t, p) => (p in t ? t[p] : () => ({})) });
  const origLoad = Module._load;
  Module._load = function (r) {
    if (r === 'electron') return electron;
    if (typeof r === 'string' && /(^|\.\.?[\\/])(electron[\\/])?db\.cjs$/.test(r)) return dbStub;
    return origLoad.apply(this, arguments);
  };
  req(path.join(ROOT, 'electron', 'main.cjs'));
  const handler = handlers.get('db-save');
  if (!handler) { console.log('RESULT ' + JSON.stringify({ error: 'no db-save handler' })); process.exit(0); }
  // AGP-157: كل قناة IPC بتتحقق من `event.senderFrame` — النداء الحقيقي من نافذة التطبيق
  // إطاره ملف جوه مجلد البرنامج. النداء من غير إطار (زي ما كان هنا) بيترفض «إطار غير موثوق»
  // قبل ما يوصل للحفظ، فالحارس كان بيقيس بوابة الأمان مش إشعار النوافذ.
  const appFrame = { url: 'file://' + path.join(ROOT, 'dist', 'index.html') };
  const result = await handler({ sender: wins[0].webContents, senderFrame: appFrame }, { invoices: [] }, {});
  await new Promise((r) => setTimeout(r, 50));
  console.log('RESULT ' + JSON.stringify({ result, sent }));
  process.exit(0);
}

const runChild = () => {
  const r = spawnSync(process.execPath, [new URL(import.meta.url).pathname, '--child'], { encoding: 'utf8' });
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `الابن ما رجّعش نتيجة: ${((r.stdout || '') + (r.stderr || '')).slice(0, 400)}`);
  return JSON.parse(line.slice(7));
};

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) بعد حفظ ناجح: النافذة التانية بتتبلّغ والنافذة اللي حفظت لأ', () => {
  const out = runChild();
  assert.ok(!out.error, out.error);
  assert.equal(out.result.success, true);
  const channels = out.sent.map((s) => s.channel);
  assert.ok(channels.includes('db-changed-external'), 'مفيش إشعار بين النوافذ: ' + JSON.stringify(out.sent));
  assert.equal(out.sent.filter((s) => s.to === 'other' && s.channel === 'db-changed-external').length, 1, 'النافذة التانية ما اتبلّغتش');
  assert.equal(out.sent.filter((s) => s.to === 'sender').length, 0, 'النافذة اللي حفظت اتبلّغت (بتعمل تحميل زيادة)');
});

test('٢) الواجهة بتسمع الإشعار (preload + الاشتراك في الشاشة)', () => {
  const preload = fs.readFileSync(path.join(ROOT, 'electron', 'preload.cjs'), 'utf8');
  assert.match(preload, /onDbChangedExternal/, 'preload مش بيعرّض الإشعار');
  assert.match(preload, /'db-changed-external'/, 'preload مش بيسمع القناة');
  const ctx = fs.readFileSync(path.join(ROOT, 'src', 'store', 'AppContext.tsx'), 'utf8');
  assert.match(ctx, /onDbChangedExternal/, 'الشاشة مش بتشترك في الإشعار');
  assert.match(ctx, /loadDataAsync\(\)/, 'الشاشة مش بتعيد التحميل');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
