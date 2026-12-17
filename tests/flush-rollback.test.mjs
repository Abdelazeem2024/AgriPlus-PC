/**
 * Agri Plus — حارس حقيقي لرجوع الحالة عند فشل الفلاش (AppContext).
 * بيمسك الـprovider الحقيقي (src/store/AppContext.tsx) على react-dom في jsdom،
 * بيخلّي dbSave (اللي flushToSqlite بينادي عليه) يفشل، وبيقيس الحالة اللي الشاشة شايفاها بعد الفشل.
 * مفيش grep على نص ملف. مفيش تعديل على الشجرة.
 * التشغيل: cd <tree> && node tests/flush-rollback.test.mjs
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; console.log(`  ❌ ${name}\n     ${(e && e.message || String(e)).split('\n').join('\n     ')}`); }
};

const now = '2026-01-01T09:00:00.000Z';
const baseData = () => ({
  customers: [{ id: 'c1', name: 'مزرعة الأمل', phone: '010', address: '', region: 'المنيا', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'اميداكلوبرايد 35%', tradeName: '', activeIngredient: 'Imidacloprid', concentration: '35%', company: 'شركة النيل', unit: 'عبوة', purchasePrice: 0, salePrice: 150, minStock: 5, currentStock: 0, category: 'insecticide', notes: '', createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'شركة الاختبار', phone: '', address: '', currency: 'ج.م', profitPassword: 'secret' },
  license: { activated: false, type: 'trial', machineId: 'M1' }, auditLogs: [], trialStart: now
});

const docFixture = () => ({
  id: 'doc-1', openingDate: '2026-01-01', status: 'draft', createdBy: 'مدير',
  items: [{ id: 'i1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 10, unitCost: 100, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }]
});

/** يبني الحزمة مرة واحدة: react + react-dom + AppProvider الحقيقي في نسخة واحدة. */
function buildBundle(tree) {
  const out = path.join(os.tmpdir(), `agri-flush-bundle-${process.pid}.mjs`);
  esbuild.buildSync({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { AppProvider, useApp } from ${JSON.stringify(path.resolve(tree, 'src/store/AppContext.tsx'))};
        let ctx = null;
        function Probe() { ctx = useApp(); return null; }
        export function mount(el) { createRoot(el).render(React.createElement(AppProvider, null, React.createElement(Probe, null))); }
        export function getCtx() { return ctx; }
        export { loadData } from ${JSON.stringify(path.resolve(process.cwd(), 'src/db/storage.ts'))};
        export { React };
      `,
      resolveDir: path.resolve(tree),
      loader: 'tsx'
    },
    bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"' },
    outfile: out, logLevel: 'silent'
  });
  return out;
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  globalThis.localStorage = dom.window.localStorage;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

const settle = async (act, ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

async function mountApp(React, mountFn, getCtx, api) {
  const dom = setupDom();
  globalThis.window.electronAPI = api;
  const { act } = React;
  await act(async () => { mountFn(document.getElementById('root')); });
  for (let i = 0; i < 40 && !getCtx(); i++) await settle(act, 10);
  // ننتظر لحد ما التحميل يخلص (البيانات تظهر) — عشان الـsnapshot يتقرا من حالة حقيقية.
  for (let i = 0; i < 60; i++) {
    const c = getCtx();
    if (c && c.data && (c.data.customers || []).length === 1) break;
    await settle(act, 15);
  }
  return { act, dom };
}

const snapshotOf = (data) => ({
  docs: (data.openingInventoryDocs || []).length,
  layers: (data.inventoryLayers || []).length,
  stock: ((data.products || []).find((p) => p.id === 'p1') || {}).currentStock,
  movements: (data.stockMovements || []).length
});

const tree = process.cwd();
const bundlePath = buildBundle(tree);
const apiWith = (saveImpl) => ({
  dbLoad: async () => ({ success: true, data: baseData() }),
  dbInitStatus: async () => ({ ok: true, ready: true, state: 'ready' }),
  dbSave: saveImpl,
  dbAckInvoiceSeqWarning: async () => ({ ok: true })
});

// ── ١) ضابط: الفلاش بينجح ⇒ المستند بيتعتمد والحالة بتتقدّم
await test('ضابط: flush ناجح ⇒ المستند معتمد والطبقات اتكتبت', async () => {
  const saved = [];
  const bundle = await import(pathToFileURL(bundlePath).href + `?case=ok`);
  const { act } = await mountApp(bundle.React, bundle.mount, bundle.getCtx, apiWith(async (d) => { saved.push(d); return { success: true }; }));
  const ctx = bundle.getCtx();
  const before = snapshotOf(ctx.data);
  let res = null;
  await act(async () => { res = await ctx.approveOpeningInventory(docFixture(), 'مدير'); });
  const after = snapshotOf(bundle.getCtx().data);
  assert.strictEqual(res.ok, true, `الاعتماد فشل: ${res && res.error}`);
  assert.strictEqual(after.docs, before.docs + 1, `عدد المستندات مازادش: ${before.docs} ⇒ ${after.docs}`);
  assert.ok(after.layers > before.layers, `مفيش طبقات اتكتبت: ${before.layers} ⇒ ${after.layers}`);
  assert.ok(saved.length >= 1, 'dbSave ما اتناداتش أصلاً');
});

// ── ٢) الفشل: dbSave بيرجع فشل ⇒ الحالة لازم ترجع زي ما كانت بالحرف
await test('flush فاشل ⇒ الحالة رجعت زي ما كانت (صفر تقدّم على الشاشة)', async () => {
  const bundle = await import(pathToFileURL(bundlePath).href + `?case=fail`);
  // الفشل محقون على الكتابة اللي فيها المستند بالذات (doc-1) — مش على أي كتابة تانية في التشغيل.
  let injected = 0;
  const { act } = await mountApp(bundle.React, bundle.mount, bundle.getCtx, apiWith(async (d) => {
    if (JSON.stringify(d || {}).includes('doc-1')) { injected++; return { success: false, error: 'حقن فشل الحفظ' }; }
    return { success: true };
  }));
  const ctx = bundle.getCtx();
  const before = snapshotOf(ctx.data);
  let res = null;
  await act(async () => { res = await ctx.approveOpeningInventory(docFixture(), 'مدير'); });
  const after = snapshotOf(bundle.getCtx().data);
  assert.strictEqual(res.ok, false, 'الاعتماد رجع نجاح مع إن الحفظ فشل');
  assert.ok(/حقن فشل الحفظ/.test(res.error || ''), `رسالة الفشل مش من الحقن: ${res.error}`);
  assert.ok(injected >= 1, 'الحقن ما اتنفذش على أي كتابة — يعني الحالة عدّت على الفاضي');
  assert.deepStrictEqual(after, before, `الحالة ما رجعتش: قبل=${JSON.stringify(before)} بعد=${JSON.stringify(after)}`);
  // الشاشة رجعت فوراً. وطبقة الحفظ؟ بترجع بعد مهلة الحفظ (150 مللي + رد القاعدة) — نقيس الحدين:
  const cacheNow = snapshotOf(bundle.loadData());
  await settle(act, 600);
  const cacheLater = snapshotOf(bundle.loadData());
  assert.deepStrictEqual(cacheLater, before, `طبقة الحفظ ما رجعتش بعد المهلة: قبل=${JSON.stringify(before)} الكاش=${JSON.stringify(cacheLater)}`);
  if (JSON.stringify(cacheNow) !== JSON.stringify(before)) {
    console.log(`     ℹ️ في نافذة ${150} مللي بعد الفشل، طبقة الحفظ لسه شايفة: ${JSON.stringify(cacheNow)} (بترجع لوحدها)`);
  }
});

// ── ٣) بعد الفشل: محاولة تانية بفلاش ناجح لازم تشتغل عادي (مفيش قفل معلّق ولا حالة ملوّثة)
await test('بعد الفشل: محاولة تانية بفلاش ناجح بتنجح', async () => {
  let failedOnce = false;
  const bundle = await import(pathToFileURL(bundlePath).href + `?case=retry`);
  const { act } = await mountApp(bundle.React, bundle.mount, bundle.getCtx, apiWith(async (d) => {
    if (!failedOnce && JSON.stringify(d || {}).includes('doc-1')) { failedOnce = true; return { success: false, error: 'حقن فشل الحفظ' }; }
    return { success: true };
  }));
  const ctx = bundle.getCtx();
  const before = snapshotOf(ctx.data);
  let first = null, second = null;
  await act(async () => { first = await ctx.approveOpeningInventory(docFixture(), 'مدير'); });
  assert.strictEqual(first.ok, false, 'المحاولة الأولى نجحت مع إن الحفظ فشل');
  await settle(act, 600); // بره مهلة الحفظ (150 مللي) — زي محل بيضغط تاني بعد نص ثانية
  await act(async () => { second = await ctx.approveOpeningInventory(docFixture(), 'مدير'); });
  assert.strictEqual(second.ok, true, `المحاولة التانية فشلت: ${second && second.error} · حالة المستندات بعد الفشل=${JSON.stringify(snapshotOf(bundle.getCtx().data))}`);
  const after = snapshotOf(bundle.getCtx().data);
  assert.strictEqual(after.docs, before.docs + 1, `بعد المحاولة التانية: ${before.docs} ⇒ ${after.docs}`);
});

try { fs.unlinkSync(bundlePath); } catch {}
// بوابة العدّاد: الحارس بيعدّ بنفسه — التسجيل بالطريق المسجّل بعدد الفحوص المنفَّذة.
if (typeof globalThis.__agriCheck === 'function') globalThis.__agriCheck(passed);
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed ? 1 : 0);
