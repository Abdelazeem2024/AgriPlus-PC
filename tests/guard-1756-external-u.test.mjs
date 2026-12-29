/**
 * 1.7.56 مراجعة خارجية U01,U02,U03,U04,U05/U08,U07,U09,U10,U11,U12
 * + حذف أرشيف win-unpacked من سير العمل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const { db, work } = loadArchiveModule({ tag: 'guard-1756-u' });
let checks = 0;
const eq = (got, want, label) => { checks++; assert.equal(got, want, `${label}: متوقع ${want} مقاس ${got}`); };
const ok = (cond, label) => { checks++; assert.ok(cond, label); };
const clone = (v) => JSON.parse(JSON.stringify(v));

// U01: availableFrom يصمد حفظًا وتصديرًا واستيرادًا
const payload = basePayload();
payload.settings.logo = 'data:image/png;base64,iVBORw0KGgo=';
payload.inventoryLayers = [{ id: 'l-ret', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'r1', date: '2026-10-01', availableFrom: '2026-10-02', seq: 2, createdAt: payload.invoices[0].createdAt }];
let res = db.saveAllData(clone(payload), { internal: true, replaceAll: true, fullRestore: true });
ok(res && res.success, 'زرع U01: ' + JSON.stringify(res));
let loaded = db.loadAllData();
eq((loaded.inventoryLayers || []).find((l) => l.id === 'l-ret')?.availableFrom, '2026-10-02', 'U01 availableFrom بعد الحفظ والتحميل');
const exportPath = path.join(work, 'full.json');
const progressPhases = [];
res = db.exportJsonToFile(exportPath, { mode: 'full', onProgress: (i) => progressPhases.push(i) });
ok(res && res.success, 'U03 تصدير ملف: ' + JSON.stringify(res));
ok(progressPhases.length > 3 && progressPhases.at(-1).progress === 100, 'U03 تقدم التصدير مراحل وينتهي 100');
const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
eq((exported.inventoryLayers || []).find((l) => l.id === 'l-ret')?.availableFrom, '2026-10-02', 'U01 availableFrom في ملف التصدير');
ok(exported.exportMeta && exported.exportMeta.digest, 'U03 بصمة التصدير موجودة');

// U04/U02: استيراد كامل بتقدم، ثم منقّح ببوابة قبل الكتابة
const importPhases = [];
res = db.importJsonFromFile(exportPath, { destructiveConfirmed: true, onProgress: (i) => importPhases.push(i) });
ok(res && res.success, 'U04 استيراد كامل: ' + JSON.stringify(res).slice(0, 400));
ok(importPhases.some((p) => p.phase === 'staging') && importPhases.some((p) => p.phase === 'apply'), 'U04 مراحل تقدم الاستيراد');
loaded = db.loadAllData();
eq((loaded.inventoryLayers || []).find((l) => l.id === 'l-ret')?.availableFrom, '2026-10-02', 'U01 availableFrom بعد الاستيراد');

const sanPath = path.join(work, 'sanitized.json');
res = db.exportJsonToFile(sanPath, { mode: 'sanitized' });
ok(res && res.success, 'تصدير منقّح: ' + JSON.stringify(res));
const sanFile = JSON.parse(fs.readFileSync(sanPath, 'utf8'));
eq(sanFile.settings.logo, payload.settings.logo, 'U12 الشعار يبقى في المنقّح');
const beforeSan = db.loadAllData();
res = db.importJsonFromFile(sanPath, { destructiveConfirmed: true });
ok(res && res.needsImportConfirmation && (res.confirmationKinds || []).includes('sanitized'), 'U02 بوابة منقّح قبل الكتابة');
ok(/منقّح/.test(res.message) && /غير معروفة/.test(res.message), 'U02 تحذير مسمّى');
eq(db.loadAllData().invoices.length, beforeSan.invoices.length, 'U02 لا كتابة قبل التأكيد');
res = db.importJsonFromFile(sanPath, { destructiveConfirmed: true, sanitizedConfirmed: true });
ok(res && res.success, 'U02 استيراد منقّح بعد التأكيد: ' + JSON.stringify(res).slice(0, 400));
ok(res.safetyCopyPath && fs.existsSync(res.safetyCopyPath), 'U02 نسخة أمان محفوظة ومسمّاة: ' + res.safetyCopyPath);
ok(/kept-before-sanitized-import-/.test(res.safetyCopyPath), 'U02 اسم نسخة الأمان لا يمسحه التنظيف');

// إعادة زرع نظيفة لباقي البنود
res = db.saveAllData(clone(basePayload()), { internal: true, replaceAll: true, fullRestore: true });
ok(res && res.success, 'إعادة زرع: ' + JSON.stringify(res));

// U07: صف null عربي في كل قسم (باب نصي)
for (const section of ['customers', 'products', 'invoices', 'collections', 'returns', 'stockReceipts', 'payments', 'expenses']) {
  const bad = clone(basePayload());
  bad[section] = [null];
  const r = db.importJson(JSON.stringify(bad), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(r && r.success === false, `U07 رفض null في ${section}`);
  ok(!/Cannot read properties/.test(String(r.message || r.error || '')), `U07 لا إنجليزي خام في ${section}: ${r.message || r.error}`);
  ok(/صف/.test(String(r.message || r.error || '')), `U07 رسالة عربية تسمي الصف في ${section}`);
}

// U12: بلا بصمة = تأكيد صريح قبل الكتابة
const legacy = clone(basePayload());
delete legacy.exportMeta;
res = db.importJson(JSON.stringify(legacy), [], {});
ok(res && res.needsImportConfirmation && (res.confirmationKinds || []).includes('noFingerprint'), 'U12 بوابة غياب البصمة');
ok(/المعدّل يدوياً لا يُستورد/.test(res.message), 'U12 جملة الملف المعدّل يدوياً');

// U11: فروق قبل الاستيراد (مرتجع 150 خصم 3 + مدفوع عند الاستلام 200)
const diff = clone(basePayload());
diff.returns = [{ id: 'ret-diff', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150 }],
  total: 150, discount: 3, refundAmount: 0, date: '2026-11-03', notes: '', createdAt: diff.invoices[0].createdAt }];
diff.representatives = [{ id: 'rep1', name: 'مندوب', phone: '', company: 'شركة', region: '', notes: '', openingBalance: 0, createdAt: diff.invoices[0].createdAt, updatedAt: diff.invoices[0].createdAt }];
diff.stockReceipts = [{ id: 'sr1', representativeId: 'rep1', representativeName: 'مندوب',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitCost: 100 }],
  totalValue: 200, paidAmount: 200, date: '2026-11-01', notes: '', createdAt: diff.invoices[0].createdAt }];
res = db.importJson(JSON.stringify(diff), [], { noFingerprintConfirmed: true });
ok(res && res.needsImportConfirmation && (res.confirmationKinds || []).includes('differences'), 'U11 بوابة فروق: ' + JSON.stringify(res).slice(0, 300));
ok(/147/.test(res.message), 'U11 فرق المرتجع 150 ← 147 مسمّى');
ok(/مدفوع عند الاستلام/.test(res.message), 'U11 تحويل المدفوع عند الاستلام مسمّى');
res = db.importJson(JSON.stringify(diff), [], { noFingerprintConfirmed: true, differencesConfirmed: true });
ok(res && res.success, 'U11 استيراد بعد تأكيد الفروق: ' + JSON.stringify(res).slice(0, 300));
loaded = db.loadAllData();
eq(Number((loaded.returns || []).find((r) => r.id === 'ret-diff')?.total), 147, 'U11 إجمالي المرتجع بعد التأكيد 147');

// U05/U08: حذف فاتورة بتحصيل تفاضليًا يبقي الفجوة المقصودة بتحذير مسمّى
res = db.saveAllData(clone(basePayload()), { internal: true, replaceAll: true, fullRestore: true });
ok(res && res.success, 'زرع U05');
const delta = { __delta: { tables: {
  invoices: { upsert: [], deleteIds: ['i1'], total: 0 },
  collections: { upsert: [], deleteIds: [], total: 1 }
}, settings: basePayload().settings, license: basePayload().license, trialStart: basePayload().trialStart } };
res = db.saveAllData(delta, {});
ok(res && res.success, 'U05 حذف تفاضلي لفاتورة بتحصيل لا يُرفض: ' + JSON.stringify(res).slice(0, 300));
ok((res.warnings || []).some((w) => /بلا فاتورة/.test(w) && /100/.test(w)), 'U08 تحذير يسمي المبلغ والفجوة: ' + JSON.stringify(res.warnings));
loaded = db.loadAllData();
eq((loaded.collections || []).length, 1, 'U05 التحصيل باقٍ');
eq((loaded.invoices || []).length, 0, 'U05 الفاتورة محذوفة');

// U10: أقدم نشاط من MIN القاعدة لا من القائمة المقصوصة
res = db.saveAllData(clone(basePayload()), { internal: true, replaceAll: true, fullRestore: true });
ok(res && res.success, 'زرع U10');
const live = db.liveDatabase();
live.prepare("INSERT INTO stock_movements (id, product_id, product_name, type, quantity, reference, date, notes) VALUES ('sm-old','p1','مبيد','in',1,'','2019-05-06','قديم')").run();
db.resignDbSeal(live, { force: true });
loaded = db.loadAllData();
eq(loaded.oldestActivityDate, '2019-05-06', 'U10 أقدم نشاط من القاعدة');

// U09: أزرار اختيار الغموض في كل حقل مبلغ بلا قراءة مختارة مسبقًا
const numberInput = fs.readFileSync(path.join(process.cwd(), 'src/components/NumberInput.tsx'), 'utf8');
ok(/ambiguous/.test(numberInput) && /choice/.test(numberInput), 'U09 مكوّن الاختيار موجود');
ok(numberInput.includes('if (!showStored && !read.ambiguous) return field;'), 'U09 الاختيار يظهر بلا showStored عند الغموض');
ok(numberInput.includes('data-ambiguous-choice'), 'U09 أزرار اختيار الغموض مرسومة');
const opening = fs.readFileSync(path.join(process.cwd(), 'src/components/OpeningInventoryModal.tsx'), 'utf8');
ok(!/alert\([^)]*غامض/.test(opening), 'U09 لا تنبيه غموض بلا أزرار في الجرد الافتتاحي');

// سير العمل: المثبّت فقط
const workflow = fs.readFileSync(path.join(process.cwd(), '.github/workflows/build-windows.yml'), 'utf8');
ok(!/Upload unpacked|AgriPlus-Windows-unpacked|Compress-Archive/.test(workflow), 'لا أرشيف unpacked في سير العمل');
ok(/Upload installer/.test(workflow) && /artifacts\/\*\.exe/.test(workflow), 'رفع المثبّت باقٍ');

console.log(`guard-1756-external-u: ${checks} فحص ناجح`);
