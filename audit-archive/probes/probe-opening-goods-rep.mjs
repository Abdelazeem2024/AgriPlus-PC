/**
 * قياس: بضاعة أول المدة المسجّلة باسم مندوب — بتظهر في التقرير ولا في كشفه؟
 *
 * المشهد: مستند أول مدة معتمد فيه سطر باسم المندوب (٤ وحدات × ١٠٠ = ٤٠٠)، والمندوب مالهوش
 * استلامات ولا مرتجعات ولا دفعات.
 * المطلوب: الكشف والرصيد يقولوا إن عليه ٤٠٠ (بضاعة في عهدته زي الاستلام بالحرف).
 */
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const out = path.join(ROOT, 'node_modules', '.tmp', `probe-openrep-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: `export { getRepresentativeBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export { buildRepresentativeStatement } from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react/jsx-runtime']
});
const { getRepresentativeBalance, buildRepresentativeStatement } = await import(out);

const today = new Date().toISOString().slice(0, 10);
const rep = { id: 'r1', name: 'مندوب أول', phone: '', region: '', openingBalance: 0 };
const data = {
  representatives: [rep],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 4 }],
  openingInventoryDocs: [{
    id: 'doc1', docNumber: 'OP-1', openingDate: today, createdAt: today, updatedAt: today,
    status: 'approved', createdBy: 'owner', entryMode: 'manual', groups: [],
    items: [{ id: 'it1', productId: 'p1', productName: 'مانكوزيب', unit: 'عبوة', quantity: 4, unitCost: 100, costUnknown: false, supplierCompany: '', representativeId: 'r1', representativeName: 'مندوب أول' }],
    itemCount: 1, totalQuantity: 4, totalValuedAmount: 400, unknownCostCount: 0
  }],
  stockReceipts: [], representativeReturns: [], payments: [], invoices: [], returns: [], collections: []
};

const balance = getRepresentativeBalance('r1', data);
const statement = buildRepresentativeStatement(rep, data, '', '');
console.log(JSON.stringify({
  'رصيد المندوب (getRepresentativeBalance)': balance.balance,
  'سطور الكشف': statement ? statement.rows.length : null,
  'ختام الكشف': statement ? statement.closing : null,
  'قيمة بضاعة أول المدة في مستند أول المدة': 400
}, null, 1));
process.exit(0);
