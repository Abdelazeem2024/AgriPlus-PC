/**
 * AGP-224 (مقاس المشرف ١١:٣١): «AI Reports تقييم صار يخالف في الطبقات المستقبلية ونصه يكذب حسابه».
 * قبل الإصلاح: تقييم المساعد كان بيجمع **كل** الطبقات بلا تاريخ — فطبقة باستلام الشهر الجاي
 * كانت بتدخل تقييم النهارده، فيطلع رقم مختلف عن تقييم البرنامج (getInventoryValuation بيستبعد
 * المستقبلي)، وكمان سطر التنبيه كان بيقول «اتقيّمت بسعر شراء بطاقة الصنف» وهي مستبعدة فعلاً.
 *
 * الحارس بيقارن رقم المساعد برقم البرنامج نفسه على نفس البيانات، ويقرا نص المساعد.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import esbuild from 'esbuild';
const ROOT = process.cwd();
const build = (entry, name) => {
  const out = path.join(os.tmpdir(), `${name}-${process.pid}.mjs`);
  esbuild.buildSync({ entryPoints: [path.join(ROOT, entry)], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', loader: { '.ttf': 'dataurl' } });
  return out;
};
const mod = await import(build('src/lib/ai/queryExecutor.ts', 'agp224-ai'));
const acc = await import(build('src/lib/accounting.ts', 'agp224-acc'));

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = new Date();
const yesterday = new Date(today.getTime() - 86400000);
const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 5);

const makeData = (futureLayerDate) => ({
  customers: [], representatives: [], invoices: [], collections: [], returns: [], stockReceipts: [],
  representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: iso(yesterday), updatedAt: iso(yesterday) }],
  inventoryLayers: [
    { id: 'l1', productId: 'p1', quantity: 4, unitCost: 100, receiptId: 'r1', date: iso(yesterday) },
    { id: 'l2', productId: 'p1', quantity: 6, unitCost: 100, receiptId: 'r2', date: futureLayerDate }
  ],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: iso(yesterday)
});
const index = {
  fingerprint: 'p', customers: [], representatives: [], products: [], invoices: [],
  invoicesByNumber: new Map(), invoicesById: new Map(), invoicesByCustomerId: new Map(),
  collectionsByCustomerId: new Map(), returnsByCustomerId: new Map(),
  customerLastCollectionDate: new Map(), customerLastInvoiceDate: new Map(), customerBalanceById: new Map()
};
const clause = { raw: 'قيمة المخزون', normalized: '', tokens: [], intent: 'inventory_valuation', confidence: 1, dateRange: null, comparisonPair: null, entities: { excludedCustomers: [] }, conceptHits: {} };

const aiWithFuture = mod.executeParsedClause(clause, makeData(iso(nextMonth)), index, { profitUnlocked: true });
const aiAllPast = mod.executeParsedClause(clause, makeData(iso(yesterday)), index, { profitUnlocked: true });
const progWithFuture = acc.getInventoryValuation(makeData(iso(nextMonth)).inventoryLayers, makeData(iso(nextMonth)).products);
const progAllPast = acc.getInventoryValuation(makeData(iso(yesterday)).inventoryLayers, makeData(iso(yesterday)).products);

const firstMoney = (o) => {
  const m = String(o.result.summary || '').match(/([\d,]+\.\d{2})/);
  return m ? Number(m[1].replace(/,/g, '')) : NaN;
};
const text = (o) => JSON.stringify(o.result || {});
const aiFuture = firstMoney(aiWithFuture);
const aiPast = firstMoney(aiAllPast);

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

console.log(`  البرنامج: مع طبقة مستقبلية ${progWithFuture.value} · كلها ماضية ${progAllPast.value}`);
console.log(`  المساعد:  مع طبقة مستقبلية ${aiFuture} · كلها ماضية ${aiPast}`);

eq('١) رقم المساعد = رقم البرنامج (فيه طبقة مستقبلية)', aiFuture, progWithFuture.value);
eq('٢) والبرنامج بيستبعد الـ٦ المستقبلية فعلاً', progWithFuture.value, 400);
console.log('  نص المساعد: ' + String(aiWithFuture.result.summary || '').slice(0, 200));
console.log('  تنبيهه: ' + String(aiWithFuture.result.warning || '').slice(0, 240));
const noteText = String(aiWithFuture.result.warning || '') + ' ' + String(aiWithFuture.result.calculationNote || '');
eq('٣) المساعد بيسمّي الطبقة المستقبلية ووحداتها', /مستقبل/.test(noteText) && /[٦6]/.test(noteText), true);
eq('٣ب) وقيمتها مذكورة برقمها (٦٠٠) مش صفر', /600\.00/.test(String(aiWithFuture.result.warning || '')), true);
eq('٤) ونصّه ما بيدّعيش تقييم بسعر شراء البطاقة', /سعر شراء بطاقة الصنف/.test(text(aiWithFuture)), false);
eq('٥) ولما الطبقة تبقى ماضية الرقمين يتفقوا برضه', aiPast, progAllPast.value);
eq('٦) والرقم بيزيد لما الطبقة تبقى ماضية (١٠٠٠)', aiPast, 1000);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
