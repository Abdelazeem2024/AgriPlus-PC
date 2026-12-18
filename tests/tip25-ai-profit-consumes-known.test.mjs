/**
 * tip25-ج — المساعد يستدعي نفس تعريف الربح المعروف بدل حساب ثانٍ (حكم المالك، 10 ديسمبر).
 *
 * قبل التغيير: المساعد كان يطبع `netProfit` غير المفلتر، وعلى تركيبة فيها فاتورة تالفة كان
 * يقول 850 بينما شاشة الأرباح تطبع 450 (knownNetProfit)، ولا يذكر أي استبعاد.
 * بعد التغيير: الجواب يطبع knownNetProfit الذي تعرضه الشاشة، ويسمّي ما ورثه من استبعادات
 * (بنود تكلفتها غير معروفة بعددها، ومستندات لا تُقرأ بأرقامها) في سطر التحذير.
 *
 * المقياس على مسار التنفيذ الحقيقي `runAssistantQuerySync` (نفس ما يستدعيه التطبيق)، لا على getProfitSummary وحدها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `tip25ai-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/queryExecutor.ts'))};
export { getProfitSummary } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const q = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const DAY = '2026-12-09';
const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 0, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const inv = (id, number, total, items, extra = {}) => ({ id, number, customerId: 'c1', customerName: 'عميل', date: DAY, type: 'cash', items, subtotal: total, discount: 0, total, paidAmount: 0, status: 'confirmed', createdAt: DAY, ...extra });
const s1 = inv('i1', '1', 500, [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 250, total: 500, costAtSale: 100 }]);
const s2 = inv('i2', '2', 450, [{ productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 150, total: 450, costAtSale: 100 }]);
const damaged = inv('i6', '6', 400, [], { dataDamaged: true });
const unknownLine = inv('i3', '3', 300, [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150, total: 300 }]);

const data = (invoices) => ({
  products: [product], invoices, returns: [],
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', balance: 0, createdAt: DAY, updatedAt: DAY }],
  settings: { currency: 'ج.م' }, stockReceipts: [], stockMovements: [], payments: [], expenses: []
});

function ask(invoices) {
  const res = q.runAssistantQuerySync('صافي الربح هذا الشهر', data(invoices), {
    now: new Date('2026-12-09T12:00:00Z'), bypassProfitLock: true
  });
  return res.result;
}
const AR = '٠١٢٣٤٥٦٧٨٩';
// أرقام عربية-هندية بفواصل عربية: «٣٠٠٫٠٠» -> 300 ، «١٬٣٥٠٫٠٠» -> 1350
const num = (s) => {
  const latin = String(s)
    .replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)))
    .replace(/[٬,\s]/g, '')
    .replace(/٫/g, '.');
  const m = latin.match(/\d+(?:\.\d+)?/);
  return m ? Math.round(Number(m[0])) : NaN;
};

test('الجواب يطبع الربح المعروف الذي تطبعه الشاشة، لا صافياً ثانياً', () => {
  const invoices = [s1, s2, damaged];
  const r = ask(invoices);
  const fn = q.getProfitSummary(invoices, [], [product]);
  // ١٢ ديسمبر (TX-04): الصافي غير المفلتر بقى في حقل باسمه، و`netProfit` بقى الربح المؤكد
  assert.equal(fn.netProfitIncludingUnknown, 850, 'ضابط: الصافي غير المفلتر لازم يفضل 850');
  assert.equal(fn.netProfit, 450, 'TX-04: netProfit لازم يساوي الربح المؤكد');
  assert.equal(fn.knownNetProfit, 450, 'ضابط: الربح المعروف لازم يكون 450');
  assert.match(r.summary, /صافي الربح المعروف/, 'العنوان لسه بيقول «صافي الربح» بلا تمييز: ' + r.summary);
  const profitStat = r.stats.find(s => s.label.includes('الربح'));
  assert.ok(profitStat, 'مفيش سطر ربح في الجواب');
  assert.equal(num(profitStat.value), 450, 'الجواب طبع 850 (الصافي غير المفلتر) بدل 450 (المعروف): ' + profitStat.value);
  assert.equal(num(r.summary.split('هو')[1] || ''), 450, 'ملخص الجواب مش مطابق للشاشة: ' + r.summary);
});

test('الجواب يسمّي ما ورثه من استبعادات: عدد البنود ورقم المستند التالف', () => {
  const r = ask([s1, s2, damaged]);
  assert.ok(r.warning, 'مفيش تحذير بالاستبعادات');
  assert.match(r.warning, /مستبعد من الربح المعروف/, 'التحذير مش بيقول إنه استبعاد: ' + r.warning);
  assert.match(r.warning, /بند واحد تكلفته غير معروفة/, 'عدد البنود المجهولة مش مذكور: ' + r.warning);
  assert.match(r.warning, /مستند واحد بنوده لا تُقرأ \(6\)/, 'المستند التالف مش مسمّى برقمه: ' + r.warning);
});

test('بنود مجهولة + مستند تالف: العدّ تراكمي والرقم مطابق للمعروف', () => {
  const invoices = [s1, unknownLine, damaged];
  const r = ask(invoices);
  const fn = q.getProfitSummary(invoices, [], [product]);
  assert.equal(fn.knownNetProfit, 300, 'ضابط: الربح المعروف في هذه التركيبة لازم 300: ' + fn.knownNetProfit);
  const profitStat = r.stats.find(s => s.label.includes('الربح'));
  assert.equal(num(profitStat.value), 300, 'الجواب طبع ' + profitStat.value + ' بدل 300');
  assert.match(r.warning, /بندان تكلفته غير معروفة/, 'العدّ مش تراكمي (المفروض 2): ' + r.warning);
  assert.match(r.warning, /مستند واحد بنوده لا تُقرأ/, 'المستند التالف مش معدود: ' + r.warning);
});

test('ضابط: تركيبة سليمة تُطبع بلا تحذير استبعاد والأرقام كما كانت', () => {
  const r = ask([s1, s2]);
  assert.equal(num(r.stats.find(s => s.label.includes('الربح')).value), 450, 'الربح في التركيبة السليمة اتغيّر');
  assert.equal(r.warning, undefined, 'تحذير استبعاد في تركيبة سليمة: ' + r.warning);
});

test('جدول أرباح العملاء يقرأ الربح المعروف بدل حساب الصف بنفسه', () => {
  const invoices = [s1, unknownLine, damaged];
  const r = q.runAssistantQuerySync('أرباح العملاء', data(invoices), { now: new Date('2026-12-09T12:00:00Z'), bypassProfitLock: true }).result;
  assert.equal(r.intent, 'profit_by_customer', 'السؤال ما راحش لجدول أرباح العملاء: ' + r.intent);
  const row = r.table && r.table.rows[0];
  assert.ok(row, 'مفيش صف في الجدول');
  const profitCell = row[row.length - 1];
  assert.equal(num(profitCell), 300, 'الجدول طبع ' + profitCell + ' بدل 300 (الصافي غير المفلتر 1000)');
  assert.match(r.table.headers.join(' '), /المعروف/, 'عنوان عمود الربح لسه بلا تمييز: ' + r.table.headers.join(' '));
  assert.match(r.summary, /مستبعدة من الربح المعروف/, 'الجملة مش بتسمّي المستبعدات: ' + r.summary);
});

test('أعلى الأصناف ربحية: سطر بلا تكلفة وقت البيع مش بياخد سعر شراء اليوم تكلفة', () => {
  // سطر مجهول التكلفة للصنف نفسه (purchasePrice اليوم = 100). قبل التغيير كان يُحسب بتكلفة 100.
  const r = q.runAssistantQuerySync('أعلى الأصناف ربحية', data([s1, unknownLine]), { now: new Date('2026-12-09T12:00:00Z'), bypassProfitLock: true }).result;
  assert.equal(r.intent, 'top_profitable_products', 'السؤال ما راحش لجدول الأصناف: ' + r.intent);
  const row = r.table && r.table.rows[0];
  assert.ok(row, 'مفيش صف في الجدول');
  const profitCell = row[row.length - 1];
  assert.equal(num(profitCell), 300, 'الصنف اتحسب ' + profitCell + ' بدل 300 (كان بياخد سعر شراء اليوم تكلفة لسطر مجهول)');
  assert.match(r.summary, /مستبعد من الربح المعروف: 2 وحدة/, 'الوحدات المستبعدة مش مسمّاة: ' + r.summary);
  assert.match(r.calculationNote, /ولا يُقدَّر بسعر شراء اليوم/, 'الملاحظة مش بتقول إن سعر اليوم مش تكلفة: ' + r.calculationNote);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
