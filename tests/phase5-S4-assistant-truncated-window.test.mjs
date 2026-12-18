/**
 * س4 — المساعد بيشوف آخر ١٠٬٠٠٠ حركة مخزنية و٥٠٠ سطر تدقيق بس، وكان بيعرض الناقص كأنه كامل.
 *
 * العيب: `electron/db.cjs:1377` بيحمّل حركات المخزون بـ`LIMIT 10000` وبيعيد معاها
 * `stockMovementsTotal` و`stockMovementsTruncated` (سطر ١٥٣٧-١٥٣٨). المساعد مكانش بيقرا
 * الاتنين: كان بيعدّ اللي في الذاكرة ويقول «تم العثور على N حركة مسجلة»، وشرط التحذير كان
 * `length >= 2000` — رقم قديم مالوش علاقة بالسقف الحقيقي (١٠٬٠٠٠)، فبيحذّر غلط وما بيحذّرش
 * لما النافذة مقطوعة فعلاً.
 *
 * نوع الحارس: **بيشغّل المنتج** — بينادي `understandAndExecuteAsync` على المحرك الحقيقي
 * بحمولة مقطوعة زي ما القاعدة بتبعت. حد القياس: نص النتيجة. مش بيقيس قاعدة بيانات حقيقية.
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

const out = path.join(os.tmpdir(), `agri-s4-${process.pid}.mjs`);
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
  id: 'p1', name: 'أميرال سوبر', tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'عبوة', purchasePrice: 120, salePrice: 160, minStock: 10, currentStock: 40,
  category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01'
};
const MOVES = [
  { id: 'm1', productId: 'p1', productName: 'أميرال سوبر', type: 'in', quantity: 5, reference: 'R1', date: '2026-12-10', notes: '' },
  { id: 'm2', productId: 'p1', productName: 'أميرال سوبر', type: 'out', quantity: 2, reference: 'R2', date: '2026-12-09', notes: '' },
  { id: 'm3', productId: 'p1', productName: 'أميرال سوبر', type: 'in', quantity: 7, reference: 'R3', date: '2026-12-08', notes: '' }
];
function fixture(extra) {
  return {
    customers: [], representatives: [], products: [PRODUCT], invoices: [], collections: [],
    returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
    stockMovements: MOVES, openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: true, type: 'permanent', machineId: 'AAAA' },
    auditLogs: [], trialStart: '2026-01-01', ...extra
  };
}
async function ask(extra) {
  globalThis.window = { electronAPI: undefined };
  const { result } = await engine.understandAndExecuteAsync(
    'حركة صنف أميرال سوبر', fixture(extra), engine.createEmptyConversationState(), { now: NOW }
  );
  return result;
}
const all = (r) => [r.title, r.summary, r.warning, r.needsClarification].filter(Boolean).join(' | ');

await test('نافذة مقطوعة (٣ محمّلة من ٢٥٬٠٠٠) ⇒ التحذير بيقول الرقمين', async () => {
  const r = await ask({ stockMovementsTotal: 25000, stockMovementsTruncated: true });
  const t = all(r);
  assert.ok(/25[.,٬]?000|٢٥٬٠٠٠/.test(t), 'الرقم الحقيقي للحركات مش مذكور: ' + t);
  assert.match(t, /الأقدم|مش داخلة|مقطوع/, 'التحذير مش بيقول إن الأقدم ناقص: ' + t);
});

await test('نافذة مقطوعة ⇒ الملخص ما بيدّعيش إن العدد كامل', async () => {
  const r = await ask({ stockMovementsTotal: 25000, stockMovementsTruncated: true });
  assert.match(String(r.summary || ''), /النافذة المحمّلة|من أصل/, 'الملخص بيعدّ المحمّل كأنه الكل: ' + r.summary);
});

await test('ضابط: نافذة كاملة (٣ من ٣) ⇒ مفيش تحذير', async () => {
  const r = await ask({ stockMovementsTotal: 3, stockMovementsTruncated: false });
  assert.equal(r.warning, undefined, 'بيحذّر والنافذة كاملة: ' + r.warning);
  assert.match(String(r.summary || ''), /تم العثور على 3 حركات/, 'الملخص الطبيعي اتغير: ' + r.summary);
});

await test('ضابط: حمولة قديمة بلا حقول المجموع ⇒ مفيش تحذير مخترع', async () => {
  const r = await ask({});
  assert.equal(r.warning, undefined, 'بيحذّر من غير ما يعرف المجموع: ' + r.warning);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
