/**
 * «مين العملاء اللي عليهم أقل من 50» — إجابة غلط: «لم أجد عميلاً بهذا الاسم».
 *
 * العيب (مقيس ١١ ديسمبر): نفس السؤال بـ«أكتر من 100» بيروح نية `customers_with_debt` صح،
 * وبـ«أقل من 50» بيروح `customer_debt` (عميل واحد بالاسم) فيرد «لم أجد عميلاً أو مندوباً بهذا الاسم».
 * السبب: نية الجمع كانت بتتحسب من كلمة تصنيف (ranking) مع «عليهم»، و«أقل» مش كلمة تصنيف،
 * فالسؤال كان بيقع على مسار العميل الواحد. الصيغة «العملاء اللي عليهم …» هي اللي لازم تحدّد النية.
 *
 * نوع الحارس: **بيشغّل المنتج** — `understandAndExecute` على المحرك الحقيقي.
 * حد القياس: النية والصفوف اللي رجعت. مش بيقيس الشاشة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `agri-debtrouting-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/aiEngine.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out
});
const { understandAndExecute } = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const NOW = new Date(2026, 11, 11, 12, 0, 0);
const cust = (id, name, bal) => ({
  id, name, phone: '010000000' + id, address: '', region: '', notes: '', status: 'active',
  openingBalance: bal, createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const DATA = {
  customers: [cust('1', 'أحمد محمد', 300), cust('2', 'محمد علي', 120), cust('3', 'سعيد حسن', 40)],
  representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};
const ask = (q) => understandAndExecute(q, DATA, { now: NOW });
const names = (r) => (r.table ? r.table.rows.map((row) => String(row[0])) : []);

await test('«مين العملاء اللي عليهم أقل من 50» ⇒ قائمة عملاء، مش «مفيش عميل بالاسم ده»', () => {
  const r = ask('مين العملاء اللي عليهم أقل من 50');
  const t = [r.title, r.needsClarification].filter(Boolean).join(' | ');
  assert.ok(!/لم أجد عميلاً/.test(t), 'لسه بيرد «مفيش عميل بالاسم ده»: ' + t);
  assert.equal(r.intent, 'customers_with_debt', 'النية غلط: ' + r.intent);
  assert.deepEqual(names(r).sort(), ['سعيد حسن'], 'العملاء اللي عليهم أقل من ٥٠: ' + names(r).join(' · '));
});

await test('نفس السؤال بصيغة «… أقل من 50 جنيه»', () => {
  const r = ask('مين العملاء اللي عليهم أقل من 50 جنيه');
  assert.ok(!/لم أجد عميلاً/.test(String(r.title || '') + String(r.needsClarification || '')), 'لسه إجابة العميل الواحد');
  assert.deepEqual(names(r).sort(), ['سعيد حسن'], 'النتيجة: ' + names(r).join(' · '));
});

await test('ضابط: «أكتر من 100» ما اتغيرش', () => {
  const r = ask('مين العملاء اللي عليهم أكتر من 100');
  assert.deepEqual(names(r).sort(), ['أحمد محمد', 'محمد علي'].sort(), 'النتيجة اتغيرت: ' + names(r).join(' · '));
});

await test('ضابط: «مين العميل أحمد» لسه حساب عميل واحد', () => {
  const r = ask('مين العميل أحمد');
  assert.equal(r.intent, 'customer_debt', 'النية اتغيرت: ' + r.intent);
  assert.match(String(r.title || ''), /حساب العميل/, 'العنوان: ' + r.title);
});

await test('ضابط: «مين عليهم فلوس» لسه كل المديونين', () => {
  const r = ask('مين عليهم فلوس');
  assert.deepEqual(names(r).sort(), ['أحمد محمد', 'سعيد حسن', 'محمد علي'].sort(), 'النتيجة اتغيرت: ' + names(r).join(' · '));
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
