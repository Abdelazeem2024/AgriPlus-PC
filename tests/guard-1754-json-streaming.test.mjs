/**
 * Band A (1.7.54): تصدير/استيراد JSON بالتدفق من العملية الرئيسية.
 * الهدف: 500 ألف فاتورة، ملف واحد خطوة واحدة، بلا نص 512 ميجا في الذاكرة،
 * بلا فقد، حساب دقيق، ملفات قديمة متوافقة، وضع آمن لا يصدّر فارغًا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';
import { loadDbModule, loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const jsonStream = require(path.join(ROOT, 'electron/jsonStream.cjs'));
const fifoCjs = require(path.join(ROOT, 'electron/fifo.cjs'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const testAsync = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

// ── المحلل المتدفق: حدود القطع ──
test('محلل: كل حدود قطع 1..17 مع عربي وهروب وemoji وبوم', () => {
  const payload = {
    customers: [{ id: 'c1', name: 'مزارع "تجريبي" \\ سطر\nجديد 😀', balance: 1500.25 }],
    invoices: [{ id: 'i1', number: 'INV-1', total: 300, items: [{ productName: 'مبيد', quantity: 2 }] }],
    settings: { name: 'محل المبيدات', currency: 'ج.م' },
    databaseTables: { meta: [{ key: 'k', value: 'v' }], sync_ops: [] }
  };
  for (const pretty of [true, false]) {
    const text = '﻿' + (pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload));
    for (let size = 1; size <= 17; size++) {
      const chunks = [];
      for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
      const rows = {};
      const values = {};
      const result = jsonStream.parseTopLevelJson(jsonStream.chunksSource(chunks), {
        arraySections: ['customers', 'invoices'],
        nestedArraySections: ['databaseTables'],
        onRow(section, row) { (rows[section] = rows[section] || []).push(row); },
        onValue(key, value) { values[key] = value; }
      });
      assert.deepEqual(rows.customers, payload.customers, `chunk=${size} pretty=${pretty}`);
      assert.deepEqual(rows.invoices, payload.invoices);
      assert.deepEqual(rows['databaseTables.meta'], payload.databaseTables.meta);
      assert.equal(result.sections['databaseTables.sync_ops'] !== undefined || result.sections.databaseTables.tables.sync_ops === 0, true);
      assert.deepEqual(values.settings, payload.settings);
    }
  }
});

test('محلل: هروب \\u وزوج surrogate مقسوم على حدود القطع', () => {
  const text = '{"customers":[{"id":"c1","name":"\\u0645\\u062d\\u0644 \\ud83d\\ude00 \\"x\\" \\\\ \\/ \\b\\f\\n\\r\\t"}]}';
  for (let size = 1; size <= 7; size++) {
    const chunks = [];
    for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
    let row = null;
    jsonStream.parseTopLevelJson(jsonStream.chunksSource(chunks), {
      arraySections: ['customers'],
      onRow(section, r) { row = r; },
      onValue() {}
    });
    assert.equal(row.name, 'محل 😀 "x" \\ / \b\f\n\r\t', `chunk=${size}`);
  }
});

test('محلل: مقطوع/زائد/قسم مكرر/أرقام فاسدة تُرفض بالاسم', () => {
  const parse = (text) => jsonStream.parseTopLevelJson(
    jsonStream.chunksSource([text]),
    { arraySections: ['customers'], onRow() {}, onValue() {} });
  assert.throws(() => parse('{"customers":[{"id":"c1"}'), /غير صالح/);
  assert.throws(() => parse('{"customers":[]} زيادة'), /غير صالح/);
  assert.throws(() => parse('{"customers":[],"customers":[]}'), /مكرر/);
  assert.throws(() => parse('{"customers":[{"id":01}]}'));
  assert.throws(() => parse('{"customers":[{"id":1.}]}'));
  assert.throws(() => parse('{"customers":[{"id":tru}]}'));
  assert.throws(() => parse('[]'));
  assert.throws(() => parse(''));
});

// ── FIFO: نسخة العملية الرئيسية = الأصل TypeScript ──
await testAsync('FIFO: CJS يطابق TypeScript على تجهيزة مرتجعات/تسويات/يتيم/نقص', async () => {
  const out = path.join(ROOT, 'tests', '.tmp-fifo-bundle.mjs');
  esbuild.buildSync({
    stdin: {
      contents: `export { reallocateProductFifo } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))}; export { liveReturns } from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};`,
      resolveDir: ROOT, loader: 'ts'
    },
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
  });
  try {
    const ts = await import(out + '?v=' + Date.now());
    const fixture = {
      productId: 'p1',
      invoices: [
        { id: 'i1', date: '2026-11-05', createdAt: '2026-11-05T00:00:00Z', items: [{ productId: 'p1', quantity: 5, unitPrice: 150, total: 750 }] },
        { id: 'i2', date: '2026-11-20', createdAt: '2026-11-20T00:00:00Z', items: [{ productId: 'p1', quantity: 4, unitPrice: 150, total: 600 }] },
        { id: 'i3', date: '2026-12-01', createdAt: '2026-12-01T00:00:00Z', items: [{ productId: 'p1', quantity: 10, unitPrice: 150, total: 1500 }] }
      ],
      receipts: [
        { id: 'r1', date: '2026-11-01', items: [{ productId: 'p1', quantity: 6, unitCost: 100 }] },
        { id: 'r2', date: '2026-11-10', items: [{ productId: 'p1', quantity: 6, unitCost: 120 }] }
      ],
      openingDocs: [
        { id: 'od1', status: 'approved', openingDate: '2026-10-01', items: [{ productId: 'p1', quantity: 2, unitCost: 80 }] }
      ],
      returns: [
        { id: 'ret1', invoiceId: 'i1', date: '2026-11-07', items: [{ productId: 'p1', quantity: 2, unitPrice: 150, total: 300, costAtSale: 90 }] },
        { id: 'ret2', invoiceId: 'i2', date: '2026-11-21', cancelled: true, items: [{ productId: 'p1', quantity: 1, unitPrice: 150, total: 150, costAtSale: 120 }] }
      ],
      adjustments: [],
      repReturns: [
        { id: 'rr1', date: '2026-11-15', items: [{ productId: 'p1', quantity: 1, unitCost: 120 }] }
      ],
      layers: [
        { id: 'l-orphan', productId: 'p1', quantity: 3, unitCost: 70, receiptId: 'gone', date: '2026-09-01', seq: 1 }
      ]
    };
    const fromTs = ts.reallocateProductFifo({ ...fixture, returns: ts.liveReturns(fixture.returns) });
    const fromCjs = fifoCjs.reallocateProductFifo({ ...fixture, returns: fifoCjs.liveReturns(fixture.returns) });
    const norm = (r) => ({
      layers: r.layers,
      lineCosts: [...r.lineCosts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    });
    assert.deepEqual(norm(fromCjs), norm(fromTs));
  } finally {
    try { fs.unlinkSync(out); } catch { /* */ }
  }
});

// ── جولة كاملة ──
const { db, work } = loadDbModule({ tag: 'guard1754' });
const payload = basePayload();
payload.expenses = [{ id: 'e1', category: 'نقل', amount: 50, date: '2026-11-03', notes: '', createdAt: '2026-11-03T00:00:00.000Z' }];
payload.stockReceipts = [{
  id: 'r1', representativeId: '', representativeName: '',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 10, unitCost: 100, total: 1000 }],
  totalValue: 1000, paidAmount: 0, date: '2026-11-01', notes: '', createdAt: '2026-11-01T00:00:00.000Z'
}];
const seed = db.saveAllData(payload, { replaceAll: true });
assert.equal(seed.success, true, 'seed: ' + JSON.stringify(seed.error));
try { db.setProfitPassword('', '4321abcd'); } catch { /* كلمة السر تُضبط بالحارس المخصص */ }

const fullPath = path.join(work, 'full.json');
test('تصدير كامل متدفق: شكل وبصمات وعدّادات وكل شيء حرفيًا', () => {
  const res = db.exportJsonToFile(fullPath, { mode: 'full', uiPreferences: { theme: 'dark' }, backupConfig: { auto: true } });
  assert.equal(res.success, true, res.error);
  assert.equal(res.formatVersion, 2);
  const text = fs.readFileSync(fullPath, 'utf8');
  assert.equal(text.includes('\n  '), false, 'JSON مدمجة لا pretty');
  const parsed = JSON.parse(text);
  assert.equal(parsed.exportMeta.formatVersion, 2);
  assert.equal(parsed.exportMeta.sectionCounts.invoices, 1);
  assert.ok(parsed.exportMeta.sectionDigests.invoices);
  assert.equal(parsed.invoices[0].items[0].costAtSale, 100);
  assert.ok(parsed.databaseTables && Array.isArray(parsed.databaseTables.meta));
  assert.deepEqual(parsed.uiPreferences, { theme: 'dark' });
  assert.deepEqual(parsed.backupConfig, { auto: true });
  assert.ok('license' in parsed && 'settings' in parsed);
  // بصمة v1 يقبلها المستورد القديم نفسه
  const prep = db.importJson(text, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
  assert.equal(prep.success, true, prep.error);
});

test('استيراد كامل متدفق: عدّادات وفلوس وتكلفة بالحرف', () => {
  const live = db.loadAllData();
  live.customers[0].name = 'اسم متغير';
  assert.equal(db.saveAllData(live, {}).success, true);
  const res = db.importJsonFromFile(fullPath, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,});
  assert.equal(res.success, true, res.error);
  assert.deepEqual(res.summary, { customers: 1, products: 1, invoices: 1, representatives: 0 });
  const after = db.loadAllData();
  assert.equal(after.customers[0].name, 'مزارع تجريبي');
  assert.equal(after.invoices[0].total, 300);
  assert.equal(after.invoices[0].items[0].costAtSale, 100);
  assert.equal(after.expenses.length, 1);
  assert.equal(after.collections[0].amount, 100);
});

const sanPath = path.join(work, 'sanitized.json');
test('منقّح: لا تكلفة ولا أسرار ولا جداول خام', () => {
  const res = db.exportJsonToFile(sanPath, { mode: 'sanitized', uiPreferences: { theme: 'dark' }, backupConfig: { auto: true } });
  assert.equal(res.success, true, res.error);
  const text = fs.readFileSync(sanPath, 'utf8');
  for (const secret of ['costAtSale', 'purchasePrice', 'unitCost', 'licenseCode', 'settingsPasswordHash', 'scrypt:', 'databaseTables', 'uiPreferences', 'backupConfig']) {
    assert.equal(text.includes(secret), false, 'المنقّح فيه ' + secret);
  }
});

test('عبث/قطع/غموض/رابط معلّق: رفض والقاعدة كما هي', () => {
  const before = db.loadAllData().invoices[0].total;
  const tampered = path.join(work, 'tampered.json');
  fs.writeFileSync(tampered, fs.readFileSync(fullPath, 'utf8').replace('"total":300', '"total":999'));
  const t = db.importJsonFromFile(tampered, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,});
  assert.equal(t.success, false);
  assert.equal(t.tampered, true);
  const trunc = path.join(work, 'trunc.json');
  const text = fs.readFileSync(fullPath, 'utf8');
  fs.writeFileSync(trunc, text.slice(0, Math.floor(text.length / 2)));
  assert.equal(db.importJsonFromFile(trunc, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,}).success, false);
  const ambiguous = {
    customers: payload.customers, products: payload.products,
    invoices: [{ ...payload.invoices[0], total: '1.500' }]
  };
  const ambPath = path.join(work, 'amb.json');
  fs.writeFileSync(ambPath, JSON.stringify(ambiguous));
  const a = db.importJsonFromFile(ambPath, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,});
  assert.equal(a.success, false);
  assert.ok(Array.isArray(a.review) && a.review.length > 0, 'قائمة مراجعة الغموض');
  const dangling = {
    customers: payload.customers, products: payload.products, invoices: payload.invoices,
    collections: [{ id: 'colX', customerId: 'c1', customerName: 'x', amount: 10, invoiceId: 'missing-inv', date: '2026-11-02', notes: '', createdAt: '2026-11-02T00:00:00.000Z' }]
  };
  const dPath = path.join(work, 'dangling.json');
  fs.writeFileSync(dPath, JSON.stringify(dangling));
  assert.equal(db.importJsonFromFile(dPath, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,}).success, false);
  assert.equal(db.loadAllData().invoices[0].total, before);
});

test('قديم بلا بصمة: غائب يُبقي و[] تُفرّغ ومجهول يُسمّى', () => {
  const legacy = { customers: payload.customers, products: payload.products, invoices: payload.invoices };
  const legPath = path.join(work, 'legacy.json');
  fs.writeFileSync(legPath, JSON.stringify(legacy, null, 2));
  const r1 = db.importJsonFromFile(legPath, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,});
  assert.equal(r1.success, true, r1.error);
  assert.equal(db.loadAllData().expenses.length, 1, 'الغائب أبقى المصروفات');
  fs.writeFileSync(legPath, JSON.stringify({ ...legacy, expenses: [], mysterySection: [{ a: 1 }] }));
  const r2 = db.importJsonFromFile(legPath, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,});
  assert.equal(r2.success, true, r2.error);
  assert.equal(db.loadAllData().expenses.length, 0, '[] الصريحة فرّغت');
  assert.deepEqual(r2.unknownSections, ['mysterySection']);
  assert.ok(r2.warnings.some((w) => w.includes('mysterySection')));
});

test('FIFO عند استيراد قديم: تكلفة من الاستلامات، والمجهول يفضل مجهولًا', () => {
  const legacy = {
    customers: payload.customers,
    products: [{ ...payload.products[0], purchasePrice: undefined }],
    invoices: [{
      id: 'i9', number: 'INV-9', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300 }],
      subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-05',
      createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z'
    }],
    stockReceipts: payload.stockReceipts,
    inventoryLayers: [], returns: [], collections: [], expenses: []
  };
  const p = path.join(work, 'fifo-legacy.json');
  fs.writeFileSync(p, JSON.stringify(legacy));
  const res = db.importJsonFromFile(p, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,});
  assert.equal(res.success, true, res.error);
  const inv = db.loadAllData().invoices.find((i) => i.id === 'i9');
  assert.equal(inv.items[0].costAtSale, 100, 'FIFO من استلام 100');
  assert.notEqual(inv.items[0].costUnknown, true);
});

test('وضع آمن: التصدير من القاعدة كاملة لا فارغ', () => {
  process.env.AGRI_OPEN_GUARD_FORCE = 'safe';
  try {
    const safePath = path.join(work, 'safe.json');
    const res = db.exportJsonToFile(safePath, { mode: 'full' });
    assert.equal(res.success, true, res.error);
    assert.equal(res.safeMode, true);
    assert.ok(res.sectionCounts.invoices >= 1, 'فواتير في ملف الوضع الآمن');
    const parsed = JSON.parse(fs.readFileSync(safePath, 'utf8'));
    assert.ok(parsed.invoices.length >= 1);
    assert.ok(parsed.safeMode && parsed.safeMode.message);
  } finally {
    delete process.env.AGRI_OPEN_GUARD_FORCE;
  }
});

test('ترحيل paidAmount القديم لصف دفعة مربوط', () => {
  const legacy = {
    customers: payload.customers, products: payload.products, invoices: [],
    representatives: [{ id: 'rep1', name: 'مندوب', phone: '', company: '', region: '', notes: '', openingBalance: 0, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }],
    stockReceipts: [{
      id: 'r9', representativeId: 'rep1', representativeName: 'مندوب',
      items: [{ productId: 'p1', quantity: 10, unitCost: 100, total: 1000 }],
      totalValue: 1000, paidAmount: 400, date: '2026-11-01', notes: '', createdAt: '2026-11-01T00:00:00.000Z'
    }],
    payments: [], collections: [], returns: [], expenses: [], inventoryLayers: []
  };
  const p = path.join(work, 'legacy-paid.json');
  fs.writeFileSync(p, JSON.stringify(legacy));
  const res = db.importJsonFromFile(p, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true });
  assert.equal(res.success, true, res.error);
  const payments = db.loadAllData().payments;
  assert.equal(payments.length, 1);
  assert.equal(payments[0].id, 'legacy-paid-r9');
  assert.equal(payments[0].amount, 400);
});

// ── باب الأرشيف JSON موحّد ──
await testAsync('باب الأرشيف: معاينة واستعادة JSON بالتدفق مع بصمة', async () => {
  const { db: db2, backupArchive, userData } = loadArchiveModule({ tag: 'guard1754arch' });
  const seed2 = db2.saveAllData(basePayload(), { replaceAll: true });
  assert.equal(seed2.success, true, JSON.stringify(seed2.error));
  const ctx = {
    dbMod: db2, licenseMod: {}, userDataDir: userData,
    appVersion: '1.7.53', appInstallDir: ROOT
  };
  const file = path.join(userData, 'arch.json');
  const exp = db2.exportJsonToFile(file, { mode: 'full' });
  assert.equal(exp.success, true, exp.error);
  const inspect = await backupArchive.inspectBackupArchive(ctx, file, '', false);
  assert.equal(inspect.success, true, inspect.error);
  assert.equal(inspect.format, 'legacy-json');
  assert.equal(inspect.tableCounts.invoices, 1);
  assert.equal(inspect.integrityVerified, true);
  const restore = await backupArchive.restoreBackupArchive(ctx, {
    filePath: file, password: '', backupBeforeRestore: false,
    dateDecisions: { acceptFuture: true, dropInvalid: true }
  });
  assert.equal(restore.success, true, restore.error);
  assert.equal(db2.loadAllData().invoices.length, 1);
  // عبث في ملف الأرشيف يُرفض بالبصمة (كان يعدّي قبل التوحيد)
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"total":300', '"total":999'));
  const inspect2 = await backupArchive.inspectBackupArchive(ctx, file, '', false);
  assert.equal(inspect2.success, false);
});

await testAsync('وضع آمن: استعادة JSON كاملة تمر كطريق نجاة', async () => {
  const { db: db3, backupArchive: arc3, userData: ud3 } = loadArchiveModule({ tag: 'guard1754safe' });
  assert.equal(db3.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const p = path.join(work, 'safe-restore.json');
  assert.equal(db3.exportJsonToFile(p, { mode: 'full' }).success, true);
  process.env.AGRI_OPEN_GUARD_FORCE = 'safe';
  try {
    const res = await arc3.restoreBackupArchive(
      { dbMod: db3, licenseMod: {}, userDataDir: ud3, appVersion: '1.7.53', appInstallDir: work },
      { filePath: p, backupBeforeRestore: false }
    );
    assert.equal(res.success, true, res.error);
    // loadAllData في الوضع الآمن يرجّع فارغًا للشاشة؛ العدّ من القاعدة نفسها
    assert.equal(db3.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n, 1);
  } finally {
    delete process.env.AGRI_OPEN_GUARD_FORCE;
  }
});

// ── حجم كبير: 60 ألف فاتورة تصدير/استيراد بلا انفجار ذاكرة ──
test('60 ألف فاتورة: تصدير واستيراد متدفق وRSS محدود', () => {
  const N = 60000;
  const invoices = [];
  for (let i = 0; i < N; i++) {
    invoices.push({
      id: 'bulk-' + i, number: 'BULK-' + i, customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }],
      subtotal: 150, discount: 0, total: 150, notes: 'x'.repeat(200),
      date: '2026-11-02', createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z'
    });
  }
  const bulk = { ...basePayload(), invoices, collections: [], expenses: [] };
  const rssBefore = process.memoryUsage().rss;
  const save = db.saveAllData(bulk, { replaceAll: true, destructiveConfirmed: true });
  assert.equal(save.success, true, JSON.stringify(save.error));
  const bulkPath = path.join(work, 'bulk.json');
  const exp = db.exportJsonToFile(bulkPath, { mode: 'full' });
  assert.equal(exp.success, true, exp.error);
  assert.equal(exp.sectionCounts.invoices, N);
  assert.ok(exp.fileSize > 20 * 1024 * 1024, 'ملف كبير فعلًا: ' + exp.fileSize);
  const imp = db.importJsonFromFile(bulkPath, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true });
  assert.equal(imp.success, true, imp.error);
  assert.equal(imp.summary.invoices, N);
  const rssAfter = process.memoryUsage().rss;
  console.log(`    ملف ${(exp.fileSize / 1048576).toFixed(1)}MB · RSS قبل ${(rssBefore / 1048576).toFixed(0)}MB بعد ${(rssAfter / 1048576).toFixed(0)}MB`);
  assert.ok(rssAfter < 1536 * 1024 * 1024, 'RSS تجاوز 1.5GB: ' + rssAfter);
});

// ── حراس مصدر الواجهة ──
test('واجهة Electron لا تحمل محتوى JSON (مسار ملف فقط)', () => {
  const backup = fs.readFileSync(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'), 'utf8');
  const reports = fs.readFileSync(path.join(ROOT, 'src/pages/Reports.tsx'), 'utf8');
  assert.ok(backup.includes('exportJsonFileAsync'));
  assert.ok(reports.includes('exportJsonFileAsync'));
  assert.ok(backup.includes('WEB_JSON_MAX_BYTES'));
  const main = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
  assert.ok(main.includes("handle('db-export-json-file'"));
  assert.ok(main.includes("handle('db-import-json-file'"));
  const archive = fs.readFileSync(path.join(ROOT, 'electron/backupArchive.cjs'), 'utf8');
  assert.equal(archive.includes("fs.readFileSync(filePath)") && archive.includes("ext === '.json'"), false,
    'باب الأرشيف لسه بيقرا JSON كامل');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
