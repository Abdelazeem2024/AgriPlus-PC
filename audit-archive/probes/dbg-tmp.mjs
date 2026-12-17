import path from 'node:path';
import esbuild from 'esbuild';
const ROOT='/tmp/v138fix';
const tmp=path.join(ROOT,'.dbg.mjs');
esbuild.buildSync({ stdin:{contents:`export { getInventoryValuationAsOf } from ${JSON.stringify(path.join(ROOT,'src/lib/accounting.ts'))};`, resolveDir:ROOT, loader:'ts'}, bundle:true, format:'esm', platform:'node', outfile:tmp, logLevel:'silent' });
const A=await import(tmp);
const p1='p1';
const shop = {
  products:[{id:p1,name:'سكر',purchasePrice:100,salePrice:150,currentStock:15}],
  openingInventoryDocs:[{id:'o1',status:'approved',date:'2026-11-01',items:[{productId:p1,quantity:5,unitCost:80}]}],
  stockReceipts:[
    {id:'R1',date:'2026-11-01',items:[{productId:p1,quantity:10,unitCost:100}]},
    {id:'R2',date:'2026-11-15',items:[{productId:p1,quantity:5,unitCost:120}]},
    {id:'R3',date:'2026-12-02',items:[{productId:p1,quantity:4,unitCost:150}]}
  ],
  inventoryLayers:[
    {id:'L0',productId:p1,quantity:0,unitCost:80,receiptId:'o1',date:'2026-11-01'},
    {id:'L1',productId:p1,quantity:5,unitCost:100,receiptId:'R1',date:'2026-11-01'},
    {id:'L2',productId:p1,quantity:5,unitCost:120,receiptId:'R2',date:'2026-11-15'},
    {id:'L3',productId:p1,quantity:4,unitCost:150,receiptId:'R3',date:'2026-12-02'},
    {id:'LR',productId:p1,quantity:2,unitCost:120,receiptId:'RET-1',date:'2026-12-10'}
  ],
  invoices:[
    {id:'i1',date:'2026-11-20',items:[{productId:p1,quantity:5,costAtSale:80}]},
    {id:'i2',date:'2026-12-05',items:[{productId:p1,quantity:5,costAtSale:100}]}
  ],
  returns:[{id:'r1',date:'2026-12-10',items:[{productId:p1,quantity:2,costAtSale:120}]}]
};
const v = A.getInventoryValuationAsOf({...shop, receipts: shop.stockReceipts, openingDocs: shop.openingInventoryDocs, date:'2026-12-31', boundary:'end'});
console.log('closing', v.value, 'units', v.reconstructedUnits);
const v0 = A.getInventoryValuationAsOf({...shop, receipts: shop.stockReceipts, openingDocs: shop.openingInventoryDocs, date:'2026-12-01', boundary:'start'});
console.log('opening', v0.value);
