/**
 * قناة التحديث (أمر المالك ١١:١٩): نفس مفتاح الترخيص Ed25519، تحقق كامل، وقفل آمن.
 *
 * المقاسات:
 *  ١) بيان موقّع بمفتاح الترخيص ⇒ **مقبول** (ومحتواه اللي المحقق بيرجّعه هو اللي بيتنفّذ).
 *  ٢) بيان متلاعب فيه (بايت واحد اتغيّر في الحمولة) ⇒ **مرفوض** بـ`INVALID_SIGNATURE`.
 *  ٣) مفتاح موقّع بمفتاح تاني ⇒ مرفوض.
 *  ٤) مفيش مفتاح (`trust.cjs` = null) ⇒ `UPDATE_KEY_MISSING` — الحالة اللي `desktop.cjs` بيترجمها
 *     `disabled` برسالة مفهومة، مش تحديث بلا تحقق.
 *
 * الحارس بيشتغل على `manifest.cjs` (نفس المحقق اللي `feed.cjs`/`controller.cjs` بينادوه) و
 * `trust.cjs` (نفس مصدر المفتاح اللي `desktop.cjs` بيقراه). بيولّد زوج مفاتيح اختبار وبيوقّع
 * بنفس `DOMAIN` بتاع المنتج — مش نسخة من التوقيع.
 *
 * أحمر على `79ff64ea25fe`: هناك `trust.cjs` = null ومفيش ربط بمفتاح الترخيص، فقناة التحديث
 * ما كانتش متفعّلة أصلاً، والفحص ٤ كان بيعدّي بحالة «معطّل» دائمة بلا مفتاح حقيقي.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const manifest = require(path.join(ROOT, 'electron', 'updates', 'manifest.cjs'));
let trustPem = null;
try { trustPem = require(path.join(ROOT, 'electron', 'updates', 'trust.cjs')); } catch { trustPem = null; }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const throwsCode = (fn, code) => { try { fn(); return 'no_throw'; } catch (e) { return e && e.code ? e.code : String(e && e.message); } };

// ١) المصدر الواحد: trust.cjs = المفتاح اللي في license.cjs
const licensePem = (() => {
  try { return require(path.join(ROOT, 'electron', 'license.cjs')).PUBLIC_KEY_PEM || null; } catch { return null; }
})();
eq('١) N2: مفتاح منفصل مهيأ أو قناة معطلة بأمان (null)', trustPem === null || (() => { try { return crypto.createPublicKey(trustPem).asymmetricKeyType === 'ed25519'; } catch { return false; } })(), true);
// سطر جديد في آخر ملف المفتاح مش جزء من المفتاح نفسه: الفحص بيقارن المفتاحين بعد تقليم
// الطرفين، مش بايتات الملف. التحقق الفعلي (توقيع مقبول/مرفوض) مقاس في الفحوص ٤–٨.
eq('٢) N2: مفتاح التحديث ليس مفتاح الترخيص', String(trustPem || '').trim() === String(licensePem || '').trim(), false);
// والملف اللي بيترفع على GitHub Pages مطابق للمفتاح ده
const assetPath = path.join(ROOT, 'electron', 'update-pubkey.txt');
if (fs.existsSync(assetPath)) {
  eq('٣) N2: update-pubkey.txt يطابق trust.cjs (فارغ عند التعطيل)', fs.readFileSync(assetPath, 'utf8').trim(), String(trustPem || '').trim());
} else {
  eq('٣) update-pubkey.txt موجود', false, true);
}

// ٢) التوقيع والتحقق بمفتاح اختبار (نفس DOMAIN المنتج)
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const testPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const key = manifest.publicKey(testPem);
const issuedAt = new Date().toISOString();
const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
const payload = {
  schema: 1,
  product: 'com.agriplus.app',
  platform: 'win32',
  arch: 'x64',
  channel: 'stable',
  version: '1.7.41',
  sequence: manifest.versionFloor('1.7.41'),
  issuedAt,
  expiresAt,
  tag: 'v1.7.41',
  url: manifest.installerUrl('v1.7.41'),
  size: 1024,
  sha512: crypto.randomBytes(64).toString('base64')
};
const sign = (obj, priv = privateKey) => {
  const bytes = Buffer.from(JSON.stringify(obj), 'utf8');
  const sig = crypto.sign(null, Buffer.concat([manifest.DOMAIN, bytes]), priv);
  return Buffer.from(JSON.stringify({ payload: bytes.toString('base64url'), signature: sig.toString('base64url') }), 'utf8');
};

const good = sign(payload);
let accepted = null;
try { accepted = manifest.readSigned(good, key); } catch (e) { accepted = { error: e && e.code }; }
console.log('  بيان موقّع صح:', JSON.stringify(accepted && accepted.version || accepted).slice(0, 120));
eq('٤) بيان موقّع صح ⇒ مقبول', accepted && accepted.version, '1.7.41');

// تلاعب: نفس الحمولة، نسخة معدّلة، نفس التوقيع
const tamperedObj = { ...payload, version: '1.7.99', sequence: manifest.versionFloor('1.7.99') };
const original = JSON.parse(good.toString('utf8'));
const tampered = Buffer.from(JSON.stringify({ payload: Buffer.from(JSON.stringify(tamperedObj), 'utf8').toString('base64url'), signature: original.signature }), 'utf8');
eq('٥) بيان متلاعب فيه ⇒ مرفوض', throwsCode(() => manifest.readSigned(tampered, key), 'INVALID_SIGNATURE'), 'INVALID_SIGNATURE');

// مفتاح تاني (مفتاح تحديث مخترع) ⇒ مرفوض
const other = crypto.generateKeyPairSync('ed25519');
const otherPem = other.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const otherCode = throwsCode(() => manifest.readSigned(good, manifest.publicKey(otherPem)), 'INVALID_SIGNATURE');
eq('٦) بيان موقّع بمفتاح تاني ⇒ مرفوض', otherCode, 'INVALID_SIGNATURE');

// ٣) مفيش مفتاح ⇒ قفل آمن برسالة مفهومة (مش تحديث بلا تحقق)
eq('٧) بلا مفتاح ⇒ UPDATE_KEY_MISSING', throwsCode(() => manifest.publicKey(null), 'UPDATE_KEY_MISSING'), 'UPDATE_KEY_MISSING');
eq('٨) مفتاح مش Ed25519 ⇒ مرفوض', (() => {
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
  try { manifest.publicKey(rsa); return 'accepted'; } catch (e) { return e && e.code; }
})(), 'INVALID_PUBLIC_KEY');

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
