/**
 * تاريخ المستند = يوم محلي، مش لحظة زمنية.
 *
 * المقيس (Reader D، PDF فعلي): فاتورة مخزَّنة `2026-12-01` طلعت على الورق **«30 نوفمبر 2026»**،
 * لأن `new Date('2026-12-01')` منتصف ليل UTC والطباعة بالتوقيت المحلي. في مصر (UTC+2) الرقم
 * بيطلع صح — فالعيب مش بيتشاف عندنا، وبيظهر على ورقة بتتسلّم لعميل.
 *
 * الحارس بيشغّل نفس الدالة في عمليتين بتوقيتين مختلفين وبيقارن اليوم بالتاريخ المخزَّن.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `dates-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/utils.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'error'
});

function formattedIn(tz, iso) {
  const script = `import(${JSON.stringify(bundle)}).then(m => process.stdout.write(m.formatDate(${JSON.stringify(iso)})));`;
  return execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }).trim();
}

console.log('\n=== تاريخ المستند يوم محلي في كل توقيت ===\n');

for (const tz of ['America/Los_Angeles', 'Africa/Cairo', 'UTC', 'Pacific/Kiritimati']) {
  test(`١) ${tz}: «2026-12-01» ⇒ ١ ديسمبر ٢٠٢٦`, () => {
    const out = formattedIn(tz, '2026-12-01');
    assert.match(out, /^1\s+ديسمبر\s+2026$/, `${tz} طبع «${out}»`);
  });
}

test('٢) أول يوم في الشهر وأول يوم في السنة ما ينزلقوش', () => {
  assert.match(formattedIn('America/Los_Angeles', '2026-01-01'), /^1\s+يناير\s+2026$/, 'يناير اتزحلق');
  assert.match(formattedIn('America/Los_Angeles', '2026-03-01'), /^1\s+مارس\s+2026$/, 'مارس اتزحلق');
});

test('٣) التواريخ اللي فيها وقت (ISO كامل) ما اتغيّرتش', () => {
  const withTime = formattedIn('America/Los_Angeles', '2026-12-01T10:30:00.000Z');
  assert.match(withTime, /^1\s+ديسمبر\s+2026$/, 'طابع زمني كامل اتفسّر غلط: ' + withTime);
});

test('٤) ضابط: يوم في وسط الشهر زي ما هو', () => {
  assert.match(formattedIn('America/Los_Angeles', '2026-12-15'), /^15\s+ديسمبر\s+2026$/, 'يوم وسط الشهر اتغيّر');
});

fs.rmSync(bundle, { force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
