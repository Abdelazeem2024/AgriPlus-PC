/**
 * ١٧ ديسمبر (طلب المالك، ٦:٣٥ ص): **فحص واحد يتأكد إن الزرع نجح**.
 *
 * السبب: كل الحراس اللي بتزرع بيانات بتمر من `saveAllData`. لو الختم/البيان مش متسق مع
 * الباندل، `saveAllData` بيرفض (`success:false` · `licenseState:'tampered'`) — والحارس اللي
 * مش بيفحص الرد بيكمّل على **داتا فاضية** ويطلع أخضر وهو مش بيقيس حاجة. حصل فعلاً النهاردة:
 * ختم `dist/` كان شايل كوميت والباندل كوميت تاني، و٥ حراس «خضر» كانوا بيقيسوا على فراغ.
 *
 * الحارس ده مالوش دعوة بأي ميزة: بيسأل سؤال واحد — **الكتابة بتوصل ولا بتترفض؟**
 * - أخضر = الزرع اتنفّذ والصفوف رجعت من القاعدة.
 * - أحمر = الشجرة غير متسقة؛ أي حارس تاني أخضر النهاردة مش موثوق.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'guard-seed-health' });

const payload = basePayload({
  customers: [{ id: 'c-seed', name: 'مزارع فحص الزرع', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z' }],
  invoices: [],
  collections: [],
  stockMovements: [],
  inventoryLayers: [],
  auditLogs: []
});

// ١) الختم/البيان متسق: `tampered` معناها إن ملفات البرنامج اتغيّرت بعد البناء، والكتابة مقفولة.
//    في الحالة دي كل حارس بيزرع بيانات بيعدّي على داتا فاضية — الرقم كله مش دليل.
const gate = typeof db.licenseGate === 'function' ? db.licenseGate() : null;
if (gate) {
  assert.notEqual(gate.state, 'tampered', 'ختم البرنامج مكسور (`tampered`): ملفات الشجرة مش مطابقة للبيان — أعد توليد الختم والباندل والبيان من نفس الكوميت قبل أي رقم');
  assert.notEqual(gate.canWrite, false, 'الكتابة مقفولة بحالة الترخيص/السلامة: ' + (gate.state || 'غير مسمّى'));
}

// ٢) الزرع نفسه: الرد مش رفض، والصفوف رجعت من القاعدة.
const res = db.saveAllData(payload, { internal: true, replaceAll: true, fullRestore: true });

assert.ok(res, 'saveAllData ما رجّعش أي رد');
assert.notEqual(res.success, false, `الزرع اترفض: ${res.error || res.licenseState || 'سبب غير مسمّى'} — الشجرة/الختم غير متسق، وأي حارس بيعدّي على داتا فاضية النهاردة مش دليل`);

const after = db.loadAllData();
const rows = (after.customers || []).length + (after.products || []).length;
assert.ok(rows > 0, `الزرع رجّع success لكن القاعدة فاضية (customers=${(after.customers || []).length} · products=${(after.products || []).length}) — الحارس ده بيمنع «أخضر كدّاب»`);
assert.equal((after.customers || [])[0]?.name, 'مزارع فحص الزرع', 'الاسم اللي اتزرع ما رجعش زي ما هو');

console.log(`PASS: فحص الزرع — success=${res.success !== false} · صفوف=${rows} · الاسم رجع مطابق`);
