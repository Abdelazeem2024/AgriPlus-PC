// علامة السالب: الشرطة لازم تبقى **جوّه الرقم** (الفورماتر بيعملها مع علامة اتجاه)،
// مش نص ملزوق قدام مبلغ موجب — في RTL الشرطة بتقف في آخر الرقم وتبان شرطة سايبة.
// التشغيل: node phase4-negative-sign.test.cjs <مسار الشجرة>
const fs = require('fs');
const path = require('path');
const TREE = process.argv[2] || process.cwd();
const src = path.join(TREE, 'src');
if (!fs.existsSync(src)) { console.log('مسار الشجرة غلط:', TREE); process.exit(2); }
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(src).filter((f) => /\.(ts|tsx)$/.test(f));
const hits = [];
for (const f of files) {
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  lines.forEach((ln, i) => {
    if (/^\s*(\/\/|\*)/.test(ln)) return;
    if (/(['"`])\s*[-−]\s*\1\s*\+/.test(ln) && /money|formatCurrency|formatMoney/.test(ln)) {
      hits.push(`${path.relative(TREE, f)}:${i + 1} — ${ln.trim().slice(0, 80)}`);
    }
  });
}
const ok = hits.length === 0;
console.log(`سالب ملزوق كنص على مبلغ: ${hits.length}`);
for (const h of hits) console.log(`  ✗ ${h}`);
// بوابة العدّاد: الحارس بيفحص الملفات بنفسه — التسجيل بالطريق المسجّل.
if (typeof globalThis.__agriCheck === 'function') globalThis.__agriCheck(Math.max(1, files.length));
console.log(`\n${ok ? 'أخضر: كل السوالب جوّه الفورماتر' : 'أحمر: فيه مبلغ موجب اتلزقت قدامه شرطة كنص'}`);
process.exit(ok ? 0 : 1);
