/**
 * PC-008: تحصيل غير مربوط بفاتورة لازم يظهر على ورقة الفاتورة كـ«دفعات على الحساب».
 *
 * **القاعدة:** تحصيل غير مربوط بفاتورة بيتطبع على ورقة الفاتورة كـ«دفعات على الحساب» — لا صفر ولا «مدفوع».
 */
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
import { loadDbModule } from './helpers/db-harness.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const now = new Date().toISOString(); const D = now.slice(0,10);
const { db } = loadDbModule({ tag: 'guard-pc008' });
db.saveAllData({ customers:[{id:'c1',name:'مزارع أ',phone:'',address:'',region:'',notes:'',status:'active',openingBalance:0,createdAt:now,updatedAt:now}],
 representatives:[], products:[{id:'p1',name:'مبيد أ',unit:'عبوة',purchasePrice:100,salePrice:150,minStock:0,currentStock:5,createdAt:now,updatedAt:now}],
 invoices:[{id:'i1',number:'INV-1',customerId:'c1',customerName:'مزارع أ',items:[{productId:'p1',productName:'مبيد أ',quantity:2,unitPrice:100,total:200,costAtSale:100}],subtotal:200,discount:0,total:200,notes:'',date:D,createdAt:now,updatedAt:now}],
 collections:[{id:'col1',customerId:'c1',customerName:'مزارع أ',amount:100,invoiceId:'',date:D,notes:'',createdAt:now}],
 returns:[], stockReceipts:[], inventoryLayers:[], representativeReturns:[], payments:[], stockMovements:[], openingInventoryDocs:[], openingInventoryAdjustments:[],
 settings:{name:'محل',phone:'',address:'',currency:'ج.م',profitPassword:''}, license:{activated:false,type:'trial',machineId:''}, auditLogs:[], trialStart: now }, { internal:true, replaceAll:true, fullRestore:true });
const out = path.join(ROOT,'node_modules','.tmp',`g008-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out),{recursive:true});
esbuild.buildSync({ stdin:{ contents:`export { buildInvoiceSheet } from ${JSON.stringify(path.join(ROOT,'src/lib/invoicePrint.ts'))};`, resolveDir: ROOT, loader:'ts' }, bundle:true, format:'esm', platform:'node', outfile: out, logLevel:'silent', loader:{'.ttf':'dataurl','.woff':'dataurl','.woff2':'dataurl','.png':'dataurl','.svg':'text'} });
const L = await import(out);
const d = db.loadAllData();
const sheet = JSON.stringify(L.buildInvoiceSheet(d.invoices[0], d));
assert.ok(/دفعات على الحساب/.test(sheet), 'الورقة لازم تطبع «دفعات على الحساب» لما يكون فيه تحصيل غير مربوط — الورقة دلوقتي بتقول مدفوع ٠ والمتبقي كامل');
console.log('PASS: PC-008 — الورقة بتقول «دفعات على الحساب»');
