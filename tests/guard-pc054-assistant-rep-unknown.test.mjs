/**
 * PC-054 (قرار ١٤ ديسمبر): المساعد بيوسم المستندات غير المقروءة في رصيد المندوب — زي القائمة.
 * مقاس العيب: القائمة بتقول «الرصيد مش شامل مستند قيمته غير مقروءة» والمساعد بيرد الرقم كامل بلا وسم.
 */
import assert from 'node:assert/strict';
const { boot, importTs } = await import('./helpers/repro/_harness.mjs');
const ROOT = process.cwd();
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const D = '2026-12-01';
const data = {
  customers: [], representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: 'شركة', region: '', notes: '', createdAt: D, updatedAt: D }],
  products: [{ id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 60, salePrice: 90, minStock: 0, currentStock: 0, createdAt: D, updatedAt: D }],
  invoices: [], collections: [], returns: [], payments: [], stockMovements: [], inventoryLayers: [], representativeReturns: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  stockReceipts: [
    { id: 'rc1', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitCost: 60 }], totalValue: 120, paidAmount: 0, date: D, notes: '', createdAt: D },
    { id: 'rc2', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitCost: 'غير محدد' }], totalValue: 'غير محدد', paidAmount: 0, date: '2026-12-02', notes: '', createdAt: D }
  ],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
};
const L = await importTs(ROOT, 'src/lib/accounting.ts');
const qe = await importTs(ROOT, 'src/lib/ai/queryExecutor.ts');
const bal = L.getRepresentativeBalance('r1', data);
eq('١) فيه مستند غير مقروء على المندوب', bal.unknownReceipts, 1);
const one = qe.runAssistantQuerySync('رصيد المندوب مندوب أ', data, { now: new Date('2026-12-14T10:00:00Z') });
const all = qe.runAssistantQuerySync('أرصدة المندوبين', data, { now: new Date('2026-12-14T10:00:00Z') });
const txt = (r) => JSON.stringify(r && r.result ? r.result : r);
eq('٢) رد المندوب بيسمّي المستند غير المقروء', /مستند واحد قيمته غير مقروءة/.test(txt(one)), true);
eq('٣) وقائمة الأرصدة كمان', /مستند واحد قيمته غير مقروءة/.test(txt(all)), true);
eq('٤) والرقم نفسه ما اتغيّرش (١٢٠)', bal.balance, 120);
const oneStats = (one.result && one.result.stats) || [];
const statRow = oneStats.find(s => /غير مقروءة/.test(String(s.label || '')));
eq('٥) وخانة الإحصاء «مستندات قيمتها غير مقروءة» موجودة في الرد', !!statRow && String(statRow.value), '1');
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-054 guard: ${pass} passed, ${fail} failed`);
