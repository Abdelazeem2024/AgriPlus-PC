/**
 * PC-036: استيراد JSON لازم يرفض الكميات السالبة والإجماليات غير المتسقة.
 *
 * **القاعدة:** الاستيراد يرفض الكميات السالبة والإجمالي اللي ما يطابقش سطوره، وما بيكتبش صف واحد.
 */
import assert from 'node:assert/strict';
import { loadDbModule } from './helpers/db-harness.mjs';
const now = new Date().toISOString(); const D = now.slice(0,10);
const { db } = loadDbModule({ tag: 'guard-pc036' });
const base = { customers:[{id:'c1',name:'مزارع أ',phone:'',address:'',region:'',notes:'',status:'active',openingBalance:0,createdAt:now,updatedAt:now}],
 representatives:[], products:[{id:'p1',name:'مبيد أ',unit:'عبوة',purchasePrice:100,salePrice:150,minStock:0,currentStock:5,createdAt:now,updatedAt:now}],
 invoices:[], collections:[], returns:[], stockReceipts:[], inventoryLayers:[], representativeReturns:[], payments:[], stockMovements:[], openingInventoryDocs:[], openingInventoryAdjustments:[],
 settings:{name:'محل',phone:'',address:'',currency:'ج.م',profitPassword:''}, license:{activated:false,type:'trial',machineId:''}, auditLogs:[], trialStart: now };
db.saveAllData(JSON.parse(JSON.stringify(base)), { internal:true, replaceAll:true, fullRestore:true });
const bad = JSON.parse(JSON.stringify(base));
bad.invoices = [{ id:'i-bad', number:'INV-BAD', customerId:'c1', customerName:'مزارع أ', items:[{ productId:'p1', productName:'مبيد أ', quantity:-5, unitPrice:100, total:-500 }], subtotal:-500, discount:0, total:999999, notes:'', date:D, createdAt:now, updatedAt:now }];
const res = db.importJson(JSON.stringify(bad), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
const after = db.loadAllData();
assert.equal(res && res.success, false, 'الاستيراد قبل ملف بكميات سالبة — المفروض يترفض');
assert.equal((after.invoices||[]).length, 0, 'صفوف اتستوردت من ملف مرفوض');
console.log('PASS: PC-036 — الاستيراد بيرفض السلبيات والإجمالي غير المتسق');
