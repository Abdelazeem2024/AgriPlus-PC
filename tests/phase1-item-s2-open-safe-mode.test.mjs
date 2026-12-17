/**
 * س2 (الوضع الآمن): المحل فوق جدار الجهاز — البرنامج يفتح، ولا رقم يُعرض، والنسخة الاحتياطية تُؤخذ.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: الوضع الآمن ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s2safe-'));
try {
  const { db } = loadDbModule({ tag: 's2safe', work });
  db.saveAllData(basePayload(), { replaceAll: true });
  const conn = db.initDatabase();
  const ins = conn.prepare('INSERT INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 25; i++) {
    ins.run('si' + i, 'INV-S-' + i, 'c1', 'مزارع', JSON.stringify([{ productId: 'p1', name: 'بند', unit: 'عبوة', quantity: 1, price: 10, total: 10 }]), 10, 0, 10, '', '2026-05-05', '2026-05-05T09:00:00.000Z', '2026-05-05T09:00:00.000Z');
  }
  const totalCount = Number(conn.prepare('SELECT COUNT(*) AS n FROM invoices').get().n);

  await test('س2أ.1 الوضع الآمن يفتح والشاشات لا تُحمّل', () => {
    process.env.AGRI_OPEN_GUARD_FORCE = 'safe';
    const data = db.loadAllData();
    delete process.env.AGRI_OPEN_GUARD_FORCE;
    assert.ok(data.safeMode, 'لم يُفعّل الوضع الآمن');
    assert.equal(data.invoices.length, 0, 'الفواتير حُمّلت — يجب ألا تُحمّل');
    assert.equal(data.customers.length, 0);
    assert.equal(data.products.length, 0);
    assert.ok(String(data.safeMode.message).includes('نسخة احتياطية'), 'الرسالة لا تدل على النسخة');
    console.log('     الرسالة: ' + data.safeMode.message.slice(0, 90) + '…');
  });

  await test('س2أ.2 النسخة من الوضع الآمن سليمة وعدد فواتيرها يساوي COUNT', async () => {
    const { backupArchive, userData } = loadArchiveModule({ tag: 's2safe', work });
    const dest = path.join(work, 'out', 'safe-mode.agpbackup');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const made = await backupArchive.createBackupArchive(
      { dbMod: db, licenseMod: { getMachineId: () => 'safe' }, userDataDir: userData },
      { destFilePath: dest, reason: 'manual' });
    assert.equal(made.success, true, 'فشل إنشاء النسخة: ' + (made && made.error));
    const verified = await backupArchive.verifyBackupArchiveFile(
      { dbMod: db, licenseMod: { getMachineId: () => 'safe' }, userDataDir: userData }, dest);
    assert.equal(verified.ok, true, 'فحص النسخة فشل: ' + (verified && verified.error));
    const counts = verified.stats || {};
    const invoicesInBackup = Number(counts.invoices ?? (verified.manifest && verified.manifest.tableCounts && verified.manifest.tableCounts.invoices));
    console.log('     فواتير القاعدة ' + totalCount + ' | فواتير النسخة ' + invoicesInBackup);
    assert.equal(invoicesInBackup, totalCount, 'عدد الفواتير في النسخة لا يساوي القاعدة');
  });

  await test('س2أ.3 تحت الحد: لا وضع آمن ولا أرقام ناقصة', () => {
    const data = db.loadAllData();
    assert.equal(data.safeMode, undefined);
    assert.equal(data.invoices.length, totalCount, "عدد الفواتير: " + data.invoices.length + " والمتوقع " + totalCount);
  });

  await test('س2أ.4 الحالة الوسطى: سطر يظهر ولا يمنع شيئاً', () => {
    process.env.AGRI_OPEN_GUARD_FORCE = 'warn';
    const data = db.loadAllData();
    delete process.env.AGRI_OPEN_GUARD_FORCE;
    assert.equal(data.safeMode, undefined);
    assert.ok(data.openCapacityNotice, 'لا سطر تحذير');
    assert.ok(data.openCapacityNotice.message.includes('فاتورة'));
    assert.equal(data.invoices.length, totalCount);
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
