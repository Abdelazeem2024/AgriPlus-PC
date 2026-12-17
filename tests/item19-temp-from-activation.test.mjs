/**
 * بند 19 — المدة تبدأ من لحظة التفعيل، مش من تاريخ توليد الكود (حكم المالك 11 ديسمبر 13:15)
 * =====================================================================================
 * «يقفل الجهاز بعد المدة السنوية، والمدة الأسبوعية من تاريخ وضع كود التفعيل».
 *
 * العيب اللي اتقاس (986ed84b، 6:30م): كود WEEK اتولّد قبل 10 أيام ⇒ `code_expired` ⇒
 * «انتهت صلاحية الترخيص» ⇒ عميل دفع وطلع له برنامج مقفول. السبب: `license.cjs` كان بيرفض
 * الكود بتاريخ الحمولة (تاريخ الإصدار + المدة) قبل ما الصف يتكتب أصلًا.
 *
 * الحارس بيقيس على الهاندلرز الحقيقية (main.cjs ببديل Electron) والمدقق الحقيقي
 * (مفتاح اختبار مرساة في require.cache قبل التحميل — مش استبدال دالة بعد التحميل):
 *   ١) كود WEEK مولّد قبل 10 أيام ⇒ **يتقبل**، والصف = لحظة التفعيل + 7 أيام.
 *   ٢) نفس الكود بعد ما مدته تخلص ⇒ **يترفض** (`code_already_used`)، والبرنامج يفضل مقفول.
 *   ٣) نفس الكود وهو لسه ساري ⇒ ما بيمدّدش (الصف زي ما هو).
 *   ٤) كود تجديد جديد ⇒ يكمّل من آخر يوم (ما بيقصّرش).
 *   ٥) PERM دائم · والتجربة 30 يوم ما اتلمستش.
 *
 * التشغيل: node tests/item19-temp-from-activation.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { makeTestSigner } from './helpers/item36-test-license-signer.mjs';

const ROOT = process.cwd();
const USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i19-'));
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
const signer = makeTestSigner(ROOT);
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
const DAY = 86400000;

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
process.on('exit', () => { try { fs.rmSync(USER_DATA, { recursive: true, force: true }); } catch { /* ignore */ } });

const h = db.initDatabase();
const ymd = (d) => String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
const mid = signer.mod.getMachineId();
const row = () => h.prepare('SELECT activated,type,expires_at,activated_at,license_code FROM license WHERE id=1').get();
const snap = () => { const d = db.loadAllData(); return { state: d.license.state, canWrite: d.license.canWrite }; };
const resetRow = () => {
  h.prepare("UPDATE license SET activated=0,type='trial',expires_at=NULL,activated_at=NULL,license_code='' WHERE id=1").run();
  h.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('trial_start', datetime('now'))").run();
};
const localDay = (iso) => { const d = new Date(iso); return ymd(d); };
const plusDays = (n) => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };

console.log('\n=== بند 19: المدة من لحظة التفعيل ===\n');
console.log('  machineId=' + mid + ' · اليوم=' + ymd(new Date()));

const validate = (code) => handlers['license-validate']({}, code, mid);

await test('١) كود WEEK مولّد قبل 10 أيام ⇒ يتقبل، والصف = التفعيل + 7 أيام', async () => {
  resetRow();
  const old = new Date(Date.now() - 10 * DAY);
  const code = signer.sign({ machineId: mid, type: 'WEEK', expiry: '7', firstActivation: ymd(old), issuedAt: ymd(old) });
  const r = await validate(code);
  assert.equal(r.valid, true, 'الكود اترفض: ' + JSON.stringify({ reason: r.reason, msg: r.message }));
  const rw = row();
  assert.equal(rw.activated, 1, 'الصف ما اتفعّلش');
  assert.equal(rw.type, 'temporary', 'النوع: ' + rw.type);
  const expected = plusDays(7);
  assert.equal(localDay(rw.expires_at), expected, 'الانتهاء=' + localDay(rw.expires_at) + ' والمتوقع=' + expected);
  const s = snap();
  assert.equal(s.state, 'valid', 'الحالة: ' + s.state);
  assert.equal(s.canWrite, true, 'الكتابة مقفولة');
  console.log('      الصف: ' + rw.type + ' · ينتهي ' + localDay(rw.expires_at) + ' · ' + s.state);
});

await test('٢) نفس الكود بعد ما مدته خلصت ⇒ يترفض بالاسم، والبرنامج مقفول', async () => {
  const rw = row();
  // تعديل مقصود ١١/١٢ (بإذن المسار): الحالة كانت مستحيلة — صف تفعيله النهاردة ونافذته
  // ٧ أيام، والحارس بيعدّل `expires_at` بإيده للماضي ويطلب المنع. القاعدة الجديدة بتحكم على
  // (تاريخ التفعيل + المدة) للصفوف اللي أساسها 'activation'، فالحارس بيوصف الحالة الحقيقية:
  // كود WEEK اتفعّل من ١٠ أيام ونافذته خلصت من ٣ أيام.
  const past = new Date(Date.now() - 3 * DAY).toISOString();
  const activatedLongAgo = new Date(Date.now() - 10 * DAY).toISOString();
  h.prepare("UPDATE license SET expires_at=?, activated_at=?, expiry_basis='activation' WHERE id=1").run(past, activatedLongAgo);
  const s1 = snap();
  assert.equal(s1.state, 'expired', 'الحالة قبل المحاولة: ' + s1.state);
  const r = await validate(rw.license_code);
  assert.equal(r.valid, false, 'كود منتهي اتحسب صالح: ' + JSON.stringify({ reason: r.reason }));
  assert.equal(r.reason, 'code_already_used', 'السبب: ' + r.reason);
  assert.equal(/مزوّر|تالف/.test(String(r.message)), false, 'رسالة بتتهم العميل: ' + r.message);
  assert.equal(row().expires_at, past, 'الصف اتمدّد بكود منتهي');
  const s2 = snap();
  assert.equal(s2.state, 'expired', 'الحالة بعد المحاولة: ' + s2.state);
});

await test('٣) نفس الكود وهو ساري ⇒ ما بيمدّدش', async () => {
  resetRow();
  const code = signer.sign({ machineId: mid, type: 'WEEK', expiry: '7', firstActivation: ymd(new Date()), issuedAt: ymd(new Date()) });
  await validate(code);
  const first = row().expires_at;
  const r = await validate(code);
  assert.equal(r.valid, true, 'إعادة الإدخال اترفضت: ' + r.reason);
  assert.equal(row().expires_at, first, 'الكود نفسه مدّد المدة: ' + row().expires_at + ' ≠ ' + first);
});

await test('٤) كود تجديد جديد ⇒ يكمّل من آخر يوم، ما بيقصّرش', async () => {
  const before = row().expires_at;
  // كود مختلف فعلًا: نفس الحقول بتطلع نفس التوقيع (Ed25519 حتمي)، فبنغيّر reissueCount
  const code2 = signer.sign({ machineId: mid, type: 'WEEK', expiry: '7', firstActivation: ymd(new Date()), issuedAt: ymd(new Date()), reissueCount: 1 });
  const r = await validate(code2);
  assert.equal(r.valid, true, 'كود التجديد اترفض: ' + r.reason);
  const after = row().expires_at;
  assert.ok(Date.parse(after) > Date.parse(before), 'التجديد ما زادش: ' + after + ' ≤ ' + before);
  const expected = plusDays(14);
  assert.equal(localDay(after), expected, 'بعد التجديد=' + localDay(after) + ' والمتوقع=' + expected);
});

await test('٥) PERM دائم · والتجربة 30 يوم ما اتلمستش', async () => {
  resetRow();
  const perm = signer.sign({ machineId: mid, type: 'PERM' });
  const r = await validate(perm);
  assert.equal(r.valid, true, 'PERM اترفض: ' + r.reason);
  assert.equal(r.type, 'permanent', 'النوع: ' + r.type);
  resetRow();
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'licenseState.cjs'), 'utf8');
  assert.ok(/30/.test(src), 'مدة التجربة مش 30 في آلة الحالة');
});

console.log('\n  النتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل\n');
process.exit(failed ? 1 : 0);
