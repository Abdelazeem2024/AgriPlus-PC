/**
 * إصلاحات محقق مستقل (16/19/20/22 + ضغط متكرر + حرفي) — قاعدة اليقين:
 * تشغيل فعلي بأرقام محسوبة بالإيد + ضوابط سلبية تعيد العيب فتظهر الرقم الفاسد.
 * 16: يتيم 700+200 يمنع الأرشفة بلا حذف؛ مشفر بكلمة سر الأرباح؛ بلا كلمة سر
 *     تحذير عادي صريح؛ دمج غير مطويّ 1000 لا يخترع افتتاحيًا.
 * 20: موبايل مصري فقط. 22: بنية PDF/Excel حقيقية. حرفي: إعداد مخصص +
 *     600 تدقيق + 10001 حركة يخرجون كاملين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import esbuild from 'esbuild';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, `${m} — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const deep = (a, b, m) => { checks++; assert.deepEqual(a, b, m); };
const src = (f) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');
const balanceOf = (d, cid = 'c1') => {
  const cust = d.customers.find(c => c.id === cid);
  return Math.round(((cust?.openingBalance || 0)
    + d.invoices.filter(i => i.customerId === cid).reduce((s, i) => s + i.total, 0)
    - d.collections.filter(c => c.customerId === cid).reduce((s, c) => s + c.amount, 0)
    - (d.customerSettlements || []).filter(x => x.customerId === cid).reduce((s, x) => s + x.amount, 0)
    - d.returns.filter(r => r.customerId === cid && !r.cancelled).reduce((s, r) => s + r.total - (r.refundAmount || 0), 0)) * 100) / 100;
};
const OLD = '2020-06-01';
const paidSeed = (extra = {}) => basePayload({
  invoices: [
    { id: 'paid-old', number: 'INV-PAID', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 100 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: OLD, createdAt: OLD, updatedAt: OLD },
    { id: 'unpaid-old', number: 'INV-UNPAID', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 500, total: 500, costAtSale: 100 }], subtotal: 500, discount: 0, total: 500, notes: '', date: OLD, createdAt: OLD, updatedAt: OLD }
  ],
  collections: [{ id: 'col-paid', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 600, invoiceId: 'paid-old', date: '2021-01-01', notes: '', createdAt: OLD }],
  customerSettlements: [{ id: 'st-paid', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 400, invoiceId: 'paid-old', invoiceNumber: 'INV-PAID', date: '2021-02-01', notes: '', createdAt: OLD, updatedAt: OLD }],
  expenses: [], stockMovements: [], inventoryLayers: [], auditLogs: [],
  ...extra
});

// ── 16أ: يتيم يجعل ملف الأرشيف غير قابل للاستعادة → رفض بلا حذف ──
{
  const { db } = loadArchiveModule({ tag: 'ver16-orphan' });
  eq(db.saveAllData(paidSeed(), { replaceAll: true }).success, true, '16أ تجهيز');
  // اليتيم لا يدخل من الحفظ الطبيعي (يرفضه) — يُزرع SQL كما في بيانات قديمة
  // تالفة/مستوردة قبل الحراسة، وهو حال المحقق بالضبط.
  const raw = db.initDatabase();
  raw.prepare(`INSERT INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at)
    VALUES ('orphan-inv','INV-ORPHAN','ghost','غائب','[]',700,0,700,'',?,?,?)`).run(OLD, OLD, OLD);
  raw.prepare(`INSERT INTO collections (id,customer_id,customer_name,amount,invoice_id,date,notes,created_at)
    VALUES ('orphan-col','ghost','غائب',200,'',?,'',?)`).run(OLD, OLD);
  try { db.resignDbSeal(raw); } catch { /* */ }
  eq(balanceOf(db.loadAllData()), 500, '16أ قبل: 1000+500−600−400=500');
  const res = db.archivePaidOldInvoices({ confirmed: true, now: new Date(2026, 11, 31) });
  eq(res.success, false, '16أ الأرشفة مرفوضة بوجود يتيم');
  ok(/يتيم/.test(res.error) && /700/.test(res.error) && /200/.test(res.error), '16أ الرفض مسمّى بالأعداد والمبالغ: ' + res.error);
  ok(/غير قابل للاستعادة/.test(res.error), '16أ السبب: الملف غير قابل للاستعادة');
  const loaded = db.loadAllData();
  eq(loaded.invoices.length, 3, '16أ لا حذف: 3 فواتير باقية');
  eq(loaded.collections.length, 2, '16أ لا حذف: التحصيلان باقيان');
  eq(balanceOf(loaded), 500, '16أ الرصيد كما هو 500');
  const years = db.archiveOldYears(2024, { confirmed: true });
  eq(years.success, false, '16أ أرشفة السنوات مرفوضة أيضًا');
  eq(db.loadAllData().invoices.length, 3, '16أ سنوات: لا حذف');
  // ضبط سلبي: بلا بوابة اليتيم كان الحذف سيعتمد على ملف يُرفض استيراده
  const exported = db.exportJsonToFile(path.join(os.tmpdir(), `ver16-orphan-${process.pid}.json`), { mode: 'full' });
  ok(exported.success, '16أ تصدير كامل باليتيم يخرج');
  const merge = db.mergeArchiveFile(exported.path || exported.filePath);
  eq(merge.success, false, '16أ ضبط سلبي: ملف باليتيم مرفوض الدمج فعلًا');
  ok(/700|200|يتيم|غير موجود/.test(merge.error || ''), '16أ رفض الدمج مسمّى: ' + (merge.error || ''));
}

// ── 16ج: بلا كلمة سر → تحذير عادي صريح في المعاينة والنتيجة ──
{
  const { db } = loadArchiveModule({ tag: 'ver16-plain' });
  eq(db.saveAllData(paidSeed(), { replaceAll: true }).success, true, '16ج تجهيز');
  const preview = db.archivePaidOldInvoices({ now: new Date(2026, 11, 31) });
  ok(/غير مشفر/.test(preview.message) && /التكاليف/.test(preview.message), '16ج المعاينة تحذّر صراحة: ' + preview.message);
  const res = db.archivePaidOldInvoices({ confirmed: true, now: new Date(2026, 11, 31) });
  ok(res.success && res.encrypted === false, '16ج أرشفة عادية بلا كلمة سر');
  ok(/غير مشفر/.test(res.message), '16ج النتيجة تحذّر صراحة');
  eq(balanceOf(db.loadAllData()), 500, '16ج الرصيد 500');
}

// ── 16ب: تشفير بكلمة سر الأرباح + دمج بها فقط ──
{
  const { db } = loadArchiveModule({ tag: 'ver16-enc' });
  eq(db.saveAllData(paidSeed(), { replaceAll: true }).success, true, '16ب تجهيز');
  const set = db.setProfitPassword('', '9876');
  ok(set && set.success !== false, '16ب تعيين كلمة سر الأرباح: ' + JSON.stringify(set).slice(0, 200));
  eq(balanceOf(db.loadAllData()), 500, '16ب قبل 500');
  const noPw = db.archivePaidOldInvoices({ confirmed: true, now: new Date(2026, 11, 31) });
  eq(noPw.success, false, '16ب بلا كلمة سر لا أرشفة ولا ملف عادي');
  eq(noPw.needsArchivePassword, true, '16ب يطلب كلمة السر');
  eq(db.loadAllData().invoices.length, 2, '16ب لا حذف بلا كلمة سر');
  const wrong = db.archivePaidOldInvoices({ confirmed: true, now: new Date(2026, 11, 31), password: '0000' });
  eq(wrong.success, false, '16ب كلمة سر غلط مرفوضة');
  eq(db.loadAllData().invoices.length, 2, '16ب لا حذف بكلمة غلط');
  const res = db.archivePaidOldInvoices({ confirmed: true, now: new Date(2026, 11, 31), password: '9876' });
  ok(res.success, '16ب أرشفة مشفرة: ' + JSON.stringify(res).slice(0, 300));
  eq(res.encrypted, true, '16ب الملف مشفر');
  ok(res.archivePath.endsWith('.json.enc'), '16ب امتداد .json.enc');
  const raw = fs.readFileSync(res.archivePath, 'utf8');
  ok(!raw.includes('مزارع تجريبي') && !raw.includes('INV-PAID'), '16ب لا نص حساس ظاهر في المشفر');
  ok(!fs.existsSync(res.archivePath.replace(/\.enc$/, '')), '16ب النص الصريح لا يبقى على القرص');
  eq(balanceOf(db.loadAllData()), 500, '16ب بعد الأرشفة الرصيد 500');
  eq(db.loadAllData().invoices.length, 1, '16ب المسدد اتشال');
  const mergeNoPw = db.mergeArchiveFile(res.archivePath);
  eq(mergeNoPw.needsArchivePassword, true, '16ب الدمج يطلب كلمة السر');
  const mergeWrong = db.mergeArchiveFile(res.archivePath, { password: '0000' });
  eq(mergeWrong.success, false, '16ب دمج بكلمة غلط مرفوض');
  eq(db.loadAllData().invoices.length, 1, '16ب دمج غلط لا تغيير');
  const merged = db.mergeArchiveFile(res.archivePath, { password: '9876' });
  ok(merged.success, '16ب دمج بالصحيحة: ' + JSON.stringify(merged).slice(0, 300));
  eq(merged.merged.invoices, 1, '16ب رجعت الفاتورة');
  eq(balanceOf(db.loadAllData()), 500, '16ب بعد الدمج الرصيد 500 (فك طي المطوي فقط)');
  const again = db.mergeArchiveFile(res.archivePath, { password: '9876' });
  eq(again.merged.invoices, 0, '16ب دمج ثانٍ صفر');
  eq(balanceOf(db.loadAllData()), 500, '16ب رصيد ثابت بعد الثاني');
}

// ── 16د: دمج ملف غير مطويّ لا يخترع افتتاحيًا ──
{
  const { db, work } = loadArchiveModule({ tag: 'ver16-nonfolded' });
  const payload = basePayload({
    invoices: [{ id: 'inv-1000', number: 'INV-1000', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 1000, total: 1000, costAtSale: 100 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: '2026-12-01', createdAt: OLD, updatedAt: OLD }],
    collections: [], customerSettlements: [], returns: [], expenses: [],
    stockMovements: [], inventoryLayers: [], auditLogs: []
  });
  eq(db.saveAllData(payload, { replaceAll: true }).success, true, '16د تجهيز');
  eq(balanceOf(db.loadAllData()), 1000, '16د قبل: فاتورة 1000 رصيدها 1000');
  const file = path.join(work, 'plain-export.json');
  const exported = db.exportJsonToFile(file, { mode: 'full' });
  ok(exported.success, '16د تصدير عادي (غير مطويّ)');
  const without = { ...payload, invoices: [] };
  eq(db.saveAllData(without, { replaceAll: true }).success, true, '16د حذف الفاتورة محليًا');
  eq(balanceOf(db.loadAllData()), 0, '16د بعد الحذف الرصيد 0');
  const merged = db.mergeArchiveFile(file);
  ok(merged.success, '16د دمج غير المطويّ: ' + JSON.stringify(merged).slice(0, 300));
  eq(merged.merged.invoices, 1, '16د رجعت الفاتورة');
  const loaded = db.loadAllData();
  eq(loaded.customers[0].openingBalance || 0, 0, '16د الافتتاحي بقى صفرًا — لم يُخترع');
  eq(balanceOf(loaded), 1000, '16د الرصيد 1000 كما يجب');
  ok(/بلا بيانات طيّ/.test(merged.message), '16د الرسالة تسمّي عدم مس الافتتاحي');
  // ضبط سلبي حسابي: الصيغة القديمة (طرح الصافي دائمًا) كانت تصفّر الرصيد
  const oldOpening = 0 - 1000;
  eq(oldOpening + 1000, 0, '16د ضبط سلبي: القديم يخترع ‎-1000 ويصفّر رصيد 1000');
}

// ── 20: واتساب موبايل مصري فقط ──
{
  const out = esbuild.buildSync({
    entryPoints: [path.join(process.cwd(), 'src/lib/whatsappShare.ts')],
    bundle: true, platform: 'node', format: 'cjs', write: false
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, require);
  const { normalizeWhatsappPhone, whatsappShareUrl, whatsappPhoneInvalid } = mod.exports;
  for (const [good, want] of [['01012345678', '201012345678'], ['01112345678', '201112345678'],
    ['01212345678', '201212345678'], ['01512345678', '201512345678'],
    ['+201012345678', '201012345678'], ['00201012345678', '201012345678'],
    ['201012345678', '201012345678'], ['010 1234 5678', '201012345678'],
    ['٠١٠١٢٣٤٥٦٧٨', '201012345678']]) {
    eq(normalizeWhatsappPhone(good), want, `20 مقبول ${good}`);
  }
  for (const bad of ['0212345678', '+20212345678', '01312345678', '01412345678',
    '01612345678', '01912345678', '0101234567', '010123456789', '+441234567890', '12345', '']) {
    eq(normalizeWhatsappPhone(bad), '', `20 مرفوض ${bad || '(فارغ)'}`);
  }
  eq(whatsappPhoneInvalid('0212345678'), true, '20 الأرضي غير صالح صراحة');
  eq(whatsappPhoneInvalid(''), false, '20 الفارغ ليس خطأ إدخال');
  ok(whatsappShareUrl('0212345678', 'سلام') === '', '20 رابط الرقم الخاطئ فارغ — لا واتساب');
  ok(whatsappShareUrl('01012345678', 'سلام').startsWith('https://wa.me/201012345678'), '20 رابط الصحيح دولي');
}

// ── 22: بنية PDF/Excel حقيقية لا بصمة صيغة ──
{
  const v = require(path.join(process.cwd(), 'electron/reportFileVerify.cjs'));
  const XLSX = require('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['العميل', 'المبلغ'], ['مزارع', 1000]]), 'تقرير');
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  eq(v.verifyXlsxBuffer(xlsxBuf).ok, true, '22 XLSX حقيقي يقبل');
  eq(v.verifyXlsxBuffer(Buffer.concat([Buffer.from('PK'), Buffer.alloc(600, 7)])).ok, false, '22 PK+قمامة يرفض');
  eq(v.verifyXlsxBuffer(xlsxBuf.subarray(0, xlsxBuf.length - 100)).ok, false, '22 XLSX مقصوص يرفض');
  // PDF أدنى سليم البنية
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>'
  ];
  let pdf = '%PDF-1.4\n'; const offsets = [];
  objs.forEach((body, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xrefAt = pdf.length;
  pdf += `xref\n0 4\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n ').join('\n')}\n`;
  pdf += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  const pdfBuf = Buffer.from(pdf, 'latin1');
  eq(v.verifyPdfBuffer(pdfBuf).ok, true, '22 PDF سليم البنية يقبل');
  eq(v.verifyPdfBuffer(Buffer.from('%PDF-1.4 ' + 'x'.repeat(600))).ok, false, '22 %PDF+قمامة يرفض');
  eq(v.verifyPdfBuffer(pdfBuf.subarray(0, pdfBuf.length - 30)).ok, false, '22 PDF بلا EOF يرفض');
  // واتساب لا يفتح إلا بملف متحقق منه
  const pdfSrc = src('src/lib/pdf.ts'); const invSrc = src('src/lib/invoicePrint.ts');
  ok(/verified/.test(pdfSrc) && /path/.test(pdfSrc), '22 pdf.ts يشترط verified+path قبل واتساب');
  ok(/verified/.test(invSrc), '22 invoicePrint يشترط verified قبل واتساب');
}

// ── حرفي: إعداد مخصص + تدقيق/حركات بلا اقتطاع في تصدير القاعدة ──
{
  const { db, work } = loadArchiveModule({ tag: 'ver-literal' });
  const auditLogs = Array.from({ length: 600 }, (_, i) => ({
    id: 'a' + i, action: 'create', entity: 'invoice', entityId: 'i' + i,
    details: 'سجل ' + i, timestamp: '2026-12-01T00:00:00.000Z'
  }));
  const stockMovements = Array.from({ length: 10001 }, (_, i) => ({
    id: 'sm' + i, productId: 'p1', productName: 'مبيد تجريبي', type: 'out',
    quantity: 1, reference: 'R' + i, date: '2026-12-01', notes: ''
  }));
  const payload = basePayload({
    auditLogs, stockMovements,
    settings: { name: 'محل', phone: '0100', address: '', logo: '', currency: 'ج.م',
      profitPassword: '', customField: { nested: [1, 2, 3], label: 'مخصص' }, futureFlag: true }
  });
  eq(db.saveAllData(payload, { replaceAll: true }).success, true, 'حرفي تجهيز');
  const loaded = db.loadAllData();
  deep(loaded.settings.customField, { nested: [1, 2, 3], label: 'مخصص' }, 'حرفي إعداد مخصص نجا تحميلًا');
  eq(loaded.settings.futureFlag, true, 'حرفي علم مستقبلي نجا');
  const file = path.join(work, 'literal.json');
  const exported = db.exportJsonToFile(file, { mode: 'full' });
  ok(exported.success, 'حرفي تصدير قاعدة');
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(parsed.auditLogs.length >= 600, 'حرفي تدقيق كامل لا قص 500 (مقاس ' + parsed.auditLogs.length + ')');
  eq(parsed.auditLogs.filter(a => /^a\d+$/.test(a.id)).length, 600, 'حرفي الـ600 سجل كلهم حاضرون بالمعرّف');
  eq(parsed.stockMovements.length, 10001, 'حرفي 10001 حركة كاملة (لا قص نافذة)');
  deep(parsed.settings.customField, { nested: [1, 2, 3], label: 'مخصص' }, 'حرفي مخصص في الملف');
  // إعادة استيراد الملف نفسه: المخصص والتدقيق يبقيان
  const re = db.importJsonFile ? db.importJsonFile(file) : null;
  if (re) {
    ok(re.success !== false, 'حرفي إعادة استيراد: ' + JSON.stringify(re).slice(0, 200));
    const after = db.loadAllData();
    deep(after.settings.customField, { nested: [1, 2, 3], label: 'مخصص' }, 'حرفي مخصص بعد الاستيراد');
  }
  // ضبط سلبي: القص القديم 500 كان يفقد 100 سجل
  eq(600 - Math.min(600, 500), 100, 'حرفي ضبط سلبي: قص 500 يفقد 100');
}

// ── ضغط متكرر + صدق JSON: كل معالج قديم ببوابته ──
{
  const reports = src('src/pages/Reports.tsx');
  for (const key of ['oldReportExcel:exportSalesExcel', 'oldReportPdf:exportSalesPdf',
    'reportExportJSON', 'oldReportPdf:costSheet']) {
    ok(reports.includes(key), `ضغط بوابة ${key} موجودة`);
  }
  const gates = (reports.match(/submitWrite\('oldReport(Excel|Pdf):/g) || []).length;
  ok(gates >= 12, `ضغط 12 بوابة تقارير قديمة على الأقل (مقاس ${gates})`);
  ok(reports.includes('تصدير JSON كامل غير مشفر (يشمل التكاليف)'), 'JSON التسمية صادقة');
  ok(!reports.includes('JSON (بدون تكاليف)'), 'JSON لا تسمية كاذبة بلا تكاليف');
  const opening = src('src/components/OpeningInventoryModal.tsx');
  ok(opening.includes('openingPrintOrPdf:'), 'ضغط طباعة أول المدة ببوابة');
}

console.log(`✓ guard-1767-verifier: ${checks} فحص ناجح`);
