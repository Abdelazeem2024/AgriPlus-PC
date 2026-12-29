/**
 * بند 36 — دمج صف الترخيص عند الاستعادة (حكم المالك 10 ديسمبر 19:50).
 * يُشغَّل بنواة Electron (better-sqlite3 الحقيقي):
 *   ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/item36-restore-license-merge.test.mjs
 * ما بيقيسش: الواجهة، ولا Windows، ولا استعادة من ملف JSON قديم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const backupArchive = require('../electron/backupArchive.cjs');
const { mergeLicenseRows, licenseRowStrength } = backupArchive;
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '\n     ', e && e.message ? e.message : e); failed++; }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i36-merge-'));
const userDataDir = path.join(work, 'userData'); fs.mkdirSync(userDataDir, { recursive: true });
const stub = { app: { getPath: () => userDataDir, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => process.cwd() }, ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {} };
const origLoad = Module._load; Module._load = function (req) { if (req === 'electron') return stub; return origLoad.apply(this, arguments); };
let db;
try { db = require(path.join(process.cwd(), 'electron', 'db.cjs')); } finally { Module._load = origLoad; }
const ctxFor = (machineId) => ({ dbMod: db, licenseMod: { getMachineId: () => machineId, verifyLicenseCode: (code) => ({ valid: String(code || '').startsWith('AP-') }) }, userDataDir, appVersion: '1.7.6' });
const M1 = 'MACHINE-ONE', M2 = 'MACHINE-TWO';
// PC-005 (قرار ١٤ ديسمبر): دمج صف الترخيص من نسخة بيتطلب **مرساة جهاز** تطابق البصمة الحالية —
// البصمة وحدها مش دليل (النسخة بتتنقل بين الأجهزة). على غير ويندوز المجلد المشترك بيتحدد
// بالمتغير ده (مقفول في النسخة المسلّمة). من غيره مفيش مرساة، فكل حالات «نفس الجهاز» بترجع
// «مفيش مرساة جهاز تطابق بصمته الحالية» — الفشل كان في التهيئة مش في الدمج.
const sharedDir = path.join(work, 'shared-state');
fs.mkdirSync(sharedDir, { recursive: true });
process.env.AGRI_SHARED_STATE_DIR = sharedDir;
require(path.join(process.cwd(), 'electron', 'deviceAnchor.cjs')).writeAnchor(sharedDir, M1);
const row = (o) => ({ activated: false, type: 'trial', machineId: M1, expiresAt: null, activatedAt: null, licenseCode: '', ...o });
const setRow = (r) => {
  const raw = db.initDatabase();
  raw.prepare('UPDATE license SET activated=?, type=?, machine_id=?, expires_at=?, activated_at=?, license_code=? WHERE id=1')
    .run(r.activated ? 1 : 0, r.type, r.machineId, r.expiresAt, r.activatedAt, r.licenseCode);
};

console.log('\nد-0) دالة الدمج: ترتيب القوة والتعادل والوحدة الكاملة (دالة نقية)');
await test('القوة (حكم 20:51): 4 دائم > 3 بتاريخ مستقبلي > 2 بلا تاريخ > 1 بتاريخ ماضي > 0 غير مفعَّل', () => {
  assert.equal(licenseRowStrength(row({ activated: true, type: 'permanent', licenseCode: 'AP-P' })).rank, 4);
  // رتبة 4 محتاجة كود مخزَّن (حكم 21:00): صف دائم بلا كود ما يقدرش يغلب صف بكود
  assert.equal(licenseRowStrength(row({ activated: true, type: 'permanent' })).rank, 2);
  // حكم 13:20: 'full' القديم دائم **بكود مخزَّن** (زي قبل 07) — صف نسخة قديمة بكود دليل دفع.
  assert.equal(licenseRowStrength(row({ activated: true, type: 'full', licenseCode: 'AP-F' })).rank, 4);
  // وبلا كود يفضل رتبة 2 زي أي نوع بلا تاريخ: الاسم لوحده ما بيديش ترخيص.
  assert.equal(licenseRowStrength(row({ activated: true, type: 'full' })).rank, 2);
  // المقيس: yearly ساري حتى 2030 بكود + صف نسخة 'full' بكود فاضي → المدفوع بيكسب
  const paid = row({ activated: true, type: 'yearly', expiresAt: '2030-01-01T00:00:00.000Z', licenseCode: 'AP-PAID-2030' });
  const fullNoCode = row({ activated: true, type: 'full', licenseCode: '' });
  const keepPaid = mergeLicenseRows(fullNoCode, paid);
  assert.equal(keepPaid.winner, 'current', 'صف full بلا كود غلب ترخيص مدفوع ساري');
  assert.equal(keepPaid.row.licenseCode, 'AP-PAID-2030');
  assert.equal(licenseRowStrength(row({ activated: true, type: 'yearly', expiresAt: '2027-06-01T00:00:00.000Z' })).rank, 3);
  assert.equal(licenseRowStrength(row({ activated: true, type: 'yearly', expiresAt: 'غير مقروء' })).rank, 2);
  assert.equal(licenseRowStrength(row({ activated: true, type: 'yearly' })).rank, 2);
  assert.equal(licenseRowStrength(row({ activated: true, type: 'yearly', expiresAt: '2020-06-01T00:00:00.000Z' })).rank, 1);
  assert.equal(licenseRowStrength(row({ activated: false })).rank, 0);
  // R-m4 المقيس: صف مفعّل بتاريخ ماضي (2020) كان بيغلب صف مفعّل بلا تاريخ
  const expiredPaid = row({ activated: true, type: 'yearly', expiresAt: '2020-06-01T00:00:00.000Z', licenseCode: 'OLD' });
  const noDate = row({ activated: true, type: 'yearly', expiresAt: null, licenseCode: 'NODATE' });
  const m = mergeLicenseRows(expiredPaid, noDate);
  assert.equal(m.winner, 'current', 'صف 2020 المنتهي غلب صف مفعّل بلا تاريخ');
  assert.equal(m.row.licenseCode, 'NODATE');
});
await test('التعادل بيسيب الصف الحالي، والرابح بيتأخد كوحدة كاملة بلا خلط', () => {
  const cur = row({ activated: true, type: 'yearly', expiresAt: '2099-01-01T00:00:00.000Z', licenseCode: 'CUR', activatedAt: '2025-01-01T00:00:00.000Z' });
  const bk = row({ activated: true, type: 'yearly', expiresAt: '2098-06-01T00:00:00.000Z', licenseCode: 'BK', activatedAt: '2024-01-01T00:00:00.000Z' });
  const m1 = mergeLicenseRows(bk, cur);
  assert.equal(m1.winner, 'current'); assert.equal(m1.apply, true);
  assert.deepEqual(m1.row, cur, 'الحقول اتخلطت');
  // قرار المالك 2026-12-29: الاستيراد الكامل يستبدل كل البيانات عدا التفعيل
  // الحالي إن وُجد — حتى لو صف النسخة أقوى. القوة تحكم فقط بلا تفعيل حالي.
  const m2 = mergeLicenseRows(cur, bk);
  assert.equal(m2.winner, 'current'); assert.equal(m2.apply, true);
  assert.deepEqual(m2.row, bk);
  // التساوي الكامل (نفس المرتبة، نفس التاريخ، نفس ختم التفعيل): الصف الحالي بيفضل (حكم 21:00).
  const tie = mergeLicenseRows(bk, { ...bk, licenseCode: 'CUR' });
  assert.equal(tie.winner, 'current', 'التعادل الكامل ما سابش الصف الحالي');
  assert.equal(tie.row.licenseCode, 'CUR');
  const newer = mergeLicenseRows(bk, { ...bk, licenseCode: 'CUR', activatedAt: '2026-01-01T00:00:00.000Z' }, { currentActivationPresent: false });
  assert.equal(newer.winner, 'current', 'ختم التفعيل الأحدث ما كسبش');
  // صفتين غير مفعّلين: النص ما يقولش إن «التفعيل فضل»
  const bothOff = mergeLicenseRows(row({ activated: false }), row({ activated: false, licenseCode: 'X' }));
  const offText = backupArchive.licenseMergeNotice(bothOff);
  assert.equal(/التفعيل (الحالي|فضل)/.test(offText), false, offText);
  assert.ok(/مفيش تفعيل/.test(offText), offText);
});

console.log('\nد) الاستعادة الحقيقية (better-sqlite3)');
await test('د-3) تثبيت جديد بلا صف + نسخة فيها ترخيص للجهاز ده → الترخيص يرجع', async () => {
  db.initDatabase();
  setRow(row({ activated: true, type: 'permanent', activatedAt: '2026-01-05T08:00:00.000Z', licenseCode: 'AP-PAID-1' }));
  const archive = path.join(work, 'fresh-install.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(M1), { destFilePath: archive });
  const raw = db.initDatabase();
  raw.prepare('DELETE FROM license WHERE id=1').run();
  const res = await backupArchive.restoreBackupArchive(ctxFor(M1), { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.ok(after, 'الصف مش رجع');
  assert.equal(after.activated, true); assert.equal(after.type, 'permanent');
  assert.equal(after.licenseCode, 'AP-PAID-1');
  assert.ok(/الصف اللي هيكسب: صف النسخة/.test(res.licenseNotice || ''), res.licenseNotice);
  assert.equal(/رجع كما كان وقت أخذ النسخة/.test(res.licenseNotice || ''), false, 'نص قديم ثابت لسه موجود');
});

await test('د-1) نفس الجهاز: نسخة قبل التفعيل، والحالي مفعَّل → الحالي بيفضل', async () => {
  setRow(row({ activated: false, type: 'trial', licenseCode: '' }));
  const archive = path.join(work, 'before-activation.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(M1), { destFilePath: archive });
  setRow(row({ activated: true, type: 'permanent', activatedAt: '2026-02-02T10:00:00.000Z', licenseCode: 'AP-PAID-2' }));
  const res = await backupArchive.restoreBackupArchive(ctxFor(M1), { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.equal(after.activated, true, 'التفعيل ضاع بالاستعادة');
  assert.equal(after.type, 'permanent'); assert.equal(after.licenseCode, 'AP-PAID-2');
  assert.equal(after.activatedAt, '2026-02-02T10:00:00.000Z', 'تاريخ التفعيل اتغيّر');
  assert.ok(/الصف اللي هيكسب: الصف الحالي على الجهاز ده/.test(res.licenseNotice || ''), res.licenseNotice);
});

await test('د-2) نفس الجهاز: تجديد 2027 ثم نسخة أقدم 2025 → 2027 بيفضل', async () => {
  setRow(row({ activated: true, type: 'yearly', expiresAt: '2025-06-01T00:00:00.000Z', activatedAt: '2025-05-01T00:00:00.000Z', licenseCode: 'AP-OLD' }));
  const archive = path.join(work, 'older-renewal.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(M1), { destFilePath: archive });
  setRow(row({ activated: true, type: 'yearly', expiresAt: '2027-06-01T00:00:00.000Z', activatedAt: '2026-06-01T00:00:00.000Z', licenseCode: 'AP-RENEWED' }));
  const res = await backupArchive.restoreBackupArchive(ctxFor(M1), { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.equal(after.expiresAt, '2027-06-01T00:00:00.000Z', 'التجديد اترجع: ' + after.expiresAt);
  assert.equal(after.licenseCode, 'AP-RENEWED');
  assert.ok(/الصف اللي هيكسب: الصف الحالي على الجهاز ده/.test(res.licenseNotice || ''), res.licenseNotice);
});

await test('د-4) جهاز تاني بلا تفعيل حالي: لا ينتقل التفعيل ولا الكود، والنص دقيق', async () => {
  setRow(row({ activated: true, type: 'yearly', expiresAt: '2027-06-01T00:00:00.000Z', activatedAt: '2026-06-01T00:00:00.000Z', licenseCode: 'AP-RENEWED' }));
  const archive = path.join(work, 'other-machine.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(M1), { destFilePath: archive });
  // الجهاز الحالي (M2) بلا تفعيل: قرار المالك أن كود الاستيراد لا يُستخدم
  // إلا إن تحقق لهذا الجهاز، وكود جهاز آخر لا يتحقق هنا.
  setRow(row({ activated: false, type: 'trial', machineId: M2, licenseCode: '' }));
  const res = await backupArchive.restoreBackupArchive(ctxFor(M2), { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.equal(after.activated, false); assert.equal(after.type, 'trial');
  assert.equal(after.expiresAt, null); assert.equal(after.activatedAt, null);
  assert.equal(after.licenseCode, '', 'كود جهاز آخر انتقل للجهاز الحالي');
  const notice = res.licenseNotice || '';
  assert.ok(/نسخة من جهاز آخر ولا يوجد تفعيل حالي/.test(notice), notice);
  assert.ok(/يلزم كود لهذا الجهاز/.test(notice), notice);
});

await test('د-4ب) جهاز تاني مع تفعيل حالي: التفعيل الحالي يبقى كما هو', async () => {
  setRow(row({ activated: true, type: 'yearly', expiresAt: '2027-06-01T00:00:00.000Z', activatedAt: '2026-06-01T00:00:00.000Z', licenseCode: 'AP-RENEWED' }));
  const archive = path.join(work, 'other-machine-keep-current.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(M1), { destFilePath: archive });
  setRow(row({ activated: true, type: 'permanent', machineId: M2, activatedAt: '2026-07-01T00:00:00.000Z', licenseCode: 'AP-CURRENT-M2' }));
  const res = await backupArchive.restoreBackupArchive(ctxFor(M2), { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.equal(after.activated, true); assert.equal(after.type, 'permanent');
  assert.equal(after.licenseCode, 'AP-CURRENT-M2', 'التفعيل الحالي اتستبدل من نسخة جهاز آخر');
  assert.ok(/التفعيل الحالي على هذا الجهاز بقى كما هو/.test(res.licenseNotice || ''), res.licenseNotice);
});

await test('د-6) نسخة بلا بصمة جهاز (جهاز مجهول): صف الترخيص اللي فيها مش بيتاخد، والحالي بيفضل', async () => {
  setRow(row({ activated: true, type: 'permanent', activatedAt: '2026-01-05T08:00:00.000Z', licenseCode: 'AP-UNKNOWN-SRC' }));
  const archive = path.join(work, 'no-machine-hash.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(''), { destFilePath: archive });
  setRow(row({ activated: true, type: 'yearly', expiresAt: '2028-01-01T00:00:00.000Z', activatedAt: '2026-09-09T00:00:00.000Z', licenseCode: 'AP-LIVE' }));
  const res = await backupArchive.restoreBackupArchive(ctxFor(M1), { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.equal(after.licenseCode, 'AP-LIVE', 'صف النسخة المجهولة اتاخد: ' + after.licenseCode);
  assert.equal(after.type, 'yearly');
  assert.equal(after.expiresAt, '2028-01-01T00:00:00.000Z');
  assert.ok(/مفيهاش بصمة جهاز/.test(res.licenseNotice || ''), res.licenseNotice);
});

await test('د-8) نسخة مجهولة ومفيش صف حالي: النص بيقول اتكتب صف تجربة (مش «الصف الحالي بيفضل»)', async () => {
  setRow(row({ activated: true, type: 'permanent', activatedAt: '2026-01-05T08:00:00.000Z', licenseCode: 'AP-IN-ARCHIVE' }));
  const archive = path.join(work, 'unknown-no-live-row.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(''), { destFilePath: archive });
  db.initDatabase().prepare('DELETE FROM license WHERE id=1').run();
  const res = await backupArchive.restoreBackupArchive(ctxFor(M1), { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.equal(after.activated, false, 'اتفعّل من نسخة مجهولة');
  assert.equal(after.type, 'trial');
  const notice = res.licenseNotice || '';
  assert.ok(/مفيش صف ترخيص حالي على الجهاز ده، فاتكتب صف تجربة/.test(notice), notice);
  assert.equal(/الصف الحالي على الجهاز ده بيفضل/.test(notice), false, 'نص كاذب: ' + notice);
});

await test('د-9) وصف النوع القديم full بيقول الشرط (دائم لما الكود يتحقق)، والفحص المسبق ما بيكررش النص', async () => {
  const label = backupArchive.licenseRowLabel(row({ activated: true, type: 'full' }));
  assert.ok(/نوع قديم full/.test(label), label);
  // حكم 13:20: 'full' دائم بشرط تحقق الكود — النص بيقول الشرط، مش صلاحية مطلقة.
  assert.ok(/دائم لما كود الصف يتحقق/.test(label), label);
  assert.ok(/غير كده يفضل مجهول/.test(label), label);
  const plain = backupArchive.licenseRowLabel(row({ activated: true, type: 'permanent' }));
  assert.ok(/مفعّل \(دائم\)/.test(plain), plain);
  setRow(row({ activated: true, type: 'permanent', activatedAt: '2026-01-05T08:00:00.000Z', licenseCode: 'AP-DUP' }));
  const archive = path.join(work, 'dup-notice.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(M1), { destFilePath: archive });
  const insp = await backupArchive.inspectBackupArchive(ctxFor(M1), archive);
  assert.ok(insp.licenseNotice, 'الفحص المسبق بلا نص ترخيص');
  assert.equal((insp.warnings || []).includes(insp.licenseNotice), false, 'النص بيتعرض مرتين');
});

await test('د-10) أرشيف بلا بصمة بيان ما بيديش صف ترخيص: الصف الحالي بيفضل، والنص بيقول ليه', async () => {
  setRow(row({ activated: true, type: 'yearly', expiresAt: '2030-01-01T00:00:00.000Z', activatedAt: '2026-01-01T00:00:00.000Z', licenseCode: 'AP-LIVE-2030' }));
  const archive = path.join(work, 'no-digest.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(M1), { destFilePath: archive });
  // نشيل manifest.sha256 من الأرشيف ونعيد بناءه: بيان مفتوح للتعديل، وفيه هاش جهاز الجهاز ده
  const zipUtil = require('../electron/zipUtil.cjs');
  const entries = zipUtil.readZipArchive(fs.readFileSync(archive));
  const rebuilt = [];
  for (const [name, data] of entries.entries()) {
    if (name === 'manifest.sha256') continue;
    rebuilt.push({ name, data, compress: true });
  }
  fs.writeFileSync(archive, zipUtil.buildZipBuffer(rebuilt));
  setRow(row({ activated: true, type: 'permanent', activatedAt: '2025-01-01T00:00:00.000Z', licenseCode: 'AP-ARCHIVE-PERM' }));
  const res = await backupArchive.restoreBackupArchive(ctxFor(M1), { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.equal(after.licenseCode, 'AP-ARCHIVE-PERM', 'أرشيف بلا بصمة بيان دخل صفه: ' + after.licenseCode);
  assert.ok(/أقدم من بصمة البيان/.test(res.licenseNotice || ''), res.licenseNotice);
});

await test('د-11) أرشيف مشفّر بلا بصمة بيان: العلامة توصل للـmanifest الراجع، وما بيديش صف ترخيص', async () => {
  setRow(row({ activated: true, type: 'yearly', expiresAt: '2030-01-01T00:00:00.000Z', activatedAt: '2026-01-01T00:00:00.000Z', licenseCode: 'AP-ENC-LIVE' }));
  const archive = path.join(work, 'encrypted-no-digest.agpbackup');
  await backupArchive.createBackupArchive(ctxFor(M1), { destFilePath: archive, password: 'pw-123456' });
  // نشيل manifest.sha256 من الأرشيف المشفّر ونعيد بناءه
  const zipUtil = require('../electron/zipUtil.cjs');
  const entries = zipUtil.readZipArchive(fs.readFileSync(archive));
  const rebuilt = [];
  for (const [name, data] of entries.entries()) {
    if (name === 'manifest.sha256') continue;
    rebuilt.push({ name, data, compress: true });
  }
  fs.writeFileSync(archive, zipUtil.buildZipBuffer(rebuilt));
  setRow(row({ activated: true, type: 'permanent', activatedAt: '2025-01-01T00:00:00.000Z', licenseCode: 'AP-ENC-ARCHIVE' }));
  const res = await backupArchive.restoreBackupArchive(ctxFor(M1), { filePath: archive, password: 'pw-123456', backupBeforeRestore: false });
  assert.equal(res.success, true, res.error);
  const after = db.readStoredLicense();
  assert.equal(after.licenseCode, 'AP-ENC-ARCHIVE', 'أرشيف مشفّر بلا بصمة بيان دخل صفه: ' + after.licenseCode);
  assert.ok(/أقدم من بصمة البيان/.test(res.licenseNotice || ''), res.licenseNotice);
});

await test('د-7) بصمة بيان الأرشيف: مسح sourceMachineIdHash من البيان بيتكشف', () => {
  const manifest = { format: 'agri-plus-backup', backupId: 'b1', sourceMachineIdHash: 'abc', licenseDecision: { policy: 'strength-merge-v1' } };
  const outerMap = new Map([['manifest.json', Buffer.from(JSON.stringify(manifest))]]);
  outerMap.set('manifest.sha256', Buffer.from(backupArchive.manifestDigestOf(manifest) + '\n'));
  assert.equal(backupArchive.verifyManifestDigest(outerMap, manifest).ok, true);
  const tampered = { ...manifest };
  delete tampered.sourceMachineIdHash;
  assert.equal(backupArchive.verifyManifestDigest(outerMap, tampered).ok, false, 'مسح الحقل ما اتكشفش');
  assert.equal(backupArchive.verifyManifestDigest(new Map([['manifest.json', Buffer.from('{}')]]), manifest).legacy, true);
});

await test('د-5) التعليق والنص ما بيتعارضوش مع الكود (فحص نصي)', () => {
  const src = fs.readFileSync('electron/backupArchive.cjs', 'utf8');
  assert.equal(/فالترخيص الحالي على الجهاز\s*\n?\s*\/\/ هو اللي بيفضل/.test(src), false, 'التعليق القديم لسه بيقول العكس');
  assert.equal(/الترخيص الحالي على الجهاز[\s\S]{0,80}هو اللي بيفضل — مش ترخيص مستعاد/.test(src), false);
  assert.ok(/دمج بالأقوى/.test(src), 'التعليق الجديد مش موجود');
  assert.ok(/mergeLicenseRows\(stagedLicenseRow, liveRow, \{ currentActivationPresent: currentActivationPresentOf\(licenseMod, liveRow\) \}\)/.test(src), 'الدمج مش موصول بتعريف التفعيل الحاضر');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed ? 1 : 0);
