/**
 * AG-P2-M01 + N-01 — استيراد JSON: صفوف قديمة بتفضل مربوطة بسجلات الملف بيستبدلها،
 * وأعداد الصفوف قبل الاستبدال مقابل الملف.
 *
 * N-01: الملف بيحمل العملاء والأصناف والفواتير، وما بيحملش التحصيلات. التحصيلات القديمة بتفضل
 * (وهو الصح — غياب الجدول مش أمر بمسحه)، بس الفواتير اللي بتشاور عليها بتُستبدل. النتيجة: تحصيل
 * مربوط بفاتورة مش موجودة، ورصيد العميل غلط، والاستيراد يقول «تم».
 *
 * M-01: قبل الاستبدال ما كانش فيه أي مقارنة بين عدد الصفوف على القرص وعدد صفوف الملف.
 *
 * الأرقام: صفوف يتيمة بعد الاستيراد (المطلوب 0)، وعدد أقسام المقارنة المرجعة (المطلوب 14).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const treeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(treeRoot);
const { loadDbModule, basePayload } = await import('./helpers/db-harness.mjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== M-01/N-01: استيراد JSON — صفوف يتيمة وأعداد قبل الاستبدال ===\n');

function orphanCollections(db) {
  const reader = new db.Database(db.getDbPath(), { readonly: true });
  try {
    return Number(reader.prepare(
      'SELECT COUNT(*) AS n FROM collections c WHERE c.invoice_id IS NOT NULL AND TRIM(c.invoice_id) <> \'\' ' +
      'AND c.invoice_id NOT IN (SELECT id FROM invoices)'
    ).get().n || 0);
  } finally { try { reader.close(); } catch { /* ignore */ } }
}

function importPayload() {
  const p = basePayload();
  return {
    // الملف بيحمل الأقسام الأساسية بس — التحصيلات غايبة عنه
    customers: p.customers,
    products: p.products,
    invoices: [{ ...p.invoices[0], id: 'i-new', number: 'INV-261211-0001', date: '2026-12-11' }],
    settings: p.settings
  };
}

await test('N-01) تحصيل قديم مربوط بفاتورة الملف بيستبدلها: الاستيراد يُرفض والصفوف كما هي', async () => {
  const { db } = loadDbModule({ tag: 'n01' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  assert.equal(orphanCollections(db), 0, 'قاعدة البداية فيها صف يتيم أصلاً');

  const res = db.importJson(JSON.stringify(importPayload()), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  const orphansAfter = orphanCollections(db);
  console.log('       القياس: استيراد ناجح = ' + (res && res.success ? 1 : 0) + '  ·  صفوف يتيمة بعد الاستيراد = ' + orphansAfter + '  (المطلوب 0)');

  assert.equal(orphansAfter, 0, 'الاستيراد خلّف ' + orphansAfter + ' تحصيل مربوط بفاتورة مش موجودة');
  assert.equal(res.success, false, 'الاستيراد نجح رغم إنه هيسيب صفوف يتيمة');
  assert.match(String(res.error || ''), /يتيم|مش موجود|مش حاملها/, 'الرفض من غير تسمية السبب');
});

await test('N-01ب) الرفض قبل أي كتابة: الفواتير والتحصيلات زي ما هي', async () => {
  const { db } = loadDbModule({ tag: 'n01b' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const before = db.loadAllData();
  db.importJson(JSON.stringify(importPayload()), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  const after = db.loadAllData();
  assert.equal(after.invoices.length, before.invoices.length, 'عدد الفواتير اتغيّر رغم الرفض');
  assert.equal(after.collections.length, before.collections.length, 'عدد التحصيلات اتغيّر رغم الرفض');
  assert.equal(String(after.invoices[0].id), String(before.invoices[0].id), 'الفاتورة نفسها اتغيّرت رغم الرفض');
});

await test('M-01) نتيجة الاستيراد تحمل مقارنة الأعداد قبل/بعد لكل قسم', async () => {
  const { db } = loadDbModule({ tag: 'm01' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const payload = importPayload();
  // ملف كامل بلا صفوف يتيمة: التحصيلات جاية معاه ومربوطة بفاتورته
  payload.collections = [{ ...basePayload().collections[0], invoiceId: 'i-new' }];
  const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res.success, true, 'الاستيراد فشل: ' + JSON.stringify(res.error || res.message));
  const cmp = res.rowComparison;
  assert.ok(Array.isArray(cmp) && cmp.length > 0, 'النتيجة مفيهاش مقارنة أعداد (rowComparison)');
  const inv = cmp.find((r) => r.table === 'invoices');
  const col = cmp.find((r) => r.table === 'collections');
  console.log('       القياس: أقسام المقارنة = ' + cmp.length + '  ·  فواتير قبل/في الملف = ' + inv.before + '/' + inv.inFile
    + '  ·  تحصيلات قبل/في الملف = ' + col.before + '/' + col.inFile);
  assert.equal(inv.before, 1, 'عدد الفواتير قبل الاستبدال غلط');
  assert.equal(inv.inFile, 1, 'عدد فواتير الملف غلط');
  assert.equal(col.before, 1, 'عدد التحصيلات قبل الاستبدال غلط');
  assert.equal(col.inFile, 1, 'عدد تحصيلات الملف غلط');
});

console.log('\nالنتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة');
process.exitCode = failed ? 1 : 0;
