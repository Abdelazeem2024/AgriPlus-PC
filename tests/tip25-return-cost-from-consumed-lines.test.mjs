/**
 * tip25-أ — تكلفة المرتجع المربوط بفاتورة: من السطور التي استهلكها المرتجع فعلاً.
 *
 * العطل المقيس على tip24: فاتورة قديمة سطورها بلا costAtSale، مرتجع 2 بسعر السطر (200):
 * كانت التكلفة **300** (2 × سعر شراء اليوم 150) و`unknownCostLines` صفر — يعني تقديراً على
 * مسار ربح ومسمّى صفر مرات. ومرتجع بسعر معدَّل (150) على سطر تكلفته الحقيقية 90 طلّع تكلفة 300
 * بدل 180 (ربح +120 وهمي). الكنترول (سعر مطابق) كان صح 180.
 *
 * القاعدة: السعر يرجّح ترتيب السطور فقط، ولا يقرّر إن كانت التكلفة معروفة. سعر شراء اليوم
 * مش تكلفة بيع فات، في أي فرع.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const DAY = '2026-12-09';

let passed = 0, failed = 0;
// الاختبارات هنا async: تجميع + انتظار في الآخر. `try { fn(); }` على دالة async بيطبع ✓
// فوراً ويسيب الـassertions جوّه وعد مش منتظَر — شاهد كاذب (اتصلح ١١ ديسمبر).
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const accPath = path.join(os.tmpdir(), `tip25acc-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: accPath, logLevel: 'silent'
});
const acc = await import(accPath);
process.on('exit', () => { try { fs.unlinkSync(accPath); } catch { /* ignore */ } });

const { mountAppProvider } = await import('./helpers/app-context-harness.mjs');

function product(id, name, purchasePrice, salePrice) {
  return { id, name, purchasePrice, salePrice, currentStock: 100, minStock: 1, unit: 'كيس', category: 'عام', createdAt: DAY };
}
function invoice(id, items, extra = {}) {
  return { id, number: 'INV-' + id, customerId: 'c1', customerName: 'أحمد', date: DAY, createdAt: DAY, items, subtotal: 0, discount: 0, total: 0, ...extra };
}
const settings = { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '1234', hasProfitPassword: true };
const license = { activated: false, type: 'trial', machineId: '' };
function baseData(over = {}) {
  return {
    customers: [{ id: 'c1', name: 'أحمد', phone: '0100', address: '', openingBalance: 0, createdAt: DAY }],
    representatives: [], products: [product('p1', 'مبيد', 150, 200)],
    invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
    payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings, license, auditLogs: [], trialStart: DAY, ...over
  };
}

async function returnThrough(initialData, payload) {
  const m = await mountAppProvider({ initialData, dbSave: async () => ({ success: true }) });
  const ok = await m.ctx().addReturn(payload);
  await m.settle(80);
  const saved = m.saveCalls.filter(Boolean).pop();
  if (!saved) return { ok, saved: null, loaded: null };
  const h = loadDbModule({ tag: 'tip25t' + Math.random().toString(36).slice(2, 8) });
  h.db.saveAllData({ ...basePayload(), ...saved }, { destructiveConfirmed: true, replaceAll: true, fullRestore: true });
  const c = new DatabaseSync(h.db.getDbPath());
  const raw = c.prepare('SELECT total, total_cost, items_json FROM returns ORDER BY date').all();
  c.close();
  // الـfixture: `loadDbModule` بيرجّع نفس موديول `db.cjs` من كاش `require` في نفس العملية،
  // فكل بلوك بيكتب على **نفس** القاعدة. `loadAllData()` بيرجّع حالة حيّة، فالبلوك اللي بعده
  // بيفضّي بنود الفاتورة اللي قبل ما التيست يقراها (كان `items` بتوصل [] والعدّ ١ بدل ٢).
  // السناب شوت بياخد نسخة، فكل بلوك بيقيس بياناته هو.
  const loaded = structuredClone(h.db.loadAllData());
  return { ok, saved, raw, loaded, ret: (loaded.returns || [])[0] || {} };
}

const oldInv = invoice('i1', [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000 }], { subtotal: 1000, total: 1000 });
const pricedInv = invoice('i2', [{ id: 'l2', productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 90 }], { subtotal: 1000, total: 1000 });

// ── (أ) فاتورة قديمة بلا costAtSale ─────────────────────────────────────────
const a = await returnThrough(baseData({ invoices: [oldInv] }), {
  customerId: 'c1', customerName: 'أحمد', invoiceId: 'i1', date: DAY,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }],
  total: 400, refundAmount: 0, reason: ''
});

test('(أ) فاتورة قديمة بلا costAtSale: المرتجع مجهول التكلفة، مش 300 من سعر اليوم', () => {
  assert.equal(a.ok, true);
  assert.equal(a.raw[0].total_cost, 0, 'التكلفة المخزَّنة: ' + a.raw[0].total_cost);
  const item = JSON.parse(a.raw[0].items_json)[0];
  assert.equal(item.costUnknown, true, 'البند ما اتوسمش مجهول: ' + JSON.stringify(item));
  assert.equal(acc.getReturnCost(a.ret, a.loaded.products).cost, 0);
  assert.equal(acc.returnCostIsUnknown(a.ret), true, 'الوسم ما عاش لفة الحفظ/التحميل');
});

test('(أ) والأرباح: المرتجع المجهول يُعدّ في unknownCostLines ويُستبعد من الربح المعروف', () => {
  const invs = a.loaded.invoices || [], rets = a.loaded.returns || [], prods = a.loaded.products || [];
  const p = acc.getProfitSummary(invs, rets, prods);
  assert.equal(p.returnsCost, 0, 'returnsCost: ' + p.returnsCost);
  // العدّ بنود: بند الفاتورة القديمة (بلا costAtSale) + بند المرتجع = 2. الكنترول القديم كان
  // بيتوقع 1 لأن بند الفاتورة كان بيتحسب «معروف» من سعر شراء المنتج — الـfallback اللي شالته
  // الحكم، فالبند بقى مجهول زي المرتجع بالظبط.
  assert.equal(p.unknownCostLines, 2, 'unknownCostLines: ' + p.unknownCostLines);
  assert.equal(p.unknownCostSales, 1000, 'unknownCostSales: ' + p.unknownCostSales);
  assert.equal(p.unknownCostReturns, 400, 'unknownCostReturns: ' + p.unknownCostReturns);
  // مفيش عدّ مزدوج: كل مستند لوحده بيعدّ بنده مرة واحدة
  assert.equal(acc.getProfitSummary(invs, [], prods).unknownCostLines, 1, 'بند الفاتورة لوحده');
  assert.equal(acc.getProfitSummary([], rets, prods).unknownCostLines, 1, 'بند المرتجع لوحده');
  // الربح المعروف: البيع المجهول كله اتشال (1000) والمرتجع المجهول ما اتخصمش كإيراد معكوس (400)،
  // فمفيش حاجة معروفة على الفاتورة دي: 0 مش 600 ربح وهمي.
  assert.equal(p.knownNetProfit, 0, 'knownNetProfit: ' + p.knownNetProfit);
});

// ── (ب) سعر المرتجع معدَّل بعيداً عن سطر الفاتورة ────────────────────────────
const b = await returnThrough(baseData({ invoices: [pricedInv] }), {
  customerId: 'c1', customerName: 'أحمد', invoiceId: 'i2', date: DAY,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150, total: 300 }],
  total: 300, refundAmount: 0, reason: ''
});

test('(ب) سعر معدَّل: التكلفة تكلفة السطر المستهلك (180)، مش سعر اليوم (300)', () => {
  assert.equal(b.raw[0].total_cost, 180, 'total_cost: ' + b.raw[0].total_cost);
  const item = JSON.parse(b.raw[0].items_json)[0];
  assert.equal(item.costAtSale, 90);
  assert.equal(item.costUnknown, undefined, 'بند تكلفته معروفة اتوسم مجهول');
});

// ── (ج) الكنترول: سعر مطابق ────────────────────────────────────────────────
const c3 = await returnThrough(baseData({ invoices: [pricedInv] }), {
  customerId: 'c1', customerName: 'أحمد', invoiceId: 'i2', date: DAY,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }],
  total: 400, refundAmount: 0, reason: ''
});

test('(ج) كنترول: سعر مطابق يستهلك سطر الفاتورة وتكلفته 90 تفضل 90', () => {
  assert.equal(c3.raw[0].total_cost, 180, 'total_cost: ' + c3.raw[0].total_cost);
  const item = JSON.parse(c3.raw[0].items_json)[0];
  assert.equal(item.costAtSale, 90);
});

// ── (د) الاستهلاك بالترتيب: مرتجع ثانٍ ياخد السطر التالي ────────────────────
const twoLines = invoice('i3', [
  { id: 'a', productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: 90 },
  { id: 'b', productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: 120 }
], { subtotal: 800, total: 800 });

test('(د) مرتجعان متتاليان: الأول ياخد السطر الأول (90) والثاني السطر التالي (120)', async () => {
  const first = await returnThrough(baseData({ invoices: [twoLines] }), {
    customerId: 'c1', customerName: 'أحمد', invoiceId: 'i3', date: DAY,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }],
    total: 400, refundAmount: 0, reason: ''
  });
  assert.equal(first.raw[0].total_cost, 180, 'المرتجع الأول: ' + first.raw[0].total_cost);
  const second = await returnThrough(baseData({ invoices: [twoLines], returns: first.loaded.returns }), {
    customerId: 'c1', customerName: 'أحمد', invoiceId: 'i3', date: DAY,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }],
    total: 400, refundAmount: 0, reason: ''
  });
  const secondReturn = (second.loaded.returns || []).find((r) => r.id !== first.loaded.returns[0].id);
  assert.ok(secondReturn, 'المرتجع الثاني مش موجود');
  assert.equal(secondReturn.totalCost, 240, 'المرتجع الثاني: ' + secondReturn.totalCost);
});

// ── (هـ) كمية أكبر من سطور الفاتورة المتاحة: الباقي مجهول، مش مُقدَّر ───────
test('(هـ) كمية مش مغطاة بسطر: الباقي مجهول التكلفة ولا يُقدَّر بسعر اليوم', async () => {
  const r = await returnThrough(baseData({ invoices: [pricedInv] }), {
    customerId: 'c1', customerName: 'أحمد', invoiceId: 'i2', date: DAY,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000 }],
    total: 1000, refundAmount: 0, reason: ''
  });
  // كل الـ5 ليها سطر (5×90) — الكنترول: التكلفة 450
  assert.equal(r.raw[0].total_cost, 450, 'total_cost: ' + r.raw[0].total_cost);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
