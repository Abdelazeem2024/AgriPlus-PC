/**
 * المرحلة 1 — البند ص2 (النصف الثاني): مدخل الاستعادة حين لا تُفتح قاعدة البيانات.
 *
 * ملف تالف لا يُفتح أصلاً، فشاشة التطبيق لا تُرسم. المدخل الجديد يفحص النسخ المتاحة بفتحها للقراءة فقط،
 * ولا يفتح الملف الحيّ ولا يقرأه، والاستعادة تمرّ بملف مؤقت + fsync + rename ثم إعادة فتح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص2: مدخل الاستعادة ===\n');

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

// بروفايل واحد لكل عملية: تحميل الوحدة مرتين في عملية واحدة يعيد نفس القاعدة المفتوحة على نفس المسار.
const profile = (() => {
  const { db, userData, work } = loadDbModule({ tag: 's2r' });
  assert.equal(db.saveAllData(basePayload({ invoices: fortyInvoices() }), { replaceAll: true }).success, true);
  const live = db.getDbPath();
  db.closeDb();
  const safetyDir = path.join(userData, 'safety-backups');
  fs.mkdirSync(safetyDir, { recursive: true });
  const good = path.join(safetyDir, 'pre-clear-all-2026-12-09.db');
  fs.copyFileSync(live, good);
  const junk = path.join(safetyDir, 'pre-clear-all-2026-12-08.db');
  fs.writeFileSync(junk, Buffer.from('ليس قاعدة بيانات'));
  fs.truncateSync(live, Math.min(8192, fs.statSync(live).size));
  return { db, userData, work, live, good, junk };
})();

test('ص2ر.1 تالف الملف الحيّ لا يمنع قراءة قائمة النسخ، والملف الحيّ لا يُفتح ولا يُمسّ', () => {
  const before = { size: fs.statSync(profile.live).size, mtime: fs.statSync(profile.live).mtimeMs };
  let res;
  assert.doesNotThrow(() => { res = profile.db.listRecoveryCandidates(); }, 'قراءة القائمة رمت استثناءً على ملف تالف');
  assert.equal(fs.statSync(profile.live).size, before.size, 'حجم الملف الحيّ تغيّر بمجرد قراءة القائمة');
  assert.equal(fs.statSync(profile.live).mtimeMs, before.mtime, 'الملف الحيّ كُتب عليه بمجرد قراءة القائمة');
  assert.equal(res.liveDbPath, profile.live, 'القائمة لا تشير إلى الملف الحيّ');
  const goodC = res.candidates.find((c) => c.path === profile.good);
  const junkC = res.candidates.find((c) => c.path === profile.junk);
  assert.ok(goodC, 'النسخة السليمة غير مدرجة');
  assert.equal(goodC.usable, true, 'النسخة السليمة وُصفت غير صالحة: ' + goodC.reason);
  assert.equal(goodC.invoices, 40, 'النسخة السليمة فيها ' + goodC.invoices + ' فاتورة');
  assert.ok(goodC.modifiedAt, 'لا تاريخ للنسخة');
  assert.ok(junkC, 'النسخة التالفة أُخفيت — يجب أن تُعرض غير صالحة لا أن تُحذف');
  assert.equal(junkC.usable, false, 'نسخة من بايتات عشوائية وُصفت صالحة');
  assert.ok(junkC.reason, 'لا سبب مكتوب للنسخة غير الصالحة');
  assert.equal(res.usableCount, 1, 'عدد الصالحات ' + res.usableCount + ' بدل 1');
});

test('ص2ر.4 استعادة نسخة غير صالحة تُرفض ولا تمسّ الملف الحيّ', () => {
  const before = fs.readFileSync(profile.live);
  const res = profile.db.recoverDatabaseFrom(profile.junk);
  assert.equal(res.success, false, 'استعادة نسخة تالفة نجحت');
  assert.ok(res.error, 'لا رسالة رفض');
  assert.deepEqual(fs.readFileSync(profile.live), before, 'الملف الحيّ تغيّر رغم رفض الاستعادة');
});

test('ص2ر.3 الاستعادة تضع النسخة المختارة وتعيد فتح القاعدة بكل بياناتها', () => {
  const res = profile.db.recoverDatabaseFrom(profile.good);
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + JSON.stringify(res.error || res.inspected));
  assert.equal(fs.existsSync(profile.live), true, 'لا ملف حيّ بعد الاستعادة');
  const loaded = profile.db.loadAllData();
  assert.equal(loaded.invoices.length, 40, 'بعد الاستعادة ' + loaded.invoices.length + ' فاتورة بدل 40');
  assert.equal(loaded.damagedInvoiceIds.length, 0, 'النسخة المستعادة تحمل صفوفاً معلّمة تالفة');
});

test('ص2ر.2 لا نسخة صالحة: القائمة تُعلن ذلك بوضوح ولا تعرض شيئاً للاستعادة', () => {
  const probe = `
    import fs from 'node:fs'; import path from 'node:path';
    import { loadDbModule, basePayload } from ${JSON.stringify(new URL('./helpers/db-harness.mjs', import.meta.url).href)};
    const { db, userData } = loadDbModule({ tag: 's2r2' });
    db.saveAllData(basePayload(), { replaceAll: true });
    const live = db.getDbPath(); db.closeDb();
    fs.truncateSync(live, Math.min(8192, fs.statSync(live).size));
    const res = db.listRecoveryCandidates();
    process.stdout.write(JSON.stringify({ usableCount: res.usableCount, candidates: res.candidates.map(c => ({ usable: c.usable, reason: c.reason })), liveDbPath: res.liveDbPath }));
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' });
  const res = JSON.parse(out.trim().split('\n').pop());
  assert.equal(res.usableCount, 0, 'وُجدت نسخة صالحة في بروفايل بلا نسخ');
  assert.equal(res.candidates.every((c) => !c.usable), true, 'مرشّح صالح في بروفايل بلا نسخ');
  assert.ok(res.liveDbPath, 'لا مسار يُقال للمحل أين يضع نسخته');
});


test('ص2ر.5 الشاشة تقول تاريخ النسخة وتاريخ أحدث فاتورة فيها، وتحذّر بما سيضيع', () => {
  const html = fs.readFileSync('electron/recovery.html', 'utf8');
  assert.match(html, /لن تكون فيها الفواتير والتحصيلات والمرتجعات المسجّلة بعد هذه اللحظة/, 'لا جملة تحذير بما سيضيع');
  assert.match(html, /أحدث فاتورة فيها بتاريخ/, 'لا تاريخ لأحدث فاتورة في النسخة');
  // الوقت لا التاريخ وحده: نسختان في اليوم نفسه (07:15 و18:40) كانتا تُقرآن متطابقتين
  assert.match(html, /function fmtTime\(/, 'لا عرض للوقت');
  // صف النسخة يعرض لحظتها: modifiedAt للملف، وcreatedAt للأرشيف (نسخة داخل أرشيف تحمل لحظتها في بياناتها).
  assert.match(html, /fmtMoment\(rowMoment\(/, 'صف النسخة لا يعرض لحظة الكتابة');
  assert.match(html, /هذه نسخة كُتبت في/, 'جملة الضياع لا تقول اللحظة');
  assert.match(html, /firstUsable/, 'لا تحديد سلفي لأحدث نسخة صالحة');
  // حكم النسخة الفارغة: لا تُخفى، ولا تُستعاد بنقرة واحدة، وتُقال بأقوى صياغة
  assert.match(html, /الاستعادة منها ستترك الدفاتر فارغة/, 'لا تحذير صريح من نسخة بلا فواتير');
  assert.match(html, /لا تحتوي على أي فاتورة/, 'صف النسخة الفارغة لا يُعلن خلوّها');
  assert.match(html, /confirmYes/, 'لا خطوة تأكيد قبل الاستعادة');
  assert.match(html, /ستُستبدل قاعدة البيانات الحالية بنسخة كُتبت في/, 'التأكيد لا يعيد قول الوقائع');
  const { db } = loadDbModule({ tag: 's2r5' });
  assert.equal(db.saveAllData(basePayload({ invoices: fortyInvoices() }), { replaceAll: true }).success, true);
  const live = db.getDbPath(); db.closeDb();
  const dir = path.join(path.dirname(live), 'pre-import-backups');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(live, path.join(dir, 'pre-json-import-2026-12-09.db'));
  fs.writeFileSync(path.join(dir, 'pre-json-import-2026-12-08.db'), Buffer.from('ليس قاعدة بيانات'));
  fs.truncateSync(live, Math.min(8192, fs.statSync(live).size));
  const res = db.listRecoveryCandidates();
  const good = res.candidates.find((c) => c.path.includes('pre-json-import-2026-12-09.db'));
  const junk = res.candidates.find((c) => c.path.includes('pre-json-import-2026-12-08.db'));
  assert.ok(good, 'نسخة ما قبل الاستيراد السليمة غير مدرجة');
  assert.equal(good.kind, 'pre-import', 'نوع النسخة غير معروف: ' + good.kind);
  assert.equal(good.usable, true, 'نسخة ما قبل الاستيراد وُصفت غير صالحة: ' + good.reason);
  assert.equal(good.invoices, 40, 'عدد فواتير نسخة ما قبل الاستيراد ' + good.invoices);
  assert.equal(good.newestInvoiceDate, '2026-12-09', 'تاريخ أحدث فاتورة ' + good.newestInvoiceDate);
  assert.ok(good.newestInvoiceNumber, 'لا رقم لأحدث فاتورة في النسخة');
  assert.ok(junk, 'نسخة ما قبل الاستيراد التالفة أُخفيت');
  assert.equal(junk.usable, false, 'نسخة ما قبل الاستيراد التالفة وُصفت صالحة');
});



// ── ما يأتي بعد: النسخة التالفة، والسجل، والنسخ التي يأخذها البرنامج نفسه ──
// كل سيناريو في عملية مستقلة: تحميل الوحدة مرتين في عملية واحدة يعيد نفس القاعدة المفتوحة على نفس المسار.

const HARNESS = JSON.stringify(new URL('./helpers/db-harness.mjs', import.meta.url).href);
const ARCHIVE_MODULE = JSON.stringify(path.join(process.cwd(), 'electron', 'backupArchive.cjs'));

function runProbe(body, tag) {
  const probe = `
    import fs from 'node:fs'; import path from 'node:path';
    import { createRequire } from 'node:module';
    import { loadDbModule, basePayload } from ${HARNESS};
    const require = createRequire(${JSON.stringify(import.meta.url)});
    const backupArchive = require(${ARCHIVE_MODULE});
    const fortyInvoices = () => Array.from({ length: 40 }, (_, i) => ({
      id: 'inv-' + i, number: 'INV-' + String(i).padStart(7, '0'), customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 30, total: 30, costAtSale: 100 }],
      subtotal: 30, discount: 0, total: 30, notes: '', date: '2026-12-09',
      createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z'
    }));
    const { db, userData } = loadDbModule({ tag: ${JSON.stringify(tag)} });
    db.saveAllData(basePayload({ invoices: fortyInvoices() }), { replaceAll: true });
    const live = db.getDbPath();
    const safetyDir = path.join(userData, 'safety-backups');
    fs.mkdirSync(safetyDir, { recursive: true });
    const good = path.join(safetyDir, 'pre-clear-all-good.db');
    // لقطة متسقة عبر واجهة البرنامج نفسها: نسخ الملف وحده أثناء WAL يعطي ملفاً ناقصاً
    await db.createConsistentSnapshot(good);
    const corrupt = () => { db.closeDb(); fs.truncateSync(live, Math.min(8192, fs.statSync(live).size)); };
    const out = await (async () => { ${body} })();
    process.stdout.write(JSON.stringify(out));
  `;
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' });
  return JSON.parse(stdout.trim().split('\n').pop());
}

test('ص2ر.6 الملف التالف الحالي تُحفظ نسخته قبل الاستبدال، وتُقال مكانها', () => {
  const out = runProbe(`
    corrupt();
    const corruptBytes = fs.readFileSync(live);
    const res = db.recoverDatabaseFrom(good);
    return {
      success: res.success, error: res.error || '',
      corruptCopy: res.corruptCopy || '',
      exists: !!(res.corruptCopy && fs.existsSync(res.corruptCopy)),
      sameBytes: !!(res.corruptCopy && fs.existsSync(res.corruptCopy) && Buffer.compare(fs.readFileSync(res.corruptCopy), corruptBytes) === 0)
    };
  `, 's2r6');
  assert.equal(out.success, true, 'الاستعادة فشلت: ' + out.error);
  assert.ok(out.corruptCopy, 'لا يُقال أين حُفظت نسخة الملف التالف');
  assert.equal(out.exists, true, 'نسخة الملف التالف غير موجودة');
  assert.equal(out.sameBytes, true, 'نسخة الملف التالف لا تطابق بايتاته');
});

test('ص2ر.6ب إن تعذّر حفظ نسخة الملف التالف لا تُستبدل القاعدة', () => {
  const out = runProbe(`
    corrupt();
    const before = fs.readFileSync(live);
    const corruptDir = path.join(userData, 'corrupt-before-restore');
    fs.mkdirSync(corruptDir, { recursive: true });
    fs.chmodSync(corruptDir, 0o500);
    let res;
    try { res = db.recoverDatabaseFrom(good); }
    finally { fs.chmodSync(corruptDir, 0o755); }
    return { success: res.success, error: res.error || '', liveUnchanged: Buffer.compare(fs.readFileSync(live), before) === 0 };
  `, 's2r6b');
  assert.equal(out.success, false, 'الاستعادة نجحت رغم أن نسخة الملف التالف لم تُحفظ');
  assert.ok(out.error, 'لا رسالة تشرح لماذا أُوقفت الاستعادة');
  // الفشل كتابةٌ في مجلد النسخ: النص يسمّي ما فشل، لا القراءة
  assert.doesNotMatch(String(out.error), /صلاحية قراءة/, 'الرسالة تسمّي القراءة والفشل كان كتابة: ' + out.error);
  assert.match(String(out.error), /صلاحية الكتابة|مساحة القرص|للقراءة فقط/, 'الرسالة لا تسمّي الكتابة: ' + out.error);
  assert.equal(out.liveUnchanged, true, 'الملف الحيّ تغيّر رغم إيقاف الاستعادة');
});

test('ص2ر.7 سجل الاستعادة المؤرَّخ بجانب القاعدة يقول ماذا استُعيد وماذا حلّ محله', () => {
  const out = runProbe(`
    corrupt();
    const res = db.recoverDatabaseFrom(good);
    const logPath = path.join(path.dirname(live), 'recovery-log.txt');
    return {
      success: res.success, error: res.error || '',
      logExists: fs.existsSync(logPath),
      log: fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '',
      logPath: res.logPath || '', expected: logPath, source: good
    };
  `, 's2r7');
  assert.equal(out.success, true, 'الاستعادة فشلت: ' + out.error);
  assert.equal(out.logExists, true, 'لا سجل بجانب قاعدة البيانات');
  assert.match(out.log, /— استعادة في \d{4}-\d{2}-\d{2}T/, 'السجل بلا تاريخ');
  assert.ok(out.log.includes(out.source), 'السجل لا يسمّي الملف الذي استُعيد منه');
  assert.match(out.log, /ما حلّت محله/, 'السجل لا يقول ماذا حلّ محل ماذا');
  assert.match(out.log, /فواتير النسخة المستعادة: 40/, 'السجل لا يقول كم فاتورة في النسخة المستعادة');
  assert.equal(out.logPath, out.expected, 'مسار السجل المُعاد لا يطابق الملف');
});

test('ص2ر.8 لا رموز نظام في نص يقرأه صاحب المحل', () => {
  const out = runProbe(`
    const junk = path.join(userData, 'safety-backups', 'not-a-db.db');
    fs.writeFileSync(junk, Buffer.from('ليس قاعدة بيانات'));
    const locked = path.join(userData, 'safety-backups', 'locked.db');
    fs.copyFileSync(good, locked);
    fs.chmodSync(locked, 0o000);
    let res;
    try { res = db.listRecoveryCandidates(); } finally { fs.chmodSync(locked, 0o644); }
    const pick = (f) => (res.candidates.find((c) => c.path === f) || {});
    return { junk: pick(junk), locked: pick(locked) };
  `, 's2r8');
  assert.ok(out.junk.reason, 'الملف غير الصالح أُخفي أو بلا سبب');
  assert.doesNotMatch(String(out.junk.reason), /[A-Za-z]{2,}/, 'سبب الرفض فيه رمز لاتيني: ' + out.junk.reason);
  assert.equal(out.locked.usable, false, 'ملف لا يُقرأ وُصف صالحاً');
  assert.doesNotMatch(String(out.locked.reason || ''), /[A-Za-z]{2,}/, 'سبب الرفض فيه رمز لاتينيّ: ' + out.locked.reason);
  assert.match(String(out.locked.reason || ''), /صلاحية|تعذّر/, 'سبب الرفض لا يقول ما جرى: ' + out.locked.reason);
});

test('ص2ر.9 نسخ .agpbackup التي يأخذها البرنامج تُدرج وتُفتح وتُستعاد', () => {
  const out = runProbe(`
    const backupFolder = path.join(userData, 'auto-backups');
    fs.mkdirSync(backupFolder, { recursive: true });
    const cfg = { backupPath: backupFolder, enabled: true, frequency: 'daily', scheduledTime: 'upon_open', retentionCount: 15 };
    fs.writeFileSync(path.join(userData, 'backup-config.json'), JSON.stringify(cfg), 'utf8');
    const archivePath = path.join(backupFolder, 'agriplus-auto-backup-2026-12-09_07-15-00.agpbackup');
    const made = await backupArchive.createBackupArchive({
      dbMod: db, licenseMod: { getMachineId: () => 'test-machine' }, userDataDir: userData, appVersion: '1.7.6'
    }, { destFilePath: archivePath, uiPreferences: {}, backupConfig: cfg, reason: 'auto', isAuto: true });
    if (!made.success) return { made: false, error: made.error || '' };
    corrupt();
    const listed = db.listRecoveryCandidates();
    const archC = listed.candidates.find((c) => c.path === archivePath) || null;
    const info = await db.inspectRecoveryArchive(archivePath);
    const res = await db.recoverDatabaseFromArchive(archivePath);
    const loaded = res.success ? db.loadAllData() : null;
    const logPath = path.join(path.dirname(live), 'recovery-log.txt');
    return {
      made: true, archivePath,
      listed: !!archC, isArchive: !!(archC && archC.isArchive), label: (archC && archC.label) || '',
      backupFolder: listed.backupFolder || '', usableCount: listed.usableCount,
      inspectUsable: info.usable, inspectReason: info.reason || '', invoices: info.invoices, newestNumber: info.newestInvoiceNumber || '',
      success: res.success, error: res.error || '',
      invoicesAfter: loaded ? loaded.invoices.length : -1,
      corruptCopy: res.corruptCopy || '', corruptExists: !!(res.corruptCopy && fs.existsSync(res.corruptCopy)),
      log: fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    };
  `, 's2r9');
  assert.equal(out.made, true, 'بناء نسخة .agpbackup فشل: ' + out.error);
  assert.equal(out.listed, true, 'نسخة .agpbackup الموجودة لم تُدرج في القائمة');
  assert.equal(out.isArchive, true, 'النسخة لم تُعرَّف كأرشيف');
  assert.equal(out.backupFolder, out.archivePath.slice(0, out.archivePath.lastIndexOf(path.sep)), 'القائمة لا تعرف مجلد النسخ من backup-config.json');
  assert.ok(out.usableCount >= 1, 'لا نسخة صالحة في القائمة');
  assert.equal(out.inspectUsable, true, 'نسخة .agpbackup السليمة وُصفت غير صالحة: ' + out.inspectReason);
  assert.equal(out.invoices, 40, 'عدد فواتير النسخة ' + out.invoices + ' بدل 40');
  assert.ok(out.newestNumber, 'لا رقم لأحدث فاتورة داخل النسخة');
  assert.equal(out.success, true, 'استعادة .agpbackup فشلت: ' + out.error);
  assert.equal(out.invoicesAfter, 40, 'بعد الاستعادة ' + out.invoicesAfter + ' فاتورة بدل 40');
  assert.equal(out.corruptExists, true, 'نسخة الملف التالف لم تُحفظ قبل استعادة الأرشيف');
  assert.ok(out.log.includes(out.archivePath), 'السجل لا يسمّي نسخة .agpbackup التي استُعيدت منها');
});

test('ص2ر.10 الشاشة: اختيار ملف، ودعم فني، وحفظ التالف، ولا رموز', () => {
  const html = fs.readFileSync('electron/recovery.html', 'utf8');
  assert.match(html, /اختر ملف نسخة/, 'لا زر لاختيار ملف نسخة');
  assert.match(html, /dbRecoveryPickFile/, 'الزر غير موصول باختيار الملف');
  assert.match(html, /01037235921/, 'لا رقم دعم فني في الشاشة (الرقم الذي يعرضه البرنامج نفسه)');
  assert.match(html, /dbRecoverFromArchive/, 'الشاشة لا تستعيد نسخ .agpbackup');
  assert.match(html, /تُحفظ منه نسخة في مجلد النسخ/, 'التأكيد لا يقول إن الملف التالف يُحفظ');
  assert.match(html, /function shopWords\(/, 'لا تنقية لرموز النظام من نص الشاشة');
  assert.match(html, /نسخة كاملة من البرنامج/, 'لا تمييز لنسخ البرنامج الكاملة في الشاشة');
  const shown = html.match(/ERR_[A-Z0-9_]+/g) || [];
  assert.deepEqual(shown, [], 'الشاشة تحمل رموز ERR_ في نصها');
});


console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
