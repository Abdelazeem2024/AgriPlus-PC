/**
 * المرحلة 2 — D: حصة الخصم في المرتجع تُوزَّع مرة واحدة، فلا يخسر العميل قرشاً.
 *
 * العيب المقيس: ثلاثون سطراً بمئة وخصم 5.00 — كل مرتجع كان يقرّب حصته لوحده (0.17 للسطر)
 * فترجع الثلاثون 2,994.90 بدل 2,995.00. القاعدة: الخصم يُقسَّم على السطور بالقروش بأكبر باقي،
 * ولكل وحدة نصيبها، والمرتجع يرد إجمالي سطره ناقص نصيبه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-p2-d-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/discount.ts'))};`,
    resolveDir: path.resolve('.'),
    loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const d = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch {}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const line = (i, qty = 1, unitPrice = 100) => ({
  productId: 'p' + i, productName: 'صنف ' + i, quantity: qty, unitPrice, total: Math.round(qty * unitPrice * 100) / 100
});

console.log('\n=== D: توزيع الخصم بأكبر باقي ===\n');

await test('30 سطراً بمئة وخصم 5.00: الأنصبة تجمع 5.00 بالضبط', async () => {
  const items = Array.from({ length: 30 }, (_, i) => line(i + 1));
  const alloc = d.allocateDiscountByLine(items, 5);
  const sum = alloc.reduce((s, a) => s + a.sharePi, 0);
  assert.equal(sum, 500, 'مجموع الأنصبة ' + sum + ' قرشاً لا 500');
});

await test('إرجاع الثلاثين سطراً واحداً واحداً يرد 2,995.00 لا 2,994.90', async () => {
  const items = Array.from({ length: 30 }, (_, i) => line(i + 1));
  let totalPi = 0;
  const previous = [];
  for (let i = 0; i < 30; i++) {
    const ret = [{ productId: items[i].productId, unitPrice: 100, quantity: 1 }];
    const res = d.netReturnTotalForInvoice(items, 5, ret, d.alreadyReturnedByLine(items, previous));
    totalPi += res.netPi;
    previous.push({ items: ret });
  }
  assert.equal(totalPi, 299500, 'مجموع المسترد ' + (totalPi / 100) + ' لا 2995.00');
});

await test('خصم 0.01 على 30 سطراً: لا زيادة في الاسترداد (2,999.99)', async () => {
  const items = Array.from({ length: 30 }, (_, i) => line(i + 1));
  let totalPi = 0;
  const previous = [];
  for (let i = 0; i < 30; i++) {
    const ret = [{ productId: items[i].productId, unitPrice: 100, quantity: 1 }];
    totalPi += d.netReturnTotalForInvoice(items, 0.01, ret, d.alreadyReturnedByLine(items, previous)).netPi;
    previous.push({ items: ret });
  }
  assert.equal(totalPi, 299999, 'المجموع ' + (totalPi / 100) + ' لا 2999.99');
});

await test('سطر بكمية 3 وخصم 1.00: ثلاث مرتجعات وحدات تجمع نصيب السطر بالضبط', async () => {
  const items = [line(1, 3, 100)];
  let totalPi = 0;
  const previous = [];
  for (let i = 0; i < 3; i++) {
    const ret = [{ productId: 'p1', unitPrice: 100, quantity: 1 }];
    totalPi += d.netReturnTotalForInvoice(items, 1, ret, d.alreadyReturnedByLine(items, previous)).netPi;
    previous.push({ items: ret });
  }
  assert.equal(totalPi, 29900, 'المجموع ' + (totalPi / 100) + ' لا 299.00');
});

await test('مرتجع واحد لكل السطور دفعة واحدة: صافي = إجمالي الفاتورة', async () => {
  const items = Array.from({ length: 30 }, (_, i) => line(i + 1));
  const ret = items.map(i => ({ productId: i.productId, unitPrice: 100, quantity: 1 }));
  const res = d.netReturnTotalForInvoice(items, 5, ret, {});
  assert.equal(res.netPi, 299500, 'الصافي ' + (res.netPi / 100));
});

await test('خصم أكبر من الإجمالي: لا استرداد سالب ولا خصم يتجاوز السطور', async () => {
  const items = [line(1, 1, 100)];
  const res = d.netReturnTotalForInvoice(items, 150, [{ productId: 'p1', unitPrice: 100, quantity: 1 }], {});
  assert.equal(res.netPi, 0, 'الصافي ' + res.netPi);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
