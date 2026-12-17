/**
 * PC-031 (مراجعة ١٤ ديسمبر): نسخة ما قبل «مسح كل البيانات» مشفّرة ومش مقروءة.
 * مقاس العيب: الملف كان `VACUUM INTO` خامًا — ٢٧٤ ك.ب، رأسه `SQLite format 3.`، مقروء بـSQLite
 * وفيه ٢٣ جدولاً، ومفيش `.safety-key`. يعني قاعدة المحل كلها مكشوفة لأي حد يوصل المجلد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { boot } = await import('./helpers/repro/_harness.mjs');
const Module = (await import('node:module')).default;
// حماية نظام التشغيل (DPAPI على ويندوز) في الاختبار: بديل بيحاكي «مقروء على الجهاز ده بس».
const OS_PROTECTED_PREFIX = 'DPAPI-V1:';
const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(OS_PROTECTED_PREFIX + Buffer.from(String(plain), 'utf8').toString('base64'), 'utf8'),
  decryptString: (buf) => {
    const text = Buffer.from(buf).toString('utf8');
    if (!text.startsWith(OS_PROTECTED_PREFIX)) throw new Error('not protected by OS');
    return Buffer.from(text.slice(OS_PROTECTED_PREFIX.length), 'base64').toString('utf8');
  }
};
// لازم بعد `boot()` — boot بيستبدل `Module._load` بستاب إلكترون خاصه.
let osStubEnabled = true;
function installOsProtectionStub() {
  const prevLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    const mod = prevLoad.call(this, request, parent, isMain);
    if (osStubEnabled && request === 'electron' && mod && typeof mod === 'object' && !mod.safeStorage) mod.safeStorage = fakeSafeStorage;
    return mod;
  };
}
const ROOT = process.cwd();
const requireFromRoot = createRequire(path.join(ROOT, 'package.json'));
const b = boot(); installOsProtectionStub(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-14';
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 500, createdAt: D, updatedAt: D }],
  representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
});
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

await db.setProfitPassword(null, 'S3cret!pass');
const res = await db.clearAllDataVerified('S3cret!pass');
const safetyDir = path.join(requireFromRoot('electron').app.getPath('userData'), 'safety-backups');
const all = fs.existsSync(safetyDir) ? fs.readdirSync(safetyDir) : [];
const copies = all.filter(f => f.startsWith('pre-clear-all-'));
eq('١) المسح نجح وفيه نسخة أمان باسمها', !!(res && res.success && copies.length === 1), true);
eq('٢) مفيش ملف قاعدة خام في مجلد نسخ الأمان', all.filter(f => f.endsWith('.db')).length, 0);
const copy = copies.length ? path.join(safetyDir, copies[0]) : null;
const buf = copy ? fs.readFileSync(copy) : Buffer.alloc(0);
eq('٣) النسخة أرشيف (ZIP) مش قاعدة SQLite', buf.subarray(0, 2).toString('latin1'), 'PK');
eq('٤) مفيش نص قاعدة SQLite جوه النسخة', buf.includes(Buffer.from('SQLite format 3.', 'latin1')), false);
let manifest = null;
try {
  const zipUtil = requireFromRoot(path.join(ROOT, 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(copy);
  const map = entries instanceof Map ? entries : new Map(Object.entries(entries || {}));
  const mf = map.get('manifest.json');
  manifest = mf ? JSON.parse(Buffer.from(mf).toString('utf8')) : null;
} catch { manifest = null; }
eq('٥) الأرشيف معرّف نفسه مشفّراً بـAES-256-GCM', !!(manifest && manifest.encrypted === true && manifest.encryption && manifest.encryption.algorithm === 'aes-256-gcm'), true);
// PC-031 (جولة ب): المفتاح **مش** جوه مجلد النسخ — أي حد ياخد المجلد ما يقدرش يفك.
eq('٦) مفيش مفتاح خام جوه مجلد نسخ الأمان', all.filter(f => /\.safety-key$|\.bin$/.test(f)).length, 0);
const protectedKeyPath = path.join(b.userData, 'safety-key.bin');
eq('٧) المفتاح مخزَّن في userData محمي بحماية نظام التشغيل', fs.existsSync(protectedKeyPath), true);
const keyRecord = fs.existsSync(protectedKeyPath) ? JSON.parse(fs.readFileSync(protectedKeyPath, 'utf8')) : null;
eq('٨) الملف المخزَّن مش المفتاح الخام', /^[0-9a-f]{64}$/.test(String((keyRecord && keyRecord.blob) || '').trim()), false);
eq('٩) الحماية بتفكّه على نفس الجهاز', /^[0-9a-f]{64}$/.test(String(fakeSafeStorage.decryptString(Buffer.from(String(keyRecord && keyRecord.blob || ''), 'base64')) || '')), true);
eq('١٠) ونسخة المجلد لوحدها مش كفاية (مفيش مفتاح جواها)', fs.readdirSync(safetyDir).filter(f => f !== path.basename(copy) && f !== copies[0]).length, 0);
// ١١) نفس التركيب ⇒ المفتاح موجود
const sk = b.load('safetyKey.cjs');
eq('١١) نفس التركيب ⇒ المفتاح موجود', /^[0-9a-f]{64}$/.test(sk.readSafetyKey(b.userData)), true);
// ١٢) النسخة **بترجع** على نفس التركيب — التشفير مش قفل على نفسه
const archive = b.load('backupArchive.cjs');
const lic = b.load('license.cjs');
const sameRes = await archive.restoreBackupArchive(
  { dbMod: db, licenseMod: lic, userDataDir: b.userData, appVersion: '1.7.40' },
  { filePath: copy, password: '' }
);
const after = (db.loadAllData().customers || []).map(c => c.name);
eq('١٢) استرجاع على نفس التركيب نجح', !!(sameRes && sameRes.success), true);
eq('١٣) والعملاء رجعوا بأسمائهم', after.includes('عميل'), true);
// ١٤) الربط بمعرّف التثبيت مش بمسار البرنامج (تحديث/إعادة تثبيت في مسار تاني ما بيكسرش النسخ)
const rec = JSON.parse(fs.readFileSync(path.join(b.userData, 'safety-key.bin'), 'utf8'));
eq('١٤) السجل مربوط بمعرّف تثبيت', /^[0-9a-f-]{36}$/i.test(String(rec.installId || '')), true);
eq('١٥) ومفيش مسار برنامج في السجل', JSON.stringify(rec).includes(b.installDir), false);
// ١٦) نمط «حماية نظام التشغيل مش متاحة»: المفتاح مشتق من الجهاز + شرط مجلد البيانات،
// فمجلد منسوخ على مسار تاني ما بيلاقيش مفتاح. (النمط ده هو اللي بيتقاس في بيئة بلا safeStorage.)
osStubEnabled = false;
const sk2 = b.load('safetyKey.cjs');
const fbRoot = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'pc031fb-'));
const fbUserData = path.join(fbRoot, 'userData');
fs.mkdirSync(fbUserData, { recursive: true });
const fbKey = sk2.ensureSafetyKey(fbUserData);
eq('١٦) بلا حماية نظام التشغيل: مفتاح بديل موجود', /^[0-9a-f]{64}$/.test(String(fbKey.key || '')), true);
eq('١٧) والتحذير بيتقال للمحل بالاسم', /حماية نظام التشغيل مش متاحة/.test(String(fbKey.warning || '')), true);
const fbCopyRoot = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'pc031fbcopy-'));
const fbCopyUserData = path.join(fbCopyRoot, 'userData');
fs.cpSync(fbUserData, fbCopyUserData, { recursive: true });
eq('١٨) مجلد منسوخ على مسار تاني ⇒ مفيش مفتاح', sk2.readSafetyKey(fbCopyUserData), '');
eq('١٩) ونفس المجلد ⇒ المفتاح موجود', /^[0-9a-f]{64}$/.test(sk2.readSafetyKey(fbUserData)), true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-031 guard: ${pass} passed, ${fail} failed`);
