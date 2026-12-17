/**
 * المرحلة 2 — س5: ورقة تكلفة المبيعات وتقييم المخزون.
 * الورقة بتحمل نطاقها بنفسها: الفترة، والسطور/الطبقات المجهولة التكلفة خارج القيمة — على الورق
 * مش على الشاشة بس. والأرقام هي أرقام الدفاتر نفسها لا حساب تاني.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

// الورقة بتستورد مساعد صياغة العدد من utils، فبنجمع الوحدتين في حزمة واحدة زي باقي الاختبارات
const bundlePath = path.join(os.tmpdir(), `agri-cost-sheet-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/booksSheet.ts'))};\nexport * from ${JSON.stringify(path.resolve('src/lib/utils.ts'))};`,
    resolveDir: process.cwd(),
    loader: 'ts'
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundlePath,
  logLevel: 'silent'
});
const { buildCostSheet, arabicCountPhrase } = await import(bundlePath);
process.on('exit', () => { try { fs.unlinkSync(bundlePath); } catch { /* ignore */ } });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const base = {
  costOfSales: 200,
  valuation: { value: 800, unknownLayers: 0, layers: 1 },
  openingStock: { value: 1000, units: 10, lines: 1, heldByRepsValue: 1000, unknownLines: 0 }
};

test('س5.1 الرقمان على الورقة، وبالفاصلة العشرية', () => {
  const sheet = buildCostSheet(base);
  const flat = sheet.rows.map((r) => r.join(' ')).join(' | ');
  assert.match(flat, /تكلفة المبيعات 200\.00/);
  assert.match(flat, /تقييم المخزون \(من الطبقات\) 800\.00/);
  assert.match(flat, /رأس المال في المخزون\) 1,000\.00/);
});

test('س5.2 النطاق مطبوع: الفترة', () => {
  const sheet = buildCostSheet({ ...base, fromDate: '2026-01-01', toDate: '2026-12-31' });
  assert.equal(sheet.scope[0], 'الفترة: 2026-01-01 إلى 2026-12-31');
  assert.equal(buildCostSheet(base).scope[0], 'الفترة: كل الفترة المسجّلة');
});

test('س5.3 التكلفة المجهولة مسمّاة على الورقة نفسها', () => {
  const sheet = buildCostSheet({
    ...base,
    valuation: { value: 800, unknownLayers: 2, layers: 5 },
    openingStock: { ...base.openingStock, unknownLines: 1 }
  });
  const scope = sheet.scope.join(' | ');
  assert.match(scope, /طبقتان بتكلفة غير معروفة خارج التقييم \(من أصل 5 طبقات\)/);
  assert.match(scope, /سطر واحد بتكلفة غير معروفة خارج القيمة \(من أصل سطر واحد\)/);
});

test('س5.4 مفيش استثناء = الورقة بتقولها بالكلام، مش بتسكت', () => {
  const sheet = buildCostSheet(base);
  const scope = sheet.scope.join(' | ');
  assert.match(scope, /تقييم المخزون: لا طبقات مستبعدة \(طبقة واحدة مقيّمة\)/);
  assert.match(scope, /بضاعة أول المدة: لا سطور مستبعدة \(سطر واحد مقيّم\)/);
  assert.doesNotMatch(scope, /بتكلفة غير معروفة/);
});

test('س5.5 سطر بيع بتكلفة غير معروفة بيتسمّى على الورقة باسم صنفه', () => {
  const sheet = buildCostSheet({ ...base, unknownSaleLines: { count: 1, names: ['مبيد بلا سعر'] } });
  const scope = sheet.scope.join(' | ');
  assert.match(scope, /تكلفة المبيعات: سطر بيع واحد بتكلفة غير معروفة خارج التكلفة — مبيد بلا سعر/);
});

test('س5.6 مفيش سطر بيع مستبعد = الورقة بتقولها، مش بتسكت', () => {
  const scope = buildCostSheet(base).scope.join(' | ');
  assert.match(scope, /تكلفة المبيعات: لا سطور مستبعدة \(كل سطور البيع مقيّمة\)/);
});

test('س5.7 صياغة العدد بالعربية: مفرد ومثنى وجمع ومفرد منصوب', () => {
  const lines = { one: 'سطر واحد', two: 'سطران', few: 'سطور', many: 'سطر' };
  assert.equal(arabicCountPhrase(1, lines), 'سطر واحد');
  assert.equal(arabicCountPhrase(2, lines), 'سطران');
  assert.equal(arabicCountPhrase(5, lines), '5 سطور');
  assert.equal(arabicCountPhrase(11, lines), '11 سطر');
  assert.equal(arabicCountPhrase(100, lines), '100 سطر');
  const layers = { one: 'طبقة واحدة', two: 'طبقتان', few: 'طبقات', many: 'طبقة' };
  assert.equal(arabicCountPhrase(5, layers), '5 طبقات');
  assert.equal(arabicCountPhrase(12, layers), '12 طبقة');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
