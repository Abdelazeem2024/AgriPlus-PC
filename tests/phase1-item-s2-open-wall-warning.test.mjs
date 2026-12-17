/** س2: تحذير جدار الفتح قبل الاستعادة — تأكيد صريح من المحل، لا رفض ولا استعادة صامتة. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log('\n=== س2: تحذير جدار الفتح قبل الاستعادة ===\n');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-openwall-'));
try {
  const src = loadArchiveModule({ tag: 'owsrc', work: path.join(work, 'src') });
  const invoices = [];
  for (let i = 0; i < 5; i++) {
    invoices.push({
      id: 'i' + i, number: 'INV-' + i, customerId: 'c1', customerName: 'مزارع',
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }],
      subtotal: 150, discount: 0, total: 150, notes: '', date: '2026-11-02',
      createdAt: '2026-11-02T09:15:00.000Z', updatedAt: '2026-11-02T09:15:00.000Z'
    });
  }
  src.db.saveAllData(basePayload({ invoices, stockMovements: [] }), { replaceAll: true });
  const dest = path.join(work, 'a.agpbackup');
  const made = await src.backupArchive.createBackupArchive({ dbMod: src.db, licenseMod: { getMachineId: () => 'ow' }, userDataDir: src.userData }, { destFilePath: dest, password: '', reason: 'manual' });
  assert.equal(made.success, true, made && made.error);

  const tgt = loadArchiveModule({ tag: 'owtgt', work: path.join(work, 'tgt') });
  // إعادة ضبط تحضيرية، ليست اختبار حذف: الهدف يُفرَّغ عمداً قبل اختبار التحذير.
  tgt.db.saveAllData(basePayload(), { replaceAll: true, fullRestore: true });
  const ctx = { dbMod: tgt.db, licenseMod: { getMachineId: () => 'ow' }, userDataDir: tgt.userData };

  await test('س2ج.1 نسخة أكبر من جدار الجهاز: تحذير قبل البدء، والبيانات لا تُمس', async () => {
    process.env.AGRI_OPEN_WALL_OVERRIDE = '3';
    try {
      const res = await tgt.backupArchive.restoreBackupArchive(ctx, { filePath: dest, password: '', backupBeforeRestore: true });
      assert.equal(res.success, false, 'الاستعادة مضت بلا تحذير');
      assert.equal(res.needsOpenWallConfirmation, true, 'التحذير لم يُطلب');
      assert.match(String(res.error), /مش هتفتح|هتترجع كاملة/, 'الرسالة: ' + res.error);
      assert.equal(res.openWall.count, 5);
      assert.equal(res.openWall.wall, 3);
      assert.equal(Number(tgt.db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n), 1, 'البيانات اتغيّرت رغم التحذير');
    } finally { delete process.env.AGRI_OPEN_WALL_OVERRIDE; }
  });

  await test('س2ج.2 بعد تأكيد المحل الاستعادة تتم والصفوف صحيحة', async () => {
    process.env.AGRI_OPEN_WALL_OVERRIDE = '3';
    let res;
    try {
      res = await tgt.backupArchive.restoreBackupArchive(ctx, { filePath: dest, password: '', backupBeforeRestore: true, openWallConfirmed: true });
    } finally { delete process.env.AGRI_OPEN_WALL_OVERRIDE; }
    assert.equal(res.success, true, res && res.error);
    assert.equal(Number(tgt.db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n), 5);
  });

  await test('س2ج.3 نسخة تحت الجدار: لا تحذير ولا سؤال', async () => {
    const res = await tgt.backupArchive.restoreBackupArchive(ctx, { filePath: dest, password: '', backupBeforeRestore: true });
    assert.equal(res.success, true, res && res.error);
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
