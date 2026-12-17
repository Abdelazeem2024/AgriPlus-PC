/**
 * tip25 — الاستعادة الصامتة للإيصالات غير المسندة.
 *
 * المدقّق: نسخة فيها استلام بلا مندوب تُستعاد وتُقال «تمت بنجاح» وحدها. الكمية والتكلفة تدخل
 * المخزون، والقيمة لا تدخل رصيد أي مندوب ولا كشفه — والمحل ما يعرفش.
 *
 * المقيس هنا سطحان:
 *  (1) الخلفية ترجّع التحذير فعلاً في نتيجة الاستعادة (ملف JSON وملف .agpbackup).
 *  (2) نص النجاح الذي تقرأه الشاشة يحمل التحذير — الدالة التي تبني النص هي نفسها التي تستدعيها
 *      الشاشة (فحص ربط في المصدر)، والضابط: نسخة بلا إيصالات مسندة → لا كتلة تحذير.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'unassigned-'));
const UD = path.join(TMP, 'ud');
fs.mkdirSync(UD, { recursive: true });

class Compat {
  constructor(f, o = {}) { this._db = new DatabaseSync(f, { readOnly: !!o.readonly }); }
  exec(s) { return this._db.exec(s); }
  pragma(s, o = {}) { const r = this._db.prepare(`PRAGMA ${s}`).all(); return o.simple ? (r.length ? Object.values(r[0])[0] : undefined) : r; }
  prepare(s) {
    const st = this._db.prepare(s.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, ':$1'));
    const w = (a) => (a.length === 1 && a[0] && typeof a[0] === 'object' && !Array.isArray(a[0]) && !(a[0] instanceof Uint8Array))
      ? [Object.fromEntries(Object.entries(a[0]).map(([k, v]) => [k, v === undefined ? null : v]))]
      : a.map((x) => (x === undefined ? null : x));
    return { run: (...a) => st.run(...w(a)), get: (...a) => st.get(...w(a)), all: (...a) => st.all(...w(a)) };
  }
  transaction(fn) {
    return (...a) => { this._db.exec('BEGIN IMMEDIATE'); try { const r = fn(...a); this._db.exec('COMMIT'); return r; } catch (e) { try { this._db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; } };
  }
  async backup(d) { return nodeSqliteBackup(this._db, d); }
  close() { this._db.close(); }
}

const origLoad = Module._load;
Module._load = function (r, p, m) {
  if (r === 'electron') return { app: { getPath: () => UD, getVersion: () => '1.7.6', isPackaged: true } };
  if (r === 'better-sqlite3') return Compat;
  return origLoad.call(this, r, p, m);
};
const require = createRequire(import.meta.url);
const dbMod = require(path.join(ROOT, 'electron/db.cjs'));
const licenseMod = require(path.join(ROOT, 'electron/license.cjs'));
const arch = require(path.join(ROOT, 'electron/backupArchive.cjs'));
const ctx = { dbMod, licenseMod, userDataDir: UD, appVersion: '1.7.6', appInstallDir: path.join(TMP, 'app') };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const D = '2026-12-09';
function payload(representativeId) {
  return {
    customers: [], representatives: [],
    products: [{ id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200, currentStock: 10, createdAt: D, updatedAt: D }],
    invoices: [], collections: [], returns: [],
    stockReceipts: [{ id: 's1', number: 'SR-1', date: D, representativeId, items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 150, total: 1500 }], totalValue: 1500, createdAt: D, updatedAt: D }],
    representativeReturns: [], payments: [], stockMovements: [], inventoryLayers: [], auditLogs: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial' }, trialStart: D
  };
}

// ── 1. الخلفية: JSON فيه استلام بلا مندوب → التحذير موجود في نتيجة الاستعادة ──
await test('JSON restore returns the unassigned-receipt warning (count and value named)', async () => {
  const f = path.join(TMP, 'u.json');
  fs.writeFileSync(f, JSON.stringify(payload('')));
  const res = await arch.restoreBackupArchive(ctx, { filePath: f, backupBeforeRestore: false });
  assert.equal(res.success, true, String(res.error || ''));
  const w = (res.warnings || []).join(' | ');
  console.log('      تحذير الخلفية:', w);
  assert.match(w, /استلام/, 'تسمّي الاستلام');
  assert.match(w, /1500\.00/, 'تسمّي القيمة');
  assert.match(w, /بلا مندوب/, 'تقول إنه بلا مندوب');
});

// ── 2. نفس الحاجة في مسار الأرشيف الكامل ──
await test('archive restore returns the same warning, and so does the preview before it', async () => {
  const zip = path.join(TMP, 'b.agpbackup');
  const c = await arch.createBackupArchive(ctx, { destFilePath: zip });
  assert.equal(c.success, true, String(c.error || ''));
  const insp = await arch.inspectBackupArchive(ctx, zip);
  assert.match((insp.warnings || []).join(' | '), /بلا مندوب/, 'الفحص المسبق يقولها قبل الضغط');
  const res = await arch.restoreBackupArchive(ctx, { filePath: zip, backupBeforeRestore: false });
  assert.equal(res.success, true, String(res.error || ''));
  assert.match((res.warnings || []).join(' | '), /بلا مندوب/, 'وبعد الاستعادة كذلك');
});

// ── 3. نص النجاح اللي تقرأه الشاشة ──
const bundlePath = path.join(ROOT, `.unassigned-bundle-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/lib/restoreDisclosure.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundlePath, logLevel: 'silent'
});
const disclosure = await import(bundlePath + `?t=${Date.now()}`);

await test('the success text carries the warning; control: a clean restore adds no warning block', () => {
  const warned = disclosure.restoreWarningsNotice([
    '1 استلام بإجمالي 1500.00 بلا مندوب مربوط: الكمية والتكلفة في المخزون، والقيمة مش داخلة رصيد أي مندوب ولا كشفه.'
  ]);
  console.log('      كتلة التحذير:', JSON.stringify(warned));
  assert.match(warned, /بلا مندوب/);
  assert.match(warned, /1500\.00/);
  assert.equal(disclosure.restoreWarningsNotice([]), '', 'بلا تحذيرات → بلا كتلة');
  assert.equal(disclosure.restoreWarningsNotice(null), '');
  assert.equal(disclosure.restoreWarningsNotice(['', '   ']), '');
});

await test('the screen calls that builder for both the restore result and the JSON import result', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'), 'utf8');
  assert.match(src, /restoreWarningsNotice\(res\.warnings\)/, 'نتيجة الاستعادة تُعرض');
  assert.match(src, /restoreWarningsNotice\(result\.warnings\)/, 'ونتيجة استيراد JSON كذلك');
  // تعديل مصرَّح (١١ ديسمبر): قرار المالك إن حوار الاستعادة يبقى **قصير** والتحذيرات تظهر
  // **على الشاشة** مرقّمة. الشرط القديم («الكتلة تدخل نص النجاح») بقى عكس القرار. الشرط الجديد
  // بيحرس نفس المعنى — مفيش تحذير بيضيع — على السطح الجديد: اللوحة موجودة ومتصلة بنفس الباني.
  assert.match(src, /warnings: restoreWarningLines\(restoreWarningsNotice\(res\.warnings\)\)/, 'التحذيرات مش موصولة بلوحة الشاشة');
  assert.match(src, /data-restore-outcome="1"/, 'لوحة نتيجة الاستعادة مش موجودة');
  assert.ok(!/warningsNotice \? `\$\{warningsNotice\}/.test(src), 'التحذيرات رجعت تتكدّس في حوار النجاح');
});

fs.rmSync(bundlePath, { force: true });
try { dbMod.closeDb(); } catch { /* ignore */ }
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
