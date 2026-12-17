/**
 * PC-029 (مراجعة ١٤ ديسمبر): وسم المبلغ الغامض على **سطر واحد** في الفاتورة.
 * مقاس العيب: فاتورة ببندين (١٠٠ و١٥٠) ووسم واحد على سعر البند الأول ⇒ التحميل كان بيكتب
 * النص الخام على **كل** بنود الصف، فسعر البند اللي ما اتوسمش يتمسح ويبقى «1.500».
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-10';
const payload = () => ({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [], products: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
    items: [
      { productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 100, total: 100 },
      { productId: 'p2', productName: 'سماد ب', quantity: 1, unitPrice: 150, total: 150 }
    ],
    subtotal: 250, discount: 0, total: 250, notes: '', date: D, createdAt: D, updatedAt: D
  }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
});
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

assert.equal(db.saveAllData(payload()).success, true);
const writeMark = (field) => {
  db.closeDb();
  const raw = new DatabaseSync(db.getDbPath());
  raw.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(
    'ambiguous_money_marks',
    JSON.stringify([{ table: 'invoices', id: 'i1', fields: [{ field, raw: '1.500' }] }])
  );
  raw.close();
  db.initDatabase();
  return (db.loadAllData().invoices || [])[0].items;
};

// ١) وسم قديم بلا رقم سطر: السطر الأول بس، والتاني بيفضل سعره
let items = writeMark('items.unitPrice');
eq('١) البند الموسوم واخد النص الخام', String(items[0].unitPrice), '1.500');
eq('٢) البند اللي ما اتوسمش سعره ما اتمسحش', Number(items[1].unitPrice), 150);
eq('٣) مفيش تسريب للسطر التاني', String(items[1].unitPrice) === '1.500', false);

// ٢) وسم مرقّم: بيخص السطر اللي رقمه في الوسم، مش السطر الأول
items = writeMark('items[1].unitPrice');
eq('٤) الوسم المرقّم راح للسطر التاني', String(items[1].unitPrice), '1.500');
eq('٥) والسطر الأول فضل ١٠٠', Number(items[0].unitPrice), 100);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-029 guard: ${pass} passed, ${fail} failed`);
