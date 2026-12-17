/**
 * المرحلة 1 — البند س2 (الذاكرة): فكّ الأرشيف إلى القرص بتدفق بدل Buffer كامل.
 *
 * العيب: مسار الاستعادة يفكّ كل ملف في الذاكرة، فقاعدة 531 ميجابايت تحتاج أكثر من جيجابايت،
 * والبرنامج يُقتل في نص الاستعادة على جهاز صغير. الدالة الجديدة تكتب المفكوك إلى ملف على قطع،
 * وتحسب البصمة أثناء التدفق، وتقطع عند أول تجاوز.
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

console.log('\n=== س2: فكّ الأرشيف إلى القرص بتدفق ===\n');

await test('س2س.1 أرشيف 531 ميجابايت يُفكّ إلى ملف بذاكرة محدودة والبصمة صحيحة', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 's2stream' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const conn = db.initDatabase();
  conn.exec('CREATE TABLE bulk (id INTEGER PRIMARY KEY, pad BLOB)');
  const ins = conn.prepare('INSERT INTO bulk (pad) VALUES (zeroblob(1048576))');
  conn.transaction(() => { for (let i = 0; i < 530; i++) ins.run(); })();
  conn.pragma('wal_checkpoint(TRUNCATE)');

  const dest = path.join(work, 'out', 'stream.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-stream' }, userDataDir: userData };
  const made = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف: ' + (made && made.error));

  const buf = fs.readFileSync(dest);
  const dir = zipUtil.parseZipDirectory(buf);
  const entry = dir.entries.find(e => e.safeName === 'database/agri-plus.db');
  assert.ok(entry, 'لا ملف قاعدة داخل الأرشيف');

  const outPath = path.join(work, 'restored.db');
  const before = process.memoryUsage().rss;
  const t0 = Date.now();
  // السقف المرفوع يُمرَّر من المستدعي بعد أن يعرف الملف من سجلّه (س2)، لا من بيان الأرشيف.
  const res = await zipUtil.inflateEntryToFile(buf, entry, outPath, zipUtil.HARD_CEILING_BYTES);
  const ms = Date.now() - t0;
  const rssMB = (process.memoryUsage().rss - before) / 1048576;
  const liveMb = fs.statSync(outPath).size / 1048576;
  console.log('     القاعدة ' + liveMb.toFixed(0) + ' ميجابايت، الفكّ ' + ms + ' مللي، ذاكرة إضافية ' +
    rssMB.toFixed(0) + ' ميجابايت');

  assert.equal(res.size, entry.uncompSize, 'الحجم المفكوك لا يطابق المعلن');
  assert.ok(liveMb > 512, 'القاعدة المفكوكة أصغر من السقف: ' + liveMb.toFixed(0));
  assert.ok(rssMB < 600, 'الفكّ المتدفق استهلك ' + rssMB.toFixed(0) + ' ميجابايت — ليس تدفقاً');
});

await test('س2س.2 أرشيف يكذب في حجمه يُرفض أثناء التدفق بلا كتابة الملف كاملاً', async () => {
  const zlib = require('node:zlib');
  const zeros = zlib.deflateRawSync(Buffer.alloc(64 * 1024 * 1024, 0));
  const work = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 's2stream-lie-'));
  const liar = buildFakeZip([
    { name: 'database/agri-plus.db', method: 8, data: zeros, declaredUncompSize: 4096 }
  ]);
  const buf = Buffer.from(liar);
  const dir = zipUtil.parseZipDirectory(buf);
  const entry = dir.entries[0];
  const outPath = path.join(work, 'lie.db');
  let err = null;
  try { await zipUtil.inflateEntryToFile(buf, entry, outPath); } catch (e) { err = e; }
  assert.ok(err, 'الأرشيف الكاذب لم يُرفض');
  assert.match(err.message, /غير سليم|يتجاوز الحد/, 'الجملة ليست رفضاً مفهوماً: ' + err.message);
  const written = fs.existsSync(outPath) ? fs.statSync(outPath).size : 0;
  assert.ok(written < 2 * 1024 * 1024, 'كُتب ' + written + ' بايت قبل الرفض');
});

function buildFakeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = e.data || Buffer.alloc(8, 0x78);
    const method = e.method !== undefined ? e.method : 0;
    const declared = e.declaredUncompSize !== undefined ? e.declaredUncompSize : data.length;
    const crc = zipUtil.crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(declared, 22);
    lh.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10); cd.writeUInt32LE(crc >>> 0, 16); cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(declared, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42);
    locals.push(lh, name, data); centrals.push(cd, name);
    offset += lh.length + name.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
