/**
 * tip30-علاقات: فحص العلاقات ما يقولش «سليمة» على مستند ما اتقريش.
 *
 * قبل: مستند أول المدة اللي `items_json` بتاعه تالف كان `catch { items = [] }` ⇒ يتخطّى
 * بصمت، و`foreignKeysOk` يفضل true. التقرير يقول العلاقات سليمة وفيه مستند ما اتقريش.
 *
 * بعد: المستند بيتعدّ ويتسمّى في `relationsUnmeasured`، والنطاق `relationsCheckedDocs`
 * بيعلن كام مستند اتفحص فعلاً. الشاشة (Reports.tsx) بتعرض الاتنين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadDbModule, loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'relations-unmeasured' });
const handle = db.initDatabase();
const NOW = new Date().toISOString();

const rep = { id: 'rep1', name: 'مندوب تجريبي', phone: '0100', region: '', notes: '', status: 'active', createdAt: NOW, updatedAt: NOW };
const doc = (id, number) => ({
  id, docNumber: number, openingDate: '2026-12-01', date: '2026-12-01', representativeId: 'rep1', representativeName: 'مندوب تجريبي',
  items: [{ id: id + '-l1', productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitCost: 100, representativeId: 'rep1', representativeName: 'مندوب تجريبي' }],
  notes: '', createdAt: NOW, updatedAt: NOW
});

const seeded = db.saveAllData(basePayload({ representatives: [rep], openingInventoryDocs: [doc('d1', 'OP-0001'), doc('d2', 'OP-0002')] }), { replaceAll: true, fullRestore: true });
console.log('      تجهيز:', JSON.stringify(seeded && { success: seeded.success, error: String(seeded.error || '').slice(0, 200) }));

const clean = db.inspectDatabaseIntegrityAndStats();
console.log('      نظيف: relationsCheckedDocs =', clean.relationsCheckedDocs, '| unmeasured =', (clean.relationsUnmeasured || []).length);

test('مستندات مقروءة ⇒ مفيش ولا مستند «مش مقيس»، والعدد بيتعدّ', () => {
  assert.equal((clean.relationsUnmeasured || []).length, 0, 'فيه متخطّى وهو كله مقروء: ' + JSON.stringify(clean.relationsUnmeasured));
  assert.ok(Number(clean.relationsCheckedDocs) >= 2, 'relationsCheckedDocs = ' + clean.relationsCheckedDocs);
});

// تلف حقيقي في الخلية: items_json مش JSON صالح
handle.prepare("UPDATE opening_inventory_docs SET items_json = ? WHERE id = 'd2'").run('[{ "id": "x", "quantity": ');

const damaged = db.inspectDatabaseIntegrityAndStats();
const un = damaged.relationsUnmeasured || [];
console.log('      تالف: relationsCheckedDocs =', damaged.relationsCheckedDocs, '| unmeasured =', JSON.stringify(un).slice(0, 200));

test('مستند بنوده تالفة ⇒ بيتعدّ ويتسمّى (مش يتخطّى بصمت)', () => {
  assert.equal(un.length, 1, 'عدد المتخطّى = ' + un.length + ' ' + JSON.stringify(un));
  assert.equal(un[0].table, 'opening_inventory_docs');
  assert.equal(String(un[0].id), 'd2', 'المستند اللي اتسمّى: ' + JSON.stringify(un[0]));
  assert.equal(String(un[0].docNumber), 'OP-0002', 'رقم المستند مش مذكور: ' + JSON.stringify(un[0]));
});

test('النطاق بيفرّق: المقروء اتعدّ والمتخطّى ما اتعدّش', () => {
  // تعديل مقصود (tip30-علاقات ٢، ١١ ديسمبر): الفحص بقى يمشي على الفواتير والمرتجعات كمان،
  // فالفاتورة المقروءة i1 بقت داخلة في العدّ. التوقع القديم (1) كان بيقيس نطاق أول المدة وحده.
  // المقروء هنا: d1 (أول المدة) + i1 (فاتورة) = 2. المتخطّى: d2 = 1. الإجمالي 3.
  assert.equal(Number(damaged.relationsCheckedDocs), 2, 'relationsCheckedDocs = ' + damaged.relationsCheckedDocs);
  assert.equal((damaged.relationsCheckedDocs || 0) + un.length, 3, 'الإجمالي مش مطابق لعدد المستندات');
});

test('foreignKeysOk ما بقاش بيغطي المستند غير المقروء — النطاق بيقول ده', () => {
  // الفحص مش بيدّعي كسر ولا سلامة على المستند ده: بيسمّيه خارج النطاق.
  assert.ok(!un.some((u) => /سليم/.test(String(u.reason || ''))), 'سبب المتخطّى بيدّعي سلامة');
  assert.match(String(un[0].reason || ''), /مش مقروءة|مش مقيسة/, 'السبب مش بيقول إنه مش مقروء: ' + un[0].reason);
});

// ── tip30-علاقات (١+٢): الفلاق بيقول الحقيقة، والفحص بيمشي على الفواتير والمرتجعات ──
const invHandle = db.initDatabase();
invHandle.prepare("UPDATE invoices SET items_json = ? WHERE id = 'i1'").run('[{ "productId": ');

const withInvoice = db.inspectDatabaseIntegrityAndStats();
const un2 = withInvoice.relationsUnmeasured || [];
console.log('      فاتورة تالفة: checked =', withInvoice.relationsCheckedDocs, '| unmeasured =', JSON.stringify(un2).slice(0, 220), '| foreignKeysOk =', withInvoice.foreignKeysOk, '| blocking =', withInvoice.relationsBlocking);

test('فاتورة بيع بنودها تالفة ⇒ بتتعدّ وتتسمّى كذلك (مش صفر اتفحص)', () => {
  const invEntry = un2.find((u) => u.table === 'invoices');
  assert.ok(invEntry, 'الفاتورة مش مسمّاة: ' + JSON.stringify(un2).slice(0, 300));
  assert.equal(String(invEntry.id), 'i1');
});

test('وجود مستند غير مقروء ⇒ foreignKeysOk = false (التصريح ما بيغطيهوش)', () => {
  assert.equal(withInvoice.foreignKeysOk, false, 'الفلاق لسه بيقول سليم وفيه مستند ما اتقريش');
});

test('ومع ذلك مفيش علاقة مكسورة ⇒ relationsBlocking = false (النسخة الاحتياطية ما تتوقفش)', () => {
  assert.equal(withInvoice.relationsBlocking, false, 'النسخة الاحتياطية هتتوقف على مستند مش مقروء: ' + JSON.stringify(withInvoice.foreignKeyOrphans));
});

test('الشاشة بتعرض النطاق: Reports.tsx فيها العدد والمتخطّى بالاسم', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/Reports.tsx'), 'utf8');
  assert.match(src, /relationsUnmeasured/, 'Reports.tsx مش بتقرا المتخطّى');
  assert.match(src, /relationsCheckedDocs/, 'Reports.tsx مش بتعرض عدد اللي اتفحص');
  assert.match(src, /مش مقروء فمش مقيس/, 'Reports.tsx مش بتقول إن فيه حاجة مش مقيسة');
  assert.match(src, /أول المدة وفواتير ومرتجعات/, 'العدّ ما بيسمّيش نطاقه');
  assert.match(src, /data-integrity-scope="relations"/, 'مفيش تصريح بالسلامة محدود بالنطاق');
});

// ── (١) القياس الحقيقي: النسخة الاحتياطية نفسها على قاعدة فيها مستند مش مقروء ──
// الحكم المطلوب: الفلاق بيقول الحقيقة، والنسخة **بتتعمل**، والحالة بتتقال في تحذيرها.
// والضابط: علاقة مكسورة حقيقية ⇒ النسخة بتُرفض زي ما كانت (ما رخّيناش الحاجز).
async function archiveScenarios() {
  const cases = [
    { tag: 'rel-a-unreadable', mutate: (h) => h.prepare("UPDATE invoices SET items_json = ? WHERE id = 'i1'").run('[{ "productId": ') },
    { tag: 'rel-b-orphan', mutate: (h) => { h.exec('PRAGMA foreign_keys = OFF'); h.prepare("UPDATE invoices SET customer_id = 'ghost-zz' WHERE id = 'i1'").run(); } }
  ];
  const out = [];
  for (const c of cases) {
    const { db: adb, backupArchive, userData, work } = loadArchiveModule({ tag: c.tag });
    adb.saveAllData(basePayload(), { replaceAll: true });
    c.mutate(adb.initDatabase());
    const live = adb.inspectDatabaseIntegrityAndStats();
    const dest = path.join(work, 'out', c.tag + '.agpbackup');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    let made = null, err = null;
    try { made = await backupArchive.createBackupArchive({ dbMod: adb, licenseMod: { getMachineId: () => 'm1' }, userDataDir: userData }, { destFilePath: dest, reason: 'manual' }); }
    catch (e) { err = e && e.message ? e.message : String(e); }
    out.push({ tag: c.tag, live, made, err, exists: fs.existsSync(dest), dest });
  }
  return out;
}

const sc = await archiveScenarios();
const A = sc[0], B = sc[1];
console.log('      A (مستند مش مقروء): foreignKeysOk =', A.live.foreignKeysOk, '| blocking =', A.live.relationsBlocking,
  '| النسخة =', A.made && A.made.success, '| تحذير =', (A.made && A.made.warnings || []).join(' / ') || '—');
console.log('      B (علاقة مكسورة):   foreignKeysOk =', B.live.foreignKeysOk, '| blocking =', B.live.relationsBlocking,
  '| النسخة =', !!(B.made && B.made.success), '| رفض =', (B.err || '—').slice(0, 90));

test('مستند مش مقروء: النسخة الاحتياطية بتتعمل (ما اتمنعتش) وبتسمّي المستند في تحذيرها', () => {
  assert.equal(A.made && A.made.success, true, 'النسخة اتوقفت على مستند مش مقروء: ' + String(A.err || ''));
  assert.equal(A.exists, true, 'مفيش ملف نسخة على القرص');
  const w = (A.made.warnings || []).join(' ');
  assert.match(w, /ما اتقريش/, 'مفيش تحذير بيقول إن فيه مستند ما اتقريش: ' + w);
  assert.match(w, /i1/, 'التحذير مش بيسمّي المستند: ' + w);
});

// قرار مسمّى (PC-032، ١٤ ديسمبر — منصوص في `electron/backupArchive.cjs`):
// «صف يتيم ما يمنعش النسخة الاحتياطية … اللي بيمنع النسخة هو تلف القاعدة نفسه — مش علاقة ناقصة».
// الاختبار ده كان بيتوقع العكس (رفض النسخة على علاقة مكسورة)، وهو نفس الملف بيفترض في التست اللي
// فوقه إن النسخة بتتعمل مع تحذير مسمّى. القياس بقى على القرار: النسخة تتعمل، والصف يتسمّى فيها.
test('علاقة مكسورة حقيقية: النسخة بتتعمل والصف اليتيم بيتسمّى في تحذيرها (PC-032)', () => {
  assert.equal(!!(B.made && B.made.success), true, 'النسخة اتوقفت على صف يتيم — قرار PC-032 بيقول تتعمل');
  assert.equal(B.exists, true, 'مفيش ملف نسخة على القرص');
  const w = (B.made.warnings || []).join(' ');
  assert.match(w, /علاقة مكسورة/, 'التحذير مش بيقول إن فيه علاقة مكسورة: ' + w);
  assert.match(w, /محفوظ في هذه النسخة كما هو/, 'التحذير مش بيقول إن الصف محفوظ كما هو: ' + w);
});

// ── (٣) التحذير يوصل مع الأرشيف في التحقق والمعاينة والاستعادة، مش في الإنشاء بس ──
// نفس الأرشيف اللي فيه فاتورة بنودها مش مقروءة: التلاتة لازم يقولوا الحالة.
{
  const { db: adb, backupArchive, userData, work } = loadArchiveModule({ tag: 'rel-three-paths' });
  adb.saveAllData(basePayload(), { replaceAll: true });
  adb.initDatabase().prepare("UPDATE invoices SET items_json = ? WHERE id = 'i1'").run('[{ "productId": ');
  const ctx = { dbMod: adb, licenseMod: { getMachineId: () => 'm1' }, userDataDir: userData };
  const dest = path.join(work, 'out', 'three-paths.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await backupArchive.createBackupArchive(ctx, { destFilePath: dest, reason: 'manual' });

  const verified = await backupArchive.verifyBackupArchiveFile(ctx, dest);
  const inspected = await backupArchive.inspectBackupArchive(ctx, dest);
  const restored = await backupArchive.restoreBackupArchive(ctx, { filePath: dest, backupBeforeRestore: false });
  const vw = (verified && verified.warnings) || [];
  const iw = (inspected && inspected.warnings) || [];
  const rw = (restored && restored.warnings) || [];
  console.log('      verify.ok =', verified && verified.ok, '| warnings =', JSON.stringify(vw));
  console.log('      inspect.success =', inspected && inspected.success, '| warnings =', JSON.stringify(iw).slice(0, 160));
  console.log('      restore.success =', restored && restored.success, '| warnings =', JSON.stringify(rw).slice(0, 160));

  test('verifyBackupArchiveFile بيقول إن جواه مستند ما اتقريش (مش ok ويسكت)', () => {
    assert.equal(verified && verified.ok, true, 'التحقق فشل: ' + String((verified && verified.error) || ''));
    assert.match(vw.join(' '), /ما اتقريش/, 'التحقق رجع بلا تحذير: ' + JSON.stringify(vw));
    assert.match(vw.join(' '), /i1/, 'التحذير مش بيسمّي المستند: ' + JSON.stringify(vw));
  });

  test('inspectBackupArchive بيسمّي المستند غير المقروء في المعاينة', () => {
    assert.equal(inspected && inspected.success, true, 'المعاينة فشلت: ' + String((inspected && inspected.error) || ''));
    assert.match(iw.join(' '), /ما اتقريش/, 'المعاينة رجعت warnings فاضية: ' + JSON.stringify(iw));
    assert.match(iw.join(' '), /i1/, 'التحذير مش بيسمّي المستند: ' + JSON.stringify(iw));
  });

  test('restoreBackupArchive بيرجّع التحذير مع نتيجة الاستعادة', () => {
    assert.equal(restored && restored.success, true, 'الاستعادة فشلت: ' + String((restored && restored.error) || ''));
    assert.match(rw.join(' '), /ما اتقريش/, 'الاستعادة رجعت بلا تحذير: ' + JSON.stringify(rw));
  });
}

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
