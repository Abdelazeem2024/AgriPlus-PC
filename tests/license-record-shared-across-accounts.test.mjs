/**
 * سجل الترخيص في مكان مشترك على الجهاز — والحساب التاني ما بيتفعّلش تلقائيًا (قرار ١٦ ديسمبر).
 * ==================================================================================
 * بلاغ المالك (١٢ ديسمبر): «بعد تحديث طلب كود تفعيل جديد» ونفس بصمة الجهاز، والكود دائم (PERM).
 *
 * السبب المقاس: الكود بيتخزن في `license.license_code` جوه قاعدة `userData` وفي
 * `<userData>/license-record.json` — و`userData` = `%APPDATA%\<اسم التطبيق>`، **لكل حساب ويندوز
 * لوحده**. البصمة بتتحسب من العتاد والاسم (`getMachineId`)، فبتفضل زي ما هي، والبرنامج يقرا
 * مجلداً فاضياً ⇒ `code_missing` ⇒ يطلب كوداً من عميل دافع.
 *
 * الحارس بيقيس مسار الإقلاع الحقيقي (`main.cjs` + `app.whenReady`) في عمليات منفصلة، بمفتاح
 * اختبار **مؤقت** مولَّد جوه الاختبار (مش مفتاح المالك)، والمكان المشترك بيتحدّد بتجاوز صريح
 * (`AGRI_SHARED_STATE_DIR`) عشان المسار يتقاس على أي نظام.
 *
 * **قرار المالك ١٦ ديسمبر:** تفعيل واحد لكل جهاز/حساب — مفيش دعم حسابين ويندوز على نفس الجهاز،
 * وبلا أي تغيير في الربط أو التوقيع. من بعد PC-004 بصمة الجهاز هوية عشوائية لكل حساب ويندوز
 * (`%APPDATA%\agri-plus\device-identity.bin`)، فالحساب التاني بصمته مختلفة والكود الموقّع
 * للأول ما بيتحققش له. الحارس بقى يقيس **السلوك المتفق عليه**: حساب تاني ما بيتفعّلش تلقائيًا —
 * بيدخل مهلة إعادة تفعيل (`needs_reactivation`، كتابة كاملة ١٤ يوم) وبعدها كود.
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
    construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {}, send: noop, openDevTools: noop, toggleDevTools: noop, closeDevTools: noop, isDevToolsOpened: () => false }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false, show: noop, focus: noop, maximize: noop, minimize: noop, setMenu: noop, openDevTools: noop, toggleDevTools: noop })
  });
  const app = { requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => Promise.resolve(), getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.29', isPackaged: false, getAppPath: () => ROOT, commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop, setAsDefaultProtocolClient: noop };
  const electron = { app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }), ipcMain: { handle: (n, f) => { (globalThis.__h = globalThis.__h || {})[n] = f; }, on: noop, once: noop, removeHandler: noop }, dialog: { showSaveDialog: async () => ({ canceled: true }) }, shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }), Menu: { setApplicationMenu: noop }, globalShortcut: { register: noop, unregisterAll: noop }, nativeImage: { createFromPath: () => ({ isEmpty: () => true }) }, screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 800 } }) }, powerMonitor: { on: noop }, clipboard: {}, Tray: function () { return { setToolTip: noop, setContextMenu: noop, on: noop }; }, Notification: function () { return { show: noop }; } };
  const { createRequire } = Module;
  const req = createRequire(import.meta.url);
  const origLoad = Module._load;
  Module._load = function (r) { if (r === 'electron') return electron; return origLoad.apply(this, arguments); };
  req(path.join(ROOT, 'electron', 'main.cjs'));
  const db = req(path.join(ROOT, 'electron', 'db.cjs'));
  const record = req(path.join(ROOT, 'electron', 'licenseRecord.cjs'));
  const ymd = (d) => String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  await new Promise((r) => setTimeout(r, mode === 'boot' ? 1500 : 500));
  const lic = () => { const d = db.loadAllData(); return { state: d.license.state, canWrite: d.license.canWrite, type: d.license.type }; };
  if (mode === 'activate') {
    const mid = anchored.getMachineId();
    const payload = anchored.encodePayload({ productId: anchored.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: ymd(new Date()), reissueCount: 0, issuedAt: ymd(new Date()) });
    const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), priv);
    const code = anchored.CODE_PREFIX + '.' + Buffer.from(payload, 'utf8').toString('base64url') + '.' + sig.toString('base64url');
    const r = await globalThis.__h['license-validate']({}, code, mid);
    console.log('RESULT ' + JSON.stringify({ activated: r.valid === true, wroteTo: record.lastWriteDir, ...lic() }));
  } else {
    console.log('RESULT ' + JSON.stringify(lic()));
  }
  process.exit(0);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const baseEnv = {
  ...process.env,
  TK_PUB: publicKey.export({ type: 'spki', format: 'pem' }),
  TK_PRIV: privateKey.export({ type: 'pkcs8', format: 'pem' })
};
const dirs = [];
const mk = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-shared-' + tag + '-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

function child(mode, userData, sharedDir) {
  const env = { ...baseEnv };
  if (sharedDir) env.AGRI_SHARED_STATE_DIR = sharedDir;
  else delete env.AGRI_SHARED_STATE_DIR;
  const r = spawnSync(process.execPath, [SELF, '--child', mode, userData], { env, encoding: 'utf8', cwd: ROOT, timeout: 90000 });
  const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  if (!line) throw new Error('الطفل ما رجّعش نتيجة: ' + String(r.stderr || r.stdout).slice(0, 400));
  return JSON.parse(line.slice(7));
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

console.log('\n=== سجل الترخيص مشترك على الجهاز ===\n');

// حساب ويندوز أول: تفعيل بكود دائم، والمكان المشترك متاح.
const shared = mk('shared');
const ud1 = mk('ud1');
const act = child('activate', ud1, shared);
console.log('      تفعيل: ' + act.state + ' · كتب في ' + String(act.wroteTo));

test('١) التفعيل بيكتب السجل في المكان المشترك على الجهاز', () => {
  assert.equal(act.activated, true, 'التفعيل ما نجحش: ' + JSON.stringify(act));
  assert.equal(act.wroteTo, 'shared', 'الكتابة رجعت "' + String(act.wroteTo) + '" بدل shared');
  assert.ok(fs.existsSync(path.join(shared, 'license-record.json')), 'مفيش license-record.json في المكان المشترك');
});

// حساب ويندوز تاني: مجلد تعريف فاضي تماماً، نفس الجهاز ونفس المكان المشترك.
const ud2 = mk('ud2');
test('٢) حساب ويندوز تاني (userData فاضي) ⇒ مش valid تلقائيًا: مهلة إعادة تفعيل وبعدها كود', () => {
  const boot = child('boot', ud2, shared);
  console.log('      حساب تاني: ' + boot.state + ' · كتابة ' + boot.canWrite);
  assert.notEqual(boot.state, 'valid', 'حساب ويندوز تاني اتفعّل تلقائيًا — القرار: تفعيل واحد لكل جهاز/حساب');
  assert.equal(boot.state, 'needs_reactivation', 'الحالة "' + boot.state + '" مش needs_reactivation');
  assert.equal(boot.canWrite, true, 'المهلة مالهاش كتابة — العميل هيتقفل قبل ما يدخل كود');
});

test('٣) الحساب التاني حتى بعد مسح ملفه الشخصي: لسه مش valid (المشترك شايل كود مش بتاعه)', () => {
  const personal = path.join(ud2, 'license-record.json');
  if (fs.existsSync(personal)) fs.rmSync(personal);
  const boot = child('boot', ud2, shared);
  assert.notEqual(boot.state, 'valid', 'مسح الملف الشخصي فعّل الحساب التاني — القرار عكسه');
  assert.equal(boot.state, 'needs_reactivation', 'الحالة "' + boot.state + '" مش needs_reactivation');
});

test('٤) المكان المشترك مش قابل للكتابة ⇒ البرنامج بيكتب في ملف الحساب ويفضل valid', () => {
  const roShared = mk('ro');
  fs.mkdirSync(roShared, { recursive: true });
  try { fs.chmodSync(roShared, 0o500); } catch { /* ويندوز */ }
  const ud3 = mk('ud3');
  let act3;
  try {
    act3 = child('activate', ud3, roShared);
  } finally {
    try { fs.chmodSync(roShared, 0o700); } catch { /* ignore */ }
  }
  assert.equal(act3.activated, true, 'التفعيل ما نجحش والمشترك مقفول: ' + JSON.stringify(act3));
  assert.equal(act3.wroteTo, 'personal', 'الكتابة ما رجعتش للشخصي: ' + String(act3.wroteTo));
  const boot3 = child('boot', ud3, roShared);
  assert.equal(boot3.state, 'valid', 'الحالة بعد الكتابة في الشخصي "' + boot3.state + '"');
});

test('٥) الشخصي فيه كود والمشترك فاضي ⇒ إقلاع واحد ينقل الكود للمشترك ويسجّل الترحيل', () => {
  const shared5 = mk('shared5');
  const ud5 = mk('ud5');
  const a5 = child('activate', ud5, shared5);
  assert.equal(a5.activated, true, 'التفعيل ما نجحش: ' + JSON.stringify(a5));
  // نمحو المشترك كأنه ما كانش موجود (حالة ما قبل 1.7.29) — الكود فضل في ملف الحساب بس.
  fs.rmSync(path.join(shared5, 'license-record.json'), { force: true });
  assert.ok(fs.existsSync(path.join(ud5, 'license-record.json')), 'مفيش ملف شخصي بعد التفعيل');
  const boot5 = child('boot', ud5, shared5);
  assert.equal(boot5.state, 'valid', 'الحالة بعد الترحيل "' + boot5.state + '"');
  const sharedRec = JSON.parse(fs.readFileSync(path.join(shared5, 'license-record.json'), 'utf8'));
  assert.ok(sharedRec.licenseCodeEnc && !sharedRec.licenseCode, 'المشترك لسه بلا كود مشفّر بعد الإقلاع');
  assert.equal(sharedRec.recordSync && sharedRec.recordSync.migratedTo, 'shared', 'الترحيل مش مسجَّل في السجل');
  assert.ok(sharedRec.recordSync && sharedRec.recordSync.migratedAt, 'الترحيل بلا تاريخ');
  // بعد الترحيل: المشترك هو المرجع — مسح الملف الشخصي ما بيأثرش.
  fs.rmSync(path.join(ud5, 'license-record.json'), { force: true });
  const boot5b = child('boot', ud5, shared5);
  assert.equal(boot5b.state, 'valid', 'بعد مسح الشخصي الحالة "' + boot5b.state + '"');
});

test('٦) المشترك مقفول وقت التفعيل ⇒ إقلاع تالٍ والمشترك متاح ينقل الكود (مفيش «اتساب في مكان واحد»)', () => {
  const shared6 = mk('shared6');
  const ud6 = mk('ud6');
  fs.mkdirSync(shared6, { recursive: true });
  try { fs.chmodSync(shared6, 0o500); } catch { /* ويندوز */ }
  let a6;
  try { a6 = child('activate', ud6, shared6); } finally { try { fs.chmodSync(shared6, 0o700); } catch { /* ignore */ } }
  assert.equal(a6.activated, true, 'التفعيل ما نجحش والمشترك مقفول: ' + JSON.stringify(a6));
  assert.equal(a6.wroteTo, 'personal', 'المفروض يكتب في الشخصي: ' + String(a6.wroteTo));
  assert.equal(fs.existsSync(path.join(shared6, 'license-record.json')), false, 'كتب في مشترك مقفول؟');
  const boot6 = child('boot', ud6, shared6);
  assert.equal(boot6.state, 'valid', 'الحالة "' + boot6.state + '"');
  assert.ok(fs.existsSync(path.join(shared6, 'license-record.json')), 'المحاولة ما اتكررتش في الإقلاع التالي');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
