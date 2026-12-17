/**
 * مهلة الـ١٤ يوم معناها الشغل شغال — ترخيص دائم في `needs_reactivation` ما بيتقفلش.
 * المقيس على 1.7.30 (قارئ K): القفل الكامل كان بيقع لأن `licenseValid=false` و`trialDaysLeft=0`،
 * والرسالة نفسها بتقول «الكتابة مسموحة ١٤ يوماً».
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tmp = path.join(os.tmpdir(), `agri-lock-${process.pid}.mjs`);
require('esbuild').buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/licenseLock.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const m = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) دائم في needs_reactivation بكتابة مسموحة ⇒ مفيش قفل', () => {
  assert.equal(m.locksWorkNow({ state: 'needs_reactivation', canWrite: true, licenseValid: false, trialDaysLeft: 0 }), false,
    'الشاشة اتقفلت والرسالة بتقول الكتابة مسموحة ١٤ يوم');
});

test('٢) needs_reactivation بعد المهلة (canWrite=false) ⇒ قفل', () => {
  assert.equal(m.locksWorkNow({ state: 'needs_reactivation', canWrite: false, licenseValid: false, trialDaysLeft: 0 }), true);
});

test('٣) expired ⇒ قفل · tampered ⇒ مفيش قفل كامل (شريط بس)', () => {
  assert.equal(m.locksWorkNow({ state: 'expired', canWrite: false, licenseValid: false, trialDaysLeft: 0 }), true);
  // tampered على ترخيص مدفوع: الصف سليم ⇒ مفيش قفل كامل (شريط بس). الحالة اللي الصف فيها
  // مش سليم أصلها `expired` مش `tampered`.
  assert.equal(m.locksWorkNow({ state: 'tampered', canWrite: false, licenseValid: true, trialDaysLeft: 0 }), false);
});

test('٤) ضابط: تجربة منتهية بلا ترخيص ⇒ قفل · تجربة شغالة ⇒ مفيش', () => {
  assert.equal(m.locksWorkNow({ state: 'unknown', canWrite: true, licenseValid: false, trialDaysLeft: 0 }), true);
  assert.equal(m.locksWorkNow({ state: 'unknown', canWrite: true, licenseValid: false, trialDaysLeft: 12 }), false);
  assert.equal(m.locksWorkNow({ state: 'valid', canWrite: true, licenseValid: true, trialDaysLeft: 0 }), false);
});

// ١٢ ديسمبر (قارئ J): عميل دافع من نسخة قديمة — صف activated بلا كود مخزَّن.
test('٥) صف مفعَّل بلا كود (v1.4.2) ⇒ مفيش قفل، والكتابة مسموحة', () => {
  assert.equal(m.locksWorkNow({ state: 'unknown', canWrite: true, licenseValid: false, trialDaysLeft: 0, activated: true }), false,
    'عميل دافع من نسخة قديمة اتقفل عليه البرنامج');
  assert.equal(m.paidRowWithoutCode({ state: 'unknown', canWrite: true, activated: true }), true);
});

test('٦) ضابط: صف غير مفعَّل وتجربته خلصت ⇒ لسه بيتقفل', () => {
  assert.equal(m.locksWorkNow({ state: 'unknown', canWrite: true, licenseValid: false, trialDaysLeft: 0, activated: false }), true);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
