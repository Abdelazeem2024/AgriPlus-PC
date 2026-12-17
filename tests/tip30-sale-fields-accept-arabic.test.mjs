/**
 * 39 (الجزء المقيس) · الأرقام العربية في حقول البيع.
 *
 * المقيس قبل: `type="number"` بيرمي الخانة العربية: «٣» ⇒ فراغ، «1٥0» ⇒ «10»، و«150٫5» ⇒ «1505».
 * و`NumberInput` الحالي بيمنع العربي بالريجيكس `^-?\d*\.?\d*$` فيبلع الضغطة. وحقلَي البيع في
 * `NewInvoice` كانوا `type="number"` خام (مش بيمرّوا على `NumberInput` أصلاً).
 *
 * المقاس هنا: التحويل والقراءة على `NumberInput` نفسه (الدوال المصدَّرة)، واللي هيتخزن معروض
 * للموظف. **مش مقاس:** الشاشة نفسها (رسم/ضغطة حقيقية) — محتاجة شاشة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `numinput-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/components/NumberInput.tsx')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }
});
const M = await import(bundle);

test('«٣» بتتقرا ٣ (كانت فراغ)', () => {
  assert.equal(M.parseNumberInputText('٣'), 3);
});

test('«1٥0» بتتقرا 150 (كانت 10)', () => {
  assert.equal(M.parseNumberInputText('1٥0'), 150);
});

test('«150٫5» بتتقرا 150.5 (كانت 1505)', () => {
  assert.equal(M.parseNumberInputText('150٫5'), 150.5);
});

test('فاصل الآلاف العربي واللاتيني بيتشال', () => {
  assert.equal(M.parseNumberInputText('١٬٢٥٠'), 1250);
  assert.equal(M.parseNumberInputText('1,250.50'), 1250.5);
});

test('الفارسي كمان (۰-۹)', () => {
  assert.equal(M.parseNumberInputText('۱۲۳'), 123);
});

test('النص مش رقم ⇒ null مش صفر', () => {
  for (const bad of ['', ' ', '-', '.', 'abc', '١٢a', '1.2.3']) {
    assert.equal(M.parseNumberInputText(bad), null, `«${bad}» اتحسبت رقم`);
  }
});

test('حقلَي البيع في NewInvoice بقوا NumberInput ومفيش type=number', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/NewInvoice.tsx'), 'utf8');
  assert.ok(src.includes("import NumberInput from '../components/NumberInput'"), 'NumberInput مش مستورد');
  assert.ok(!/type="number"/.test(src), 'لسه فيه type="number" في شاشة البيع');
  assert.ok((src.match(/showStored/g) || []).length >= 2, 'سطر «هيتخزن» مش مربوط بالحقلين');
});

console.log(`النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed === 0 ? 0 : 1);
