// قياس أداء 1.7.52: فتح رؤوس، حفظ تفاضلي، بحث، استعلام — 50k/100k فاتورة.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadDbModule } from './helpers/db-harness.mjs';

const { db, userData } = loadDbModule({ tag: 'perf1752' });
const database = db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: now
}, { internal: true, replaceAll: true, fullRestore: true });

const items = JSON.stringify([{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100 }]);
function seed(from, to) {
  const ins = database.prepare(`INSERT OR REPLACE INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at,printed_at,sync_op_id)
    VALUES (?,?,?,?,?,300,0,300,'','2026-12-20',?,?,'','')`);
  const tx = database.transaction(() => {
    for (let i = from; i < to; i++) ins.run('inv' + i, 'INV-' + i, 'c1', 'عميل ' + (i % 1000), items, now, now);
  });
  tx();
}
const ms = (fn) => { const t = Date.now(); const r = fn(); return { ms: Date.now() - t, r }; };

for (const target of [50000, 100000]) {
  const current = Number(database.prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
  if (current < target) seed(current, target);
  const open = ms(() => db.loadAllData({ invoiceHeadersOnly: true }));
  const headers = open.r.invoices.length;
  const itemsFetch = ms(() => db.getInvoiceItems(open.r.invoices.slice(0, 2000).map(i => i.id)));
  const search = ms(() => open.r.invoices.filter(i => String(i.customerName).includes('عميل 42')).slice(0, 100));
  const query = ms(() => database.prepare("SELECT id FROM invoices WHERE customer_id='c1' ORDER BY created_at DESC LIMIT 100").all());
  const explain = database.prepare("EXPLAIN QUERY PLAN SELECT id FROM invoices ORDER BY created_at DESC LIMIT 100").all().map(r => r.detail).join(' | ');
  db.resignDbSeal(database, { force: true });
  const one = { ...open.r.invoices[0], items: itemsFetch.r[open.r.invoices[0].id], notes: 'تعديل قياس ' + target };
  const delta = ms(() => db.saveDeltaData({
    __delta: {
      tables: { invoices: { upsert: [one], deleteIds: [], total: target } },
      settings: open.r.settings, license: open.r.license, trialStart: open.r.trialStart
    },
    __writerId: 'perf'
  }, {}));
  const delta2 = ms(() => db.saveDeltaData({
    __delta: { tables: { invoices: { upsert: [{ ...one, notes: 'تعديل ثان ' + target }], deleteIds: [], total: target } }, settings: open.r.settings, license: open.r.license, trialStart: open.r.trialStart },
    __writerId: 'perf'
  }, {}));
  // منخفض ٤٤: قياس بتأكيدات — صحة الأعداد والحفظ وحدود زمن واسعة
  // (تكشف انهيار أداء لا تذبذب جهاز): فتح 100k رؤوس < 60ث، حفظ تفاضلي < 30ث.
  assert.equal(headers, target, `رؤوس ${target} كاملة`);
  assert.equal(itemsFetch.r && Object.keys(itemsFetch.r).length, 2000, 'بنود 2000 فاتورة');
  assert.ok(delta.r && delta.r.success === true, 'حفظ تفاضلي أول نجح: ' + JSON.stringify(delta.r).slice(0, 200));
  assert.ok(delta2.r && delta2.r.success === true, 'حفظ تفاضلي ثانٍ نجح');
  assert.ok(open.ms < 60000, `فتح رؤوس ${target} في ${open.ms}ms فوق حد 60ث`);
  assert.ok(delta.ms < 30000 && delta2.ms < 30000, `حفظ تفاضلي ${delta.ms}/${delta2.ms}ms فوق حد 30ث`);
  assert.ok(search.ms < 10000, `بحث ${target} في ${search.ms}ms فوق حد 10ث`);
  console.log(JSON.stringify({
    target, headers, openHeadersMs: open.ms, items2000Ms: itemsFetch.ms,
    searchMs: search.ms, searchRows: search.r.length, queryMs: query.ms,
    deltaSaveMs: delta.ms, delta2Ms: delta2.ms, delta2Ok: delta2.r && delta2.r.success === true, deltaOk: delta.r && delta.r.success === true,
    deltaError: delta.r && delta.r.error ? String(delta.r.error).slice(0, 120) : null,
    explain
  }));
}
console.log('userData', userData);

console.log('perf-1752: assertions passed (50k/100k)');
if (globalThis.__agriCheck) globalThis.__agriCheck(true, false);
