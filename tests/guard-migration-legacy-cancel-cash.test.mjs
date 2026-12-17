/**
 *
 * **القاعدة:** رصيد العميل = افتتاحي + فواتير − تحصيلات − مرتجعات + كاش محتجز لم يُرَد ⇒ ٣٠٠ + ١٠٠ = ٤٠٠، والكاش المحتجز (١٠٠) بيتقرا من وسم المرتجع بعد الترقية.
 * حارس الترحيل: قاعدة قديمة فيها مرتجع ملغي والكاش فضل مع العميل (الوسمين في `notes`)،
 * والأعمدة الجديدة فاضية — زي أي تثبيت قبل الترقية.
 * المطلوب: بعد فتح القاعدة بالإصدار الجديد، الكاش المحتجز ١٠٠ والرصيد ٤٠٠.
 * بيفشل على أي إصدار بيقرا الكاش من العمود الجديد بس من غير ترحيل.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('.', import.meta.url).pathname;
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule } from './helpers/db-harness.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const now = new Date().toISOString(); const D = '2026-12-10';
const { db, userData } = loadDbModule({ tag: 'guard-mig' });
db.saveAllData({
  customers: [{ id:'c1', name:'مزارع أ', phone:'', address:'', region:'', notes:'', status:'active', openingBalance:0, createdAt:now, updatedAt:now }],
  representatives: [], products: [{ id:'p1', name:'مبيد أ', unit:'عبوة', purchasePrice:100, salePrice:150, minStock:0, currentStock:2, createdAt:now, updatedAt:now }],
  invoices: [{ id:'i1', number:'INV-1', customerId:'c1', customerName:'مزارع أ', items:[{ productId:'p1', productName:'مبيد أ', quantity:3, unitPrice:100, total:300, costAtSale:100 }], subtotal:300, discount:0, total:300, notes:'', date:D, createdAt:now, updatedAt:now }],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [{ id:'l1', productId:'p1', quantity:2, unitCost:100, receiptId:'r0', date:D, seq:1, createdAt:now }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name:'محل', phone:'', address:'', currency:'ج.م', profitPassword:'' },
  license: { activated:false, type:'trial', machineId:'' }, auditLogs: [], trialStart: now
}, { internal: true, replaceAll: true, fullRestore: true });

// صف قديم بالكتابة الخام: الحالة والكاش في النص، والأعمدة الجديدة فاضية
const dbFile = path.join(userData, 'data', 'agri-plus.db');
const con = new DatabaseSync(dbFile);
const legacyNotes = '[ملغي 2026-12-12] العميل رجع البضاعة [كاش لم يُرَد: 100.00]';
con.prepare(`INSERT OR REPLACE INTO returns (id, invoice_id, customer_id, customer_name, items_json, total, total_cost, refund_amount, date, notes, created_at, cancelled, cash_not_returned)
  VALUES ('ret1','i1','c1','مزارع أ', ?, 100, 100, 100, ?, ?, ?, 0, NULL)`)
  .run(JSON.stringify([{ productId:'p1', productName:'مبيد أ', quantity:1, unitPrice:100, total:100, costAtSale:100 }]), D, legacyNotes, now);
con.close();

const out = path.join(ROOT, 'node_modules', '.tmp', `guardmig-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { cashKeptOf, isCancelledReturn } from ${JSON.stringify(path.join(ROOT,'src/lib/returnCancel.ts'))}; export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT,'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const L = await import(out);
const opened = db.loadAllData();
const ret = opened.returns.find(r => r.id === 'ret1');
assert.ok(ret, 'المرتجع القديم لازم يتقرا');
assert.equal(L.isCancelledReturn(ret), true, 'المرتجع القديم لازم يتقرا ملغي');
const cash = L.cashKeptOf(ret);
const balance = L.getCustomerBalance(opened.customers[0], opened);
assert.equal(cash, 100, `الكاش المحتجز ضاع في الترحيل — مقاس ${cash} والمتوقع 100`);
assert.equal(balance, 400, `رصيد العميل بعد الترقية ${balance} والمتوقع 400 (300 فاتورة + 100 كاش محتجز)`);
console.log('PASS: ترحيل الكاش المحتجز — ١٠٠ محفوظ والرصيد ٤٠٠');
