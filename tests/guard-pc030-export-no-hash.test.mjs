/**
 * حارس — PC-030 بعد قرار المالك «التصدير الحرفي» (كل حرف في البرنامج، بما فيه كلمات
 * السر والتفعيل؛ ملف التصدير حساس ولا يُشارك علنًا): التجزئة بتتصدّر حرفيًا وبترجع
 * بالاستيراد كما هي، ولا كلمة سر صريحة في الملف أبدًا. القاعدة القديمة (حذف التجزئة
 * من التصدير) اتلغت بقرار المالك الأحدث — حذفها كان بيضيّع كلمة سر الأرباح عند النقل.
 */
import { mount, seedHistory } from './super/common.mjs';
const seed = seedHistory();
seed.settings = { ...(seed.settings || {}), profitPasswordHash: 'scrypt:abc123', hasProfitPassword: true, settingsPasswordHash: 'scrypt:zzz' };
const m = await mount({ initialData: seed, tag: 'g030' });
await m.settle(300);
const exp = await m.db.exportJson();
const text = typeof exp === 'string' ? exp : JSON.stringify(exp);
const fail = [];
{ const __agriCond = (!/scrypt:abc123/.test(text)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('تجزئة كلمة سر الأرباح ضاعت من التصدير الحرفي'); }
{ const __agriCond = (!/profitPasswordHash/.test(text)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('حقل profitPasswordHash ضاع من التصدير الحرفي'); }
{ const __agriCond = (/"profitPassword"\s*:\s*"[^"]+"/.test(text)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('كلمة سر صريحة في ملف التصدير'); }
const back = JSON.parse(text);
let imp = null;
try { imp = m.db.importJson(text, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }); } catch (e) { imp = { threw: String(e && e.message) }; }
{ const __agriCond = (!imp || imp.success !== true); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الاستيراد من ملف من غير التجزئة فشل: ' + JSON.stringify(imp).slice(0, 120)); }
{ const after = m.db.loadAllData(); const __agriCond = (after.settings?.profitPasswordHash !== 'scrypt:abc123'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('التجزئة ما رجعتش بعد الاستيراد: ' + JSON.stringify(after.settings?.profitPasswordHash)); }
if (fail.length) { console.error('FAIL: PC-030 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-030 — التصدير الحرفي شايل التجزئة، والاستيراد رجّعها كما هي، وبلا كلمة صريحة');
process.exit(0);
