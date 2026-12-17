/**
 * PC-005 (قرار المالك ١٥ ديسمبر): «إعادة ربط دائمة بجهاز آخر عبر بصمة المعالج».
 *
 * العيب المقيس: `deviceNameChangeVerdict` (اللي `license-validate` في `main.cjs` بينده عليها)
 * كان بيمنح `needs_reactivation` بمهلة ١٤ يوم لما **بصمة العتاد** تتطابق. وبصمة العتاد
 * = platform|arch|cpuModel — أي جهازين بنفس المعالج ونفس نظام التشغيل بيتطابقوا، فأي سجل ترخيص
 * منسوخ على جهاز تاني بنفس الموديل كان بياخد مهلة ١٤ يوم بلا كود. العتاد كان **إثبات ملكية**.
 *
 * الإصلاح: العتاد بقى إشارة مساعدة مش إثبات — مفيش منح اعتماداً على تطابق البصمة. والحالة اللي
 * M-41 عالجها (تغيير اسم الجهاز) ما بقتش تُنتج `code_other_device` أصلاً، لأن اسم الجهاز مش
 * داخل بصمة الجهاز بعد PC-004.
 *
 * أحمر على 79ff64ea25fe: العتاد المتطابق كان بيمنح needs_reactivation، والاسم كان جزء من البصمة.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const lic = require(path.join(ROOT, 'electron', 'license.cjs'));
const LS = require(path.join(ROOT, 'electron', 'licenseState.cjs'));
let identityMod = null;
try { identityMod = require(path.join(ROOT, 'electron', 'deviceIdentity.cjs')); } catch { identityMod = null; }

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-pc005-'));

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const realHostname = os.hostname;
const withHostname = (name, fn) => { os.hostname = () => name; try { return fn(); } finally { os.hostname = realHostname; } };

const hw = lic.getHardwareFingerprint();

// ١) العتاد المتطابق ما بيمنحش أي حاجة: الكود «لجهاز تاني» يفضل مرفوض حتى لو العتاد زي ما هو
const verdict = LS.deviceNameChangeVerdict({
  verification: { valid: false, reason: 'code_other_device' },
  storedHwFingerprint: hw,
  currentHwFingerprint: hw
});
console.log('  حكم تغيير الاسم مع عتاد متطابق:', JSON.stringify(verdict));
eq('١) تطابق العتاد ما بيمنحش مهلة تفعيل', verdict.applied, false);
eq('٢) والسبب بيقول إن العتاد مش إثبات', verdict.reason, 'hardware_is_not_proof');

// ٢) ونفس الحكم لما العتاد يختلف — مفيش فرق: العتاد مش داخل القرار أصلاً
const verdictHwDiffers = LS.deviceNameChangeVerdict({
  verification: { valid: false, reason: 'code_other_device' },
  storedHwFingerprint: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  currentHwFingerprint: hw
});
eq('٣) اختلاف العتاد ما بيغيّرش الحكم (العتاد مش داخل القرار)', verdictHwDiffers.applied, false);

// ٣) الحالة اللي M-41 عالجها: اسم الجهاز اتغيّر ⇒ بصمة الجهاز **ما بتتغيّرش**، فمفيش رفض من أساسه
const idWithStore = () => {
  if (typeof lic.configureDeviceIdentity === 'function' && identityMod) {
    lic.configureDeviceIdentity(identityMod.makeStore(path.join(work, 'dev')));
  }
  return withHostname('SHOP-PC', () => lic.getMachineId());
};
const id1 = idWithStore();
const id2 = withHostname('SHOP-PC-2', () => lic.getMachineId());
console.log('  بصمة الجهاز مع اسمين مختلفين:', id1, id2);
eq('٤) تغيير اسم الجهاز ما بيغيّرش بصمة الجهاز', id1, id2);

// ٤) والكود الصالح لسه صالح (الحالة العادية) — الحارس مش بيقفل الترخيص السليم
const stillValid = LS.deviceNameChangeVerdict({ verification: { valid: true, reason: 'code_valid' }, storedHwFingerprint: hw, currentHwFingerprint: hw });
eq('٥) الكود الصالح ما بيتلمسش', { applied: stillValid.applied, reason: stillValid.reason }, { applied: false, reason: 'already_valid' });

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
