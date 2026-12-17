// حد الحساسية (١١ ديسمبر): الطبع أثبت إن الحارس بيمرّ على مسار الشاشة (`readMoney` استلم "150"
// من «١٥٠»). التحويل في طبقتين على الأقل: `NumberInput.normalizeFieldText` و`readRate` في amounts.ts.
// **كسر طبقة واحدة ما بيغيّرش السلوك** (الحارس يفضل أخضر) — لأن الطبقة التانية بتصلّح.
// **الكسر المثبت:** شيل تحويل الخانة + رفض العربي في readRate مع بعض ⇒ أحمر («عربي خالص: «١٥٠» ما اتقرأش»).
// فالبنود اللي بتتقفل: الحارس ده حماية رجوع، والحالة النهائية لبند ٣٩ على فحص المالك في المثبَّت.
// بند ٣٩ — الأرقام العربية في حقول البيع: القارئ واحد، والقيمة المخزّنة هي اللي بتتطبع.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', 'd39-' + process.pid + '.mjs');
const target = JSON.stringify(path.join(ROOT, 'src/components/NumberInput.tsx'));
esbuild.buildSync({
  stdin: { contents: 'export { readFieldMoney, normalizeInputDigits } from ' + target + ';', resolveDir: ROOT, loader: 'tsx' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  logLevel: 'silent',
  external: ['react', 'react-dom', 'react/jsx-runtime']
});
const mod = await import(out);
const readFieldMoney = mod.readFieldMoney;
try { fs.unlinkSync(out); } catch { /* ignore */ }

const cases = [
  ['١٥٠', 150, 'عربي خالص'],
  ['١٢٥٠٫٥', 1250.5, 'عربي بفاصلة عشرية عربية'],
  ['۱۲۰', 120, 'فارسي'],
  ['1٥0', 150, 'مخلوط'],
  ['150.50', 150.5, 'لاتيني عادي']
];
for (const [raw, want, label] of cases) {
  const r = readFieldMoney(raw);
  assert.equal(r.ok, true, label + ': «' + raw + '» ما اتقرأش');
  assert.equal(r.value, want, label + ': «' + raw + '» ⇒ ' + r.value + ' والمفروض ' + want);
}

// الحقل الغامض بيسأل مش يخمّن، وغير المقروء بيرجع null مش صفر.
const amb = readFieldMoney('1.500');
assert.equal(amb.value, null, '«1.500» اتخمّنت بدل ما تتسأل');
const bad = readFieldMoney('١٢٣٫٤٫٥');
assert.equal(bad.value, null, 'نص غير مقروء رجع رقماً');

// مفيش خانة رقمية خام في الشاشات: كل الأرقام بتمر من NumberInput (اللي بيحوّل العربي).
const pagesDir = path.join(ROOT, 'src/pages');
const pages = fs.readdirSync(pagesDir).filter((f) => f.endsWith('.tsx'));
const raw = pages.filter((f) => fs.readFileSync(path.join(pagesDir, f), 'utf8').includes('type="number"'));
assert.deepEqual(raw, [], 'خانات رقمية خام في الشاشات: ' + raw.join(', '));

console.log('\nالنتيجة: نجح (9 فحوص)');
process.exit(0);
