/**
 * PC-046 (قرار ١٤ ديسمبر): المساعد كان بيقيّم المخزون بسعر شراء اليوم.
 * صنف ٥ وحدات **بلا أي طبقة** وسعر شراء مسجّل ٦٠ ⇒ «قيمة المخزون 300.00»،
 * وتغيير سعر الشراء لـ٥٠٠ (ولا حركة بضاعة) ⇒ «2,500.00». رقم مخترع.
 *
 * المطلوب: التقييم من الطبقات بس، والوحدات اللي مالهاش طبقة تُسمّى «غير معروفة» وتخرج من القيمة،
 * وتغيير سعر الشراء ما يغيّرش أي رقم.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import esbuild from 'esbuild';
const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `pc046-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/ai/queryExecutor.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', loader: { '.ttf': 'dataurl' } });
const mod = await import(out);
assert.equal(typeof mod.executeParsedClause, 'function', 'executeParsedClause مش موجودة');

const DAY = '2026-12-10';
const makeData = (purchasePrice) => ({
  customers: [], representatives: [], invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice, salePrice: 200, minStock: 0, currentStock: 5, createdAt: DAY, updatedAt: DAY }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
});
const index = {
  fingerprint: 'p', customers: [], representatives: [], products: [], invoices: [],
  invoicesByNumber: new Map(), invoicesById: new Map(), invoicesByCustomerId: new Map(),
  collectionsByCustomerId: new Map(), returnsByCustomerId: new Map(),
  customerLastCollectionDate: new Map(), customerLastInvoiceDate: new Map(), customerBalanceById: new Map()
};
const clause = { raw: 'قيمة المخزون', normalized: '', tokens: [], intent: 'inventory_valuation', confidence: 1, dateRange: null, comparisonPair: null, entities: { excludedCustomers: [] }, conceptHits: {} };
const textOf = (o) => JSON.stringify(o.result || {});

const at60 = mod.executeParsedClause(clause, makeData(60), index, { profitUnlocked: true });
const at500 = mod.executeParsedClause(clause, makeData(500), index, { profitUnlocked: true });
console.log('  سعر شراء ٦٠:  ' + textOf(at60).slice(0, 220));
console.log('  سعر شراء ٥٠٠: ' + textOf(at500).slice(0, 220));

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
eq('١) مفيش رقم ٣٠٠ مخترع', /300\.00/.test(textOf(at60)), false);
eq('٢) مفيش رقم ٢٥٠٠ مخترع', /2,?500\.00/.test(textOf(at500)), false);
eq('٣) والمساعد بيسمّي الوحدات اللي تكلفتها غير معروفة', /غير معروفة/.test(textOf(at60)), true);
eq('٤) وتغيير سعر الشراء ما بيغيّرش الكلام', textOf(at60) === textOf(at500), true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
