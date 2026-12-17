/**
 * المرحلة 1 — إشعار عدّاد الفواتير يصل إلى شريط المحل عند إقلاع حقيقي، في حقله الخاص، ويُمحى بإقراره وحده.
 *
 * العيب الأول (قياس المدقق على الحزمة 13): الإقلاع لا يقرأ `invoiceSeqWarning` أصلاً، والحقل الوحيد الذي
 * يرسمه الشريط (`saveNotice`) يبقى null — ثم صار يُكتب في حقل لافتة الحفظ، فيكفي أن يضغط العامل «فهمت»
 * على لافتة حفظ عادية ليمسح إنذاراً يخصّ فواتيره الورقية ولا يعود.
 *
 * القياس هنا على **حقل الشريط بعد إقلاع حقيقي**، وعلى **جملة يكتبها المنتج الحقيقي** (`db.loadAllData`)
 * لا على نص من تأليف الاختبار — فتغيير الصياغة داخل db.cjs يجب أن يظهر هنا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== إشعار عدّاد الفواتير عند الإقلاع ===\n');

/**
 * يشغّل مسار الاستعادة الحقيقي الذي يترك الإشعار، ثم يقرأ الجملة التي يكتبها المنتج نفسه.
 * لا نصوص من تأليف الاختبار: هذه هي الجملة التي سيراها المحل.
 */
async function realNoticeFromProducer(tag) {
  const { db, userData } = loadDbModule({ tag });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const good = `${userData}/copy.db`;
  await db.createConsistentSnapshot(good);
  db.closeDb();
  fs.truncateSync(db.getDbPath(), Math.min(8192, fs.statSync(db.getDbPath()).size));
  const res = db.recoverDatabaseFrom(good);
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + res.error);
  const warning = db.loadAllData().invoiceSeqWarning;
  assert.ok(warning && warning.message, 'المنتج الحقيقي لم يكتب إشعاراً بعد استعادة تعذّرت فيها قراءة العدّاد');
  return { db, warning };
}

// تحميل الوحدة مرتين في العملية نفسها يعيد القاعدة نفسها، فالمسار الحقيقي يُشغَّل مرة ويُعاد استخدامه.
const producer = await realNoticeFromProducer('notice-producer');
const realWarning = producer.warning;
const SENTENCE = realWarning.message;
console.log('  الجملة التي يكتبها المنتج: ' + SENTENCE);

await test('شعار.0 الجملة بأرقام عربية واحدة: لا أرقام لاتينية بجانب عربية', async () => {
  assert.ok(/[٠-٩]/.test(SENTENCE), 'لا أرقام عربية في الجملة: ' + SENTENCE);
  const latin = SENTENCE.match(/[0-9]/g);
  assert.equal(latin, null, 'أرقام لاتينية داخل جملة عربية (خلط في الأرقام): ' + SENTENCE);
  assert.ok(/ديسمبر|يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر/.test(SENTENCE),
    'لا اسم شهر عربي في الجملة: ' + SENTENCE);
});

await test('شعار.1 إقلاع حقيقي: الإشعار في حقله الخاص، لا يمسك لافتة الحفظ، ولا يُمحى قبل الإقرار', async () => {
  const bundlePath = await buildAppContextBundle();
  const h = await mountAppProvider({ bundlePath, loadExtra: { invoiceSeqWarning: realWarning } });
  await h.settle(150);
  assert.equal(h.ctx().invoiceSeqNotice, SENTENCE, 'حقل إشعار العدّاد لم يحمل جملة المنتج: ' + h.ctx().invoiceSeqNotice);
  assert.equal(h.ctx().saveNotice, null, 'الإشعار أمسك لافتة الحفظ — ضغط «فهمت» عليها سيمسحه');
  assert.equal(h.ackCalls.length, 0, 'الملف مُحي بمجرد العرض — قبل أن يقرأ المحل الجملة');

  // الضغط على «فهمت» في لافتة الحفظ لا يمسح إشعار العدّاد.
  h.ctx().dismissSaveNotice();
  await h.settle(20);
  assert.equal(h.ctx().invoiceSeqNotice, SENTENCE, 'لافتة الحفظ مسحت إشعار العدّاد');
  assert.equal(h.ackCalls.length, 0, 'لافتة الحفظ أقرّت إشعار العدّاد');

  // الإقرار وحده: يمسح الحقل ويمحو الملف.
  await h.ctx().acknowledgeInvoiceSeqNotice();
  await h.settle(30);
  assert.equal(h.ctx().invoiceSeqNotice, null, 'الإقرار لم يمسح الحقل');
  assert.equal(h.ackCalls.length, 1, 'الإقرار لم يمحُ ملف الإشعار');
});

await test('شعار.2 إقلاع بلا استعادة: الحقلان فارغان ولا يُمحى شيء', async () => {
  const bundlePath = await buildAppContextBundle();
  const h = await mountAppProvider({ bundlePath });
  await h.settle(150);
  assert.equal(h.ctx().invoiceSeqNotice, null, 'إشعار ظهر بلا استعادة: ' + h.ctx().invoiceSeqNotice);
  assert.equal(h.ctx().saveNotice, null, 'لافتة حفظ ظهرت بلا سبب: ' + h.ctx().saveNotice);
  assert.equal(h.ackCalls.length, 0, 'مُحي ملف إشعار لم يُقرأ');
});

await test('شعار.3 القراءة لا تستهلك الملف: تحميلان يريان الإشعار، والمحو بعد الإقرار وحده', () => {
  const db = producer.db;
  assert.ok(db.loadAllData().invoiceSeqWarning, 'لا إشعار بعد الاستعادة');
  assert.ok(db.loadAllData().invoiceSeqWarning, 'التحميل الثاني لم يجد الإشعار — قُرئ فاستُهلك قبل أن يُعرض');
  db.ackInvoiceSeqWarning();
  assert.equal(db.loadAllData().invoiceSeqWarning, undefined, 'الإشعار باقٍ بعد الإقرار');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
