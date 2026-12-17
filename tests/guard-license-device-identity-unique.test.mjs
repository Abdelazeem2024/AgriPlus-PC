/**
 * PC-004 (قرار المالك ١٥ ديسمبر): بصمة الجهاز غير فريدة ولا سرية — كود واحد يفتح أجهزة تانية.
 *
 * العيب المقيس: البصمة كانت `sha256(hostname|platform|arch|cpuModel|totalMem)`:
 *   (أ) **مش فريدة**: جهازين بنفس المواصفات والاسم (أو نفس صورة ويندوز) = نفس البصمة = كود واحد.
 *   (ب) **مش سرية**: أي حد يعرف مواصفات الجهاز يقدر يحسب البصمة ويولّد كود لنفسه.
 *
 * الإصلاح: هوية عشوائية ١٢٨ بت محفوظة مشفّرة بـDPAPI (`electron/deviceIdentity.cjs`)، والبصمة
 * = sha256(هوية). الحارس ده بيقيس النتيجة على **مسار التحقق الحقيقي** (`verifyLicenseCode` —
 * نفس الدالة اللي `license-validate` في `main.cjs` بينده عليها)، بأكواد موقّعة بمفتاح اختبار
 * (المفتاح الخاص الحقيقي مش في الشجرة؛ اللي بيتغيّر مرساة الثقة بس).
 *
 * أحمر على 79ff64ea25fe: مفيش هوية أصلاً، فجهازان على نفس العتاد = نفس البصمة، والكود بيفتح الاتنين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeTestSigner } from './helpers/item36-test-license-signer.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-pc004-'));

const signer = makeTestSigner(ROOT);          // نسخة license.cjs مرساة بمفتاح الاختبار
const lic = signer.mod;
let identityMod = null;
try { identityMod = require(path.join(ROOT, 'electron', 'deviceIdentity.cjs')); } catch { identityMod = null; }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// جهاز = مخزن هوية في مجلد مستقل. على البناء القديم مفيش هوية، فالدالة بترجع بصمة العتاد.
const configureDevice = (name, opts) => {
  if (typeof lic.configureDeviceIdentity !== 'function' || !identityMod) return { supported: false, id: lic.getMachineId() };
  lic.configureDeviceIdentity(identityMod.makeStore(path.join(work, name)), opts);
  return { supported: true, id: lic.getMachineId() };
};

const A = configureDevice('device-a');
const codeForA = signer.sign({ machineId: A.id, type: 'PERM' });
const B = configureDevice('device-b');
console.log('  جهاز أ:', A.id, '· جهاز ب:', B.id);
eq('١) جهازان على نفس العتاد ⇒ بصمتان مختلفتان (الهوية مش العتاد)', A.id !== B.id, true);
eq('٢) الهوية العشوائية موجودة ومربوطة بمخزن', A.supported, true);

// الكود اللي اتصدر لجهاز أ: بيعدّي على أ، وما بيعدّيش على ب
configureDevice('device-a');
const onA = lic.verifyLicenseCode(codeForA, A.id);
const onB = lic.verifyLicenseCode(codeForA, B.id);
console.log('  كود جهاز أ على أ:', JSON.stringify(onA), '· على ب:', JSON.stringify(onB));
eq('٣) كود جهاز أ بيعدّي على جهاز أ', onA.valid, true);
eq('٤) ونفس الكود **ما بيعدّيش** على جهاز ب', { valid: onB.valid, reason: onB.reason }, { valid: false, reason: 'code_other_device' });

// الضابط الموجب: تغيّرت الهوية (إعادة تثبيت/جهاز جديد) ⇒ كود جديد للهوية الجديدة يعدّي فوراً
const C = configureDevice('device-c');
const codeForC = signer.sign({ machineId: C.id, type: 'PERM' });
const onC = lic.verifyLicenseCode(codeForC, C.id);
console.log('  كود الهوية الجديدة على نفسها:', JSON.stringify(onC).slice(0, 160));
eq('٥) كود صادر للهوية الجديدة بيعدّي عليها', onC.valid, true);
eq('٦) وكود جهاز أ ما بيعدّيش عليها', lic.verifyLicenseCode(codeForA, C.id).valid, false);

// مسار الترحيل: تثبيت اتحمّل قبل الهوية ⇒ بنفضل على البصمة القديمة في التشغيل ده،
// والكود المدفوع القديم بيفضل شغّال (ما بنقفلش محل شغّال).
const legacyId = typeof lic.legacyMachineId === 'function' ? lic.legacyMachineId() : lic.getMachineId();
const D = configureDevice('device-d', { keepLegacy: true });
const legacyCode = signer.sign({ machineId: legacyId, type: 'PERM' });
const onD = lic.verifyLicenseCode(legacyCode, D.id);
console.log('  ترحيل: بصمة التشغيل =', D.id, '· الكود القديم:', JSON.stringify(onD).slice(0, 160));
eq('٧) الترحيل بيرجّع البصمة القديمة (صف مفعّل ما بيتقفلش)', D.id, legacyId);
eq('٨) والكود المدفوع القديم بيعدّي في التشغيل ده', onD.valid, true);
// وبعد ما الهوية تاخد مكانها (بلا keepLegacy) البصمة بتتغيّر — يعني الترحيل مؤقت مش دائم
const E = configureDevice('device-e');
eq('٩) بلا ترحيل البصمة بتبقى الهوية الجديدة', E.id !== legacyId, true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
