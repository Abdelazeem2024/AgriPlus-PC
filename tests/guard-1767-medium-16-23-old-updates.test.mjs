/**
 * متوسط 16-23 + بنود الشيت القديم (ضغط متكرر، تصدير/استيراد حرفي،
 * ✓ نجح التصدير/الاستيراد، نسخ تلقائي بلا كلمة سر) — قاعدة اليقين:
 * تشغيل فعلي بأرقام محسوبة بالإيد + ضوابط سلبية تعيد العيب.
 * 16: مسدد قديم 1000 (600 تحصيل+400 تسوية) يُأرشف، غير مسدد 500 يبقى،
 *     الرصيد 500 قبل/بعد/بعد الدمج، الدمج الثاني صفر، ملف معدّل مرفوض.
 * 17: بلا كلمة سر نسخة كاملة عادية + تنبيه مرة واحدة فقط.
 * 18: تحذير 375000 ووضع آمن 500000 مهما كبرت الذاكرة.
 * 20/21: واتساب برقم مصري، تقارير مديونيات/تحصيلات/مرتجعات/مندوبين بأرقام.
 * 22: ✓ فقط بعد تحقق ملف على القرص (بصمة صيغة) — ملف فاسد لا نجاح.
 * 23: لوحة تحكم + مكافآت/ترخيص/إعدادات مثبتة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import esbuild from 'esbuild';
import { loadArchiveModule, loadDbModule, basePayload } from './helpers/db-harness.mjs';

let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, `${m} — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const src = (f) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');
const balanceOf = (d, cid = 'c1') => {
  const cust = d.customers.find(c => c.id === cid);
  return Math.round(((cust?.openingBalance || 0)
    + d.invoices.filter(i => i.customerId === cid).reduce((s, i) => s + i.total, 0)
    - d.collections.filter(c => c.customerId === cid).reduce((s, c) => s + c.amount, 0)
    - (d.customerSettlements || []).filter(x => x.customerId === cid).reduce((s, x) => s + x.amount, 0)
    - d.returns.filter(r => r.customerId === cid && !r.cancelled).reduce((s, r) => s + r.total - (r.refundAmount || 0), 0)) * 100) / 100;
};

// ── 16 أرشفة مسدد >3 سنوات + دمج ──
{
  const { db, work } = loadArchiveModule({ tag: 'med16' });
  const OLD = '2020-06-01';
  const payload = basePayload({
    representatives: [{ id: 'r1', name: 'مندوب شركة', phone: '01012345678', company: '', region: '', notes: '', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    invoices: [
      { id: 'paid-old', number: 'INV-PAID', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 100 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: OLD, createdAt: OLD, updatedAt: OLD },
      { id: 'unpaid-old', number: 'INV-UNPAID', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 500, total: 500, costAtSale: 100 }], subtotal: 500, discount: 0, total: 500, notes: '', date: OLD, createdAt: OLD, updatedAt: OLD },
      { id: 'paid-new', number: 'INV-NEW', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100 }], subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-01', createdAt: OLD, updatedAt: OLD }
    ],
    collections: [
      { id: 'col-paid', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 600, invoiceId: 'paid-old', date: '2021-01-01', notes: '', createdAt: OLD },
      { id: 'col-new', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 300, invoiceId: 'paid-new', date: '2026-12-02', notes: '', createdAt: OLD }
    ],
    customerSettlements: [
      { id: 'st-paid', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 400, invoiceId: 'paid-old', invoiceNumber: 'INV-PAID', date: '2021-02-01', notes: '', createdAt: OLD, updatedAt: OLD }
    ],
    expenses: [{ id: 'exp-old', category: 'نقل', amount: 100, date: OLD, notes: '', createdAt: OLD, updatedAt: OLD }],
    stockReceipts: [{ id: 'rec-old', representativeId: 'r1', representativeName: 'مندوب شركة', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitCost: 100 }], totalValue: 200, paidAmount: 0, date: OLD, notes: '', createdAt: OLD }],
    payments: [{ id: 'pay-old', representativeId: 'r1', representativeName: 'مندوب شركة', amount: 200, stockReceiptId: 'rec-old', date: OLD, notes: '', createdAt: OLD }],
    stockMovements: [], inventoryLayers: [], auditLogs: []
  });
  const seedRes = db.saveAllData(payload, { replaceAll: true }); eq(seedRes.success, true, '16 تجهيز: ' + JSON.stringify(seedRes).slice(0,400));
  eq(balanceOf(db.loadAllData()), 500, '16 قبل: 1000+500+300−900−400=500');
  const preview = db.archivePaidOldInvoices({ now: new Date(2026, 11, 31) });
  eq(preview.cutoff, '2023-12-31', '16 قطع 3 سنوات');
  eq(preview.invoices, 1, '16 مسدد قديم واحد فقط');
  eq(preview.unpaidOldKept, 1, '16 غير المسدد يبقى');
  ok(/العميل نفسه مش هيتحذف/.test(preview.message), '16 المعاينة تسمّي بقاء العميل');
  eq(db.loadAllData().invoices.length, 3, '16 معاينة بلا حذف');
  const res = db.archivePaidOldInvoices({ confirmed: true, now: new Date(2026, 11, 31) });
  ok(res.success, '16 أرشفة: ' + JSON.stringify(res).slice(0, 300));
  ok(fs.existsSync(res.archivePath), '16 ملف الأرشيف موجود');
  ok(db.verifyExportedJsonFile(res.archivePath).sectionCounts.invoices === 3, '16 الملف كامل قبل الحذف (3 فواتير)');
  let loaded = db.loadAllData();
  eq(loaded.invoices.map(i => i.id).sort().join(','), 'paid-new,unpaid-old', '16 المسدد القديم وحده اتشال');
  eq(loaded.customers.length, 1, '16 العميل لم يُحذف');
  eq(loaded.expenses.length, 1, '16 المصروف القديم لم يُمس');
  eq(loaded.payments.length + loaded.stockReceipts.length, 2, '16 دفعة/توريد المندوب لم يُمسا');
  eq(balanceOf(loaded), 500, '16 بعد: الرصيد 500 بالقرش');
  // دمج: يرجع المؤرشف بلا حذف الحالي والرصيد كما هو
  const merged = db.mergeArchiveFile(res.archivePath);
  ok(merged.success && /✓ نجح الاستيراد بالدمج/.test(merged.message), '16 دمج: ' + JSON.stringify(merged).slice(0, 200));
  eq(merged.merged.invoices, 1, '16 رجعت فاتورة واحدة');
  loaded = db.loadAllData();
  eq(loaded.invoices.length, 3, '16 بعد الدمج 3 فواتير');
  eq(balanceOf(loaded), 500, '16 بعد الدمج الرصيد 500 (فك الطي)');
  const merged2 = db.mergeArchiveFile(res.archivePath);
  eq(merged2.merged.invoices, 0, '16 دمج ثانٍ لا يكرر');
  eq(balanceOf(db.loadAllData()), 500, '16 رصيد ثابت بعد دمج ثانٍ');
  // ضبط سلبي: ملف معدّل رقم واحد ⇒ رفض بلا تغيير
  const tampered = path.join(work, 'tampered.json');
  fs.writeFileSync(tampered, fs.readFileSync(res.archivePath, 'utf8').replace('"total":1000', '"total":9999'));
  const badMerge = db.mergeArchiveFile(tampered);
  eq(badMerge.success, false, '16 ملف معدّل مرفوض في الدمج');
  eq(balanceOf(db.loadAllData()), 500, '16 لا تغيير من ملف معدّل');
  // قفل الكتابة يمنع
  db.setWriteLock(true);
  eq(db.archivePaidOldInvoices({ confirmed: true, now: new Date(2026, 11, 31) }).success, false, '16 قفل يمنع الأرشفة');
  db.setWriteLock(false);
}

// ── 17 نسخ تلقائي بلا كلمة سر ──
{
  const origLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return { app: { getPath: () => os.tmpdir(), isPackaged: true }, safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (v) => Buffer.from('enc:' + v, 'utf8'),
      decryptString: (b) => Buffer.from(b).toString('utf8').replace(/^enc:/, '')
    } };
    return origLoad.call(this, request, ...rest);
  };
  delete require.cache[require.resolve('../electron/backup.cjs')];
  const backup = require('../electron/backup.cjs');
  Module._load = origLoad;
  const { db, userData, work } = loadDbModule({ tag: 'med17' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const dir = path.join(work, 'auto-plain');
  fs.mkdirSync(dir, { recursive: true });
  const cfg = backup.loadConfig(userData);
  Object.assign(cfg, { enabled: true, frequency: 'daily', scheduledTime: 'upon_open', backupPath: dir });
  backup.saveConfig(cfg, userData);
  const state = backup.getAutoBackupState(backup.loadConfig(userData));
  eq(state.state, 'enabled-plain', '17 حالة نسخة عادية');
  eq(state.scheduling, true, '17 الجدول شغال بلا كلمة سر');
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'm1' }, userDataDir: userData, appVersion: '1.7.67', appInstallDir: '' };
  const run1 = await backup.runAutoBackupNow(ctx, { now: new Date(2026, 11, 31, 10, 0, 0) });
  ok(run1.success, '17 نسخة عادية نجحت: ' + (run1.error || ''));
  eq(run1.encrypted, false, '17 غير مشفرة بلا كلمة سر');
  ok(/تنبيه مرة واحدة/.test(run1.plainBackupNotice || ''), '17 تنبيه مرة واحدة ظهر');
  ok(fs.existsSync(run1.filePath) && fs.statSync(run1.filePath).size > 0, '17 ملف النسخة على القرص');
  ok(/✓ نجح التصدير: آخر نسخة تلقائية ناجحة/.test(backup.loadConfig(userData).lastBackupStatus), '17 حالة آخر نسخة ناجحة ✓');
  const run2 = await backup.runAutoBackupNow(ctx, { now: new Date(2027, 0, 1, 10, 0, 0) });
  ok(run2.success, '17 نسخة ثانية نجحت');
  eq(run2.plainBackupNotice, undefined, '17 التنبيه لا يتكرر');
}

// ── 18 سقف الأداء ──
{
  const { db } = loadArchiveModule({ tag: 'med18' });
  for (const gb of [4, 8, 32]) {
    eq(db.assessOpenCapacity(374999, gb * 1024 ** 3, 0).state, 'normal', `18 ${gb}GB قبل التحذير`);
    eq(db.assessOpenCapacity(375000, gb * 1024 ** 3, 0).state, 'warn', `18 ${gb}GB تحذير قبل 500 ألف`);
    eq(db.assessOpenCapacity(499999, gb * 1024 ** 3, 0).state, 'warn', `18 ${gb}GB قبل الجدار`);
    eq(db.assessOpenCapacity(500000, gb * 1024 ** 3, 0).state, 'safe', `18 ${gb}GB وضع آمن عند 500 ألف`);
    eq(db.assessOpenCapacity(741286, gb * 1024 ** 3, 0).wall, 500000, `18 ${gb}GB الجدار لا يتجاوز 500 ألف`);
  }
  ok(/القراءة والتصدير/.test(src('electron/db.cjs')), '18 الوضع الآمن قراءة/تصدير');
}

// ── 19 استيراد/تصدير كبير مقاس + حرفي ──
{
  const { db, work } = loadArchiveModule({ tag: 'med19' });
  const N = 20009;
  const invoices = Array.from({ length: N }, (_, i) => ({
    id: 'inv-' + i, number: 'INV-' + i, customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60 }],
    subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-11-02',
    createdAt: '2026-11-02T09:15:00.000Z', updatedAt: '2026-11-02T09:15:00.000Z'
  }));
  const payload = basePayload({ invoices, collections: [], customerSettlements: [], returns: [], expenses: [], payments: [], stockReceipts: [], representativeReturns: [], representatives: [], stockMovements: [], inventoryLayers: [], auditLogs: [] });
  const t0 = Date.now();
  eq(db.saveAllData(payload, { replaceAll: true }).success, true, '19 تجهيز 20009');
  const file = path.join(work, 'big.json');
  const exp = db.exportJsonToFile(file, { mode: 'full' });
  ok(exp.success && exp.sectionCounts.invoices === N, '19 تصدير كامل العدد');
  ok(db.verifyExportedJsonFile(file, { sectionCounts: exp.sectionCounts }, exp.digest).sectionCounts.invoices === N,
    '19 إعادة قراءة الملف والتحقق');
  const imp = db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(imp.success && /✓ نجح الاستيراد/.test(imp.message), '19 استيراد ✓: ' + JSON.stringify(imp).slice(0, 200));
  eq(db.loadAllData().invoices.length, N, '19 العدد بعد الاستيراد');
  const imp2 = db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(imp2.success, '19 استيراد ثانٍ استبدال');
  eq(db.loadAllData().invoices.length, N, '19 لا ازدواج');
  console.log(`  [19] 20009 فاتورة حفظ+تصدير+تحقق+استيرادين: ${Date.now() - t0}ms، ملف ${exp.fileSize} بايت`);
  // حرفي: كل جدول في القاعدة له قسم/قيمة في التصدير
  const tables = db.initDatabase().prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
  const covered = new Set(['customers','representatives','products','invoices','collections','customer_settlements',
    'returns','stock_receipts','representative_returns','payments','expenses','stock_movements','inventory_layers',
    'opening_inventory_docs','opening_inventory_adjustments','audit_logs','settings','license',
    'meta','sync_devices','sync_pair_codes','sync_ops','sync_conflicts','sync_applied_ops','sync_op_rejections','stock_ledger',
    // محتواه يخرج حرفيًا كأقسام علوية محفوظة (لا جدول خام) — مثبت في
    // guard-1767-verifier-unknown-secret-scheduled-flush.
    'preserved_unknown_sections']);
  eq(tables.filter(t => !covered.has(t)).join(','), '', 'حرفي: لا جدول بلا قسم تصدير');
  const parsedKeys = db.verifyExportedJsonFile(file).keys;
  for (const k of ['customers','invoices','collections','customerSettlements','returns','expenses','payments',
    'stockReceipts','representativeReturns','inventoryLayers','settings','license','databaseTables','exportMeta']) {
    ok(parsedKeys.includes(k), 'حرفي: قسم ' + k + ' في الملف');
  }
}

// ── 20/21 واتساب + تقارير ──
{
  const bundle = await esbuild.build({
    entryPoints: [path.join(process.cwd(), 'src/lib/whatsappShare.ts'), path.join(process.cwd(), 'src/lib/reportRows.ts')],
    bundle: true, write: false, format: 'esm', platform: 'node', outdir: 'out'
  });
  const mods = {};
  for (const f of bundle.outputFiles) {
    const name = path.basename(f.path);
    mods[name] = await import('data:text/javascript;base64,' + Buffer.from(f.text).toString('base64'));
  }
  const wa = mods['whatsappShare.js'];
  eq(wa.normalizeWhatsappPhone('01012345678'), '201012345678', '20 رقم مصري');
  eq(wa.normalizeWhatsappPhone('+20 101 234 5678'), '201012345678', '20 رقم دولي');
  eq(wa.normalizeWhatsappPhone('123'), '', '20 رقم ناقص مرفوض');
  ok(wa.whatsappShareUrl('01012345678', 'كشف حساب').startsWith('https://wa.me/201012345678?text='), '20 رابط واتساب بالرقم');
  ok(/ارفق ملف الـPDF/.test(wa.whatsappAttachMessage('كشف.pdf', '/tmp/كشف.pdf')), '20 إرفاق مسمّى لا ادعاء تلقائي');
  const rr = mods['reportRows.js'];
  const data = {
    customers: [
      { id: 'c1', name: 'أحمد', phone: '0101', openingBalance: 0 },
      { id: 'c2', name: 'محمود', phone: '', openingBalance: -200 }
    ],
    representatives: [{ id: 'r1', name: 'مندوب شركة', phone: '', openingBalance: 0 }],
    products: [{ id: 'p1', name: 'مبيد', purchasePrice: 60 }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', total: 1000, date: '2026-12-01', items: [] }],
    collections: [{ id: 'col1', customerId: 'c1', customerName: 'أحمد', amount: 600, invoiceId: 'i1', date: '2026-12-02' }],
    customerSettlements: [{ id: 'st1', customerId: 'c1', customerName: 'أحمد', amount: 100, date: '2026-12-03' }],
    returns: [{ id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'أحمد', total: 100, refundAmount: 0, date: '2026-12-04', items: [{ productName: 'مبيد', quantity: 1 }] }],
    stockReceipts: [{ id: 'rec1', representativeId: 'r1', representativeName: 'مندوب شركة', totalValue: 1000, paidAmount: 0, date: '2026-12-01', items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 100 }] }],
    representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب شركة', totalValue: 200, paidAmount: 0, date: '2026-12-05', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200 }] }],
    payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب شركة', amount: 500, date: '2026-12-06' }],
    openingInventoryDocs: []
  };
  const debts = rr.customerDebtsReport(data);
  eq(debts.rows[0][2], 200, '21 مديونية أحمد 1000−600−100−100=200');
  eq(debts.total, 200, '21 إجمالي المديونيات موجب فقط');
  eq(rr.collectionsReport(data).total, 600, '21 تحصيلات 600');
  eq(rr.customerReturnsReport(data).total, 100, '21 مرتجعات عملاء 100');
  eq(rr.representativeBalancesReport(data).total, 300, '21 رصيد مندوب 1000−200−500=300');
  const reportsSrc = src('src/pages/Reports.tsx');
  for (const label of ['extraReports.map(extraReportCard)', 'واتساب', 'طباعة']) {
    ok(reportsSrc.includes(label), '21 بطاقات/أزرار: ' + label);
  }
  ok(src('src/pages/CustomerStatement.tsx').includes('shareReportPdfWhatsapp'), '20 كشف عميل واتساب');
  ok(src('src/pages/RepresentativeStatement.tsx').includes('shareReportPdfWhatsapp'), '20 كشف مندوب واتساب');
  ok(src('src/pages/Invoices.tsx').includes('shareInvoiceWhatsapp'), '20 فاتورة واتساب');
}

// ── 22 ✓ بعد التحقق + 23 قائمة + ضغط متكرر ──
{
  const main = src('electron/main.cjs');
  // 22 (إصلاح محقق): تحقق بنيوي في reportFileVerify.cjs لا بصمة صيغة فقط
  ok(main.includes('verifyWrittenReportFile') && src('electron/reportFileVerify.cjs').includes('%%EOF')
    && src('electron/reportFileVerify.cjs').includes('xl/workbook.xml'), '22 تحقق بنيوي PDF/Excel على القرص');
  ok(src('src/lib/pdf.ts').includes('res?.verified') && src('src/lib/pdf.ts').includes('✓ نجح التصدير'), '22 ✓ مشروطة بالتحقق');
  ok(src('src/lib/excelExport.ts').includes('saveReportBinary') && src('src/lib/excelExport.ts').includes('✓ نجح التصدير'), '22 Excel متحقق');
  const sidebar = src('src/components/Sidebar.tsx');
  ok(sidebar.includes("label: 'لوحة التحكم'") && !sidebar.includes("label: 'الرئيسية'"), '23 اسم واحد لوحة التحكم');
  ok(sidebar.includes('data-sidebar-pinned') && sidebar.includes("to: '/rewards'"), '23 مثبت أسفل + مكافآت');
  ok(sidebar.includes("location.hash === '#license'"), '23 تظليل ترخيص وحده');
  ok(src('src/App.tsx').includes('path="/rewards"'), '20/23 صفحة مكافآت موصولة');
  const backupUi = src('src/components/BackupRestoreSection.tsx');
  for (const h of ['handleStartArchiveExport', 'handleLegacyJsonExport', 'handlePickAndInspect', 'handleArchivePaidOld', 'handleMergeArchive']) {
    ok(backupUi.includes(`submitWrite('${h}`) || backupUi.includes(`submitWrite("${h}`), 'ضغط متكرر: ' + h + ' ببوابة');
  }
  ok(src('src/pages/Reports.tsx').includes("submitWrite('reportWhatsapp:'"), 'ضغط متكرر: تقارير ببوابة');
}

console.log(`\nمتوسط 16-23 + قديم: ${checks} فحص ناجح`);
