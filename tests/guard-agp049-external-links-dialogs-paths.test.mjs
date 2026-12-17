/**
 * AGP-049 (مقاس المشرف ٣:٣٧) — «فتح روابط وحوارات ومسارات أوسع من الحاجة».
 *
 * المقيس على `62dc04da6520`: `open-external` كان بيرفض http/javascript بس، وبيفتح
 * `https://localhost:5173/admin` و`https://127.0.0.1:9000/` و`https://user:pass@evil.example/x`.
 * والحوارات كانت بتاخد `options` من الـrenderer كما هي (`defaultPath` على أي مكان + خصائص غير
 * مدعومة)، وفحص مسار النسخ كان معجمياً فـsymlink/junction بيخرج بره مجلد التثبيت.
 *
 * الحارس بينادي المعالجات الحقيقية من `main.cjs` (مش دوال مساعدة) وبيقرا قراراتها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agp049-'));
const installDir = path.join(work, 'ProgramFiles', 'AgriPlus');
const userData = path.join(work, 'userData');
fs.mkdirSync(installDir, { recursive: true });
fs.mkdirSync(userData, { recursive: true });

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const handlers = {};
const noop = () => {};
const opened = [];
const dialogCalls = [];
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}),
  getPath: (k) => (k === 'exe' ? path.join(installDir, 'Agri Plus.exe') : k === 'userData' ? userData : work),
  getName: () => 'agri', getVersion: () => '1.7.40', isPackaged: true, getAppPath: () => ROOT,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const shell = { openExternal: async (u) => { opened.push(u); } };
const dialog = {
  showSaveDialog: async (_w, opts) => { dialogCalls.push({ kind: 'save', opts }); return { canceled: true }; },
  showOpenDialog: async (_w, opts) => { dialogCalls.push({ kind: 'open', opts }); return { canceled: true }; }
};
const win = new Proxy(function () {}, { get: () => noop, apply: () => undefined, construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {} }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false }) });
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog, shell, session: { defaultSession: {} }, Menu: { setApplicationMenu: noop },
  globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};
const Module = (await import('node:module')).default;
const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return electron; return origLoad.apply(this, arguments); };
try { require(path.join(ROOT, 'electron', 'main.cjs')); } finally { Module._load = origLoad; }

const open = handlers['open-external'];
assert.equal(typeof open, 'function', 'معالج open-external مش مسجّل');
const sender = { senderFrame: { url: 'file://' + path.join(ROOT, 'dist', 'index.html') } };

// ── (١) الروابط: المحلي والداخلي وبيانات الاعتماد مرفوضة، والنطاق العادي بيفتح
const cases = [
  ['https://localhost:5173/admin', false, 'localhost بمنفذ'],
  ['https://127.0.0.1:9000/', false, 'loopback بمنفذ'],
  ['https://127.0.0.1/', false, 'loopback بلا منفذ'],
  ['https://user:pass@evil.example/x', false, 'بيانات اعتماد في الرابط'],
  ['https://192.168.1.5/admin', false, 'شبكة داخلية'],
  ['https://evil.example:8443/x', false, 'منفذ غير ٤٤٣'],
  ['https://www.facebook.com/share/abc', true, 'نطاق عادي'],
  ['http://example.com/x', false, 'http'],
  ['javascript:alert(1)', false, 'javascript']
];
for (const [url, shouldOpen, label] of cases) {
  opened.length = 0;
  const res = await open(sender, url);
  eq(`رابط ${label} ⇒ ${shouldOpen ? 'يفتح' : 'مرفوض'}`, [!!res.success, opened.length === (shouldOpen ? 1 : 0)], [shouldOpen, true]);
}

// ── (٢) الحوارات: خيارات الـrenderer بتتنقّى قبل ما توصل لـdialog
dialogCalls.length = 0;
await handlers['save-file-dialog'](sender, {
  title: 'حفظ',
  defaultPath: process.platform === 'win32' ? 'C:\\Windows\\System32\\x.pdf' : '/etc/passwd',
  filters: [{ name: 'PDF', extensions: ['pdf'] }, { name: 'شر', extensions: ['../../etc'] }],
  properties: ['showOverwriteConfirmation', 'openFile', 'evilProp']
});
const saveOpts = (dialogCalls[0] || {}).opts || {};
console.log('  خيارات الحوار بعد التنقية: ' + JSON.stringify(saveOpts));
eq('١) defaultPath بره مجلدات المستخدم اترمي', saveOpts.defaultPath === undefined, true);
eq('٢) مرشّح بامتداد فيه مسار اترمي', (saveOpts.filters || []).every((f) => f.extensions.every((e) => /^[A-Za-z0-9*]+$/.test(e))), true);
eq('٣) خاصية غير مدعومة اترمت وخاصية الحفظ الشرعية فضلت', saveOpts.properties, ['showOverwriteConfirmation']);

// ── (٣) المسارات: symlink اسمه بره ومحتواه جوه مجلد التثبيت ⇒ مرفوض
const guard = require(path.join(ROOT, 'electron', 'backupPathGuard.cjs'));
const isInside = (child, parent) => {
  const c = path.resolve(child); const p = path.resolve(parent);
  return c === p || c.startsWith(p + path.sep);
};
let linkMade = false;
try {
  fs.symlinkSync(installDir, path.join(work, 'sneaky'), 'dir');
  linkMade = true;
} catch { linkMade = false; }
if (linkMade) {
  const lexical = path.join(work, 'sneaky');
  eq('٤) الفحص المعجمي لوحده بيقول «بره» (وده العيب)', isInside(lexical, installDir), false);
  const refusal = guard.backupPathRefusal(lexical, installDir, isInside);
  eq('٥) والفحص الحقيقي بيرفض المسار اللي بيشاور على مجلد التثبيت', typeof refusal === 'string' && refusal.length > 0, true);
} else {
  console.log('  ⏭ النظام مش بيسمح بعمل symlink — الفحص ٤ و٥ متخطّيين بالاسم');
}

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
