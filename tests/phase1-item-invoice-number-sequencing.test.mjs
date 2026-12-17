/**
 * المرحلة 1 — حكم رقم الفاتورة: العدّاد لا يعود إلى الوراء بسبب استعادة.
 *
 * (1) استعادة من داخل برنامج يعمل: يُقرأ `meta.invoice_seq` من القاعدة الحيّة قبل الاستبدال، ويُرفع
 *     العدّاد المستعاد إليه بعده — فلا يُعاد إصدار رقم خرج فعلاً.
 * (2) مسار الاستعادة (أفضل جهد): يُقرأ العدّاد من الملف الحيّ قبل الاستبدال؛ إن لم يُقرأ لا يُخمَّن رقم،
 *     ويُسجَّل ذلك، ويظهر إشعار واحد بكلمات المحل عند أول تشغيل.
 * (3) ممنوع: علامة استعادة داخل صيغة الرقم، وسؤال يحجب التشغيل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== حكم رقم الفاتورة: العدّاد لا يعود إلى الوراء ===\n');

function oneInvoice(id, number) {
  return {
    id, number, customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 30, total: 30, costAtSale: 100 }],
    subtotal: 30, discount: 0, total: 30, notes: '', date: '2026-12-09',
    createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z'
  };
}

await test('رقم.1 استعادة داخل برنامج يعمل: العدّاد يُرفع إلى ما كان في الحيّة، والرقم التالي لم يخرج قبلها', async () => {
  const { db, work } = loadDbModule({ tag: 'seq1' });
  assert.equal(db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true }).success, true);
  // نسخة قديمة: عدّادها عند 3
  const snapshot = path.join(work, 'early.db');
  await db.createConsistentSnapshot(snapshot);
  // ثم تُصدَر أرقام كثيرة في الحيّة — الإصدار هو الحفظ الذي يثبّت الرقم، لا السؤال عنه.
  // (تغيّر تصميمي: السؤال كان يستهلك رقماً، والحفظ المرفوض كان يحرقه فيبقى فجوة في الترقيم؛
  //  فانتقل الإصدار إلى الحفظ الذي يعتمد الرقم داخل معاملته.)
  const bulk = db.loadAllData();
  for (let i = 0; i < 42; i++) bulk.invoices.push(oneInvoice('b' + i, ''));
  assert.equal(db.saveAllData(bulk, {}).success, true, 'حفظ الفواتير الذي يُصدر الأرقام فشل');
  const issued = db.loadAllData().invoices.map((i) => i.number);
  const liveSeq = db.readLiveInvoiceSeq();
  assert.ok(liveSeq >= 42, 'عدّاد الحيّة ' + liveSeq + ' بدل 42 على الأقل');

  // الاستعادة كما يفعلها التطبيق: يُقرأ العدّاد قبل الاستبدال ثم يُرفع بعده
  const before = db.readLiveInvoiceSeq();
  db.closeDb();
  fs.copyFileSync(snapshot, db.getDbPath());
  for (const suffix of ['-wal', '-shm']) { try { fs.rmSync(db.getDbPath() + suffix, { force: true }); } catch { /* ignore */ } }
  const raised = db.raiseRestoredInvoiceSeq(before);
  assert.equal(raised.ok, true, 'رفع العدّاد فشل');
  const after = db.readInvoiceSeqFromFile(db.getDbPath());
  assert.ok(after >= before, 'العدّاد بعد الاستعادة ' + after + ' أقل من ' + before);
  const next = db.allocateNextInvoiceNumber();
  assert.equal(issued.includes(next), false, 'الرقم ' + next + ' خرج قبل الاستعادة وأُعيد إصداره');

  // تنظيف: الاختبارات تشترك في نسخة الوحدة نفسها، فالفواتير الجماعية تُعاد إلى صف واحد
  // حتى لا يصطدم حفظ لاحق بحارس الحذف الواسع.
  db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true, destructiveConfirmed: true });
});

await test('رقم.2 العدّاد لا يُخفَّض: رفع بحدّ أدنى أخفض لا يكتب على العدّاد', async () => {
  const { db } = loadDbModule({ tag: 'seq2' });
  assert.equal(db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true }).success, true);
  // الإصدار بالحفظ: عشر فواتير بأرقام فارغة تُعطى عشرة أرقام داخل معاملة الحفظ نفسها
  const bulk2 = db.loadAllData();
  for (let i = 0; i < 10; i++) bulk2.invoices.push(oneInvoice('k' + i, ''));
  assert.equal(db.saveAllData(bulk2, {}).success, true, 'حفظ الفواتير الذي يُصدر الأرقام فشل');
  const highSeq = db.readLiveInvoiceSeq();
  assert.ok(Number.isFinite(highSeq) && highSeq > 1, 'عدّاد الحيّة غير متوقع: ' + highSeq);
  const res = db.raiseRestoredInvoiceSeq(1);
  assert.equal(res.ok, true);
  assert.equal(res.raised, false, 'الرفع كتب على قاعدة عدّادها أعلى من الحد الأدنى');
  assert.equal(res.value, highSeq, 'الرفع خفّض العدّاد من ' + highSeq + ' إلى ' + res.value);
  assert.equal(db.readLiveInvoiceSeq(), highSeq, 'عدّاد الحيّة تغيّر بعد رفع بحدّ أدنى أخفض');

  // تنظيف: الاختبارات تشترك في نسخة الوحدة نفسها، فالفواتير الجماعية تُعاد إلى صف واحد
  // حتى لا يصطدم حفظ لاحق بحارس الحذف الواسع.
  db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true, destructiveConfirmed: true });
});

await test('رقم.3 مسار الاستعادة وعدّاد غير مقروء: لا تخمين، وسطر في السجل، وإشعار واحد عند أول تشغيل', async () => {
  const { db, userData } = loadDbModule({ tag: 'seq3' });
  assert.equal(db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true }).success, true);
  for (let i = 0; i < 5; i++) db.allocateNextInvoiceNumber();
  const dbPath = db.getDbPath();
  const good = path.join(userData, 'good.db');
  await db.createConsistentSnapshot(good);
  db.closeDb();
  // الملف الحيّ تالف: عدّاده لا يُقرأ
  fs.truncateSync(dbPath, Math.min(8192, fs.statSync(dbPath).size));
  assert.equal(db.readLiveInvoiceSeq(), null, 'عدّاد ملف تالف قُرئ');
  const res = db.recoverDatabaseFrom(good);
  assert.equal(res.success, true, 'الاستعادة من نسخة سليمة فشلت: ' + res.error);
  const log = fs.readFileSync(res.logPath, 'utf8');
  assert.match(log, /عدّاد أرقام الفواتير: لم يُقرأ/, 'السجل لا يقول إن العدّاد لم يُقرأ: ' + log);
  const first = db.loadAllData();
  assert.ok(first.invoiceSeqWarning && first.invoiceSeqWarning.message, 'لا إشعار عند أول تشغيل بعد الاستعادة');
  assert.match(first.invoiceSeqWarning.message,
    /أرقام الفواتير التي خرجت بعد النسخة التي استُعيدت قد تصدر مرة أخرى — راجع فواتيرك الورقية من /,
    'نص الإشعار ليس بكلمات المحل المتفق عليها: ' + first.invoiceSeqWarning.message);
  // يسمّي يوم النسخة وساعتها بدل «ذلك اليوم» — النسخة نفسها تحمل لحظتها.
  // وبأرقام عربية واحدة كبقية شاشات المحل (لا خلط ١٨:٤٠ مع 18:40).
  assert.match(first.invoiceSeqWarning.message, /يوم .+ الساعة [٠-٩]{2}:[٠-٩]{2} [صم]\.$/,
    'الإشعار لا يسمّي يوم النسخة وساعتها بأرقام المحل: ' + first.invoiceSeqWarning.message);
  assert.equal(/[0-9]/.test(first.invoiceSeqWarning.message), false,
    'أرقام لاتينية داخل جملة عربية: ' + first.invoiceSeqWarning.message);
  // AG-P1-2: الإشعار لا يُمحى بالقراءة (كان ذلك يُضيّعه قبل أن يرسمه الشريط)، بل بعد الإقرار.
  assert.ok(db.loadAllData().invoiceSeqWarning, 'الإشعار استُهلك بمجرد قراءته');
  db.ackInvoiceSeqWarning();
  const second = db.loadAllData();
  assert.equal(second.invoiceSeqWarning, undefined, 'الإشعار يتكرر بعد أن عُرض وأُقرّ');
});

await test('رقم.4 مسار الاستعادة وعدّاد مقروء: يُرفع ويُسجَّل الرقم في سجل الاستعادة', async () => {
  const { db, userData } = loadDbModule({ tag: 'seq4' });
  assert.equal(db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true }).success, true);
  const good = path.join(userData, 'low.db');
  await db.createConsistentSnapshot(good);           // عدّاد النسخة منخفض
  // الحيّة عند 7 — بالحفظ لا بالسؤال
  const bulk4 = db.loadAllData();
  for (let i = 0; i < 7; i++) bulk4.invoices.push(oneInvoice('m' + i, ''));
  assert.equal(db.saveAllData(bulk4, {}).success, true, 'حفظ الفواتير الذي يُصدر الأرقام فشل');
  const liveSeq = db.readLiveInvoiceSeq();
  const res = db.recoverDatabaseFrom(good);
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + res.error);
  const log = fs.readFileSync(res.logPath, 'utf8');
  assert.match(log, new RegExp('عدّاد أرقام الفواتير: رُفع إلى ' + liveSeq), 'السجل لا يذكر الرقم الذي رُفع إليه: ' + log);
  assert.ok(db.readLiveInvoiceSeq() >= liveSeq, 'العدّاد بعد الاستعادة أقل من ' + liveSeq);

  // تنظيف: الاختبارات تشترك في نسخة الوحدة نفسها، فالفواتير الجماعية تُعاد إلى صف واحد
  // حتى لا يصطدم حفظ لاحق بحارس الحذف الواسع.
  db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true, destructiveConfirmed: true });
});

await test('رقم.6 لا إشعار حين قُرئ العدّاد ورُفع: تنبيه في غير موضعه يُعلّم المحل تجاهل الذي يهم', async () => {
  const { db, userData } = loadDbModule({ tag: 'seq6' });
  assert.equal(db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true }).success, true);
  const good = path.join(userData, 'low2.db');
  await db.createConsistentSnapshot(good);
  for (let i = 0; i < 3; i++) db.allocateNextInvoiceNumber();
  db.ackInvoiceSeqWarning();   // ملف واحد لكل الاختبارات في هذه العملية: يُنظَّف قبل القياس
  const res = db.recoverDatabaseFrom(good);
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + res.error);
  assert.equal(fs.existsSync(path.join(path.dirname(db.getDbPath()), 'invoice-seq-not-recovered.json')), false,
    'علامة الإشعار كُتبت والعدّاد كان مقروءاً');
  assert.equal(db.loadAllData().invoiceSeqWarning, undefined, 'إشعار ظهر والعدّاد قُرئ ورُفع');
});

await test('رقم.7 استعادة من داخل برنامج يعمل لا تُنشئ الإشعار', async () => {
  const { db } = loadDbModule({ tag: 'seq7' });
  assert.equal(db.saveAllData(basePayload({ invoices: [oneInvoice('i1', 'INV-261209-0001')] }), { replaceAll: true }).success, true);
  for (let i = 0; i < 4; i++) db.allocateNextInvoiceNumber();
  db.ackInvoiceSeqWarning();
  const raised = db.raiseRestoredInvoiceSeq(db.readLiveInvoiceSeq());
  assert.equal(raised.ok, true);
  assert.equal(fs.existsSync(path.join(path.dirname(db.getDbPath()), 'invoice-seq-not-recovered.json')), false,
    'استعادة داخل برنامج يعمل تركت علامة إشعار');
  assert.equal(db.loadAllData().invoiceSeqWarning, undefined, 'إشعار ظهر بعد استعادة من داخل برنامج يعمل');
});

await test('رقم.5 صيغة الرقم نفسها لم تُمسّ: لا علامة استعادة فيها', async () => {
  const src = fs.readFileSync('electron/db.cjs', 'utf8');
  const fn = src.slice(src.indexOf('function allocateNextInvoiceNumber'), src.indexOf('function exportJson'));
  assert.doesNotMatch(fn, /RESTORE|RESTORED|مستعادة/, 'صيغة رقم الفاتورة تحمل علامة استعادة');
  assert.match(fn, /INV-\$\{y\}\$\{m\}\$\{d\}-/, 'صيغة الرقم تغيّرت');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
