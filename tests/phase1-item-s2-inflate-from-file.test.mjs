/**
 * س2: فكّ مدخل من ملف أرشيف على القرص إلى ملف، بالتدفق، بنفس الحدّين وCRC والبصمة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const zipUtil = require('../electron/zipUtil.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-inflfile-'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

console.log('\n=== س2: فكّ مدخل من ملف أرشيف ===\n');

try {
  const plain = crypto.randomBytes(9 * 1024 * 1024 + 321);
  const archivePath = path.join(dir, 'one.zip');
  fs.writeFileSync(archivePath, zipUtil.buildZipBuffer([{ name: 'database/agri-plus.db', data: plain, compress: true }]));
  const dirEntries = zipUtil.parseZipDirectory(fs.readFileSync(archivePath)).entries;
  const entry = dirEntries.find((e) => e.safeName === 'database/agri-plus.db');

  await test('س2خ.1 الفكّ من الملف يعطي نفس بايتات الأصل', async () => {
    const out = path.join(dir, 'out.db');
    const res = await zipUtil.inflateEntryToFileFromFile(archivePath, entry, out, zipUtil.HARD_CEILING_BYTES);
    assert.equal(res.size, plain.length);
    assert.equal(res.sha256, sha(plain));
    assert.equal(sha(fs.readFileSync(out)), sha(plain));
  });

  await test('س2خ.2 الأرشيف الكاذب: حدّ السقف يقطع الفكّ', async () => {
    const out = path.join(dir, 'capped.db');
    await assert.rejects(
      () => zipUtil.inflateEntryToFileFromFile(archivePath, entry, out, 1024 * 1024),
      /يتجاوز الحد/
    );
  });

  await test('س2خ.3 بايت محرَّف في الأرشيف يُرفض بـCRC', async () => {
    const badPath = path.join(dir, 'bad.zip');
    const bytes = fs.readFileSync(archivePath);
    bytes[entry.dataStart + 100] ^= 0xff;
    fs.writeFileSync(badPath, bytes);
    const out = path.join(dir, 'bad.db');
    await assert.rejects(() => zipUtil.inflateEntryToFileFromFile(badPath, entry, out, zipUtil.HARD_CEILING_BYTES));
  });

  await test('س2خ.4 ملف مقطوع يُرفض', async () => {
    const shortPath = path.join(dir, 'short.zip');
    const bytes = fs.readFileSync(archivePath);
    fs.writeFileSync(shortPath, bytes.subarray(0, entry.dataStart + Math.floor(entry.compSize / 2)));
    const out = path.join(dir, 'short.db');
    await assert.rejects(() => zipUtil.inflateEntryToFileFromFile(shortPath, entry, out, zipUtil.HARD_CEILING_BYTES));
  });
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
