/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 *  ١) أقسام علوية مستقبلية (كائن + قائمة كيانات) وإضافات ترخيص/واجهة
 *     تنجو حرفيًا استيرادًا قديمًا وإغلاقًا وإعادة فتح وحفظًا عاديًا
 *     وتصديرًا كاملًا وإعادة استيراد، بتحذير مسمّى أنها لم تُطبَّق.
 *     أرقام يدوية: رصيد عميل ٤٠+٧٧٧−٥٠٠−٧٧=٢٤٠، مندوب ٩٠+٦٤٠−٤٠٠=٣٣٠،
 *     ربح ٧٧٧−٣×١١١−٤٤=٤٠٠، مخزون وطبقة ٥.
 *  ٢) منقّح لا يسرّب صنف الأسماء السرية المستقبلية كله
 *     (recovery/encryption/pin/otp/seedPhrase/bearer/api…) أينما ظهر،
 *     والبريء الشبيه (author/seedVariety/pinLocation) ينجو.
 *  ٣) نسخ مجدول: مزامنة واجهة ناجحة+طابور فارغ شرط؛ غيابها/فشلها/
 *     عدم فراغها = لا ملف ولا ✓ وحالة «قديمة» مسمّاة بتاريخ آخر نجاح؛
 *     الوضع الآمن استثناء صريح مصدره قاعدة البيانات ويُسمّى في النجاح.
 * ضوابط سلبية: نمط السرية القديم يسرّب ٦/٧، وباب يدوي بلا شرط مزامنة
 * يأخذ نسخة حيث المجدول يرفض — فيثبت أن الحارس يمسك العيبين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const OLD = '2026-11-02T09:15:00.000Z';
const SECRETS = ['REC-SECRET-9', 'ENC-SECRET-9', 'PIN-SECRET-9', 'OTP-SECRET-9',
  'SEED-SECRET-9', 'BEARER-SECRET-9', 'API-SECRET-9', 'SET-REC-9'];

const { db, work, userData } = loadDbModule({ tag: 'unknown-secret-sched' });
function payload() {
  const p = basePayload();
  p.customers = [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '',
    status: 'active', openingBalance: 40, createdAt: OLD, updatedAt: OLD,
    recoveryCode: 'REC-SECRET-9', encryptionKey: 'ENC-SECRET-9', pinCode: 'PIN-SECRET-9',
    otpCode: 'OTP-SECRET-9', seedPhrase: 'SEED-SECRET-9', bearerValue: 'BEARER-SECRET-9',
    futureApiKey: 'API-SECRET-9', author: 'كاتب', seedVariety: 'هجين', pinLocation: 'باب المحل' }];
  p.representatives = [{ id: 'rep1', name: 'مندوب', phone: '', company: 'شركة', region: '',
    notes: '', openingBalance: 90, createdAt: OLD, updatedAt: OLD }];
  p.products = [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '',
    company: '', unit: 'عبوة', purchasePrice: 80, salePrice: 259, minStock: 0, currentStock: 5,
    category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD, futureProduct: 'p9' }];
  p.invoices = [{ id: 'inv1', number: 'INV-9', customerId: 'c1', customerName: 'عميل',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 259, total: 777, costAtSale: 111 }],
    subtotal: 777, discount: 0, total: 777, notes: '', date: '2026-11-02',
    createdAt: OLD, updatedAt: OLD, paidAmount: 500 }];
  p.collections = [{ id: 'col1', customerId: 'c1', customerName: 'عميل', amount: 200,
    invoiceId: 'inv1', date: '2026-11-03', notes: '', createdAt: OLD }];
  p.customerSettlements = [{ id: 'set1', customerId: 'c1', customerName: 'عميل', amount: 77,
    invoiceId: 'inv1', invoiceNumber: 'INV-9', date: '2026-11-04', notes: '',
    createdAt: OLD, updatedAt: OLD }];
  p.returns = []; p.representativeReturns = [];
  p.stockReceipts = [{ id: 'rec1', representativeId: 'rep1', representativeName: 'مندوب',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 8, unitCost: 80 }],
    totalValue: 640, paidAmount: 400, date: '2026-11-01', notes: '', createdAt: OLD }];
  p.payments = [{ id: 'pay1', representativeId: 'rep1', representativeName: 'مندوب', amount: 150,
    stockReceiptId: 'rec1', date: '2026-11-03', notes: '', createdAt: OLD }];
  p.expenses = [{ id: 'exp1', category: 'نقل', amount: 44, date: '2026-11-04', notes: '',
    createdAt: OLD, updatedAt: OLD }];
  p.stockMovements = [];
  p.inventoryLayers = [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 80, receiptId: 'rec1',
    date: '2026-11-01', seq: 1, createdAt: OLD }];
  p.openingInventoryDocs = []; p.openingInventoryAdjustments = []; p.auditLogs = [];
  p.settings = { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م',
    profitPassword: '', recoveryCode: 'SET-REC-9', futureSetting: 'set9' };
  p.license = { activated: false, type: 'trial', machineId: '', futureLicense: 'lic9' };
  p.uiPreferences = { darkMode: true, futureUi: 'ui9' };
  p.futureTopLevel = { hello: 'top9', nested: { n: 3 }, nil: null, zero: 0, no: false, empty: '' };
  p.futureWidgets = [{ id: 'w1', futureWidget: 'w9' }, { id: 'w2', value: 22 }];
  p.futureEmptyList = [];
  delete p.exportMeta;
  return p;
}
const writeJson = (name, v) => {
  const f = path.join(work, name);
  fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));
  return f;
};
function numbers(d) {
  const inv = d.invoices.reduce((s, i) => s + i.total, 0);
  const col = d.collections.reduce((s, c) => s + c.amount, 0);
  const set = d.customerSettlements.reduce((s, c) => s + c.amount, 0);
  const pay = d.payments.reduce((s, c) => s + c.amount, 0);
  const rec = d.stockReceipts.reduce((s, c) => s + c.totalValue, 0);
  const exp = d.expenses.reduce((s, c) => s + c.amount, 0);
  const stamped = d.invoices.flatMap((i) => i.items || [])
    .reduce((s, it) => s + it.quantity * (it.costAtSale || 0), 0);
  return { custBal: 40 + inv - col - set, repBal: 90 + rec - pay,
    profit: inv - stamped - exp, stock: d.products[0].currentStock,
    layerQty: d.inventoryLayers.reduce((s, l) => s + l.quantity, 0) };
}
const EXPECTED = { custBal: 240, repBal: 330, profit: 400, stock: 5, layerQty: 5 };

await test('استيراد قديم: أرقام + أقسام/ترخيص/واجهة محفوظة بتحذير مسمّى', () => {
  const res = db.importJsonFromFile(writeJson('legacy.json', payload()), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.ok((res.warnings || []).some((w) => w.includes('futureTopLevel')
    && w.includes('futureWidgets') && w.includes('حُفظت حرفيًا')), 'تحذير الأقسام المحفوظة');
  assert.ok((res.warnings || []).some((w) => w.includes('futureLicense')
    && w.includes('حُفظت حرفيًا')), 'تحذير إضافات الترخيص');
  assert.ok((res.warnings || []).some((w) => w.includes('تفضيلات الواجهة')
    && w.includes('حُفظت حرفيًا')), 'تحذير الواجهة غير المطبقة');
  const d = db.loadAllData();
  assert.deepEqual(numbers(d), EXPECTED);
  assert.deepEqual(d.futureTopLevel,
    { hello: 'top9', nested: { n: 3 }, nil: null, zero: 0, no: false, empty: '' });
  assert.deepEqual(d.futureWidgets, [{ id: 'w1', futureWidget: 'w9' }, { id: 'w2', value: 22 }]);
  assert.deepEqual(d.futureEmptyList, []);
  assert.equal(d.license.futureLicense, 'lic9');
});

await test('إغلاق/إعادة فتح + حفظ عادي لا يمسح المحفوظ', () => {
  db.closeDb();
  let d = db.loadAllData();
  assert.deepEqual(numbers(d), EXPECTED);
  assert.equal(d.futureTopLevel.hello, 'top9');
  const savePayload = { ...d, customers: d.customers.map((c) => ({ ...c, phone: '0100' })) };
  assert.equal(db.saveAllData(savePayload, { replaceAll: true }).success, true);
  d = db.loadAllData();
  assert.deepEqual(numbers(d), EXPECTED);
  assert.equal(d.futureWidgets[0].futureWidget, 'w9');
  assert.equal(d.license.futureLicense, 'lic9');
});

await test('تصدير كامل متدفق: كل المحفوظ حرفيًا + إعادة استيراد بنفس الأرقام', () => {
  const file = path.join(work, 'full.json');
  assert.equal(db.exportJsonToFile(file, { mode: 'full' }).success, true);
  const raw = fs.readFileSync(file, 'utf8');
  for (const s of ['top9', 'w9', 'lic9', 'ui9', 'REC-SECRET-9']) {
    assert.ok(raw.includes(s), 'الكامل فقد ' + s);
  }
  const parsed = JSON.parse(raw);
  assert.equal(parsed.uiPreferences.futureUi, 'ui9');
  assert.equal(parsed.uiPreferences.darkMode, true);
  assert.equal(parsed.license.futureLicense, 'lic9');
  const res = db.importJsonFromFile(file, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const d = db.loadAllData();
  assert.deepEqual(numbers(d), EXPECTED);
  assert.equal(d.futureTopLevel.hello, 'top9');
  // تصدير ثانٍ بعد إعادة الاستيراد: لا فقد في الدورة الثانية
  const file2 = path.join(work, 'full2.json');
  assert.equal(db.exportJsonToFile(file2, { mode: 'full' }).success, true);
  const raw2 = fs.readFileSync(file2, 'utf8');
  for (const s of ['top9', 'w9', 'lic9', 'ui9']) assert.ok(raw2.includes(s), 'الدورة الثانية فقدت ' + s);
});

await test('منقّح متدفق ونصي: الأسرار لا تسرّب، المجهول يسقط مسمّى، المعروف ينجو', () => {
  const file = path.join(work, 'sanitized.json');
  assert.equal(db.exportJsonToFile(file, { mode: 'sanitized' }).success, true);
  const raw = fs.readFileSync(file, 'utf8');
  assert.deepEqual(SECRETS.filter((s) => raw.includes(s)), [], 'تسريب منقّح متدفق');
  assert.ok(!raw.includes('costAtSale'), 'تكلفة تسربت');
  // قائمة سماح: المجهول البريء يسقط من المنقّح وحده ويُسمّى بلا قيم
  assert.ok(!raw.includes('p9') && !raw.includes('top9') && !raw.includes('w9'),
    'مجهول خرج في المنقّح المتدفق');
  assert.ok(!raw.includes('كاتب') && !raw.includes('هجين') && !raw.includes('باب المحل'),
    'بريء مجهول خرج في المنقّح المتدفق');
  const dropped = JSON.parse(raw).exportMeta.sanitizedDropped;
  assert.ok(dropped && dropped.unknownCount > 0, 'تقرير سقوط المتدفق غائب');
  for (const n of ['products.futureProduct', 'futureTopLevel', 'futureWidgets',
    'customers.author', 'customers.seedVariety', 'customers.pinLocation']) {
    assert.ok(dropped.unknownNames.includes(n), 'سقوط غير مسمّى: ' + n);
  }
  assert.ok(raw.includes('عميل') && raw.includes('INV-9'),
    'معروف بريء سقط من المنقّح المتدفق');
  assert.ok(!raw.includes('lic9') && !raw.includes('ui9'),
    'إضافات ترخيص/واجهة خرجت منقّحة');
  const text = db.exportJson({ mode: 'sanitized' });
  assert.deepEqual(SECRETS.filter((s) => text.includes(s)), [], 'تسريب منقّح نصي');
  const fullText = db.exportJson({ mode: 'full' });
  for (const s of ['top9', 'w9', 'lic9', 'ui9']) assert.ok(fullText.includes(s), 'نصي كامل فقد ' + s);
});

await test('ضابط سلبي: نمط السرية القديم يسرّب ٦/٧ والجديد يمسكها كلها', () => {
  const oldPattern = /(password|passwd|secret|token|api[_-]?key|private[_-]?key|license[_-]?code|hw[_-]?fingerprint|machine[_-]?id)/i;
  const names = ['recoveryCode', 'encryptionKey', 'pinCode', 'otpCode',
    'seedPhrase', 'bearerValue', 'futureSecret'];
  assert.equal(names.filter((n) => !oldPattern.test(n)).length, 6,
    'النمط القديم كان يمسك futureSecret فقط ويسرّب ٦');
  assert.equal(names.filter((n) => db.isSecretNamedKey(n)).length, 7,
    'النمط الجديد لا يمسك الصنف كله');
  for (const benign of ['author', 'seedVariety', 'pinLocation', 'secretary']) {
    assert.equal(db.isSecretNamedKey(benign), false, benign + ' بريء وحُجب');
  }
});

await test('غائب يُبقي المحفوظ، وكامل بلا أقسام يمسحها (غياب الكامل = لا شيء)', () => {
  const absent = payload();
  delete absent.futureTopLevel; delete absent.futureWidgets;
  delete absent.futureEmptyList; delete absent.uiPreferences;
  absent.license = { activated: false, type: 'trial', machineId: '' };
  let res = db.importJsonFromFile(writeJson('absent.json', absent), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  let d = db.loadAllData();
  assert.equal(d.futureTopLevel.hello, 'top9', 'الغائب مسح قسمًا محفوظًا');
  assert.equal(d.license.futureLicense, 'lic9', 'غياب الإضافة مسحها');
  // ملف كامل حقيقي بلا أقسام مجهولة: غيابه = المجموعة فارغة.
  // (نصدّر الكامل بالمجهول، نمسح المحفوظ محاكاةً لمصدر نظيف، نصدّر
  // الكامل النظيف، نرجع بالمجهول ثم نستورد النظيف فيمسحه.)
  const withUnknown = path.join(work, 'with-unknown-full.json');
  assert.equal(db.exportJsonToFile(withUnknown, { mode: 'full' }).success, true);
  db.initDatabase().prepare('DELETE FROM preserved_unknown_sections').run();
  const cleanFull = path.join(work, 'clean-full.json');
  assert.equal(db.exportJsonToFile(cleanFull, { mode: 'full' }).success, true);
  assert.ok(!fs.readFileSync(cleanFull, 'utf8').includes('futureTopLevel'));
  res = db.importJsonFromFile(withUnknown, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.equal(db.loadAllData().futureTopLevel.hello, 'top9');
  res = db.importJsonFromFile(cleanFull, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  d = db.loadAllData();
  assert.equal(d.futureTopLevel, undefined, 'كامل بلا قسم أبقى قسمًا قديمًا');
  assert.equal(d.futureWidgets, undefined);
  assert.equal(d.license.futureLicense, undefined, 'كامل بلا إضافة ترخيص أبقاها');
  // إعادة الحالة لبقية الاختبارات
  res = db.importJsonFromFile(writeJson('legacy-again.json', payload()), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.deepEqual(numbers(db.loadAllData()), EXPECTED);
});

// ── نسخ مجدول ──
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => os.tmpdir(), isPackaged: true },
    safeStorage: { isEncryptionAvailable: () => true,
      encryptString: (v) => Buffer.from('enc:' + v, 'utf8'),
      decryptString: (b) => Buffer.from(b).toString('utf8').replace(/^enc:/, '') } };
  return origLoad.call(this, request, ...rest);
};
delete require.cache[require.resolve('../electron/backup.cjs')];
const backup = require('../electron/backup.cjs');
Module._load = origLoad;

const backupDir = path.join(work, 'scheduled-backups');
fs.mkdirSync(backupDir, { recursive: true });
function seedConfig(extra = {}) {
  const cfg = backup.loadConfig(userData);
  Object.assign(cfg, { enabled: true, frequency: 'daily', scheduledTime: 'upon_open',
    backupPath: backupDir, lastBackupDate: '2026-12-30',
    lastBackupAt: '2026-12-30T10:00:00.000Z', lastBackupFile: 'old.agpbackup',
    lastBackupOk: true, lastBackupStale: false,
    lastBackupStatus: '✓ نجح التصدير: آخر نسخة تلقائية ناجحة بتاريخ 2026-12-30',
    lastError: '' }, extra);
  return backup.saveConfig(cfg, userData);
}
const backupFiles = () => fs.readdirSync(backupDir).filter((n) => n.endsWith('.agpbackup'));
const schedCtx = (flush, dbMod = db) => ({
  dbMod, licenseMod: { getMachineId: () => 'm1' }, userDataDir: userData,
  appVersion: '1.7.67', appInstallDir: '', requestRendererFlush: flush
});
const NOW = new Date(2026, 11, 31, 10, 0, 0);

await test('مجدول بمزامنة ناجحة وطابور فارغ: نسخة و✓ وتاريخ جديد', async () => {
  seedConfig();
  const before = backupFiles().length;
  const res = await backup.maybeRunAutoBackupAsync(
    schedCtx(async () => ({ success: true, drained: true })), { now: NOW });
  assert.equal(res.success, true, res.error || '');
  assert.equal(backupFiles().length, before + 1, 'ملف نسخة جديد واحد');
  const cfg = backup.loadConfig(userData);
  assert.equal(cfg.lastBackupOk, true);
  assert.equal(cfg.lastBackupStale, false);
  assert.equal(cfg.lastBackupDate, '2026-12-31');
  assert.ok(cfg.lastBackupStatus.includes('✓ نجح التصدير'));
});

for (const [label, flush] of [
  ['واجهة غير متاحة', async () => ({ success: false, drained: false, unavailable: true, error: 'واجهة البرنامج غير متاحة لمزامنة آخر التغييرات' })],
  ['فشل مزامنة', async () => ({ success: false, drained: true, error: 'قرص ممتلئ' })],
  ['طابور لم يفرغ', async () => ({ success: true, drained: false })],
  ['لا دالة مزامنة أصلًا', null]
]) {
  await test('مجدول مع ' + label + ': لا ملف ولا ✓ وحالة قديمة مسمّاة', async () => {
    seedConfig();
    const before = backupFiles().length;
    const ctx = schedCtx(flush);
    if (!flush) delete ctx.requestRendererFlush;
    const res = await backup.maybeRunAutoBackupAsync(ctx, { now: NOW });
    assert.equal(res.success, false);
    assert.equal(res.stale, true);
    assert.equal(res.flushFailed, true);
    assert.ok(!String(res.error).includes('✓'), 'علامة نجاح على نسخة لم تُؤخذ');
    assert.equal(backupFiles().length, before, 'اتكتب ملف رغم فشل المزامنة');
    const cfg = backup.loadConfig(userData);
    assert.equal(cfg.lastBackupOk, false);
    assert.equal(cfg.lastBackupStale, true);
    assert.ok(cfg.lastBackupStatus.includes('قديمة (stale)'), cfg.lastBackupStatus);
    assert.ok(cfg.lastBackupStatus.includes('2026-12-30'), 'تاريخ آخر نجاح مسمّى');
    assert.equal(cfg.lastBackupDate, '2026-12-30', 'تاريخ النجاح تقدّم كذبًا');
    assert.equal(cfg.lastBackupAt, '2026-12-30T10:00:00.000Z');
    // تسجيل فشل عام لاحق لا يطمس «قديمة» ولا يقدّم التاريخ
    backup.recordAutoBackupFailure(userData, res.error);
    const cfg2 = backup.loadConfig(userData);
    assert.ok(cfg2.lastBackupStatus.includes('قديمة (stale)'));
    assert.equal(cfg2.lastBackupAt, '2026-12-30T10:00:00.000Z');
  });
}

await test('وضع آمن: واجهة غير متاحة + قاعدة آمنة = نسخة مصدرها القاعدة مسمّاة', async () => {
  seedConfig();
  const before = backupFiles().length;
  const dbSafe = { ...db, safeModeInfo: () => ({ count: 600000, wall: 500000, limit: 375000 }) };
  const res = await backup.maybeRunAutoBackupAsync(
    schedCtx(async () => ({ success: false, drained: false, unavailable: true,
      error: 'واجهة البرنامج غير متاحة لمزامنة آخر التغييرات' }), dbSafe), { now: NOW });
  assert.equal(res.success, true, res.error || '');
  assert.equal(res.safeModeDbSource, true);
  assert.equal(backupFiles().length, before + 1);
  const cfg = backup.loadConfig(userData);
  assert.ok(cfg.lastBackupStatus.includes('✓ نجح التصدير'), cfg.lastBackupStatus);
  assert.ok(cfg.lastBackupStatus.includes('وضع آمن — مصدر النسخة قاعدة البيانات نفسها لا الشاشة'),
    'استثناء الوضع الآمن غير مسمّى: ' + cfg.lastBackupStatus);
  assert.equal(cfg.lastBackupStale, false);
});

await test('وضع آمن مع تغيير معلّق مبلّغ: لا استثناء، قديمة مسمّاة', async () => {
  seedConfig();
  const before = backupFiles().length;
  const dbSafe = { ...db, safeModeInfo: () => ({ count: 600000, wall: 500000, limit: 375000 }) };
  const res = await backup.maybeRunAutoBackupAsync(
    schedCtx(async () => ({ success: false, drained: true, safeMode: true,
      error: 'البرنامج في الوضع الآمن وفيه تغيير معلّق لم يُحفظ' }), dbSafe), { now: NOW });
  assert.equal(res.success, false);
  assert.equal(res.stale, true);
  assert.equal(backupFiles().length, before);
  assert.ok(backup.loadConfig(userData).lastBackupStatus.includes('قديمة (stale)'));
});

await test('ضابط سلبي: باب يدوي بلا شرط مزامنة يأخذ نسخة حيث المجدول رفض', async () => {
  seedConfig();
  const before = backupFiles().length;
  const res = await backup.runAutoBackupNow(
    schedCtx(async () => ({ success: false, drained: false, unavailable: true })),
    { now: NOW, manualTrigger: true });
  assert.equal(res.success, true, res.error || '');
  assert.equal(backupFiles().length, before + 1,
    'اليدوي لم يأخذ نسخة — الضابط لا يثبت أن شرط المجدول هو الفارق');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
