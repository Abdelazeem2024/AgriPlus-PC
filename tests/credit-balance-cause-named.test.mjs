/**
 * الرصيد الدائن في كشف العميل بيتسمّى سببه.
 * المقيس على 1.7.30 (قارئ L): حذف فاتورة بيقلب الرصيد من «عليه ٥٠» لـ«له ١٠٠»، والكشف يقول
 * «رصيد دائن للعميل» بلا سبب — الموظف يرجّع للعميل فلوس وهو مش مدين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tmp = path.join(os.tmpdir(), `agri-creditcause-${process.pid}.mjs`);
let m;
try {
  require('esbuild').buildSync({
    stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/accounting.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile: tmp
  });
  m = await import(pathToFileURL(tmp).href);
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
} catch (e) {
  console.log('  ✗ ٠) المكتبة مش موجودة — الحارس مش قادر يقيس:', String(e.message || e).split('\n')[0]);
  console.log('\nالنتيجة: 0 ناجح · 1 فاشل\n');
  process.exit(1);
}

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('٠) الدالة موجودة', () => {
  assert.equal(typeof m.creditBalanceCause, 'function', 'creditBalanceCause مش موجودة');
});

test('١) تحصيل مربوط بفاتورة اتحذفت ⇒ السبب مسمّى بالعدد والمبلغ', () => {
  const r = m.creditBalanceCause({
    balance: -100,
    invoices: [{ id: 'inv-2', total: 50 }],
    collections: [{ id: 'c1', amount: 100, invoiceId: 'inv-1' }],
    returns: []
  });
  assert.equal(r.orphanCount, 1);
  assert.equal(r.orphanValue, 100);
  assert.match(r.text, /فاتورة اتحذفت/, r.text);
  assert.match(r.text, /100\.00/, r.text);
});

test('٢) مفيش تحصيل يتيم ⇒ السبب «تحصيل أكبر من المستحق»', () => {
  const r = m.creditBalanceCause({
    balance: -30,
    invoices: [{ id: 'inv-1', total: 50 }],
    collections: [{ id: 'c1', amount: 80, invoiceId: 'inv-1' }],
    returns: []
  });
  assert.equal(r.orphanCount, 0);
  assert.match(r.text, /أكبر من المستحق/, r.text);
  assert.match(r.text, /30\.00/, r.text);
});

test('٣) ائتمان من مرتجع أكبر ⇒ السبب «مرتجعات» مش «تحصيلات»', () => {
  const r = m.creditBalanceCause({
    balance: -40,
    invoices: [{ id: 'inv-1', total: 100 }],
    collections: [{ id: 'c1', amount: 100, invoiceId: 'inv-1' }],
    returns: [{ id: 'r1', total: 40 }]
  });
  assert.match(r.text, /المرتجعات أكبر/, r.text);
  assert.equal(/التحصيلات أكبر/.test(r.text), false, 'السبب لسه بيقول تحصيلات: ' + r.text);
  assert.match(r.text, /40\.00/, r.text);
});

test('٤) رصيد مدين أو صفر ⇒ مفيش نص (ضابط)', () => {
  assert.equal(m.creditBalanceCause({ balance: 50, invoices: [], collections: [] }).text, '');
  assert.equal(m.creditBalanceCause({ balance: 0, invoices: [], collections: [] }).text, '');
});

test('٥) الكشف بيعرض السبب فعلاً (الوصل مش المكتبة)', () => {
  const src = fs.readFileSync(path.join('src', 'pages', 'CustomerStatement.tsx'), 'utf8');
  assert.match(src, /creditBalanceCause\(/, 'الكشف مش بيحسب السبب');
  assert.match(src, /creditCause\.text/, 'الكشف مش بيعرض السبب');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
