#!/usr/bin/env node
/**
 * جولة كاملة على نسخة كتبها البرنامج — في عمليتين منفصلتين.
 *
 * العملية الأولى تبني محلاً (20 عميلاً، 20 صنفاً، 500 فاتورة) وقاعدة أكبر من 512 ميجابايت،
 * تكتب النسخة، تغلق، وتخرج. العملية الثانية تبدأ من جديد: تقرأ own-archives.json، تتحقق من
 * البصمة، تسترجع النسخة، وتعدّ ما في القاعدة. هذا هو «استرجاع الغد»: لا شيء في ذاكرة العملية
 * الأولى يعيش في الثانية.
 *
 * التشغيل:  node tools/roundtrip-own-archive.mjs [مجلد العمل]
 * آخر سطر: RESULT: PASS أو RESULT: FAIL، ورمز الخروج 0 أو 1.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Module from 'node:module';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SqliteCompat } from '../tests/helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const SELF = fileURLToPath(import.meta.url);

function sha256File(p) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(p, 'r');
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

function loadTree(userData) {
  const electronStub = {
    app: {
      getPath: () => userData,
      getName: () => 'agri-plus',
      getVersion: () => '1.7.6',
      isPackaged: false,
      getAppPath: () => process.cwd()
    },
    ipcMain: { handle() {}, on() {}, once() {} },
    dialog: {}, BrowserWindow: function () {}, shell: {}
  };
  const originalLoad = Module._load;
  Module._load = function (request) {
    if (request === 'electron') return electronStub;
    if (request === 'better-sqlite3') return SqliteCompat;
    return originalLoad.apply(this, arguments);
  };
  try {
    const db = require(path.join(process.cwd(), 'electron', 'db.cjs'));
    const backupArchive = require(path.join(process.cwd(), 'electron', 'backupArchive.cjs'));
    return { db, backupArchive };
  } finally {
    Module._load = originalLoad;
  }
}

const T0 = Date.now();
const now = () => Date.now() - T0;
const peakMb = () => Math.round(process.resourceUsage().maxRSS / 1024);

/** محل بحجم واقعي: 20 عميلاً، 20 صنفاً، 500 فاتورة. */
function shopPayload() {
  const D = '2026-11-02T09:15:00.000Z';
  const customers = Array.from({ length: 20 }, (_, i) => ({
    id: `c${i + 1}`, name: `مزارع ${i + 1}`, phone: `0100000${String(i).padStart(4, '0')}`,
    address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D
  }));
  const products = Array.from({ length: 20 }, (_, i) => ({
    id: `p${i + 1}`, name: `مبيد ${i + 1}`, tradeName: '', activeIngredient: '', concentration: '',
    company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 1000,
    category: 'insecticide', notes: '', createdAt: D, updatedAt: D
  }));
  const invoices = Array.from({ length: 500 }, (_, i) => {
    const c = customers[i % customers.length];
    const p = products[i % products.length];
    return {
      id: `i${i + 1}`, number: `INV-261102-${String(i + 1).padStart(4, '0')}`,
      customerId: c.id, customerName: c.name,
      items: [{ productId: p.id, productName: p.name, quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
      subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-02', createdAt: D, updatedAt: D
    };
  });
  return {
    customers, representatives: [], products, invoices,
    collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [],
    stockMovements: [], inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل المبيدات', phone: '0100', address: 'القاهرة', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: D
  };
}

async function stageWrite(work) {
  const userData = path.join(work, 'userData');
  fs.mkdirSync(userData, { recursive: true });
  const { db, backupArchive } = loadTree(userData);

  let t = Date.now();
  db.saveAllData(shopPayload(), { replaceAll: true });
  const msSave = Date.now() - t;

  // قاعدة أكبر من 512 ميجابايت: هذا ما كان يفشل في القارئ قبل س2.
  const conn = db.initDatabase();
  t = Date.now();
  conn.exec('CREATE TABLE IF NOT EXISTS bulk (id INTEGER PRIMARY KEY, pad BLOB)');
  const ins = conn.prepare('INSERT INTO bulk (pad) VALUES (zeroblob(1048576))');
  conn.transaction(() => { for (let i = 0; i < 530; i++) ins.run(); })();
  conn.pragma('wal_checkpoint(TRUNCATE)');
  const msBulk = Date.now() - t;

  const livePath = path.join(userData, 'data', 'agri-plus.db');
  const liveMb = fs.statSync(livePath).size / 1048576;

  const archivePath = path.join(work, 'shop-backup.agpbackup');
  t = Date.now();
  const made = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'roundtrip' }, userDataDir: userData },
    { destFilePath: archivePath, reason: 'manual' }
  );
  const msCreate = Date.now() - t;
  if (!made.success) throw new Error('فشل إنشاء النسخة: ' + (made && made.error));

  const ledgerPath = path.join(userData, 'own-archives.json');
  if (!fs.existsSync(ledgerPath)) throw new Error('لم يُكتب سجلّ الأرشيفات: ' + ledgerPath);
  const bytes = fs.statSync(archivePath).size;
  const sha = sha256File(archivePath);

  // إغلاق كل شيء: العملية التالية لا ترث شيئاً.
  try { db.closeDatabase?.(); } catch { /* ignore */ }

  console.log(JSON.stringify({
    stage: 'write', archivePath, ledgerPath, bytes, sha256: sha,
    liveMb: Number(liveMb.toFixed(1)), msSave, msBulk, msCreate, peakMb: peakMb(), ms: now()
  }));
}

async function stageRead(work) {
  const userData = path.join(work, 'userData');
  const archivePath = path.join(work, 'shop-backup.agpbackup');
  const { db, backupArchive } = loadTree(userData);

  let t = Date.now();
  const ledger = JSON.parse(fs.readFileSync(path.join(userData, 'own-archives.json'), 'utf8'));
  const items = Array.isArray(ledger) ? ledger : (ledger.items || ledger.archives || []);
  const rec = items.find(it => path.resolve(String(it.path || '')) === path.resolve(archivePath));
  const msLedger = Date.now() - t;
  if (!rec) throw new Error('سجلّ الأرشيفات لا يعرف هذا الملف');

  t = Date.now();
  const sha = sha256File(archivePath);
  const msSha = Date.now() - t;
  const matches = sha === rec.sha256 && fs.statSync(archivePath).size === rec.size;

  t = Date.now();
  const restored = await backupArchive.restoreBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'roundtrip' }, userDataDir: userData },
    { filePath: archivePath, backupBeforeRestore: false }
  );
  const msRestore = Date.now() - t;
  if (!restored.success) throw new Error('فشلت الاستعادة: ' + (restored && restored.error));

  t = Date.now();
  const conn = db.initDatabase();
  const counts = {
    invoices: conn.prepare('SELECT COUNT(*) AS n FROM invoices').get().n,
    customers: conn.prepare('SELECT COUNT(*) AS n FROM customers').get().n,
    products: conn.prepare('SELECT COUNT(*) AS n FROM products').get().n
  };
  const msCount = Date.now() - t;
  try { db.closeDatabase?.(); } catch { /* ignore */ }

  console.log(JSON.stringify({
    stage: 'read', ledgerRecord: { path: rec.path, size: rec.size, sha256: rec.sha256 },
    sha256Now: sha, recordMatchesFile: matches, counts,
    msLedger, msSha, msRestore, msCount, peakMb: peakMb(), ms: now()
  }));
}

function runStage(stage, work) {
  const args = [SELF, '--stage', stage, work];
  const r = spawnSync(process.execPath, args, { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const line = String(r.stdout || '').trim().split('\n').filter(l => l.startsWith('{')).pop();
  if (r.status !== 0 || !line) {
    console.error(`[${stage}] exit ${r.status}\n${r.stdout || ''}\n${r.stderr || ''}`);
    return null;
  }
  return JSON.parse(line);
}

if (process.argv[2] === '--stage') {
  const s = process.argv[3];
  const work = process.argv[4];
  if (!work) { console.error('missing work dir'); process.exit(2); }
  if (s === 'write') await stageWrite(work);
  else if (s === 'read') await stageRead(work);
  else { console.error('unknown stage: ' + s); process.exit(2); }
} else {
  const work = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'agri-roundtrip-'));
  fs.mkdirSync(work, { recursive: true });
  console.log('work: ' + work);
  const w = runStage('write', work);
  if (!w) { console.log('RESULT: FAIL (عملية الكتابة لم تُكمل)'); process.exit(1); }
  console.log(`  كتبت العملية الأولى: ${(w.bytes / 1048576).toFixed(1)} ميجابايت على القرص، قاعدة حية ${w.liveMb} ميجابايت، ` +
    `إنشاء ${w.msCreate} مللي، ذروة ${w.peakMb} ميجابايت، عمر العملية ${w.ms} مللي`);
  const r = runStage('read', work);
  if (!r) { console.log('RESULT: FAIL (العملية الثانية لم تُكمل)'); process.exit(1); }
  console.log(`  العملية الثانية: قراءة السجل ${r.msLedger} مللي، بصمة ${r.msSha} مللي، استعادة ${r.msRestore} مللي، ` +
    `عدّ ${r.msCount} مللي، ذروة ${r.peakMb} ميجابايت، عمر العملية ${r.ms} مللي`);
  console.log(`  السجل يطابق الملف: ${r.recordMatchesFile ? 'نعم' : 'لا'} — الفواتير ${r.counts.invoices}، العملاء ${r.counts.customers}، الأصناف ${r.counts.products}`);
  const ok = r.recordMatchesFile && r.counts.invoices === 500 && r.counts.customers === 20 && r.counts.products === 20;
  console.log(ok ? 'RESULT: PASS (كتبت عملية، واسترجعت عملية أخرى، والأعداد كما هي)'
                 : 'RESULT: FAIL (الجولة لم تُكمل شرطها)');
  process.exit(ok ? 0 : 1);
}
