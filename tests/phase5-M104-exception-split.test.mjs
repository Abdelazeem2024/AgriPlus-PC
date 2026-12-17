/**
 * M-104 — تقسيم الاستثناء بيقطع السؤال عند «غير»/«بدون» داخل عبارة.
 * (سطر ٢٦٨ من نص الخطة مقطوع عند «…» فمفيش مثال في المصدر — الأربع جمل تحت مقيسة على الشجرة.)
 *
 * العيب المقيس: `splitOnIndependentConjunction` بيرفض التقسيم لو الجزء الشمال بينتهي بعبارة نفي
 * (`(?:ما عدا|باستثناء|غير|بدون)\s+[^و]+$`). الحماية دي صح لما «و» تكون جوّه قائمة الاستثناء
 * («غير أحمد ومحمد»)، لكنها بتمنع تقسيم سؤال مركب حقيقي:
 *   «مبيعات بدون خصم وكام اتحصل الشهر ده» ⇒ جملة واحدة، والطلب التاني بيتوه.
 *   «اصناف بدون رصيد وكام مبيعات النهارده» ⇒ جملة واحدة، وبتتقرا نية مديونية عملاء.
 * الإصلاح: الحماية تفضل شغالة إلا لو الجزء اليمين نفسه بيبدأ بأداة سؤال/مؤشر (كام/مبيعات/تحصيل…).
 *
 * نوع الحارس: **بيشغّل المنتج** — `splitCompoundQuery` + `understandAndExecute` الحقيقيين.
 * حد القياس: عدد الجمل والنتائج. مش بيقيس الشاشة.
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

const out = path.join(os.tmpdir(), `agri-m104-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/aiEngine.ts'))};
      export { splitCompoundQuery } from ${JSON.stringify(path.resolve('src/lib/ai/compoundSplitter.ts'))};
      export { extractEntities } from ${JSON.stringify(path.resolve('src/lib/ai/entityExtractor.ts'))};
      export { getOrBuildAIIndex } from ${JSON.stringify(path.resolve('src/lib/ai/indexCache.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out
});
const m = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const NOW = new Date(2026, 11, 11, 12, 0, 0);
const cust = (id, name, bal) => ({
  id, name, phone: '010000000' + id, address: '', region: '', notes: '', status: 'active',
  openingBalance: bal, createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const inv = (id, number, cid, cname, date, total) => ({
  id, number, customerId: cid, customerName: cname, items: [], subtotal: total, discount: 0, total,
  notes: '', date, createdAt: date + 'T10:00:00Z', updatedAt: date + 'T10:00:00Z'
});
const DATA = {
  customers: [cust('1', 'أحمد محمد', 300), cust('2', 'محمد علي', 120), cust('3', 'سعيد حسن', 40)],
  representatives: [],
  products: [{ id: 'p1', name: 'أميرال سوبر', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 10, salePrice: 20, minStock: 5, currentStock: 0, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
  invoices: [inv('i1', 'INV-1', '1', 'أحمد محمد', '2026-12-10', 500), inv('i2', 'INV-2', '2', 'محمد علي', '2026-12-09', 300)],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};
const ask = (q) => m.understandAndExecute(q, DATA, { now: NOW });

const SENTENCES = [
  'مبيعات بدون خصم وكام اتحصل الشهر ده',
  'مين العملاء اللي عليهم فلوس غير أحمد وكام عددهم',
  'مبيعات غير المدفوعة وكام اتحصل',
  'اصناف بدون رصيد وكام مبيعات النهارده'
];

await test('الأربع جمل المركبة بتتقسّم لطلبين', () => {
  const bad = SENTENCES.filter((q) => m.splitCompoundQuery(q).length < 2);
  assert.deepEqual(bad, [], 'جمل ما اتقسمتش: ' + bad.join(' || '));
});

await test('«مبيعات بدون خصم وكام اتحصل الشهر ده» ⇒ الطلبين الاتنين بيتجاوبوا', () => {
  const r = ask(SENTENCES[0]);
  const subs = r.subResults || [];
  assert.equal(subs.length, 2, 'مفيش طلبين في النتيجة: ' + r.title);
  const all = subs.map((s) => s.title + ' ' + (s.summary || '')).join(' | ');
  assert.match(all, /مبيعات/, 'جزء المبيعات ضاع');
  assert.match(all, /تحصيل|محصل/, 'جزء التحصيل ضاع: ' + all.slice(0, 200));
});

await test('«اصناف بدون رصيد وكام مبيعات النهارده» ⇒ الطلبين الاتنين بيتجاوبوا', () => {
  const r = ask(SENTENCES[3]);
  const subs = r.subResults || [];
  assert.equal(subs.length, 2, 'مفيش طلبين: ' + r.title);
  const all = subs.map((s) => s.title + ' ' + (s.summary || '')).join(' | ');
  assert.match(all, /مبيعات/, 'جزء المبيعات ضاع: ' + all.slice(0, 200));
});

await test('ضابط: «غير أحمد ومحمد» قائمة استثناء واحدة — ما تتقسمش', () => {
  const q = 'العملاء اللي عليهم فلوس غير أحمد ومحمد';
  assert.equal(m.splitCompoundQuery(q).length, 1, 'قائمة الاستثناء اتقسمت');
  const ents = m.extractEntities(q, m.getOrBuildAIIndex(DATA));
  const hints = ents.excludedTextHints.join(' ');
  assert.match(hints, /احمد/, 'اسم الاستثناء الأول ضاع: ' + hints);
  assert.match(hints, /محمد/, 'اسم الاستثناء التاني ضاع: ' + hints);
});

await test('ضابط: «مبيعات بدون خصم» لوحدها جملة واحدة', () => {
  assert.equal(m.splitCompoundQuery('مبيعات بدون خصم').length, 1);
});

await test('ضابط: «بعت كام النهارده وكام اتحصل» لسه بتتقسم', () => {
  assert.equal(m.splitCompoundQuery('بعت كام النهارده وكام اتحصل').length, 2);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
