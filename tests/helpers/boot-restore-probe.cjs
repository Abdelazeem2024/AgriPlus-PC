/**
 * مسبار إقلاع (للتست فقط): يشغّل main.cjs الحقيقي ببديل Electron، بسجل فيه كود سليم وقاعدة
 * فاضية، وبعد الإقلاع بيطبع صف الترخيص كـJSON. بيثبت إن الإقلاع نفسه بيعيد بناء الصف،
 * مش إن الدالة موجودة وخلاص.
 *
 * الاستخدام: node tests/helpers/boot-restore-probe.cjs <userDataDir>
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');

const root = path.resolve(__dirname, '..', '..');
const userData = process.argv[2];
if (!userData) { console.error('محتاج مسار userData'); process.exit(2); }
fs.mkdirSync(userData, { recursive: true });

const noop = () => {};
const win = new Proxy(function () {}, {
  get: () => noop,
  apply: () => undefined,
  construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {}, send: noop }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false, show: noop, focus: noop, maximize: noop })
});
const handlers = {};
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop,
  whenReady: () => Promise.resolve(),
  getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: true, getAppPath: () => root,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: {}, shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }), Menu: { setApplicationMenu: noop },
  globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};

const integrity = require(path.join(root, 'electron', 'integrity.cjs'));
const cfg = {
  dir: path.join(root, 'electron'),
  manifestPath: path.join(userData, 'integrity-manifest.json'),
  statePath: path.join(userData, 'integrity-state.json'),
  retryDelayMs: 1
};
integrity.generateManifest(cfg);
const origConfigure = integrity.configure;
integrity.configure = function () { return origConfigure.call(this, cfg); };

// التحقق الحقيقي: المفتاح العام للاختبار بييجي من العملية الأب، والكود بيتوقّع بالمفتاح الخاص معاه.
const crypto = require('crypto');
const PUBLIC_PEM = process.env.TEST_LICENSE_PUBLIC_PEM || '';
const PRIVATE_PEM = process.env.TEST_LICENSE_PRIVATE_PEM || '';
if (!PUBLIC_PEM || !PRIVATE_PEM) { console.error('محتاج مفاتيح الاختبار في البيئة'); process.exit(2); }

function loadLicenseWithKey(pubPem) {
  const file = path.join(root, 'electron', 'license.cjs');
  const src = fs.readFileSync(file, 'utf8');
  const patched = src.replace(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/, pubPem.trim());
  if (patched === src) throw new Error('مفتاح التحقق العام مش موجود في license.cjs');
  const m = new Module(file, null);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(patched, file);
  return m.exports;
}
const anchored = loadLicenseWithKey(PUBLIC_PEM);
// PC-004: بصمة الجهاز بقت **هوية مشفّرة** بيتحقن مخزنها من main.cjs، ومن غير الحقن الدالة
// بترجع بصمة العتاد القديمة. المسبار كان بيوقّع الكود على البصمة القديمة، وبعدين main.cjs
// بيجهّز الهوية (ملف جديد) فالبصمة بتتغيّر ⇒ `code_other_device` — يعني الفشل كان في تهيئة
// المسبار مش في مسار الترخيص. بنجهّز نفس المخزن اللي البرنامج بيستخدمه قبل ما نوقّع.
const identityStore = require(path.join(root, 'electron', 'deviceIdentity.cjs')).makeStore(userData);
anchored.configureDeviceIdentity(identityStore, {});
const CURRENT_ID = anchored.getMachineId();
// ١٢ ديسمبر: الكود بقى ييجي من الاختبار الأب (TEST_LICENSE_CODE) بدل ما المسبار يولّده بتاريخ
// مثبّت 20261211 — كان الاختبار بيقارن كوداً بتاريخ النهاردة بكود بتاريخ مثبّت، فيقع بعد منتصف
// الليل (عيب اختبار مش منتج). لو مش متمرّر، بنولّده بتاريخ النهاردة بنفس دالة المكتبة.
const ymd = (d) => String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
const GOOD = (() => {
  if (process.env.TEST_LICENSE_CODE) return process.env.TEST_LICENSE_CODE;
  const today = ymd(new Date());
  const payloadStr = anchored.encodePayload({
    productId: anchored.PRODUCT_ID, machineId: CURRENT_ID, type: 'PERM', expiry: 'PERM',
    firstActivation: today, reissueCount: 0, issuedAt: today
  });
  const signature = crypto.sign(null, Buffer.from(payloadStr, 'utf8'), PRIVATE_PEM);
  return anchored.CODE_PREFIX + '.' + Buffer.from(payloadStr, 'utf8').toString('base64url') + '.' + signature.toString('base64url');
})();

const licenseMod = require(path.join(root, 'electron', 'license.cjs'));
licenseMod.verifyLicenseCode = anchored.verifyLicenseCode;
licenseMod.isStoredLicenseValid = anchored.isStoredLicenseValid;

// السجل: كود مدفوع للجهاز ده، والقاعدة فاضية (زي ما بعد تحديث ضيّع القاعدة)
fs.writeFileSync(path.join(userData, 'license-record.json'), JSON.stringify({
  machineId: CURRENT_ID,
  machineIdHash: require('crypto').createHash('sha256').update(String(CURRENT_ID)).digest('hex'),
  licenseCode: GOOD,
  licenseType: 'permanent',
  licenseExpiresAt: null,
  licenseActivatedAt: '2026-12-11T10:00:00.000Z',
  lastState: 'valid'
}, null, 2), 'utf8');

const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return electron; return origLoad.apply(this, arguments); };
require(path.join(root, 'electron', 'main.cjs'));

setTimeout(() => {
  try {
    const db = require(path.join(root, 'electron', 'db.cjs'));
    const row = db.readStoredLicense();
    console.log('PROBE ' + JSON.stringify({ row, currentId: CURRENT_ID, code: GOOD }));
    process.exit(0);
  } catch (e) {
    console.log('PROBE ' + JSON.stringify({ error: e && e.message }));
    process.exit(1);
  }
}, 600);
