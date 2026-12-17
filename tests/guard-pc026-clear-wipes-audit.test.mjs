/**
 * PC-026: «مسح كل البيانات» لازم يمسح سجل التدقيق كمان.
 *
 * **القاعدة:** «مسح كل البيانات» بيمسح سجل التدقيق كمان ⇒ مستندات صفر وسجل تدقيق صفر.
 */
import assert from 'node:assert/strict';
import { loadDbModule } from './helpers/db-harness.mjs';
const now = new Date().toISOString();
const { db } = loadDbModule({ tag: 'guard-pc026' });
db.saveAllData({ customers:[{id:'c1',name:'مزارع أ',phone:'',address:'',region:'',notes:'',status:'active',openingBalance:0,createdAt:now,updatedAt:now}],
 representatives:[], products:[], invoices:[], collections:[], returns:[], stockReceipts:[], inventoryLayers:[], representativeReturns:[], payments:[], stockMovements:[],
 openingInventoryDocs:[], openingInventoryAdjustments:[], settings:{name:'محل',phone:'',address:'',currency:'ج.م',profitPassword:''},
 license:{activated:false,type:'trial',machineId:''}, auditLogs:[{id:'a1',action:'create',entity:'invoice',entityId:'x',details:'اختبار',createdAt:now,timestamp:now}], trialStart: now },
 { internal:true, replaceAll:true, fullRestore:true });
const pw = db.setProfitPassword('', '12345678');
assert.equal(pw && pw.success, true, 'تعيين كلمة السر فشل');
const res = await db.clearAllDataVerified('12345678'); // الدالة async: من غير await المسح ما بيكملش
const after = db.loadAllData();
assert.ok(!res || res.success !== false, 'المسح اترفض: ' + JSON.stringify(res && (res.message||res.error)));
assert.equal((after.customers||[]).length, 0, 'العملاء ما اتمسحوش');
assert.equal((after.auditLogs||[]).length, 0, `سجل التدقيق فضل بعد «مسح كل البيانات» — مقاس ${(after.auditLogs||[]).length}`);
console.log('PASS: PC-026 — المسح بيمسح سجل التدقيق');
