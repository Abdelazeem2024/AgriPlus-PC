/**
 * «فحص تغيّر البيانات ضعيف، ممكن يفضل يعرض نتيجة قديمة».
 *
 * العيب: `indexCache.ts` بيحسب البصمة من **عدد** الصفوف و**مجموع** قيمها
 * (`custOpenSum`, `prodStockSum`, `invTotalSum`, …). فتغيير حقيقي ما بيغيّرش المجموع
 * (فاتورتين اتبدلت قيمتهم · صنفين اتبدل رصيدهم · عميل اتغيّر اسمه في وسط القائمة)
 * بيسيب الفهرس القديم شغال، والمساعد يجاوب برقم من قبل التغيير — وده ممنوع بقاعدة ١٤:٣٢.
 * وكمان `stockMovements` مش داخلة في البصمة أصلاً.
 *
 * نوع الحارس: **بيشغّل المنتج** — بيعدّل نفس كائن الداتا في مكانه (زي ما التطبيق بيعمل)
 * وبيسأل تاني على نفس المحرك. حد القياس: الإجابة قبل/بعد. مش بيقيس الشاشة.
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

const out = path.join(os.tmpdir(), `agri-stale-${process.pid}.mjs`);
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
const cust = (id, name, ob) => ({ id, name, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: ob, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
const prod = (id, name, stock) => ({ id, name, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 10, salePrice: 20, minStock: 5, currentStock: stock, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' });
const inv = (id, num, cid, cname, date, total) => ({ id, number: num, customerId: cid, customerName: cname, items: [], subtotal: total, discount: 0, total, notes: '', date, createdAt: date + 'T10:00:00Z', updatedAt: date + 'T10:00:00Z' });
function base(extra = {}) {
  return {
    customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: true, type: 'permanent', machineId: 'AAAA' },
    auditLogs: [], trialStart: '2026-01-01', ...extra
  };
}
const ask = (t, d) => understandAndExecute(t, d, { now: NOW });
const txt = (r) => [r.title, r.summary, ...(r.stats || []).map(s => `${s.label} ${s.value}`), ...(r.table ? r.table.rows.map(row => row.join(' ')) : [])].filter(Boolean).join(' | ');

await test('رصيد عميل في قائمة المديونين بعد ما فاتورته اتغيرت (مجموع الفواتير ثابت)', () => {
  const d = base({
    customers: [cust('c1', 'أحمد', 0), cust('c2', 'بدر', 0)],
    invoices: [inv('i1', 'INV-1', 'c1', 'أحمد', '2026-12-01', 100), inv('i2', 'INV-2', 'c2', 'بدر', '2026-12-01', 200)]
  });
  const balanceOf = (r, name) => {
    const row = (r.table ? r.table.rows : []).find(x => String(x[0]).includes(name));
    return row ? String(row[row.length - 1]) : '(مش موجود)';
  };
  assert.match(balanceOf(ask('مين العملاء اللي عليهم فلوس', d), 'أحمد'), /100\.00/, 'قبل التغيير');
  d.invoices[0].total = 200; d.invoices[0].subtotal = 200;
  d.invoices[1].total = 100; d.invoices[1].subtotal = 100;
  assert.match(balanceOf(ask('مين العملاء اللي عليهم فلوس', d), 'أحمد'), /200\.00/,
    'رصيد أحمد في القائمة فضل قديم (فهرس الرصيد مش اتجدد)');
});

await test('آخر فاتورة للعميل بعد ما تاريخها اتغيّر', () => {
  const d = base({
    customers: [cust('c1', 'أحمد', 0)],
    invoices: [inv('i1', 'INV-1', 'c1', 'أحمد', '2026-12-01', 100), inv('i2', 'INV-2', 'c1', 'أحمد', '2026-12-05', 100)]
  });
  const before = txt(ask('اخر فاتورة للعميل أحمد', d));
  assert.match(before, /INV-2/, 'قبل التغيير: ' + before);
  d.invoices[0].date = '2026-12-09';
  const after = txt(ask('اخر فاتورة للعميل أحمد', d));
  assert.match(after, /INV-1/, 'الإجابة فضلت قديمة (تاريخ آخر فاتورة من الفهرس القديم): ' + after);
});

await test('عميل اتغيّر اسمه في وسط القائمة ⇒ بيتلاقى باسمه الجديد', () => {
  const d = base({ customers: [cust('c0', 'أول عميل', 0), cust('c1', 'اسم قديم', 0), cust('c2', 'آخر عميل', 0)] });
  d.customers[1].name = 'اسم جديد';
  const t = txt(ask('رصيد العميل اسم جديد', d));
  assert.match(t, /اسم جديد/, 'الفهرس لسه شايل الاسم القديم: ' + t);
});

await test('ضابط: إضافة فاتورة ⇒ الإجمالي بيتغير', () => {
  const d = base({ customers: [cust('c1', 'أحمد', 0)], invoices: [inv('i1', 'INV-1', 'c1', 'أحمد', '2026-12-01', 100)] });
  assert.match(txt(ask('مبيعات الشهر', d)), /100\.00/, 'قبل: ' + txt(ask('مبيعات الشهر', d)));
  d.invoices.push(inv('i2', 'INV-2', 'c1', 'أحمد', '2026-12-02', 50));
  assert.match(txt(ask('مبيعات الشهر', d)), /150\.00/, 'الفاتورة الجديدة ما دخلتش: ' + txt(ask('مبيعات الشهر', d)));
});

await test('حركة مخزون جديدة بتظهر (الحركات كانت برّه البصمة)', () => {
  const d = base({
    products: [prod('p1', 'صنف ألف', 20)],
    stockMovements: [{ id: 'm1', productId: 'p1', productName: 'صنف ألف', type: 'in', quantity: 5, reference: 'R1', date: '2026-12-10', notes: '' }]
  });
  assert.match(txt(ask('حركة صنف صنف ألف', d)), /تم العثور على حركة واحدة/, 'قبل: ' + txt(ask('حركة صنف صنف ألف', d)));
  d.stockMovements.push({ id: 'm2', productId: 'p1', productName: 'صنف ألف', type: 'out', quantity: 2, reference: 'R2', date: '2026-12-11', notes: '' });
  const after = txt(ask('حركة صنف صنف ألف', d));
  assert.match(after, /تم العثور على حركتان/, 'الحركة الجديدة ما ظهرتش: ' + after);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
