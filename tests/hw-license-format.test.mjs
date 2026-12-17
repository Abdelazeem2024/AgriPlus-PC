/**
 * بصمة العتاد ومصير الأكواد القديمة (قرار المالك، ١٦ ديسمبر ٢٠٢٦)
 * =================================================================
 * الهدف: عميل يعمل فورمات ⇒ يدخّل نفس كوده ويشتغل. الوسيلة: البصمة الأساسية بقت **بصمة عتاد**
 * من الفيرموير (SMBIOS UUID ← سيريال اللوحة ← سيريال القرص)، والتحقق بيمشي على كل بصمة
 * **محسوبة من الجهاز ده** (العتاد · هوية DPAPI القديمة · بصمة النظام القديمة).
 *
 * الحراس الإجبارية (قرار المالك):
 *   أ) كود على البصمة القديمة (هوية DPAPI) على نفس الجهاز ⇒ يتقبل ويشتغل.
 *   ب) كود على بصمة العتاد ⇒ يتقبل.
 *   ج) نفس الكود على جهاز ببصمة عتاد مختلفة ⇒ يترفض.
 *   د) العتاد مش مقروء ⇒ يرجع لهوية DPAPI، والكود القديم يفضل شغال.
 *   هـ) تغيير سيريال القرص لوحده (UUID موجود) ⇒ ما بيكسرش الترخيص.
 *   و) عميل جديد فرمت (السجل والهوية اتمسحوا) + نفس العتاد ⇒ نفس الكود يشتغل.
 *   ز) عميل قديم فرمت ⇒ كوده القديم يترفض **صريح** (هوية DPAPI مش موجودة ومش قابلة للحساب).
 *
 * التشغيل: node tests/hw-license-format.test.mjs
 */
import assert from 'node:assert/strict';
import { makeTestSigner } from './helpers/item36-test-license-signer.mjs';

const ROOT = process.cwd();
const signer = makeTestSigner(ROOT);
const L = signer.mod;
const hardwareId = await import(new URL('../electron/hardwareId.cjs', import.meta.url).pathname).then((m) => m.default || m);

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

const UUID_A = '4C4C4544-0037-3010-8048-CAC04F4D4632';
const UUID_B = '9E5A7C10-2233-4455-8899-AABBCCDDEEFF';

// مخزن هوية DPAPI مزيّف — بنمسحه عشان نمثّل الفورمات.
let identityText = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';
const store = { read: () => identityText, write: (v) => { identityText = String(v); } };
let hwRaw = { uuid: UUID_A, baseboard: 'PF0ABC12', disks: ['WD-WMC1T1234567'], cpu: '178BFBFF00A60F12' };

function mountDevice(raw) {
  hwRaw = raw;
  // إعادة التهيئة بتصفّر الهوية المخزَّنة في الذاكرة كمان — نفس اللي بيحصل في عملية جديدة.
  L.configureDeviceIdentity(store, { keepLegacy: false });
  L.configureHardwareIdentity(() => hwRaw);
}

mountDevice(hwRaw);

console.log('\n=== بصمة العتاد ===\n');

test('١) ترتيب المصادر: UUID صالح أولاً، والـplaceholder بينزل للتالي، وCPU مش بصمة', () => {
  const uuidFirst = hardwareId.pickHardwareId({ uuid: UUID_A, baseboard: 'PF0ABC12', disks: ['WD-1'], cpu: 'X' });
  assert.equal(uuidFirst.source, 'smbios-uuid', 'UUID صالح ما اتختارش أول');

  const placeholder = hardwareId.pickHardwareId({ uuid: 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', baseboard: 'PF0ABC12', disks: ['WD-1'] });
  assert.equal(placeholder.source, 'baseboard-serial', 'UUID placeholder ما نزّلش لسيريال اللوحة');
  assert.ok(placeholder.rejected.some((r) => r.source === 'smbios-uuid'), 'المصدر المرفوض مش مسجّل');

  const retailBoard = hardwareId.pickHardwareId({ uuid: '03000200-0400-0500-0006-000700080009', baseboard: 'To Be Filled By O.E.M.', disks: ['WD-1'] });
  assert.equal(retailBoard.source, 'disk-serial', 'placeholder اللوحة ما نزّلش للقرص');

  const cpuOnly = hardwareId.pickHardwareId({ uuid: '', baseboard: 'Default string', disks: [], cpu: '178BFBFF00A60F12' });
  assert.equal(cpuOnly.id, null, 'CPU ID اتحوّل لبصمة — كل جهاز بنفس المعالج هيبقى نفس الجهاز');
  assert.ok(cpuOnly.rejected.some((r) => r.source === 'cpu-id' && r.reason === 'model_not_unit_identifier'), 'سبب رفض CPU مش مسجّل');
});

test('٢) البصمة الأساسية = العتاد، مش هوية DPAPI', () => {
  const id = L.getMachineId();
  const expected = hardwareId.idFor('smbios-uuid', UUID_A);
  console.log('      البصمة: ' + id.slice(0, 12) + '… · المصدر: ' + L.machineIdCandidates()[0].source);
  assert.equal(id, expected, 'البصمة الأساسية مش بصمة العتاد');
  assert.notEqual(id, L.identityMachineId(), 'لسه بياخد هوية DPAPI');
});

test('٣) (أ) كود على البصمة القديمة (هوية DPAPI) على نفس الجهاز ⇒ يتقبل', () => {
  const oldCode = signer.sign({ machineId: L.identityMachineId() });
  const verdict = L.verifyLicenseCodeForDevice(oldCode);
  console.log('      طابق: ' + verdict.matchedSource + ' · أساسي؟ ' + (verdict.isPrimary ? 'أيوه' : 'لأ'));
  assert.equal(verdict.valid, true, 'الكود القديم اترفض على نفس الجهاز: ' + verdict.reason);
  assert.equal(verdict.matchedSource, 'identity', 'التحقق ما مشيش على هوية DPAPI');
  assert.equal(verdict.isPrimary, false, 'القياس مش بيقيس بصمة قديمة');
});

test('٤) (ب) كود على بصمة العتاد ⇒ يتقبل وهي البصمة الأساسية', () => {
  const hwCode = signer.sign({ machineId: L.getMachineId() });
  const verdict = L.verifyLicenseCodeForDevice(hwCode);
  assert.equal(verdict.valid, true, 'كود العتاد اترفض: ' + verdict.reason);
  assert.equal(verdict.matchedSource, 'smbios-uuid');
  assert.equal(verdict.isPrimary, true);
});

test('٥) (ج) نفس كود العتاد على جهاز ببصمة مختلفة ⇒ يترفض', () => {
  const hwCode = signer.sign({ machineId: hardwareId.idFor('smbios-uuid', UUID_A) });
  mountDevice({ uuid: UUID_B, baseboard: 'OTHERBOARD', disks: ['OTHER-DISK'], cpu: '178BFBFF00A60F12' });
  const verdict = L.verifyLicenseCodeForDevice(hwCode);
  console.log('      الحكم: ' + verdict.valid + ' · السبب: ' + verdict.reason);
  assert.equal(verdict.valid, false, 'كود جهاز اتقبل على جهاز تاني');
  assert.equal(verdict.reason, 'code_other_device', 'السبب مش مرفوض-لجهاز-تاني: ' + verdict.reason);
  mountDevice({ uuid: UUID_A, baseboard: 'PF0ABC12', disks: ['WD-WMC1T1234567'], cpu: '178BFBFF00A60F12' });
});

test('٦) (د) العتاد مش مقروء ⇒ يرجع لهوية DPAPI والكود القديم يفضل شغال', () => {
  const oldCode = signer.sign({ machineId: L.identityMachineId() });
  mountDevice({});
  assert.equal(L.getMachineId(), L.identityMachineId(), 'الـfallback مش هوية DPAPI');
  const verdict = L.verifyLicenseCodeForDevice(oldCode);
  assert.equal(verdict.valid, true, 'الكود القديم وقع لما العتاد مش مقروء: ' + verdict.reason);
  assert.equal(verdict.matchedSource, 'identity');
  mountDevice({ uuid: UUID_A, baseboard: 'PF0ABC12', disks: ['WD-WMC1T1234567'], cpu: '178BFBFF00A60F12' });
});

test('٧) (هـ) تغيير سيريال القرص لوحده ما بيكسرش الترخيص', () => {
  const hwCode = signer.sign({ machineId: hardwareId.idFor('smbios-uuid', UUID_A) });
  const before = L.getMachineId();
  mountDevice({ uuid: UUID_A, baseboard: 'PF0ABC12', disks: ['NEW-DISK-9999'], cpu: '178BFBFF00A60F12' });
  assert.equal(L.getMachineId(), before, 'تبديل القرص غيّر البصمة رغم وجود UUID');
  assert.equal(L.verifyLicenseCodeForDevice(hwCode).valid, true, 'الكود وقع بعد تبديل القرص');
});

test('٨) (و) عميل جديد فرمت: السجل والهوية اتمسحوا + نفس العتاد ⇒ نفس الكود يشتغل', () => {
  const hwCode = signer.sign({ machineId: hardwareId.idFor('smbios-uuid', UUID_A) });
  // محاكاة الفورمات: ملف الهوية اتمسح (ومعاه سجل الترخيص في الحياة الحقيقية).
  identityText = '';
  mountDevice({ uuid: UUID_A, baseboard: 'PF0ABC12', disks: ['WD-WMC1T1234567'], cpu: '178BFBFF00A60F12' });
  assert.notEqual(L.identityMachineId(), null, 'الهوية الجديدة ما اتولدتش');
  const verdict = L.verifyLicenseCodeForDevice(hwCode);
  console.log('      بعد الفورمات: valid=' + verdict.valid + ' · طابق: ' + (verdict.matchedSource || verdict.reason));
  assert.equal(verdict.valid, true, 'الكود ما اشتغلش بعد الفورمات: ' + verdict.reason);
  assert.equal(verdict.matchedSource, 'smbios-uuid', 'النجاح جه من غير بصمة العتاد');
});

test('٩) (ز) عميل قديم فرمت ⇒ كوده القديم يترفض صريحاً (هوية DPAPI مش موجودة)', () => {
  // عميل قديم: الهوية القديمة موجودة، كوده عليها.
  identityText = 'B1B2C3D4E5F60718293A4B5C6D7E8F90';
  mountDevice({ uuid: UUID_A, baseboard: 'PF0ABC12', disks: ['WD-WMC1T1234567'], cpu: '178BFBFF00A60F12' });
  const oldCode = signer.sign({ machineId: L.identityMachineId() });
  assert.equal(L.verifyLicenseCodeForDevice(oldCode).valid, true, 'الحالة الابتدائية غلط: الكود القديم مش شغال قبل الفورمات');

  identityText = ''; // الفورمات: الهوية القديمة راحت
  mountDevice({ uuid: UUID_A, baseboard: 'PF0ABC12', disks: ['WD-WMC1T1234567'], cpu: '178BFBFF00A60F12' });
  const verdict = L.verifyLicenseCodeForDevice(oldCode);
  console.log('      بعد الفورمات (عميل قديم): valid=' + verdict.valid + ' · السبب: ' + verdict.reason);
  assert.equal(verdict.valid, false, 'كود قديم اتحقق بعد مسح الهوية اللي اتصدر عليها');
  assert.equal(verdict.reason, 'code_other_device', 'الرفض مش مسمّى: ' + verdict.reason);
});

console.log('\nالنتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة');
process.exitCode = failed ? 1 : 0;
