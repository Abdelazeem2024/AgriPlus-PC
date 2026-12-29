/**
 * PC-030 (قرار ١٤ ديسمبر): تصدير JSON ما يحملش أي أثر لتجزئة كلمة مرور الأرباح،
 * والاستيراد بيعمل بملف من غيرها من غير ما يقع.
 */
import assert from 'node:assert/strict';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-14';
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '1234' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
});
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const json = db.exportJson();
console.log('  أول ١٢٠ حرف من الإعدادات:', JSON.stringify(String(json).slice(0, 0)));
eq('١) التصدير مافيهوش settingsPasswordHash', /settingsPasswordHash/.test(json), false);
eq('٢) ولا تجزئة scrypt', /scrypt:/i.test(json), false);
eq('٣) ولا كلمة السر نصاً', /"profitPassword"\s*:\s*"[^"]+"/.test(json), false);
// الاستيراد بملف من غير الحقل
const res = db.importJson(json, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
console.log('  نتيجة الاستيراد:', JSON.stringify({ success: res && res.success }).slice(0, 120));
eq('٤) الاستيراد نجح بملف بلا حقل كلمة السر', res && res.success, true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
