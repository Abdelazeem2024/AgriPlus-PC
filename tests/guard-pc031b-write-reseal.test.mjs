/**
 * حارس — PC-031 (عيب في الإصلاح نفسه): كل كتابة شرعية في القاعدة لازم تجدّد الختم.
 *
 * **القاعدة:** ختم `db-seal.json` بيحمي من التعديل الخارجي، ومعناه «الملف زي ما البرنامج سيبه».
 * أي كتابة من جوه البرنامج (زي `setProfitPassword`) لازم تحدّث الختم بعدها — وإلا الحفظ اللي بعدها
 * بيتقري كتعديل خارجي ويترفض، والمحل يقفل من غير ما يعمل حاجة.
 *
 * السيناريو: تعيين كلمة مرور الأرباح ⇒ حفظ عادي (لازم ينجح) ⇒ إعادة فتح بنفس مجلد البيانات
 * (لازم ما يقولش externalModification) ⇒ حفظ (لازم ينجح).
 * الحارس ده **أحمر على d8807182895a**: الحفظ بيرفض برسالة «البيانات اتغيّرت من برّه البرنامج».
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const TREE = process.cwd();
const UD = path.join(os.tmpdir(), 'g031b-ud-' + process.pid);
fs.rmSync(UD, { recursive: true, force: true });
const h = `file://${TREE}/tests/helpers/db-harness.mjs`;
const run = (code) => execFileSync('node', ['--input-type=module', '-e', code], { cwd: TREE, env: { ...process.env, AGRI_TREE: TREE, AGRI_SRC: TREE, UD }, encoding: 'utf8' });
const out1 = run(`import { loadDbModule } from '${h}';
const { db } = loadDbModule({ tag: 'b1', userData: process.env.UD });
const now = new Date().toISOString();
const seed = { customers:[{id:'c1',name:'مزارع أ',phone:'',address:'',region:'',notes:'',status:'active',openingBalance:0,createdAt:now,updatedAt:now}], representatives:[], products:[{id:'p1',name:'مبيد أ',unit:'عبوة',purchasePrice:100,salePrice:200,minStock:0,currentStock:5,createdAt:now,updatedAt:now}], invoices:[], collections:[], returns:[], stockReceipts:[], inventoryLayers:[], representativeReturns:[], payments:[], stockMovements:[], openingInventoryDocs:[], openingInventoryAdjustments:[], settings:{name:'محل',phone:'',address:'',currency:'ج.م'}, license:{activated:false,type:'trial',machineId:''}, auditLogs:[], trialStart: now };
db.saveAllData(seed, { internal:true, replaceAll:true, fullRestore:true });
const set = db.setProfitPassword('', '12345678');
const after = db.saveAllData(db.loadAllData(), { internal:false });
console.log('P1 ' + JSON.stringify({ setOk: set && set.success, saveOk: after && after.success, err: String(after.error||'').slice(0,90) }));`);
const out2 = run(`import { loadDbModule } from '${h}';
const { db } = loadDbModule({ tag: 'b2', userData: process.env.UD });
const d = db.loadAllData();
const save = db.saveAllData({ ...d, customers: [...(d.customers||[]), { id:'c2', name:'جديد', phone:'', address:'', region:'', notes:'', status:'active', openingBalance:0, createdAt:new Date().toISOString(), updatedAt:new Date().toISOString() }] }, { internal:false });
console.log('P2 ' + JSON.stringify({ ext: !!(d.externalModification && d.externalModification.detected), saveOk: save && save.success, customers: (db.loadAllData().customers||[]).length }));`);
const p1 = JSON.parse(out1.split('P1 ')[1].trim());
const p2 = JSON.parse(out2.split('P2 ')[1].trim());
const fail = [];
{ const __agriCond = (!p1.setOk); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('تعيين كلمة المرور فشل'); }
{ const __agriCond = (!p1.saveOk); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الحفظ بعد تعيين كلمة المرور اترفض: ' + p1.err); }
{ const __agriCond = (p2.ext); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('إعادة الفتح قالت إن القاعدة اتعدّلت من برّه البرنامج بعد كتابة شرعية'); }
{ const __agriCond = (!p2.saveOk); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الحفظ بعد إعادة الفتح اترفض'); }
{ const __agriCond = (p2.customers !== 2); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`العميل الجديد ما اتكتبش (${p2.customers} بدل 2)`); }
if (fail.length) { console.error('FAIL: PC-031ب — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-031ب — الكتابة الشرعية بتجدّد الختم: الحفظ نجح قبل وبعد إعادة الفتح');
process.exit(0);
