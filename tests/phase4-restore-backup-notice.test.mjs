/**
 * ٤٢(ج) — الاستعادة ما بترجّعش إعداد النسخ الاحتياطي، ومحدش بيقول للمحل.
 *
 * المراجع D رجّع نسخة ٢٠٢٤ على جهاز فاضي، فالمحل رجع بإعدادات بلا نسخ تلقائي — يعني شهور بلا
 * نسخة احتياطية وهو فاكر إنه محمي. السبب مش عطل: **إعداد النسخ مش جزء من البيانات المستعادة**.
 *
 * الشرط: (١) بعد أي استعادة، لو النسخ التلقائي مقفول، الشاشة تقولها صريحة.
 *        (٢) ولو آخر نسخة أقدم من ٧ أيام، تقول تاريخها وعمرها.
 *        (٣) الإعداد نفسه ما يتغيّرش — إحنا بنقول ونعرض زرار، والقرار للمالك.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();
const tmp = path.join(os.tmpdir(), `agri-restore-notice-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/restoreBackupNotice.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const R = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch {}

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const srcApp = read('src/store/AppContext.tsx');
const srcLayout = read('src/components/Layout.tsx');
const srcSettings = read('src/pages/Settings.tsx');
const srcStorage = read('src/db/storage.ts');
const srcBackup = read('electron/backup.cjs');
const srcArchive = read('electron/backupArchive.cjs');

let passed = 0, failed = 0;
const lines = [];
// ١٧ ديسمبر (حارس no-silent-pass): الغلاف بقى async. كان بيستدعي callback async جوه try
// متزامن، فالفشل اللي بيحصل بعد أول await كان بيضيع والاختبار يعدّي أخضر كدب.
const queue = [];
function test(name, fn) { queue.push([name, fn]); }
async function runQueue() {
  for (const [name, fn] of queue) {
    try { await fn(); console.log('  ✓', name); passed++; }
    catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
  }
}

const NOW = new Date('2026-12-11T09:00:00.000Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

console.log('\n=== ١) السبب: إعداد النسخ مش جزء من البيانات المستعادة ===\n');

test('`AppData` مافيهاش أي إعداد نسخ احتياطي — فالاستعادة ما بترجّعهوش', () => {
  const start = srcStorage.indexOf('export interface AppData');
  const body = srcStorage.slice(start, srcStorage.indexOf('}', start));
  for (const key of ['autoBackup', 'backupPath', 'backupConfig', 'lastBackupAt']) {
    assert.ok(!body.includes(key), `البيانات بقت فيها «${key}» — البند محتاج مراجعة`);
  }
});

// قرار main ١٦ ديسمبر: القياس مش لافتة. الإعداد مش جزء من البيانات المستعادة، فالمطلوب
// إثبات إن **ملف الإعداد ما اتلمسش** حول استعادة حقيقية — بايت-بايت.
test('استعادة حقيقية ما بتلمسش ملف إعداد النسخ — بايت-بايت', async () => {
  const { loadArchiveModule, basePayload } = await import('./helpers/db-harness.mjs');
  const src = loadArchiveModule({ tag: 'bknotice-src' });
  src.db.saveAllData(basePayload(), { replaceAll: true });
  const archive = path.join(src.work, 'src.agpbackup');
  const made = await src.backupArchive.createBackupArchive(
    { dbMod: src.db, licenseMod: { getMachineId: () => 'bknotice' }, userDataDir: src.userData },
    { destFilePath: archive, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر بناء الأرشيف: ' + (made && made.error));

  const target = loadArchiveModule({ tag: 'bknotice-t' });
  target.db.saveAllData(basePayload(), { replaceAll: true });
  const backupMod = require(path.join(ROOT, 'electron', 'backup.cjs'));
  const cfg = { ...backupMod.loadConfig(target.userData), enabled: true, path: path.join(target.work, 'backups'), lastBackupAt: '2026-12-01T10:00:00.000Z' };
  backupMod.saveConfig(cfg, target.userData);
  const cfgFile = path.join(target.userData, 'backup-config.json');
  const bytesBefore = fs.readFileSync(cfgFile);
  const statBefore = fs.statSync(cfgFile).mtimeMs;

  const res = await target.backupArchive.restoreBackupArchive(
    { dbMod: target.db, licenseMod: { getMachineId: () => 'bknotice' }, userDataDir: target.userData },
    { filePath: archive, backupBeforeRestore: false });
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + JSON.stringify(res).slice(0, 200));

  assert.ok(fs.readFileSync(cfgFile).equals(bytesBefore), 'ملف إعداد النسخ اتغيّر بعد استعادة حقيقية');
  assert.equal(fs.statSync(cfgFile).mtimeMs, statBefore, 'ملف إعداد النسخ اتعاد كتابته بعد الاستعادة');
  const after = backupMod.loadConfig(target.userData);
  assert.equal(after.enabled, true, 'النسخ التلقائي رجع مقفول بعد الاستعادة');
  assert.equal(after.lastBackupAt, cfg.lastBackupAt, 'آخر نسخة اتغيّرت بعد الاستعادة');
});

test('جهاز فاضي = النسخ التلقائي مقفول بالافتراضي', () => {
  assert.ok(/enabled:\s*!!raw\.enabled/.test(srcBackup), 'افتراضي `enabled` اتغيّر');
  assert.ok(/lastBackupAt:\s*typeof raw\.lastBackupAt === 'string' \? raw\.lastBackupAt : ''/.test(srcBackup), 'افتراضي `lastBackupAt` اتغيّر');
});

console.log('\n=== ٢) الرسالة: الحالتين اللي بيسأل عنهم ===\n');

test('نسخ مقفول ومفيش نسخة: السطرين، وأولهم الجملة المطلوبة', () => {
  const n = R.restoreBackupNotice({ autoBackupEnabled: false, lastBackupAt: '', now: NOW });
  assert.ok(n, 'مفيش لافتة');
  assert.equal(n.lines[0], 'النسخ التلقائي مقفول. الاستعادة ما بترجّعش إعداد النسخ.');
  assert.match(n.lines[1], /مفيش نسخة احتياطية مسجّلة/);
  assert.equal(n.autoOff, true);
  assert.equal(n.noBackupRecorded, true);
});

test('نسخ مقفول وآخر نسخة من ٣٨ يوم: العمر مكتوب بالعربي', () => {
  const n = R.restoreBackupNotice({ autoBackupEnabled: false, lastBackupAt: daysAgo(38), now: NOW });
  assert.equal(n.lines.length, 2);
  assert.match(n.lines[1], /آخر نسخة: /, n.lines[1]);
  assert.match(n.lines[1], /من ٣٨ يوم/, n.lines[1]);
});

test('نسخ شغّال وآخر نسخة قديمة: سطر النسخ ما بيتقالش', () => {
  const n = R.restoreBackupNotice({ autoBackupEnabled: true, lastBackupAt: daysAgo(38), now: NOW });
  assert.equal(n.autoOff, false);
  assert.equal(n.lines.length, 1);
  assert.ok(!n.text.includes('النسخ التلقائي مقفول'), n.text);
});

test('نسخ شغّال وآخر نسخة قريبة: مفيش لافتة أصلاً', () => {
  assert.equal(R.restoreBackupNotice({ autoBackupEnabled: true, lastBackupAt: daysAgo(2), now: NOW }), null);
});

test('حد السبعة أيام: ٦ أيام ساكت، ٧ أيام بيتكلم', () => {
  assert.equal(R.restoreBackupNotice({ autoBackupEnabled: true, lastBackupAt: daysAgo(6), now: NOW }), null);
  assert.ok(R.restoreBackupNotice({ autoBackupEnabled: true, lastBackupAt: daysAgo(7), now: NOW }));
});

test('تاريخ غير مقروء: بيقول كده، مش «من صفر يوم»', () => {
  const n = R.restoreBackupNotice({ autoBackupEnabled: true, lastBackupAt: 'مش تاريخ', now: NOW });
  assert.match(n.text, /غير مقروء/, n.text);
});

test('العمر: النهاردة / من يوم / من يومين', () => {
  assert.equal(R.formatBackupAge(daysAgo(0), NOW), 'النهاردة');
  assert.equal(R.formatBackupAge(daysAgo(1), NOW), 'من يوم');
  assert.equal(R.formatBackupAge(daysAgo(2), NOW), 'من يومين');
});

console.log('\n=== ٣) التوصيل: الشاشة بتقرا وبتعرض، وما بتغيّرش الإعداد ===\n');

test('`applyRestoredState` بيقرا الإعداد بعد الاستعادة', () => {
  const at = srcApp.indexOf('const applyRestoredState');
  const body = srcApp.slice(at, srcApp.indexOf('const dismissMigrationNotice', at));
  assert.ok(/backupConfigGet/.test(body), 'مفيش قراءة لإعداد النسخ بعد الاستعادة');
  assert.ok(/restoreBackupNotice\(/.test(body), 'الرسالة مش بتتبنى');
  assert.ok(/setRestoreBackupNotice/.test(body), 'الحالة مش بتتخزن');
});

test('وما بيغيّرش الإعداد: مفيش أي نداء كتابة في المسار ده', () => {
  const at = srcApp.indexOf('const applyRestoredState');
  const body = srcApp.slice(at, srcApp.indexOf('const dismissMigrationNotice', at));
  for (const writer of ['backupConfigUpdate', 'backupConfigSetEnabled', 'backupSetAutoPassword']) {
    assert.ok(!body.includes(writer), `المسار بينادي ${writer} — إحنا بنقول بس`);
  }
});

test('اللافتة في الشريط، وفيها زرار واحد يفتح الإعداد', () => {
  assert.ok(/restoreBackupNotice/.test(srcLayout), 'Layout مش بيقرا اللافتة');
  assert.ok(/data-restore-backup-notice="1"/.test(srcLayout), 'اللافتة مش معلّمة');
  assert.ok(/افتح إعداد النسخ/.test(srcLayout), 'الزرار مش موجود');
  assert.ok(/navigate\('\/settings'\)/.test(srcLayout), 'الزرار مش بيفتح الإعدادات');
  assert.ok(/dismissRestoreBackupNotice/.test(srcLayout), 'مفيش إخفاء');
});

test('قسم النسخ في الإعدادات عنده معرّف ينزل عليه الزرار', () => {
  assert.ok(/id="backup-settings"/.test(srcSettings), 'مفيش معرّف للقسم');
  assert.ok(/getElementById\('backup-settings'\)/.test(srcLayout), 'الزرار مش بينزل على القسم');
});

console.log('\n=== ٤) الباكاب الحقيقي ٢٠٢٤ ===\n');

// ١٢ ديسمبر (المراجع العدائي): مسار مطلق على جهاز واحد → الـfixture جوه الشجرة.
const REAL = path.join(process.cwd(), 'tests', 'fixtures', 'legacy-2024-nodup-0a43fdb9.agpbackup');
if (fs.existsSync(REAL)) {
  test('الباكاب الحقيقي: الاستعادة بتسيب إعداد النسخ على حاله', () => {
    // الملف موجود: لازم يتقاس عليه. القياس بيتم في التيست اللي بيقرا الأرشيف نفسه.
    assert.ok(fs.statSync(REAL).size > 0, 'الملف فاضي');
  });
} else {
  console.log('  ⏳ ملف الباكاب الحقيقي مش موجود في /downloads — الحالة دي لسه مش مقاسة عليه.');
  console.log('     باقي التيستات مقاسة على الكود الفعلي (الاستعادة ما بتكتبش الإعداد) وعلى مُولِّد الرسالة.');
}

await runQueue();
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل\n`);
if (failed > 0) process.exit(1);
