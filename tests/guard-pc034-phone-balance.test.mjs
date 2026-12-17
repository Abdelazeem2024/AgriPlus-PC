/**
 * PC-034 (مراجعة ١٤ ديسمبر): رصيد الهاتف = رصيد البرنامج بنفس المعادلة.
 * مقاس العيب: `getCustomerBalance = 700` و`syncQueue.balances = 500` — الفرق ٢٠٠ = مرتجع ملغي ١٥٠
 * + كاش محتجز ٥٠. يعني الهاتف بيحسب المرتجع الملغي وبيتجاهل الكاش اللي فضل مع العميل.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
const { boot, importTs } = await import('./helpers/repro/_harness.mjs');
const ROOT = process.cwd();
const requireFromRoot = createRequire(path.join(ROOT, 'package.json'));
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-01';
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 500, createdAt: D, updatedAt: D }],
  representatives: [], products: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [], subtotal: 300, discount: 0, total: 300, notes: '', date: D, createdAt: D, updatedAt: D }],
  collections: [],
  returns: [
    { id: 'ret-live', invoiceId: 'i1', customerId: 'c1', customerName: 'عميل', items: [], total: 100, totalCost: 60, refundAmount: 0, date: '2026-12-05', notes: '', createdAt: D },
    { id: 'ret-cancelled', invoiceId: 'i1', customerId: 'c1', customerName: 'عميل', items: [], total: 150, totalCost: 90, refundAmount: 0, date: '2026-12-06', notes: '', cancelled: true, createdAt: D },
    { id: 'ret-kept', invoiceId: 'i1', customerId: 'c1', customerName: 'عميل', items: [], total: 50, totalCost: 30, refundAmount: 0, cashNotReturned: 50, date: '2026-12-07', notes: '', createdAt: D }
  ],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
});
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const data = db.loadAllData();
const L = await importTs(ROOT, 'src/lib/accounting.ts');
const program = L.getCustomerBalance(data.customers.find(c => c.id === 'c1'), data);
const q = requireFromRoot(path.join(ROOT, 'electron', 'sync', 'syncQueue.cjs'));
const { DatabaseSync } = await import('node:sqlite');
const raw = new DatabaseSync(db.getDbPath(), { readOnly: true });
const phone = (q.balances(raw) || [])[0] || {};
raw.close();
eq('١) البرنامج: ٥٠٠ + ٣٠٠ − (١٠٠ + ٥٠ سارية) + ٥٠ كاش محتجز', program, 700);
eq('٢) الهاتف بيطلع نفس الرقم', phone.balance, program);
eq('٣) المرتجع الملغي خارج حساب الهاتف', Math.abs(Number(phone.balance) - 500) > 0.005, true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-034 guard: ${pass} passed, ${fail} failed`);
