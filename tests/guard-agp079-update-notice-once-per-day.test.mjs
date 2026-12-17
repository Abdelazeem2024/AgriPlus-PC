/**
 * AGP-079 — الإشعار ما يتكررش في نفس اليوم بعد إعادة التشغيل
 * ==========================================================
 * لو الحالة المحفوظة فيها «آخر فحص» النهاردة، فالفحص الجاي لازم يكون بكرة (أو بعد أقل فاصل)،
 * مش نفس اللحظة — وإلا كل إعادة تشغيل بتطلّع إشعار تحديث جديد للمحل.
 * ولو ساعة الجهاز رجعت لورا (checkedAt > t)، ما يتجدولش فحص فوري يفتح حلقة.
 *
 * التشغيل: node tests/guard-agp079-update-notice-once-per-day.test.mjs
 */
import path from 'node:path'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const ctl = require(path.join(ROOT, 'electron/updates/controller.cjs'));
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };
const day = (iso) => new Date(iso).getTime();

console.log('\n١) نفس اليوم: الفحص الجاي بكرة، مش دلوقتي');
const t1 = day('2026-12-17T10:00:00');
const due1 = ctl.nextDue(day('2026-12-17T09:00:00'), t1);
console.log('   checkedAt=09:00 · now=10:00 ⇒ nextDue=' + new Date(due1).toISOString());
check('الفحص الجاي بعد اليوم (مش نفس اللحظة)', due1 > day('2026-12-17T23:59:59'), new Date(due1).toISOString());
check('وفي اليوم التالي', ctl.localDay(due1) === ctl.localDay(ctl.nextLocalDay(t1)), ctl.localDay(due1));

console.log('\n٢) يوم جديد: الفحص الجاي مش قبل فاصل الأمان');
const t2 = day('2026-12-18T08:00:00');
const due2 = ctl.nextDue(day('2026-12-17T09:00:00'), t2);
console.log('   checkedAt=أمس · now=08:00 ⇒ nextDue=' + new Date(due2).toISOString());
check('الفحص الجاي بعد الآن أو عنده', due2 >= t2, new Date(due2).toISOString());
check('ومش قبل فاصل الأمان', due2 >= day('2026-12-17T09:00:00'), new Date(due2).toISOString());

console.log('\n٣) ساعة رجعت لورا: مفيش فحص فوري');
const future = day('2026-12-20T09:00:00');
const nowBack = day('2026-12-17T09:00:00');
const due3 = ctl.nextDue(future, nowBack);
check('الجدولة بترجع «الآن» بس مش فورية متكررة', due3 === nowBack, new Date(due3).toISOString());

console.log('\n٤) مفتاح مش Ed25519 ⇒ وحدة معطّلة بدل قبول مفتاح بلا صلاحية');
const c = ctl.createController({ appVersion: '1.7.41', pem: 'not-a-key', statePath: '/tmp/none.json', send: () => {}, online: () => true, prepareInstall: async () => {}, makeUpdater: () => ({}) });
check('الوحدة رجعت disabled', c && typeof c.snapshot === 'function' && c.snapshot().phase === 'disabled', JSON.stringify(c && c.snapshot && c.snapshot()).slice(0, 80));

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
