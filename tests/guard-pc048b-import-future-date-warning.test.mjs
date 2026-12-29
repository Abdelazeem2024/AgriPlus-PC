/**
 * PC-048 (مقاس المشرف على f82bb928f4f9): الاستيراد كان بيقبل مستند بتاريخ مستقبلي **بصامت**.
 * الشاشة بتحذّر وتطلب تأكيد، والاستيراد لأ — فملف من جهاز ساعته غلط بيدخل الأرصدة في شهر لسه
 * ما جاش بلا كلمة.
 *
 * الحكم: **تحذير واحد يسمّي العدد والأنواع**، مش رفض (الاستيراد مسار استرجاع بيانات). الحارس
 * بيمرّ من `db.importJson` نفسه — نفس الباب اللي زر الاستيراد بينده.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadDbModule } from './helpers/db-harness.mjs';

const NOW = '2026-12-11T10:00:00.000Z';
// تاريخ مستقبلي نسبي لليوم — تاريخ ثابت كان هيبقى ماضي ويكسر الحارس (date bomb).
const FUTURE_DATE = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
// `loadDbModule` بيحمّل `electron/db.cjs` من `process.cwd()` — فبنشتغل من جذر الشجرة المطلوبة،
// وإلا `AGRI_TREE` ما بيتأثرش والقياس يبقى على الشجرة الحالية في الحالتين.
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const START_CWD = process.cwd();
if (ROOT !== START_CWD) process.chdir(ROOT);
const { db } = loadDbModule({ tag: 'pc048import' });
if (ROOT !== START_CWD) process.chdir(START_CWD);

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const fixture = {
  customers: [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
  representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: NOW
};
db.initDatabase();
db.saveAllData(fixture);
try { db.resignDbSeal(db.initDatabase()); } catch { /* البناء القديم بلا ختم */ }

const exported = JSON.parse(db.exportJson());
// ملف جاي من جهاز ساعته غلط: فاتورة وتحصيل بتاريخ ٢٠٢٧
const payload = JSON.parse(JSON.stringify(exported)); delete payload.exportMeta; // ملف قديم بلا بصمة: مسار التحذير لا الرفض
// العميل والصنف لازم يكونوا في الملف نفسه (بوابة «مستند لعميل غير موجود» بترفض غيره).
payload.customers = [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }];
payload.products = [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 40, salePrice: 100, minStock: 0, currentStock: 10, createdAt: NOW, updatedAt: NOW }];
payload.invoices = [{
  id: 'i1', number: 'INV-FUT', customerId: 'c1', customerName: 'مزارع', date: FUTURE_DATE,
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100, costAtSale: 40 }],
  subtotal: 100, discount: 0, total: 100, notes: '', createdAt: NOW, updatedAt: NOW
}];
payload.collections = [{ id: 'k1', customerId: 'c1', customerName: 'مزارع', amount: 50, invoiceId: 'i1', date: FUTURE_DATE, notes: '', createdAt: NOW }];

const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
console.log('  رد الاستيراد:', JSON.stringify(res).slice(0, 220));
const warnings = (res && Array.isArray(res.warnings)) ? res.warnings : [];
const note = warnings.find((w) => /بعد النهارده/.test(String(w))) || '';
console.log('  نتيجة الاستيراد:', JSON.stringify({ success: !!(res && res.success), warnings: warnings.length }).slice(0, 160));
console.log('  سطر التحذير:', note.slice(0, 200));
eq('١) الاستيراد نجح (مسار استرجاع بيانات، مش رفض)', !!(res && res.success), true);
eq('٢) وفيه تحذير بتاريخ مستقبلي', note.length > 0, true);
eq('٣) والتحذير بيعدّ المستندين', /2 مستند/.test(note), true);
eq('٣ب) وبيسمّي الأنواع', /فواتير/.test(note) && /تحصيلات/.test(note), true);

// ملف بلا تواريخ مستقبلية ⇒ مفيش التحذير ده
const cleanPayload = JSON.parse(JSON.stringify(exported)); delete cleanPayload.exportMeta;
cleanPayload.invoices = [{ ...payload.invoices[0], id: 'i2', number: 'INV-OK', date: '2026-12-01' }];
cleanPayload.collections = [];
const resClean = db.importJson(JSON.stringify(cleanPayload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
const cleanNote = ((resClean && resClean.warnings) || []).find((w) => /بعد النهارده/.test(String(w))) || '';
eq('٤) ملف بتواريخ ماضية ⇒ مفيش تحذير مستقبلي', cleanNote, '');

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
