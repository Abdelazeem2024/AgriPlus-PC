/**
 * حارس — PC-030: تصدير JSON مبقاش فيه تجزئة كلمة سر ولا scrypt، والاستيراد بيمشي بملف من غيرها.
 *
 * **القاعدة:** ملف التصدير ما فيهوش أي تجزئة كلمة سر (scrypt) ولا حقولها، والاستيراد بيمشي بملف من غيرها.
 */
import { mount, seedHistory } from './super/common.mjs';
const seed = seedHistory();
seed.settings = { ...(seed.settings || {}), profitPasswordHash: 'scrypt:abc123', hasProfitPassword: true, settingsPasswordHash: 'scrypt:zzz' };
const m = await mount({ initialData: seed, tag: 'g030' });
await m.settle(300);
const exp = await m.db.exportJson();
const text = typeof exp === 'string' ? exp : JSON.stringify(exp);
const fail = [];
{ const __agriCond = (/settingsPasswordHash/.test(text)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('settingsPasswordHash لسه في التصدير'); }
{ const __agriCond = (/scrypt:/.test(text)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('تجزئة scrypt لسه في التصدير'); }
{ const __agriCond = (/profitPasswordHash/.test(text)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('profitPasswordHash لسه في التصدير'); }
const back = JSON.parse(text);
let imp = null;
try { imp = m.db.importJson(text, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }); } catch (e) { imp = { threw: String(e && e.message) }; }
{ const __agriCond = (!imp || imp.success !== true); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الاستيراد من ملف من غير التجزئة فشل: ' + JSON.stringify(imp).slice(0, 120)); }
if (fail.length) { console.error('FAIL: PC-030 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-030 — التصدير بلا أي تجزئة، والاستيراد منه نجح');
process.exit(0);
