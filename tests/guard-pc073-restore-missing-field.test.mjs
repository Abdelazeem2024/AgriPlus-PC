/**
 * حارس — PC-073: الحقل الغايب في الاستعادة بيسيب القيمة الحالية، والفراغ الصريح وحده يمسح.
 *
 * **القاعدة:** الحقل الغايب في ملف الاستعادة بيسيب القيمة الحالية، والفراغ الصريح ('' أو null) وحده يمسح.
 */
import { mount, seedHistory } from './super/common.mjs';
const m = await mount({ initialData: seedHistory(), tag: 'g073' });
await m.settle(300);
const cur = m.saved();
cur.settings = { ...(cur.settings || {}), invoicePaperSize: 'A5' };
await m.db.saveAllData(cur, { internal: true });
await m.settle(200);
const noField = JSON.parse(JSON.stringify(m.db.loadAllData()));
delete noField.settings.invoicePaperSize;
m.db.importJson(JSON.stringify(noField), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
await m.settle(200);
const kept = m.saved().settings?.invoicePaperSize;
const empty = JSON.parse(JSON.stringify(m.db.loadAllData()));
empty.settings = { ...(empty.settings || {}), invoicePaperSize: '' };
m.db.importJson(JSON.stringify(empty), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
await m.settle(200);
const cleared = m.saved().settings?.invoicePaperSize;
const fail = [];
{ const __agriCond = (kept !== 'A5'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الغياب مسح المقاس (بقى «${kept}») بدل ما يسيب A5`); }
{ const __agriCond = ((cleared || '') !== ''); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الفراغ الصريح ما مسحش (بقى «${cleared}»)`) }
if (fail.length) { console.error('FAIL: PC-073 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-073 — الغياب ساب A5، والفراغ الصريح مسح');
process.exit(0);
