/**
 * عيب مقاس على زيب التسليم fbe8714c0bb6: **تفعيل الترخيص بيقفل الحفظ في نفس الجلسة**.
 *
 * التكرار: قاعدة جديدة ⇒ حفظ `success:true` ⇒ `writeVerifiedLicenseRow` (نفس الدالة اللي
 * `electron/main.cjs:1014` بينده عليها وقت التفعيل) ⇒ الحفظ اللي بعده
 * `{success:false, externalModification:true}` «البيانات اتغيّرت من برّه البرنامج».
 * السبب: صف الترخيص كان بيتكتب بـSQL خام بلا `withSeal`، فالختم بيفضل على الملف القديم.
 *
 * التحكم الإيجابي: بلا تفعيل، تلات حفظ ورا بعض لازم ينجحوا كلهم — عشان الحارس ما يبقاش
 * «أخضر لأن الحفظ مقفول من حاجة تانية».
 */
import assert from 'node:assert/strict';
import { boot, sampleData } from './helpers/repro/_harness.mjs';

const b = boot();
const db = b.load('db.cjs');
db.initDatabase();

const save = (label) => {
  const payload = sampleData(1);
  payload.settings = { ...payload.settings, notesMarker: label };
  const res = db.saveAllData(payload, { replaceAll: true });
  return { label, success: !!(res && res.success === true), external: !!(res && res.externalModification), message: String((res && (res.error || res.message)) || '') };
};

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

// ── (١) التحكم الإيجابي: تلات حفظ ورا بعض بلا أي تفعيل
const c1 = save('control-1');
const c2 = save('control-2');
const c3 = save('control-3');
console.log('  تحكم (بلا تفعيل): ' + JSON.stringify([c1, c2, c3].map((x) => x.success)));
eq('١) تلات حفظ ورا بعض بلا تفعيل كلهم نجحوا', [c1.success, c2.success, c3.success], [true, true, true]);

// ── (٢) التفعيل بنفس دالة main.cjs:1014 ثم حفظ
const wrote = db.writeVerifiedLicenseRow({ valid: true, type: 'permanent', licenseCode: 'AGRI-TEST-CODE' }, 'machine-test-1', 'AGRI-TEST-CODE', null, null);
eq('٢) صف الترخيص اتكتب', wrote, true);
const afterActivation = save('after-activation');
console.log('  بعد التفعيل: ' + JSON.stringify(afterActivation));
eq('٣) الحفظ اللي بعد التفعيل نجح', afterActivation.success, true);
eq('٤) ومقالش «اتغيّرت من برّه»', afterActivation.external, false);
const again = save('after-activation-2');
eq('٥) وحفظ تاني بعده برضه نجح', again.success, true);

// ── (٣) والصف فعلاً مفعّل — الحارس مش بيقيس «الحفظ فتح» على حساب الترخيص
const row = db.initDatabase().prepare('SELECT activated, license_code FROM license WHERE id = 1').get();
eq('٦) صف الترخيص مفعّل بكوده', [Number(row && row.activated), String((row && row.license_code) || '')], [1, 'AGRI-TEST-CODE']);

console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
assert.equal(fail, 0, 'في فحوصات فاشلة');
process.exit(0);
