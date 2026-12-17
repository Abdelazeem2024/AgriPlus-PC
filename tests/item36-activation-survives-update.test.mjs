/**
 * بند 36 — التفعيل بيفضل بعد التحديث، مش بيرجع تجربة (بلاغ المالك 11 ديسمبر، الشق الثاني)
 * ====================================================================================
 * البلاغ: «بعد أي تحديث البرنامج بيرجع للتجربة بدل ما يفتكر التفعيل».
 *
 * الحارس بيقيس **مسار الإقلاع الحقيقي** (app.whenReady بيحل، فـsyncDeviceTrialStart و
 * evaluateBootLicenseState في main.cjs بيشتغلوا زي أول ما البرنامج يفتح)، في **عمليات منفصلة** —
 * لأن اللي بيفضل بعد التحديث هو اللي على القرص، مش ذاكرة عملية شغالة:
 *   أ) تفعيل كود WEEK ⇒ إقلاع تاني على نفس مجلد البيانات ⇒ valid (التفعيل افتكره).
 *   ب) قاعدة البيانات ضاعت (زي تحديث استبدل القاعدة) والسجل موجود ⇒ الإقلاع يعيد بناء الصف
 *      من license-record.json ⇒ valid، ومش تجربة.
 *   ج) الصف والسجل ضاعوا الاتنين ⇒ مفيش دليل دفع على الجهاز ⇒ مش valid (الحد الأمين).
 *
 * المدقق الحقيقي بمفتاح اختبار **ثابت** بين العمليات: المرساة في require.cache قبل تحميل
 * main.cjs، والملف على القرص ما بيتغيّرش.
 *
 * التشغيل: node tests/item36-activation-survives-update.test.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const SELF = new URL(import.meta.url).pathname;

if (process.argv[2] === '--child') {
  const mode = process.argv[3];
  const userData = process.argv[4];
  const pub = process.env.TK_PUB, priv = process.env.TK_PRIV;
  const Module = (await import('node:module')).default;
  const signerMod = await import(new URL('./helpers/item36-test-license-signer.mjs', import.meta.url).pathname);
  const anchored = signerMod.installAnchoredLicense(ROOT, pub);
  const noop = () => {};
  const win = new Proxy(function () {}, {
    get: () => noop, apply: () => undefined,
    construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {}, send: noop }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false, show: noop, focus: noop, maximize: noop, minimize: noop, setMenu: noop })
  });
  const app = { requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => Promise.resolve(), getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: true, getAppPath: () => ROOT, commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop, setAsDefaultProtocolClient: noop };
  const electron = { app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }), ipcMain: { handle: (n, f) => { (globalThis.__h = globalThis.__h || {})[n] = f; }, on: noop, once: noop, removeHandler: noop }, dialog: { showSaveDialog: async () => ({ canceled: true }) }, shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }), Menu: { setApplicationMenu: noop }, globalShortcut: { register: noop, unregisterAll: noop }, nativeImage: { createFromPath: () => ({ isEmpty: () => true }) }, screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 800 } }) }, powerMonitor: { on: noop }, clipboard: {}, Tray: function () { return { setToolTip: noop, setContextMenu: noop, on: noop }; }, Notification: function () { return { show: noop }; } };
  const { createRequire } = Module;
  const req = createRequire(import.meta.url);
  const origLoad = Module._load;
  Module._load = function (r) { if (r === 'electron') return electron; return origLoad.apply(this, arguments); };
  req(path.join(ROOT, 'electron', 'main.cjs'));
  const db = req(path.join(ROOT, 'electron', 'db.cjs'));
  const ymd = (d) => String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  await new Promise((r) => setTimeout(r, mode === 'boot' ? 1500 : 500));
  const lic = () => { const d = db.loadAllData(); return { state: d.license.state, canWrite: d.license.canWrite, type: d.license.type, expires: d.license.expiresAt }; };
  if (mode === 'activate') {
    const mid = anchored.getMachineId();
    const payload = anchored.encodePayload({ productId: anchored.PRODUCT_ID, machineId: mid, type: 'WEEK', expiry: '7', firstActivation: ymd(new Date()), reissueCount: 0, issuedAt: ymd(new Date()) });
    const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), priv);
    const code = anchored.CODE_PREFIX + '.' + Buffer.from(payload, 'utf8').toString('base64url') + '.' + sig.toString('base64url');
    const r = await globalThis.__h['license-validate']({}, code, mid);
    console.log('RESULT ' + JSON.stringify({ activated: r.valid === true, ...lic() }));
  } else {
    console.log('RESULT ' + JSON.stringify(lic()));
  }
  process.exit(0);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const env = {
  ...process.env,
  TK_PUB: publicKey.export({ type: 'spki', format: 'pem' }),
  TK_PRIV: privateKey.export({ type: 'pkcs8', format: 'pem' })
};
function child(mode, userData) {
  const r = spawnSync(process.execPath, [SELF, '--child', mode, userData], { env, encoding: 'utf8', cwd: ROOT, timeout: 60000 });
  const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  if (!line) throw new Error('الطفل ما رجّعش نتيجة: ' + String(r.stderr || r.stdout).slice(0, 400));
  return JSON.parse(line.slice(7));
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-upd-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

console.log('\n=== التفعيل بيفضل بعد التحديث ===\n');

const ud = mk();
const act = child('activate', ud);
console.log('      تفعيل: ' + act.state + ' · ' + act.type + ' · ينتهي ' + String(act.expires).slice(0, 10));

test('أ) إقلاع تاني على نفس مجلد البيانات ⇒ التفعيل مفتكر (valid، مش تجربة)', () => {
  const boot = child('boot', ud);
  console.log('      إقلاع: ' + boot.state + ' · ' + boot.type);
  assert.equal(boot.state, 'valid', 'بعد إعادة الفتح: ' + boot.state);
  assert.equal(boot.type, 'temporary', 'النوع: ' + boot.type);
  assert.equal(boot.expires, act.expires, 'تاريخ الانتهاء اتغيّر');
  assert.equal(boot.canWrite, true, 'الكتابة مقفولة بعد إعادة الفتح');
});

test('ب) قاعدة البيانات ضاعت والسجل موجود ⇒ الإقلاع يعيد بناء الصف ويفضل valid', () => {
  const ud2 = mk();
  child('activate', ud2);
  for (const f of fs.readdirSync(path.join(ud2, 'data'))) {
    if (f.startsWith('agri-plus.db')) fs.rmSync(path.join(ud2, 'data', f), { force: true });
  }
  const boot = child('boot', ud2);
  console.log('      إقلاع بعد فقد القاعدة: ' + boot.state + ' · ' + boot.type);
  assert.equal(boot.state, 'valid', 'الصف ما اتعادش بناؤه: ' + boot.state);
  assert.equal(boot.type, 'temporary', 'النوع بعد الإعادة: ' + boot.type);
  assert.equal(boot.canWrite, true, 'الكتابة مقفولة');
});

test('ج) الصف والسجل ضاعوا الاتنين ⇒ مش valid (مفيش دليل دفع على الجهاز)', () => {
  const ud3 = mk();
  child('activate', ud3);
  for (const f of fs.readdirSync(path.join(ud3, 'data'))) {
    if (f.startsWith('agri-plus.db')) fs.rmSync(path.join(ud3, 'data', f), { force: true });
  }
  fs.rmSync(path.join(ud3, 'license-record.json'), { force: true });
  const boot = child('boot', ud3);
  console.log('      إقلاع بعد ضياع الاتنين: ' + boot.state + ' · ' + boot.type);
  assert.notEqual(boot.state, 'valid', 'ادّعى تفعيل مش موجود: ' + boot.state);
});

console.log('\n  النتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل\n');
process.exit(failed ? 1 : 0);
