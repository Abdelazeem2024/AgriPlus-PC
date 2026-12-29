/**
 * PC-031 (قرار ١٤ ديسمبر، النسخة النهائية — «مفيش تشفير، فمفيش نسخة دائمة»):
 * النسخة المؤقتة قبل الاستيراد بتتمسح فوراً بعد نجاحه، ومفيش أي `.db` خام ولا `-wal`/`-shm`
 * يتيمة على القرص بعد أي عملية ناجحة. ونسخة قديمة من تشغيل سابق تتمسح عند بدء التطبيق.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
const base = { customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D };
db.saveAllData(base);
const r1 = db.importJson(JSON.stringify({ ...base, customers: [{ ...base.customers[0], name: 'عميل أ' }] }), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
const r2 = db.importJson(JSON.stringify({ ...base, customers: [{ ...base.customers[0], name: 'عميل ب' }] }), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
console.log(`  استيراد ١: ${r1.success} · استيراد ٢: ${r2.success} · رسالة: ${JSON.stringify(String(r2.message || '').slice(0, 120))}`);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
eq('١) الاستيرادان نجحوا', [r1.success, r2.success], [true, true]);
const dbPath = db.getDbPath ? db.getDbPath() : null;
const dir = dbPath ? path.join(path.dirname(dbPath), 'pre-import-backups') : null;
const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir) : [];
console.log(`  مجلد النسخ: ${dir} · الملفات: ${JSON.stringify(files)}`);
eq('٢) صفر نسخ .db خام بعد نجاح الاستيراد', files.filter(f => /\.db$/.test(f)).length, 0);
eq('٣) ومفيش wal/shm يتيمة', files.filter(f => /-(wal|shm)$/.test(f)).length, 0);
// نسخة خلّفها تشغيل سابق (ومعاها wal يتيمة) ⇒ تتمسح عند بدء التطبيق
if (dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pre-json-import-2026-12-01.db'), Buffer.from('x'));
  fs.writeFileSync(path.join(dir, 'pre-json-import-2026-12-01.db-wal'), Buffer.from('x'));
}
const startup = db.purgeStalePreImportBackups ? db.purgeStalePreImportBackups() : { removed: 0 };
const afterStartup = dir && fs.existsSync(dir) ? fs.readdirSync(dir) : [];
eq('٤) نسخة تشغيل سابق اتمسحت عند الإقلاع', afterStartup.length, 0);
eq('٥) ودالة الإقلاع قالت كم ملف اتمسح (٢)', Number(startup.removed || 0) >= 2, true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
