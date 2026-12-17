/**
 * المرحلة 2 — F (د3): «لماذا هذا الرقم؟» — السطور تجمع الرصيد بالضبط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-why-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/whyBalance.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const mod = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch {}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== F: تفصيل الرصيد ===\n');

await test('رصيد افتتاحي + فواتير − تحصيلات − مرتجعات + مسترد = الرصيد، والمجموع مطابق', async () => {
  const customer = { id: 'c1', name: 'عميل', openingBalance: 100 };
  const data = {
    invoices: [{ id: 'i1', customerId: 'c1', total: 300 }, { id: 'i2', customerId: 'c1', total: 0.33 }],
    collections: [{ id: 'col1', customerId: 'c1', amount: 150.5 }],
    returns: [{ id: 'r1', customerId: 'c1', total: 40.25, refundAmount: 10 }]
  };
  const why = mod.whyCustomerBalance(customer, data);
  const sum = why.lines.reduce((s, l) => s + (l.sign === '-' ? -l.amount : l.amount), 0);
  assert.equal(Math.round(sum * 100) / 100, why.total, 'مجموع السطور ' + sum + ' لا يساوي الرصيد ' + why.total);
  assert.equal(why.total, 219.58, 'الرصيد ' + why.total);
  assert.match(why.formula, /=/, 'الصيغة لا تعرض الناتج: ' + why.formula);
});

await test('نصوص الفلوس تُقرأ أرقاماً في التفصيل', async () => {
  const customer = { id: 'c1', name: 'عميل', openingBalance: '1,000.50' };
  const data = { invoices: [{ id: 'i1', customerId: 'c1', total: '200' }], collections: [], returns: [] };
  const why = mod.whyCustomerBalance(customer, data);
  assert.equal(why.total, 1200.5, 'الرصيد ' + why.total);
});

await test('عميل آخر لا يدخل في الحساب', async () => {
  const customer = { id: 'c1', name: 'عميل', openingBalance: 0 };
  const data = {
    invoices: [{ id: 'i1', customerId: 'c2', total: 500 }],
    collections: [{ id: 'x', customerId: 'c2', amount: 100 }], returns: []
  };
  const why = mod.whyCustomerBalance(customer, data);
  assert.equal(why.total, 0, 'دخل عميل آخر: ' + why.total);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
