/**
 * تاريخ «آخر نسخة احتياطية» في لافتة الاستعادة = اليوم المخزَّن، في أي توقيت.
 *
 * كسر القارئ A (١١ ديسمبر): `restoreBackupNotice.ts:45` بيرسم تاريخ على الشاشة.
 * `lastBackupAt` **مش دايماً لحظة زمنية**: `backup.cjs` بيكتب `lastBackupAt = new Date().toISOString()`
 * (لحظة كاملة) لكن بيكتب `lastBackupDate = todayStr(now)` (`YYYY-MM-DD`)، و`AppContext.tsx:2946`
 * بيمرّر `cfg.lastBackupAt || cfg.lastBackupDate` — يعني الإعداد القديم اللي فيه `lastBackupDate` بس
 * بيوصل هنا **تاريخ مجرّد**. و`new Date('2026-12-11')` = منتصف ليل UTC ⇒ أي جهاز غرب جرينتش
 * كان بيقول «١٠ ديسمبر» ويحسب العمر يوم زيادة. في القاهرة ما بيظهرش.
 *
 * بيقيس المُولِّد الحقيقي (`restoreBackupNotice`) في أربع توقيتات، ويتحقق من **النص المعروض**.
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

const bundle = path.join(os.tmpdir(), `bnotice-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/restoreBackupNotice.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'error'
});

const probe = `
const R = await import(${JSON.stringify(bundle)});
const now = new Date('2026-12-25T09:00:00.000Z');
const bare = R.restoreBackupNotice({ autoBackupEnabled: false, lastBackupAt: '2026-12-11', now });
const stamp = R.restoreBackupNotice({ autoBackupEnabled: false, lastBackupAt: '2026-12-11T10:00:00.000Z', now });
const age = R.formatBackupAge('2026-12-11', now);
process.stdout.write(JSON.stringify({ bare: bare.text, stamp: stamp.text, age }));
`;

function noticeIn(tz) {
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
    env: { ...process.env, TZ: tz }, encoding: 'utf8'
  });
  const line = raw.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop();
  assert.ok(line, 'مفيش ناتج: ' + raw.slice(0, 300));
  return JSON.parse(line);
}

console.log('\n=== لافتة «آخر نسخة» في كل توقيت ===\n');

for (const tz of ['America/Los_Angeles', 'America/New_York', 'Africa/Cairo', 'UTC']) {
  test(`${tz}: تاريخ مجرّد 2026-12-11 مكتوب «١١ ديسمبر» مش «١٠»`, () => {
    const out = noticeIn(tz);
    assert.match(out.bare, /١١\s+ديسمبر/, `${tz}: اللافتة بتقول يوم تاني — ${out.bare}`);
    assert.equal(/١٠\s+ديسمبر/.test(out.bare), false, `${tz}: اللافتة بتقول «١٠ ديسمبر» — يوم أقل من المخزَّن`);
  });

  test(`${tz}: العمر من التاريخ المجرّد ١٤ يوم`, () => {
    const out = noticeIn(tz);
    assert.match(out.age, /١٤/, `${tz}: العمر غلط — ${out.age}`);
    assert.match(out.bare, /من\s+١٤\s+يوم/, `${tz}: اللافتة ما بتقولش ١٤ يوم — ${out.bare}`);
  });

  test(`${tz}: لحظة زمنية كاملة لسه بتترسم صح (١١ ديسمبر)`, () => {
    const out = noticeIn(tz);
    assert.match(out.stamp, /١١\s+ديسمبر/, `${tz}: اللحظة الكاملة اتغيّرت — ${out.stamp}`);
  });
}

fs.rmSync(bundle, { force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
