/**
 * tip31 — استيراد بضاعة أول المدة: سطر تكلفته غير مقروءة ما بيعملش صنفاً بسعر صفر.
 *
 * الحكم (٢): السطر يفضل «مستني سعر شراء» في تقرير الاستيراد، والصنف يتعمل بعد ما السعر يتقرأ.
 *
 * ١٥ ديسمبر: التست القديم كان بيقيس **نص الكود** (`assert.match(src, /pendingPrice.push/)`) — وده
 * ممنوع بالحكم (حارس بيعدّ ظهور نص في الكود مش بيقيس سلوك). القياس هنا على **الدالة اللي
 * الشاشة بتنادي عليها فعلاً** (`planUnmatchedRowImport`) بقيمها: مين دخل `toCreate` وبأنهي سعر،
 * ومين اتحوّل «مستني سعر شراء».
 */
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(ROOT, 'node_modules', '.tmp', `guard-opening-import-price-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const lib = await import(out);
try { (await import('node:fs')).unlinkSync(out); } catch { /* ignore */ }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const row = (rawName, unitCost, extra = {}) => ({ rawName, unitCost, quantity: 5, company: '', unit: 'عبوة', ...extra });
const plan = lib.planUnmatchedRowImport([
  row('مانكوزيب', 50),
  row('سعر مش مقروء', 'غير مقروء'),
  row('سعر فاضي', ''),
  row('مانكوزيب', 50)
]);
console.log('     toCreate:', JSON.stringify(plan.toCreate.map(p => ({ name: p.name, purchasePrice: p.purchasePrice }))));
console.log('     pendingPrice:', JSON.stringify(plan.pendingPrice.map(r => r.rawName)), '| priced:', plan.priced.length);

eq('١) السطور غير المقروءة في «مستني سعر شراء» مش في الإنشاء', plan.pendingPrice.map(r => r.rawName), ['سعر مش مقروء', 'سعر فاضي']);
eq('٢) مفيش صنف اتعمل بسعر صفر', plan.toCreate.some(p => !(Number(p.purchasePrice) > 0)), false);
eq('٣) الاسم المكرر اتعمل صنف واحد بس (بأول سعر مقروء)', plan.toCreate.map(p => p.name), ['مانكوزيب']);
eq('٤) سعر الصنف هو المقروء ٥٠', plan.toCreate[0].purchasePrice, 50);
eq('٥) السطور المقيّمة بتفضل للفاتورة (صفّين مقروءين)', plan.priced.length, 2);
eq('٦) مجموع السطور ما ضاعش (٢ مقيّمة + ٢ منتظرة = ٤)', plan.priced.length + plan.pendingPrice.length, 4);
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
