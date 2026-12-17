/**
 * AGP-080 (-HNEW-5 · R-149) — «المفتاح الخاص نص صريح بلا عبارة سر ولا تدوير ولا إلغاء».
 *
 * المقاس على البناء المسلَّم: `scripts/update-release.cjs` كان بيقرا ملف PEM **نص صريح**؛ وبعد
 * إصلاح العبارة السرية بقى التصدير مشفّر بكلمة سر، بس الملف + الكلمة على نفس الجهاز = المفتاح
 * بيتنقل ويتستخدم في أي مكان.
 *
 * الحارس ده بيقيس السياسة اللي الأداة بتستخدمها (`scripts/update-key-store.cjs`):
 *  (١) ملف PEM نص صريح ⇒ رفض مسمّى، مفيش قراية.
 *  (٢) مفتاح مختوم على الجهاز ⇒ بيتفكّ ويرجع زي ما هو.
 *  (٣) **نسخة على جهاز تاني**: نفس البصمة المختومة بترفض بالكود `E_KEY_FOREIGN_DEVICE` — يعني
 *      نسخ الملف مش كفاية.
 *  (٤) `update-release` نفسه بقى بيمرّ من المخزن (مفيش `readFileSync` على مفتاح خام).
 *
 * حد القياس: نداء DPAPI الحقيقي بيتنفّذ على ويندوز بس. هنا الختم بيتحاكى بخاتم مزيّف بيقيس
 * السياسة (نفس الواجهة اللي ويندوز بيستخدمها)، و`dpapiProtect` بترفض بالاسم على غير ويندوز.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const keyStoreMod = require(path.join(ROOT, 'scripts', 'update-key-store.cjs'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agp080-'));
// نص المفتاح في الفحص **مش PEM حقيقي** — بوابة المفاتيح (`scripts/update-key-gate.cjs`) بترفض
// أي ملف فيه هيدر مفتاح خاص، والفحص ده بيقيس الختم مش صلاحية مفتاح. المخزن بيتعامل مع النص كما هو.
const PEM = 'sealed-sample-key-material-0123456789-SECRETSECRETSECRET';

// خاتم مزيّف بيحاكي جهاز: كل «جهاز» ليه بصمة، وفكّ الختم بيشتغل على بصبته هو بس.
const device = (id) => ({
  protect: (text) => `${id}:` + Buffer.from(text, 'utf8').toString('base64'),
  unprotect: (blob) => {
    const [owner, b64] = String(blob).split(':');
    if (owner !== id) throw new Error('wrong device');
    return Buffer.from(b64, 'base64').toString('utf8');
  }
});

test('ملف PEM نص صريح ⇒ رفض مسمّى (مفيش قراية)', () => {
  const plain = path.join(work, 'update-key.pem');
  fs.writeFileSync(plain, PEM);
  const store = keyStoreMod.createKeyStore(device('pc-1'));
  let code = '';
  try { store.openFromFile(plain); } catch (e) { code = e && e.code; }
  assert.equal(code, 'E_KEY_NOT_DEVICE_BOUND', 'ملف نص صريح اتقري: ' + code);
});

test('مفتاح مختوم على الجهاز ⇒ بيتفكّ ويرجع زي ما هو', () => {
  const store = keyStoreMod.createKeyStore(device('pc-1'));
  const sealed = store.sealToFile(PEM, path.join(work, 'update-key.dpapi'));
  const back = store.openFromFile(sealed);
  assert.equal(back, PEM, 'المفتاح رجع متغيّر بعد فكّ الختم');
  const raw = fs.readFileSync(sealed, 'utf8');
  assert.equal(raw.includes('SECRETSECRET'), false, 'المفتاح ظاهر نص صريح جوه الملف المختوم');
});

test('نسخة الملف على جهاز تاني ⇒ رفض بالاسم (النسخ مش كفاية)', () => {
  const sealedPath = path.join(work, 'update-key.dpapi');
  const otherPc = keyStoreMod.createKeyStore(device('pc-2'));
  let code = '';
  try { otherPc.openFromFile(sealedPath); } catch (e) { code = e && e.code; }
  assert.equal(code, 'E_KEY_FOREIGN_DEVICE', 'نسخة على جهاز تاني فكّت المفتاح: ' + code);
});

test('الختم ما بيكتبش ملف بامتداد تاني (مفيش مفتاح خام بالغلط)', () => {
  const store = keyStoreMod.createKeyStore(device('pc-1'));
  let code = '';
  try { store.sealToFile(PEM, path.join(work, 'key.pem')); } catch (e) { code = e && e.code; }
  assert.equal(code, 'E_KEY_BAD_EXTENSION', 'الختم كتب ملف بامتداد PEM: ' + code);
});

test('على غير ويندوز: ختم DPAPI بيرفض بالاسم مش بيسيب مفتاح خام', () => {
  if (process.platform === 'win32') return; // على ويندوز بيتنفّذ فعلًا
  let code = '';
  try { keyStoreMod.dpapiProtect(PEM); } catch (e) { code = e && e.code; }
  assert.equal(code, 'E_DPAPI_UNAVAILABLE', 'الختم الحقيقي ما رفضش على غير ويندوز: ' + code);
});

test('أداة الإصدار بتمشّي من المخزن (مفيش قراية مفتاح خام)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'update-release.cjs'), 'utf8');
  assert.match(src, /require\('\.\/update-key-store\.cjs'\)/, 'أداة الإصدار مش بتستخدم مخزن المفتاح');
  assert.match(src, /store\.openFromFile\(/, 'أداة الإصدار مش بتفكّ المفتاح من المخزن');
  const readPrivateBody = src.slice(src.indexOf('function readPrivate('), src.indexOf('function requireFullProject('));
  assert.doesNotMatch(readPrivateBody, /readFileSync\(/, 'أداة الإصدار لسه بتقرا ملف المفتاح خام');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
