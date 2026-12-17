/**
 * تدقيق مستقل (١.٧.٣٤) — تاريخ عملية الموبايل لازم يكون **يوم محلي**، مش يوم UTC.
 *
 * العيب المقيس قبل التصحيح (`src/lib/syncApply.ts`): `new Date(...).toISOString().slice(0,10)`
 * في القاهرة (‎+٢) كان بيسجّل بيعة ١٢ ديسمبر ٠١:٣٠ ص بتاريخ **١١ ديسمبر**، وبيعة ١ ديسمبر
 * ١٢:٢٠ ص بتاريخ **٣٠ نوفمبر** — فتقارير اليوم والشهر تغلط والمبلغ صح.
 *
 * الحارس بيتشغّل في عملية فرعية بـ`TZ=Africa/Cairo` (زي حراس المشروع اللي بتعزل بيئتها)،
 * ويقيس المدخلات اللي الموبايل ممكن يبعتها: تاريخ مجرّد، طابع ISO بإزاحة، طابع UTC، رقم، وغياب.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const SELF = new URL(import.meta.url).pathname;

if (process.argv[2] === '--child') {
  const out = path.join(ROOT, 'node_modules', '.tmp', `sync-date-${process.pid}.mjs`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  esbuild.buildSync({
    stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/syncApply.ts'))};`, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
  });
  const S = await import(out);
  try { fs.unlinkSync(out); } catch { /* ignore */ }
  const inv = (op) => S.syncInvoiceInput(op).invoice.date;
  const ret = (op) => S.syncReturnInput(op).date;
  const results = {
    // ١٢ ديسمبر ٠١:٣٠ ص القاهرة = ١١ ديسمبر ٢٣:٣٠ UTC
    atOnly: inv({ opId: '1', kind: 'invoice.create', at: '2026-12-12T01:30:00+02:00', payload: { customerId: 'c1', items: [] } }),
    isoWithOffset: inv({ opId: '2', kind: 'invoice.create', at: '2026-12-12T09:00:00+02:00', payload: { customerId: 'c1', date: '2026-12-12T01:30:00+02:00', items: [] } }),
    utcStamp: inv({ opId: '3', kind: 'invoice.create', at: '2026-12-12T09:00:00+02:00', payload: { customerId: 'c1', date: '2026-12-11T23:30:00.000Z', items: [] } }),
    bareDate: inv({ opId: '4', kind: 'invoice.create', at: '2026-12-12T09:00:00+02:00', payload: { customerId: 'c1', date: '2026-12-12', items: [] } }),
    epochNumber: inv({ opId: '5', kind: 'invoice.create', at: '2026-12-12T09:00:00+02:00', payload: { customerId: 'c1', date: Date.parse('2026-12-12T01:30:00+02:00'), items: [] } }),
    monthEdge: inv({ opId: '6', kind: 'invoice.create', at: '2026-12-01T00:20:00+02:00', payload: { customerId: 'c1', items: [] } }),
    returnAtOnly: ret({ opId: '7', kind: 'return.create', at: '2026-12-12T00:40:00+02:00', payload: { customerId: 'c1', items: [] } }),
    garbage: inv({ opId: '8', kind: 'invoice.create', at: 'نص مش تاريخ', payload: { customerId: 'c1', items: [] } })
  };
  console.log('RESULT ' + JSON.stringify(results));
  process.exit(0);
}

const r = spawnSync(process.execPath, [SELF, '--child'], {
  encoding: 'utf8', cwd: ROOT, timeout: 90000, env: { ...process.env, TZ: 'Africa/Cairo' }
});
const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
assert.ok(line, 'العملية الفرعية ما رجّعتش نتيجة: ' + String(r.stderr || '').slice(0, 400));
const got = JSON.parse(line.slice('RESULT '.length));
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

let passed = 0, failed = 0;
const check = (name, actual, expected) => {
  try { assert.equal(actual, expected, `${name}: متوقع ${expected} — مقيس ${actual}`); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', e.message); failed++; }
};

check('op.at فقط (٠١:٣٠ محلياً) = يوم محلي', got.atOnly, '2026-12-12');
check('طابع ISO بإزاحة = يوم محلي', got.isoWithOffset, '2026-12-12');
check('طابع UTC (٢٣:٣٠Z) = يوم محلي ١٢', got.utcStamp, '2026-12-12');
check('تاريخ مجرّد يفضل كما هو', got.bareDate, '2026-12-12');
check('رقم (epoch) = يوم محلي', got.epochNumber, '2026-12-12');
check('حدّ الشهر: ٠٠:٢٠ يوم ١ = ١ ديسمبر', got.monthEdge, '2026-12-01');
check('مرتجع ٠٠:٤٠ = يوم محلي', got.returnAtOnly, '2026-12-12');
check('R-070 تاريخ تالف = فارغ يُرفض عند البوابة لا اليوم صامتًا', got.garbage, '');

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
