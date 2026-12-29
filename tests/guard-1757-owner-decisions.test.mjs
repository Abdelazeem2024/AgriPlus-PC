import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';
let checks=0; const eq=(a,b,m)=>{checks++;assert.equal(a,b,m)}; const ok=(c,m)=>{checks++;assert.ok(c,m)};
const ROOT=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const out=path.join(ROOT,'node_modules','.tmp',`agp1757-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out),{recursive:true});
esbuild.buildSync({stdin:{contents:`export {priceRepReturnByFifo,repKnownLayers} from ${JSON.stringify(path.join(ROOT,'src/lib/repReturnPricing.ts'))};`,resolveDir:ROOT,loader:'ts'},bundle:true,format:'esm',platform:'node',outfile:out,logLevel:'silent'});
const {priceRepReturnByFifo,repKnownLayers}=await import(out);
const data={stockReceipts:[{id:'rc1',representativeId:'r1',date:'2026-12-01',items:[{productId:'p1',quantity:5}]}],openingInventoryDocs:[],inventoryLayers:[
 {id:'l1',productId:'p1',quantity:5,unitCost:100,receiptId:'rc1',date:'2026-12-01'},
 {id:'l2',productId:'p1',quantity:5,unitCost:999,receiptId:'unknown-old',date:'2026-12-01'}]};
const layers=repKnownLayers(data,'r1','2026-12-02'); eq(layers.length,1,'طبقة بلا هوية لا تسعّر تلقائيًا');
let priced=priceRepReturnByFifo([{productId:'p1',quantity:7,manualUnitCost:200}],layers,{notAfterDate:'2026-12-02'});
eq(priced.total,900,'مختلط 5×100 + 2×200 يدوي = 900'); eq(priced.lines[0].unknownQty,2,'المجهول وحدتان');
priced=priceRepReturnByFifo([{productId:'p1',quantity:7,manualUnitCost:0}],layers,{notAfterDate:'2026-12-02'});
eq(priced.total,null,'صفر يدوي لا يحفظ'); eq(priced.unknownLines,1,'سطر مجهول بلا يدوي');
priced=priceRepReturnByFifo([{productId:'p1',quantity:7}],layers,{notAfterDate:'2026-12-02'});
eq(priced.total,null,'فراغ يدوي لا يحفظ');

const {db,work}=loadArchiveModule({tag:'guard-1757'});
let res=db.saveAllData(basePayload(),{internal:true,replaceAll:true,fullRestore:true}); ok(res.success,'زرع');
const fullPath=path.join(work,'full1757.json'); fs.writeFileSync(fullPath,db.exportJson({mode:'full'}));
const live=db.liveDatabase();
live.exec(`INSERT INTO stock_movements (id,product_id,product_name,type,quantity,reference,date,notes) VALUES ('target-only','p1','x','out',1,'x','2026-01-01','TARGET')`);
live.exec(`INSERT INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES ('target-only','x','x','x','TARGET','2026-01-01')`);
// تفعيل حالي حاضر بالتعريف الواحد: علامة دفع قديم مربوطة ببصمة هذا الجهاز
// (كود وهمي وحده لم يعد يعدّ تفعيلًا حاضرًا — 1.7.60).
const crypto1757=(await import('node:crypto')).default;
const lic1757=(await import('node:module')).createRequire(import.meta.url)('../electron/license.cjs');
const hash1757=crypto1757.createHash('sha256').update(String(lic1757.getMachineId()||'')).digest('hex');
live.prepare(`UPDATE license SET activated=1,type='permanent',license_code='EXISTING_CODE',legacy_paid_at='2026-01-01T00:00:00.000Z',machine_id_hash=? WHERE id=1`).run(hash1757);
db.resignDbSeal(live,{force:true});
res=db.importJsonFromFile(fullPath,{destructiveConfirmed:true}); ok(res.success,'استيراد كامل '+JSON.stringify(res));
eq(db.liveDatabase().prepare("SELECT id FROM stock_movements WHERE id='target-only'").get(),undefined,'حركة الهدف فقط اتشالت');
eq(db.liveDatabase().prepare("SELECT id FROM audit_logs WHERE id='target-only'").get(),undefined,'تدقيق الهدف فقط اتشال');
eq(db.liveDatabase().prepare('SELECT license_code FROM license WHERE id=1').get().license_code,'EXISTING_CODE','التفعيل الحالي فضل');
ok((res.warnings||[]).some(w=>w.includes('كل البيانات اتستبدلت')),'دلالة الاستبدال معلنة');
// fresh-team regressions
const archive = (await import('node:module')).createRequire(import.meta.url)('../electron/backupArchive.cjs');
const merge = archive.mergeLicenseRows({activated:true,type:'permanent',licenseCode:'IMPORTED'}, {activated:true,type:'annual',licenseCode:'CURRENT',expiresAt:'2099-01-01T00:00:00.000Z'});
ok(merge.winner==='current' && merge.row.licenseCode==='CURRENT','archive existing activation wins');
for (const bad of [{activated:true,type:'yearly',licenseCode:'OLD',expiresAt:'2020-01-01T00:00:00.000Z'},{activated:true,type:'trial',licenseCode:''},{activated:true,type:'yearly',licenseCode:'',expiresAt:'2099-01-01T00:00:00.000Z'}]) {
  const mBad=archive.mergeLicenseRows({activated:true,type:'permanent',licenseCode:'IMPORTED'},bad);
  ok(mBad.winner==='backup','منتهي/بلا كود لا يحجب كود الملف: '+JSON.stringify(bad));
} // existing activation wins', merge.winner==='current' && merge.row.licenseCode==='CURRENT');
const sanitizedText = JSON.stringify(db.exportJson({mode:'sanitized'}));
ok(!sanitizedText.includes('manualUnitCost'),'sanitized no manual cost');
console.log(`guard-1757: ${checks} checks passed`);
