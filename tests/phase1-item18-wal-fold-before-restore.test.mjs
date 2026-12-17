/**
 * المرحلة 1 — البند 18: لا يُحذف ملف WAL قبل أن يُثبت أن ذيله اندمج في الملف نفسه.
 *
 * العيب الذي قاسه المراجع: محل عنده 105 فواتير، آخر 5 كُتبت بينما قارئ آخر يمسك لقطة قراءة، فهي في
 * الـ-wal وحده. الاستعادة تُغلق القاعدة (‏wal_checkpoint(TRUNCATE) يردّ busy داخل try/catch يُبتلعه)،
 * ثم تحذف الـ-wal، ثم تستبدل: التشغيل التالي يقرأ 100. خمس مبيعات ذهبت بلا رسالة.
 *
 * القاعدة: لا يُحذف ملف لم يُثبت أن محتواه صار في الملف.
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

console.log('\n=== البند 18: لا حذف لملف WAL قبل إثبات اندماجه ===\n');

function invoices(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      id: 'inv-' + i, number: 'INV-261209-' + String(i).padStart(4, '0'), customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 30, total: 30, costAtSale: 100 }],
      subtotal: 30, discount: 0, total: 30, notes: '', date: '2026-12-09',
      createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z'
    });
  }
  return out;
}

function countLive(db) {
  const p = db.getDbPath();
  const reader = new db.Database(p, { readonly: true });
  try { return Number(reader.prepare('SELECT count(*) AS c FROM invoices').get().c); }
  finally { try { reader.close(); } catch { /* ignore */ } }
}

await test('18أ) قارئ آخر يمسك لقطة: الاستعادة تُرفض بكلمات المحل، والبيانات كما هي، والـ-wal باقٍ', async () => {
  const { db, userData } = loadDbModule({ tag: 'i18a' });
  assert.equal(db.saveAllData(basePayload({ invoices: invoices(100) }), { replaceAll: true }).success, true);
  const good = path.join(userData, 'copy-100.db');
  await db.createConsistentSnapshot(good);
  const dbPath = db.getDbPath();
  // قارئ ثانٍ يفتح لقطة قراءة ويُبقيها مفتوحة
  const reader = new db.Database(dbPath, { readonly: true });
  reader.exec('BEGIN');
  reader.prepare('SELECT count(*) AS c FROM invoices').get();
  try {
    // خمس فواتير جديدة بعد اللقطة: في الـ-wal وحده
    assert.equal(db.saveAllData(basePayload({ invoices: invoices(105) }), { replaceAll: true }).success, true);
    assert.ok(fs.existsSync(dbPath + '-wal'), 'لا ملف -wal بعد الكتابة — الحالة لم تُبنَ كما يصفها المراجع');
    const res = db.recoverDatabaseFrom(good);
    assert.equal(res.success, false, 'الاستعادة نجحت وقارئ آخر يمسك لقطة — الـ-wal سيُحذف بذيله');
    assert.match(String(res.error || ''), /ما زال يقرأ قاعدة البيانات/, 'نص الرفض لا يسمّي السبب: ' + res.error);
    assert.match(String(res.error || ''), /أغلق/, 'نص الرفض لا يقول ما يُفعل: ' + res.error);
    assert.doesNotMatch(String(res.error || ''), /[A-Za-z]{3,}_/, 'نص الرفض يحمل رمزاً لاتينياً: ' + res.error);
    assert.ok(fs.existsSync(dbPath + '-wal'), 'ملف -wal حُذف رغم أن ذيله لم يندمج');
    assert.equal(countLive(db), 105, 'الفواتير الخمس التي كُتبت بعد اللقطة لم تعد موجودة');
  } finally { try { reader.exec('COMMIT'); } catch { /* ignore */ } try { reader.close(); } catch { /* ignore */ } }
});

await test('18ب) لا قارئ يمسك لقطة: الإغلاق يدمج الذيل، والاستعادة تنجح كما كانت', async () => {
  const { db, userData } = loadDbModule({ tag: 'i18b' });
  assert.equal(db.saveAllData(basePayload({ invoices: invoices(100) }), { replaceAll: true }).success, true);
  const good = path.join(userData, 'copy-100b.db');
  await db.createConsistentSnapshot(good);
  assert.equal(db.saveAllData(basePayload({ invoices: invoices(105) }), { replaceAll: true }).success, true);
  const closed = db.closeDb();
  assert.equal(closed && closed.ok, true, 'الإغلاق رفض بلا قارئ يمسك لقطة: ' + (closed && closed.error));
  assert.equal(fs.existsSync(db.getDbPath() + '-wal') && fs.statSync(db.getDbPath() + '-wal').size > 0, false,
    'ملف -wal بقي وفيه بيانات بعد إغلاق ناجح');
  const res = db.recoverDatabaseFrom(good);
  assert.equal(res.success, true, 'الاستعادة فشلت بلا قارئ: ' + res.error);
  assert.equal(countLive(db), 100, 'بعد الاستعادة ' + countLive(db) + ' فاتورة بدل 100');
});

await test('18ج) النسخة المحفوظة قبل الاستعادة تحمل الـ-wal: الرجوع ممكن بعد أي رفض', async () => {
  const { db, userData } = loadDbModule({ tag: 'i18c' });
  assert.equal(db.saveAllData(basePayload({ invoices: invoices(100) }), { replaceAll: true }).success, true);
  const good = path.join(userData, 'copy-100c.db');
  await db.createConsistentSnapshot(good);
  const dbPath = db.getDbPath();
  const reader = new db.Database(dbPath, { readonly: true });
  reader.exec('BEGIN');
  reader.prepare('SELECT count(*) AS c FROM invoices').get();
  try {
    assert.equal(db.saveAllData(basePayload({ invoices: invoices(105) }), { replaceAll: true }).success, true);
    const res = db.recoverDatabaseFrom(good);
    assert.equal(res.success, false, 'الاستعادة لم تُرفض');
    assert.ok(res.corruptCopy && fs.existsSync(res.corruptCopy), 'لا نسخة محفوظة للملف الحالي بعد الرفض');
    assert.ok(fs.existsSync(res.corruptCopy + '-wal'), 'النسخة المحفوظة بلا -wal: خمس فواتير ناقصة من طريق الرجوع');
  } finally { try { reader.exec('COMMIT'); } catch { /* ignore */ } try { reader.close(); } catch { /* ignore */ } }
});

await test('18د) وفاة العملية عند الإغلاق وعند حذف الـ-wal وعند إعادة التسمية: لا فاتورة تُفقد', async () => {
  const { execFileSync } = require('node:child_process');
  const { db, userData, work } = loadDbModule({ tag: 'i18d' });
  assert.equal(db.saveAllData(basePayload({ invoices: invoices(100) }), { replaceAll: true }).success, true);
  const good = path.join(userData, 'copy-100d.db');
  await db.createConsistentSnapshot(good);
  assert.equal(db.saveAllData(basePayload({ invoices: invoices(105) }), { replaceAll: true }).success, true);
  const dbPath = db.getDbPath();
  db.closeDb();

  const child = `
    import fs from 'node:fs';
    import path from 'node:path';
    import { loadDbModule } from ${JSON.stringify(path.join(process.cwd(), 'tests', 'helpers', 'db-harness.mjs'))};
    const phase = process.env.PHASE;
    const origRm = fs.rmSync; const origRename = fs.renameSync;
    fs.rmSync = (p, o) => {
      if (String(p).endsWith('-wal') && phase === 'before-wal-delete') process.exit(9);
      const out = origRm(p, o);
      if (String(p).endsWith('-wal') && phase === 'after-wal-delete') process.exit(9);
      return out;
    };
    fs.renameSync = (a, b) => { if (phase === 'before-rename') process.exit(9); return origRename(a, b); };
    const { db } = loadDbModule({ tag: 'i18d', work: process.env.WORK, userData: process.env.USERDATA });
    const res = db.recoverDatabaseFrom(process.env.GOOD);
    process.exit(res && res.success ? 0 : 3);
  `;
  const countAfterCrash = () => {
    const reader = new db.Database(dbPath, { readonly: true });
    try { return Number(reader.prepare('SELECT count(*) AS c FROM invoices').get().c); }
    finally { try { reader.close(); } catch { /* ignore */ } }
  };
  for (const phase of ['before-wal-delete', 'after-wal-delete', 'before-rename']) {
    let code = 0;
    try {
      execFileSync(process.execPath, ['--input-type=module', '-e', child], {
        env: { ...process.env, PHASE: phase, WORK: work, USERDATA: userData, GOOD: good },
        stdio: 'pipe'
      });
    } catch (e) { code = e.status === undefined ? -1 : e.status; }
    assert.equal(code, 9, 'الطفل لم يمت عند ' + phase + ' (خرج بـ' + code + ')');
    assert.equal(countAfterCrash(), 105, 'بعد وفاة العملية عند ' + phase + ' صار عدد الفواتير ' + countAfterCrash() + ' بدل 105');
  }
});

await test('18هـ) الرفض يقع في نحو عشر ثوانٍ لا 42: المحل لا ينتظر دقيقة ليُقال له أغلق النافذة', async () => {
  const { db, userData } = loadDbModule({ tag: 'i18e' });
  // إعادة ضبط تحضيرية، ليست اختبار حذف: القاعدة تُعاد إلى 20 فاتورة قبل قياس زمن الرفض.
  assert.equal(db.saveAllData(basePayload({ invoices: invoices(20) }), { replaceAll: true, fullRestore: true }).success, true);
  const dbPath = db.getDbPath();
  const reader = new db.Database(dbPath, { readonly: true });
  reader.exec('BEGIN');
  reader.prepare('SELECT count(*) AS c FROM invoices').get();
  try {
    assert.equal(db.saveAllData(basePayload({ invoices: invoices(25) }), { replaceAll: true }).success, true);
    // القياس هو ما ينتظره المحل: closeDb() واحدة، من أولها إلى آخرها، وقارئ ممسك بمعاملة.
    // الميزانية: أربع محاولات × مهلة 1.5 ثانية + ثلاث فواصل 400 مللي = 7,200 مللي كحد أقصى.
    const t0 = Date.now();
    const res = db.closeDb();
    const ms = Date.now() - t0;
    assert.equal(res.ok, false, 'الإغلاق نجح وقارئ ممسك');
    assert.match(String(res.error || ''), /نافذة أخرى أو برنامج آخر ما زال يقرأ قاعدة البيانات/,
      'نص الرفض ليس نص المحل: ' + res.error);
    assert.ok(ms <= 10000, 'الرفض استغرق ' + ms + ' مللي ثانية (المطلوب داخل عشر ثوانٍ)');
    assert.ok(ms >= 6000, 'القياس توقف قبل نهاية المهلة (' + ms + ' مللي) — ليس هذا ما ينتظره المحل');
    console.log('       القياس: closeDb() واحدة مع قارئ ممسك = ' + ms + ' مللي ثانية (الميزانية 7,200)');
  } finally { try { reader.exec('COMMIT'); } catch { /* ignore */ } try { reader.close(); } catch { /* ignore */ } }
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
