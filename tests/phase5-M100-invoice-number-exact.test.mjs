/**
 * M-100 — «فاتورة رقم X» لازم ترجّع الفاتورة اللي رقمها هو، مش أول فاتورة فيها الأرقام.
 *
 * العيب: `entityExtractor` كان `invoices.find(i => i.number.endsWith(q) || i.number.includes(q))`.
 * `includes` بيطابق جزء من **تاريخ** الفاتورة كمان: «فاتورة رقم 1211» كان بيطابق
 * `INV-20261211-0001` (الـ1211 جوّه 20261211) بدل `INV-20260101-1211`.
 * و`find` بياخد أول واحد في ترتيب المصفوفة، مش الأقرب.
 *
 * نوع الحارس: **بيشغّل المنتج** — بينادي `understandAndExecute` على نفس المحرك اللي الشاشة بتناديه.
 * حد القياس: بيقيس الفاتورة اللي رجعت في النتيجة. مش بيقيس عرضها على الشاشة.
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

const out = path.join(os.tmpdir(), `agri-m100-${process.pid}.mjs`);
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
const cust = (id, name) => ({ id, name, phone: '0100000000' + id, address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
const inv = (id, number, customerId, customerName, date, total) => ({
  id, number, customerId, customerName, items: [], subtotal: total, discount: 0, total,
  notes: '', date, createdAt: date + 'T10:00:00Z', updatedAt: date + 'T10:00:00Z'
});
function data(invoices) {
  return {
    customers: [cust('c1', 'عميل ألف'), cust('c2', 'عميل باء')],
    representatives: [], products: [], collections: [], returns: [], stockReceipts: [],
    inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    invoices,
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: true, type: 'permanent', machineId: 'AAAA' },
    auditLogs: [], trialStart: '2026-01-01'
  };
}
const ask = (text, d) => understandAndExecute(text, d, { now: NOW });

const DATE_TRAP = inv('i1', 'INV-20261211-0001', 'c1', 'عميل ألف', '2026-12-11', 111);
const TAIL_HIT = inv('i2', 'INV-20260101-1211', 'c2', 'عميل باء', '2026-01-01', 222);

await test('«فاتورة رقم 1211» ⇒ اللي رقمها 1211، مش اللي تاريخها فيه 1211', () => {
  const r = ask('فاتورة رقم 1211', data([DATE_TRAP, TAIL_HIT]));
  const all = [r.title, r.summary, r.periodLabel].filter(Boolean).join(' | ');
  assert.match(all, /INV-20260101-1211/, 'ما رجّعش الفاتورة الصح: ' + all);
  assert.ok(!/INV-20261211-0001/.test(all), 'رجّع الفاتورة اللي فيها الأرقام جوّه التاريخ: ' + all);
});

await test('«فاتورة رقم 1005» وفيه فاتورة رقمها 11005 ⇒ «مفيش فاتورة»، مش الفاتورة الغلط', () => {
  const near = inv('i3', 'INV-20261211-11005', 'c1', 'عميل ألف', '2026-12-11', 333);
  const r = ask('فاتورة رقم 1005', data([near]));
  assert.equal(r.understood, false, 'رجّع فاتورة والرقم مش موجود: ' + r.title);
  const msg = [r.title, r.needsClarification].filter(Boolean).join(' | ');
  assert.match(msg, /1005/, 'الرسالة مش بتسمّي الرقم المطلوب: ' + msg);
});

await test('كود كامل صح «INV-20260101-1211» ⇒ بيرجّعها', () => {
  const r = ask('فاتورة INV-20260101-1211', data([DATE_TRAP, TAIL_HIT]));
  const all = [r.title, r.summary].filter(Boolean).join(' | ');
  assert.match(all, /INV-20260101-1211/, 'الكود الكامل ما اتعرفش: ' + all);
});

await test('كود كامل مش موجود ⇒ «مفيش فاتورة»، مش أول فاتورة شبهه', () => {
  const r = ask('فاتورة INV-20261211-9999', data([DATE_TRAP, TAIL_HIT]));
  assert.equal(r.understood, false, 'رجّع فاتورة برقم مش موجود: ' + r.title);
});

await test('فاتورتين بنفس الرقم النهائي ⇒ يختار الأحدث ويقول إن فيه غيرها', () => {
  const a = inv('i4', 'INV-20260301-0007', 'c1', 'عميل ألف', '2026-03-01', 444);
  const b = inv('i5', 'INV-20261005-0007', 'c2', 'عميل باء', '2026-10-05', 555);
  const r = ask('فاتورة رقم 0007', data([a, b]));
  const all = [r.title, r.summary, r.warning].filter(Boolean).join(' | ');
  assert.match(all, /INV-20261005-0007/, 'ما اختارش الأحدث: ' + all);
  assert.match(all, /0007/, 'مفيش تنبيه إن فيه فواتير تانية بنفس الرقم: ' + all);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
