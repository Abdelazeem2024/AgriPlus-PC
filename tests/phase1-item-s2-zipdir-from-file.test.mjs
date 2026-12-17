/**
 * س2: دليل الأرشيف يُقرأ من الملف — بنفس شكل الدليل المقروء من الذاكرة، وبذاكرة صغيرة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const zipUtil = require('../electron/zipUtil.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-zipdir-'));
console.log('\n=== س2: دليل الأرشيف من الملف ===\n');

try {
  const big = crypto.randomBytes(96 * 1024 * 1024);
  const archivePath = path.join(dir, 'big.zip');
  fs.writeFileSync(archivePath, zipUtil.buildZipBuffer([
    { name: 'manifest.json', data: Buffer.from('{"format":"x"}'), compress: true },
    { name: 'database/agri-plus.db', data: big, compress: true }
  ]));

  await test('س2د.1 الدليل من الملف يطابق الدليل من الذاكرة مدخلاً بمدخل', () => {
    const fromMem = zipUtil.parseZipDirectory(fs.readFileSync(archivePath));
    const fromFile = zipUtil.parseZipDirectoryFromFile(archivePath);
    assert.equal(fromFile.entries.length, fromMem.entries.length);
    assert.equal(fromFile.totalUncompressed, fromMem.totalUncompressed);
    for (let i = 0; i < fromMem.entries.length; i++) {
      const a = fromMem.entries[i], b = fromFile.entries[i];
      assert.deepEqual(
        { n: b.safeName, m: b.method, c: b.expectedCrc, cs: b.compSize, us: b.uncompSize, ds: b.dataStart },
        { n: a.safeName, m: a.method, c: a.expectedCrc, cs: a.compSize, us: a.uncompSize, ds: a.dataStart },
        'المدخل ' + i
      );
    }
  });

  // ذروة Node نفسها (تشغيل الطفل بلا عمل) هي الأرضية، والقياس يُقارن بها لا برقم مطلق:
  // أي عملية Node على هذا الجهاز تبلغ نحو 40 م.ب قبل أن تقرأ بايتاً.
  async function peakOf(script) {
    const child = path.join(dir, 'child-' + Math.random().toString(36).slice(2) + '.mjs');
    fs.writeFileSync(child, script, 'utf8');
    const proc = spawn('node', [child, archivePath], { stdio: 'ignore' });
    let peakKb = 0;
    const statusPath = `/proc/${proc.pid}/status`;
    const timer = setInterval(() => {
      try {
        const m = fs.readFileSync(statusPath, 'utf8').match(/VmHWM:\s*(\d+) kB/);
        if (m) peakKb = Math.max(peakKb, Number(m[1]));
      } catch { /* انتهت */ }
    }, 5);
    const code = await new Promise((r) => proc.on('exit', r));
    clearInterval(timer);
    return { code, peakMb: Math.round(peakKb / 1024) };
  }

  await test('س2د.2 قراءة الدليل لا تضيف إلا ذاكرة صغيرة فوق ذروة Node نفسها', async () => {
    const baseline = await peakOf(`
      import { createRequire } from 'node:module';
      const require = createRequire(${JSON.stringify(import.meta.url)});
      require(${JSON.stringify(require.resolve('../electron/zipUtil.cjs'))});
      process.exit(0);
    `);
    const reading = await peakOf(`
      import { createRequire } from 'node:module';
      const require = createRequire(${JSON.stringify(import.meta.url)});
      const zipUtil = require(${JSON.stringify(require.resolve('../electron/zipUtil.cjs'))});
      const d = zipUtil.parseZipDirectoryFromFile(process.argv[2]);
      if (!d.entries.length) process.exit(2);
    `);
    console.log('     ذروة Node وحدها ' + baseline.peakMb + ' م.ب | مع قراءة الدليل ' + reading.peakMb + ' م.ب');
    assert.equal(reading.code, 0, 'فشل قراءة الدليل');
    const extra = reading.peakMb - baseline.peakMb;
    assert.ok(extra <= 15, 'قراءة الدليل أضافت ' + extra + ' م.ب فوق ذروة Node');
  });

  await test('س2د.3 ملف ليس ZIP يُرفض برسالة نظيفة', () => {
    const notZip = path.join(dir, 'notzip.bin');
    fs.writeFileSync(notZip, crypto.randomBytes(4096));
    assert.throws(() => zipUtil.parseZipDirectoryFromFile(notZip), /تالف|ليس أرشيف/);
  });

  await test('س2د.4 دليل مُشوَّه يُرفض', () => {
    const broken = path.join(dir, 'broken.zip');
    const bytes = fs.readFileSync(archivePath);
    const eocd = bytes.length - 22;
    const cdOffset = bytes.readUInt32LE(eocd + 16);
    bytes[cdOffset] = 0x00;
    fs.writeFileSync(broken, bytes);
    assert.throws(() => zipUtil.parseZipDirectoryFromFile(broken), /تالف/);
  });
  await test('س2د.5 أرشيف سليم بـ65,535 مدخلاً يُقبل من القارئين (ليس ZIP64)', () => {
    const many = [];
    for (let i = 0; i < 65535; i++) many.push({ name: 'e' + i + '.txt', data: Buffer.from('x'), compress: false });
    const manyPath = path.join(dir, 'many.zip');
    fs.writeFileSync(manyPath, zipUtil.buildZipBuffer(many));
    const fromFile = zipUtil.parseZipDirectoryFromFile(manyPath);
    const fromMem = zipUtil.parseZipDirectory(fs.readFileSync(manyPath));
    assert.equal(fromFile.entries.length, 65535);
    assert.equal(fromMem.entries.length, 65535);
  });

  await test('س2د.6 ZIP64 حقيقي يُرفض برسالة واحدة', () => {
    const z64 = path.join(dir, 'z64.zip');
    const bytes = fs.readFileSync(archivePath);
    const eocd = bytes.length - 22;
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    const withLocator = Buffer.concat([bytes.subarray(0, eocd), locator, bytes.subarray(eocd)]);
    fs.writeFileSync(z64, withLocator);
    assert.throws(() => zipUtil.parseZipDirectoryFromFile(z64), /ZIP64/);
  });
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
