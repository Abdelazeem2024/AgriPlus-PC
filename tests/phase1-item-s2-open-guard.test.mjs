/**
 * س2 (الحارس): جدار الفتح يُحسب من ذاكرة الجهاز لا من رقم ثابت، ويُقاس بعدّ رخيص قبل التحميل.
 *
 * الميل والثابت من قياس فعلي: 20 م.ب + 2.3 كيلوبايت لكل فاتورة (مقاس 2026-12-27: كامل كسول 2.216 + هامش؛ رؤوس 0.40)، ونصف الذاكرة سقف V8 التقريبي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

// تُحمَّل الوحدة عبر حزمة الاختبار (مع بديل electron)، لا بـrequire مباشر يلوّث الذاكرة.
const sharedWork = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s2guard-shared-'));
const { db: sharedDb } = loadDbModule({ tag: 's2guard-shared', work: sharedWork });
const assessOpenCapacity = sharedDb.assessOpenCapacity;

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: حارس الفتح ===\n');

await test('س2ح.1 الجدار والحد على 2/4/8/16 جيجا', () => {
  const rows = [2, 4, 8, 16].map((gb) => {
    const r = assessOpenCapacity(300000, gb * 1024 ** 3);
    console.log(`     ${gb} جيجا: جدار ${r.wall} | حد ${r.limit} | حالة ${r.state}`);
    return { gb, ...r };
  });
  assert.equal(rows[0].wall, 446998);
  assert.equal(rows[0].limit, 335248);
  // متوسط ١٨ (قرار المالك): الجدار مقفوف عند ٥٠٠ ألف والتحذير قبلها مهما كبرت الذاكرة،
  // والجهاز الأضعف (2 جيجا فوق) جداره المقاس الأصغر يبقى كما هو.
  assert.equal(rows[1].wall, 500000);
  assert.equal(rows[1].limit, 375000);
  assert.equal(rows[2].wall, 500000);
  assert.equal(rows[2].limit, 375000);
  assert.equal(rows[3].wall, 500000);
  assert.equal(rows[3].limit, 375000);
  for (const r of rows) assert.equal(r.state, 'normal', 'حالة 300 ألف على ' + r.gb + ' جيجا');
});

await test('س2ح.2 الحالتان: تحذير عند الحد، ووضع آمن عند الجدار', () => {
  const mem = 2 * 1024 ** 3;
  const warn = assessOpenCapacity(335248, mem);
  assert.equal(warn.state, 'warn');
  const safe = assessOpenCapacity(446998, mem);
  assert.equal(safe.state, 'safe');
  const below = assessOpenCapacity(335247, mem);
  assert.equal(below.state, 'normal');
});

await test('س2ح.3 الحد الأدنى 150 ألف على جهاز صغير جداً', () => {
  const tiny = assessOpenCapacity(1000, 512 * 1024 * 1024);
  assert.ok(tiny.limit >= 150000, 'الحد ' + tiny.limit);
});

await test('س2ح.4 العدّ الرخيص يصل مع الفتح، ولا سطر في الحالة العادية', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s2guard-'));
  try {
    const { db } = loadDbModule({ tag: 's2guard', work });
    db.saveAllData(basePayload(), { replaceAll: true });
    const data = db.loadAllData();
    assert.equal(data.openCapacityNotice, undefined, 'سطر ظهر في الحالة العادية');
    const cap = db.assessOpenCapacity(0, os.totalmem());
    console.log('     الحارس على هذا الجهاز:', JSON.stringify(cap));
    assert.ok(cap.wall > 0, 'الجدار صفر');
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});


try {
  await test('س2ح.5 الجدار مربوط بسقف الـheap الحقيقي لا بنصف الذاكرة وحده', async () => {
    const { spawn } = await import('node:child_process');
    const childWork = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-heapguard-'));
    const harness = new URL('./helpers/db-harness.mjs', import.meta.url).href;
    const script = path.join(childWork, 'child.mjs');
    fs.writeFileSync(script, `
      import { loadDbModule, basePayload } from ${JSON.stringify(harness)};
      const { db } = loadDbModule({ tag: 'heapguard', work: ${JSON.stringify(childWork)} });
      db.saveAllData(basePayload(), { replaceAll: true });
      db.loadAllData();
    `, 'utf8');
    const out = await new Promise((resolve) => {
      const proc = spawn('node', ['--max-old-space-size=256', script], { stdio: ['ignore', 'pipe', 'pipe'] });
      let buf = '';
      proc.stdout.on('data', (d) => { buf += d.toString(); });
      proc.stderr.on('data', (d) => { buf += d.toString(); });
      proc.on('exit', () => resolve(buf));
    });
    try { fs.rmSync(childWork, { recursive: true, force: true }); } catch { /* ignore */ }
    const line = out.split('\n').find((l) => l.includes('[open-guard]'));
    assert.ok(line, 'لا سطر حارس في اللوج: ' + out.slice(0, 400));
    const cap = JSON.parse(line.slice(line.indexOf('{')));
    assert.ok(cap.heapLimitMb > 0, 'سقف الـheap غير مقروء: ' + line);
    assert.ok(cap.heapLimitMb < cap.totalMemMb / 2, 'سقف الـheap ليس أصغر من نصف الذاكرة: ' + line);
    assert.ok(cap.wall <= Math.floor(((cap.heapLimitMb - 20) * 1024) / 2.3), 'الجدار أكبر من سقف الـheap: ' + line);
  });
} finally { /* ignore */ }

try { fs.rmSync(sharedWork, { recursive: true, force: true }); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
