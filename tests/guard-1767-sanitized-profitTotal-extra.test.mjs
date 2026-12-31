/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * حقل مستقبلي داخل extra_json باسم profitTotal (قيمة 987654.321) في كل
 * كيان وبند وإعدادات وقسم علوي: المنقّح المتزامن والمتدفق والأرشيف
 * (.agpbackup) وواجهة المتصفح لا يُخرج القيمة ولا الاسم نفسه (تقرير
 * السقوط يقنّع السرّي الاسم ويعدّه)، والكامل الحرفي (نصي/متدفق/أرشيف/
 * واجهة) يحتفظ به، وإعادة استيراد الكامل تبقيه. أرقام يدوية من
 * basePayload: رصيد عميل ٢٠٠ وربح ١٠٠ قبل/بعد.
 * ضابط سلبي: تسمية السقوط القديمة كانت تُخرج «customers.profitTotal»
 * حرفيًا، وحظر الأسماء القديم كان يُسرّب القيمة — فيثبت الحارس العيب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'san-profitTotal' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const V = 987654.321;
function payload() {
  const p = basePayload();
  for (const s of ['customers', 'representatives', 'products', 'invoices',
    'collections', 'customerSettlements', 'returns', 'stockReceipts',
    'representativeReturns', 'payments', 'expenses', 'stockMovements',
    'inventoryLayers', 'openingInventoryDocs', 'openingInventoryAdjustments',
    'auditLogs']) {
    for (const r of (p[s] || [])) {
      r.profitTotal = V;
      r.nestedFuture = { profitTotal: V };
      if (Array.isArray(r.items)) for (const it of r.items) it.profitTotal = V;
    }
  }
  p.settings = { ...p.settings, profitTotal: V };
  p.futureRootSection = [{ id: 'fr1', profitTotal: V }];
  delete p.exportMeta;
  return p;
}
const numbers = (d) => ({
  custBal: d.invoices.reduce((s, i) => s + i.total, 0)
    - d.collections.reduce((s, c) => s + c.amount, 0),
  profit: d.invoices.reduce((s, i) => s + i.total, 0)
    - d.invoices.flatMap((i) => i.items || [])
      .reduce((s, it) => s + it.quantity * (it.costAtSale || 0), 0)
});
const noLeak = (label, raw) => {
  assert.ok(!String(raw).includes('987654'), label + ': قيمة profitTotal تسربت');
  assert.ok(!String(raw).includes('profitTotal'), label + ': اسم profitTotal تسرب');
};

await test('ضابط سلبي: التسمية القديمة تُخرج الاسم، وحظر الأسماء يُسرّب القيمة', () => {
  const oldName = 'customers.profitTotal'; // safeDropName قبل التقنيع
  assert.ok(oldName.includes('profitTotal'), 'الضابط لا يثبت تسرب الاسم القديم');
  const oldStrip = (v) => {
    if (Array.isArray(v)) return v.map(oldStrip);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (['costAtSale', 'purchasePrice', 'profitPassword'].includes(k)) continue;
        out[k] = oldStrip(x);
      }
      return out;
    }
    return v;
  };
  assert.ok(JSON.stringify(oldStrip(payload())).includes('987654'),
    'حظر الأسماء القديم لم يُسرّب القيمة — الضابط باطل');
});

await test('استيراد قديم بلا exportMeta: profitTotal محفوظ والأرقام ٢٠٠/١٠٠', () => {
  const f = path.join(work, 'legacy.json');
  fs.writeFileSync(f, JSON.stringify(payload()));
  const res = db.importJsonFromFile(f, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const d = db.loadAllData();
  assert.deepEqual(numbers(d), { custBal: 200, profit: 100 });
  assert.equal(d.customers[0].profitTotal, V);
  assert.equal(d.invoices[0].items[0].profitTotal, V);
  assert.equal(d.settings.profitTotal, V);
});

await test('منقّح متزامن ومتدفق: لا قيمة ولا اسم، سقوط مقنّع معدود', () => {
  const sync = db.exportJson({ mode: 'sanitized' });
  noLeak('متزامن', sync);
  const droppedSync = JSON.parse(sync).exportMeta.sanitizedDropped;
  assert.ok(droppedSync.unknownCount > 0
    && droppedSync.unknownNames.some((n) => n.includes('<secret-named>')),
    'سقوط السرّي غير مقنّع/معدود متزامنًا: ' + JSON.stringify(droppedSync));
  const file = path.join(work, 'sanitized.json');
  const r = db.exportJsonToFile(file, { mode: 'sanitized' });
  assert.equal(r.success, true, r.error || '');
  noLeak('متدفق', fs.readFileSync(file, 'utf8'));
  assert.ok(r.sanitizedDropped.unknownNames
    .some((n) => n.includes('<secret-named>')), 'متدفق: لا تقنيع في النتيجة');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 },
    'المنقّح مسّ الحية');
});

await test('كامل حرفي متزامن ومتدفق + إعادة استيراد: profitTotal باقٍ', () => {
  const full = db.exportJson({ mode: 'full' });
  assert.ok(full.includes('profitTotal') && full.includes('987654'),
    'الكامل المتزامن فقد profitTotal');
  const file = path.join(work, 'full.json');
  assert.equal(db.exportJsonToFile(file, { mode: 'full' }).success, true);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(raw.includes('profitTotal') && raw.includes('987654'),
    'الكامل المتدفق فقد profitTotal');
  assert.equal(db.importJsonFromFile(file, CONFIRM).success, true);
  const d = db.loadAllData();
  assert.equal(d.customers[0].profitTotal, V);
  assert.deepEqual(numbers(d), { custBal: 200, profit: 100 });
  const file2 = path.join(work, 'full2.json');
  assert.equal(db.exportJsonToFile(file2, { mode: 'full' }).success, true);
  assert.ok(fs.readFileSync(file2, 'utf8').includes('987654'),
    'الدورة الثانية فقدت profitTotal');
});

await test('أرشيف منقّح لا يُسرّب، وكامل يحتفظ، والحية سليمة', async () => {
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const readAll = (ap) => [...zipUtil.readZipArchive(fs.readFileSync(ap)).values()]
    .map((d) => d.toString('latin1')).join('\n');
  const sanPath = path.join(work, 'sanitized.agpbackup');
  const san = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: sanPath, mode: 'sanitized', reason: 'guard' });
  assert.ok(san && san.success !== false, 'أرشيف منقّح: ' + (san && san.error));
  noLeak('أرشيف منقّح', readAll(sanPath));
  assert.ok(san.manifest.sanitizedDropped.unknownNames
    .some((n) => n.includes('<secret-named>')), 'بيان الأرشيف بلا تقنيع');
  const fullPath = path.join(work, 'full.agpbackup');
  const full = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: fullPath, mode: 'full', reason: 'guard' });
  assert.ok(full && full.success !== false, 'أرشيف كامل: ' + (full && full.error));
  const fullText = readAll(fullPath);
  assert.ok(fullText.includes('profitTotal') && fullText.includes('987654'),
    'الأرشيف الكامل فقد profitTotal');
  assert.equal(db.loadAllData().customers[0].profitTotal, V, 'الأرشيف مسّ الحية');
});

await test('واجهة المتصفح: منقّح بلا قيمة/اسم وكامل حرفي', async () => {
  const { build } = await import('esbuild');
  const out = path.join(work, 'storage-bundle.cjs');
  await build({ entryPoints: [path.join(process.cwd(), 'src/db/storage.ts')],
    bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent' });
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k), clear: () => store.clear()
  };
  globalThis.window = {};
  delete require.cache[out];
  const storage = require(out);
  storage.setRestoredDataInMemory(payload());
  noLeak('واجهة منقّحة', storage.exportToJSON('sanitized'));
  const fullWeb = storage.exportToJSON('full');
  assert.ok(fullWeb.includes('profitTotal') && fullWeb.includes('987654'),
    'كامل الواجهة فقد profitTotal');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
