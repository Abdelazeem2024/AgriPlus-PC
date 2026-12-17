/**
 * بند 36 — ساعة التجربة على الجهاز، مش على حساب ويندوز.
 * ===================================================
 * العيب المقيس (s13): على نفس الجهاز، حساب ويندوز A بدأ تجربته 2026-11-01، وحساب B
 * بدأ تجربة جديدة 2026-12-11 ⇒ تجربة ٣٠ يوماً لكل حساب، بلا نهاية.
 * الحكم: التجربة تبقى على الجهاز، والبصمة هي نفس بصمة الجهاز الموجودة.
 *
 * التشغيل: node tests/item36-device-trial-clock.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const trialClock = require(path.join(ROOT, 'electron', 'trialClock.cjs'));
const licenseState = require(path.join(ROOT, 'electron', 'licenseState.cjs'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); failed++; }
}

const DAY = 86400000;
const TRIAL_DAYS = licenseState.TRIAL_DAYS;
const MACHINE_A = 'D4F8C006BE6783703F91612884495242';
const MACHINE_B = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const NOW = Date.parse('2026-12-11T13:00:00.000Z');

const daysLeft = (trialStart, now = NOW) => {
  const t = trialParse(trialStart);
  if (t == null) return 0;
  return Math.max(0, TRIAL_DAYS - Math.floor((now - t) / DAY));
};
function trialParse(v) {
  if (v == null) return null;
  const raw = String(v).trim();
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw;
  const t = Date.parse(sqliteUtc);
  return Number.isFinite(t) ? t : null;
}
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

console.log('\n=== بند 36: ساعة التجربة على الجهاز ===\n');

console.log('١) حكم الدمج: الأقدم بيفوز، والبداية ما بتتحركش لقدام');

test('المشترك أقدم من المحلي ⇒ المشترك بيكسب ويتحسب «اتظبط»', () => {
  const r = trialClock.mergeTrialStart({ localStart: '2026-12-11T10:00:00.000Z', sharedStart: '2026-11-01T09:00:00.000Z', now: NOW });
  assert.equal(r.trialStart, '2026-11-01T09:00:00.000Z');
  assert.equal(r.source, 'shared');
  assert.equal(r.movedBack, true);
});

test('المشترك أحدث من المحلي ⇒ المحلي بيكسب (ممنوع تمديد التجربة)', () => {
  const r = trialClock.mergeTrialStart({ localStart: '2026-11-01T09:00:00.000Z', sharedStart: '2026-12-11T10:00:00.000Z', now: NOW });
  assert.equal(r.trialStart, '2026-11-01T09:00:00.000Z');
  assert.equal(r.source, 'local');
  assert.equal(r.movedBack, false);
});

test('مفيش مشترك ⇒ المحلي زي ما هو · مفيش محلي ⇒ المشترك · مفيش الاتنين ⇒ الآن', () => {
  assert.equal(trialClock.mergeTrialStart({ localStart: '2026-11-01T09:00:00.000Z', now: NOW }).trialStart, '2026-11-01T09:00:00.000Z');
  assert.equal(trialClock.mergeTrialStart({ sharedStart: '2026-11-01T09:00:00.000Z', now: NOW }).source, 'shared');
  assert.equal(trialClock.mergeTrialStart({ now: NOW }).trialStart, new Date(NOW).toISOString());
});

test('صيغة SQLite (`YYYY-MM-DD HH:MM:SS` UTC) بتتقرا صح، مش محلي', () => {
  const r = trialClock.mergeTrialStart({ localStart: '2026-12-11 10:00:00', sharedStart: '2026-11-01 09:00:00', now: NOW });
  assert.equal(r.trialStart, '2026-11-01T09:00:00.000Z');
});

console.log('\n٢) حسابان على نفس الجهاز المحاكى: نفس trialStart، ومفيش تجربة جديدة');

const sharedDir = tmp('agri-trial-shared-');
const profileA = { name: 'A', trialStart: '2026-11-01 09:00:00' };
const profileB = { name: 'B', trialStart: new Date(NOW).toISOString() }; // حساب ويندوز جديد، قاعدة جديدة

const rows = [];
for (const p of [profileA, profileB]) {
  const r = trialClock.syncDeviceTrial({ commonDir: sharedDir, machineId: MACHINE_A, localStart: p.trialStart, now: NOW });
  rows.push({ profile: p.name, local: p.trialStart, effective: r.trialStart, source: r.source, daysLeft: daysLeft(r.trialStart) });
}

console.log('\n  الملف الشخصي | trialStart المحلي | trialStart الفعلي | المصدر | أيام متبقية');
console.log('  -------------|-------------------|-------------------|--------|-------------');
for (const r of rows) console.log('  ' + r.profile + ' | ' + r.local + ' | ' + r.effective + ' | ' + r.source + ' | ' + r.daysLeft);
console.log('');

test('B ما أخدش تجربة جديدة: نفس بداية A بالظبط', () => {
  assert.equal(rows[0].effective, '2026-11-01T09:00:00.000Z');
  assert.equal(rows[1].effective, rows[0].effective, 'B بدأ من تاريخ مختلف: ' + rows[1].effective);
  assert.equal(rows[1].daysLeft, rows[0].daysLeft);
  assert.equal(rows[1].daysLeft, 0, 'لسه فيه أيام تجربة على الجهاز');
});

test('مدخل الجهاز مكتوب في المخزن المشترك بمفتاح البصمة', () => {
  const entry = trialClock.readEntry(sharedDir, MACHINE_A);
  assert.equal(entry.found, true);
  assert.equal(entry.trialStart, '2026-11-01T09:00:00.000Z');
});

test('إقلاع تاني لنفس الحساب مستقر: مفيش تحرك لقدام', () => {
  const again = trialClock.syncDeviceTrial({ commonDir: sharedDir, machineId: MACHINE_A, localStart: '2026-11-01T09:00:00.000Z', now: NOW + DAY });
  assert.equal(again.trialStart, '2026-11-01T09:00:00.000Z');
  assert.equal(again.changed, false);
});

test('جهاز تاني (بصمة تانية) ما بياخدش مدخل الجهاز ده', () => {
  const other = trialClock.syncDeviceTrial({ commonDir: sharedDir, machineId: MACHINE_B, localStart: '2026-12-10T08:00:00.000Z', now: NOW });
  assert.equal(other.trialStart, '2026-12-10T08:00:00.000Z', 'البصمة التانية ورثت تاريخ جهاز غيرها');
  assert.equal(trialClock.readEntry(sharedDir, MACHINE_B).trialStart, '2026-12-10T08:00:00.000Z');
  assert.equal(trialClock.readEntry(sharedDir, MACHINE_A).trialStart, '2026-11-01T09:00:00.000Z');
});

console.log('\n٣) الصلاحيات: الفشل مش سبب لتجربة جديدة');

test('المكان المشترك غير قابل للكتابة لكن مقروء ⇒ القيمة المقروءة بتحكم، ومفيش إعادة تجربة', () => {
  const dir = tmp('agri-trial-ro-');
  trialClock.writeEntry(dir, MACHINE_A, '2026-11-01T09:00:00.000Z', NOW);
  // زي ويندوز لما حساب تاني بيفتح مجلد أنشأه غيره: قراءة على المجلد والملف، وكتابة لأ.
  // ١٢ ديسمبر: المسار بقى من الموديول نفسه (`statePath`) — مجلد التطبيق مصدره sharedStateDir.
  const file = trialClock.statePath(dir);
  fs.chmodSync(file, 0o444);
  fs.chmodSync(path.dirname(trialClock.statePath(dir)), 0o555);
  const r = trialClock.syncDeviceTrial({ commonDir: dir, machineId: MACHINE_A, localStart: new Date(NOW).toISOString(), now: NOW });
  fs.chmodSync(path.dirname(trialClock.statePath(dir)), 0o755);
  fs.chmodSync(file, 0o644);
  assert.equal(r.sharedWritable, false, 'الكتابة نجحت في ملف للقراءة فقط');
  assert.equal(r.trialStart, '2026-11-01T09:00:00.000Z', 'الصلاحية بقت سبب لتجربة جديدة');
  assert.equal(r.changed, true);
});

test('مفيش ملف ومفيش صلاحية كتابة ⇒ مفيش تاريخ جديد بيتولّد، والسبب مسمّى', () => {
  const dir = tmp('agri-trial-none-');
  fs.mkdirSync(path.dirname(trialClock.statePath(dir)), { recursive: true });
  fs.chmodSync(path.dirname(trialClock.statePath(dir)), 0o555);
  const local = new Date(NOW).toISOString();
  const r = trialClock.syncDeviceTrial({ commonDir: dir, machineId: MACHINE_A, localStart: local, now: NOW });
  fs.chmodSync(path.dirname(trialClock.statePath(dir)), 0o755);
  assert.equal(r.sharedReadable, false);
  assert.equal(r.sharedWritable, false);
  assert.ok(r.sharedReason, 'السبب مش مسمّى');
  assert.equal(r.trialStart, local, 'التاريخ اتغيّر رغم إن مفيش دليل على الجهاز');
});

test('ملف مشترك تالف ⇒ يتعامل كغير مقروء، مفيش رمي استثناء ولا تاريخ جديد', () => {
  const dir = tmp('agri-trial-bad-');
  fs.mkdirSync(path.dirname(trialClock.statePath(dir)), { recursive: true });
  fs.writeFileSync(trialClock.statePath(dir), '{ not json', 'utf8');
  const local = new Date(NOW).toISOString();
  const r = trialClock.syncDeviceTrial({ commonDir: dir, machineId: MACHINE_A, localStart: local, now: NOW });
  assert.equal(r.sharedReadable, false);
  assert.equal(r.sharedReason, 'bad_json');
  assert.equal(r.trialStart, local);
});

test('مفيش مجلد مشترك معروف (نظام غير ويندوز) ⇒ سلوك ملف الشخصية زي ما هو', () => {
  const local = '2026-11-01T09:00:00.000Z';
  const r = trialClock.syncDeviceTrial({ commonDir: null, machineId: MACHINE_A, localStart: local, now: NOW });
  assert.equal(r.trialStart, local);
  assert.equal(r.sharedReadable, false);
  assert.equal(r.sharedReason, 'no_shared_dir');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
