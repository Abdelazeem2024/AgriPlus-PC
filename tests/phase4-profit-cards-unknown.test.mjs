/**
 * ٠٨ (١١ ديسمبر) — بطاقات الأرباح: «غير معروف» مش «0.00».
 *
 * الحالة المقيسة (الباكاب الحقيقي): مبيعات ١٢٬٨٥٠٫٠٠ في ١٢ بند، كلهم تكلفتهم غير معروفة.
 * الشاشة كانت بتعرض «تكلفة المبيعات (FIFO) 0.00» و«صافي الربح 0.00» — والصفر رقم معقول،
 * فالمحل ما بيشكّش فيه. بعنا بـ١٢٬٨٥٠ والتكلفة صفر والربح صفر: التلاتة مستحيل يكونوا صح مع بعض.
 *
 * النوع: **بيشغّل قرار المنتج** — `profitCards` هي نفس الدالة اللي الشاشة بترسم منها البطاقات.
 *
 * التشغيل: node phase4-profit-cards-unknown.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pcards-'));
fs.writeFileSync(path.join(work, 'entry.js'), `export * from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'profitCards.ts'))};\n`);
const bundle = path.join(work, 'pc.cjs');
await esbuild.build({
  entryPoints: [path.join(work, 'entry.js')], bundle: true, format: 'cjs', platform: 'node',
  outfile: bundle, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
});
const P = await import(pathToFileURL(bundle).href);

// الحالة اللي القارئ قاسها على الباكاب الحقيقي.
const ALL_UNKNOWN = {
  sales: 12850, cost: 0, knownSales: 0, knownNetProfit: 0,
  unknownCostLines: 12, unknownCostSales: 12850,
};

console.log('\nأ) كل البنود تكلفتها غير معروفة: مفيش «0.00» على التكلفة ولا على الربح:');
test('التكلفة «غير معروف» مش 0.00', () => {
  const c = P.profitCards(ALL_UNKNOWN).cost;
  assert.equal(c.value, 'غير معروف', 'التكلفة: ' + c.value);
  assert.ok(!/0[.,]00/.test(c.value), 'لسه رقم صفر: ' + c.value);
  assert.equal(c.tone, 'unknown');
});
test('الربح «غير معروف» مش 0.00، والسطر بيقول العدد والمبلغ', () => {
  const c = P.profitCards(ALL_UNKNOWN).profit;
  assert.equal(c.value, 'غير معروف', 'الربح: ' + c.value);
  assert.ok(!/0[.,]00/.test(c.value), 'لسه رقم صفر: ' + c.value);
  assert.match(c.note, /12 بند/, 'السطر مش بيعدّ البنود: ' + c.note);
  assert.match(c.note, /12,850/, 'السطر مش بيقول المبلغ: ' + c.note);
  assert.match(c.note, /مش صفر/, 'السطر مش بينفي الصفر: ' + c.note);
});
test('المبيعات تفضل رقمها (مقاسة) وجانبها إنها كلها بلا تكلفة', () => {
  const c = P.profitCards(ALL_UNKNOWN).sales;
  assert.match(c.value, /12,850/, 'المبيعات: ' + c.value);
  assert.match(c.note, /كلها بلا تكلفة معروفة/, 'السطر: ' + c.note);
});
test('النسبة «—» مش 0%', () => {
  const c = P.profitCards(ALL_UNKNOWN).ratio;
  assert.equal(c.value, '—', 'النسبة: ' + c.value);
});

console.log('\nب) خليط (فيه بنود معروفة): «الربح المؤكد» + قد إيه مش داخل:');
const MIXED = {
  sales: 17050, cost: 2000, knownSales: 4200, knownNetProfit: 2200,
  unknownCostLines: 12, unknownCostSales: 12850,
};
test('الربح: «الربح المؤكد» بالرقم والسطر بيقول اللي مش داخل', () => {
  const c = P.profitCards(MIXED).profit;
  assert.equal(c.label, 'الربح المؤكد', 'العنوان: ' + c.label);
  assert.match(c.value, /2,200/, 'الرقم: ' + c.value);
  assert.match(c.note, /12,850/, 'السطر: ' + c.note);
  assert.match(c.note, /12 بند/, 'السطر: ' + c.note);
});
test('التكلفة: رقمها على المعروف بس، والسطر بيقول كده', () => {
  const c = P.profitCards(MIXED).cost;
  assert.match(c.value, /2,000/, 'التكلفة: ' + c.value);
  assert.match(c.note, /البنود المعروفة/, 'السطر: ' + c.note);
});
test('النسبة بتتحسب على المعروف بس', () => {
  assert.equal(P.profitCards(MIXED).ratio.value, '52%', P.profitCards(MIXED).ratio.value);
});

console.log('\nب٢) المجهول مرتجع بس (مش مبيعات): السطر بيسمّي مبلغ المرتجع، مش «0.00»:');
test('مرتجع تالف واحد (٤٠٠) جانب فاتورة معروفة: مفيش «0.00» في أي سطر', () => {
  const cards = P.profitCards({
    sales: 300, cost: 200, knownSales: 300, knownNetProfit: 100,
    unknownCostLines: 1, unknownCostSales: 0, unknownCostReturns: 400,
  });
  const all = [cards.sales.note, cards.cost.note, cards.profit.note].join(' | ');
  // صفر لوحده — «400.00» فيها «0.00» جوّاها، فالمطابقة على المبلغ الكامل.
  assert.ok(!/(^|[^\d])0[.,]00\s*ج/.test(all), 'لسه فيه صفر كدّاب: ' + all);
  assert.match(cards.profit.note, /مرتجعاتها 400/, cards.profit.note);
  assert.match(cards.cost.note, /مرتجعاتها 400/, cards.cost.note);
  assert.equal(cards.sales.note, '', 'المبيعات مالهاش دخل بالمرتجع: ' + cards.sales.note);
});

console.log('\nج) كله معروف: مفيش «غير معروف» ولا سطور تحذير (الحارس مش بيشوّه الصح):');
const KNOWN = {
  sales: 5000, cost: 3000, knownSales: 5000, knownNetProfit: 2000,
  unknownCostLines: 0, unknownCostSales: 0,
};
test('التكلفة والربح أرقام، والعناوين زي ما كانت، ومفيش سطر', () => {
  const cards = P.profitCards(KNOWN);
  assert.match(cards.cost.value, /3,000/, cards.cost.value);
  assert.match(cards.profit.value, /2,000/, cards.profit.value);
  assert.equal(cards.profit.label, 'صافي الربح', cards.profit.label);
  assert.equal(cards.cost.note, '');
  assert.equal(cards.profit.note, '');
  assert.equal(cards.sales.note, '');
  assert.equal(cards.ratio.value, '40%', cards.ratio.value);
});
test('صفر حقيقي (مبيعات صفر، مفيش بنود): يفضل رقم مش «غير معروف»', () => {
  const cards = P.profitCards({ sales: 0, cost: 0, knownSales: 0, knownNetProfit: 0, unknownCostLines: 0, unknownCostSales: 0 });
  assert.ok(!/غير معروف/.test(cards.profit.value), 'صفر مقاس اتحوّل مجهول: ' + cards.profit.value);
  assert.ok(!/غير معروف/.test(cards.cost.value), 'صفر مقاس اتحوّل مجهول: ' + cards.cost.value);
});

console.log('\nج٢) صف العميل بنفس حكم الكارت (مش جوابين على شاشة واحدة):');
test('كل مبيعات العميل بلا تكلفة ⇒ «غير معروف» مش «الربح المؤكد 0.00»', () => {
  const r = P.customerRowProfit({ sales: 12850, unknownCostSales: 12850, knownProfit: 0, unknownCostLines: 12 });
  assert.equal(r.kind, 'unknown', r.kind);
  assert.equal(r.text, 'غير معروف', r.text);
});
test('خليط عند العميل ⇒ «الربح المؤكد» بالرقم (زي الكارت)', () => {
  const r = P.customerRowProfit({ sales: 13150, unknownCostSales: 12850, knownProfit: 100, unknownCostLines: 12 });
  assert.equal(r.kind, 'partial', r.kind);
  assert.match(r.text, /الربح المؤكد/, r.text);
  assert.match(r.text, /100/, r.text);
});
test('كله معروف ⇒ الرقم زي ما هو', () => {
  const r = P.customerRowProfit({ sales: 5000, unknownCostSales: 0, knownProfit: 2000, unknownCostLines: 0 });
  assert.equal(r.kind, 'known', r.kind);
  assert.match(r.text, /2,000/, r.text);
});
test('الشاشة بترسم الصف من الدالة', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
  assert.match(src, /customerRowProfit\(c\)\.text/, 'الصف مش بيقرا الدالة');
});

console.log('\nد) الشاشة بترسم من الدالة دي (مش نسخة تانية):');
test('Profits.tsx بينادي profitCards للبطاقات الأربع', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
  assert.match(src, /const cards = profitCards\(\{/, 'الشاشة مش بتنادي الدالة');
  for (const k of ['cards.sales.value', 'cards.cost.value', 'cards.profit.value', 'cards.ratio.value']) {
    assert.ok(src.includes(k), 'البطاقة مش مربوطة: ' + k);
  }
  assert.ok(src.includes('{c.note &&'), 'السطر التحذيري مش معروض');
});

// ── tip31: الصف والكروت على نفس المستند التالف ──────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
  // (أ) فاتورة `dataDamaged` بلا بنود: الصف لازم يقول «غير معروف» — نفس المدخل اللي خلية
  // التكلفة بتستخدمه. قبل كده كان بيقول ربح 400.00 · 100% على تكلفة «غير معروفة» في نفس السطر.
  const rowUnknown = src.includes('dataDamaged: (inv as any).dataDamaged === true');
  console.log(rowUnknown ? '  ✓' : '  ✗', 'صف المستند التالف بيدخل قرار «الربح غير معروف»');
  rowUnknown ? passed++ : failed++;
  // (ب) الكارت أقل من مجموع الجدول ⇒ الملاحظة بتسمّي المستند وقيمته
  // ١٢ ديسمبر (قرار المالك): إيراد التالف **داخل** الإجمالي، والملاحظة بتسمّي المستند ومبلغه
  // وتقول إن ربحه هو اللي برّه. الاسم والمبلغ لسه مطلوبين — النص اللي اتغيّر هو حكم الإدراج.
  const cardNames = /damagedInvoices\.length > 0[\s\S]{0,500}إيرادها داخل الإجمالي/.test(src);
  console.log(cardNames ? '  ✓' : '  ✗', 'ملاحظة كارت المبيعات بتسمّي المستند ومبلغه وتقول إن إيراده داخل الإجمالي');
  cardNames ? passed++ : failed++;
  // (ج) كارت تكلفة المرتجعات: الحارس النصي اللي كان هنا اتشال (١١ ديسمبر) — كان بيقيس وجود
  // السطر `/returnsCost === 0 && unknownCostReturns > 0 ? 'غير معروف'/` في المصدر: يقع لو الشرط
  // اتحوّل لدالة مساعدة وهو سليم، ويفضل أخضر لو `returnsCost`/`unknownCostReturns` اتحسبوا غلط.
  // المقيس دلوقتي من الشجرة المرسومة في `tip31-returns-cost-card-rendered.test.mjs`.
}

{
  // أي عدّاد «مستبعد» لازم يقول بأي سبب — وإلا بيتعارض مع عدّاد تاني على نفس الشاشة.
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
  // عدّادين مسمّيين: «بسبب مبلغ غير مقروء» و«بسبب بنود لا تُقرأ» — مجموعهم = اللي النطاق بيقوله.
  const twoCounters = /مستبعد بسبب مبلغ غير مقروء: \{unreadableExcludedRecords\}[\s\S]{0,300}ومستبعد بسبب بنود لا تُقرأ: \{damagedInvoices\.length \+ damagedReturnCount\}/.test(src);
  // كل سجل داخل الرقم لازم يتسمّى في نفس السطر — رقم ٢ وجنبه اسم واحد مش قابل للتحقق.
  const namesBoth = /damagedInvoices\.map\(\(i: any\) => `\$\{i\.number \|\| i\.id\} — \$\{formatCurrency\(i\.total\)\}`\)[\s\S]{0,200}damagedReturnNumbers/.test(src);
  console.log(namesBoth ? '  ✓' : '  ✗', 'العدّاد بيسمّي الفاتورة والمرتجع التالفين، مش واحد منهم');
  namesBoth ? passed++ : failed++;
  // ومفيش رقمين متضادين في نفس البانر: الجملة القديمة بقت مقصورة على سببها.
  const scopedSentence = /من ناحية المبلغ غير المقروء بس:/.test(src);
  console.log(scopedSentence ? '  ✓' : '  ✗', 'الجملة القديمة مقصورة على سببها (مبلغ غير مقروء)');
  scopedSentence ? passed++ : failed++;
  console.log(twoCounters ? '  ✓' : '  ✗', 'الاستبعاد بعدّادين مسمّيين (مبلغ غير مقروء + بنود لا تُقرأ)');
  twoCounters ? passed++ : failed++;
  // ومجموعهم لازم يساوي السجلات الخارجة فعلاً — نفس المدخلين اللي الكارت والصف بيستخدموهم.
  const sumMatches = /damagedInvoices\.length \+ damagedReturnCount/.test(src) && /unreadableExcludedRecords/.test(src);
  console.log(sumMatches ? '  ✓' : '  ✗', 'مجموع العدّادين من نفس مصادر الكارت');
  sumMatches ? passed++ : failed++;
}

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
if (failed) process.exit(1);
