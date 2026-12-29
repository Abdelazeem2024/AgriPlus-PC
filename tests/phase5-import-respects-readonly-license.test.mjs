/**
 * الاستيراد بيحترم «قراءة فقط» — الترخيص المنتهي ما بيستوردش.
 * ==========================================================
 * تدقيق عدائي (١١ ديسمبر): `importJson` بينده `saveAllData(..., internal:true)` والحارس بيتخطّى
 * لما internal=true. فعميل ترخيصه انتهى كان يصدّر، يعدّل الـJSON، ويستورد — والبيانات بتتكتب.
 * «قراءة فقط» مش قراءة فقط.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'ro-import' });
db.initDatabase();
db.saveAllData(basePayload(), { replaceAll: true });
const raw = db.initDatabase();
// ترخيص منتهٍ: صف تجربة بدأ من ٩٠ يوم ⇒ الحالة expired و canWrite=false (مفيش كود مزيّف هنا).
raw.prepare("UPDATE license SET activated=0, type='trial', machine_id='', expires_at=NULL, activated_at=NULL, license_code='' WHERE id=1").run();
raw.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(new Date(Date.now() - 90 * 864e5).toISOString());

const payload = { ...basePayload(), settings: { ...(basePayload().settings || {}), name: 'اسم مستورد' } };

console.log('\n=== استيراد بترخيص منتهٍ ===\n');

test('٠) البوابة فعلاً مقفولة (ضابط: الحالة من المنتج نفسه)', () => {
  const gate = db.licenseGate();
  assert.equal(gate.locked, true, 'البوابة مفتوحة والترخيص المفروض منتهي: ' + JSON.stringify(gate));
});

const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });

test('١) الاستيراد مرفوض برسالة بتقول السبب', () => {
  assert.equal(res.success, false, 'الاستيراد نجح والترخيص منتهي: ' + JSON.stringify(res).slice(0, 200));
  assert.match(String(res.message || res.error || ''), /الترخيص مقفول/, 'الرسالة مش بتقول السبب: ' + (res.message || res.error));
});

test('٢) والإعدادات ما اتغيّرتش (مفيش كتابة)', () => {
  const row = db.initDatabase().prepare('SELECT name FROM settings WHERE id = 1').get();
  assert.notEqual(String(row && row.name), 'اسم مستورد', 'اسم المحل اتكتب رغم قفل الترخيص');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
