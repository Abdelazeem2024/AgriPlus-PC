/**
 * الترحيل: تثبيت مفعّل قبل الهوية العشوائية **يفضل على بصمة العتاد**.
 *
 * قرار المالك ١٥ ديسمبر (بعد قياس المشرف): التثبيت المُرحَّل ما بيتحوّلش لهوية عشوائية، لأن
 * الكود المدفوع نفسه شايل البصمة القديمة — التحويل كان هيقفل محل شغّال. الجديد بس هو اللي
 * بياخد هوية عشوائية. وملف الهوية في الحالة دي **ما بيتكتبش** (لو اتكتب، أول تشغيل تاني كان
 * هياخد البصمة الجديدة ويقفل الكود).
 *
 * الحارس بيقيس العقد اللي `main.cjs` بيعتمد عليه، من نفس دوال المنتج:
 *   keepLegacy ⇒ بصمة العتاد، وملف الهوية مش موجود، والكود القديم `code_valid`.
 *   تثبيت جديد (بلا keepLegacy) ⇒ هوية عشوائية بتتكتب، والبصمة تتغيّر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeTestSigner } from './helpers/item36-test-license-signer.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-legacy-'));

const signer = makeTestSigner(ROOT);
const lic = signer.mod;
let identityMod = null;
try { identityMod = require(path.join(ROOT, 'electron', 'deviceIdentity.cjs')); } catch { identityMod = null; }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

eq('٠) مخزن الهوية متاح في البناء ده', !!(identityMod && typeof lic.configureDeviceIdentity === 'function'), true);

// ── تثبيت مُرحَّل: صف مفعّل على بصمة العتاد القديمة ⇒ keepLegacy ──────────────────────────
const legacyStoreDir = path.join(work, 'legacy-device');
const legacyStore = identityMod.makeStore(legacyStoreDir);
const legacyId = lic.legacyMachineId();
const legacyCode = signer.sign({ machineId: legacyId, type: 'PERM' });
lic.configureDeviceIdentity(legacyStore, { keepLegacy: true });
const migratedId = lic.getMachineId();
const legacyVerify = lic.verifyLicenseCode(legacyCode, migratedId);
console.log('  تثبيت مُرحَّل: بصمة التشغيل =', migratedId, '· الكود:', legacyVerify.reason);
eq('١) البصمة فضلت بصمة العتاد القديمة', migratedId, legacyId);
eq('٢) وملف الهوية **ما اتكتبش**', fs.existsSync(legacyStore.file), false);
eq('٣) والكود المدفوع القديم `code_valid`', { valid: legacyVerify.valid, reason: legacyVerify.reason }, { valid: true, reason: 'code_valid' });
// تشغيل تاني بنفس الحالة: لسه مفيش هوية، فمافيش قفلة مفاجئة بعد إعادة التشغيل
lic.configureDeviceIdentity(identityMod.makeStore(legacyStoreDir), { keepLegacy: true });
eq('٤) إعادة التشغيل على نفس الحالة ما بتغيّرش البصمة', lic.getMachineId(), legacyId);
eq('٥) ولسه مفيش ملف هوية', fs.existsSync(legacyStore.file), false);

// ── الضابط الموجب: تثبيت جديد بلا صف ⇒ هوية عشوائية بتتكتب ─────────────────────────────
const freshStore = identityMod.makeStore(path.join(work, 'fresh-device'));
lic.configureDeviceIdentity(freshStore);
const freshId = lic.getMachineId();
const freshAgain = lic.getMachineId();
console.log('  تثبيت جديد: بصمة =', freshId);
eq('٦) التثبيت الجديد خد بصمة غير بصمة العتاد', freshId !== legacyId, true);
eq('٧) وملف الهوية اتكتب', fs.existsSync(freshStore.file), true);
eq('٨) والبصمة ثابتة على نفس الجهاز', freshAgain, freshId);
eq('٩) وكود البصمة القديمة ما بيعدّيش على التثبيت الجديد', lic.verifyLicenseCode(legacyCode, freshId).valid, false);
const freshCode = signer.sign({ machineId: freshId, type: 'PERM' });
eq('١٠) وكود جديد لبصمته بيعدّي', lic.verifyLicenseCode(freshCode, freshId).valid, true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
