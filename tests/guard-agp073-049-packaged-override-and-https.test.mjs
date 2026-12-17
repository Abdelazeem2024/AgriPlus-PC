/**
 * AGP-073 + AGP-049 (مقاس المشرف ١١:٣١).
 *
 * ٠٧٣: `AGRI_DISK_FREE_OVERRIDE` كان بيغيّر قرار المساحة بلا قيد في النسخة المحزَّمة — متغيّر بيئة
 *      على جهاز العميل يعدّي استعادة أكبر من القرص أو يمنع نسخة مشروعة. المقيس: في المحزَّم
 *      التجاوز بيتجاهَل، وفي غير المحزَّم بيشتغل (عشان القياس يفضل ممكن).
 * ٠٤٩: `open-external` كان بيقبل `http:` — أي رابط من محتوى مستورد يفتح اتصال غير مشفّر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ٠٧٣ — الوحدة بتقرا العلامة عند النداء
const archive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agp073-'));
process.env.AGRI_DISK_FREE_OVERRIDE = String(64 * 1024 * 1024 * 1024); // ٦٤ جيجا كذب
process.env.AGRI_PACKAGED = '0';
const devCeiling = archive.restoreInputCeiling ? archive.restoreInputCeiling() : null;
process.env.AGRI_PACKAGED = '1';
const packagedCeiling = archive.restoreInputCeiling ? archive.restoreInputCeiling() : null;
console.log('  سقف الاستعادة: تطوير=', devCeiling, '· محزَّم=', packagedCeiling);
// السقف = ٩٠٪ من المساحة المعلنة (٦٤ جيجا ⇒ ~٦١.٨ جيجا) بحد أقصى ١٠٠ جيجا
const expectedDev = Math.floor(64 * 1024 * 1024 * 1024 * 0.9);
eq('١) في التطوير التجاوز شغّال (السقف = ٩٠٪ من ٦٤ جيجا)', devCeiling, expectedDev);
eq('٢) في المحزَّم التجاوز بيتجاهَل (السقف مش ٦٤ جيجا ولا ٩٠٪ منها)', devCeiling !== packagedCeiling, true);
delete process.env.AGRI_DISK_FREE_OVERRIDE;
delete process.env.AGRI_PACKAGED;

// ٠٤٩ — open-external
const handlers = {};
const noop = () => {};
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}),
  getPath: () => work, getName: () => 'agri', getVersion: () => '1.7.40', isPackaged: true, getAppPath: () => ROOT,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const opened = [];
const shell = { openExternal: async (u) => { opened.push(u); } };
const win = new Proxy(function () {}, { get: () => noop, apply: () => undefined, construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {} }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false }) });
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: {}, shell, session: { defaultSession: {} }, Menu: { setApplicationMenu: noop },
  globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};
const Module = require('node:module');
const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return electron; return origLoad.apply(this, arguments); };
try { require(path.join(ROOT, 'electron', 'main.cjs')); } finally { Module._load = origLoad; }

const open = handlers['open-external'];
assert.equal(typeof open, 'function', 'معالج open-external مش مسجّل');
const trusted = { senderFrame: { url: 'file://' + path.join(ROOT, 'dist', 'index.html') } };
const resHttp = await open(trusted, 'http://example.com/x');
const resHttps = await open(trusted, 'https://example.com/x');
const resFile = await open(trusted, 'file:///etc/passwd');
console.log('  ردود open-external:', JSON.stringify({ http: resHttp, https: resHttps, file: resFile }), '· المفتوح:', JSON.stringify(opened));
eq('٣) http مرفوض', resHttp && resHttp.success, false);
eq('٤) file مرفوض', resFile && resFile.success, false);
eq('٥) https بيعدّي', resHttps && resHttps.success, true);
eq('٦) ومفيش اتصال غير مشفّر اتفتح', opened.every((u) => u.startsWith('https://')), true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
