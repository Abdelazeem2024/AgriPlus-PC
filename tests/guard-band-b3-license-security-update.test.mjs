/**
 * Band B3 — ترخيص/أمان/تحديث (A1–A11 + F-sound + زر التحديث + D2 UI).
 * سياسة المالك المعتمدة: التصدير مفتوح بعد انتهاء الترخيص، قفل الاستخدام باقٍ.
 * A1/A8 غير مغلقين (جهاز/موقع) وA3/A10 حدود معتمدة — مسجّلة في docs/license-limits.md.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const ls = require(path.join(ROOT, 'electron/licenseState.cjs'));
const license = require(path.join(ROOT, 'electron/license.cjs'));
const activation = require(path.join(ROOT, 'electron/activationExpiry.cjs'));
const record = require(path.join(ROOT, 'electron/licenseRecord.cjs'));
const hardware = require(path.join(ROOT, 'electron/hardwareId.cjs'));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e && e.message ? e.message : e); failed++; }
}

await test('A1: بوابة مفتاح التحديث — بلا مفتاح محقون البناء المطلوب يفشل، والمفتاح مش مفتاح الترخيص', () => {
  const trust = read('electron/updates/trust.cjs');
  const gate = spawnSync(process.execPath, ['scripts/update-key-gate.cjs', '--require'], { cwd: ROOT, encoding: 'utf8' });
  if (/module\.exports = null;/.test(trust)) {
    assert.notEqual(gate.status, 0, 'البناء عدى بلا مفتاح تحديث');
    assert.match(gate.stderr + gate.stdout, /Public update key is missing/);
  } else {
    assert.equal(gate.status, 0, gate.stderr);
  }
  assert.match(read('docs/license-limits.md'), /A1[\s\S]*غير مغلق/);
});

await test('A11/A2: كل الحالات canBackupExport=true من مصدر واحد، وexpired canWrite=false', () => {
  for (const expiry of [{ status: 'valid' }, { status: 'expired' }, { status: 'unknown', reason: 'code_missing' }]) {
    const st = ls.evaluateLicenseState({
      integrity: { status: 'ok' }, fingerprint: { status: 'same' }, expiry, record: {}, now: Date.now()
    });
    assert.equal(st.canBackupExport, true, st.state);
    assert.equal(st.canBackupExport, ls.canBackupExportFor(st.state));
  }
  const expired = ls.evaluateLicenseState({
    integrity: { status: 'ok' }, fingerprint: { status: 'same' },
    expiry: { status: 'expired' }, record: {}, now: Date.now()
  });
  assert.equal(expired.canWrite, false);
  assert.match(expired.message, /التصدير والنسخ الاحتياطي مسموحان/);
  const main = read('electron/main.cjs');
  assert.match(main, /function licenseExportRefusal\(\) \{[\s\S]*?gate\.canBackupExport !== false/);
  assert.match(main, /ai-query-stock-movements[\s\S]*?licenseUseRefusal\(\)/);
  assert.doesNotMatch(main, /التصدير والطباعة والنسخة الاحتياطية متوقفين/);
  // حكم المالك 21 ديسمبر: وقت القفل لا صفحة مفتوحة إلا الإعدادات، والتقارير مقفولة أيضًا.
  assert.doesNotMatch(read('src/pages/Reports.tsx'), /licenseLocked|canBackupExport/);
  assert.match(read('src/App.tsx'), /gateLocked && location\.pathname !== '\/settings'/);
  assert.doesNotMatch(read('src/App.tsx'), /location\.pathname !== '\/reports'/);
  assert.match(read('src/pages/Settings.tsx'), /<BackupRestoreSection exportOnly \/>/);
  assert.match(read('src/components/BackupRestoreSection.tsx'), /\{!exportOnly && \(<button[\s\S]*?استعادة نسخة احتياطية/);
});

await test('A2 سلوكي: تجربة منتهية ⇒ قفل استخدام + تصدير JSON شغال + حفظ مرفوض', () => {
  const { db } = loadDbModule({ tag: 'band-b3' });
  const seed = db.saveAllData(basePayload());
  assert.equal(seed.success, true, seed.error || '');
  const live = db.liveDatabase();
  const old = new Date(Date.now() - 90 * 86400000).toISOString();
  live.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(old);
  db.resignDbSeal(); // كتابة SQL مباشرة في التجهيز: الختم يتجدد عشان الرفض يبقى ترخيصاً لا ختماً معلّقاً
  const gate = db.licenseGate();
  assert.equal(gate.state, 'expired', JSON.stringify(gate));
  assert.equal(gate.locked, true);
  assert.equal(gate.canWrite, false);
  assert.equal(gate.canBackupExport, true);
  assert.match(db.exportJson(), /مزارع تجريبي/);
  const res = db.saveAllData(basePayload());
  assert.equal(res.success, false, JSON.stringify(res));
  assert.equal(res.licenseReadOnly, true);
});

await test('A4: lifetime القديم دائم بس بكود متحقق لهذا الجهاز، والاسم لوحده لا', () => {
  const row = { activated: true, type: 'lifetime', expiresAt: null };
  const ok = ls.licenseEvidence(row, { valid: true, reason: 'code_valid' }, Date.now(), null);
  assert.deepEqual([ok.expiry.status, ok.expiry.permanent], ['valid', true]);
  const noCode = ls.licenseEvidence(row, { valid: false, reason: 'code_missing' }, Date.now(), null);
  assert.equal(noCode.expiry.status, 'unknown');
  assert.equal(ls.expiryStatusFrom(row, Date.now()).status, 'unknown');
  assert.match(read('src/db/storage.ts'), /'lifetime'\) && state === 'valid'/);
});

await test('A5: كود غلط ما يمسّش حكم الصف المخزَّن (محل دافع يفضل valid)', () => {
  const main = read('electron/main.cjs');
  assert.match(main, /verified\.valid\s*\n?\s*\? licenseStateMod\.evaluateLicenseState/);
  assert.match(main, /: storedLicenseState\(record, liveIntegrity\)/);
  assert.doesNotMatch(main, /canWrite: state\.canWrite && !!verified\.valid/);
  assert.doesNotMatch(main, /license_rejected/);
  assert.equal(
    ls.licenseValidateMessage(
      { valid: false, reason: 'code_already_used', message: 'الكود ده اتفعّل قبل كده' },
      { state: 'expired', message: 'انتهت صلاحية الترخيص' }),
    'الكود ده اتفعّل قبل كده');
  assert.match(read('src/store/AppContext.tsx'), /A5: الرفض ما يمسّش حكم المحل/);
});

await test('A6/DAYS: مصدر مدة واحد بلا قص صامت، والمدة من التفعيل', () => {
  const year729 = license.evaluatePayload(
    { productId: 'PROD-002', machineId: 'M', type: 'YEAR', expiry: '20271231', firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' }, 'M', true);
  assert.equal(year729.durationDays, 729, 'اتقصّت لـ365');
  const days7 = license.evaluatePayload(
    { productId: 'PROD-002', machineId: 'M', type: 'DAYS7', expiry: '20261225', firstActivation: '20261218', reissueCount: 0, issuedAt: '20261218' }, 'M', true);
  assert.equal(days7.durationDays, 7);
  const days30 = license.evaluatePayload(
    { productId: 'PROD-002', machineId: 'M', type: 'DAYS30', expiry: '30', firstActivation: '20261218', reissueCount: 0, issuedAt: '20261218' }, 'M', true);
  assert.equal(days30.durationDays, 30);
  const actMs = new Date(2026, 11, 18, 10, 0, 0).getTime();
  const rowExpiry = activation.expiryForRow(year729, actMs, {});
  const diffDays = Math.round((new Date(rowExpiry).setHours(0, 0, 0, 0) - new Date(2026, 11, 18).getTime()) / 86400000);
  assert.equal(diffDays, 729);
  assert.equal(activation.durationDaysOf({ expiry: '', issuedAt: '' }, 365), 365);
});

await test('A7: lastSeenAt ما بينزلش في السجل المشترك المختوم، والقراءة بالأحدث', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'b3-record-'));
  const userData = path.join(work, 'user'); const shared = path.join(work, 'shared');
  fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(shared, { recursive: true });
  require(path.join(ROOT, 'electron/safetyKey.cjs')).ensureSafetyKey(userData);
  record.resetMemory();
  const newer = '2026-12-18T00:00:00.000Z'; const older = '2026-01-01T00:00:00.000Z';
  record.write(userData, { machineIdHash: 'h1', lastSeenAt: newer }, shared);
  record.write(userData, { machineIdHash: 'h1', lastSeenAt: older }, shared); // كتابة أقدم ما تنزّلش
  assert.equal(record.read(userData, shared).lastSeenAt, newer);
  // تعديل يدوي لنسخة واحدة بيبطل ختمها، والنسخة التانية تحكم.
  const personalPath = path.join(userData, 'license-record.json');
  const tampered = JSON.parse(fs.readFileSync(personalPath, 'utf8'));
  tampered.lastSeenAt = older;
  fs.writeFileSync(personalPath, JSON.stringify(tampered));
  record.resetMemory();
  assert.equal(record.read(userData, shared).lastSeenAt, newer);
  assert.equal(ls.maxLastSeenAt(older, newer), newer);
  const built = ls.licenseStateInput({
    storedLicense: { activated: true, type: 'yearly', expiresAt: '2027-06-01', lastSeenAt: older },
    verification: { valid: true, reason: 'code_valid' },
    record: { lastSeenAt: newer },
    integrityResult: { checked: true, ok: true },
    machineIdHash: 'h1', now: Date.parse('2026-06-01T00:00:00.000Z')
  });
  assert.equal(built.input.clock.status, 'rolled_back');
});

await test('A3/A8/A10: حدود مسجّلة بصراحة، وv1 ما اتكسرش', () => {
  const docs = read('docs/license-limits.md');
  assert.match(docs, /A3[\s\S]*بلا خادم/);
  assert.match(docs, /A8[\s\S]*غير مغلق/);
  assert.match(docs, /A10[\s\S]*غير مشفّرة/);
  assert.match(read('electron/sync/syncServer.cjs'), /\/v1\/pair/);
  assert.match(read('src/pages/Settings.tsx'), /data-db-encryption-limit="1"[\s\S]*?قاعدة البيانات غير مشفّرة على القرص/);
});

await test('A9: تحذير القرص مشروط بمصدر disk-serial + سياسة إعادة إصدار', () => {
  assert.equal(hardware.pickHardwareId({ disks: ['WD-123456'] }).source, 'disk-serial');
  assert.equal(hardware.pickHardwareId({ uuid: '12345678-1234-1234-1234-1234567890ab', disks: ['WD-123456'] }).source, 'smbios-uuid');
  const settings = read('src/pages/Settings.tsx');
  assert.match(settings, /machineIdSource === 'disk-serial'[\s\S]*?تبديل القرص يحتاج كودًا جديدًا من البائع \(إعادة إصدار\)/);
});

await test('زر التحديث: النصوص الحرفية وموافق تنزيل وتثبيت مباشرة بلا حوار تاني', () => {
  const banner = read('src/components/DesktopUpdateBanner.tsx');
  for (const text of ['البحث عن تحديثات', 'جاري البحث', 'أنت على أحدث نسخة من البرنامج',
    'يوجد تحديث، هل تريد التحديث الآن؟', 'موافق', 'لاحقًا']) {
    assert.ok(banner.includes(text), 'ناقص: ' + text);
  }
  assert.doesNotMatch(banner, /جاري البحث عن تحديث|أنت على أحدث إصدار|تحديثات البرنامج|مفيش تحديث/);
  assert.match(banner, /act\('approve'\)/);
  const desktop = read('electron/updates/desktop.cjs');
  assert.match(desktop, /confirmInstall: async \(\) => true/);
  assert.doesNotMatch(desktop, /showMessageBox/);
  assert.match(read('electron/updates/controller.cjs'), /async function approve\(\)[\s\S]*?download\(\)[\s\S]*?install\(\)/);
});

await test('F-sound: صوت للجديد بس، لا عند كل فتح ولا تكرار', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b3-sound-'));
  const outfile = path.join(tmp, 'sound.mjs');
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'src/lib/notificationSound.ts')],
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error'
  });
  const sound = await import(pathToFileURL(outfile).href);
  const store = {
    data: new Map(),
    getItem(k) { return this.data.has(k) ? this.data.get(k) : null; },
    setItem(k, v) { this.data.set(k, v); }
  };
  assert.deepEqual(sound.takeNewNotificationIds(['ann:1', 'update:1.7.44'], store), [], 'أول تشغيل لازم زرع صامت');
  assert.deepEqual(sound.takeNewNotificationIds(['ann:1', 'update:1.7.44'], store), [], 'تكرار عند الفتح');
  assert.deepEqual(sound.takeNewNotificationIds(['ann:1', 'ann:2'], store), ['ann:2']);
  assert.deepEqual(sound.takeNewNotificationIds(['ann:2'], store), []);
  const topbar = read('src/components/TopBar.tsx');
  assert.match(topbar, /notifyNewArrivals\(list\.map\(a => 'ann:' \+ a\.id\)\)/);
  assert.match(topbar, /notifyNewArrivals\(\['update:' \+ st\.version\]\)/);
});

await test('D2 UI: بانر الختم المعلّق بكلمة سر الأرباح ورسالة needsSetup قصيرة', () => {
  const layout = read('src/components/Layout.tsx');
  assert.match(layout, /externalModification\.pendingSeal/);
  assert.match(layout, /dbAcknowledgePendingSeal\?\.\(sealPassword\)/);
  assert.match(layout, /data-acknowledge-seal="1"/);
  assert.match(layout, /res\?\.needsSetup[\s\S]*?عيّن كلمة مرور الأرباح أولاً من صفحة الأرباح\./);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed ? 1 : 0);
