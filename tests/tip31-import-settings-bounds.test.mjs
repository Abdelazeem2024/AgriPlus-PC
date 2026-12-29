// HA7A: الإعدادات المستوردة كانت بتتكتب كما هي — عملة بأي نص، تليفون بطول صفحة، وشعار أي نص.
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot, sampleData } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
import assert from 'node:assert/strict';

const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
db.saveAllData(sampleData(2));

const data = sampleData(2);
data.settings = {
  name: 'ن'.repeat(300),
  phone: '0'.repeat(200),
  address: 'ع'.repeat(900),
  currency: 'ع'.repeat(40),
  logo: 'javascript:alert(1)'
};
const res = db.importJson(JSON.stringify(data), { replaceAll: true, fullRestore: true }, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
assert.equal(res.success, true, 'الاستيراد اترفض: ' + (res.error || ''));

const saved = db.loadAllData().settings;
assert.ok(String(saved.name).length <= 120, 'اسم المحل لسه أطول من ١٢٠: ' + String(saved.name).length);
assert.ok(String(saved.phone).length <= 40, 'التليفون لسه أطول من ٤٠: ' + String(saved.phone).length);
assert.ok(String(saved.address).length <= 300, 'العنوان لسه أطول من ٣٠٠: ' + String(saved.address).length);
assert.ok(String(saved.currency).length <= 12, 'العملة لسه أطول من ١٢: ' + String(saved.currency).length);
assert.ok(!saved.logo, 'شعار مش صورة اتقبل: ' + saved.logo);

// الشعار الصورة المقروءة بيفضل (الحارس ما بيمنعش الشغل الطبيعي).
const okData = sampleData(2);
const png = 'data:image/png;base64,' + 'A'.repeat(200);
okData.settings = { ...okData.settings, logo: png, currency: 'ر.س' };
const res2 = db.importJson(JSON.stringify(okData), { replaceAll: true, fullRestore: true }, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
assert.equal(res2.success, true, 'استيراد عادي اترفض');
const saved2 = db.loadAllData().settings;
assert.equal(saved2.logo, png, 'شعار صورة مقروءة اتشال');
assert.equal(saved2.currency, 'ر.س', 'العملة المقروءة اتغيّرت');

console.log('\nالنتيجة: نجح (7 فحوص)');
