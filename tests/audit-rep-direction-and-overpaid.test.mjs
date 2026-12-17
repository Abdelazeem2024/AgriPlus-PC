/**
 * rep01 + rep02 (قرار ١٤ ديسمبر، النص النهائي المطابق للهاتف):
 *  رصيد المندوب = مستلم − مرتجع − مدفوع.
 *   (أ) استلام ٦٠ / مدفوع ٨٠ ⇒ −٢٠ ⇒ «المستحق للمحل على المندوب (دفع أكتر مما استلم)» + «دفعة زيادة ٢٠».
 *   (ب) استلام ٦٠ / مدفوع ١٠٠ ⇒ −٤٠ ⇒ نفس الاتجاه + «دفعة زيادة ٤٠».
 *   (ج) استلام ١٠٠ / مدفوع ٤٠ ⇒ +٦٠ ⇒ «المستحق للمندوب على المحل (استلم بضاعة ودفع أقل)» وبلا دفعة زيادة.
 * وسطر «دفعة زيادة» بيان — مش داخل في الإجماليات ولا في الرصيد.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [], representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', region: '', notes: '', openingBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 20, salePrice: 40, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: now
});
const out = path.join(ROOT, 'node_modules', '.tmp', `repdir-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { buildRepresentativeStatement } from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))}; export { statementDirectionLabel } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react','react-dom','react-dom/client','react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const { buildRepresentativeStatement, statementDirectionLabel } = await import(out);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const build = (receiptValue, paidValue) => {
  const rep = { id: 'r1', name: 'مندوب', openingBalance: 0 };
  const data = {
    products: [{ id: 'p1', name: 'صنف', purchasePrice: 20, salePrice: 40 }],
    stockReceipts: [{ id: 's1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-01', items: [{ productId: 'p1', productName: 'صنف', quantity: receiptValue / 20, unitCost: 20 }], totalValue: receiptValue, paidAmount: 0, createdAt: '2026-12-01' }],
    representativeReturns: [],
    payments: paidValue > 0 ? [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب', amount: paidValue, date: '2026-12-03', notes: 'دفعة نقدية' }] : [],
    returns: [], collections: [], invoices: [], customers: []
  };
  return buildRepresentativeStatement(rep, data, '', '');
};

const a = build(60, 80);
console.log(`  (أ) رصيد ${a.balance} · «${a.verdictText}» · دفعة زيادة ${JSON.stringify(a.overpaid)}`);
eq('(أ) الرصيد −٢٠', a.balance, -20);
eq('(أ) النص: المستحق للمحل (دفع أكتر مما استلم)', a.verdictText, 'المستحق للمحل على المندوب (دفع أكتر مما استلم)');
eq('(أ) دفعة زيادة ٢٠', a.overpaid && a.overpaid.amount, 20);
eq('(أ) تاريخ دفعة الزيادة', a.overpaid && a.overpaid.date, '2026-12-03');
eq('(أ) عنوان الورق بنفس الاتجاه', statementDirectionLabel(a.balance, 'مندوب', 0), 'إجمالي المستحق للمحل على المندوب (دفع أكتر مما استلم): مندوب');

const bb = build(60, 100);
console.log(`  (ب) رصيد ${bb.balance} · «${bb.verdictText}» · دفعة زيادة ${JSON.stringify(bb.overpaid)}`);
eq('(ب) الرصيد −٤٠', bb.balance, -40);
eq('(ب) دفعة زيادة ٤٠', bb.overpaid && bb.overpaid.amount, 40);

const c = build(100, 40);
console.log(`  (ج) رصيد ${c.balance} · «${c.verdictText}» · دفعة زيادة ${JSON.stringify(c.overpaid)}`);
eq('(ج) الرصيد +٦٠', c.balance, 60);
eq('(ج) النص: المستحق للمندوب (استلم ودفع أقل)', c.verdictText, 'المستحق للمندوب على المحل (استلم بضاعة ودفع أقل)');
eq('(ج) مفيش دفعة زيادة', c.overpaid, null);
eq('(ج) الإجماليات ما اتغيّرتش بدفعة الزيادة', [c.totalDebit, c.totalCredit], [100, 40]);
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
// ١٥ ديسمبر: خروج صريح في الحالتين — التست كان بيطبع النتيجة ويفضل حيّ (مقابض jsdom/مؤقتات مفتوحة)،
// فالبوابة كانت بتستناه لحد مهلة الملف. القياس ما اتغيّرش: نفس الفحوص، وكود الخروج نفسه.
process.exit(fail > 0 ? 3 : 0);
