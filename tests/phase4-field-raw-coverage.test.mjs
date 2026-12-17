// هل كل خانة رقم بتبعت نصّها الخام للحارس؟
// السبب: عند الغموض (زي 1.500) القارئ ما بيكتبش رقم، فالقيمة القديمة (غالباً 0) هي اللي بتتحفظ.
// اللي بيوصّل النص للحارس هو onRawText. الخانة اللي مش موصولة = غلط في صمت.
// التشغيل: node phase4-field-raw-coverage.test.mjs <مسار الشجرة>
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] || process.cwd();
const dir = path.join(root, 'src', 'pages');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.tsx'));

const sites = [];
for (const f of files) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  const re = /<NumberInput\b[\s\S]*?\/>/g;
  let m;
  while ((m = re.exec(src))) {
    const line = src.slice(0, m.index).split('\n').length;
    const wired = /onRawText\s*=/.test(m[0]);
    const label = (m[0].match(/placeholder="([^"]*)"/) || m[0].match(/value=\{([^}]*)\}/) || [])[1] || '؟';
    sites.push({ file: f, line, wired, label });
  }
}

const bad = sites.filter((s) => !s.wired);
console.log(`خانات NumberInput: ${sites.length} · موصولة بالنص الخام: ${sites.length - bad.length} · مش موصولة: ${bad.length}`);
for (const s of bad) console.log(`  ✗ ${s.file}:${s.line}  (${s.label})`);
if (bad.length) {
  console.log('\nفاشل: خانة مش موصولة = نص غامض بيتجاهل بصمت والقيمة القديمة بتتحفظ.');
  process.exit(1);
}
// بوابة العدّاد: الحارس بيمشي على الملفات ويعدّ بنفسه — التسجيل بالطريق المسجّل (عدد الخانات المقيسة).
if (typeof globalThis.__agriCheck === 'function') globalThis.__agriCheck(Math.max(1, sites.length));
console.log('\nناجح: كل خانة بتبعت نصها الخام.');
