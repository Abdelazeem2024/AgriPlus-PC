/**
 * المرحلة 1 — صف النسخة الكاملة في شاشة الاستعادة: عدد الفواتير وآخر فاتورة في الصف نفسه.
 *
 * العيب: صف `.agpbackup` كان يقول حجم الملف و«نسخة كاملة من البرنامج» فقط — 196 كيلوبايت لا تقول
 * شيئاً، و6 كيلوبايت بجانبها تُقرأ في الاتجاه الخطأ. والصف هو الذي تُختار نسخته سلفاً، وهو الوحيد
 * الذي لا يستطيع صاحب المحل مقارنة محتواه بنفسه.
 *
 * الإصلاح: الصف يظهر «جارٍ الفحص...» ثم يُملأ بعدّد الفواتير وآخر فاتورة، أو يقول صراحة إن العدد
 * لم يُقرأ (أو أن النسخة محمية بكلمة مرور) — لا صفّ يبقى صامتاً عن محتواه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== صف النسخة الكاملة: العدد وآخر فاتورة داخل الصف ===\n');

const html = fs.readFileSync('electron/recovery.html', 'utf8');

/** دالتا الشاشة النصيتان، تُقرآن من الملف نفسه لا من نسخة في الاختبار. */
function screenHelpers() {
  const grab = (name) => {
    const start = html.indexOf('function ' + name + '(');
    assert.ok(start > -1, 'الشاشة لا تحمل الدالة ' + name);
    const end = html.indexOf('\n    }', start);
    assert.ok(end > start, 'نهاية الدالة ' + name + ' غير معروفة');
    return html.slice(start, end + 6);
  };
  const code = grab('countInvoicesText') + '\n' + grab('archiveFactsText');
  return new Function(code + '\nreturn { countInvoicesText, archiveFactsText };')();
}

function fortyInvoices() {
  const out = [];
  for (let i = 0; i < 40; i++) {
    out.push({
      id: 'inv-' + i, number: 'INV-' + String(i).padStart(7, '0'), customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 30, total: 30, costAtSale: 100 }],
      subtotal: 30, discount: 0, total: 30, notes: '', date: '2026-12-09',
      createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z'
    });
  }
  return out;
}

await test('ص2ر.2أ) العدد يُقال بعربية صحيحة في الصف (0/1/2/3/11)', () => {
  const { countInvoicesText } = screenHelpers();
  assert.equal(countInvoicesText(0), 'لا فواتير');
  assert.equal(countInvoicesText(1), 'فاتورة واحدة');
  assert.equal(countInvoicesText(2), 'فاتورتان');
  assert.equal(countInvoicesText(3), '3 فواتير');
  assert.equal(countInvoicesText(40), '40 فاتورة');
});

await test('ص2ر.2ب) قبل الفحص «جارٍ الفحص...»، وبعد فشل القراءة «لم يُقرأ عدد فواتيره»', () => {
  const { archiveFactsText } = screenHelpers();
  assert.equal(archiveFactsText({ isArchive: true, invoices: null }), 'جارٍ الفحص...', 'الصف صامت قبل الفحص');
  assert.equal(archiveFactsText({ isArchive: true, invoices: 40 }), '40 فاتورة');
  assert.equal(archiveFactsText({ isArchive: true, invoices: null, factsNote: 'لم يُقرأ عدد فواتيره' }), 'لم يُقرأ عدد فواتيره');
  assert.equal(archiveFactsText({ isArchive: true, invoices: null, factsNote: 'محمية بكلمة مرور — تُقرأ بعد إدخالها' }), 'محمية بكلمة مرور — تُقرأ بعد إدخالها');
});

await test('ص2ر.2ج) الصف يرسم العدد، والملء يقع بعد رسم القائمة ويستبدل الصف في مكانه', () => {
  assert.match(html, /parts\.push\(archiveFactsText\(c\)\)/, 'صف الأرشيف لا يرسم عدد الفواتير');
  assert.match(html, /async function fillArchiveFacts\(\)/, 'لا ملء لصفوف الأرشيف بعد الرسم');
  assert.match(html, /renderAll\(\);\s*\n\s*fillArchiveFacts\(\);/, 'الملء لا يبدأ بعد رسم القائمة');
  assert.match(html, /replaceChild\(renderRow\(c\), old\)/, 'الصف لا يُستبدل في مكانه بعد الملء (يفقد ترتيبه)');
  assert.match(html, /dbRecoveryInspectFile\(c\.path, ''\)/, 'الملء لا يفحص الملف');
  assert.match(html, /لم يُقرأ عدد فواتيره/, 'لا نص يقول إن العدد لم يُقرأ');
});

// ملف واحد للاختبارين: تحميل الوحدة مرتين في عملية واحدة يعيد القاعدة نفسها المفتوحة.
const shared = loadDbModule({ tag: 's2row' });
const db = shared.db;
const userData = shared.userData;
const backupFolder = path.join(userData, 'auto-backups');

await test('ص2ر.2د) على أرشيف حقيقي: القائمة تُرجع الصف بلا عدد، والفحص يقول 40 وآخر رقم', async () => {
  assert.equal(db.saveAllData(basePayload({ invoices: fortyInvoices() }), { replaceAll: true }).success, true, 'تهيئة القاعدة فشلت');
  fs.mkdirSync(backupFolder, { recursive: true });
  const cfg = { backupPath: backupFolder, enabled: true, frequency: 'daily', scheduledTime: 'upon_open', retentionCount: 15 };
  fs.writeFileSync(path.join(userData, 'backup-config.json'), JSON.stringify(cfg), 'utf8');
  const archivePath = path.join(backupFolder, 'agriplus-auto-backup-2026-12-09_07-15-00.agpbackup');
  const backupArchive = require(path.join(process.cwd(), 'electron', 'backupArchive.cjs'));
  const made = await backupArchive.createBackupArchive({
    dbMod: db, licenseMod: { getMachineId: () => 'test-machine' }, userDataDir: userData, appVersion: '1.7.6'
  }, { destFilePath: archivePath, uiPreferences: {}, backupConfig: cfg, reason: 'auto', isAuto: true });
  assert.equal(made.success, true, 'بناء نسخة .agpbackup فشل: ' + (made.error || ''));

  // 1) الصف كما يُرسم أول مرة: العدد غير معروف، فالشاشة تقول «جارٍ الفحص...»
  const listed = db.listRecoveryCandidates();
  const row = listed.candidates.find((c) => c.path === archivePath);
  assert.ok(row, 'نسخة .agpbackup غير مدرجة في القائمة');
  assert.equal(row.isArchive, true, 'النسخة لم تُعرَّف كأرشيف');
  assert.ok(row.invoices === null || row.invoices === undefined, 'القائمة تُرجع عدداً قبل الفحص: ' + row.invoices);
  const { archiveFactsText } = screenHelpers();
  assert.equal(archiveFactsText(row), 'جارٍ الفحص...', 'الصف لا يقول إنه يُفحص');

  // 2) بعد الفحص: العدد وآخر رقم — وهو ما يملأ به الصف
  const info = await db.inspectRecoveryArchive(archivePath);
  assert.equal(info.invoices, 40, 'عدد فواتير الأرشيف ' + info.invoices + ' بدل 40');
  assert.ok(info.newestInvoiceNumber, 'لا رقم لأحدث فاتورة داخل الأرشيف');
  const filled = { ...row, invoices: info.invoices, newestInvoiceNumber: info.newestInvoiceNumber, newestInvoiceDate: info.newestInvoiceDate };
  assert.equal(archiveFactsText(filled), '40 فاتورة', 'الصف بعد الفحص لا يقول 40');
});

await test('ص2ر.2هـ) أرشيف تالف: الصف يقول إن العدد لم يُقرأ، ولا يبقى «جارٍ الفحص...»', async () => {
  const broken = path.join(backupFolder, 'agriplus-auto-backup-2026-12-09_08-15-00.agpbackup');
  fs.writeFileSync(broken, Buffer.from('ليس أرشيفاً'));
  const listed = db.listRecoveryCandidates();
  const row = listed.candidates.find((c) => c.path === broken);
  assert.ok(row, 'الملف التالف غير مدرج — أو الصف يُخفى بدل أن يُقرأ عدده');
  const info = await db.inspectRecoveryArchive(broken);
  assert.notEqual(info.invoices === undefined ? null : info.invoices, 40, 'الملف التالف أعطى عدداً');
  const { archiveFactsText } = screenHelpers();
  const filled = { ...row, factsNote: 'لم يُقرأ عدد فواتيره' };
  assert.equal(archiveFactsText(filled), 'لم يُقرأ عدد فواتيره');
  assert.doesNotMatch(archiveFactsText(filled), /جارٍ/, 'الصف يبقى معلَّقاً على «جارٍ الفحص...» بعد فشل القراءة');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
