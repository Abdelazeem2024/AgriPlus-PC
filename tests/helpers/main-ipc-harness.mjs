/**
 * هارنس قناة الـIPC بتاعة العملية الرئيسية: بيحمّل `electron/main.cjs` **الحقيقي** بستَب لـ`electron`،
 * وبيسجّل اللي بيوصل لـ`webContents.printToPDF`.
 *
 * السبب: حارس بيحوّل الوحدات بنفسه بيقيس نفسه. اللي لازم يتقاس هو **الرقم اللي المنتج بيبعته
 * لإلكترون** — و`printToPDF` بيقرا `pageSize` **بالبوصة**. أي تحويل في التست بيخفي عيب الوحدة.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

let cached = null;
/** مرة واحدة لكل عملية: `main.cjs` بيفضل في كاش `require`، فإعادة التحميل بتلاقي الـhandlers فاضية. */
export async function loadMainIpc() {
  if (cached) return cached;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-mainipc-'));
  const handlers = new Map();
  const listeners = new Map();      // ipcMain.on — أحداث متزامنة زي show-confirm-sync
  const messageBoxCalls = [];       // خيارات dialog.showMessageBoxSync كما وصلت لإلكترون
  let messageBoxResult = 0;
  const printToPDFCalls = [];
  const printCalls = [];
  const windows = [];

  class BrowserWindow {
    constructor(opts) {
      windows.push(this);
      this.opts = opts;
      this.destroyed = false;
      this.webContents = {
        printToPDF: async (o) => { printToPDFCalls.push(o); return Buffer.from('%PDF-1.4 stub'); },
        // مسار الطباعة على طابعة (`print-html-report`) — مش بينتج PDF، وبنمسك خياراته زي ما هي.
        print: (o, cb) => { printCalls.push(o); if (cb) cb(true, ''); },
        loadFile: async () => {}, loadURL: async () => {}, executeJavaScript: async () => false,
        on: () => {}, once: () => {}, send: () => {}, setWindowOpenHandler: () => {},
        setZoomFactor: () => {}, openDevTools: () => {}
      };
    }
    loadFile() { return Promise.resolve(); }
    loadURL() { return Promise.resolve(); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
    show() {} hide() {} once() {} on() {} close() {} focus() {}
  }

  const stub = {
    app: {
      commandLine: { appendSwitch: () => {}, appendArgument: () => {} },
      whenReady: () => Promise.resolve(),
      on: () => {}, once: () => {}, quit: () => {},
      getPath: () => tmp,
      getName: () => 'agri-plus', getVersion: () => '1.7.6',
      isPackaged: false, getAppPath: () => ROOT,
      requestSingleInstanceLock: () => true, setAppUserModelId: () => {}
    },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => listeners.set(name, fn), once: () => {}, removeHandler: () => {} },
    dialog: {
      showSaveDialog: async () => ({ canceled: false, filePath: path.join(tmp, 'out.pdf') }),
      showMessageBoxSync: (_win, opts) => { messageBoxCalls.push(opts); return messageBoxResult; },
      showOpenDialog: async () => ({ canceled: true })
    },
    BrowserWindow,
    shell: { openExternal: () => {} },
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
    session: {
      defaultSession: {
        setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {},
        setDisplayMediaRequestHandler: () => {},
        webRequest: { onHeadersReceived: () => {}, onBeforeRequest: () => {} },
        protocol: { handle: () => {} }
      }
    },
    protocol: { handle: () => {}, registerSchemesAsPrivileged: () => {} },
    nativeTheme: { on: () => {}, shouldUseDarkColors: false },
    // `updates/desktop.cjs` بيسجّل على powerMonitor وبيقرا net.isOnline عند الإقلاع —
    // غيابهم كان بيوقع startDesktopUpdates وبيطبع «Desktop updater disabled».
    powerMonitor: { on: () => {} },
    net: { isOnline: () => false },
    Tray: class {}, Notification: class { show() {} }
  };

  const originalLoad = Module._load;
  // الستَب بيفضل مركّب للعملية كلها: `main.cjs` بيحمّل `db.cjs` عند أول استخدام (مش عند التحميل)،
  // و`db.cjs` بينادي `require('electron')` ساعتها. لو رجّعنا `Module._load` بدري، النداء ده بيقع.
  Module._load = function (request, ...rest) {
    if (request === 'electron') return stub;
    return originalLoad.call(this, request, ...rest);
  };
  require(path.join(ROOT, 'electron', 'main.cjs'));
  // `whenReady` بيتنفّذ في ميكروتاسك — بنستنى دورة واحدة عشان كل الـhandlers تتسجّل.
  await new Promise((r) => setTimeout(r, 50));

  cached = {
    tmp,
    handlers: [...handlers.keys()],
    /** يبعت حدث متزامن حقيقي (`ipcMain.on`) ويرجّع event.returnValue اللي main كتبه. */
    emit(name, payload) {
      const fn = listeners.get(name);
      if (!fn) throw new Error('مفيش مستمع اسمه ' + name + ' — المتاح: ' + [...listeners.keys()].join(', '));
      const event = { returnValue: undefined };
      fn(event, payload);
      return event.returnValue;
    },
    /** آخر خيارات showMessageBoxSync اللي وصلت لإلكترون + التحكم في الجواب. */
    lastMessageBox() { return messageBoxCalls[messageBoxCalls.length - 1] || null; },
    setMessageBoxResult(n) { messageBoxResult = n; },
    messageBoxCalls,
    /**
     * بينادي handler حقيقي بحدث IPC **بشكل اللي بنحدده** — لازم لقياس فحص المُرسِل
     * (`ipcSenderIsTrusted`): الحارس لازم يبعت إطاراً غريباً وإطار التطبيق نفسه.
     */
    async callWith(event, name, ...args) {
      const h = handlers.get(name);
      if (!h) throw new Error('مفيش handler اسمه ' + name + ' — المتاح: ' + [...handlers.keys()].join(', '));
      return h(event, ...args);
    },
    /**
     * webContents بتاع نافذة البرنامج الرئيسية كما أنشأها main.cjs — فحص المُرسِل
     * (`ipcSenderIsTrusted`) بيرفض أي `sender` غيرها، فالحارس اللي بيقيس قبول
     * إطار التطبيق لازم يبعت دي نفسها، مش كائن وهمي.
     */
    mainWebContents() {
      const win = windows.find((w) => w.opts && w.opts.width === 1400) || windows[windows.length - 1];
      if (!win) throw new Error('main.cjs ما أنشأش أي نافذة');
      return win.webContents;
    },
    /** أسماء القنوات المسجّلة عبر `ipcMain.handle` كما وصلت لإلكترون. */
    channels() { return [...handlers.keys()]; },
    /** بينادي handler حقيقي ويحتفظ بخيارات printToPDF اللي وصلت لإلكترون. */
    async call(name, ...args) {
      const h = handlers.get(name);
      if (!h) throw new Error('مفيش handler اسمه ' + name + ' — المتاح: ' + [...handlers.keys()].join(', '));
      printToPDFCalls.length = 0;
      printCalls.length = 0;
      const res = await h({}, ...args);
      return { res, printOptions: printToPDFCalls[0] || null, printerOptions: printCalls[0] || null };
    }
  };
  return cached;
}
