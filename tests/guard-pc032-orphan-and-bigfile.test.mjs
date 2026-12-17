/**
 * PC-032 (قرار ١٤ ديسمبر): (أ) صف يتيم **ما يمنعش** النسخة الاحتياطية — يتكتب ويتسمّى في تحذير.
 * (ب) سقف حجم ملف الاستعادة مش ٥١٢ ميجا ثابت — بيتبع المساحة المتاحة على الجهاز.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot();
const db = b.load('db.cjs'); db.initDatabase();
const archive = b.load('backupArchive.cjs');
const lic = b.load('license.cjs');
const D = '2026-12-14';
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [], products: [], invoices: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], returns: [],
  collections: [{ id: 'col-orphan', customerId: 'ghost-customer', customerName: 'عميل محذوف', amount: 50, date: D, notes: '', createdAt: D }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
}, { internal: true, replaceAll: true, fullRestore: true });
const dest = path.join(b.userData, 'orphan.agpbackup');
let res = null;
try {
  res = await archive.createBackupArchive({ dbMod: db, licenseMod: lic, userDataDir: b.userData, appVersion: '1.7.40' }, { destFilePath: dest, password: '', uiPreferences: {}, backupConfig: null, isAuto: false, reason: 'manual' });
} catch (e) { res = { success: false, error: String(e && e.message) }; }
eq('١) الصف اليتيم ما منعش النسخة', !!(res && res.success), true);
eq('٢) وملف النسخة اتكتب', fs.existsSync(dest) && fs.statSync(dest).size > 0, true);
eq('٣) والصف اليتيم مسمّى في تحذير', ((res && res.warnings) || []).some(w => /علاقة مكسورة/.test(String(w)) && /col-orphan/.test(String(w))), true);
// (ب) سقف الحجم بيتبع المساحة المتاحة فعلاً (مساحة معلنة ٢٠ جيجا)
const big = path.join(b.tmp, 'big.agpbackup');
const fd = fs.openSync(big, 'w'); fs.ftruncateSync(fd, 513 * 1024 * 1024); fs.closeSync(fd);
process.env.AGRI_DISK_FREE_OVERRIDE = String(20 * 1024 * 1024 * 1024);
const check = archive.validateBackupInputFilePath(big);
eq('٤) ٥١٣ ميجا مع ٢٠ جيجا متاحة ⇒ بتعدّي', check.ok, true);
eq('٥) مش مرفوضة برسالة «٥١٢ ميجابايت»', /512/.test(String(check.error || '')), false);
// وملف أكبر من المساحة المتاحة ⇒ يترفض برسالة المساحة
const huge = path.join(b.tmp, 'huge.agpbackup');
const fd2 = fs.openSync(huge, 'w'); fs.ftruncateSync(fd2, 40 * 1024 * 1024 * 1024); fs.closeSync(fd2);
process.env.AGRI_DISK_FREE_OVERRIDE = String(20 * 1024 * 1024 * 1024);
const hugeCheck = archive.validateBackupInputFilePath(huge);
eq('٦) ملف ٤٠ جيجا مع ٢٠ جيجا متاحة ⇒ مرفوض', hugeCheck.ok, false);
eq('٧) والرسالة بتسمّي المساحة المتاحة', /المتاح على الجهاز/.test(String(hugeCheck.error || '')), true);
try { fs.unlinkSync(huge); } catch { /* ignore */ }
delete process.env.AGRI_DISK_FREE_OVERRIDE;
try { fs.unlinkSync(big); } catch { /* ignore */ }
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-032 guard: ${pass} passed, ${fail} failed`);
