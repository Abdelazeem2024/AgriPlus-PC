/**
 * حارس TX-05 — يوم سطر التدقيق محلي، مش UTC مقطوع.
 *
 * العيب (1.7.22): `Reports.tsx` كان بيفلتر `(a.timestamp||'').slice(0,10)`. العملية 01:30 بتوقيت
 * القاهرة يوم 11 ديسمبر بتتخزن `2026-12-10T23:30:00.000Z`، فالفلتر 11→11 بيرجّع صفر صفوف.
 *
 * الحارس بيفشل لو العملية اللي حصلت 01:30 محلياً ما ظهرتش في فلتر يومها، أو لو عملية يوم تاني
 * دخلت في الفلتر. بيشتغل بتوقيت القاهرة لأن ده توقيت المحل.
 */
process.env.TZ = 'Africa/Cairo';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-tx05-'));
const outfile = path.join(dir, 'utils.cjs');
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/lib/utils.ts')],
  bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent'
});
const utils = require(outfile);

const EARLY = { timestamp: '2026-12-10T23:30:00.000Z' };   // 01:30 القاهرة · 11 ديسمبر
const LATE = { timestamp: '2026-12-11T21:30:00.000Z' };    // 23:30 القاهرة · 11 ديسمبر
const OTHER = { timestamp: '2026-12-09T10:00:00.000Z' };   // 12:00 القاهرة · 9 ديسمبر

console.log('\n=== TX-05: فلتر يوم سطر التدقيق ===\n');

await test('العملية 01:30 القاهرة يومها 2026-12-11', async () => {
  assert.equal(utils.localDateKey(EARLY.timestamp), '2026-12-11');
});

await test('فلتر 11→11 بيشمل العملية 01:30 (كان صفر صفوف)', async () => {
  assert.equal(utils.auditLogInRange(EARLY, '2026-12-11', '2026-12-11'), true, 'العملية اختفت من يومها');
});

await test('فلتر 11→11 بيشمل العملية 23:30 في نفس اليوم', async () => {
  assert.equal(utils.localDateKey(LATE.timestamp), '2026-12-11');
  assert.equal(utils.auditLogInRange(LATE, '2026-12-11', '2026-12-11'), true);
});

await test('عملية يوم 9 ديسمبر ما تدخلش في فلتر 11→11', async () => {
  assert.equal(utils.auditLogInRange(OTHER, '2026-12-11', '2026-12-11'), false, 'سطر من يوم تاني دخل الفلتر');
});

await test('المفتاح القديم (UTC مقطوع) بيسقط العملية — إثبات إن الفرق حقيقي', async () => {
  const oldKey = EARLY.timestamp.slice(0, 10);
  assert.equal(oldKey, '2026-12-10', 'الطابع الزمني اتغيّر');
  assert.notEqual(oldKey, utils.localDateKey(EARLY.timestamp), 'المفتاح المحلي = UTC المقطوع، الفلتر ما اتصلحش');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
