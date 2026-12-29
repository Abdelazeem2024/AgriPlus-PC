/**
 * M-44 — كود الترخيص ما يخرجش في ملف التصدير، وصف الترخيص الجاي من ملف ما بيتطبّقش.
 *
 * المقيس قبل: ملف التصدير كان بيحمل صف الترخيص كامل و`licenseCode` نصاً صريحاً (104 حرف في ملف
 * 1726 بايت)، والاستيراد ما بيلمسش الصف. الترخيص دليل جهاز مش بيانات محل.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'm44' });
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const CODE = 'AGRI2.SECRETSECRETSECRET.SIGNATURESIGNATURE';

test('التصدير ما فيهوش كود الترخيص', () => {
  const d = db.liveDatabase();
  d.prepare("UPDATE license SET activated=1, type='yearly', machine_id='MID', license_code=?, expires_at='2027-06-01' WHERE id=1").run(CODE);
  const out = db.exportJson({ mode: 'sanitized' });
  assert.equal(out.includes('SECRETSECRET'), false, 'كود الترخيص لسه بيخرج نصاً صريحاً في التصدير');
  const parsed = JSON.parse(out);
  assert.ok(parsed.license, 'صف الترخيص اختفى بالكامل من التصدير');
  assert.equal(parsed.license.licenseCode, undefined, 'licenseCode لسه موجود');
});

test('الاستيراد بيشيل صف الترخيص الجاي من ملف ويقول السبب بالاسم', () => {
  // تهيئة: صف الجهاز فاضي، عشان أي كتابة من الملف تبان.
  // ١٥ ديسمبر: الاختبار كان بيكتب بـSQL خام وبعدها بينادي الاستيراد، فالختم بقى «مش مطابق»
  // والاستيراد اترفض برسالة «البيانات اتغيّرت من برّه» — والمنتج سليم. الكتابة الخام من الاختبار
  // لازم تجدّد الختم بنفس المسار اللي المنتج بيجدّده بيه.
  db.liveDatabase().prepare("UPDATE license SET activated=0, type='trial', machine_id='', license_code='', expires_at=NULL WHERE id=1").run();
  db.resignDbSeal(db.initDatabase());
  const payload = basePayload();
  payload.license = { activated: 1, type: 'permanent', machineId: 'OTHER', licenseCode: CODE };
  const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res && res.success, true, 'الاستيراد فشل: ' + JSON.stringify(res && res.error));
  const said = (res.warnings || []).some((w) => /صف ترخيص/.test(String(w)));
  assert.ok(said, 'مفيش تحذير مسمّى عن صف الترخيص: ' + JSON.stringify(res.warnings));
  const row = db.readStoredLicense();
  assert.notEqual(row && row.type, 'permanent', 'صف الترخيص من الملف اتطبّق على الجهاز');
  assert.notEqual(row && row.licenseCode, CODE, 'كود الترخيص من الملف اتكتب على الجهاز');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
