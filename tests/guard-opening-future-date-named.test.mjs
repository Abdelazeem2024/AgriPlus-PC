/**
 * ١٥ ديسمبر (مقاس البوّاب على الهاتف — نفس السلوك على الكمبيوتر): مستند بضاعة أول المدة بتاريخ
 * مستقبلي كان بيعدي التحقق بصفر تحذير، والطبقة بتاعته كانت بتتحسب في تقييم النهارده.
 *  ١) التحقق بيسمّي التاريخ المستقبلي (FUTURE_DATE) — تحذير مش خطأ.
 *  ٢) التقييم ما بيحسبش طبقة تاريخها بعد النهارده، وبيحسبها لو تاريخها ماضي.
 */
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(ROOT, 'node_modules', '.tmp', `guard-opening-future-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory.ts'))};\nexport * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};\nexport { todayLocalDate } from ${JSON.stringify(path.join(ROOT, 'src/lib/utils.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const lib = await import(out);
try { (await import('node:fs')).unlinkSync(out); } catch { /* ignore */ }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const P = [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 50, salePrice: 90, minStock: 0, currentStock: 0 }];
const doc = (date) => ({
  id: 'doc1', docNumber: 'OP-1', openingDate: date, status: 'draft', entryMode: 'manual',
  items: [{ id: 'it1', productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 50, total: 250 }],
  notes: '', createdBy: 'مدير', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
});
const future = '2099-06-01', past = '2026-12-01';
const vFuture = lib.validateOpeningDocument(doc(future), P);
const codes = (vFuture.warnings || []).map(w => w.code);
console.log('     تحذيرات المستقبلي:', JSON.stringify(codes));
eq('١) التاريخ المستقبلي بيتسمّى في تحذير', codes.includes('FUTURE_DATE'), true);
eq('٢) التحذير بيقول التاريخ نفسه', /2099-06-01/.test(JSON.stringify(vFuture.warnings || [])), true);
eq('٣) التحذير مش خطأ يمنع الحفظ', (vFuture.errors || []).length, 0);
eq('٤) التاريخ العادي مفيش عليه تحذير مستقبلي', (lib.validateOpeningDocument(doc(past), P).warnings || []).map(w => w.code).includes('FUTURE_DATE'), false);
const layer = (date) => [{ id: 'L1', productId: 'p1', quantity: 5, unitCost: 50, date, seq: 1, receiptId: 'r1' }];
const valFuture = lib.getInventoryValuation(layer(future), P);
const valPast = lib.getInventoryValuation(layer(past), P);
console.log('     تقييم مستقبلي:', valFuture.value, '| تقييم ماضي:', valPast.value, '| النهارده', lib.todayLocalDate());
eq('٥) التقييم ما بيحسبش طبقة مستقبلية', valFuture.value, 0);
eq('٦) الطبقة العادية لسه بتتحسب ٥×٥٠', valPast.value, 250);
eq('٧) المستقبلية مش بتتحسب مجهولة كمان', valFuture.unknownLayers, 0);
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
