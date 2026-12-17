/**
 * المرحلة 2 — D3c: بطاقة اللوحة تعرض المبلغ الغامض بنصه الخام وبالقراءتين، مشتقاً من السجل نفسه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const out = path.join(process.cwd(), `.tmp-d3c-dash-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `
      export { allMoneyMarks, deriveMoneyMarks } from './src/lib/moneyMarks.ts';
      export { default as MoneyMarkList } from './src/components/MoneyMarkList.tsx';
      export { renderToStaticMarkup } from 'react-dom/server';
      export { createElement } from 'react';
    `,
    resolveDir: path.resolve('.'), loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', jsx: 'automatic', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime']
});
const mod = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch {}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
// مبلغ نصي قديم في القاعدة: «1.005» — القراءتان 1.01 أو 1005
const dataWithText = {
  customers: [{ id: 'c1', name: 'مزارع', openingBalance: '1.005', createdAt: DAY, updatedAt: DAY }],
  products: [], invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], openingInventoryDocs: []
};

console.log('\n=== D3c: الوسم على بطاقة اللوحة ===\n');

await test('الوسم يُشتق من نص السجل الغامض بلا سطر وسم مخزَّن', async () => {
  const marks = mod.allMoneyMarks(dataWithText);
  assert.equal(marks.length, 1, 'عدد الوسوم: ' + JSON.stringify(marks));
  const f = marks[0].fields[0];
  assert.equal(marks[0].table, 'customers');
  assert.equal(marks[0].id, 'c1');
  assert.equal(f.raw, '1.005');
  assert.deepEqual(f.readings, [1.01, 1005]);
});

await test('البطاقة تعرض النص الخام والقراءتين معاً', async () => {
  const marks = mod.allMoneyMarks(dataWithText);
  const html = mod.renderToStaticMarkup(mod.createElement(mod.MoneyMarkList, { marks, onResolve: () => {} }));
  assert.ok(html.includes('1.005'), 'لا نص خام في البطاقة: ' + html.slice(0, 400));
  assert.ok(html.includes('1.01'), 'لا قراءة أدنى: ' + html.slice(0, 400));
  assert.ok(html.includes('1,005'), 'لا قراءة أعلى: ' + html.slice(0, 400));
  assert.ok(html.includes('1005'), 'لا نسخة بلا فواصل للقراءة الأعلى');
});

// AG-P2-D3c2 (تغيير تصميم بسببه): الوسم مشتق من السجل، والوسم المخزَّن يعيد النص الخام إلى حقله
// عند التحميل (electron/db.cjs) ثم يُشتق من السجل. فوسم بلا سجل — أو على حقل صار رقمه مقروءاً —
// لا يُعرض، لأن السجل هو الحاكم. والتكرار ممنوع كما كان.
await test('وسم مخزَّن مع سجله: يظهر مرة واحدة بلا تكرار، ووسم بلا سجل لا يظهر', async () => {
  const data = {
    ...dataWithText,
    moneyMarks: [{ table: 'customers', id: 'c1', fields: [{ field: 'openingBalance', raw: '1.005', readings: [1.01, 1005] }] },
      { table: 'products', id: 'p9', fields: [{ field: 'salePrice', raw: '2.500', readings: [2.5, 2500] }] }]
  };
  const marks = mod.allMoneyMarks(data);
  const keys = marks.flatMap(m => m.fields.map(f => `${m.table}|${m.id}|${f.field}`));
  assert.equal(keys.length, new Set(keys).size, 'تكرار في الوسوم: ' + keys.join(', '));
  assert.ok(keys.includes('customers|c1|openingBalance'), 'وسم السجل الحاضر غاب: ' + keys.join(', '));
  assert.ok(!keys.includes('products|p9|salePrice'), 'وسم بلا سجل ظهر على الشاشة: ' + keys.join(', '));
});

await test('وسم مخزَّن على حقل صار رقمه مقروءاً لا يُعرض', async () => {
  const data = {
    ...dataWithText,
    customers: [{ id: 'c1', name: 'مزارع', openingBalance: 1.01, createdAt: DAY, updatedAt: DAY }],
    moneyMarks: [{ table: 'customers', id: 'c1', fields: [{ field: 'openingBalance', raw: '1.005', readings: [1.01, 1005] }] }]
  };
  assert.equal(mod.allMoneyMarks(data).length, 0, 'وسم قديم على قيمة مقروءة: ' + JSON.stringify(mod.allMoneyMarks(data)));
});

await test('سجل سليم لا يولّد وسماً', async () => {
  const marks = mod.allMoneyMarks({ ...dataWithText, customers: [{ id: 'c1', openingBalance: 250 }] });
  assert.equal(marks.length, 0, 'وسم كاذب: ' + JSON.stringify(marks));
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
