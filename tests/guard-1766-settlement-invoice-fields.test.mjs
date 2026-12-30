/**
 * 1.7.66 — فشل CI في 1.7.65 (typecheck): AppContext يستخدم
 * input.invoiceId / input.invoiceNumber في إضافة/تعديل تسوية العميل،
 * بينما تعريف CustomerSettlement في المستودع لم يكن يحمل الحقلين،
 * فتوقف البناء TS2339 في أربعة مواضع.
 *
 * الحارس الدائم: كل حقل يقرأه متجر التسوية من input يجب أن يكون
 * معرّفًا في واجهة CustomerSettlement نفسها — لا يكفي أن يعمل محليًا
 * على شجرة مختلفة عن المستودع. ربط التسوية بفاتورة اختياري بقرار
 * المالك، فالحقلان اختياريان صراحة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

let checks = 0;
const ok = (c, m) => { checks++; assert.ok(c, m); };

const typesSrc = fs.readFileSync('src/types/index.ts', 'utf8');
const iface = typesSrc.match(/export interface CustomerSettlement \{([\s\S]*?)\n\}/);
ok(iface, 'واجهة CustomerSettlement موجودة في src/types/index.ts');
const declared = new Map();
for (const line of iface[1].split('\n')) {
  const m = line.match(/^\s*([A-Za-z_$][\w$]*)(\?)?\s*:/);
  if (m) declared.set(m[1], m[2] === '?');
}
for (const field of ['invoiceId', 'invoiceNumber']) {
  ok(declared.has(field), `CustomerSettlement يعرّف ${field} — غيابه أوقف CI في 1.7.65`);
  ok(declared.get(field) === true, `${field} اختياري: ربط التسوية بفاتورة اختياري`);
}

const ctxSrc = fs.readFileSync('src/store/AppContext.tsx', 'utf8');
const start = ctxSrc.indexOf('const addCustomerSettlement');
const end = ctxSrc.indexOf('// Returns - restore stock', start);
ok(start >= 0 && end > start, 'دوال إضافة/تعديل/حذف التسوية موجودة في AppContext');
const settlementStore = ctxSrc.slice(start, end);
const used = new Set([...settlementStore.matchAll(/\binput\.([A-Za-z_$][\w$]*)/g)].map(m => m[1]));
ok(used.has('invoiceId') && used.has('invoiceNumber'), 'المتجر يقرأ حقلي ربط الفاتورة فعلًا');
for (const field of used) {
  ok(declared.has(field), `حقل التسوية input.${field} معرّف في CustomerSettlement — وإلا توقف typecheck في CI`);
}

console.log(`guard-1766-settlement-invoice-fields: ${checks} checks PASS`);
