/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف): بوابة التفريغ
 * لكل أبواب التصدير/النسخ/الأرشفة/الدمج/الوضع الآمن.
 * نجاح الحفظ وحده لا يكفي: drained !== true (أو غائب) = رفض مسمّى
 * بالباب والسبب وبلا ✓. ضابط سلبي: نسخة معدّلة من flushGate يُعاد فيها
 * العيب (تجاهل drained) تقبل ما ترفضه الأصلية — فيثبت أن الحارس يمسك.
 * جرد الأبواب مساعد فقط؛ الحكم السلوكي على البوابة نفسها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const esbuild = await import('esbuild');
async function bundleGate(sourceText, tag) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'flush-gate-' + tag + '-'));
  const entry = path.join(work, 'entry.ts');
  fs.writeFileSync(entry, sourceText);
  const out = path.join(work, 'gate.mjs');
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  return import(out);
}
const gateSource = fs.readFileSync(path.join(ROOT, 'src/lib/flushGate.ts'), 'utf8');
const gate = await bundleGate(gateSource, 'orig');

await test('نجاح + drained:true يقبل (ضابط إيجابي)', async () => {
  const r = await gate.requireFlushedBefore('التصدير', async () => ({ success: true, drained: true }));
  assert.equal(r.ok, true);
});
await test('نجاح + drained:false يرفض مسمّى بلا ✓', async () => {
  const r = await gate.requireFlushedBefore('الأرشفة', async () => ({ success: true, drained: false }));
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('الأرشفة') && r.message.includes('طابور الحفظ'));
  assert.ok(!r.message.includes('✓'));
});
await test('نجاح بلا drained يرفض (الغياب ليس تفريغًا)', async () => {
  const r = await gate.requireFlushedBefore('دمج الأرشيف', async () => ({ success: true }));
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('دمج الأرشيف') && !r.message.includes('✓'));
});
await test('فشل الحفظ يرفض بالسبب', async () => {
  const r = await gate.requireFlushedBefore('النسخ الاحتياطي', async () => ({ success: false, drained: true, error: 'قرص ممتلئ' }));
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('قرص ممتلئ') && !r.message.includes('✓'));
});
await test('استثناء المزامنة يرفض بالسبب', async () => {
  const r = await gate.requireFlushedBefore('التصدير', async () => { throw new Error('انقطع الاتصال'); });
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('انقطع الاتصال') && !r.message.includes('✓'));
});
await test('بلا مزامنة مسجلة يرفض ولا يمر صامتًا', async () => {
  const fresh = await bundleGate(gateSource, 'fresh');
  const r = await fresh.requireFlushedBefore('النسخ الاحتياطي');
  assert.equal(r.ok, false);
  assert.ok(!r.message.includes('✓'));
});
await test('ضابط سلبي: إعادة عيب تجاهل drained تقبل المرفوض', async () => {
  const mutated = gateSource.replace('res.drained !== true', 'false');
  assert.notEqual(mutated, gateSource, 'العيب لم يُعاد فعلًا');
  const bad = await bundleGate(mutated, 'mutated');
  const rBad = await bad.requireFlushedBefore('التصدير', async () => ({ success: true, drained: false }));
  const rGood = await gate.requireFlushedBefore('التصدير', async () => ({ success: true, drained: false }));
  assert.equal(rBad.ok, true, 'النسخة المعيبة لم تقبل — الضابط لا يثبت شيئًا');
  assert.equal(rGood.ok, false);
});
await test('جرد أبواب: كل باب معروف يستدعي البوابة قبل التنفيذ', async () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const backup = read('src/components/BackupRestoreSection.tsx');
  for (const door of ['التصدير', 'الاستعادة', 'الاستيراد', 'الأرشفة', 'دمج الأرشيف', 'النسخ الاحتياطي']) {
    assert.ok(backup.includes(`flushGate('${door}')`), 'باب بلا بوابة: ' + door);
  }
  // الأرشفة والدمج: البوابة قبل نداء التنفيذ في المصدر
  assert.ok(backup.indexOf("flushGate('الأرشفة')") < backup.indexOf('api.dbArchiveOldYears({ cutoffYear })'), 'أرشفة بلا تفريغ قبلها');
  assert.ok(backup.indexOf("flushGate('دمج الأرشيف')") < backup.indexOf('api.dbMergeArchiveFile({})'), 'دمج بلا تفريغ قبله');
  const layout = read('src/components/Layout.tsx');
  assert.ok(layout.indexOf("requireFlushedBefore('النسخ الاحتياطي')") < layout.indexOf('backupExportArchive({})'),
    'نسخة الوضع الآمن بلا بوابة قبلها');
  assert.ok(/canceled/.test(layout) && layout.includes('✓ نجح التصدير'),
    'نتيجة نسخة الوضع الآمن لا تُفحص');
  for (const f of ['src/lib/pdf.ts', 'src/lib/excelExport.ts', 'src/lib/invoicePrint.ts',
    'src/lib/openingInventory.ts', 'src/pages/Reports.tsx']) {
    assert.ok(read(f).includes('requireFlushedBefore'), 'باب تصدير بلا بوابة: ' + f);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
