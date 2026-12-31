/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * فشل المحقّق في المنقّح/الكامل يُصلح جذريًا:
 *  - أرشيف منقّح: حجب نص سرّي في كل عمود نصي معروف (company/action/…)
 *    وفي backupPath/lastError وباقي التفضيلات، حذف views/triggers،
 *    فهارس غير آمنة تسقط والآمن يبقى، عمود/افتراضي مجهول يسقط بإعادة
 *    بناء عند تعذّر الحذف.
 *  - متدفق منقّح: appliedSyncOpIds ومعرّفات التالف/المكرر محجوبة.
 *  - نص حر عربي/إنجليزي مقتبس وغير مقتبس متعدد الكلمات يُحجب كله،
 *    والبريء الشبيه ينجو. futureCost يسقط مقنّع الاسم في تقرير السقوط.
 *  - كامل JSON: جدول/عمود/افتراضي مجهول وextra_json غير الكائن حرفيًا
 *    تصديرًا واستيرادًا وإعادة تصدير (نصي ومتدفق)، وواجهة الكامل
 *    تحمل uiPreferences حرفيًا. عنوان نافذة الأرشيف يطابق الوضع.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٣٠٠−١٠٠=٢٠٠، الربح ٣٠٠−٢٠٠=١٠٠.
 * ضوابط سلبية: الحجب القديم (كلمة واحدة)، أعمدة الحجب القديمة،
 * جداول الكامل الخام القديمة، ومعرّفات المتدفق الخام — كلها تسرّب/
 * تفقد، فيثبت أن الحارس يمسك العيب الأصلي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'verifier-sf-root' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const SECRET_VALUES = ['hunter', 'alpha beta', 'quoted9 phrase', 'single9 phrase',
  'سرية9 طويلة', 'action9 phrase', 'op9 phrase', 'dmg9 phrase',
  'COL9-VALUE', 'TBL9-VALUE', 'DFLT9-VALUE', 'TDFLT9', 'EXTRA9-LITERAL',
  'trigger9 phrase', 'index9 phrase', 'partial9 phrase', 'path9 phrase',
  'error9 phrase', 'file9 phrase', 'status9 phrase', 'category9 phrase',
  'uq9 phrase', 'UI9-VALUE'];
function numbers(d) {
  const inv = d.invoices.reduce((s, i) => s + i.total, 0);
  const col = d.collections.reduce((s, c) => s + c.amount, 0);
  const stamped = d.invoices.flatMap((i) => i.items || [])
    .reduce((s, it) => s + it.quantity * (it.costAtSale || 0), 0);
  return { custBal: inv - col, profit: inv - stamped };
}
function payload() {
  const p = basePayload();
  p.products[0].company = 'شركة النور | seedVariety: قمح بلدي | password: hunter two words';
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'author: أحمد محمد | api key: alpha beta gamma', region: '',
    notes: '', createdAt: p.customers[0].createdAt,
    updatedAt: p.customers[0].createdAt, openingBalance: 0 }];
  p.customers[0].futureCost = 77;
  p.invoices[0].items[0].futureCost = 88;
  p.auditLogs = [{ ...p.auditLogs[0], action: 'password: action9 phrase',
    details: [
      'seedVariety: قمح بلدي',
      'password: "quoted9 phrase"',
      "password: 'single9 phrase'",
      'كلمة المرور: سرية9 طويلة جدا | العميل: أحمد محمد',
      'recovery code: alpha beta gamma delta | author: أحمد محمد',
      'unit cost: 60 جنيه | العميل: أحمد'
    ].join(' | ') }];
  p.uiPreferences = { darkMode: true, futureUi: 'UI9-VALUE' };
  delete p.exportMeta;
  return p;
}

await test('ضابط سلبي: القديم يسرّب متعدد الكلمات ويفقد المجهول', () => {
  const oldRedact = (t) => t.replace(
    /(password|api key|كلمة المرور)\s*[:：]\s*([^\s|،؛]+)/gi, '$1: [محذوف]');
  const leaked = oldRedact('password: hunter two words | api key: alpha beta gamma');
  assert.ok(leaked.includes('two words') && leaked.includes('beta gamma'),
    'الحجب القديم لم يسرّب الذيل — الضابط لا يثبت العيب');
  const oldSnapshotCols = ['details', 'notes', 'cancel_reason', 'reason', 'reference'];
  assert.ok(!oldSnapshotCols.includes('company') && !oldSnapshotCols.includes('action'),
    'أعمدة اللقطة القديمة كانت تغطي company/action أصلًا');
  const oldRaw = ['meta', 'sync_devices', 'sync_pair_codes', 'sync_ops',
    'sync_conflicts', 'sync_applied_ops', 'sync_op_rejections', 'stock_ledger'];
  assert.ok(!oldRaw.includes('future_table9') && !oldRaw.includes('customers'),
    'جداول الكامل القديمة كانت تحمل المجهول أصلًا');
});

await test('تجهيز: استيراد + مجهول قاعدة + أرقام ٢٠٠/١٠٠', () => {
  const f = path.join(work, 'in.json');
  fs.writeFileSync(f, JSON.stringify(payload()));
  const res = db.importJsonFromFile(f, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  const live = db.liveDatabase();
  live.exec("ALTER TABLE customers ADD COLUMN future_col TEXT DEFAULT 'DFLT9-VALUE'");
  live.exec("UPDATE customers SET future_col = 'COL9-VALUE'");
  live.exec("ALTER TABLE customers ADD COLUMN uq9 TEXT DEFAULT 'password: uq9 phrase' CHECK (uq9 <> 'x')");
  live.exec("CREATE TABLE future_table9 (id TEXT PRIMARY KEY, v TEXT DEFAULT 'TDFLT9')");
  live.exec("INSERT INTO future_table9 VALUES ('x', 'TBL9-VALUE')");
  live.exec("UPDATE products SET extra_json = '\"EXTRA9-LITERAL\"'");
  live.exec('CREATE VIEW future_view9 AS SELECT future_col FROM customers');
  live.exec("CREATE TRIGGER future_trg9 AFTER INSERT ON customers BEGIN SELECT RAISE(ABORT, 'password: trigger9 phrase'); END");
  live.exec("CREATE INDEX future_idx9 ON customers(future_col) WHERE future_col <> 'password: index9 phrase'");
  live.exec("CREATE INDEX idx_company_partial9 ON products(company) WHERE company <> 'token: partial9 phrase'");
  live.exec('CREATE INDEX idx_customers_name9 ON customers(name)');
  live.exec("INSERT OR REPLACE INTO sync_applied_ops (op_id, applied_at) VALUES ('password: op9 phrase', '2026-01-01')");
  live.exec(`INSERT INTO invoices (id, number, customer_id, customer_name, items_json, subtotal, discount, total, notes, date, created_at, updated_at)
    VALUES ('password: dmg9 phrase', 'DMG9', 'c1', 'مزارع تجريبي', 'not-json', 0, 0, 0, '', '2026-11-02', '2026-11-02', '2026-11-02')`);
  db.resignDbSeal(live, { force: true });
});

await test('كامل نصي ومتدفق: كل المجهول/الحرفي حاضر والأرقام ثابتة', () => {
  const ui = { darkMode: true, futureUi: 'UI9-VALUE' };
  const backupConfig = { enabled: true, backupPath: 'D:\\password: path9 phrase',
    lastError: 'token: error9 phrase', lastBackupFile: 'password: file9 phrase',
    lastBackupStatus: 'secret: status9 phrase',
    expenseCustomCategories: ['password: category9 phrase'] };
  const fullText = db.exportJson({ mode: 'full', uiPreferences: ui, backupConfig });
  const fullFile = path.join(work, 'full.json');
  assert.equal(db.exportJsonToFile(fullFile,
    { mode: 'full', uiPreferences: ui, backupConfig }).success, true);
  const fullStream = fs.readFileSync(fullFile, 'utf8');
  for (const [label, raw] of [['نصي', fullText], ['متدفق', fullStream]]) {
    for (const v of SECRET_VALUES) {
      assert.ok(raw.includes(v), label + ' كامل فقد ' + v);
    }
    assert.ok(raw.includes('future_table9') && raw.includes('future_col')
      && raw.includes('databaseSchema') && raw.includes('future_view9'),
      label + ' كامل بلا مخطط مجهول');
    assert.ok(raw.includes('قمح بلدي') && raw.includes('أحمد محمد'),
      label + ' كامل فقد بريئًا');
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('منقّح نصي ومتدفق: لا سرّ متعدد الكلمات/معرّف، futureCost مقنّع', () => {
  const sanText = db.exportJson({ mode: 'sanitized' });
  const sanFile = path.join(work, 'san.json');
  const sanRes = db.exportJsonToFile(sanFile, { mode: 'sanitized' });
  assert.equal(sanRes.success, true, sanRes.error || '');
  const sanStream = fs.readFileSync(sanFile, 'utf8');
  for (const [label, raw] of [['نصي', sanText], ['متدفق', sanStream]]) {
    for (const v of SECRET_VALUES) {
      assert.ok(!raw.includes(v), label + ' منقّح سرّب ' + v);
    }
    assert.ok(raw.includes('قمح بلدي') && raw.includes('أحمد محمد')
      && raw.includes('مزارع تجريبي'), label + ' منقّح أسقط بريئًا معروفًا');
    const dropped = JSON.parse(raw).exportMeta.sanitizedDropped;
    assert.ok(dropped && dropped.unknownNames.includes('customers.<secret-named>') && !JSON.stringify(dropped).includes('futureCost'),
      label + ' futureCost غير مقنّع: ' + JSON.stringify(dropped));
    assert.ok(dropped.unknownNames.includes('invoices.items.<secret-named>'),
      label + ' futureCost البند غير مقنّع');
    assert.ok(!JSON.stringify(dropped).includes('77'),
      label + ' تقرير السقوط حمل قيمة');
  }
  assert.ok(sanRes.sanitizedDropped.unknownNames.includes('customers.<secret-named>'),
    'نتيجة المتدفق بلا تقنيع futureCost');
});

await test('أرشيف منقّح: كل عمود نصي/تفضيلات محجوب، كائنات مجهولة ساقطة، آمن يبقى', async () => {
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['password: category9 phrase'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\password: path9 phrase',
        lastError: 'token: error9 phrase',
        lastBackupFile: 'password: file9 phrase',
        lastBackupStatus: 'secret: status9 phrase' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف المنقّح: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  for (const v of ['path9 phrase', 'error9 phrase', 'file9 phrase',
    'status9 phrase', 'category9 phrase']) {
    assert.ok(!textEntries.includes(v), 'أرشيف سرّب تفضيلة ' + v);
  }
  const dropped = arch.manifest.sanitizedDropped;
  for (const n of ['customers.future_col', 'customers.uq9',
    'table.future_table9', 'view.future_view9', 'trigger.future_trg9',
    'index.future_idx9', 'index.idx_company_partial9',
    'customers.<secret-named>', 'products.extra_json']) {
    assert.ok(dropped.unknownNames.includes(n),
      'سقوط أرشيف غير مسمّى: ' + n + ' في ' + dropped.unknownNames.join(','));
  }
  // قاعدة اللقطة نفسها: لا كائن/عمود/افتراضي مجهول، والفهرس الآمن باقٍ
  const snapPath = path.join(work, 'snap.db');
  const dbEntry = [...entries.entries()].find(([n]) => n.endsWith('.db'));
  assert.ok(dbEntry, 'أرشيف بلا قاعدة');
  fs.writeFileSync(snapPath, dbEntry[1]);
  const { DatabaseSync } = await import('node:sqlite');
  const snap = new DatabaseSync(snapPath, { readOnly: true });
  const objs = snap.prepare(
    "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all();
  const objNames = objs.map((o) => o.type + ':' + o.name);
  for (const gone of ['view:future_view9', 'trigger:future_trg9',
    'index:future_idx9', 'index:idx_company_partial9', 'table:future_table9']) {
    assert.ok(!objNames.includes(gone), 'لقطة أبقت ' + gone);
  }
  assert.ok(objNames.includes('index:idx_customers_name9'),
    'لقطة أسقطت فهرسًا آمنًا');
  const custCols = snap.prepare('PRAGMA table_info(customers)').all()
    .map((c) => c.name);
  assert.ok(!custCols.includes('future_col') && !custCols.includes('uq9'),
    'لقطة أبقت عمودًا مجهولًا: ' + custCols.join(','));
  const schemaSql = objs.map((o) => String(o.sql || '')).join('\n');
  for (const v of ['DFLT9-VALUE', 'TDFLT9', 'trigger9 phrase',
    'index9 phrase', 'partial9 phrase', 'uq9 phrase']) {
    assert.ok(!schemaSql.includes(v), 'مخطط لقطة سرّب ' + v);
  }
  const company = snap.prepare('SELECT company FROM products').get().company;
  const repCompany = snap.prepare('SELECT company FROM representatives').get().company;
  const action = snap.prepare('SELECT action FROM audit_logs').get().action;
  assert.ok(!company.includes('hunter') && company.includes('قمح بلدي'),
    'company منتج غير محجوب/بريئه سقط: ' + company);
  assert.ok(!repCompany.includes('alpha beta') && repCompany.includes('أحمد محمد'),
    'company مندوب غير محجوب/بريئه سقط: ' + repCompany);
  assert.ok(!action.includes('action9 phrase'), 'action غير محجوب: ' + action);
  snap.close();
  // الحية لم تُمسّ
  const live = db.liveDatabase();
  assert.equal(live.prepare('SELECT future_col FROM customers').get().future_col,
    'COL9-VALUE');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('كامل دورة كاملة متدفق ونصي: مسح المجهول ثم استيراد يعيده حرفيًا', () => {
  const live = db.liveDatabase();
  const wipe = () => {
    live.exec('DROP VIEW IF EXISTS future_view9');
    live.exec('DROP TRIGGER IF EXISTS future_trg9');
    live.exec('DROP INDEX IF EXISTS future_idx9');
    live.exec('DROP INDEX IF EXISTS idx_company_partial9');
    live.exec('DROP TABLE IF EXISTS future_table9');
    try { live.exec('ALTER TABLE customers DROP COLUMN future_col'); } catch { /* */ }
    live.exec("UPDATE products SET extra_json = ''");
    db.resignDbSeal(live, { force: true });
  };
  const checkRestored = (label) => {
    assert.equal(live.prepare('SELECT future_col FROM customers').get().future_col,
      'COL9-VALUE', label + ' عمود مجهول لم يرجع');
    const col = live.prepare('PRAGMA table_info(customers)').all()
      .find((c) => c.name === 'future_col');
    assert.ok(col && String(col.dflt_value).includes('DFLT9-VALUE'),
      label + ' افتراضي مجهول لم يرجع');
    assert.equal(live.prepare('SELECT v FROM future_table9').get().v,
      'TBL9-VALUE', label + ' جدول مجهول لم يرجع');
    assert.equal(live.prepare('SELECT extra_json FROM products').get().extra_json,
      '"EXTRA9-LITERAL"', label + ' extra حرفي لم يرجع');
    const re = db.exportJson({ mode: 'full' });
    for (const v of ['COL9-VALUE', 'TBL9-VALUE', 'DFLT9-VALUE', 'TDFLT9',
      'EXTRA9-LITERAL', 'future_view9']) {
      assert.ok(re.includes(v), label + ' إعادة تصدير فقدت ' + v);
    }
    assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  };
  wipe();
  const imp = db.importJsonFromFile(path.join(work, 'full.json'), CONFIRM);
  assert.equal(imp.success, true, imp.error || '');
  checkRestored('متدفق');
  const fullText = db.exportJson({ mode: 'full' });
  wipe();
  const imp2 = db.importJson(fullText, [], CONFIRM);
  assert.equal(imp2.success, true, imp2.error || '');
  checkRestored('نصي');
});

await test('واجهة: كامل uiPreferences حرفي، منقّح متعدد الكلمات وfutureCost مقنّع', async () => {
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
  const ui = { darkMode: true, futureUi: 'UI9-VALUE' };
  const fullWeb = storage.exportToJSON('full', ui);
  assert.ok(fullWeb.includes('UI9-VALUE') && fullWeb.includes('hunter'),
    'كامل الواجهة فقد uiPreferences/حرفيًا');
  const sanWeb = storage.exportToJSON('sanitized', ui);
  for (const v of ['UI9-VALUE', 'hunter', 'alpha beta', 'quoted9 phrase',
    'سرية9 طويلة', 'action9 phrase']) {
    assert.ok(!sanWeb.includes(v), 'منقّح الواجهة سرّب ' + v);
  }
  assert.ok(sanWeb.includes('قمح بلدي'), 'منقّح الواجهة أسقط بريئًا');
  const dropped = JSON.parse(sanWeb).exportMeta.sanitizedDropped;
  assert.ok(dropped.unknownNames.includes('customers.<secret-named>') && !JSON.stringify(dropped).includes('futureCost'),
    'واجهة futureCost غير مقنّع');
});

await test('عنوان نافذة الأرشيف يطابق الوضع المنقّح/الكامل', () => {
  const tsx = fs.readFileSync(
    path.join(process.cwd(), 'src/components/BackupRestoreSection.tsx'), 'utf8');
  assert.ok(tsx.includes("archiveMode === 'sanitized' ? 'تصدير نسخة منقّحة للمشاركة (.agpbackup)'"),
    'عنوان المنقّح غير دقيق');
  assert.ok(tsx.includes('منزوعة التكلفة والأسرار وكود التفعيل — مش نسخة كاملة'),
    'تحذير المنقّح غير دقيق');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
