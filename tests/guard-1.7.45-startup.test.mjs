// حارس 1.7.45: بطء فتح البرنامج (٣٠–٦٠ ثانية عند المالك).
// السبب: فشل قراءة بصمة العتاد (PowerShell متزامن، مهلة ٨ ثوانٍ) لم يكن يُحفظ،
// فكل نداء getMachineId عند الإقلاع يعيد تشغيله. الإصلاح: الفشل يُحفظ مرة واحدة.
import assert from 'node:assert';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const hw = require(path.join(root, 'electron/hardwareId.cjs'));

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

// محاكاة مسار الإقلاع الحقيقي: قارئ يفشل دائمًا (مهلة PowerShell على جهاز بطيء).
// resolve() بلا خيارات هو مسار الإنتاج؛ على غير ويندوز لا قارئ أصلًا، فنثبّت
// السلوك بمحاكاة الكاش عبر _resetCacheForTests وفحص مصدر الحفظ نصيًا + سلوكيًا
// حيثما أمكن.
hw._resetCacheForTests();
const first = hw.resolve();
const second = hw.resolve();
ok(first === second || JSON.stringify(first) === JSON.stringify(second), 'نتيجة البصمة ثابتة بين النداءات');
ok(hw.diagnostics().reason === first.reason, 'التشخيص يعكس النتيجة المحفوظة');

// فحص المصدر: فرع الفشل يحفظ في الكاش قبل الرجوع (هذا هو الإصلاح نفسه).
const src = fs.readFileSync(path.join(root, 'electron/hardwareId.cjs'), 'utf8');
const failBranch = src.slice(src.indexOf('collect_failed'));
ok(/cached = failed/.test(failBranch.slice(0, 600)), 'فشل القراءة يُحفظ في الكاش');
ok(/timeout: 3000/.test(src), 'مهلة PowerShell موجودة');

// جلب الإعلانات: مهلة صريحة وفحص واحد جارٍ.
const ann = fs.readFileSync(path.join(root, 'src/lib/announcements.ts'), 'utf8');
ok(/AbortSignal\.timeout\(10000\)/.test(ann), 'مهلة جلب الإعلانات ١٠ ثوانٍ');
ok(/fetchInFlight/.test(ann), 'منع فحوص إعلانات متزامنة');

// النافذة: إظهار احتياطي لو تأخر أول رسم.
const main = fs.readFileSync(path.join(root, 'electron/main.cjs'), 'utf8');
ok(/showFallback/.test(main) && /4000/.test(main), 'إظهار احتياطي للنافذة بعد ٤ ثوانٍ');

console.log(`guard-1.7.45-startup: ${checks} checks passed`);
