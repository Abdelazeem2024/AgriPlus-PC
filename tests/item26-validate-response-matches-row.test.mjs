/**
 * بند HPQW — شاشة الترخيص ما توعدش بحفظ مش مؤكد، وتتعلّم من الرفض
 * ==============================================================
 * العيب المقاس: بعد تفعيل ناجح كان الرد بيرجّع expiresAt ورسالة بتاريخ الحمولة (تاريخ توليد
 * الكود)، والصف بيقول تاريخ تاني. مقاس: كود WEEK اتولّد قبل 10 أيام => الرد «صالح حتى
 * 2026-12-08» والصف 2026-12-19. الواجهة بتخزّن تاريخ الرد، فبتقول «منتهي» بعد تفعيل ناجح.
 * والرفض: الرد بيحمل state/canWrite والواجهة كانت بتاخد الرسالة بس وتفضل على حكمها القديم.
 *
 * التشغيل: node tests/item26-validate-response-matches-row.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import crypto from 'node:crypto';
import { installAnchoredLicense } from './helpers/item36-test-license-signer.mjs';

const ROOT = process.cwd();
const USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i26-'));
const handlers = {};
const noop = () => {};
const win = new Proxy(function () {}, {
  get: () => noop, apply: () => undefined,
  construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {}, send: noop }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false, show: noop, focus: noop, maximize: noop })
});
const app = { requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}), getPath: () => USER_DATA, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: true, getAppPath: () => ROOT, commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop };
const electron = { app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }), ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop }, dialog: {}, shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }), Menu: { setApplicationMenu: noop }, globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {} };
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const lic = installAnchoredLicense(ROOT, publicKey.export({ type: 'spki', format: 'pem' }));
const { createRequire } = Module;
const req = createRequire(import.meta.url);
const integrity = req(path.join(ROOT, 'electron', 'integrity.cjs'));
const cfg = { dir: path.join(ROOT, 'electron'), manifestPath: path.join(USER_DATA, 'integrity-manifest.json'), statePath: path.join(USER_DATA, 'integrity-state.json'), retryDelayMs: 1 };
integrity.generateManifest(cfg);
const origConfigure = integrity.configure;
integrity.configure = function () { return origConfigure.call(this, cfg); };
const origLoad = Module._load;
Module._load = function (r) { if (r === 'electron') return electron; return origLoad.apply(this, arguments); };
req(path.join(ROOT, 'electron', 'main.cjs'));
const db = req(path.join(ROOT, 'electron', 'db.cjs'));
const h = db.initDatabase();
const mid = lic.getMachineId();
const ymd = (d) => String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
const ago = (n) => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); };
function sign(f) {
  const payload = lic.encodePayload({ productId: lic.PRODUCT_ID, machineId: f.machineId || mid, type: f.type, expiry: f.expiry, firstActivation: f.firstActivation, reissueCount: f.reissueCount || 0, issuedAt: f.issuedAt });
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
  return lic.CODE_PREFIX + '.' + Buffer.from(payload, 'utf8').toString('base64url') + '.' + sig.toString('base64url');
}
const reset = () => {
  h.prepare("UPDATE license SET activated=0,type='trial',expires_at=NULL,activated_at=NULL,license_code='' WHERE id=1").run();
  h.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('trial_start', datetime('now'))").run();
  const rec = req(path.join(ROOT, 'electron', 'licenseRecord.cjs'));
  if (rec.resetMemory) rec.resetMemory();
};
const rowExpiry = () => { const r = db.readStoredLicense(); return r ? (r.expiresAt || null) : null; };
const localYmd = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
process.on('exit', () => { try { fs.rmSync(USER_DATA, { recursive: true, force: true }); } catch { /* ignore */ } });

console.log('\n=== بند HPQW: الرد = الصف، والواجهة بتتعلّم ===\n');

await test('١) تفعيل كود قديم: expiresAt في الرد = تاريخ الصف، والرسالة بتاريخ الصف', async () => {
  reset();
  const r = await handlers['license-validate']({}, sign({ type: 'WEEK', expiry: '7', firstActivation: ago(10), issuedAt: ago(10) }), mid);
  assert.equal(r.valid, true, 'التفعيل اترفض: ' + r.reason);
  const row = rowExpiry();
  console.log('      الرد=' + String(r.expiresAt).slice(0, 10) + ' · الصف=' + String(row).slice(0, 10) + ' · الرسالة: ' + r.message);
  assert.equal(r.expiresAt, row, 'رد التفعيل ' + r.expiresAt + ' ≠ الصف ' + row);
  assert.ok(r.message.includes(localYmd(row)), 'الرسالة مش بتاريخ الصف: ' + r.message);
  assert.equal(r.message.includes(localYmd(new Date(Date.now() - 10 * 86400000))), false, 'الرسالة بتاريخ توليد الكود: ' + r.message);
});

await test('٢) PERM: مفيش تاريخ في الرد ولا في الرسالة', async () => {
  reset();
  const r = await handlers['license-validate']({}, sign({ type: 'PERM', expiry: 'PERM', firstActivation: ago(0), issuedAt: ago(0) }), mid);
  assert.equal(r.valid, true, 'PERM اترفض: ' + r.reason);
  console.log('      الرد expiresAt=' + r.expiresAt + ' · الرسالة: ' + r.message);
  assert.equal(r.expiresAt == null, true, 'PERM رجّع تاريخ: ' + r.expiresAt);
  assert.equal(/\d{4}-\d{2}-\d{2}/.test(r.message), false, 'رسالة PERM فيها تاريخ: ' + r.message);
});

await test('٣) الرفض بيرجّع حالة الجهاز (الواجهة تتعلّم منها)', async () => {
  reset();
  const r = await handlers['license-validate']({}, sign({ type: 'WEEK', expiry: '7', firstActivation: ago(0), issuedAt: ago(0), machineId: 'AAAABBBBCCCCDDDDEEEEFFFF00001111' }), mid);
  assert.equal(r.valid, false, 'كود جهاز تاني اتحسب صالح');
  console.log('      state=' + r.state + ' · canWrite=' + r.canWrite + ' · reason=' + r.reason);
  assert.equal(typeof r.state, 'string', 'الرد مفيهوش state');
  assert.equal(typeof r.canWrite, 'boolean', 'الرد مفيهوش canWrite');
  assert.equal(r.reason, 'code_other_device', 'السبب: ' + r.reason);
});

await test('٤) مصدر الواجهة: الحكم من result.state في المسارين، والرفض بيرجّع state/canWrite', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
  const start = src.indexOf('const activateLicenseSecure = async');
  const end = src.indexOf('const toggleDarkMode', start);
  assert.ok(start > 0 && end > start, 'مش لاقي activateLicenseSecure');
  const body = src.slice(start, end);
  const guards = body.match(/setLicenseValid\(result\.state === 'valid'\)/g) || [];
  console.log('      حساب الحكم من result.state: ' + guards.length + ' مرة');
  assert.equal(guards.length, 2, 'الحكم لازم يتحسب من result.state في النجاح والرفض — لقيت ' + guards.length);
  assert.equal(/setLicenseValid\(true\)/.test(body), false, 'لسه فيه setLicenseValid(true) مكتوبة بإيد');
  assert.ok(/state: result\.state, canWrite: result\.canWrite/.test(body), 'الرفض مش بيرجّع state/canWrite للشاشة');
});

console.log('\n  النتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل\n');
process.exit(failed ? 1 : 0);
