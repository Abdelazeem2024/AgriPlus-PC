/**
 * AGP-072 — الوضع الآمن ما يسمحش بحفظ يمسح المحل
 * =============================================
 * في الوضع الآمن الشاشات ما بتحمّلش بيانات، فأي حفظ بحمولة فاضية كان يمسح المحل ويقول «نجاح».
 * القياس: قاعدة فيها فواتير + حمولة فاضية + `AGRI_OPEN_GUARD_FORCE=safe` ⇒ الحفظ مرفوض
 * والصيانة على حالها. وبنفس الحمولة بلا الوضع الآمن ⇒ الحفظ بيمشي (المنع مش شامل).
 *
 * التشغيل: node tests/guard-agp072-safe-mode-refuses-wipe.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const seed = (n) => ({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: Array.from({ length: n }, (_, i) => ({ id: 'i' + i, number: 'INV-' + i, customerId: 'c1', customerName: 'عميل', items: [], subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-12-02', createdAt: now, updatedAt: now })),
  collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };
const { DatabaseSync } = await import('node:sqlite');
// العدّ من القرص نفسه — مش من ذاكرة الستور، عشان نثبت إن الملف ما اتمسحش.
const count = () => { const raw = new DatabaseSync(db.getDbPath(), { readOnly: true }); const n = Number(raw.prepare('SELECT COUNT(*) AS n FROM invoices').get().n || 0); raw.close(); return n; };

db.saveAllData(seed(3));
check('التهيئة: ٣ فواتير', count() === 3, 'count=' + count());

console.log('\n١) الوضع الآمن + حفظ عادي (مش ممسوح) — لازم يترفض بالوضع الآمن نفسه');
process.env.AGRI_OPEN_GUARD_FORCE = 'safe';
// الحمولة فيها كل الفواتير (مفيش مسح) وبتغيّر الإعدادات بس — فلو الحفظ اترفض، السبب هو
// الوضع الآمن وحده، مش بوابة «مسح البيانات».
const payload = seed(3);
payload.settings = { ...payload.settings, name: 'اسم جديد' };
const res = db.saveAllData(payload);
console.log('   نتيجة الحفظ: ' + JSON.stringify(res).slice(0, 200));
check('الحفظ اترفض', res && res.success === false, JSON.stringify(res).slice(0, 120));
check('والسبب مسمّى «الوضع الآمن» مش حاجة تانية', /الوضع الآمن/.test(JSON.stringify(res)), JSON.stringify(res).slice(0, 160));
check('والفواتير ما اتمسحتش (٣)', count() === 3, 'count=' + count());

console.log('\n١ب) ولو الحمولة ممسوحة، الحماية كمان شغالة (بلا اعتماد على وضع آمن)');
delete process.env.AGRI_OPEN_GUARD_FORCE;
const empty = { customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [], settings: {}, license: {}, auditLogs: [] };
const resWipe = db.saveAllData(empty);
check('حفظ يمسح كل الفواتير اترفض', resWipe && resWipe.success === false, JSON.stringify(resWipe).slice(0, 120));
check('والفواتير لسه ٣', count() === 3, 'count=' + count());

console.log('\n٢) نفس الحفظ بلا وضع آمن — بيمشي (المنع مش شامل)');
const res2 = db.saveAllData(seed(3));
console.log('   نتيجة الحفظ: ' + JSON.stringify(res2).slice(0, 160));
check('الحفظ العادي نجح', res2 && res2.success !== false, JSON.stringify(res2).slice(0, 120));

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
