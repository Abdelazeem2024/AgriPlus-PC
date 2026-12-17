/**
 * الإقلاع بيسجّل `last_seen_at` — مش بس لما حد يدخل كود.
 *
 * المقيس على 1.7.30 (قارئ K، يمنع التسليم): `electron/main.cjs:221` كان بيقرا `currentMachineId`
 * قبل تعريفه في `:233` ⇒ `ReferenceError: Cannot access before initialization` في **كل إقلاع**،
 * مبلوع في `console.warn`. الأثر: `touchLicenseLastSeen` ما بيتنفّذش عند الإقلاع ⇒ ترخيص سنوي
 * لعميل رجّع ساعة الجهاز ما بيتكشفش والترخيص بيتمدد مجاناً.
 *
 * الحارس بيقيس النتيجة: بعد إقلاع حقيقي لبرنامج مفعّل، `readLicenseLastSeen()` لازم يكون فيه وقت.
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
  const win = new Proxy(function () {}, { get: () => noop, apply: () => undefined,
    construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {}, send: noop, openDevTools: noop, toggleDevTools: noop }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false, show: noop, focus: noop, maximize: noop, minimize: noop, setMenu: noop }) });
  const app = { requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => Promise.resolve(), getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.30', isPackaged: true, getAppPath: () => ROOT, commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop, setAsDefaultProtocolClient: noop };
  const electron = { app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }), ipcMain: { handle: (n, f) => { (globalThis.__h = globalThis.__h || {})[n] = f; }, on: noop, once: noop, removeHandler: noop }, dialog: { showSaveDialog: async () => ({ canceled: true }) }, shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }), Menu: { setApplicationMenu: noop }, globalShortcut: { register: noop, unregisterAll: noop }, nativeImage: { createFromPath: () => ({ isEmpty: () => true }) }, screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 800 } }) }, powerMonitor: { on: noop }, clipboard: {}, Tray: function () { return { setToolTip: noop, setContextMenu: noop, on: noop }; }, Notification: function () { return { show: noop }; } };
  const { createRequire } = Module;
  const req = createRequire(import.meta.url);
  const origLoad = Module._load;
  Module._load = function (r) { if (r === 'electron') return electron; return origLoad.apply(this, arguments); };
  req(path.join(ROOT, 'electron', 'main.cjs'));
  const db = req(path.join(ROOT, 'electron', 'db.cjs'));
  const ymd = (d) => String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  await new Promise((r) => setTimeout(r, 1200));
  if (mode === 'activate') {
    const mid = anchored.getMachineId();
    const payload = anchored.encodePayload({ productId: anchored.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: ymd(new Date()), reissueCount: 0, issuedAt: ymd(new Date()) });
    const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), priv);
    const code = anchored.CODE_PREFIX + '.' + Buffer.from(payload, 'utf8').toString('base64url') + '.' + sig.toString('base64url');
    const r = await globalThis.__h['license-validate']({}, code, mid);
    console.log('RESULT ' + JSON.stringify({ activated: r.valid === true }));
    process.exit(0);
  }
  console.log('RESULT ' + JSON.stringify({ lastSeen: db.readLicenseLastSeen ? db.readLicenseLastSeen() : 'not_exported', state: db.licenseGate().state }));
  process.exit(0);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const env = { ...process.env, TK_PUB: publicKey.export({ type: 'spki', format: 'pem' }), TK_PRIV: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-lastseen-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });
const child = (mode, ud) => {
  const r = spawnSync(process.execPath, [SELF, '--child', mode, ud], { env, encoding: 'utf8', cwd: ROOT, timeout: 90000 });
  const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  if (!line) throw new Error('الطفل ما رجّعش نتيجة: ' + String(r.stderr || r.stdout).slice(0, 300));
  return JSON.parse(line.slice(7));
};

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) إقلاع حقيقي بعد التفعيل بيسجّل last_seen_at', () => {
  const ud = mk();
  const act = child('activate', ud);
  assert.equal(act.activated, true, 'التفعيل ما نجحش');
  const boot = child('boot', ud);
  assert.notEqual(boot.lastSeen, null, 'last_seen_at فاضي بعد الإقلاع — الإقلاع بيرمي قبل التسجيل');
  assert.notEqual(boot.lastSeen, 'not_exported', 'readLicenseLastSeen مش مُصدَّر');
  const ms = Number(boot.lastSeen) || Date.parse(String(boot.lastSeen));
  assert.ok(Number.isFinite(ms) && ms > 0, 'last_seen_at مش وقت صالح: ' + boot.lastSeen);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
