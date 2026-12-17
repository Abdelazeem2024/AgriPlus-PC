/**
 * Agri Plus - Comprehensive Accounting & License Tests
 * Run: node tests/accounting-test.mjs
 */
import assert from 'assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'crypto';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const license = require('../electron/license.cjs');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
    passed++;
  } catch (e) {
    console.log('  ✗', name);
    console.log('   ', e.message);
    failed++;
  }
}

console.log('\n══════════════════════════════════════');
console.log('  Agri Plus — Comprehensive Test Suite');
console.log('══════════════════════════════════════\n');

// HB4P: اختبارات الترخيص والتوقيع كانت في ملف اسمه «محاسبة». الملف ده بيتحرس فيه الترخيص
// وحده، وأي عطل في التوقيع بيبان من اسم الملف قبل ما تقرا سطر.
console.log('\n══════════════════════════════════════');
console.log('  Agri Plus — License & Signature Tests');
console.log('══════════════════════════════════════\n');
console.log('1) License System (Ed25519)');
test('getMachineId returns 32-char hex', () => {
  const id = license.getMachineId();
  assert.strictEqual(id.length, 32);
  assert.match(id, /^[A-F0-9]+$/);
});

// نولّد زوج مفاتيح اختبار محلي هنا فقط (منفصل تماماً عن مفتاح الإنتاج PROD-002 المضمّن في electron/license.cjs)
// لاختبار دورة التوقيع والتحقق والرفض دون إدخال أي ثغرة أو hook اختبار داخل ملف الترخيص الإنتاجي.
const { publicKey: testPub, privateKey: testPriv } = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPub.export({ type: 'spki', format: 'pem' }).toString();

function signTestCode(fields) {
  const payloadStr = license.encodePayload(fields);
  const sig = crypto.sign(null, Buffer.from(payloadStr, 'utf8'), testPriv);
  return `${license.CODE_PREFIX}.${Buffer.from(payloadStr, 'utf8').toString('base64url')}.${sig.toString('base64url')}`;
}

function verifyWithPublicKey(code, currentMachineId, pubPem = testPubPem) {
  if (!code || typeof code !== 'string') return { valid: false, message: 'empty' };
  const parts = code.trim().split('.');
  if (parts.length !== 3 || parts[0] !== license.CODE_PREFIX) return { valid: false, message: 'format' };
  let payloadStr, signature;
  try {
    payloadStr = Buffer.from(parts[1], 'base64url').toString('utf8');
    signature = Buffer.from(parts[2], 'base64url');
  } catch {
    return { valid: false, message: 'decode' };
  }
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(payloadStr, 'utf8'), pubPem, signature);
  } catch {
    ok = false;
  }
  if (!ok) return { valid: false, message: 'sig' };
  const payload = license.decodePayload(payloadStr);
  if (!payload) return { valid: false, message: 'payload' };
  if (payload.productId !== license.PRODUCT_ID) return { valid: false, message: 'product' };
  if (payload.machineId !== currentMachineId) return { valid: false, message: 'machine' };
  if (payload.type === 'PERM') return { valid: true, type: 'permanent', payload };
  if (payload.type === 'YEAR') {
    if (!/^\d{8}$/.test(payload.expiry)) return { valid: false, message: 'expiry' };
    const expStr = `${payload.expiry.slice(0, 4)}-${payload.expiry.slice(4, 6)}-${payload.expiry.slice(6, 8)}`;
    const expDate = new Date(expStr + 'T23:59:59');
    if (isNaN(expDate.getTime()) || expDate.getTime() < Date.now()) return { valid: false, message: 'expired' };
    return { valid: true, type: 'yearly', payload };
  }
  return { valid: false, message: 'type' };
}

test('encodePayload + decodePayload round-trip preserves all 7 fields', () => {
  const mid = license.getMachineId();
  const encoded = license.encodePayload({
    productId: license.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM',
    firstActivation: '20260101', reissueCount: 2, issuedAt: '20260101'
  });
  const decoded = license.decodePayload(encoded);
  assert.strictEqual(decoded.productId, license.PRODUCT_ID);
  assert.strictEqual(decoded.machineId, mid);
  assert.strictEqual(decoded.type, 'PERM');
  assert.strictEqual(decoded.reissueCount, 2);
});

test('generate + validate correct permanent key', () => {
  const mid = license.getMachineId();
  const code = signTestCode({ productId: license.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' });
  const r = verifyWithPublicKey(code, mid);
  assert.strictEqual(r.valid, true);
  assert.strictEqual(r.type, 'permanent');
});

test('generate + validate correct yearly key', () => {
  const mid = license.getMachineId();
  const future = new Date(); future.setFullYear(future.getFullYear() + 1);
  const expiry = future.toISOString().slice(0, 10).replace(/-/g, '');
  const code = signTestCode({ productId: license.PRODUCT_ID, machineId: mid, type: 'YEAR', expiry, firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' });
  const r = verifyWithPublicKey(code, mid);
  assert.strictEqual(r.valid, true);
  assert.strictEqual(r.type, 'yearly');
});

test('production verifyLicenseCode rejects key signed by non-production key', () => {
  const mid = license.getMachineId();
  const code = signTestCode({ productId: license.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' });
  const r = license.verifyLicenseCode(code, mid);
  assert.strictEqual(r.valid, false);
});

test('reject key for wrong machine', () => {
  const mid = license.getMachineId();
  const code = signTestCode({ productId: license.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' });
  const r = verifyWithPublicKey(code, 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF');
  assert.strictEqual(r.valid, false);
});

test('reject key for wrong product', () => {
  const mid = license.getMachineId();
  const code = signTestCode({ productId: 'SOME-OTHER-PRODUCT', machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' });
  const r = verifyWithPublicKey(code, mid);
  assert.strictEqual(r.valid, false);
});

test('reject expired yearly key', () => {
  const mid = license.getMachineId();
  const code = signTestCode({ productId: license.PRODUCT_ID, machineId: mid, type: 'YEAR', expiry: '20200101', firstActivation: '20190101', reissueCount: 0, issuedAt: '20190101' });
  const r = verifyWithPublicKey(code, mid);
  assert.strictEqual(r.valid, false);
});

test('reject tampered signature', () => {
  const mid = license.getMachineId();
  const code = signTestCode({ productId: license.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' });
  const tampered = code.slice(0, -4) + 'XXXX';
  const r = verifyWithPublicKey(tampered, mid);
  assert.strictEqual(r.valid, false);
});

test('reject forged payload without matching signature', () => {
  const mid = license.getMachineId();
  const code = signTestCode({ productId: license.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' });
  const parts = code.split('.');
  const payloadStr = Buffer.from(parts[1], 'base64url').toString('utf8');
  const forged = payloadStr.replace('PERM|PERM', 'YEAR|99991231');
  const forgedCode = `${license.CODE_PREFIX}.${Buffer.from(forged).toString('base64url')}.${parts[2]}`;
  const r = verifyWithPublicKey(forgedCode, mid);
  assert.strictEqual(r.valid, false);
});

test('reject malformed / random code', () => {
  const r = license.verifyLicenseCode('RANDOM-JUNK-NOT-A-CODE', license.getMachineId());
  assert.strictEqual(r.valid, false);
});

test('reject empty code', () => {
  const r = license.verifyLicenseCode('', license.getMachineId());
  assert.strictEqual(r.valid, false);
});

console.log('\n2) Accounting Logic (Real Data Simulation)');

function uid() { return crypto.randomUUID(); }

console.log('\n4) 7-Day Temporary License & 30-Day Trial');
function formatLocalYmd(d) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

test('evaluatePayload accepts DAYS 7-day temporary activation code (YYYYMMDD)', () => {
  const mid = license.getMachineId();
  const future = new Date();
  future.setDate(future.getDate() + 7);
  const res = license.evaluatePayload({
    productId: license.PRODUCT_ID,
    machineId: mid,
    type: 'DAYS',
    expiry: formatLocalYmd(future),
    firstActivation: formatLocalYmd(new Date()),
    reissueCount: 0,
    issuedAt: formatLocalYmd(new Date())
  }, mid, true);
  assert.strictEqual(res.valid, true);
  assert.strictEqual(res.type, 'temporary');
  assert.ok(res.expiresAt);
});

test('evaluatePayload accepts TRIAL / WEEK / DAYS7 / 7D relative formats', () => {
  const mid = license.getMachineId();
  const today = formatLocalYmd(new Date());
  for (const [type, expiry] of [['TRIAL', '7'], ['DAYS', '7D'], ['WEEK', 'WEEK'], ['DAYS7', 'YYYY']]) {
    const r = license.evaluatePayload({
      productId: license.PRODUCT_ID,
      machineId: mid,
      type,
      expiry: expiry === 'YYYY' ? `${today.slice(0, 4)}-${today.slice(4, 6)}-${today.slice(6, 8)}` : expiry,
      firstActivation: today,
      reissueCount: 0,
      issuedAt: today
    }, mid, true);
    assert.strictEqual(r.valid, true, `Expected ${type}/${expiry} to be valid`);
    assert.strictEqual(r.type, 'temporary');
  }
});

// (أعيدت صياغته 11 ديسمبر، بند 19): الحكم القديم كان «تاريخ الحمولة = سقف»، وده اتغيّر بقرار
// المالك 13:15: «المدة الأسبوعية من تاريخ وضع كود التفعيل». الحمولة بتحمل تاريخ التوليد، والمدة
// بتتحسب من لحظة التفعيل، واللي بيحكم على الانتهاء هو صف الترخيص. الحارس بقى بيقيس القاعدة
// الجديدة بدل ما يشطب: كود قديم => مقبول، ومدة الصف 7 أيام من التفعيل، والصف المنتهي بيمنع.
test('expired 7-day temporary code: payload date is a duration, the ROW decides expiry', () => {
  const mid = license.getMachineId();
  const past = new Date();
  past.setDate(past.getDate() - 10);
  const res = license.evaluatePayload({
    productId: license.PRODUCT_ID,
    machineId: mid,
    type: 'DAYS',
    expiry: formatLocalYmd(past),
    firstActivation: formatLocalYmd(past),
    reissueCount: 0,
    issuedAt: formatLocalYmd(past)
  }, mid, true);
  assert.strictEqual(res.valid, true, 'كود 7 أيام قديم اترفض: ' + (res.message || res.reason));
  assert.strictEqual(res.durationDays, 7, 'مدة الكود لازم تكون 7 أيام');
  const activationExpiry = require('../electron/activationExpiry.cjs');
  // ١٢ ديسمبر: كان بيقيس من `Date.now()` الخام، فبعد ٢٣:١٠ الفرق بيطلع ٧٫٩٨ يوم ويقع —
  // عيب في الاختبار مش في المنتج (اتقاس: نفس الفشل على 1.7.26). القياس بقى على **بداية اليوم**
  // لنفس اللحظة، والساعة مثبَّتة على قيمتين صريحتين (٢٣:٥٩ و٠٠:٠١) مش على ساعة النظام.
  const checkSevenDays = (clockMs, label) => {
    // القاعدة: الصف بينتهي بعد ٧ أيام من **لحظة التفعيل**، فالمقارنة بلحظة التفعيل نفسها —
    // مش ببداية اليوم (اللي بتطلع ٧٫٩٨ بعد ٢٣:١٠) ومش بساعة النظام.
    // القاعدة المقاسة: الصف بينتهي في **آخر يوم** اليوم السابع بعد يوم التفعيل (نهاية اليوم،
    // مش نفس الساعة). فالمقارنة على اليوم التقويمي: تاريخ الانتهاء = تاريخ التفعيل + ٧ أيام.
    const rowExpiry = activationExpiry.expiryForRow(res, clockMs, {});
    const expectedDay = new Date(clockMs);
    expectedDay.setDate(expectedDay.getDate() + 7);
    const gotDay = new Date(Date.parse(rowExpiry));
    assert.strictEqual(gotDay.toDateString(), expectedDay.toDateString(),
      label + ': الانتهاء لازم يقع في اليوم السابع، طلع ' + gotDay.toDateString() + ' بدل ' + expectedDay.toDateString());
  };
  checkSevenDays(new Date(2026, 11, 11, 23, 59, 0).getTime(), 'الساعة ٢٣:٥٩');
  checkSevenDays(new Date(2026, 11, 12, 0, 1, 0).getTime(), 'الساعة ٠٠:٠١');
  const pastRow = activationExpiry.rowGoverns({ valid: false, reason: 'code_expired' }, new Date(Date.now() - 86400000).toISOString(), Date.now());
  assert.strictEqual(pastRow.valid, false, 'صف منتهي فتح الرخصة');
});

test('cleanLicenseCode strips spaces and newlines wrapped by chat apps', () => {
  const dirty = ' AGRI2.\n  abc123 \r\n .sig456  ';
  assert.strictEqual(license.cleanLicenseCode(dirty), 'AGRI2.abc123.sig456');
});

console.log('\n══════════════════════════════════════');
console.log(`  Results: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════\n');
process.exit(failed > 0 ? 1 : 0);
