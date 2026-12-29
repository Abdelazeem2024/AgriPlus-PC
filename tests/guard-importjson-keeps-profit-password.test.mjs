/**
 * حارس انحدار مستقل لـ`importJson` (`electron/db.cjs:5319` — `preserveSecrets: true`).
 *
 * الاستيراد مسار تاني غير الاستعادة والحفظ: بيفلتر السر من الحمولة (`validateAndSanitizeImportPayload`)
 * وبينده `saveAllData` بـ`preserveSecrets`. الحارس ده بيقيس النتيجة على العمود نفسه، عشان أي تعديل
 * في المستقبل ما يفتحش الباب من هنا بدل ما يبان في مكان تاني.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'importjson-pw' });
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const column = () => String(db.liveDatabase().prepare('SELECT profit_password AS v FROM settings WHERE id = 1').get()?.v || '');
const seed = (plain) => {
  db.liveDatabase().prepare('UPDATE settings SET profit_password = ? WHERE id = 1').run(plain ? db.hashProfitPassword(plain) : '');
  db.resignDbSeal(db.initDatabase());
};
const fileWith = (settings) => {
  const payload = basePayload();
  payload.settings = { ...(payload.settings || {}), ...settings };
  return JSON.stringify(payload);
};

test('استيراد ملف فيه سر: العمود ما اتلمسش والسر القديم لسه بيفتح', () => {
  seed('shop-pass-9');
  const before = column();
  const res = db.importJson(fileWith({ profitPassword: 'file-pass-9', settingsPasswordHash: db.hashProfitPassword('file-pass-9') }), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  db.resignDbSeal(db.initDatabase());
  assert.equal(res && res.success, true, 'الاستيراد فشل: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(column(), before, 'الاستيراد كتب السر في العمود');
  assert.equal(db.verifyProfitPassword('shop-pass-9').valid, true, 'سر المحل بَطَل بعد استيراد ملف');
  assert.equal(db.verifyProfitPassword('file-pass-9').valid, false, 'سر الملف بيفتح الأرباح');
});

test('استيراد عادي (ملف بلا سر) ⇒ البيانات بتستورد والسر يفضل', () => {
  seed('shop-pass-9');
  const before = column();
  const res = db.importJson(fileWith({ profitPassword: '' }), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  db.resignDbSeal(db.initDatabase());
  assert.equal(res && res.success, true, 'الاستيراد فشل: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(column(), before, 'استيراد عادي غيّر السر');
  assert.equal(db.verifyProfitPassword('shop-pass-9').valid, true);
});

test('محل بلا سر + استيراد ملف فيه سر ⇒ يفضل بلا سر', () => {
  seed('');
  const res = db.importJson(fileWith({ profitPassword: 'file-pass-9' }), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  db.resignDbSeal(db.initDatabase());
  assert.equal(res && res.success, true, 'الاستيراد فشل: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(column(), '', 'الاستيراد عيّن سراً في محل ما عيّنش');
  assert.equal(db.verifyProfitPassword('file-pass-9').hasPassword, false, 'المحل بقى عليه سر من ملف');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
