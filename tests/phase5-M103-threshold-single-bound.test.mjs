/**
 * M-103 — «أقل من 50» حد واحد. المنتج كان بيحط **حد أعلى وحد أدنى مع بعض**.
 *
 * العيب: في `available_products` الفلتر `p.currentStock > 0 && matchesThreshold(...)`. لما السؤال
 * بيقول «أقل من 50» (حد أعلى بس) الكود بيزوّد عليه `> 0` من نفسه، فالصنف اللي رصيده **صفر**
 * بيختفي — والملخص بيقول بالحرف «برصيد أكبر من صفر»، يعني حد أدنى ما حدش طلبه. والعنوان ما بيسمّيش
 * الـ50 خالص. نفس السؤال على نية `low_stock` بيرجّع الصنفين (٠ و٢٠) — يعني نيتين لنفس السؤال
 * بيدّوا نتيجتين مختلفتين.
 *
 * نوع الحارس: **بيشغّل المنتج** — بينادي `understandAndExecute` على المحرك الحقيقي.
 * حد القياس: بيقيس الصفوف اللي رجعت والنص اللي بيوصفها. مش بيقيس الشاشة.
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

const out = path.join(os.tmpdir(), `agri-m103-${process.pid}.mjs`);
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
const prod = (id, name, stock) => ({
  id, name, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة',
  purchasePrice: 10, salePrice: 20, minStock: 5, currentStock: stock, category: 'insecticide',
  notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const DATA = {
  customers: [], representatives: [],
  products: [prod('p0', 'صنف صفر', 0), prod('p1', 'صنف عشرين', 20), prod('p2', 'صنف تمانين', 80)],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};
const ask = (q) => understandAndExecute(q, DATA, { now: NOW });
const names = (r) => (r.table ? r.table.rows.map((row) => String(row[0])) : []);
const text = (r) => [r.title, r.summary, r.periodLabel, r.warning].filter(Boolean).join(' | ');

await test('«أقل من 50» ⇒ حد أعلى بس: الصنف اللي رصيده صفر داخل، والتمانين بره', () => {
  const r = ask('الأصناف اللي مخزونها أقل من 50');
  const got = names(r);
  assert.ok(got.includes('صنف صفر'), 'الصنف اللي رصيده صفر اتشال — يعني اتزاد حد أدنى ما حدش طلبه: ' + got.join(' · '));
  assert.ok(got.includes('صنف عشرين'), 'الصنف ٢٠ مش موجود: ' + got.join(' · '));
  assert.ok(!got.includes('صنف تمانين'), 'الصنف ٨٠ دخل والشرط أقل من ٥٠: ' + got.join(' · '));
});

await test('النص بيسمّي الحد اللي اتسأل عنه، ومش بيدّعي «أكبر من صفر»', () => {
  const r = ask('الأصناف اللي مخزونها أقل من 50');
  const t = text(r);
  assert.match(t, /أقل من/, 'مفيش ذكر للحد اللي المستخدم طلبه: ' + t);
  assert.match(t, /50/, 'الرقم ٥٠ مش مذكور: ' + t);
  assert.ok(!/أكبر من صفر/.test(t), 'بيعلن حد أدنى ما اتطلبش: ' + t);
});

await test('نفس السؤال على نية النواقص بيدي نفس المجموعة', () => {
  const a = names(ask('الأصناف اللي مخزونها أقل من 50')).sort();
  const b = names(ask('أصناف قربت تخلص أقل من 50')).sort();
  assert.deepEqual(a, b, 'نيتين لنفس السؤال بيدّوا مجموعتين مختلفتين: ' + a.join('·') + ' ≠ ' + b.join('·'));
});

await test('ضابط: «أكبر من 50» ⇒ التمانين بس', () => {
  // بالسؤال ده على نية النواقص: صيغة «مخزونها أكبر من 50» لوحدها بتروح ranking (عيب مسجّل بره البند ده)
  const got = names(ask('أصناف قربت تخلص أكبر من 50'));
  assert.deepEqual(got.sort(), ['صنف تمانين'], 'الحد الأدنى ما اشتغلش: ' + got.join(' · '));
});

await test('ضابط: «من 20 لـ 50» ⇒ العشرين بس (المدى لسه مدى)', () => {
  const got = names(ask('الأصناف اللي مخزونها من 20 لـ 50'));
  assert.deepEqual(got.sort(), ['صنف عشرين'], 'المدى ما اشتغلش: ' + got.join(' · '));
});

await test('ضابط: من غير حد رقمي، «الأصناف المتاحة» لسه بتشيل الصفر', () => {
  const got = names(ask('الأصناف المتاحة'));
  assert.ok(!got.includes('صنف صفر'), 'الصفر دخل في «متاح»: ' + got.join(' · '));
  assert.deepEqual(got.sort(), ['صنف تمانين', 'صنف عشرين'].sort(), 'قائمة المتاح اتغيرت: ' + got.join(' · '));
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
