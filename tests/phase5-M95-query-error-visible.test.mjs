/**
 * M-95 — خطأ قراءة البيانات من القاعدة ما يتلبّسش «مفيش بيانات».
 *
 * العيب: `runAssistantQueryAsync` بينادي `aiQueryStockMovements`، والـmain بيرجّع
 * `{success:false, error}` لما الاستعلام يفشل (electron/main.cjs:1115-1117). الكود كان
 * بيتجاهل `success:false` و`catch {}`، فيرجع للذاكرة المحلية، ولو الذاكرة مقطوعة من
 * المنتج يرجع «لا توجد حركات مخزنية مسجلة» — المستخدم ياخد «مفيش بيانات» بدل «حصل خطأ».
 *
 * نوع الحارس: **بيشغّل المنتج** — الجزء الأول بينادي المحرك على نفس المسار اللي الشاشة
 * بتناديه، والجزء التاني بيركّب صفحة `AIAssistant.tsx` ويسأل من الفورم ويقرأ اللي ظهر.
 * حد القياس: بيقيس نص النتيجة اللي راجع/اللي اتعرض. مش بيقيس قاعدة بيانات حقيقية —
 * فشل الـIPC محقون عمداً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect } from './helpers/page-harness.mjs';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `agri-m95-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/aiEngine.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out
});
const engine = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const NOW = new Date(2026, 11, 11, 12, 0, 0);
const PRODUCT = {
  id: 'p1', name: 'أميرال سوبر', tradeName: 'سوبر كاب', activeIngredient: 'إيميداكلوبريد',
  concentration: '35%', company: 'الدلتا', unit: 'عبوة', purchasePrice: 120, salePrice: 160,
  minStock: 10, currentStock: 40, category: 'insecticide', notes: '',
  createdAt: '2026-01-01', updatedAt: '2026-01-01'
};
function fixture() {
  return {
    customers: [], representatives: [], products: [PRODUCT], invoices: [], collections: [],
    returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
    payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: true, type: 'permanent', machineId: 'AAAA' },
    auditLogs: [], trialStart: '2026-01-01'
  };
}
const QUERY = 'حركة صنف أميرال سوبر';
async function ask(api) {
  globalThis.window = { electronAPI: api };
  return engine.understandAndExecuteAsync(QUERY, fixture(), engine.createEmptyConversationState(), { now: NOW });
}
const shown = (r) => [r.title, r.summary, r.needsClarification, r.warning].filter(Boolean).join(' | ');

await test('الـmain بيرجّع success:false ⇒ «حصل خطأ» بالنص، مش «لا توجد حركات»', async () => {
  const { result } = await ask({ aiQueryStockMovements: async () => ({ success: false, error: 'database is locked' }) });
  const t = shown(result);
  assert.ok(!/لا توجد حركات/.test(t), 'بيقول مفيش حركات والقراءة فشلت: ' + t);
  assert.match(t, /خطأ|تعذّر/, 'مش بيقول إن حصل خطأ: ' + t);
  assert.match(t, /database is locked/, 'مش ناقل سبب الفشل: ' + t);
});

await test('الـIPC بيرمي استثناء ⇒ نفس المعاملة', async () => {
  const { result } = await ask({ aiQueryStockMovements: async () => { throw new Error('IPC boom'); } });
  const t = shown(result);
  assert.ok(!/لا توجد حركات/.test(t), 'بيقول مفيش حركات والنداء رمى: ' + t);
  assert.match(t, /IPC boom/, 'مش ناقل سبب الفشل: ' + t);
});

await test('نجاح فيه صفوف ⇒ بيعدّهم (الفشل مش بيبلع النجاح)', async () => {
  const { result } = await ask({
    aiQueryStockMovements: async () => ({
      success: true, totalCount: 3,
      rows: [
        { id: 'm1', productId: 'p1', date: '2026-12-10', type: 'in', quantity: 5, reference: 'R1', notes: '' },
        { id: 'm2', productId: 'p1', date: '2026-12-09', type: 'out', quantity: 2, reference: 'R2', notes: '' },
        { id: 'm3', productId: 'p1', date: '2026-12-08', type: 'in', quantity: 7, reference: 'R3', notes: '' }
      ]
    })
  });
  const t = shown(result);
  assert.match(t, /3/, 'مش بيقول عدد الحركات: ' + t);
  assert.ok(!/خطأ|تعذّر/.test(t), 'بيقول خطأ والقراءة نجحت: ' + t);
});

await test('نجاح فاضي فعلاً ⇒ «لا توجد حركات» (الفراغ الحقيقي ما بقاش خطأ)', async () => {
  const { result } = await ask({ aiQueryStockMovements: async () => ({ success: true, totalCount: 0, rows: [] }) });
  const t = shown(result);
  assert.match(t, /لا توجد حركات/, 'الفراغ الحقيقي اتحوّل لخطأ: ' + t);
});

// ===== على الشاشة =====
const bundlePath = await buildPagesBundle(['AIAssistant']);
const mounted = await mountAppProvider({ bundlePath, initialData: fixture() });
const { mod, stub, api } = mounted;
const render = () => { stub.__beginRender('page:AIAssistant'); return mod.AIAssistantPage({}); };
// `textOf` ما بتفكّش المكوّنات الداخلية (ResultCard/SubResultView). الكارت هو اللي بيعرض
// نتيجة السؤال، فبنفكّ أي عنصر نوعه دالة قبل ما نقرأ النص.
function deepText(node, depth = 0) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((n) => deepText(n, depth)).join(' ');
  if (node.__provider) return deepText(node.children, depth);
  if (typeof node.type === 'function' && depth < 6) {
    try { return deepText(node.type(node.props || {}), depth + 1); } catch { /* ignore */ }
  }
  const kids = node.props && node.props.children !== undefined ? node.props.children : node.children;
  return deepText(kids, depth);
}
const pageText = () => { const tree = render(); return deepText(tree && tree.props ? tree.props.children : tree); };

await test('على شاشة المساعد: فشل القراءة بيظهر للمستخدم، مش «مفيش بيانات»', async () => {
  api.aiQueryStockMovements = async () => ({ success: false, error: 'database is locked' });
  let tree = render();
  const input = collect(tree).find(n => n.type === 'input' && String(n.props && n.props.placeholder || '').includes('اسأل بالعامية'));
  assert.ok(input, 'خانة السؤال مش موجودة');
  input.props.onChange({ target: { value: QUERY } });
  tree = render();
  const forms = collect(tree).filter(n => n.type === 'form');
  const form = forms.find(f => collect(f).some(n => n.props && n.props.placeholder === input.props.placeholder)) || forms[forms.length - 1];
  assert.ok(form, 'مفيش فورم');
  await form.props.onSubmit({ preventDefault() {} });
  await mounted.settle(200);
  const txt = pageText();
  assert.ok(!/لا توجد حركات/.test(txt), 'الشاشة بتقول مفيش حركات والقراءة فشلت: ' + txt.slice(0, 400));
  assert.match(txt, /database is locked/, 'الشاشة مش بتقول سبب الفشل: ' + txt.slice(0, 400));
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
