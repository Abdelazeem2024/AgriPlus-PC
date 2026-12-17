/**
 *
 * **القاعدة:** في وضع «ترخيص فقط» مفيش كتابة بيانات محل إطلاقًا: الرد فشل صريح برسالته، وملف القاعدة ما بيتغيّرش.
 * حارس سلوكي — PC-002: في وضع «ترخيص فقط» (canWrite=false) الحفظ بيرجّع **نجاح** لحمولة فيها
 * بيانات محل، والفاتورة تعيش في الذاكرة وتختفي بعد إعادة التشغيل.
 * السيناريو: الهوك `AGRI_FORCE_READONLY=1` بيحط القاعدة في وضع ترخيص فقط، وبعدها بنحاول نحفظ
 * حمولة فيها فاتورة (ومعاها صف ترخيص صالح). المطلوب: رفض صريح، والفاتورة ما تتكتبش على القرص.
 * لو الإصلاح اتشال (نجاح للحمولة المختلطة)، الحارس بيفشل: success=true والفاتورة في القاعدة.
 */
process.env.AGRI_FORCE_READONLY = '1';
import { mount, seedHistory } from './super/common.mjs';
const seed = seedHistory();
const m = await mount({ initialData: seed, tag: 'guard-pc002' });
await m.settle(300);
const before = m.saved();
const beforeCount = (before.invoices || []).length;
const today = new Date().toLocaleDateString('en-CA');
const payload = JSON.parse(JSON.stringify(before));
payload.license = { activated: true, type: 'full', machineId: 'SUPER-MACHINE', key: 'SUPER-TEST-KEY' };
payload.invoices = [...(payload.invoices || []), {
  id: 'INV-READONLY-1', number: 'INV-READONLY-1', customerId: 'c1', customerName: 'مزارع أ',
  date: today, items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 100, unitCost: 60, total: 100 }],
  subtotal: 100, discount: 0, total: 100, paid: 0, status: 'unpaid', createdAt: new Date().toISOString()
}];
const res = m.db.saveAllData(payload, {});
await m.settle(300);
const after = m.saved();
const afterCount = (after.invoices || []).length;
const fail = [];
{ const __agriCond = (!res || res.success !== false); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الحفظ رجّع success=${res && res.success} — نجاح مكتوب لبيانات محل مش هتتحفظ`); }
{ const __agriCond = (!(res && (res.licenseReadOnly === true || res.licenseOnly === true))); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الرد مش بيقول إن القاعدة في وضع قراءة فقط'); }
{ const __agriCond = (afterCount !== beforeCount); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الفاتورة اتكتبت على القرص (${beforeCount} → ${afterCount}) في وضع الترخيص فقط`); }
{ const __agriCond = (!(res && typeof res.error === 'string' && res.error.length > 0)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش رسالة للمستخدم تشرح إن البيانات مش هتتحفظ'); }
if (fail.length) { console.error('FAIL: PC-002 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-002 — الحفظ في وضع الترخيص فقط اترفض برسالة، والفواتير على القرص زي ما هي (' + afterCount + ')');
process.exit(0);
