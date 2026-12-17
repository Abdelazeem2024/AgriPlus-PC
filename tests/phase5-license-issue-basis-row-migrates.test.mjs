/**
 * صف قديم انتهاؤه محسوب من **تاريخ الإصدار** وعميل فعّله مؤخراً: الكود يتقبل مرة واحدة ويترحّل.
 * ==========================================================================================
 * شكوى المالك: «بعد التحديث بيطلب كود جديد، والكود القديم اللي لسه في فترة عمله بيترفض».
 * صف 1.7.6: `expires_at` = تاريخ إصدار الكود + المدة (ماضي)، و`activated_at` = وقت الحفظ (حديث).
 * القاعدة الجديدة بتحكم بالعلامة على الصف: `expiry_basis='issue'` (أو بلا عمود) ⇒ الصف ترحيل
 * ناقص، والكود يتقبل مرة واحدة ويتكتب عليه `'activation'` بانتهاء محسوب من التفعيل.
 * و`'activation'` ⇒ الحاكم (تاريخ التفعيل + المدة)، وكود مدته خلصت بيترفض (item19).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { reuseVerdict } = require(path.resolve(process.cwd(), 'electron', 'licenseReuse.cjs'));
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-11T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

console.log('\n=== أساس الانتهاء على الصف ===\n');

test('١) صف «issue» + تفعيل حديث ⇒ يتقبل وبيترحّل لـactivation بانتهاء من التفعيل', () => {
  const row = { activated: true, licenseCode: 'C', activatedAt: iso(NOW - 30 * DAY), expiresAt: iso(NOW - 300 * DAY), expiryBasis: 'issue' };
  const v = reuseVerdict({ storedRow: row, incomingCode: 'C', durationDays: 365, nowMs: NOW });
  assert.equal(v.blocked, false, JSON.stringify(v));
  assert.equal(v.migrateToActivation, true, 'ما اترحّلش: ' + JSON.stringify(v));
  assert.equal(Date.parse(v.reanchoredExpiresAt), NOW - 30 * DAY + 365 * DAY, 'الانتهاء الجديد: ' + v.reanchoredExpiresAt);
});

test('٢) صف بلا عمود (قديم) نفس السلوك — الغياب = issue', () => {
  const row = { activated: true, licenseCode: 'C', activatedAt: iso(NOW - 30 * DAY), expiresAt: iso(NOW - 300 * DAY) };
  const v = reuseVerdict({ storedRow: row, incomingCode: 'C', durationDays: 365, nowMs: NOW });
  assert.equal(v.migrateToActivation, true, JSON.stringify(v));
});

test('٣) صف «issue» ومدته من التفعيل خلصت كمان ⇒ مرفوض', () => {
  const row = { activated: true, licenseCode: 'C', activatedAt: iso(NOW - 400 * DAY), expiresAt: iso(NOW - 500 * DAY), expiryBasis: 'issue' };
  const v = reuseVerdict({ storedRow: row, incomingCode: 'C', durationDays: 365, nowMs: NOW });
  assert.equal(v.blocked, true, JSON.stringify(v));
});

test('٤) صف «activation» ونافذته خلصت ⇒ مرفوض (حالة item19)', () => {
  const row = { activated: true, licenseCode: 'C', activatedAt: iso(NOW - 10 * DAY), expiresAt: iso(NOW - 3 * DAY), expiryBasis: 'activation' };
  const v = reuseVerdict({ storedRow: row, incomingCode: 'C', durationDays: 7, nowMs: NOW });
  assert.equal(v.blocked, true, JSON.stringify(v));
  assert.equal(v.reason, 'code_already_used');
});

test('٥) صف «activation» لسه في مدته ⇒ ما بيتمنعش', () => {
  const row = { activated: true, licenseCode: 'C', activatedAt: iso(NOW - 3 * DAY), expiresAt: iso(NOW + 4 * DAY), expiryBasis: 'activation' };
  assert.equal(reuseVerdict({ storedRow: row, incomingCode: 'C', durationDays: 7, nowMs: NOW }).blocked, false);
});

test('٦) القاعدة على صف حقيقي: الترحيل بيكتب الأساس على القاعدة', () => {
  const { db } = loadDbModule({ tag: 'basis' });
  db.initDatabase();
  db.saveAllData(basePayload(), { replaceAll: true });
  const raw = db.initDatabase();
  const past = iso(NOW - 300 * DAY);
  raw.prepare("UPDATE license SET activated=1, type='yearly', machine_id='M', expires_at=?, activated_at=?, license_code='C', expiry_basis='issue' WHERE id=1")
    .run(past, iso(NOW - 30 * DAY));
  const stored = db.readStoredLicense();
  assert.equal(stored.expiryBasis, 'issue', 'القارئ مش بيعرض الأساس: ' + JSON.stringify(stored));
  // الكتابة الجديدة (بعد الترحيل) بتحط 'activation'
  db.writeVerifiedLicenseRow({ valid: true, type: 'yearly', expiresAt: iso(NOW + 335 * DAY) }, 'M', 'C', iso(NOW - 30 * DAY));
  assert.equal(db.readStoredLicense().expiryBasis, 'activation', 'الكتابة ما كتبتش الأساس');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
