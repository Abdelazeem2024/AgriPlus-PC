/**
 * AGP-052 — `tests/accounting-test.mjs` بيدّعي الشمول: نقيس الدعوى بدل ما نصدّقها
 * ==============================================================================
 * الخطر: ملف اختبار بيعيد كتابة المعادلات جوه نفسه ويقيس نفسه ⇒ أخضر دايماً ومش بيقيس المنتج.
 * القياس: (١) بيستورد وحدة المحاسبة الحقيقية، (٢) ما بيعرّفش نسخة محلية من دوال الفلوس،
 * (٣) بيشتغل فعلاً وبيعدّي، (٤) عدد الحالات اللي بيدّعيها موجود فعلاً في الملف.
 *
 * التشغيل: node tests/guard-agp052-accounting-test-claims.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const file = path.join(ROOT, 'tests/accounting-test.mjs');
const src = fs.readFileSync(file, 'utf8');
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\n١) بيقيس المنتج، مش نفسه');
check('بيستورد وحدة المحاسبة الحقيقية (src/lib/accounting)', /src\/lib\/accounting/.test(src), 'مفيش استيراد للوحدة');
const localCopies = ['getProfitSummary', 'getCustomerBalance', 'consumeFifoLayers'].filter((fn) => new RegExp(`function\\s+${fn}\\s*\\(`).test(src));
check('ما بيعرّفش نسخة محلية من دوال الفلوس', localCopies.length === 0, 'نسخ محلية: ' + localCopies.join(', '));

console.log('\n٢) بيدّعي عدد حالات — والعدد موجود');
const claimed = (src.match(/test\(\s*['"`]/g) || []).length;
console.log('   حالات معلنة في الملف: ' + claimed);
check('فيه حالات فعلية (١٠ على الأقل)', claimed >= 10, 'claimed=' + claimed);
check('والدعوى «شمول» مبنية على حالات مش على كلام', /Comprehensive/i.test(src) ? claimed >= 10 : true, 'claimed=' + claimed);

console.log('\n٣) بيشتغل وبيعدّي على الكود الحالي');
let out = '', ok = false;
try { out = execFileSync('node', [file], { cwd: ROOT, encoding: 'utf8', timeout: 120000 }); ok = true; } catch (e) { out = String((e && e.stdout) || '') + String((e && e.stderr) || ''); }
const failLine = (out.match(/failed[^\n]*/i) || out.match(/فشل[^\n]*/) || [''])[0];
const passedLine = (out.match(/(\d+)\s*passed/i) || out.match(/نجح[^\n]*/) || [''])[0];
console.log('   ' + (passedLine || out.split('\n').filter(Boolean).slice(-1)[0] || '(بلا ملخص)'));
const failedCount = Number((out.match(/(\d+)\s*failed/i) || [])[1] ?? 0);
check('الملف بيخلص بنجاح (٠ فشل)', ok && failedCount === 0, 'failed=' + failedCount + ' · exitOk=' + ok);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
