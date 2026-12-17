/**
 * LIC-09 — مزامنة ساعة التجربة بين الجهاز والقاعدة.
 *
 * المقيس قبل: `syncDeviceTrialStart` في `main.cjs` كانت بتاخد `getDb()` وده بيرجّع **وحدة القاعدة**
 * مش اتصالها، فـ`database.prepare(...)` بترمي: القراءة `null` والكتابة بتفشل بتحذير. يعني
 * بداية التجربة المخزّنة على الجهاز ما كانتش بتوصل للقاعدة أصلاً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
const { db } = loadDbModule({ tag: 'lic09' });
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('liveDatabase() بترجّع اتصال فيه prepare (مش الوحدة)', () => {
  const database = db.liveDatabase();
  assert.ok(database, 'liveDatabase() رجعت فاضي');
  assert.equal(typeof database.prepare, 'function', 'اللي رجع مش اتصال قاعدة (مفيش prepare)');
});

test('trial_start بيتكتب ويتقرا ويساوي ساعة الجهاز', () => {
  const database = db.liveDatabase();
  const now = new Date();
  const stamp = now.toISOString();
  database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(stamp);
  const read = database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get();
  assert.ok(read && read.value, 'القراءة رجعت null — الكتابة ما وصلتش');
  assert.equal(read.value, stamp, 'اللي اتقرا مش اللي اتكتب: ' + read.value);
  const parsed = Date.parse(read.value);
  assert.ok(Number.isFinite(parsed), 'القيمة مش وقت مفهوم: ' + read.value);
  assert.ok(Math.abs(parsed - now.getTime()) < 120000, 'الوقت المخزّن بعيد عن ساعة الجهاز بأكتر من دقيقتين');
});

test('main.cjs بياخد الاتصال من liveDatabase() مش الوحدة', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8');
  const i = src.indexOf('function syncDeviceTrialStart()');
  assert.ok(i > 0, 'syncDeviceTrialStart مش موجودة');
  const body = src.slice(i, i + 600);
  assert.ok(/getDb\(\)\.liveDatabase\(\)/.test(body), 'لسه بتاخد getDb() على طول (وحدة مش اتصال)');
  assert.ok(!/const database = getDb\(\);/.test(body), 'لسه `const database = getDb();`');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
