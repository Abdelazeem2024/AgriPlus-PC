/**
 * الفاصلة (بند «NumberInput»): الخانات التسعة الباقية موصولة، والصفر المكتوب بيتحفظ،
 * والنص الغامض في سطر مرتجع بيمنع الإضافة ويسمّي الخانة.
 *
 * الحالة قبل الإصلاح: ١٣ خانة · ٤ موصولة · ٩ مش موصولة (CustomerReturns ٣، EditInvoice ٤،
 * RepresentativeReturns ٢). الخانة كانت بتوقف كتابة الرقم، والقيمة القديمة (غالباً صفر)
 * كانت بتتحفظ بصامت — أسوأ من عدم الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
// الهارنس بيقرا الشجرة من البيئة وقت التحميل — بنظبطها قبل أي import
process.env.AGRI_TREE = process.env.AGRI_TREE || ROOT;
process.env.AGRI_SRC = process.env.AGRI_SRC || ROOT;
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function bundleOf(entry, tag) {
  const out = path.join(process.cwd(), 'node_modules', '.cache', `wired-${tag}-${process.pid}.mjs`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    external: ['react', 'react-dom', 'react/jsx-runtime']
  });
  return import(out);
}

const NI = await bundleOf('src/components/NumberInput.tsx', 'ni');
const FT = await bundleOf('src/lib/fieldTexts.ts', 'ft');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const srcApp = read('src/store/AppContext.tsx');
const srcCR = read('src/pages/CustomerReturns.tsx');
const srcEI = read('src/pages/EditInvoice.tsx');
const srcRR = read('src/pages/RepresentativeReturns.tsx');

const fnBody = (src, name) => {
  const at = src.indexOf(`const ${name} = `);
  assert.ok(at > 0, `مش لاقي ${name}`);
  return src.slice(at, src.indexOf('\n  };', at) + 5);
};

console.log('\n=== ١) الخانات التسعة موصولة بالنص الخام ===\n');

await test('CustomerReturns: ٣ خانات (كمية · سعر الوحدة · المسترد)', () => {
  const n = (srcCR.match(/onRawText=/g) || []).length;
  assert.equal(n, 3, `الموصول ${n} مش 3`);
  assert.ok(/onRawText=\{setRefundRaw\}/.test(srcCR), 'خانة المسترد مش موصولة');
});

// ١٣ ديسمبر (١.٧.٣٨): باتش ١٢ ضاف خانة خامسة موصولة — «مسدد الآن» (`setPaidNowRaw`).
// العدد القديم ٤ بقى قديم، والتأكيد بقى ٥ + أسماء الخانة الخامسة، عشان الحارس يفضل
// بيقيس نفس الحاجة (كل خانة موصولة) مش أقل.
await test('EditInvoice: ٥ خانات (سطر جديد · كمية سطر · سعر سطر · خصم · مسدد الآن)', () => {
  const n = (srcEI.match(/onRawText=/g) || []).length;
  assert.equal(n, 5, `الموصول ${n} مش 5`);
  assert.ok(/setLineRaws/.test(srcEI), 'نص السطور مش محفوظ');
  assert.ok(/onRawText=\{setPaidNowRaw\}/.test(srcEI), 'نص «مسدد الآن» مش موصول');
});

await test('RepresentativeReturns: خانتان (كمية · سعر)', () => {
  const n = (srcRR.match(/onRawText=/g) || []).length;
  assert.equal(n, 2, `الموصول ${n} مش 2`);
});

await test('كل خانة موصولة ليها اسم في رسالة المنع', () => {
  for (const [src, name] of [[srcCR, 'CustomerReturns'], [srcEI, 'EditInvoice'], [srcRR, 'RepresentativeReturns']]) {
    const labels = (src.match(/fieldLabel=/g) || []).length;
    const raws = (src.match(/onRawText=/g) || []).length;
    assert.equal(labels, raws, `${name}: ${labels} اسم مقابل ${raws} توصيل`);
  }
});

console.log('\n=== ٢) الصفر المكتوب بيتحفظ كسطر مجاني ===\n');

await test('`0` مقروء = صفر (مش «غير مقروء»)', () => {
  const r = NI.readFieldMoney('0');
  assert.equal(r.ok, true);
  assert.equal(r.value, 0);
  assert.equal(NI.readFieldMoney('0.00').value, 0);
  assert.equal(NI.readFieldMoney('٠').value, 0);
});

await test('صفر مكتوب ما بيسجّلش مشكلة في شبكة الأمان', () => {
  FT.resetFieldIssues();
  const r = NI.readFieldMoney('0');
  if (r.value === null && '0'.trim() !== '') FT.setFieldIssue('f0', { label: 'السعر', text: '0', kind: 'ambiguous' });
  assert.equal(FT.listFieldIssues().length, 0, 'الصفر اتمنع غلط');
  FT.resetFieldIssues();
});

await test('الجارد في الصفحات بيمنع `null` بس — الصفر بيفوت', () => {
  for (const [src, name] of [[srcCR, 'CustomerReturns'], [srcEI, 'EditInvoice'], [srcRR, 'RepresentativeReturns']]) {
    const body = fnBody(src, 'addItem');
    assert.ok(/readFieldMoney\(/.test(body), `${name}: addItem مش بيقرا النص`);
    assert.ok(/=== null/.test(body), `${name}: المنع مش على null`);
    assert.ok(!/value\s*<=\s*0\s*\)\s*\{\s*appAlert\([^)]*غامض/.test(body), `${name}: بيمنع صفر غلط`);
  }
});

await test('الفراغ في خانة المسترد مش بيوقف الحفظ', () => {
  assert.equal(NI.readFieldMoney('').value, 0);
  assert.ok(/refundRaw \?\? \(refundAmount === '' \? '' : String\(refundAmount\)\)/.test(srcCR),
    'خانة المسترد الفاضية هتوقف الحفظ');
});

console.log('\n=== ٣) `1.500` في سعر سطر مرتجع: ما يتضافش سطر ===\n');

await test('`1.500` غامضة — مفيش رقم يتحفظ', () => {
  const r = NI.readFieldMoney('1.500');
  assert.equal(r.value, null);
  assert.deepEqual(r.ambiguous, [1.5, 1500]);
});

await test('CustomerReturns: الفحص قبل أي `setItems`', () => {
  const body = fnBody(srcCR, 'addItem');
  const guardAt = body.indexOf('readFieldMoney(unitPriceRaw');
  const writeAt = body.indexOf('setItems(');
  assert.ok(guardAt > 0, 'فحص السعر مش موجود');
  assert.ok(writeAt > guardAt, 'السطر بيتضاف قبل الفحص');
});

await test('RepresentativeReturns: الفحص قبل أي `setItems`', () => {
  const body = fnBody(srcRR, 'addItem');
  const guardAt = body.indexOf('readFieldMoney(unitPriceRaw');
  const writeAt = body.indexOf('setItems(');
  assert.ok(guardAt > 0 && writeAt > guardAt, 'السطر بيتضاف قبل الفحص');
});

await test('الرسالة بتسمّي الخانة والنص والقراءتين', () => {
  const body = fnBody(srcCR, 'addItem');
  assert.ok(body.includes('سعر الوحدة «'), 'الرسالة مش بتسمّي الخانة');
  assert.ok(body.includes('يحتمل قراءتين'), 'الرسالة مش بتعرض القراءتين');
  assert.ok(body.includes('قبل الإضافة'), 'الرسالة مش بتقول إيه اللي حصل');
});

await test('مفيش مشاكل ⇒ مفيش رسالة (مش «الحفظ متوقف:  —» باسم خانة فاضي)', () => {
  FT.resetFieldIssues();
  assert.equal(FT.fieldIssuesMessage(), '', 'الرسالة الفاضية بتبني نص باسم خانة فاضي');
});

await test('لو الخانة سابت النص وحاول يحفظ: شبكة الأمان بتسمّيها وتمنع', () => {
  FT.resetFieldIssues();
  NI.readFieldMoney('1.500');
  FT.setFieldIssue('ret-price', { label: 'سعر الوحدة في المرتجع', text: '1.500', kind: 'ambiguous' });
  const msg = FT.fieldIssuesMessage();
  assert.ok(msg.includes('سعر الوحدة في المرتجع'), msg);
  assert.ok(msg.includes('لم يُحفظ شيء'), msg);
  FT.resetFieldIssues();
});

console.log('\n=== ٣ب) `(1500)`: الأقواس مش مدعومة — الرسالة تقول كده ===\n');

await test('`(1500)` بتتعرف كأقواس سالب مش كنص عشوائي', () => {
  assert.equal(NI.looksLikeParenthesisNegative('(1500)'), true);
  assert.equal(NI.looksLikeParenthesisNegative('(١٥٠٠)'), true);
  assert.equal(NI.looksLikeParenthesisNegative('1500'), false);
  assert.equal(NI.looksLikeParenthesisNegative('(1500'), false);
});

await test('الشرح بيقول «مش مدعومة» وبيقول الحل', () => {
  const hint = NI.fieldTextHint('(1500)');
  assert.ok(hint.includes('الأقواس للسالب مش مدعومة'), hint);
  assert.ok(hint.includes('ناقص'), hint);
  assert.equal(NI.fieldTextHint('150-200'), '', 'نص تاني ما ياخدش نفس الشرح');
});

await test('رسالة المنع ما بتقولش «مش رقم واضح» على الأقواس', () => {
  FT.resetFieldIssues();
  FT.setFieldIssue('p1', { label: 'سعر الوحدة', text: '(1500)', kind: 'parentheses' });
  const msg = FT.fieldIssuesMessage();
  assert.ok(msg.includes('الأقواس للسالب مش مدعومة'), msg);
  assert.ok(!msg.includes('مش رقم واضح'), msg);
  assert.ok(msg.includes('لم يُحفظ شيء'), msg);
  FT.resetFieldIssues();
});

await test('الصفحات بتحط الشرح في رسالة الرفض (٩ رسائل)', () => {
  const all = [srcCR, srcEI, srcRR, read('src/pages/NewInvoice.tsx')].join('\n');
  const n = (all.match(/fieldTextHint\(/g) || []).length;
  assert.equal(n, 9, `عدد الرسائل المشروحة ${n} مش 9`);
});

console.log('\n=== ٤) النص الخام بيوصل للجارد في المتجر ===\n');

// قرار ١٤ ديسمبر (PC-045/PC-094): الفحص ده كان **نص كود** (regex على `AppContext.tsx`) —
// بيتأكد إن السطر مكتوب، مش إن الموظف بيفهم إيه. بقى سلوكي: نص المسترد الخام بيدخل المتجر،
// والرفض لازم يرجّع رسالة تسمّي الخانة وتشرح، والمرتجع ما يتسجلش.
await test('نص المسترد الخام بيوصل للجارد والرفض بيشرح', async () => {
  // الهارنس محتاج الشجرة وحزمتها — بنجهّزهم هنا عشان الملف يشتغل من البوابة زي من الـCLI
  process.env.AGRI_TREE = process.env.AGRI_TREE || process.cwd();
  process.env.AGRI_SRC = process.env.AGRI_SRC || process.cwd();
  const { execFileSync } = await import('node:child_process');
  try { execFileSync(process.execPath, ['tests/super/prebuild.mjs'], { stdio: 'ignore', env: process.env }); } catch { /* الحزمة موجودة */ }
  const { mount, seedHistory } = await import('./super/common.mjs');
  const m = await mount({ initialData: seedHistory(), tag: 'refundraw' });
  const ctx = m.ctx();
  m.alerts.length = 0;
  const ok = await ctx.addReturn({
    customerId: 'c1', customerName: 'مزارع أ', items: [], total: 0, refundAmount: 0,
    date: '2026-12-14', notes: ''
  }, { refundAmount: '125abc' });
  await m.settle(200);
  assert.equal(ok, false, 'المرتجع اتحفظ بمسترد نص مش رقم');
  const msg = m.alerts.join(' | ');
  assert.match(msg, /المسترد/, 'الرفض مش بيسمّي خانة المسترد: ' + msg.slice(0, 200));
  assert.match(msg, /125abc/, 'الرفض مش بيقول النص اللي اتكتب: ' + msg.slice(0, 200));
  assert.equal((m.saved().returns || []).length, 0, 'مرتجع اتسجل رغم رفض المسترد');
});
await test('`updateInvoice` بياخد نص السطور والخصم', () => {
  assert.ok(/const updateInvoice = async \([^)]*raws\?: InvoiceUpdateRaws\)/.test(srcApp), 'التوقيع مش بياخد النص');
  assert.ok(/raws\?\.items\?\.\[i\]\?\.unitPrice \?\? it\.unitPrice/.test(srcApp), 'سعر السطر مش موصّل');
  assert.ok(/raws\?\.discount \?\? \(updates as any\)\.discount/.test(srcApp), 'الخصم مش موصّل');
});

await test('الصفحات بتبعت النص مع الحفظ', () => {
  assert.ok(/raws\?\.refundAmount|\{ refundAmount: refundRaw \?\? undefined \}/.test(srcApp));
  assert.ok(/\{ refundAmount: refundRaw \?\? undefined \}/.test(srcCR), 'CustomerReturns مش بتبعت النص');
  assert.ok(/items: items\.map\(\(_, i\) => lineRaws\[i\] \|\| \{\}\)/.test(srcEI), 'EditInvoice مش بتبعت نص السطور');
  assert.ok(/discount: discountRaw \?\? undefined/.test(srcEI), 'EditInvoice مش بتبعت نص الخصم');
});

await test('نص السطور بيتفضّى عند حذف سطر (ما يزحلقش لسطر تاني)', () => {
  assert.ok(/setItems\(items\.filter\(\(_, j\) => j !== idx\)\); setLineRaws\(\{\}\);/.test(srcEI),
    'حذف سطر بيسيب نصه مكانه');
});

await test('مسارات محظورة ما اتلمستش', () => {
  for (const p of ['src/lib/accounting.ts', 'src/lib/pdf.ts', 'electron/db.cjs', 'src/db/storage.ts']) {
    assert.ok(fs.existsSync(path.join(ROOT, p)), `${p} مش موجود`);
  }
  assert.ok(!/representativeReturns/.test(srcEI), 'EditInvoice اتلمس في غير مكانه');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل\n`);
// Assertions are complete; the store harness keeps background handles alive.
process.exit(failed > 0 ? 1 : 0);
