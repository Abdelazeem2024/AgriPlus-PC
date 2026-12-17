/**
 * AGP-046 — حفظ عادي ما يقدرش يكتب سر الأرباح (نصاً أو هاشاً)
 * =========================================================
 * مقاس ١٧ ديسمبر على طبقة البيانات: بعد ما المحل عيّن سراً حقيقياً، أي حفظ عادي جاي بحمولة
 * فيها `profitPassword` نصاً أو `settingsPasswordHash` هاشاً **ما بيغيّرش** السر المخزَّن.
 *
 * التشغيل: node tests/guard-agp046-save-cannot-write-profit-secret.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const base = (settings) => ({
  customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
  stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', ...settings },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { DatabaseSync } = await import('node:sqlite');
const storedHash = () => { const raw = new DatabaseSync(db.getDbPath(), { readOnly: true }); const v = String(raw.prepare('SELECT profit_password AS v FROM settings WHERE id = 1').get()?.v || ''); raw.close(); return v; };
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\n١) تعيين أول لسر حقيقي');
db.saveAllData(base({ profitPassword: 'first-real-secret' }));
const h1 = storedHash();
console.log('   الهاش المخزَّن: ' + h1.slice(0, 24) + '…');
check('السر اتخزّن كـهاش مش نص', h1.length > 20 && !h1.includes('first-real-secret'), h1.slice(0, 40));

console.log('\n٢) حفظ عادي بحمولة فيها هاش مختلف — ما يلمسش السر');
db.saveAllData(base({ settingsPasswordHash: 'f'.repeat(64), name: 'اسم جديد' }));
const h2 = storedHash();
console.log('   بعد الحفظ: ' + h2.slice(0, 24) + '…');
check('السر المخزَّن ما اتغيّرش', h2 === h1, h2.slice(0, 40) + ' vs ' + h1.slice(0, 40));
check('وباقي الإعدادات اتحفظت (الحفظ مش اترفض)', (() => { const raw = new DatabaseSync(db.getDbPath(), { readOnly: true }); const v = String(raw.prepare('SELECT name AS v FROM settings WHERE id = 1').get()?.v || ''); raw.close(); return v === 'اسم جديد'; })());

console.log('\n٣) وحفظ عادي بنص سرّي — ما يكتبهوش كأنه السر');
db.saveAllData(base({ profitPassword: '1234' }));
const h3 = storedHash();
check('السر القديم لسه هو', h3 === h1, h3.slice(0, 40));

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
