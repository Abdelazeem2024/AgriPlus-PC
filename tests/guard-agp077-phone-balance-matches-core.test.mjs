/**
 * AGP-077 — رصيد الهاتف (SQL) = رصيد النواة، حتى مع مستند تالف
 * ===========================================================
 * مقاس ١٧ ديسمبر: نفس القاعدة، نفس العميل، وفيها فاتورة سطورها مش مقروءة (تالفة).
 * `syncQueue.balances` (اللي الهاتف بيقرا منه) لازم يقول نفس رقم `getCustomerBalance` في النواة.
 *
 * التشغيل: node tests/guard-agp077-phone-balance-matches-core.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
// تهيئة مقاومة: لو الختم اتغيّر من تشغيل سابق في نفس المجلد، نعيد التوقيع ونحاول تاني.
const seedOnce = (payload) => { const r = db.saveAllData(payload); if (r && r.success === false) { try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ } return db.saveAllData(payload); } return r; };
seedOnce({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [
    { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 300, total: 600, costAtSale: 100 }], subtotal: 600, discount: 0, total: 600, notes: '', date: '2026-12-02', createdAt: now, updatedAt: now },
    { id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'عميل', items: [], subtotal: 1500, discount: 0, total: 1500, notes: '', date: '2026-12-03', createdAt: now, updatedAt: now }
  ],
  collections: [{ id: 'k1', customerId: 'c1', customerName: 'عميل', amount: 200, date: '2026-12-04', notes: '', createdAt: now }],
  returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
// تلف حقيقي على القرص
{
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(db.getDbPath());
  raw.prepare('UPDATE invoices SET items_json = ? WHERE id = ?').run('[{"productId":"p1","qua', 'i2');
  raw.close();
  db.resignDbSeal(db.initDatabase());
}
const accOut = path.join(ROOT, 'node_modules', '.tmp', `acc77-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: accOut, logLevel: 'silent' });
const ACC = await import(accOut);
const queue = require(path.join(ROOT, 'electron/sync/syncQueue.cjs'));
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

const data = db.loadAllData();
const core = ACC.getCustomerBalance(data.customers.find((c) => c.id === 'c1'), data);
let phone = null, err = '';
try {
  const res = queue.balances(db.initDatabase());
  const row = Array.isArray(res) ? res.find((r) => String(r.id || r.customerId || '') === 'c1') : (res && (res.c1 || (res.customers || []).find((r) => String(r.id) === 'c1')));
  phone = row ? Number(row.balance ?? row.amount ?? row.value) : null;
} catch (e) { err = String(e && e.message).slice(0, 160); }
console.log('   النواة=' + core + ' · الهاتف=' + phone + (err ? ' · خطأ: ' + err : ''));
check('رصيد الهاتف مقروء', phone !== null && Number.isFinite(phone), err || String(phone));
check('ورصيد الهاتف = رصيد النواة', phone !== null && Math.abs(Number(phone) - Number(core)) < 0.005, phone + ' vs ' + core);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
