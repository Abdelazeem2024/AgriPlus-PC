/**
 * سلسلة تاريخ الفاتورة كاملة تحت توقيت القاهرة: الحمولة ⇒ القاعدة ⇒ العرض.
 *
 * بلاغ المالك: فاتورة `INV-261211-9921` اتحفظت بتاريخ «10 ديسمبر 2026» والساعة ١١:١١ م.
 * الحارس ده بيقيس الحلقة كلها على قاعدة حقيقية في `TZ=Africa/Cairo`: لو الحمولة جابت
 * `2026-12-11`، القاعدة تتكتب `2026-12-11`، والعرض يقول «11 ديسمبر 2026».
 *
 * الحد: الحارس **ما يقدرش** يعرف إيه اللي كانت شاشته بتبعته — الحمولة هي حد القياس.
 * لو الحارس أخضر والبلاغ مستمر، يبقى القيمة اللي وصلت القاعدة كانت `2026-12-10` من الشاشة.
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
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `e2edate-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/utils.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'error' });

// كل القياس تحت توقيت القاهرة — العيب بيظهر فيه، وإحنا غالباً بنقيس على توقيت تاني.
const probe = `
import { loadDbModule, basePayload } from ${JSON.stringify(path.join(ROOT, 'tests/helpers/db-harness.mjs'))};
const u = await import(${JSON.stringify(bundle)});
const { db } = loadDbModule({ tag: 'e2ecairo' });
const raw = db.initDatabase();
const p = basePayload({
  customers: [{ id:'c1', name:'مزارع', phone:'', address:'', region:'', notes:'', status:'active', openingBalance:0, createdAt:'2026-01-01', updatedAt:'2026-01-01' }],
  products: [],
  invoices: [{ id:'i1', number:'INV-261211-9921', customerId:'c1', customerName:'مزارع', items:[], subtotal:10, discount:0, total:10, notes:'', date:'2026-12-11', createdAt:'2026-12-11T21:11:00.000Z', updatedAt:'2026-12-11T21:11:00.000Z' }]
});
const saved = db.saveAllData(p, { replaceAll: true, fullRestore: true });
const stored = raw.prepare("SELECT date FROM invoices WHERE id='i1'").get();
const loaded = db.loadAllData().invoices[0];
process.stdout.write(JSON.stringify({ ok: saved.success, stored: stored && stored.date, loaded: loaded && loaded.date, shown: loaded ? u.formatDate(loaded.date) : null, today: u.todayLocalDate() }));
`;

function run(tz) {
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
    env: { ...process.env, TZ: tz }, encoding: 'utf8'
  });
  // الحمولة فيها سطر `[open-guard]` من هارنس القاعدة على stderr/stdout — بناخد آخر سطر JSON.
  const line = raw.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop();
  assert.ok(line, 'مفيش ناتج JSON من القياس: ' + raw.slice(0, 200));
  return JSON.parse(line);
}

console.log('\n=== تاريخ الفاتورة من الحمولة للقاعدة للعرض (القاهرة) ===\n');

for (const tz of ['Africa/Cairo', 'America/Los_Angeles']) {
  await test(`${tz}: حمولة 2026-12-11 ⇒ القاعدة 2026-12-11 ⇒ العرض «11 ديسمبر 2026»`, () => {
    const r = run(tz);
    assert.equal(r.ok, true, 'الحفظ فشل');
    assert.equal(r.stored, '2026-12-11', `اللي اتكتب في القاعدة: ${r.stored}`);
    assert.equal(r.loaded, '2026-12-11', `اللي رجع من القاعدة: ${r.loaded}`);
    assert.match(String(r.shown), /^11\s+ديسمبر\s+2026$/, `العرض: ${r.shown}`);
  });
}

fs.rmSync(bundle, { force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
