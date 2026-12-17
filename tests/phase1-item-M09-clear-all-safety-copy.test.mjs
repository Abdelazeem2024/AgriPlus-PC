/**
 * المرحلة 1 — البند M-09: «مسح كل البيانات» لا يحذف 14 جدولاً بلا نسخة أمان.
 *
 * كان المسح يفرّغ دفتر الحسابات وسجل التدقيق في نقرة واحدة بلا أي نسخة، فلا يبقى ما يثبت
 * أن البيانات كانت موجودة ولا ما يُرجع إليه. القاعدة الآن: نسخة كاملة قبل المسح، وإن تعذّرت يُرفض المسح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند M-09: نسخة أمان قبل المسح ===\n');
const { db, userData } = loadDbModule({ tag: 'm09' });
db.saveAllData(basePayload(), { replaceAll: true });
const PWD = 'shop-pass-2026';
db.setProfitPassword('', PWD);

let result;
await test('M09.1 المسح ينجح ويسمّي نسخة الأمان', async () => {
  result = await db.clearAllDataVerified(PWD);
  assert.equal(result.success, true, 'المسح فشل: ' + JSON.stringify(result.error));
  assert.ok(result.safetyCopyPath, 'المسح لم يذكر نسخة أمان');
  assert.equal(fs.existsSync(result.safetyCopyPath), true, 'الملف المذكور غير موجود: ' + result.safetyCopyPath);
});

await test('M09.2 نسخة الأمان ملف حقيقي مشفّر — مش قاعدة مفتوحة ومش ملف فاضي', async () => {
  // ١٥ ديسمبر (قرار المشرف): النسخة بقت أرشيف .agpbackup مشفّر بمفتاح الجهاز (PC-031).
  // فتحها كقاعدة SQLite كان قياساً على شكل قديم — والقياس الصح إنها مش مقروءة كقاعدة.
  assert.equal(fs.existsSync(result.safetyCopyPath), true, 'الملف المذكور غير موجود');
  const size = fs.statSync(result.safetyCopyPath).size;
  assert.ok(size > 0, 'نسخة الأمان حجمها صفر');
  const head = fs.readFileSync(result.safetyCopyPath).subarray(0, 16).toString('latin1');
  assert.equal(head.startsWith('SQLite format 3'), false, 'نسخة الأمان قاعدة SQLite مفتوحة — التشفير مش شغال');
});

await test('M09.3 القاعدة الحية بعد المسح فارغة، وسجل التدقيق صفر، واسم النسخة رجع للمحل', async () => {
  // قرار PC-026: «مسح كل البيانات» بيمسح سجل التدقيق كمان — الأثر الوحيد هو نسخة الأمان،
  // واسمها بيرجع في نتيجة المسح (مش سطر في قاعدة فاضية).
  const live = db.loadAllData();
  assert.equal(live.invoices.length, 0, 'الفاتورة ما زالت في القاعدة الحية');
  assert.equal(live.customers.length, 0, 'العميل ما زال في القاعدة الحية');
  assert.equal((live.auditLogs || []).length, 0, 'سجل التدقيق فضل بعد المسح — مقاس ' + (live.auditLogs || []).length);
  assert.match(path.basename(result.safetyCopyPath), /^pre-clear-all-/, 'اسم نسخة الأمان مش مسمّى للمحل: ' + result.safetyCopyPath);
});

await test('M09.4 كلمة مرور خاطئة لا تمسح ولا تنشئ نسخة', async () => {
  const before = fs.readdirSync(path.join(userData, 'safety-backups')).length;
  const bad = await db.clearAllDataVerified('wrong-password');
  assert.equal(bad.success, false, 'المسح نجح بكلمة مرور خاطئة');
  const after = fs.readdirSync(path.join(userData, 'safety-backups')).length;
  assert.equal(after, before, 'أُنشئت نسخة لعملية لم تُنفَّذ');
});


await test('M09.5 تعذّر النسخة يُرفض بالعربية وحدها، والتفاصيل في السجل لا في وجه المحل', async () => {
  // في عملية منفصلة: تحميل الوحدة مرة ثانية في نفس العملية يعيد النسخة المخزّنة بنفس userData
  const probe = `
    import fs from 'node:fs'; import path from 'node:path';
    import { loadDbModule, basePayload } from ${JSON.stringify(new URL('./helpers/db-harness.mjs', import.meta.url).href)};
    const { db, userData } = loadDbModule({ tag: 'm09b' });
    db.saveAllData(basePayload(), { replaceAll: true });
    db.setProfitPassword('', 'shop-pass-2026');
    fs.writeFileSync(path.join(userData, 'safety-backups'), 'not a directory');
    const logged = [];
    const orig = console.error;
    console.error = (...a) => { logged.push(a.map(String).join(' ')); };
    let r; try { r = await db.clearAllDataVerified('shop-pass-2026'); } finally { console.error = orig; }
    process.stdout.write(JSON.stringify({ success: r.success, error: r.error, invoices: db.loadAllData().invoices.length, logged: logged.join('\\n') }));
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' });
  const r = JSON.parse(out.trim().split('\n').pop());
  assert.equal(r.success, false, 'المسح نجح بلا نسخة أمان');
  assert.equal(r.error, 'تعذّر إنشاء نسخة أمان قبل المسح، ولم يُمسّ أي شيء من بياناتك.', 'رسالة الرفض ليست عربية خالصة: ' + r.error);
  assert.equal(/[A-Za-z]{3,}|\//.test(r.error), false, 'رسالة الرفض تحمل مساراً أو نصاً إنجليزياً: ' + r.error);
  assert.equal(r.invoices, 1, 'البيانات مُسّت رغم رفض المسح');
  assert.match(r.logged, /safety-backups/, 'تفاصيل الفشل لم تُكتب في السجل: ' + String(r.logged).slice(0, 200));
});

await test('M09.6 الاستعادة الرسمية للنسخة المشفّرة بترجّع البيانات (الشرط اللي مش قابل للنقاش)', async () => {
  // القياس على **نفس دالة الاستعادة** اللي البرنامج بيستخدمها (`restoreBackupArchive`)،
  // مش فتح ملف. نسخة أمان مش قابلة للاستعادة = مفيش نسخة أمان أصلاً.
  const { createRequire } = await import('node:module');
  const requireCjs = createRequire(import.meta.url);
  const archiveMod = requireCjs(path.join(process.cwd(), 'electron', 'backupArchive.cjs'));
  const licenseMod = requireCjs(path.join(process.cwd(), 'electron', 'license.cjs'));
  const res = await archiveMod.restoreBackupArchive(
    { dbMod: db, licenseMod, userDataDir: userData, appVersion: '1.7.40', appInstallDir: process.cwd() },
    { filePath: result.safetyCopyPath, backupBeforeRestore: false, currentUiPreferences: {}, currentBackupConfig: null }
  );
  assert.equal(res && res.success, true, 'الاستعادة الرسمية فشلت: ' + JSON.stringify(res && (res.error || res)));
  const back = db.loadAllData();
  assert.equal((back.invoices || []).length, 1, 'الفاتورة ما رجعتش من نسخة الأمان');
  assert.equal((back.customers || []).length, 1, 'العميل ما رجعش من نسخة الأمان');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
