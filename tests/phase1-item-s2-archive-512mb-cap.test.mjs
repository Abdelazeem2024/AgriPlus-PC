/**
 * المرحلة 1 — البند س2: سقف 512 ميجابايت في قارئ الأرشيف.
 *
 * العيب: قاعدة أكبر من 512 ميجابايت تُنسخ بنجاح إلى الأرشيف، ثم يرفضها خطوة التحقق في القارئ نفسه
 * («حجم الأرشيف المفكوك يتجاوز الحد المسموح به») ويُحذف الملف — فمحل كبير ينتهي بلا نسخة احتياطية، بلا رسالة.
 *
 * الإصلاح: قارئ الأرشيف الافتراضي يبقى عند 512 ميجابايت لكل أرشيف غريب. الاستثناء محصور في أرشيف
 * نكتبه نحن: بيانه يحمل صيغتنا و`complete: true` ويعلن أحجام ما يحمله، فيُشتق السقف من المُعلن (بحد أقصى
 * صلب). الأرشيف الذي لا يحمل هذا البيان يُرفض كما كان.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const zipUtil = require('../electron/zipUtil.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند س2: سقف 512 ميجابايت في قارئ الأرشيف ===\n');

/** ZIP صغير يعلن حجماً مفكوكاً كبيراً — لاختبار الحارس بلا كتابة 600 ميجابايت. */
function fakeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = e.data || Buffer.alloc(8, 0x78);
    const method = e.method !== undefined ? e.method : 0;
    const declared = e.declaredUncompSize !== undefined ? e.declaredUncompSize : data.length;
    const crc = e.crc !== undefined ? e.crc : zipUtil.crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(method, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(declared, 22);
    lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8); cd.writeUInt16LE(method, 10); cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc >>> 0, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(declared, 24);
    cd.writeUInt16LE(name.length, 28); cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36); cd.writeUInt32LE(0, 38); cd.writeUInt32LE(offset, 42);
    locals.push(lh, name, data);
    centrals.push(cd, name);
    offset += lh.length + name.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

const BIG = 600 * 1024 * 1024;

/** ضغط بايتات أصفار بلا تخصيص الكل في الذاكرة دفعة واحدة. */
async function deflateZeros(totalBytes) {
  const zlib = require('node:zlib');
  return await new Promise((resolve, reject) => {
    const d = zlib.createDeflateRaw({ level: 6 });
    const parts = [];
    d.on('data', c => parts.push(c));
    d.on('end', () => resolve(Buffer.concat(parts)));
    d.on('error', reject);
    const chunk = Buffer.alloc(8 * 1024 * 1024, 0);
    let left = totalBytes;
    (function pump() {
      while (left > 0) {
        const n = Math.min(left, chunk.length);
        left -= n;
        if (!d.write(n === chunk.length ? chunk : chunk.subarray(0, n))) { d.once('drain', pump); return; }
      }
      d.end();
    })();
  });
}
let bigArchivePath = '';
let s2UserData = '';

await test('س2.1 قاعدة 530 ميجابايت: النسخة تُنشأ وتُتحقق وتُحفظ (كانت تُحذف عند التحقق)', async () => {
  const { db: dbMod, backupArchive, userData, work } = loadArchiveModule({ tag: 's2cap' });
  dbMod.saveAllData(basePayload(), { replaceAll: true });
  const db = dbMod.initDatabase();
  db.exec('CREATE TABLE bulk (id INTEGER PRIMARY KEY, pad BLOB)');
  const ins = db.prepare('INSERT INTO bulk (pad) VALUES (zeroblob(1048576))');
  db.transaction(() => { for (let i = 0; i < 530; i++) ins.run(); })();
  db.pragma('wal_checkpoint(TRUNCATE)');

  const livePath = path.join(userData, 'data', 'agri-plus.db');
  const liveMB = fs.statSync(livePath).size / 1048576;
  assert.ok(liveMB > 512, 'القاعدة التجريبية أصغر من السقف: ' + liveMB.toFixed(0) + ' ميجابايت');

  const ctx = { dbMod, licenseMod: { getMachineId: () => 'machine-s2' }, userDataDir: userData };
  const dest = path.join(work, 'out', 'big.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  const t0 = Date.now();
  const made = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, reason: 'manual' });
  const createMs = Date.now() - t0;
  assert.equal(made.success, true, 'تعذّر إنشاء نسخة لقاعدة أكبر من السقف: ' + (made && made.error));
  assert.ok(fs.existsSync(dest), 'ملف النسخة غير موجود بعد الإنشاء');

  const t1 = Date.now();
  const verified = await backupArchive.verifyBackupArchiveFile(ctx, dest, '');
  const verifyMs = Date.now() - t1;
  assert.equal(verified.ok, true, 'التحقق من نسخة القاعدة الكبيرة رفضها: ' + (verified && verified.error));

  bigArchivePath = dest;
  s2UserData = userData;
  console.log('     قياس: قاعدة ' + liveMB.toFixed(0) + ' ميجابايت، الأرشيف ' +
    (fs.statSync(dest).size / 1048576).toFixed(1) + ' ميجابايت، إنشاء ' + createMs + ' مللي، تحقق ' + verifyMs + ' مللي');
});

await test('س2.2 السقف الافتراضي لم يُرفع: readZipArchive يرفض النسخة نفسها', async () => {
  assert.ok(bigArchivePath && fs.existsSync(bigArchivePath), 'لا نسخة كبيرة من س2.1');
  const buf = fs.readFileSync(bigArchivePath);
  assert.throws(() => zipUtil.readZipArchive(buf), /يتجاوز الحد المسموح به/,
    'القارئ الافتراضي قبِل أرشيفاً فوق السقف — السقف العام انفتح');
});

await test('س2.3 بيان الأرشيف لا يفتح السقف: كل أرشيف غريب يبقى عند 512 ميجابايت', () => {
  const noManifest = fakeZip([{ name: 'database/agri-plus.db', declaredUncompSize: BIG }]);
  assert.throws(() => zipUtil.readOwnArchive(noManifest), /يتجاوز الحد المسموح به/,
    'أرشيف بلا بيان تجاوز السقف الافتراضي');

  const foreignManifest = fakeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'other-format', complete: true, files: { 'database/agri-plus.db': { size: BIG } } }), 'utf8') },
    { name: 'database/agri-plus.db', declaredUncompSize: BIG }
  ]);
  assert.throws(() => zipUtil.readOwnArchive(foreignManifest), /يتجاوز الحد المسموح به/,
    'بيان بصيغة أخرى فتح السقف');

  const incompleteManifest = fakeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'agpbackup', complete: false, files: { 'database/agri-plus.db': { size: BIG } } }), 'utf8') },
    { name: 'database/agri-plus.db', declaredUncompSize: BIG }
  ]);
  assert.throws(() => zipUtil.readOwnArchive(incompleteManifest), /يتجاوز الحد المسموح به/,
    'بيان ناقص (complete:false) فتح السقف');

  // بياننا نحن، بأرقام كبيرة — لم يعد يفتح شيئاً. السقف المرفوع يأتي من سجل البرنامج فقط.
  const ourManifest = fakeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'agpbackup', complete: true, files: { 'database/agri-plus.db': { size: BIG } } }), 'utf8') },
    { name: 'database/agri-plus.db', declaredUncompSize: BIG }
  ]);
  assert.throws(() => zipUtil.readOwnArchive(ourManifest), /يتجاوز الحد المسموح به/,
    'بيان يحمل صيغتنا فتح السقف — الثغرة ما زالت مفتوحة');
});

await test('س2.4 الأرشيف الصغير العادي لم يُمَس', () => {
  const small = fakeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'agpbackup', complete: true, files: { 'database/agri-plus.db': { size: 8 } } }), 'utf8') },
    { name: 'database/agri-plus.db', data: Buffer.alloc(8, 7) }
  ]);
  const viaDefault = zipUtil.readZipArchive(small);
  assert.equal(viaDefault.get('database/agri-plus.db').length, 8, 'القارئ الافتراضي لم يعد يقرأ أرشيفاً صغيراً');
  const viaOwn = zipUtil.readOwnArchive(small);
  assert.equal(viaOwn.get('database/agri-plus.db').length, 8, 'قارئ أرشيفنا لم يعد يقرأ أرشيفاً صغيراً');
});

await test('س2.5 ملف يكذب على نفسه: 256 كيلوبايت تعلن 4,096 بايت وتحمل 256 ميجابايت', async () => {
  const compressed = await deflateZeros(256 * 1024 * 1024);
  const liar = fakeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'agpbackup', complete: true, files: { 'database/agri-plus.db': { size: 4096 } } }), 'utf8') },
    { name: 'database/agri-plus.db', method: 8, data: compressed, declaredUncompSize: 4096 }
  ]);
  const before = process.memoryUsage().rss;
  const t0 = Date.now();
  let err = null;
  try { zipUtil.readOwnArchive(liar); } catch (e) { err = e; }
  const ms = Date.now() - t0;
  const rssMB = (process.memoryUsage().rss - before) / 1048576;
  console.log('     الأرشيف ' + (liar.length / 1024).toFixed(0) + ' كيلوبايت، الرفض ' + ms +
    ' مللي، ذاكرة إضافية ' + rssMB.toFixed(0) + ' ميجابايت، الجملة: ' + (err && err.message));
  assert.ok(err, 'لم يُرفض الأرشيف الكاذب');
  assert.match(err.message, /غير سليم|يتجاوز الحد/, 'الجملة ليست رفضاً مفهوماً: ' + err.message);
  assert.ok(rssMB < 120, 'الرفض كلّف ' + rssMB.toFixed(0) + ' ميجابايت ليكتشف 4,096 بايت');
});

await test('س2.6 ملف يكذب بحجم هائل: 1.56 ميجابايت تعلن 4,096 بايت وتحمل 1,600 ميجابايت', async () => {
  const compressed = await deflateZeros(1600 * 1024 * 1024);
  const liar = fakeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'agpbackup', complete: true, files: { 'database/agri-plus.db': { size: 4096 } } }), 'utf8') },
    { name: 'database/agri-plus.db', method: 8, data: compressed, declaredUncompSize: 4096 }
  ]);
  const before = process.memoryUsage().rss;
  let err = null;
  try { zipUtil.readOwnArchive(liar); } catch (e) { err = e; }
  const rssMB = (process.memoryUsage().rss - before) / 1048576;
  console.log('     الأرشيف ' + (liar.length / 1048576).toFixed(2) + ' ميجابايت، ذاكرة إضافية ' +
    rssMB.toFixed(0) + ' ميجابايت، البرنامج ما زال حياً، الجملة: ' + (err && err.message));
  assert.ok(err, 'البرنامج ابتلع الأرشيف بدل أن يرفضه');
  assert.match(err.message, /غير سليم|يتجاوز الحد/, 'الجملة ليست رفضاً مفهوماً: ' + err.message);
  assert.ok(rssMB < 200, 'الرفض كلّف ' + rssMB.toFixed(0) + ' ميجابايت');
});

await test('س2.8 نفس الملف من داخل شاشة الاستعادة: رفض بجملة، بلا 530 ميجابايت', async () => {
  const compressed = await deflateZeros(256 * 1024 * 1024);
  const liar = fakeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'agpbackup', complete: true, files: { 'database/agri-plus.db': { size: 4096 } } }), 'utf8') },
    { name: 'database/agri-plus.db', method: 8, data: compressed, declaredUncompSize: 4096 }
  ]);
  const { db: dbMod, backupArchive, userData, work } = loadArchiveModule({ tag: 's2cap8' });
  dbMod.saveAllData(basePayload(), { replaceAll: true });
  const liarPath = path.join(work, 'liar.agpbackup');
  fs.writeFileSync(liarPath, liar);
  const ctx = { dbMod, licenseMod: { getMachineId: () => 'machine-s2' }, userDataDir: userData };
  const before = process.memoryUsage().rss;
  const res = await backupArchive.inspectBackupArchive(ctx, liarPath, '');
  const rssMB = (process.memoryUsage().rss - before) / 1048576;
  console.log('     الشاشة: ' + JSON.stringify({ success: res.success, error: res.error }) +
    ' — ذاكرة إضافية ' + rssMB.toFixed(0) + ' ميجابايت');
  assert.equal(res.success, false, 'الشاشة قبلت أرشيفاً يكذب في حجمه');
  assert.match(String(res.error || ''), /غير سليم|يتجاوز الحد/, 'الجملة ليست رفضاً مفهوماً: ' + res.error);
  assert.ok(rssMB < 150, 'الرفض في الشاشة كلّف ' + rssMB.toFixed(0) + ' ميجابايت');
});

await test('س2.7 السقف المرفوع يتبع سجلّ البرنامج: نسخة منقولة من الملف نفسه لا تحمله', () => {
  assert.ok(bigArchivePath && fs.existsSync(bigArchivePath), 'لا نسخة كبيرة من س2.1');
  const { backupArchive, work } = loadArchiveModule({ tag: 's2cap7' });
  const own = backupArchive.trustedAllowanceForFile(s2UserData, bigArchivePath, fs.readFileSync(bigArchivePath));
  assert.ok(own > 512 * 1024 * 1024, 'الملف الذي كتبه البرنامج لم يُعرف من سجلّه');
  const copyPath = path.join(work, 'copy.agpbackup');
  fs.copyFileSync(bigArchivePath, copyPath);
  const copy = backupArchive.trustedAllowanceForFile(s2UserData, copyPath, fs.readFileSync(copyPath));
  assert.equal(copy, 0, 'نسخة منقولة إلى مسار آخر حملت السقف المرفوع');
});

await test('س2.9 محل أعاد تثبيت ويندوز: مجلد البيانات فارغ والنسخة على قرص خارجي — الشاشة تسأل، وبعد «نعم» تُفحص', async () => {
  assert.ok(bigArchivePath && fs.existsSync(bigArchivePath), 'لا نسخة كبيرة من س2.1');
  const { db: dbMod, backupArchive, work } = loadArchiveModule({ tag: 's2cap9' });
  const movedPath = path.join(work, 'usb-from-old-machine.agpbackup');
  fs.copyFileSync(bigArchivePath, movedPath);
  // المحل أعاد تثبيت ويندوز: مجلد بياناته فارغ، وسجلّ ما كتبناه غير موجود، والنسخة على قرص خارجي.
  const ledger = path.join(s2UserData, 'own-archives.json');
  assert.ok(fs.existsSync(ledger), 'لا سجلّ لأرشيفاتنا قبل المحاكاة');
  fs.rmSync(ledger, { force: true });
  assert.equal(fs.existsSync(ledger), false, 'السجلّ ما زال موجوداً — المحاكاة لا تمثّل إعادة التثبيت');
  const ctx = { dbMod, licenseMod: { getMachineId: () => 'machine-s2' }, userDataDir: s2UserData };

  const asked = await backupArchive.inspectBackupArchive(ctx, movedPath, '');
  console.log('     بلا تأكيد: ' + JSON.stringify({ success: asked.success, needsOwnArchiveConfirmation: asked.needsOwnArchiveConfirmation }));
  assert.equal(asked.success, false, 'ملف غير مسجَّل فوق السقف مرّ بلا سؤال');
  assert.equal(asked.needsOwnArchiveConfirmation, true, 'لم يُسأل المحل، رُفض بصمت');
  assert.ok(String(asked.error || '').includes('هل هو نسخة هذا المحل'), 'السؤال ليس بجملة واحدة مفهومة: ' + asked.error);

  const afterYes = await backupArchive.inspectBackupArchive(ctx, movedPath, '', true);
  console.log('     بعد «نعم»: ' + JSON.stringify({ success: afterYes.success, error: afterYes.error }));
  assert.equal(afterYes.success, true, 'بعد تأكيد المحل ما زال مرفوضاً: ' + afterYes.error);
});

await test('س2.10 الاستعادة: بلا تأكيد تسأل، وبتأكيد المحل تستعيد نسخته', async () => {
  assert.ok(bigArchivePath && fs.existsSync(bigArchivePath), 'لا نسخة كبيرة من س2.1');
  const { db: dbMod, backupArchive, work } = loadArchiveModule({ tag: 's2cap10' });
  const movedPath = path.join(work, 'usb-restore.agpbackup');
  fs.copyFileSync(bigArchivePath, movedPath);
  fs.rmSync(path.join(s2UserData, 'own-archives.json'), { force: true });
  const ctx = { dbMod, licenseMod: { getMachineId: () => 'machine-s2' }, userDataDir: s2UserData };

  const refused = await backupArchive.restoreBackupArchive(ctx, { filePath: movedPath, backupBeforeRestore: false });
  console.log('     بلا تأكيد: ' + JSON.stringify({ success: refused.success, needsOwnArchiveConfirmation: refused.needsOwnArchiveConfirmation }));
  assert.equal(refused.success, false, 'الاستعادة مرّت بلا سؤال');
  assert.equal(refused.needsOwnArchiveConfirmation, true, 'الاستعادة رُفضت بصمت بدل السؤال');

  const restored = await backupArchive.restoreBackupArchive(ctx, { filePath: movedPath, backupBeforeRestore: false, ownArchiveConfirmed: true });
  console.log('     بعد «نعم»: ' + JSON.stringify({ success: restored.success, error: restored.error }));
  assert.equal(restored.success, true, 'الاستعادة بعد تأكيد المحل فشلت: ' + restored.error);
});

await test('س2.11 سجلّ الأرشيفات يُقرأ بأي شكل كُتب: مصفوفة، أو items، أو archives', () => {
  const { backupArchive, work } = loadArchiveModule({ tag: 's2cap11' });
  const dir = path.join(work, 'ledger');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'a.agpbackup');
  fs.writeFileSync(file, Buffer.from('x'.repeat(32)));
  const bytes = fs.readFileSync(file);
  const realSha = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const rec = { path: path.resolve(file), size: bytes.length, sha256: realSha };
  const shapes = {
    'مصفوفة عارية': [rec],
    'items': { version: 1, items: [rec] },
    'archives': { version: 1, archives: [rec] }
  };
  for (const [label, body] of Object.entries(shapes)) {
    fs.writeFileSync(path.join(dir, 'own-archives.json'), JSON.stringify(body), 'utf8');
    const allowance = backupArchive.trustedAllowanceForFile(dir, file, fs.readFileSync(file));
    assert.ok(allowance > 0, 'الشكل «' + label + '» لم يُقرأ — قارئ خارجي يكتبه لن يجد السجل');
  }
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
