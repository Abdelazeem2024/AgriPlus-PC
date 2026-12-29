/**
 * PC-073 (قرار ١٤ ديسمبر): استعادة ملف JSON **من غير** حقل مقاس الورق تسيب المقاس الحالي،
 * والحقل الغايب مش بيمسحه. (القياس: A5 محفوظ ⇒ استيراد ملف قديم بلا الحقل ⇒ لازم يفضل A5.)
 */
import assert from 'node:assert/strict';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-14';
const base = { customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], trialStart: D };
db.saveAllData({ ...base, settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '', invoicePaperSize: 'A5' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } });
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
eq('١) المقاس محفوظ A5 قبل الاستيراد', db.loadAllData().settings?.invoicePaperSize, 'A5');
// ملف قديم: settings بلا invoicePaperSize
const legacy = JSON.stringify({ ...base, settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } });
const res = db.importJson(legacy, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
console.log('  نتيجة الاستيراد:', JSON.stringify({ success: res && res.success }).slice(0, 100));
eq('٢) الاستيراد نجح', res && res.success, true);
eq('٣) المقاس فضل A5 (الغياب ما مسحوش)', db.loadAllData().settings?.invoicePaperSize, 'A5');
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
