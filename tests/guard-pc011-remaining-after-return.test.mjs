/**
 * PC-011: «المتبقي على الفاتورة» على الورق لازم ينزل بقيمة المرتجعات.
 *
 * **القاعدة:** المتبقي على الفاتورة = إجماليها − مرتجعاتها ⇒ ٢٠٠ − ١٠٠ = ١٠٠ (مش ٢٠٠).
 */
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
import { loadDbModule } from './helpers/db-harness.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const now = new Date().toISOString(); const D = now.slice(0,10);
const { db } = loadDbModule({ tag: 'guard-pc011' });
db.saveAllData({ customers:[{id:'c1',name:'مزارع أ',phone:'',address:'',region:'',notes:'',status:'active',openingBalance:0,createdAt:now,updatedAt:now}],
 representatives:[], products:[{id:'p1',name:'مبيد أ',unit:'عبوة',purchasePrice:100,salePrice:150,minStock:0,currentStock:5,createdAt:now,updatedAt:now}],
 invoices:[{id:'i1',number:'INV-1',customerId:'c1',customerName:'مزارع أ',items:[{productId:'p1',productName:'مبيد أ',quantity:2,unitPrice:100,total:200,costAtSale:100}],subtotal:200,discount:0,total:200,notes:'',date:D,createdAt:now,updatedAt:now}],
 collections:[], returns:[{id:'ret1',invoiceId:'i1',customerId:'c1',customerName:'مزارع أ',items:[{productId:'p1',productName:'مبيد أ',quantity:1,unitPrice:100,total:100,costAtSale:100}],total:100,totalCost:100,refundAmount:0,date:D,notes:'',createdAt:now}],
 stockReceipts:[], inventoryLayers:[], representativeReturns:[], payments:[], stockMovements:[], openingInventoryDocs:[], openingInventoryAdjustments:[],
 settings:{name:'محل',phone:'',address:'',currency:'ج.م',profitPassword:''}, license:{activated:false,type:'trial',machineId:''}, auditLogs:[], trialStart: now }, { internal:true, replaceAll:true, fullRestore:true });
const out = path.join(ROOT,'node_modules','.tmp',`g011-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out),{recursive:true});
esbuild.buildSync({ stdin:{ contents:`export { buildInvoiceSheet } from ${JSON.stringify(path.join(ROOT,'src/lib/invoicePrint.ts'))};`, resolveDir: ROOT, loader:'ts' }, bundle:true, format:'esm', platform:'node', outfile: out, logLevel:'silent', loader:{'.ttf':'dataurl','.woff':'dataurl','.woff2':'dataurl','.png':'dataurl','.svg':'text'} });
const L = await import(out);
const d = db.loadAllData();
const sheet = JSON.stringify(L.buildInvoiceSheet(d.invoices[0], d));
assert.ok(/متبقي عليها 100/.test(sheet), 'الورقة لازم تطبع «متبقي عليها 100» بعد مرتجع ١٠٠ على فاتورة ٢٠٠ — مش ٢٠٠');
console.log('PASS: PC-011 — المتبقي على الورق بعد المرتجع = 100');
