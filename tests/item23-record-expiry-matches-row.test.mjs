/**
 * بند 23 — تاريخ الانتهاء في السجل يطابق الصف (WEEK · PERM · YEAR)
 * ===============================================================
 * العيب اللي اتقاس: license-record.json كان بياخد licenseExpiresAt من تاريخ الحمولة.
 * بعد باتش 19 (المدة من لحظة التفعيل) كود WEEK اتولّد قبل 10 أيام بيدخل بـ«ساري 2026-12-19»
 * في الصف، والسجل بيقول «منتهي 2026-12-09». الحقل ما بيتقراش دلوقتي، فبقى فخّ لأي قارئ جاي.
 *
 * الحارس بيفعّل بالمعالج الحقيقي (license-validate) ويقارن السجل بالصف في تلات أنواع:
 *   WEEK (كود قديم 10 أيام) · PERM (بلا تاريخ) · YEAR.
 *
 * التشغيل: node tests/item23-record-expiry-matches-row.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import crypto from 'node:crypto';
import { installAnchoredLicense } from './helpers/item36-test-license-signer.mjs';

const ROOT = process.cwd();
const USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i23-'));
const handlers = {};
const noop = () => {};
const win = new Proxy(function () {}, {
  get: () => noop, apply: () => undefined,
  construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {}, send: noop }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false, show: noop, focus: noop, maximize: noop })
});
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}),
  getPath: () => USER_DATA, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: true, getAppPath: () => ROOT,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: {}, shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }),
  Menu: { setApplicationMenu: noop }, globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};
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
const daysAgo = (n) => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); };
function sign(f) {
  const payload = lic.encodePayload({ productId: lic.PRODUCT_ID, machineId: mid, type: f.type, expiry: f.expiry, firstActivation: f.firstActivation, reissueCount: f.reissueCount || 0, issuedAt: f.issuedAt });
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
  return lic.CODE_PREFIX + '.' + Buffer.from(payload, 'utf8').toString('base64url') + '.' + sig.toString('base64url');
}
const resetRow = () => {
  h.prepare("UPDATE license SET activated=0,type='trial',expires_at=NULL,activated_at=NULL,license_code='' WHERE id=1").run();
  h.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('trial_start', datetime('now'))").run();
  fs.rmSync(path.join(USER_DATA, 'license-record.json'), { force: true });
  const rec = req(path.join(ROOT, 'electron', 'licenseRecord.cjs'));
  if (rec.resetMemory) rec.resetMemory();
};
const rowExpiry = () => { const r = db.readStoredLicense(); return r ? (r.expiresAt || null) : null; };
const recordExpiry = () => {
  try { const r = JSON.parse(fs.readFileSync(path.join(USER_DATA, 'license-record.json'), 'utf8')); return r.licenseExpiresAt == null ? null : r.licenseExpiresAt; }
  catch { return undefined; }
};

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
process.on('exit', () => { try { fs.rmSync(USER_DATA, { recursive: true, force: true }); } catch { /* ignore */ } });

console.log('\n=== السجل يطابق الصف ===\n');

await test('WEEK (كود اتولّد قبل 10 أيام): السجل = الصف', async () => {
  resetRow();
  const r = await handlers['license-validate']({}, sign({ type: 'WEEK', expiry: '7', firstActivation: daysAgo(10), issuedAt: daysAgo(10) }), mid);
  assert.equal(r.valid, true, 'التفعيل اترفض: ' + r.reason);
  const row = rowExpiry(), rec = recordExpiry();
  console.log('      الصف=' + String(row).slice(0, 10) + ' · السجل=' + String(rec).slice(0, 10));
  assert.ok(row, 'الصف بلا تاريخ');
  assert.equal(rec, row, 'السجل ' + rec + ' ≠ الصف ' + row);
});

await test('PERM: الاتنين بلا تاريخ (null)', async () => {
  resetRow();
  const r = await handlers['license-validate']({}, sign({ type: 'PERM', expiry: 'PERM', firstActivation: daysAgo(0), issuedAt: daysAgo(0) }), mid);
  assert.equal(r.valid, true, 'PERM اترفض: ' + r.reason);
  const row = rowExpiry(), rec = recordExpiry();
  console.log('      الصف=' + row + ' · السجل=' + rec);
  assert.equal(row, null, 'صف PERM له تاريخ: ' + row);
  assert.equal(rec, null, 'السجل له تاريخ لـPERM: ' + rec);
});

await test('YEAR: السجل = الصف (365 يوم من التفعيل)', async () => {
  resetRow();
  const r = await handlers['license-validate']({}, sign({ type: 'YEAR', expiry: '365', firstActivation: daysAgo(10), issuedAt: daysAgo(10) }), mid);
  assert.equal(r.valid, true, 'سنوي اترفض: ' + r.reason);
  const row = rowExpiry(), rec = recordExpiry();
  console.log('      الصف=' + String(row).slice(0, 10) + ' · السجل=' + String(rec).slice(0, 10));
  assert.equal(rec, row, 'السجل ' + rec + ' ≠ الصف ' + row);
});

console.log('\n  النتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل\n');
process.exit(failed ? 1 : 0);
