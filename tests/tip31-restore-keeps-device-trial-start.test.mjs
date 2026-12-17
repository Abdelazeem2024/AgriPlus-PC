// استعادة نسخة قديمة ما ترجّعش `trial_start` بتاعها: القيمة على الجهاز تفضل، والمحل ما يطلعش
// للقراءة فقط بعد ما استعاد نسخته. (زي صف الترخيص: حالة جهاز مش بيانات محل.)
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot, sampleData } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

const b = boot();
const db = b.load('db.cjs'); const lic = b.load('license.cjs'); const arc = b.load('backupArchive.cjs');
const ctx = { dbMod: db, licenseMod: lic, userDataDir: b.userData, appVersion: '1.7.6', appInstallDir: b.installDir };

db.initDatabase();
const deviceStart = new Date().toISOString();
const fresh = sampleData(3);
fresh.trialStart = deviceStart;
db.saveAllData(fresh);
const bak = path.join(b.tmp, 'fresh.agpbackup');
assert.equal((await arc.createBackupArchive(ctx, { destFilePath: bak, isAuto: false, reason: 'manual_export' })).success, true);

// الجهاز شغّال من يومين، والنسخة اللي هيستعيدها تاريخها ٢٠٢٣
const nowStart = new Date(Date.now() - 2 * 864e5).toISOString();
// تعديل مقصود ١١/١٢ (بإذن المسار): التجهيز كان بيكتب تاريخ الجهاز بـ`saveAllData`، و`saveAllData`
// ما بيكتبش `trial_start` خالص (إصلاح الاستيراد) — فالقيمة اللي الحارس بيقارن معاها عمرها ما
// اتكتبت، والحارس بيقع في تجهيزه مش في الفحص. `writeTrialStart` هو المسار اللي بيكتب فعلًا.
db.writeTrialStart(nowStart);
db.saveAllData(sampleData(4));

const res = await arc.restoreBackupArchive(ctx, { filePath: bak, backupBeforeRestore: true });
assert.equal(res.success, true, 'الاستعادة نفسها فشلت: ' + (res.error || ''));

const after = db.readTrialStart();
assert.equal(after, nowStart, 'trial_start رجع لتاريخ الباكاب بدل تاريخ الجهاز');
const state = db.loadAllData();
assert.notEqual(String(state.trialStart), String(deviceStart), 'لسه بياخد تاريخ الباكاب');
// الفرق بيتقال في التحذيرات — التعليق في الكود بيوعد بده، فلازم يتحقق.
const warningsText = (res.warnings || []).join(' | ');
assert.match(warningsText, /تاريخ بداية التجربة/, 'الفرق ما اتقالش في التحذيرات: ' + warningsText);
assert.match(warningsText, new RegExp(deviceStart.slice(0, 10)), 'التحذير مش بيسمّي تاريخ النسخة');

console.log('\nالنتيجة: نجح (4 فحوص)');
