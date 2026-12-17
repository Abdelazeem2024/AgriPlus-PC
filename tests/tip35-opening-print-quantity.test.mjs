/**
 * Agri Plus — حارس كشف بضاعة أول المدة: خانة الكمية في صف الإجمالي.
 * لما سطر تكلفته غير معروفة، الإجمالي بيبقى «الإجمالي المعروف» — والكمية اللي جنبه لازم تتسمّى
 * إنها كل الكمية، مش كمية القيمة، وإلا 1,000 ÷ 15 يطلع سعر وحدة غلط.
 * التشغيل من جذر الشجرة: node tests/tip35-opening-print-quantity.test.mjs
 */
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const ROOT = process.cwd();
const require = createRequire(path.join(ROOT, 'x.js'));
const esbuild = require('esbuild');

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; console.log(`  ❌ ${name}\n     ${(e && e.message || String(e)).split('\n').join('\n     ')}`); }
};

const TMP = path.join(ROOT, 'tests');
const entry = path.join(TMP, `.tmp-tip35-entry-${process.pid}.ts`);
const out = path.join(TMP, `.tmp-tip35-${process.pid}.cjs`);
fs.writeFileSync(entry, `export { buildOpeningPrintRows } from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory.ts'))};\n`);
await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent', nodePaths: [path.join(ROOT, 'node_modules')] });
const { buildOpeningPrintRows } = require(out);

const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const docWith = (items) => ({ docNumber: 'OP-1', openingDate: '2026-01-01', status: 'draft', createdBy: 'مدير', items });

const known = { id: '1', productId: 'p1', productName: 'مبيد', unit: 'عبوة', quantity: 10, unitCost: 100, costUnknown: false };
const unknownCost = { id: '2', productId: 'p2', productName: 'سماد', unit: 'كيس', quantity: 5, unitCost: 200, costUnknown: true };

const totalsRow = (rows) => rows[rows.length - 1];

await test('سطر تكلفته غير معروفة ⇒ الكمية في صف الإجمالي مسمّاة إنها كل الكمية', async () => {
  const rows = buildOpeningPrintRows(docWith([known, unknownCost]), false, 'ج.م');
  const tot = totalsRow(rows);
  assert.ok(/المعروف/.test(clean(tot[1])), `عنوان الإجمالي مش «المعروف»: ${JSON.stringify(clean(tot[1]))}`);
  const qty = clean(tot[3]);
  assert.strictEqual(qty.startsWith('15'), true, `الكمية في صف الإجمالي: ${JSON.stringify(qty)}`);
  assert.ok(/كل الكمية|كمية كل السطور|الكمية الكلية/.test(qty), `الكمية «${qty}» مش مسمّاة إنها كل الكمية — القارئ يقسم ${clean(tot[5])} على 15 ويطلع سعر وحدة غلط`);
});

await test('ضابط: كل السطور معروفة ⇒ الإجمالي والكمية عاديين بلا تسمية', async () => {
  const rows = buildOpeningPrintRows(docWith([known, { ...unknownCost, costUnknown: false }]), false, 'ج.م');
  const tot = totalsRow(rows);
  assert.strictEqual(clean(tot[1]), 'الإجمالي', `عنوان الإجمالي في الحالة السليمة: ${JSON.stringify(clean(tot[1]))}`);
  assert.strictEqual(clean(tot[3]), '15', `الكمية في الحالة السليمة: ${JSON.stringify(clean(tot[3]))}`);
  assert.strictEqual(clean(tot[5]), '2,000.00 ج.م', `الإجمالي في الحالة السليمة: ${JSON.stringify(clean(tot[5]))}`);
});

try { [entry, out].forEach((f) => { try { fs.unlinkSync(f); } catch { /* ignore */ } }); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed ? 1 : 0);
