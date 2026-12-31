/**
 * حارس سلوكي (قاعدة اليقين): فشل مزامنة أحدث تغييرات للقاعدة قبل التصدير/النسخ.
 *
 * البابين `handleLegacyJsonExport` و`handleRunBackupNow` كانا بينادوا
 * `flushToSqlite()` ويرموا نتيجته — فلو الحفظ فشل (قرص ممتلئ مثلاً) الملف/
 * النسخة بيخرجوا ناقصين آخر شغل، والشاشة تقول «✓ نجح التصدير». باب الأرشيف
 * وباب JSON في التقارير بيرفضوا عند الفشل؛ البابين دول بقوا زيهم.
 *
 * القياس سلوكي على الشاشة الحقيقية: `dbSave` (القاعدة) بيرجع فشلاً مسمّى،
 * بنضغط الزرار الحقيقي، ونشوف: باب التصدير/النسخ اتنادى ولا لأ؟ والرسالة
 * اللي وصلت للمحل فيها ✓ ولا رفض مسمّى؟ وبعدها الحفظ ينجح (ضابط إيجابي):
 * نفس الزرارين لازم يشتغلوا ويقولوا ✓ — الرفض مش قفل دائم.
 *
 * ضابط سلبي: رجوع أي باب لـ`await flushToSqlite()` بلا فحص بيخلي النداء
 * يحصل والـ✓ تظهر، فيسقط الحارس (مُتحقق منه بإعادة العيب يدوياً).
 */
import assert from 'node:assert/strict';
import { mountApp } from './helpers/appcontext-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const data = {
  products: [], customers: [], representatives: [], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], customerSettlements: [],
  settings: { name: 'المحل', phone: '', currency: 'ج.م', profitPassword: '', backupBeforeRestore: true },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};

let failFlush = false;
let exportFileCalls = 0;
let backupRunCalls = 0;
const alerts = [];

const ctx = await mountApp({
  data,
  page: 'components/BackupRestoreSection',
  electronAPI: {
    dbSave: async () => failFlush
      ? { success: false, error: 'قرص ممتلئ (تجريبي)' }
      : { success: true },
    backupExportArchive: async () => ({ success: true }),
    backupConfigGet: async () => ({
      backupPath: '/backups', enabled: false, frequency: 'daily', scheduledTime: '20:00',
      retentionCount: 7, backupBeforeRestore: true, backupBeforeMigrate: true,
      lastBackupDate: '', lastBackupAt: '', lastBackupFile: '', lastBackupOk: null,
      lastBackupStatus: '', lastError: ''
    }),
    backupListFolder: async () => ({ backupFolder: { files: [] }, safetyFolder: { files: [] } }),
    dbExportJsonFile: async () => {
      exportFileCalls++;
      return { success: true, filePath: '/backups/agri-plus-full.json', fileSize: 1234,
        sectionCounts: { customers: 0, products: 0, invoices: 0 } };
    },
    backupRunNow: async () => {
      backupRunCalls++;
      return { success: true, fileSize: 1234, config: { backupPath: '/backups', lastBackupFile: 'auto.agpbackup' } };
    },
    showConfirmSync: () => true,
    showMessageSync: (msg) => { alerts.push(String(msg && msg.message ? msg.message : msg)); }
  }
});
await ctx.flush(500);

const root = ctx.window.document.getElementById('root');
async function clickText(label) {
  const btns = Array.from(root.querySelectorAll('button'));
  const b = btns.find(x => (x.textContent || '').replace(/\s+/g, ' ').trim() === label)
    || btns.find(x => (x.textContent || '').replace(/\s+/g, ' ').includes(label));
  if (!b) throw new Error('مفيش زرار «' + label + '» — الموجود: '
    + btns.map(x => (x.textContent || '').trim().slice(0, 24)).join(' | '));
  b.dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true }));
  await ctx.flush(800);
}

await test('تجهيز: شاشة النسخ الاحتياطي ظهرت وزرارا JSON والنسخ موجودان', () => {
  const labels = Array.from(root.querySelectorAll('button')).map(x => (x.textContent || '').trim());
  assert.ok(labels.some(l => l.includes('JSON كامل')), 'زرار JSON كامل غائب: ' + labels.join(' | '));
  assert.ok(labels.some(l => l.includes('أخذ نسخة الآن')), 'زرار أخذ نسخة الآن غائب: ' + labels.join(' | '));
});

failFlush = true;

await test('١) فشل الحفظ + JSON كامل ⇒ لا تصدير ولا ✓، رفض مسمّى بالسبب', async () => {
  alerts.length = 0; exportFileCalls = 0;
  await clickText('JSON كامل');
  assert.equal(exportFileCalls, 0, 'التصدير اتنفذ رغم فشل مزامنة البيانات — الملف ناقص آخر شغل');
  assert.ok(alerts.some(a => a.includes('تعذّر مزامنة البيانات قبل التصدير') && a.includes('قرص ممتلئ')),
    'مفيش رفض مسمّى بالسبب. الرسائل: ' + JSON.stringify(alerts));
  assert.ok(!alerts.some(a => a.includes('✓ نجح التصدير')),
    'ظهرت ✓ نجاح رغم فشل الحفظ: ' + JSON.stringify(alerts));
});

await test('٢) فشل الحفظ + أخذ نسخة الآن ⇒ لا نسخة ولا ✓، رفض مسمّى بالسبب', async () => {
  alerts.length = 0; backupRunCalls = 0;
  await clickText('أخذ نسخة الآن');
  assert.equal(backupRunCalls, 0, 'النسخة اتاخدت رغم فشل مزامنة البيانات — نسخة ناقصة آخر شغل');
  assert.ok(alerts.some(a => a.includes('تعذّر مزامنة البيانات قبل النسخ الاحتياطي') && a.includes('قرص ممتلئ')),
    'مفيش رفض مسمّى بالسبب. الرسائل: ' + JSON.stringify(alerts));
  assert.ok(!alerts.some(a => a.includes('✓ نجح التصدير')),
    'ظهرت ✓ نجاح رغم فشل الحفظ: ' + JSON.stringify(alerts));
});

failFlush = false;

await test('٣) ضابط إيجابي: الحفظ ناجح + JSON كامل ⇒ التصدير يتنفذ و✓ تظهر', async () => {
  alerts.length = 0; exportFileCalls = 0;
  await clickText('JSON كامل');
  assert.equal(exportFileCalls, 1, 'التصدير ما اتنفذش رغم نجاح الحفظ — الرفض بقى قفلاً دائماً');
  assert.ok(alerts.some(a => a.includes('✓ نجح التصدير')),
    'مفيش ✓ بعد تصدير ناجح. الرسائل: ' + JSON.stringify(alerts));
});

await test('٤) ضابط إيجابي: الحفظ ناجح + أخذ نسخة الآن ⇒ النسخة تتنفذ و✓ تظهر', async () => {
  alerts.length = 0; backupRunCalls = 0;
  await clickText('أخذ نسخة الآن');
  assert.equal(backupRunCalls, 1, 'النسخة ما اتاخدتش رغم نجاح الحفظ — الرفض بقى قفلاً دائماً');
  assert.ok(alerts.some(a => a.includes('✓ نجح التصدير')),
    'مفيش ✓ بعد نسخة ناجحة. الرسائل: ' + JSON.stringify(alerts));
});

await ctx.unmount();
console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed ? 1 : 0);
