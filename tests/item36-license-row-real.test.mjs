/**
 * بند 36 (د + G1) — على better-sqlite3 الحقيقي. بيتشغّل بنفس نواة Electron (ABI واحد):
 *   ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/item36-license-row-real.test.mjs
 * ما بيقيسش: الواجهة، ولا Windows.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const integrity = require('../electron/integrity.cjs');
const { expiryStatusFrom } = require('../electron/licenseState.cjs');
const NOW = Date.parse('2026-12-10T12:00:00Z');
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '\n     ', e && e.message ? e.message : e); failed++; } }
const WATCHED = integrity.WATCHED_FILES;
function shop(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `agri-i36-${tag}-`));
  for (const f of WATCHED) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), `// ${f}\n`, 'utf8');
  }
  return { dir, manifestPath: path.join(dir, 'integrity-manifest.json'), statePath: path.join(dir, 'userData', 'integrity-state.json') };
}
const o = (s, extra = {}) => ({ dir: s.dir, manifestPath: s.manifestPath, statePath: s.statePath, watchedFiles: WATCHED, retryDelayMs: 1, ...extra });

function basePayload(overrides = {}) {
  const OLD = '2026-11-02T09:15:00.000Z';
  const base = {
    customers: [{ id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    representatives: [],
    products: [{ id: 'p1', name: 'مبيد تجريبي', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD }],
    invoices: [{
      id: 'i1', number: 'INV-261102-0001', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
      subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD
    }],
    collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 100, invoiceId: 'i1', date: '2026-11-02', notes: '', createdAt: OLD }],
    returns: [],
    stockReceipts: [],
    representativeReturns: [],
    payments: [],
    stockMovements: [{ id: 'sm1', productId: 'p1', productName: 'مبيد تجريبي', type: 'out', quantity: 2, reference: 'INV-261102-0001', date: '2026-11-02', notes: 'بيع' }],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 8, unitCost: 100, receiptId: 'r1', date: '2026-11-01', seq: 1, createdAt: OLD }],
    openingInventoryDocs: [],
    openingInventoryAdjustments: [],
    settings: { name: 'محل المبيدات', phone: '0100', address: 'القاهرة', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [{ id: 'a1', action: 'create', entity: 'invoice', entityId: 'i1', details: 'INV-261102-0001 | الصافي: 300', timestamp: OLD }],
    trialStart: OLD
  };
  return { ...base, ...overrides };
}


console.log('\nد) صف الترخيص ما يتغيّرش بفشل السلامة (قاعدة حقيقية better-sqlite3)');
function loadRealDb() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i36-db-')); const userData = path.join(work, 'userData'); fs.mkdirSync(userData, { recursive: true });
  const stub = { app: { getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => process.cwd() }, ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {} };
  const orig = Module._load; Module._load = function (req) { if (req === 'electron') return stub; return orig.apply(this, arguments); };
  try { return { db: require(path.join(process.cwd(), 'electron', 'db.cjs')), userData }; } finally { Module._load = orig; }
}
const { db, userData } = loadRealDb();
test('د1) فشل السلامة + حفظ: الصف (activated/type/expires/activated_at/code) زي ما هو. G1: readStoredLicense على صف حقيقي', () => {
  db.initDatabase();
  const raw = db.initDatabase();
  raw.prepare("UPDATE license SET activated=1, type='permanent', expires_at=NULL, activated_at='2026-01-05T08:00:00.000Z', license_code='AP-REAL-CODE', machine_id='m-1' WHERE id=1").run();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فالحفظ اللي بعده بيترفض «اتغيّرت من
  // برّه» قبل ما يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
  const stored = db.readStoredLicense();
  assert.equal(stored.activated, true); assert.equal(stored.type, 'permanent'); assert.equal(stored.activatedAt, '2026-01-05T08:00:00.000Z');
  assert.equal(expiryStatusFrom(stored, NOW).status, 'valid', 'G1: صف permanent مفعَّل حقيقي');
  // فشل سلامة حقيقي: ملف مراقب اتغيّر والبيان زي ما هو
  const s = shop('d1'); integrity.generateManifest(o(s)); fs.writeFileSync(path.join(s.dir, 'main.cjs'), '// changed\n');
  integrity.configure({ dir: s.dir, manifestPath: s.manifestPath, watchedFiles: WATCHED, retryDelayMs: 1 });
  assert.equal(integrity.checkIntegrity().ok, false, 'فشل السلامة ما اتجهّزش');
  db.saveAllData(basePayload({ license: { activated: true, type: 'permanent', machineId: 'x', licenseCode: 'AP-OTHER-CODE', activatedAt: '2026-01-05T08:00:00.000Z' } }), { replaceAll: false });
  const after = db.readStoredLicense();
  assert.equal(after.activated, true, 'activated اتغيّر بفشل السلامة');
  assert.equal(after.type, 'permanent', 'type اتغيّر: ' + after.type);
  assert.equal(after.activatedAt, '2026-01-05T08:00:00.000Z', 'activated_at ضاع');
  assert.equal(after.licenseCode, 'AP-REAL-CODE', 'الكود اتغيّر');
});
test('د2) ضابط (بعد حكم 19:41): السلامة سليمة + كود مرفوض = الصف ما بيتغيّرش خالص (كان بيكتب activated 0 وtrial)', () => {
  const s = shop('d2'); integrity.generateManifest(o(s));
  integrity.configure({ dir: s.dir, manifestPath: s.manifestPath, watchedFiles: WATCHED, retryDelayMs: 1 });
  assert.equal(integrity.checkIntegrity().ok, true);
  const before = db.readStoredLicense();
  assert.equal(before.activated, true, 'ضابط د1 ما سابش صف مفعَّل');
  db.saveAllData(basePayload({ license: { activated: true, type: 'permanent', machineId: 'x', licenseCode: 'NOT-A-REAL-CODE' } }), { replaceAll: false });
  const after = db.readStoredLicense();
  assert.deepEqual(after, before, 'الرفض كتب على الصف');
});

test('د3) منتهٍ مدفوع + حفظ عادي = يفضل expired بنفس التواريخ (القارئ D، A على قاعدة حقيقية)', () => {
  const raw = db.initDatabase();
  raw.prepare("UPDATE license SET activated=1, type='yearly', expires_at='2024-01-01T00:00:00.000Z', activated_at='2023-01-01T00:00:00.000Z', license_code='AP-OLD-PAID', machine_id='m-1' WHERE id=1").run();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فالحفظ اللي بعده بيترفض «اتغيّرت من
  // برّه» قبل ما يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
  const before = db.readStoredLicense();
  assert.equal(expiryStatusFrom(before, NOW).status, 'expired');
  const data = db.loadAllData();
  db.saveAllData(data, { replaceAll: false });
  const after = db.readStoredLicense();
  assert.deepEqual(after, before, 'الحفظ العادي غيّر الصف');
  const st = expiryStatusFrom(after, NOW);
  assert.equal(st.status, 'expired', 'بعد الحفظ بقى ' + st.status + ' ' + (st.reason || ''));
});

test('و) قياس: exportJson الكامل يحمل licenseCode والمنقّح يشيله (حكم المالك: الكامل كل حرف)', () => {
  // الكامل حرفيًا كل شيء بما فيه كود التفعيل؛ المنقّح خيار مشاركة منفصل الاسم يشيله.
  const raw = db.initDatabase();
  raw.prepare("UPDATE license SET license_code='AP-EXPORT-CHECK' WHERE id=1").run();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فالحفظ اللي بعده بيترفض «اتغيّرت من
  // برّه» قبل ما يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
  const exported = JSON.parse(db.exportJson());
  assert.ok(exported.license, 'صف الترخيص اختفى بالكامل من التصدير');
  assert.equal(exported.license.licenseCode, 'AP-EXPORT-CHECK', 'التصدير الكامل ناقص كود الترخيص: ' + JSON.stringify(exported.license));
  const sanitized = JSON.parse(db.exportJson({ mode: 'sanitized' }));
  assert.equal(sanitized.license.licenseCode, undefined, 'المنقّح لسه بيحمل licenseCode');
});
console.log('\nو) بوابة كتابة صف الترخيص = الكود اتحقق وبس (حكم 19:41)');
// ملاحظة قياس: التحقق هنا مبدَّل بـstub لأن مفتاح التوقيع الخاص مش في الشجرة (ولا لازم يكون).
// القياس بمفتاح حقيقي محلي غير مُودَع اتعمل مرة واتقال في التقرير؛ اللي بيتثبت هنا هو البوابة والصف.
const licenseMod = require('../electron/license.cjs');
const realIsStoredValid = licenseMod.isStoredLicenseValid;
const realVerifyForDevice = licenseMod.verifyLicenseCodeForDevice;
const withValidCode = (fn) => {
  licenseMod.isStoredLicenseValid = () => ({ valid: true, type: 'permanent', message: 'stub' });
  if (realVerifyForDevice) licenseMod.verifyLicenseCodeForDevice = () => ({ valid: true, type: 'permanent', message: 'stub' });
  try { return fn(); } finally { licenseMod.isStoredLicenseValid = realIsStoredValid; if (realVerifyForDevice) licenseMod.verifyLicenseCodeForDevice = realVerifyForDevice; }
};
const clearRow = () => {
  db.initDatabase().prepare("UPDATE license SET activated=0, type='trial', machine_id='', expires_at=NULL, activated_at=NULL, license_code='' WHERE id=1").run();
  // تعديل مباشر بيسيب ختم القاعدة قديماً، والحفظ اللي بعده بيترفض «اتغيّرت من برّه» قبل ما
  // يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
};

test('و-1) بيان مقفول/متدهور + كود صحيح → الصف بيتكتب والتفعيل بيفضل بعد إعادة القراءة', () => {
  const s = shop('w1'); integrity.generateManifest(o(s));
  const locked = path.join(s.dir, 'locked.json'); fs.writeFileSync(locked, '{ "license.cjs": ', 'utf8');
  let r; for (let k = 0; k < 3; k++) r = integrity.checkIntegrity(o(s, { manifestPath: locked, boot: true }));
  assert.equal(r.escalated, true, 'البيان المقفول ما وصلش حالة مسمّاة');
  integrity.configure({ dir: s.dir, manifestPath: locked, watchedFiles: WATCHED, retryDelayMs: 1, boot: false });
  clearRow();
  assert.equal(db.readStoredLicense().activated, false);
  withValidCode(() => {
    const data = db.loadAllData();
    data.license = { ...data.license, licenseCode: 'AP-STUB-CODE' };
    db.saveAllData(data, { replaceAll: false });
  });
  const after = db.readStoredLicense();
  assert.equal(after.activated, true, 'التفعيل اتمسح بسبب بوابة السلامة');
  assert.equal(after.type, 'permanent');
  const view = db.loadAllData().license;
  assert.equal(view.activated, true);
  assert.equal(view.state, 'unknown');
  assert.equal(view.canWrite, true);
});

test('و-2) تعديل ملفات + كود صحيح → الصف بيتكتب (الدفع مسجّل) والحالة tampered', () => {
  const s = shop('w2'); integrity.generateManifest(o(s));
  fs.writeFileSync(path.join(s.dir, 'main.cjs'), '// changed\n', 'utf8');
  integrity.configure({ dir: s.dir, manifestPath: s.manifestPath, watchedFiles: WATCHED, retryDelayMs: 1, boot: false });
  assert.equal(integrity.checkIntegrity().ok, false);
  clearRow();
  withValidCode(() => {
    const data = db.loadAllData();
    data.license = { ...data.license, licenseCode: 'AP-STUB-CODE' };
    db.saveAllData(data, { replaceAll: false });
  });
  assert.equal(db.readStoredLicense().activated, true, 'الدفع ما اتسجلش لأن السلامة فاشلة');
  const view = db.loadAllData().license;
  assert.equal(view.state, 'tampered');
  assert.equal(view.canWrite, false, 'حالة التلاعب لازم تقرأ فقط');
});

test('و-3) صف مش بيتكتب → writeVerifiedLicenseRow ترجع false (مسار الفشل مقيس)', () => {
  const raw = db.initDatabase();
  clearRow();
  raw.prepare('ALTER TABLE license RENAME TO license_broken').run();
  let ok;
  try { ok = db.writeVerifiedLicenseRow({ valid: true, type: 'permanent' }, 'M', 'AP-STUB-CODE', null); }
  finally { raw.prepare('ALTER TABLE license_broken RENAME TO license').run(); }
  assert.equal(ok, false, 'فشل الكتابة اتقرأ كنجاح');
  assert.equal(db.readStoredLicense().activated, false);
});

test('و-4) محل مدفوع yearly + تعديل ملفات → العرض yearly/tampered، مش trial ولا «انتهت التجربة»', () => {
  const s = shop('w4'); integrity.generateManifest(o(s));
  fs.writeFileSync(path.join(s.dir, 'main.cjs'), '// changed\n', 'utf8');
  integrity.configure({ dir: s.dir, manifestPath: s.manifestPath, watchedFiles: WATCHED, retryDelayMs: 1, boot: false });
  const raw = db.initDatabase();
  raw.prepare("UPDATE license SET activated=1, type='yearly', machine_id='m-1', expires_at='2027-06-01T00:00:00.000Z', activated_at='2026-06-01T00:00:00.000Z', license_code='AP-PAID-Y' WHERE id=1").run();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فالحفظ اللي بعده بيترفض «اتغيّرت من
  // برّه» قبل ما يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
  const view = db.loadAllData().license;
  assert.equal(view.type, 'yearly', 'العرض رجع trial: ' + view.type);
  assert.equal(view.activated, true);
  assert.equal(view.expiresAt, '2027-06-01T00:00:00.000Z');
  assert.equal(view.state, 'tampered');
  assert.equal(view.canWrite, false);
  assert.equal(/"type":"trial"/.test(JSON.stringify(view)), false, 'العرض فيه trial');
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  // حكم 21:00: tampered قراءة فقط وتصدير، ممنوع القفل الكامل — أي تحديث بيستبدل ملف بلا تجديد البيان
  // بيطلّع tampered على محل دافع. القفل الكامل لـexpired وneeds_reactivation بعد المهلة بس.
  assert.ok(/licenseBlocksWork = licenseState === 'expired'/.test(appSrc), 'شرط القفل اتغيّر');
  // الشريط: ثابت، بيبان لـtampered على كل شاشة (جوه LicenseGate قبل children).
  // تعديل معلن (حكم المالك 22:24، بعد تنفيذ البند 27): كان الشرط «الشريط ما يقولش قراءة فقط»،
  // لأن البرنامج وقتها كان بيقولها وهو بيكتب — الكلمة كانت كذبة. دلوقتي الحفظ بيترفض فعلاً،
  // فالشرط اتقلب لمطلب: الشريط لازم يقول إن الحفظ متوقف، ويسمّي إن البيانات سليمة وإن التصدير شغال.
  assert.ok(/فشل فحص سلامة ملفات البرنامج\. بياناتك سليمة ومقروءة/.test(appSrc), 'الشريط ما بيقولش إن البيانات سليمة');
  assert.ok(/الحفظ والتعديل متوقفين/.test(appSrc), 'الشريط ما بيقولش إن الحفظ متوقف');
  assert.ok(/التصدير والنسخة الاحتياطية شغالين من شاشة الإعدادات/.test(appSrc), 'الشريط ما بيسمّيش طريق التصدير');
  // الشريط في مسار التخطيط: أول عنصر في عمود، والمحتوى تحته في flex-1 (مفيش عنصر ثابت بيغطي المحتوى)
  assert.ok(/\{integrityBanner\}\s*<div className="flex-1 min-h-0">\{children\}<\/div>/.test(appSrc), 'الشريط مش في مسار التخطيط');
  assert.equal(/className="fixed top-0 inset-x-0 z-\[60\]/.test(appSrc), false, 'الشريط لسه ثابت فوق المحتوى');
  // tampered ما بيعفيهاش من انتهاء التجربة
  assert.equal(/trialDaysLeft <= 0 && licenseState !== 'tampered'/.test(appSrc), false, 'tampered بيعفي من انتهاء التجربة');
  const banner = appSrc.slice(appSrc.indexOf('integrityBanner ='), appSrc.indexOf('integrityBanner =') + 700);
  // «قراءة فقط» كصيغة قفل ممنوعة لسه: المطلوب «الحفظ والتعديل متوقفين» + طريق التصدير.
  assert.equal(/قراءة فقط/.test(banner), false, 'الشريط رجع لصيغة «قراءة فقط»');
  assert.equal(/licenseState === 'tampered'\s*\n?\s*\|\|/.test(appSrc), false, 'tampered لسه بيدخل القفل الكامل');
  assert.equal(/البرنامج معدَّل — قراءة فقط/.test(appSrc), false, 'الشريط بيقول «قراءة فقط» قبل البند 27');
});

test('و-5) activatedAt ما بيتختلقش: بلا تاريخ يفضل فاضي، وبصراحة بيتكتب', () => {
  const s = shop('w5'); integrity.generateManifest(o(s));
  integrity.configure({ dir: s.dir, manifestPath: s.manifestPath, watchedFiles: WATCHED, retryDelayMs: 1, boot: false });
  clearRow();
  withValidCode(() => {
    const data = db.loadAllData();
    data.license = { ...data.license, licenseCode: 'AP-STUB-CODE' };
    db.saveAllData(data, { replaceAll: false });
  });
  // تعديل مقصود ١٢/١٢ (مراجعة عدائية): التوقّع القديم (`activatedAt === null`) كان **يثبّت عيباً**.
  // مسار حفظ الواجهة كان بيسيب تاريخ التفعيل فاضياً على صف سنوي انتهاؤه بيتحسب صح — والصف «بلا
  // تاريخ» بيخسر في تعادل دمج النسخ قدام صف بنفس التاريخ. الصف اللي بيتفعّل لازم يتختم بلحظة
  // الحفظ، والحفظ التاني بنفس الكود ما يعيدش الختم.
  const stampedAt = db.readStoredLicense().activatedAt;
  assert.ok(stampedAt, 'تاريخ التفعيل سايب فاضي على مسار الحفظ');
  assert.ok(Math.abs(Date.parse(stampedAt) - Date.now()) < 60 * 1000, 'تاريخ التفعيل مش لحظة الحفظ: ' + stampedAt);
  withValidCode(() => {
    const data = db.loadAllData();
    data.license = { ...data.license, licenseCode: 'AP-STUB-CODE', activatedAt: '2026-01-05T08:00:00.000Z' };
    db.saveAllData(data, { replaceAll: false });
  });
  // الحفظ التاني بنفس الكود ما بيعيدش الختم: الختم الأول هو اللي بيفضل.
  assert.equal(db.readStoredLicense().activatedAt, stampedAt, 'الختم اتغيّر في حفظ تاني بنفس الكود');
});

test('و-7) مسار القراءة بيقرا الحكم مش بيحسبه: كود تالف → unknown/code_unverified، وكود متحقق → valid', () => {
  const s = shop('w7'); integrity.generateManifest(o(s));
  integrity.configure({ dir: s.dir, manifestPath: s.manifestPath, watchedFiles: WATCHED, retryDelayMs: 1, boot: false });
  const raw = db.initDatabase();
  raw.prepare("UPDATE license SET activated=1, type='yearly', machine_id='m-1', expires_at='2027-06-01T00:00:00.000Z', activated_at='2026-06-01T00:00:00.000Z', license_code='AP-NOT-A-REAL-CODE' WHERE id=1").run();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فالحفظ اللي بعده بيترفض «اتغيّرت من
  // برّه» قبل ما يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
  const bad = db.loadAllData().license;
  assert.equal(bad.state, 'unknown', 'كود تالف طلع ' + bad.state);
  assert.equal(bad.codeStatus, 'rejected', bad.codeStatus);
  assert.ok((bad.stateReasons || []).includes('code_unverified'), JSON.stringify(bad.stateReasons));
  assert.equal(bad.type, 'yearly', 'العرض رجع trial: ' + bad.type);
  assert.equal(bad.expiresAt, '2027-06-01T00:00:00.000Z');
  assert.equal(bad.canWrite, true);
  assert.equal(/"type":"trial"/.test(JSON.stringify(bad)), false, 'العرض فيه trial');
  // بلا كود خالص: code_missing، مش trial
  raw.prepare("UPDATE license SET license_code='' WHERE id=1").run();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فالحفظ اللي بعده بيترفض «اتغيّرت من
  // برّه» قبل ما يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
  const none = db.loadAllData().license;
  assert.equal(none.state, 'unknown');
  assert.ok((none.stateReasons || []).includes('code_missing'), JSON.stringify(none.stateReasons));
  assert.equal(none.codeStatus, 'absent');
  // كود متحقق (stub): valid والكتابة مسموحة
  raw.prepare("UPDATE license SET license_code='AP-STUB-CODE' WHERE id=1").run();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فالحفظ اللي بعده بيترفض «اتغيّرت من
  // برّه» قبل ما يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
  withValidCode(() => {
    const good = db.loadAllData().license;
    assert.equal(good.state, 'valid', 'كود متحقق طلع ' + good.state + ' / ' + JSON.stringify(good.stateReasons));
    assert.equal(good.codeStatus, 'verified');
    assert.equal(good.canWrite, true);
  });
});

test('و-6) حفظ بكود متحقق ومن غير تاريخ في الحمولة ما بيمسحش activated_at المخزَّن', () => {
  const s = shop('w6'); integrity.generateManifest(o(s));
  integrity.configure({ dir: s.dir, manifestPath: s.manifestPath, watchedFiles: WATCHED, retryDelayMs: 1, boot: false });
  const raw = db.initDatabase();
  raw.prepare("UPDATE license SET activated=1, type='permanent', machine_id='m-1', expires_at=NULL, activated_at='2026-01-05T08:00:00.000Z', license_code='AP-KEEP' WHERE id=1").run();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فالحفظ اللي بعده بيترفض «اتغيّرت من
  // برّه» قبل ما يقيس بوابة السلامة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
  db.resignDbSeal();
  withValidCode(() => {
    const data = db.loadAllData();
    data.license = { ...data.license, licenseCode: 'AP-STUB-CODE', activatedAt: undefined };
    db.saveAllData(data, { replaceAll: false });
  });
  assert.equal(db.readStoredLicense().activatedAt, '2026-01-05T08:00:00.000Z', 'التاريخ المخزَّن اتمسح بالحفظ');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed ? 1 : 0);
