/**
 * ١١ ديسمبر (مراجعة المدقق): أربعة أرقام بتوصل للمحل أو للعميل وهي مش مبنية على قراية.
 *
 * القاعدة الواحدة: الرقم اللي بيتطبع أو بيتقال لازم يفرّق — يترفض بصوت أو يتسمّى،
 * مش يتقصّ ومش يتخمّن.
 *
 *  ١) `invoicePrint.ts` — تحصيل غير مقروء كان يتقرا صفر، فالمتبقي بيتضخّم على ورق العميل.
 *  ٢) `AppContext.tsx` (رفض حذف المندوب) — تكلفة مجهولة كانت «بقيمة 0.00» وفي عهدته بضاعة.
 *  ٣) `RepresentativeStatement.tsx` — نفس الشيء على كشف المندوب اللي بيروح له.
 *  ٤) `Products.tsx` — سعر مخزَّن نص ⇒ `NaN` في قايمة الأصناف.
 *  ٥) `booksSheet.ts` — «المعادلة تقفل بصفر» والعدّادات جنبها بتقول «٣ سطر بتكلفة غير معروفة».
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// ── حزمة: الورق (invoicePrint + booksSheet) ──
const tmp = path.join(ROOT, `.print-truth-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { buildInvoiceSheetHtml } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/invoicePrint.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent',
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'text' }
});
const P = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const invoice = {
  id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-10',
  subtotal: 100, discount: 0, total: 100, notes: '',
  items: [{ productId: 'p1', productName: 'سكر', quantity: 1, price: 100, total: 100, unitPrice: 100 }]
};
const baseData = (collections) => ({
  settings: { name: 'مؤسسة', currency: 'ج.م', invoicePaperSize: 'A4' },
  products: [{ id: 'p1', name: 'سكر', salePrice: 100 }],
  customers: [{ id: 'c1', name: 'عميل' }],
  collections, invoices: [invoice]
});

// تغيير ليبل مقصود ١١/١٢ (قرار المالك ١٧:١٥): سطر الورقة بقى «المدفوع على الفاتورة … · المتبقي
// عليها …» وسطر تاني «حساب العميل: …» — فالليبل القديم «المدفوع:» مكانهش. الأرقام اللي بيتحقق
// منها التست زي ما هي، بس على النص المرسوم الجديد.
// ───────────────── ١) ورق العميل ─────────────────
console.log('\n١) فاتورة العميل — تحصيل غير مقروء ما يضخّمش المتبقي:');
const cleanRes = await P.buildInvoiceSheetHtml(invoice, baseData([{ id: 'col1', invoiceId: 'inv1', amount: 40 }]), { forPrint: false });
const badRes = await P.buildInvoiceSheetHtml(invoice, baseData([{ id: 'col1', invoiceId: 'inv1', amount: '1 500' }]), { forPrint: false });
const cleanHtml = cleanRes.html || '';
const badHtml = badRes.html || '';

test('الورقتين اتبنوا فعلاً (مش رفضوا)', () => {
  assert.equal(cleanRes.ok, true, 'الورقة النضيفة اترفضت: ' + (cleanRes.message || ''));
  assert.equal(badRes.ok, true, 'ورقة التحصيل غير المقروء اترفضت: ' + (badRes.message || ''));
});
test('الحالة النضيفة: المدفوع والمتبقي أرقام زي الأول (٤٠ و٦٠)', () => {
  assert.match(cleanHtml, /المدفوع على الفاتورة 40\.00/);
  assert.match(cleanHtml, /المتبقي عليها 60\.00/);
  assert.ok(!/غير معروف/.test(cleanHtml), 'الورقة النضيفة فيها «غير معروف»');
});

test('تحصيل غير مقروء: المتبقي «غير معروف» مش ١٠٠', () => {
  assert.ok(!/المتبقي عليها 100\.00/.test(badHtml), 'المتبقي اتحسب كأن التحصيل صفر — ورق العميل بيقول عليه ١٠٠');
  assert.match(badHtml, /المتبقي عليها غير معروف/);
});

// تغيير مقصود ١١/١٢ (رسالة المالك): كان التيست ده بيحمي الشكل الغلط — «مدفوع 0.00 (وفيه ١
// تحصيل غير مقروء)»، أي مجموع جزئي بيدّعي رقماً من قراءة فاشلة. بقى يطلب التصريح الصريح.
test('والتحصيل غير المقروء ⇒ المدفوع «غير معروف» مش مجموع جزئي', () => {
  assert.match(badHtml, /المدفوع على الفاتورة غير معروف/, 'المدفوع لسه بيطبع رقماً من قراءة فاشلة');
  assert.ok(!/المدفوع على الفاتورة 0\.00/.test(badHtml), 'المدفوع لسه مجموع جزئي');
  assert.match(badHtml, /1 تحصيل مرتبط مبلغه غير مقروء \(#col1\)/, 'التحصيل غير المقروء ما اتسمّاش برقمه');
});

// تحصيل بفاصلة عشرية: `Number('1,5')` = NaN ⇒ `|| 0` ⇒ مدفوع صفر ⇒ المتبقي ١٠٠ على الورقة.
// القارئ بيقراه ١٫٥ ⇒ المتبقي ٩٨٫٥. ده رقم بيتغيّر على ورق العميل، ومتسجّل هنا بالنص.
const commaRes = await P.buildInvoiceSheetHtml(invoice, baseData([{ id: 'col1', invoiceId: 'inv1', amount: '1,5' }]), { forPrint: false });
const commaHtml = commaRes.html || '';
test('تحصيل «1,5» ⇒ مدفوع ١٫٥ ومتبقي ٩٨٫٥ (كان مدفوع صفر ومتبقي ١٠٠)', () => {
  assert.match(commaHtml, /المدفوع على الفاتورة 1\.50/);
  assert.match(commaHtml, /المتبقي عليها 98\.50/);
  assert.ok(!/المتبقي عليها 100\.00/.test(commaHtml), 'المتبقي لسه ١٠٠ — التحصيل اتقرا صفر');
});

// ───────────────── ٥) المعادلة الرباعية ─────────────────
console.log('\n٥) ورقة التكلفة — «المعادلة تقفل» مش تتقال وفيه مجهول:');
const costInput = (extra) => ({
  fromDate: '2026-12-01', toDate: '2026-12-31', costOfSales: 0,
  valuation: { value: 400, unknownLayers: 0, layers: 1, unknownLayerProductIds: [] },
  openingStock: { value: 400, units: 5, lines: 1, heldByRepsValue: 0, unknownLines: 0 },
  purchases: { value: 0, receipts: 0, unknownReceipts: 0, unknownNames: [] },
  ...extra
});
const cleanSheet = P.buildCostSheet(costInput({}));
const unknownSheet = P.buildCostSheet(costInput({
  unknownSaleLines: { count: 3, names: ['سكر', 'مبيد', 'سماد'] },
  openingStock: { value: 400, units: 5, lines: 1, heldByRepsValue: 0, unknownLines: 2 }
}));
const textOf = (sheet) => [sheet.scope, sheet.notes, sheet.summary].filter(Boolean).map(String).join(' | ');

test('الحالة النضيفة: نفس الجملة بالحرف', () => {
  assert.match(textOf(cleanSheet), /فالمعادلة تقفل بصفر/);
  assert.ok(!/مش مقفولة/.test(textOf(cleanSheet)), 'الورقة النضيفة بتقول مش مقفولة');
});
test('وفيه مجهول: الجملة ما تقولش «تقفل»، وتقول «مش مقفولة» وتسمّي الجزء المجهول', () => {
  const t = textOf(unknownSheet);
  assert.ok(!/تقفل بصفر/.test(t), 'لسه بتقول المعادلة تقفل وفيه مجهول:\n' + t);
  assert.match(t, /مش مقفولة/);
  assert.match(t, /2 سطر أول المدة/);
  assert.match(t, /مبيعات/);
});

// ───────────────── ٢) رسالة رفض حذف المندوب (المتجر الحقيقي) ─────────────────
console.log('\n٢) رفض حذف مندوب في عهدته بضاعة بتكلفة مجهولة:');
const { mountAppProvider } = await import(path.join(ROOT, 'tests', 'helpers', 'app-context-harness.mjs'));
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'print-truth-'));
fs.writeFileSync(path.join(workDir, 'jsx.js'),
  "import { __noteProviderValue } from 'react';\nexport const Fragment=Symbol('Fragment');\nexport function jsx(type,props){const p=props||{};if(type&&type.__isProvider){type.__ctx._value=p.value;__noteProviderValue(p.value);}return {type,props:p};}\nexport const jsxs=jsx;export const jsxDEV=jsx;\n");
fs.writeFileSync(path.join(workDir, 'entry.js'), `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\n`);
const bundlePath = path.join(workDir, 'app.cjs');
await esbuild.build({
  entryPoints: [path.join(workDir, 'entry.js')], bundle: true, format: 'cjs', platform: 'node', outfile: bundlePath,
  jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
  plugins: [{ name: 'stubs', setup(b) {
    const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');
    b.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: path.join(workDir, 'jsx.js') }));
    b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: path.join(workDir, 'jsx.js') }));
  } }]
});
const initialData = {
  settings: { name: 'مؤسسة', currency: 'ج.م' },
  products: [{ id: 'p1', name: 'سكر', purchasePrice: 100, salePrice: 150, currentStock: 5 }],
  customers: [], invoices: [], collections: [], payments: [], returns: [],
  stockReceipts: [], representativeReturns: [], inventoryLayers: [], stockMovements: [],
  representatives: [{ id: 'rep1', name: 'منصور', phone: '0100', region: 'القاهرة', active: true }],
  openingInventoryDocs: [{
    id: 'op1', docNumber: 'OPN-1', status: 'approved', openingDate: '2026-12-01', date: '2026-12-01',
    items: [
      { id: 'it1', productId: 'p1', productName: 'سكر', quantity: 3, unitCost: 100, costUnknown: false, representativeId: 'rep1', representativeName: 'منصور' },
      { id: 'it2', productId: 'p1', productName: 'سكر', quantity: 2, unitCost: null, costUnknown: true, representativeId: 'rep1', representativeName: 'منصور' }
    ]
  }],
  auditLogs: []
};
const m = await mountAppProvider({ bundlePath, initialData, dbSave: async () => ({ success: true }) });
m.alerts.length = 0;
const delOk = await m.ctx().deleteRepresentative('rep1');
await m.settle(30);
const delMsg = m.alerts.join(' | ');

test('الحذف مرفوض (الحارس شغال)', () => {
  assert.equal(delOk, false, 'الحذف عدّى!');
});
test('الرسالة ما تقولش «بقيمة 0.00» وفي عهدته بضاعة', () => {
  assert.ok(!/بقيمة 0\.00/.test(delMsg), 'الرسالة بتقول بقيمة 0.00: ' + delMsg);
  assert.match(delMsg, /بقيمة 300/, 'القيمة المعروفة مش ٣ × ١٠٠: ' + delMsg);
});
test('والوحدات المجهولة بتتسمّى في الرسالة', () => {
  assert.match(delMsg, /بتكلفة غير معروفة/, delMsg);
  assert.match(delMsg, /2 وحدة/, delMsg);
});

// ───────────────── ٣ و٤) الشاشتين ─────────────────
console.log('\n٣ و٤) الكشف والقايمة:');
const stmt = fs.readFileSync(path.join(ROOT, 'src/pages/RepresentativeStatement.tsx'), 'utf8');
const prods = fs.readFileSync(path.join(ROOT, 'src/pages/Products.tsx'), 'utf8');

test('كشف المندوب: `Number(it.unitCost || 0)` اتشالت، والمجهول بيتسمّى', () => {
  assert.ok(!/unitCost: Number\(it\.unitCost \|\| 0\)/.test(stmt), 'لسه بيحوّل المجهول صفر');
  assert.match(stmt, /unitCost: number \| null/);
  assert.match(stmt, /'غير معروف'/);
  assert.match(stmt, /مش محسوب/);
});
test('قايمة الأصناف: `Number(p.salePrice || 0)` اتشالت (كانت NaN على سعر نص)', () => {
  assert.ok(!/Number\(p\.salePrice \|\| 0\)/.test(prods), 'لسه بيستخدم Number على النص');
  assert.match(prods, /readUnitRate\(p\.salePrice\)/);
  assert.match(prods, /غير مقروء/);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل — ${ROOT}`);
process.exit(failed ? 1 : 0);
