/**
 * D3 (قرار المالك ١٨ ديسمبر) — اكتمال «النسخة الكاملة المشفرة تشمل كل شيء».
 * بذرة بقيم مميزة في كل جدول وكل عمود (عربي، تكاليف، شعار بصورة، كود تفعيل،
 * دين بضاعة أول المدة باسم مندوب شركة، طبقات تكلفة، تدقيق، مزامنة موبايل،
 * عدّادات meta) + مخازن برّه القاعدة (إعداد النسخ الاحتياطي، تفضيلة التحديث
 * التلقائي، كود دعوة المكافآت، الوضع الليلي) ثم:
 *  ١) تصدير يدوي مشفّر ⇒ فكّ الأرشيف ومقارنة قاعدته بالبذرة حقلًا بحقل.
 *  ٢) تخريب الحالة الحية ⇒ استعادة ⇒ مقارنة حقلًا بحقل من جديد.
 * الاستثناءات المعلنة (حالة جهاز لا بيانات محل، ولا تُضعف بوابات الأمان):
 *  صف الترخيص يُحمل كاملًا في الأرشيف (بالكود) لكن تطبيقه عند الاستعادة محكوم
 *  بمرساة الجهاز/التحقق من الكود، وtrial_start/first_seen_at قيمتا الجهاز تفضلان.
 *  حالة منع التراجع في التحديث (sequence/digest) لا ترجع لورا أبدًا — التفضيلة
 *  (autoUpdate) وحدها تُستعاد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { loadArchiveModule } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'd3-full' });
const licenseMod = require(path.join(process.cwd(), 'electron', 'license.cjs'));
const backupMod = require(path.join(process.cwd(), 'electron', 'backup.cjs'));
const syncStore = require(path.join(process.cwd(), 'electron', 'sync', 'syncStore.cjs'));

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e && e.message ? e.message : e); failed++; }
}

const live = db.initDatabase();
syncStore.ensureSyncSchema(live);

const LOGO_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('شعار-محل-مميز-٩٨٧٦٥٤٣٢١-LOGO-BYTES', 'utf8'),
  crypto.createHash('sha256').update('logo-seed').digest()
]);
const LOGO_URL = 'data:image/png;base64,' + LOGO_BYTES.toString('base64');
const LOGO_SHA = crypto.createHash('sha256').update(LOGO_BYTES).digest('hex');
const NOW = '2026-12-10T08:30:00.000Z';
const DAY = '2026-12-10';

// ── البذرة: كل جدول، قيم مميزة لا تشبه الافتراضي ─────────────────────────────
const seedSql = [
  `UPDATE settings SET name='محل النور للمبيدات المميز', phone='01099998888', address='شارع مميز ٤٢، المنصورة',
     logo='${LOGO_URL}', currency='جنيه مميز', profit_password='scrypt:0123456789abcdef0123456789abcdef:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
     invoice_paper_size='A5' WHERE id=1`,
  `UPDATE license SET activated=1, type='permanent', machine_id='MACHINE-SEED-777', expires_at='2030-01-02T03:04:05.000Z',
     activated_at='2026-12-01T01:02:03.000Z', license_code='AGRI2.FULL-ARCHIVE-CODE-XYZ-987',
     expiry_basis='activation', last_seen_at='2026-12-10T07:00:00.000Z', hw_fingerprint='HWFP-SEED-555',
     legacy_paid_at='2025-05-06T07:08:09.000Z', machine_id_hash='mh-seed-444' WHERE id=1`,
  `INSERT INTO representatives (id,name,phone,company,region,notes,created_at,updated_at,opening_balance,opening_balance_date)
   VALUES ('rep-1','مندوب شركة الأفق المميز','01111112222','شركة الأفق','الدلتا','ملاحظة مندوب مميزة','${NOW}','${NOW}',4321.75,'2026-01-15')`,
  `INSERT INTO customers (id,sync_op_id,name,phone,address,region,notes,status,representative_id,opening_balance,created_at,updated_at,opening_balance_date)
   VALUES ('cust-1','sync-cust-1','عميل مميز الحاج محمود','01222223333','عزبة مميزة','الشرقية','ملاحظة عميل','active','rep-1',987.65,'${NOW}','${NOW}','2026-02-20')`,
  `INSERT INTO products (id,sync_op_id,name,trade_name,active_ingredient,concentration,company,unit,purchase_price,sale_price,min_stock,current_stock,category,notes,created_at,updated_at)
   VALUES ('prod-1','sync-prod-1','مبيد مميز سوبر','سوبر إكس','مادة فعالة مميزة','48%','شركة الأفق','عبوة لتر',123.45,210.5,3.5,77.25,'insecticide','ملاحظة صنف','${NOW}','${NOW}')`,
  `INSERT INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at,printed_at,sync_op_id)
   VALUES ('inv-1','INV-SEED-0001','cust-1','عميل مميز الحاج محمود',
     '[{"productId":"prod-1","productName":"مبيد مميز سوبر","quantity":4,"unitPrice":210.5,"total":842,"costAtSale":123.45}]',
     842,42,800,'ملاحظة فاتورة مميزة','${DAY}','${NOW}','${NOW}','2026-12-10T09:00:00.000Z','sync-inv-1')`,
  `INSERT INTO collections (id,customer_id,customer_name,amount,invoice_id,date,notes,created_at,sync_op_id)
   VALUES ('col-1','cust-1','عميل مميز الحاج محمود',555.55,'inv-1','${DAY}','تحصيل مميز','${NOW}','sync-col-1')`,
  `INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,cost_unknown,refund_amount,date,notes,created_at,sync_op_id,cancel_reason,cancelled_at,cancelled,cash_not_returned)
   VALUES ('ret-1','inv-1','cust-1','عميل مميز الحاج محمود',
     '[{"productId":"prod-1","productName":"مبيد مميز سوبر","quantity":1,"unitPrice":210.5,"total":210.5,"costAtSale":123.45}]',
     210.5,123.45,NULL,100.25,'${DAY}','مرتجع مميز','${NOW}','sync-ret-1','سبب إلغاء مميز','2026-12-11T10:00:00.000Z',1,110.25)`,
  `INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at)
   VALUES ('rcpt-1','rep-1','مندوب شركة الأفق المميز',
     '[{"productId":"prod-1","productName":"مبيد مميز سوبر","quantity":10,"unitCost":123.45}]',
     1234.5,500.25,'${DAY}','استلام مميز من مندوب الشركة','${NOW}')`,
  `INSERT INTO representative_returns (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at)
   VALUES ('rret-1','rep-1','مندوب شركة الأفق المميز',
     '[{"productId":"prod-1","productName":"مبيد مميز سوبر","quantity":2,"unitPrice":123.45}]',
     246.9,46.9,'${DAY}','مرتجع مندوب مميز','${NOW}')`,
  `INSERT INTO payments (id,representative_id,representative_name,amount,stock_receipt_id,date,notes,created_at)
   VALUES ('pay-1','rep-1','مندوب شركة الأفق المميز',333.33,'rcpt-1','${DAY}','دفعة مميزة للمندوب','${NOW}')`,
  `INSERT INTO expenses (id,category,amount,date,notes,representative_id,representative_name,created_at,updated_at)
   VALUES ('exp-1','فئة مصروف مميزة',222.22,'${DAY}','مصروف مميز','rep-1','مندوب شركة الأفق المميز','${NOW}','${NOW}')`,
  `INSERT INTO stock_movements (id,product_id,product_name,type,quantity,reference,date,notes)
   VALUES ('mov-1','prod-1','مبيد مميز سوبر','out',4,'INV-SEED-0001','${DAY}','حركة مخزون مميزة')`,
  `INSERT INTO inventory_layers (id,product_id,quantity,unit_cost,receipt_id,date,seq,created_at,cost_unknown)
   VALUES ('layer-1','prod-1',6.5,123.45,'rcpt-1','${DAY}',7,'${NOW}',NULL)`,
  `INSERT INTO inventory_layers (id,product_id,quantity,unit_cost,receipt_id,date,seq,created_at,cost_unknown)
   VALUES ('layer-2','prod-1',1.25,0,'opening-1','${DAY}',8,'${NOW}',1)`,
  `INSERT INTO audit_logs (id,action,entity,entity_id,details,timestamp)
   VALUES ('aud-1','create','invoice','inv-1','سطر تدقيق مميز: فاتورة 800 بتكلفة 123.45','${NOW}')`,
  // بضاعة أول المدة باسم مندوب الشركة: 7 × 123.45 = 864.15 دَين على المحل (M4)
  `INSERT INTO opening_inventory_docs (id,doc_number,opening_date,created_at,updated_at,approved_at,created_by,approved_by,status,entry_mode,groups_json,items_json,item_count,total_quantity,total_valued_amount,unknown_cost_count,notes)
   VALUES ('odoc-1','OPEN-SEED-1','2026-01-01','${NOW}','${NOW}','2026-01-02T00:00:00.000Z','منشئ مميز','معتمد مميز','approved','manual',
     '[{"id":"grp-1","name":"مجموعة مميزة","representativeId":"rep-1"}]',
     '[{"productId":"prod-1","productName":"مبيد مميز سوبر","quantity":7,"unitCost":123.45,"representativeId":"rep-1","representativeName":"مندوب شركة الأفق المميز"}]',
     1,7,864.15,0,'مستند أول مدة مميز')`,
  `INSERT INTO opening_inventory_adjustments (id,doc_id,doc_number,adjustment_type,reason,adjusted_by,date,created_at,items_json,notes)
   VALUES ('oadj-1','odoc-1','OPEN-SEED-1','correction','سبب تسوية مميز','معدّل مميز','${DAY}','${NOW}',
     '[{"productId":"prod-1","quantity":7,"unitCost":123.45,"representativeId":"rep-1"}]','تسوية أول مدة مميزة')`,
  `INSERT INTO sync_devices (id,label,token_hash,paired_ip,created_at,last_seen_at,last_seq,applied_seq,revoked_at,token_expires_at)
   VALUES ('dev-1','موبايل صاحب المحل المميز','token-hash-seed-abc','192.168.1.50','${NOW}','${NOW}',41,40,NULL,'2027-01-10T00:00:00.000Z')`,
  `INSERT INTO sync_pair_codes (code_hash,created_at,expires_at,used_at)
   VALUES ('pair-hash-seed','${NOW}','2026-12-10T08:35:00.000Z',NULL)`,
  `INSERT INTO sync_ops (op_id,recv_seq,device_id,device_seq,kind,at,payload_json,payload_hash,invoice_number,status,reason,attempts,received_at,applied_at)
   VALUES ('op-1',101,'dev-1',41,'invoice.create','${NOW}','{"note":"عملية مزامنة مميزة"}','payload-hash-seed','INV-SEED-0001','pending','سبب مميز',2,'${NOW}',NULL)`,
  `INSERT INTO sync_conflicts (id,entity,entity_id,field,local_value,remote_value,local_at,remote_at,winner,device_id,device_label,detected_at,reviewed_at,reviewed_by)
   VALUES ('conf-1','product','prod-1','salePrice','210.5','199','${NOW}','${NOW}','local','dev-1','موبايل صاحب المحل المميز','${NOW}','${NOW}','مراجع مميز')`,
  `INSERT INTO stock_ledger (id,product_id,qty_delta,kind,ref_type,ref_id,source,at,created_at)
   VALUES ('led-1','prod-1',-4,'sale','invoice','inv-1','sync','${NOW}','${NOW}')`,
  `INSERT INTO sync_op_rejections (device_id,device_seq,op_id,reason,message,at)
   VALUES ('dev-1',39,'op-old-1','duplicate','رسالة رفض مميزة','${NOW}')`,
  `INSERT INTO sync_applied_ops (op_id,applied_at) VALUES ('op-applied-1','${NOW}')`
];
for (const sql of seedSql) live.exec(sql);

const metaSeed = {
  invoice_seq: '9876', invoice_seq_mob: '543', schema_version: null, // schema_version كما كتبه الترحيل
  trial_start: '2026-11-20T00:00:00.000Z', first_seen_at: '2026-11-20T00:00:00.000Z',
  trial_high_water: '1764000000000', write_revision: '777', write_revision_writer: 'writer-seed',
  ambiguous_money_marks: '[{"id":"mark-1","raw":"1.500","note":"وسم مبلغ مميز"}]',
  damaged_json_cells: '[{"table":"invoices","id":"x","note":"خلية مميزة"}]',
  invoice_migration_renames: '{"count":1,"note":"إعادة تسمية مميزة"}',
  money_backfill_v2_done: '2026-12-09T00:00:00.000Z', shop_generation: '3',
  stock_ledger_baseline: 'baseline-seed-1', stock_ledger_baseline_unknown: '2',
  sync_enabled: '1', sync_port: '18765',
  profit_password_fail_count: '2', profit_password_locked_until: '0'
};
for (const [k, v] of Object.entries(metaSeed)) {
  if (v === null) continue;
  live.prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
}
try { db.resignDbSeal(live, { force: true }); } catch { /* الختم يُجدَّد عند الاستعادة */ }

// ── مخازن برّه القاعدة ───────────────────────────────────────────────────────
const backupCfgSeed = backupMod.saveConfig({
  backupPath: path.join(work, 'نسخ-المحل-المميزة'), enabled: true, frequency: 'weekly',
  scheduledTime: '21:45', retentionCount: 30, backupBeforeRestore: false, backupBeforeMigrate: false,
  encryptAutoBackup: true, autoBackupPasswordEnc: 'OS-BOUND-BLOB-SEED',
  lastBackupDate: '2026-12-09', lastBackupAt: '2026-12-09T21:45:00.000Z',
  lastBackupFile: 'agriplus-auto-backup-seed.agpbackup', lastBackupOk: true,
  lastBackupStatus: 'ok', lastError: ''
}, userData);
const updateStatePath = path.join(userData, 'desktop-update-state.json');
fs.writeFileSync(updateStatePath, JSON.stringify({
  autoUpdate: false, dismissed: '9.9.9', snoozeUntil: 1893456000000,
  sequence: 99, digest: 'digest-seed-99', checkedAt: 1765000000000, approvedVersion: '9.9.9'
}, null, 2), 'utf8');
const uiSeed = { darkMode: false, darkDefaultFlag: '1', inviteCode: 'AGP-ABCDE-FGHJK' };

// لقطة البذرة للمقارنة حقلًا بحقل
function dumpAll(database) {
  const tables = database.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
  const out = {};
  let fields = 0;
  for (const t of tables) {
    const cols = database.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
    const rows = database.prepare(`SELECT * FROM ${t}`).all()
      .map(r => cols.map(c => (r[c] === undefined ? null : r[c])));
    rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    out[t] = { cols, rows };
    fields += rows.length * cols.length;
  }
  return { tables: out, fields, tableCount: tables.length };
}
const seedDump = dumpAll(live);
console.log(`  بذرة: ${seedDump.tableCount} جدول، ${seedDump.fields} حقل`);

function compareDumps(expected, actual, { skipLicenseRow = false, skipMetaKeys = [] } = {}) {
  const diffs = [];
  for (const [t, exp] of Object.entries(expected.tables)) {
    const act = actual.tables[t];
    if (!act) { diffs.push(`${t}: الجدول غائب`); continue; }
    if (JSON.stringify(exp.cols) !== JSON.stringify(act.cols)) {
      diffs.push(`${t}: الأعمدة اختلفت (${exp.cols} ≠ ${act.cols})`); continue;
    }
    let expRows = exp.rows, actRows = act.rows;
    if (t === 'meta' && skipMetaKeys.length) {
      const ki = exp.cols.indexOf('key');
      expRows = expRows.filter(r => !skipMetaKeys.includes(String(r[ki])));
      actRows = actRows.filter(r => !skipMetaKeys.includes(String(r[ki])));
    }
    if (t === 'license' && skipLicenseRow) continue;
    if (JSON.stringify(expRows) !== JSON.stringify(actRows)) {
      diffs.push(`${t}: الصفوف اختلفت\n    متوقع ${JSON.stringify(expRows).slice(0, 400)}\n    فعلي  ${JSON.stringify(actRows).slice(0, 400)}`);
    }
  }
  for (const t of Object.keys(actual.tables)) {
    if (!expected.tables[t]) diffs.push(`${t}: جدول زائد لم يكن في البذرة`);
  }
  return diffs;
}

const ctx = { dbMod: db, licenseMod, userDataDir: userData, appVersion: '1.7.43', appInstallDir: '' };
const archivePath = path.join(work, 'full-seed.agpbackup');
let manifest = null;

await test('تصدير يدوي مشفّر: الوضع full ويشمل الأسرار والتكاليف بالبيان', async () => {
  const res = await backupArchive.createBackupArchive(ctx, {
    destFilePath: archivePath, password: 'full-archive-pass-1', reason: 'manual_export',
    uiPreferences: uiSeed, backupConfig: backupCfgSeed
  });
  assert.equal(res.success, true, JSON.stringify(res));
  manifest = res.manifest;
  assert.equal(manifest.exportMode, 'full');
  assert.equal(manifest.includesSecrets, true);
  assert.equal(manifest.includesCosts, true);
  assert.equal(manifest.encrypted, true);
  assert.equal(manifest.attachments?.[0]?.sha256, LOGO_SHA, 'مرفق الشعار في البيان ببصمة مختلفة');
  assert.equal(manifest.attachments?.[0]?.size, LOGO_BYTES.length);
});

await test('الأرشيف نفسه: قاعدته = البذرة حقلًا بحقل (كل جدول وعمود، بالترخيص والكود)', async () => {
  const ext = await backupArchive.extractArchiveDatabaseForInspection(archivePath, 'full-archive-pass-1', userData);
  assert.equal(ext.ok, true, JSON.stringify(ext));
  const tmp = path.join(work, 'staged-seed.db');
  fs.copyFileSync(ext.dbPath, tmp); if (ext.cleanup) ext.cleanup();
  const sdb = new DatabaseSync(tmp, { readOnly: true });
  try {
    const diffs = compareDumps(seedDump, dumpAll(sdb));
    assert.deepEqual(diffs, [], diffs.join('\n'));
    const code = sdb.prepare('SELECT license_code AS v FROM license WHERE id=1').get().v;
    assert.equal(code, 'AGRI2.FULL-ARCHIVE-CODE-XYZ-987', 'كود التفعيل غائب من الأرشيف الكامل');
    const doc = sdb.prepare("SELECT items_json AS j FROM opening_inventory_docs WHERE id='odoc-1'").get();
    const line = JSON.parse(doc.j)[0];
    assert.equal(line.representativeId, 'rep-1');
    assert.equal(line.quantity * line.unitCost, 864.15, 'قيمة دين أول المدة باسم المندوب ضاعت');
    const logo = sdb.prepare('SELECT logo AS v FROM settings WHERE id=1').get().v;
    const logoBytes = Buffer.from(String(logo).split(',')[1], 'base64');
    assert.equal(crypto.createHash('sha256').update(logoBytes).digest('hex'), LOGO_SHA, 'بصمة الشعار اختلفت');
  } finally { sdb.close(); }
});

await test('تخريب الحالة الحية ثم الاستعادة: كل شيء يرجع حقلًا بحقل', async () => {
  const cur = db.liveDatabase();
  for (const t of ['invoices', 'customers', 'products', 'representatives', 'opening_inventory_docs',
    'sync_devices', 'sync_ops', 'audit_logs', 'expenses', 'inventory_layers']) {
    try { cur.exec(`DELETE FROM ${t}`); } catch { /* stock_ledger محمي بتريجر */ }
  }
  cur.exec(`UPDATE settings SET name='محل آخر', logo='', profit_password='' WHERE id=1`);
  cur.exec(`UPDATE meta SET value='1' WHERE key='invoice_seq'`);
  // حالة الجهاز قبل الاستعادة: تجربة مختلفة تفضل كما هي (حكم معلن)
  cur.prepare("INSERT INTO meta (key,value) VALUES ('trial_start',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run('2026-12-15T00:00:00.000Z');
  cur.prepare("INSERT INTO meta (key,value) VALUES ('first_seen_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run('2026-12-15T00:00:00.000Z');
  try { db.resignDbSeal(cur, { force: true }); } catch { /* ignore */ }
  // مخازن برّه القاعدة: إعداد نسخ مختلف، وتفضيلة تحديث معاكسة + حالة منع تراجع أحدث
  backupMod.saveConfig({ backupPath: '', enabled: false, frequency: 'daily', scheduledTime: 'upon_open', retentionCount: 7 }, userData);
  fs.writeFileSync(updateStatePath, JSON.stringify({
    autoUpdate: true, dismissed: '1.7.43', sequence: 100, digest: 'digest-current-100', checkedAt: 1766000000000
  }, null, 2), 'utf8');

  const res = await backupArchive.restoreBackupArchive(ctx, {
    filePath: archivePath, password: 'full-archive-pass-1', backupBeforeRestore: false,
    currentUiPreferences: { darkMode: true }, currentBackupConfig: null
  });
  assert.equal(res.success, true, JSON.stringify(res && res.error));

  const restored = db.liveDatabase();
  const diffs = compareDumps(seedDump, dumpAll(restored), {
    // money_backfill_v2_done: علامة معلوماتية يعيد الترحيل ختمها بوقت تشغيله على
    // النسخة المرحّلة — قيمتها في الأرشيف نفسه مطابقة للبذرة (الاختبار السابق).
    skipLicenseRow: true, skipMetaKeys: ['trial_start', 'first_seen_at', 'money_backfill_v2_done', 'damaged_items_index']
  });
  assert.deepEqual(diffs, [], diffs.join('\n'));

  // كود التفعيل محفوظ في الصف المستعاد حتى لو التفعيل محكوم بمرساة الجهاز
  const lic = restored.prepare('SELECT license_code AS code, activated FROM license WHERE id=1').get();
  assert.equal(lic.code, 'AGRI2.FULL-ARCHIVE-CODE-XYZ-987', 'كود التفعيل لم يرجع مع الاستعادة');
  // تجربة الجهاز تفضل (لا ترجع لورا ولا تتقدم بالنسخة)
  assert.equal(restored.prepare("SELECT value AS v FROM meta WHERE key='trial_start'").get().v,
    '2026-12-15T00:00:00.000Z');
  // دين أول المدة باسم المندوب رجع بقيمته
  const doc = restored.prepare("SELECT items_json AS j FROM opening_inventory_docs WHERE id='odoc-1'").get();
  const line = JSON.parse(doc.j)[0];
  assert.equal(line.representativeId, 'rep-1');
  assert.equal(line.quantity * line.unitCost, 864.15);
  assert.equal(restored.prepare("SELECT opening_balance AS v FROM representatives WHERE id='rep-1'").get().v, 4321.75);

  // تفضيلات الواجهة: الوضع الليلي + كود دعوة المكافآت
  assert.equal(res.restoredUiPreferences?.darkMode, false, 'الوضع الليلي لم يرجع');
  assert.equal(res.restoredUiPreferences?.inviteCode, 'AGP-ABCDE-FGHJK', 'كود دعوة المكافآت لم يرجع');

  // إعداد النسخ الاحتياطي رجع كما كان وقت التصدير
  const cfg = backupMod.loadConfig(userData);
  assert.equal(cfg.enabled, true, 'تفعيل النسخ التلقائي لم يرجع');
  assert.equal(cfg.frequency, 'weekly');
  assert.equal(cfg.scheduledTime, '21:45');
  assert.equal(cfg.retentionCount, 30);
  assert.equal(cfg.backupPath, backupCfgSeed.backupPath);
  assert.equal(cfg.backupBeforeRestore, false);
  assert.equal(cfg.backupBeforeMigrate, false);
  assert.equal(cfg.lastBackupFile, 'agriplus-auto-backup-seed.agpbackup', 'حالة آخر نسخة لم ترجع');
  // كتلة كلمة سر النسخ التلقائي مربوطة بنظام تشغيل جهاز الإنشاء: في بيئة الاختبار
  // لا تُفتح، فتُسقط بتحذير مسمّى بدل نسخ تلقائي يفشل كل يوم بصمت.
  assert.equal(cfg.encryptAutoBackup, false, 'كتلة لا تُفتح على هذا الجهاز فُرضت على النسخ التلقائي');
  assert.ok((res.warnings || []).some(w => /كلمة سر النسخ التلقائي/.test(w)),
    'سقوط كتلة كلمة السر بلا تحذير مسمّى: ' + JSON.stringify(res.warnings));

  // تفضيلة التحديث التلقائي رجعت، وحالة منع التراجع لم ترجع لورا
  const upd = JSON.parse(fs.readFileSync(updateStatePath, 'utf8'));
  assert.equal(upd.autoUpdate, false, 'تفضيلة التحديث التلقائي لم ترجع');
  assert.equal(upd.sequence, 100, 'sequence منع التراجع رجع لورا — إضعاف أمان');
  assert.equal(upd.digest, 'digest-current-100', 'digest منع التراجع رجع لورا — إضعاف أمان');
});

await test('M05: الكتلة السرية في الكاملة (يدوي وتلقائي)، والمنقّحة وحدها بلا كتلة', async () => {
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const cfgNow = backupMod.loadConfig(userData);
  const withBlob = { ...cfgNow, encryptAutoBackup: true, autoBackupPasswordEnc: 'OS-BOUND-BLOB-SEED' };
  const prefsOf = async (file, opts) => {
    const r = await backupArchive.createBackupArchive(ctx, { destFilePath: file, backupConfig: withBlob, uiPreferences: uiSeed, ...opts });
    assert.equal(r.success, true, JSON.stringify(r));
    const entries = zipUtil.readOwnArchive(fs.readFileSync(file), { format: 'agpbackup' });
    return JSON.parse(entries.get('preferences/app-preferences.json').toString('utf8'));
  };
  const fullPrefs = await prefsOf(path.join(work, 'full-plain.agpbackup'), { reason: 'manual_export' });
  assert.equal(fullPrefs.backupConfig.autoBackupPasswordEnc, 'OS-BOUND-BLOB-SEED', 'الكتلة غائبة من النسخة الكاملة');
  assert.equal(fullPrefs.inviteCode, 'AGP-ABCDE-FGHJK');
  assert.equal(fullPrefs.autoUpdate, false, 'تفضيلة التحديث التلقائي غائبة من التفضيلات');
  const internalPrefs = await prefsOf(path.join(work, 'internal-plain.agpbackup'), { isAuto: true, reason: 'auto_scheduled' });
  assert.equal(internalPrefs.backupConfig.autoBackupPasswordEnc, 'OS-BOUND-BLOB-SEED', 'التلقائية الكاملة فقدت الكتلة');
  const sanPrefs = await prefsOf(path.join(work, 'san-plain.agpbackup'), { reason: 'manual_export', mode: 'sanitized' });
  assert.equal(sanPrefs.backupConfig.autoBackupPasswordEnc, undefined, 'الكتلة تسربت للمنقّحة');
});

console.log(`\nD3 full-archive completeness: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
