/**
 * AGP-157 (مقاس المشرف ١١:٣١): ٦٠ `ipcMain.handle` وصفر تحقق من مصدر النداء.
 *
 * العيب: أي إطار محمَّل في النافذة (إعلان/iframe/محتوى من ملف مستورد) كان يقدر ينادي `dbSave`
 * و`authClearAllData` و`dbImportJson`. القاعدة: كل قناة بتتحقق من `event.senderFrame` قبل أي شغل،
 * والنداء من إطار مش إطار البرنامج بيترفض برسالة مسمّاة.
 *
 * الحارس بيحمّل `main.cjs` الحقيقي ببديل Electron، وبينادي **كل** قناة مسجّلة بإطار معادي
 * وبيتأكد إنها رفضت، وبيتأكد إن إطار البرنامج نفسه بيعدّي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agp157-'));
const handlers = {};
const noop = () => {};
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}),
  getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.40', isPackaged: true, getAppPath: () => ROOT,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const win = new Proxy(function () {}, {
  get: () => noop,
  apply: () => undefined,
  construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {} }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false })
});
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: {}, shell: {}, session: { defaultSession: {} }, Menu: { setApplicationMenu: noop },
  globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};
const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return electron; return origLoad.apply(this, arguments); };
try {
  require(path.join(ROOT, 'electron', 'main.cjs'));
} finally {
  Module._load = origLoad;
}

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const channels = Object.keys(handlers);
console.log('  عدد القنوات المسجّلة:', channels.length);
eq('٠) القنوات اتسجّلت', channels.length > 40, true);

const hostile = { senderFrame: { url: 'https://evil.example/ads.html' } };
const fileOutside = { senderFrame: { url: 'file:///tmp/evil.html' } };
const ours = { senderFrame: { url: 'file://' + path.join(ROOT, 'dist', 'index.html') } };

const refused = (res) => !!(res && typeof res === 'object' && res.success === false && /غير موثوق/.test(String(res.error || res.message || '')));

const notRefused = [];
for (const ch of channels) {
  let res;
  try { res = handlers[ch](hostile); } catch { res = null; }
  if (!refused(res)) notRefused.push(ch);
}
console.log('  قنوات ما رفضتش إطار خارجي:', notRefused.slice(0, 8).join(', ') || '(مفيش)');
eq('١) كل قناة بترفض نداء من إطار ويب خارجي', notRefused.length, 0);

const notRefusedFile = [];
for (const ch of channels) {
  let res;
  try { res = handlers[ch](fileOutside); } catch { res = null; }
  if (!refused(res)) notRefusedFile.push(ch);
}
eq('٢) وملف خارج مجلد البرنامج مرفوض كمان', notRefusedFile.length, 0);

// إطار البرنامج نفسه بيعدّي البوابة (مش لازم المعالج نفسه ينجح — بس مش يترفض كمصدر)
const sample = channels.find((c) => /license-read|get-machine-id|app-info|db-init/i.test(c)) || channels[0];
let sampleRes = null;
try { sampleRes = handlers[sample](ours); } catch { sampleRes = null; }
console.log('  قناة العينة:', sample, '· الرد:', JSON.stringify(sampleRes).slice(0, 120));
eq('٣) إطار البرنامج بيعدّي البوابة', refused(sampleRes), false);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
