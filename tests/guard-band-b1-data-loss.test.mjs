/**
 * Band B1 (مراجعة خارجية 1.7.42) — فقد بيانات D1/D2/D4/D5/D6 + وضعا D3.
 * كل حالة بأرقام على قاعدة حقيقية عبر db-harness:
 *  D1: 12,001 حركة ثم حفظ عادي ⇒ لا تُحذف حركة قديمة خارج نافذة التحميل (10,000).
 *  D5: مصروف بمبلغ null ⇒ رفض الحفظ كله بالاسم وجدول المصروفات سليم (120+80).
 *  D6: تحصيل/دفعة بمبلغ null أو نص غير مقروء ⇒ رفض عربي بالاسم قبل الكتابة؛
 *      النص المقروء «١٥٠٠» يُقبل ويُخزَّن 1500.
 *  D4: فاتورتان بنفس syncOpId ⇒ رفض بالاسم ولا صف يختفي؛ التحديث بنفس id يشتغل.
 *  D3: JSON = ملف نقل بلا تكاليف/كود/هاش؛ الأرشيف اليدوي كامل؛ الداخلي بلا أسرار.
 *  D2: ختم قديم (قطع كهرباء) ⇒ حالة ختم معلق، إقرار بكلمة سر الأرباح + لقطة + تدقيق،
 *      وبعدها الحفظ يشتغل. كلمة غلط لا تفكّ الختم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db, userData, work } = loadDbModule({ tag: 'band-b1' });
const live = () => db.liveDatabase();
const REPLACE = ['customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses'];
const OLD = '2026-11-02T09:15:00.000Z';
const DAY = '2026-11-02';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e && e.message ? e.message : e); failed++; }
}

function payload(over = {}) {
  const p = basePayload();
  p.expenses = [
    { id: 'e1', category: 'نقل', amount: 120, date: DAY, notes: '', createdAt: OLD, updatedAt: OLD },
    { id: 'e2', category: 'كهرباء', amount: 80, date: DAY, notes: '', createdAt: OLD, updatedAt: OLD }
  ];
  p.__replaceTables = [...REPLACE];
  return { ...p, ...over };
}
const count = (sql) => Number(live().prepare(sql).get().n);

const seed = db.saveAllData(payload());
assert.equal(seed.success, true, 'seed: ' + (seed.error || ''));

// ── D5 ────────────────────────────────────────────────────────────────
await test('D5: مصروف null ثم 120 ⇒ رفض بالاسم والجدول سليم 2 صف بمجموع 200', () => {
  const bad = payload({
    expenses: [
      { id: 'e9', category: 'نقل', amount: null, date: DAY, notes: '', createdAt: OLD, updatedAt: OLD },
      { id: 'e10', category: 'كهرباء', amount: 120, date: DAY, notes: '', createdAt: OLD, updatedAt: OLD }
    ]
  });
  const res = db.saveAllData(bad);
  assert.equal(res.success, false, 'الحفظ نجح رغم null: ' + JSON.stringify(res));
  assert.match(String(res.error || ''), /المصروف/, 'الرفض لا يسمّي المصروف: ' + res.error);
  assert.equal(count('SELECT COUNT(*) AS n FROM expenses'), 2, 'جدول المصروفات اتمسح/اتغيّر');
  assert.equal(count('SELECT COALESCE(SUM(amount),0) AS n FROM expenses'), 200);
});

// ── D6 ────────────────────────────────────────────────────────────────
await test('D6: تحصيل بمبلغ null ⇒ رفض عربي بالاسم ولا صف يُكتب', () => {
  const p = payload();
  p.collections = [{ id: 'col9', customerId: 'c1', customerName: 'مزارع تجريبي', amount: null, invoiceId: 'i1', date: DAY, notes: '', createdAt: OLD }];
  const res = db.saveAllData(p);
  assert.equal(res.success, false, JSON.stringify(res));
  assert.match(String(res.error || ''), /التحصيل/, res.error);
  assert.doesNotMatch(String(res.error || ''), /NOT NULL|constraint/i, 'استثناء SQL إنجليزي: ' + res.error);
  assert.equal(count("SELECT COUNT(*) AS n FROM collections WHERE id='col1'"), 1, 'التحصيل القديم اختفى');
});

await test('D6: دفعة مندوب بنص غير مقروء «150-200» ⇒ رفض بالاسم قبل الكتابة', () => {
  const p = payload();
  p.representatives = [{ id: 'r1', name: 'مندوب أ', phone: '', company: '', region: '', notes: '', openingBalance: 0, createdAt: OLD, updatedAt: OLD }];
  p.payments = [{ id: 'pay9', representativeId: 'r1', representativeName: 'مندوب أ', amount: '150-200', stockReceiptId: '', date: DAY, notes: '', createdAt: OLD }];
  const res = db.saveAllData(p);
  assert.equal(res.success, false, JSON.stringify(res));
  assert.match(String(res.error || ''), /دفعة المندوب|150-200/, res.error);
  assert.equal(count('SELECT COUNT(*) AS n FROM payments'), 0);
});

await test('D6: نص مقروء «١٥٠٠» في مصروف يُقبل ويُخزَّن رقماً 1500', () => {
  const p = payload({
    expenses: [{ id: 'e1', category: 'نقل', amount: '١٥٠٠', date: DAY, notes: '', createdAt: OLD, updatedAt: OLD },
      { id: 'e2', category: 'كهرباء', amount: 80, date: DAY, notes: '', createdAt: OLD, updatedAt: OLD }]
  });
  const res = db.saveAllData(p);
  assert.equal(res.success, true, res.error || '');
  const row = live().prepare("SELECT amount FROM expenses WHERE id='e1'").get();
  assert.equal(row.amount, 1500);
  assert.equal(typeof row.amount, 'number');
  // رجّع المصروفات لأرقام الحالة الأولى
  assert.equal(db.saveAllData(payload()).success, true);
});

// ── D4 ────────────────────────────────────────────────────────────────
await test('D4: فاتورتان بنفس syncOpId ⇒ رفض بالاسم والفاتورتان لا تُكتبان فوق بعض', () => {
  const p = payload();
  const inv = (id, number, total) => ({
    id, number, customerId: 'c1', customerName: 'مزارع تجريبي', syncOpId: 'op-dup-1',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: total, total, costAtSale: 100 }],
    subtotal: total, discount: 0, total, notes: '', date: DAY, createdAt: OLD, updatedAt: OLD
  });
  p.invoices = [inv('iA', 'INV-A', 300), inv('iB', 'INV-B', 500)];
  const res = db.saveAllData(p);
  assert.equal(res.success, false, 'نجح وصف اختفى: ' + JSON.stringify(res));
  assert.match(String(res.error || ''), /INV-A|INV-B/, 'الرفض لا يسمّي الفواتير: ' + res.error);
  assert.equal(count("SELECT COUNT(*) AS n FROM invoices WHERE id IN ('iA','iB')"), 0, 'اتكتب صف من المرفوض');
  assert.equal(count("SELECT COUNT(*) AS n FROM invoices WHERE id='i1'"), 1, 'الفاتورة الأصلية اختفت');
});

await test('D4: تحديث نفس الصف بنفس syncOpId يشتغل (ON CONFLICT(id))', () => {
  const p = payload();
  p.invoices = [{ ...p.invoices[0], syncOpId: 'op-i1', notes: 'تحديث' }];
  assert.equal(db.saveAllData(p).success, true);
  const p2 = payload();
  p2.invoices = [{ ...p2.invoices[0], syncOpId: 'op-i1', notes: 'تحديث تاني' }];
  const res = db.saveAllData(p2);
  assert.equal(res.success, true, res.error || '');
  assert.equal(count("SELECT COUNT(*) AS n FROM invoices WHERE sync_op_id='op-i1'"), 1);
  assert.equal(live().prepare("SELECT notes FROM invoices WHERE id='i1'").get().notes, 'تحديث تاني');
});

// ── D1 ────────────────────────────────────────────────────────────────
await test('D1: 12,001 حركة ثم حفظ عادي بنافذة 10,000 ⇒ الحركات كلها محفوظة', () => {
  const ins = live().prepare('INSERT OR IGNORE INTO stock_movements (id,product_id,product_name,type,quantity,reference,date,notes) VALUES (?,?,?,?,?,?,?,?)');
  const tx = live().transaction(() => {
    for (let i = 0; i < 12001; i++) {
      // مرجعها الفاتورة الحية i1: ده بالضبط مسار الحذف الصامت القديم
      ins.run('mv' + i, 'p1', 'مبيد تجريبي', 'in', 1, 'i1', '2026-01-' + String(1 + (i % 28)).padStart(2, '0'), '');
    }
  });
  tx();
  db.resignDbSeal(db.initDatabase());
  const before = count('SELECT COUNT(*) AS n FROM stock_movements');
  assert.ok(before >= 12001, 'before=' + before);
  const loaded = db.loadAllData();
  assert.equal(loaded.stockMovements.length, 10000, 'نافذة التحميل');
  assert.equal(loaded.stockMovementsTruncated, true);
  loaded.__replaceTables = [...REPLACE];
  const res = db.saveAllData(loaded);
  assert.equal(res.success, true, res.error || '');
  const after = count('SELECT COUNT(*) AS n FROM stock_movements');
  assert.equal(after, before, `حُذفت ${before - after} حركة صامتاً`);
});

// ── D3 ────────────────────────────────────────────────────────────────
await test('M05: JSON كامل حرفي افتراضياً، والمنقّح وحده بلا تكاليف/كود/هاش', () => {
  live().prepare("UPDATE license SET license_code='AGRI2.SECRET-CODE-XYZ' WHERE id=1").run();
  db.resignDbSeal(db.initDatabase());
  const p = payload();
  p.openingInventoryDocs = [{
    id: 'od1', docNumber: 'OP-1', openingDate: DAY, createdAt: OLD, updatedAt: OLD, approvedAt: OLD,
    status: 'approved', entryMode: 'groups',
    groups: [{ id: 'g1', name: 'مجموعة', lines: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 777123 }] }],
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 777123, total: 500 }],
    itemCount: 1, totalQuantity: 5, totalValuedAmount: 777123, unknownCostCount: 0, notes: ''
  }];
  p.openingInventoryAdjustments = [{
    id: 'adj1', docId: 'od1', docNumber: 'OP-1', adjustmentType: 'reconciliation', reason: '', date: DAY,
    createdAt: OLD, items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitCost: 888123 }], notes: ''
  }];
  const saveRes = db.saveAllData(p);
  assert.equal(saveRes.success, true, JSON.stringify(saveRes));
  const json = db.exportJson();
  const parsed = JSON.parse(json);
  assert.equal(parsed.exportMeta.mode, 'full');
  assert.equal(parsed.exportMeta.costsStripped, false);
  assert.ok(json.includes('SECRET-CODE-XYZ'), 'الكامل فقد كود التفعيل');
  assert.ok(json.includes('777123') && json.includes('888123'), 'الكامل فقد التكاليف');
  const san = db.exportJson({ mode: 'sanitized' });
  const sanParsed = JSON.parse(san);
  assert.equal(sanParsed.exportMeta.mode, 'sanitized');
  assert.ok(!san.includes('SECRET-CODE-XYZ') && !san.includes('777123') && !san.includes('costAtSale'), 'المنقّح سرّب سراً/تكلفة');
  assert.equal(sanParsed.products[0].purchasePrice, undefined);
});

await test('M05: أرشيف يدوي وتلقائي كاملان، والمنقّح وحده بلا أسرار/تكلفة', async () => {
  const arc = await import('../electron/backupArchive.cjs').catch(() => null);
  const archive = arc && (arc.default || arc);
  // backupArchive.cjs CommonJS — التحميل عبر require من نفس الشجرة
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const backupArchive = req(path.join(process.cwd(), 'electron', 'backupArchive.cjs'));
  void archive;
  const ctx = { dbMod: db, licenseMod: req(path.join(process.cwd(), 'electron', 'license.cjs')), userDataDir: userData, appVersion: '1.7.42', appInstallDir: '' };
  const manualPath = path.join(work, 'manual.agpbackup');
  const manual = await backupArchive.createBackupArchive(ctx, { destFilePath: manualPath, password: 'manual-pass-123', reason: 'manual_export' });
  assert.equal(manual.success, true, JSON.stringify(manual));
  assert.equal(manual.manifest.encrypted, true);
  assert.equal(manual.manifest.exportMode, 'full');
  const autoPath = path.join(work, 'auto.agpbackup');
  const auto = await backupArchive.createBackupArchive(ctx, { destFilePath: autoPath, password: 'auto-pass-123', isAuto: true, reason: 'auto_scheduled' });
  assert.equal(auto.success, true, JSON.stringify(auto));
  assert.equal(auto.manifest.exportMode, 'full');
  assert.equal(auto.manifest.includesSecrets, true);
  assert.equal(manual.manifest.includesSecrets, true);
  // فكّ الأرشيفين وافحص قاعدة كل واحد فعلياً: اليدوي فيه الكود والتكلفة، الداخلي بلا أسرار
  const { DatabaseSync } = await import('node:sqlite');
  async function stagedSecrets(file, password, tag) {
    const ext = await backupArchive.extractArchiveDatabaseForInspection(file, password, userData);
    assert.equal(ext.ok, true, JSON.stringify(ext));
    const tmp = path.join(work, tag + '.db');
    fs.copyFileSync(ext.dbPath, tmp); if (ext.cleanup) ext.cleanup();
    const sdb = new DatabaseSync(tmp, { readOnly: true });
    try {
      return {
        licenseCode: String(sdb.prepare('SELECT license_code AS v FROM license WHERE id=1').get()?.v || ''),
        profitPassword: String(sdb.prepare('SELECT profit_password AS v FROM settings WHERE id=1').get()?.v || ''),
        purchasePrice: sdb.prepare("SELECT purchase_price AS v FROM products WHERE id='p1'").get()?.v
      };
    } finally { sdb.close(); }
  }
  const manualSecrets = await stagedSecrets(manualPath, 'manual-pass-123', 'manual-staged');
  assert.equal(manualSecrets.licenseCode, 'AGRI2.SECRET-CODE-XYZ', 'النسخة الكاملة فقدت كود التفعيل');
  assert.equal(manualSecrets.purchasePrice, 100, 'النسخة الكاملة فقدت التكلفة');
  const autoSecrets = await stagedSecrets(autoPath, 'auto-pass-123', 'auto-staged');
  assert.equal(autoSecrets.licenseCode, 'AGRI2.SECRET-CODE-XYZ', 'التلقائية الكاملة فقدت الكود');
  assert.equal(autoSecrets.purchasePrice, 100, 'التلقائية فقدت التكلفة');
  const sanPath = path.join(work, 'sanitized.agpbackup');
  const san = await backupArchive.createBackupArchive(ctx, { destFilePath: sanPath, password: 'san-pass-123', reason: 'manual_export', mode: 'sanitized' });
  assert.equal(san.manifest.exportMode, 'sanitized');
  const sanSecrets = await stagedSecrets(sanPath, 'san-pass-123', 'san-staged');
  assert.equal(sanSecrets.licenseCode, '', 'المنقّحة تحمل الكود');
  assert.equal(sanSecrets.purchasePrice, null, 'المنقّحة تحمل التكلفة');
});

// ── D2 ────────────────────────────────────────────────────────────────
await test('D2: ختم معلق ⇒ إقرار بكلمة سر الأرباح + لقطة + تدقيق، ثم الحفظ يشتغل', async () => {
  assert.equal(typeof db.acknowledgePendingSeal, 'function', 'لا مسار إقرار في القاعدة');
  const setRes = db.setProfitPassword('', 'profit-pass-123');
  assert.equal(setRes.success, true, JSON.stringify(setRes));
  // محاكاة قطع الكهرباء في نافذة الختم: القاعدة اتكتبت والختم فضل قديماً
  const sealFile = path.join(path.dirname(db.getDbPath()), 'db-seal.json');
  const oldSeal = fs.readFileSync(sealFile, 'utf8');
  const preSave = db.saveAllData(payload());
  assert.equal(preSave.success, true, JSON.stringify(preSave));
  fs.writeFileSync(sealFile, oldSeal); // الختم القديم على قاعدة سليمة أحدث
  const blocked = db.saveAllData(payload());
  assert.equal(blocked.success, false, 'الحفظ اشتغل رغم الختم المعلق');
  assert.equal(blocked.pendingSeal, true, JSON.stringify(blocked));
  assert.equal(blocked.canAcknowledgeSeal, true);
  const loaded = db.loadAllData();
  assert.ok(loaded.externalModification, 'لا حالة تعديل/ختم معلق عند الفتح');
  assert.equal(loaded.externalModification.pendingSeal, true, JSON.stringify(loaded.externalModification));
  assert.equal(loaded.externalModification.canAcknowledgeSeal, true);
  const wrong = await db.acknowledgePendingSeal('wrong-pass-999');
  assert.equal(wrong.success, false, 'كلمة غلط فكّت الختم');
  assert.equal(db.saveAllData(payload()).success, false, 'الحفظ اشتغل بعد إقرار مرفوض');
  const ack = await db.acknowledgePendingSeal('profit-pass-123');
  assert.equal(ack.success, true, JSON.stringify(ack));
  assert.ok(ack.snapshotPath && fs.existsSync(ack.snapshotPath), 'لا لقطة احتياطية قبل الإقرار');
  const audit = live().prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='seal-acknowledge'").get();
  assert.equal(Number(audit.n), 1, 'لا سطر تدقيق للإقرار');
  const after = db.saveAllData(payload());
  assert.equal(after.success, true, 'الحفظ لسه مقفول بعد الإقرار: ' + (after.error || ''));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
