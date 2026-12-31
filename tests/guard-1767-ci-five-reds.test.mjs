/**
 * 1.7.67 — حارس انحدار فئات حمراء CI الخمسة في 1.7.66 (771 أخضر / 5 أحمر):
 *  ١) حارس افترض بيئة الريبو الخام (pubkey فارغ) بينما CI يحقن قبل الحراس.
 *  ٢) تعميم PDF16 (بنود فارغة = مجهول) على مرتجع [] كسر حكم القارئ الموقَّع.
 *  ٣) توقع استعادة JSON بأعداد الملف قبل الترميم رفض ترميمًا شرعيًا معلنًا.
 * كل فئة هنا بمثال عملي برقم، لا بفحص نص وحده.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// ── ٢) المحاسبة: التمييز بنوع المستند وشكل البنود ──
const bundle = path.join(os.tmpdir(), `g1767-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' }
});
const A = await import(bundle);
process.on('exit', () => { try { fs.unlinkSync(bundle); } catch { /* ignore */ } });

const ret = (o) => ({ id: 'r1', invoiceId: '', customerId: 'c1', customerName: 'مزارع', total: 450, refundAmount: 0, date: '2026-12-09', notes: '', createdAt: '2026-12-09', ...o });

await test('فاتورة [] بإجمالي 1000 ⇒ مجهولة، ومرتجع بنوده null بإجمالي 500 ⇒ مجهول (PDF16)', () => {
  const inv = { id: 'i9', number: 'P16-9', customerId: 'c1', customerName: 'عميل', date: '2026-01-10', items: [], subtotal: 1000, discount: 0, total: 1000 };
  const r = { id: 'r9', number: 'P16-R9', customerId: 'c1', customerName: 'عميل', date: '2026-01-11', items: null, total: 500 };
  const sum = A.getProfitSummary([inv], [r], [], 0);
  assert.equal(sum.unknownCostSales, 1000);
  assert.equal(sum.unknownCostReturns, 500);
  assert.equal(sum.knownNetProfit, 0, 'ربح وهمي: ' + sum.knownNetProfit);
  assert.equal(A.documentItemsMissingUnknown(inv), true);
  assert.equal(A.documentItemsMissingUnknown(r, 'return'), true);
});

await test('مرتجع [] صريحة: صفر/غياب حقل بلا وسم = معروف 0، ووسم/NULL = مجهول (§٢٠/tip30)', () => {
  assert.deepEqual(
    (({ cost, unknown }) => ({ cost, unknown }))(A.getReturnCost(ret({ items: [], totalCost: 0 }), [])),
    { cost: 0, unknown: false });
  const missing = ret({ items: [] }); delete missing.totalCost;
  assert.equal(A.getReturnCost(missing, []).unknown, false, 'غياب الحقل قلب الحكم');
  assert.equal(A.getReturnCost(ret({ items: [], totalCost: 0, costUnknown: true }), []).unknown, true);
  assert.equal(A.getReturnCost(ret({ items: [], totalCost: null }), []).unknown, true);
  assert.equal(A.getReturnCost(ret({ items: [], totalCost: 300 }), []).cost, 300);
  assert.equal(A.documentItemsMissingUnknown(ret({ items: [], totalCost: 0 }), 'return'), false);
});

await test('قائمة المستبعدين تعدّ مرتجع [] الموسوم ولا تعدّ المعروف صفرًا', () => {
  const flagged = A.getUnknownCostSaleLines([], [ret({ items: [], totalCost: 0, costUnknown: true })], []);
  assert.equal(flagged.count, 1); assert.equal(flagged.value, 450);
  const known = A.getUnknownCostSaleLines([], [ret({ items: [], totalCost: 0 })], []);
  assert.equal(known.count, 0); assert.equal(known.value, 0);
});

// ── ١) حقن مفتاح التحديث: بيئة CI المضبوطة شرعية، والقمامة مرفوضة ──
await test('حقن AGRI_UPDATE_PUBKEY_HEX ينتج PEM غير فارغ يطابق trust.cjs، والحارس لا يفترض الفراغ', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g1767-key-'));
  try {
    fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'electron/updates'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'scripts/inject-update-pubkey.cjs'), path.join(tmp, 'scripts/inject-update-pubkey.cjs'));
    fs.copyFileSync(path.join(ROOT, 'electron/license.cjs'), path.join(tmp, 'electron/license.cjs'));
    fs.writeFileSync(path.join(tmp, 'electron/updates/trust.cjs'), "'use strict';\n// Public Ed25519 key for Agri Plus updates; this is not a license key.\nmodule.exports = null;\n");
    fs.writeFileSync(path.join(tmp, 'electron/update-pubkey.txt'), '');
    const { publicKey } = crypto.generateKeyPairSync('ed25519');
    const der = publicKey.export({ type: 'spki', format: 'der' });
    const hex = der.subarray(der.length - 32).toString('hex');
    execFileSync('node', ['scripts/inject-update-pubkey.cjs'], {
      cwd: tmp, env: { ...process.env, AGRI_UPDATE_PUBKEY_HEX: hex }, stdio: 'pipe'
    });
    const pub = fs.readFileSync(path.join(tmp, 'electron/update-pubkey.txt'), 'utf8');
    assert.ok(pub.length > 0 && pub.includes('BEGIN PUBLIC KEY'), 'الملف المحقون فارغ/مش PEM');
    const trust = fs.readFileSync(path.join(tmp, 'electron/updates/trust.cjs'), 'utf8');
    assert.ok(trust.includes(JSON.stringify(pub)), 'trust.cjs لا يطابق الملف المحقون');
    // الحارس نفسه لازم يقبل البيئتين ويرفض عدم التطابق — لا افتراض فراغ
    const guard = fs.readFileSync(path.join(ROOT, 'tests/guard-xlsx33-1763.test.mjs'), 'utf8');
    assert.ok(!guard.includes("update-pubkey.txt')).size === 0"), 'الحارس رجع يفترض ملفًا فارغًا');
    assert.ok(guard.includes('does not match injected trust.cjs'), 'الحارس بلا فحص تطابق');
    // فئة كاملة (بوابة 1.7.68: 809 أخضر/١ أحمر): أي حارس جديد يفترض
    // فراغ المفتاح المحقون أو trust=null بلا شرط يسقط CI الشرعي وحده.
    // المسح على كل الحراس، لا الحارس الذي سقط فقط.
    const emptyAssumptions = [
      /update-pubkey\.txt['"]\)[^\n]*\.(size|length)\s*===\s*0/,
      /update-pubkey\.txt['"][^\n]*trim\(\)[^\n]*,\s*''/,
      /update-pubkey\.txt['"][^\n]*trim\(\)\s*===\s*''/,
    ];
    for (const name of fs.readdirSync(path.join(ROOT, 'tests'))) {
      if (!/\.(mjs|cjs)$/.test(name) || name === 'guard-1767-ci-five-reds.test.mjs') continue;
      const body = fs.readFileSync(path.join(ROOT, 'tests', name), 'utf8');
      for (const pat of emptyAssumptions) {
        assert.ok(!pat.test(body), `حارس يفترض فراغ مفتاح CI المحقون: ${name} ~ ${pat}`);
      }
      // trust=null مؤكدًا بلا نفي في نفس السطر = افتراض فراغ (النفي ضابط سلبي شرعي)
      for (const line of body.split('\n')) {
        if (/includes\(["']module\.exports = null["']\)/.test(line) && !line.includes('!')) {
          assert.fail(`حارس يفترض trust=null بلا شرط: ${name}: ${line.trim()}`);
        }
      }
    }
    // وترتيب CI هو سبب الفئة: الحقن قبل الحراس، فيُحرس الترتيب نفسه
    const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/build-windows.yml'), 'utf8');
    assert.ok(wf.indexOf('inject-update-pubkey') < wf.indexOf('verify:guards'), 'ترتيب الحقن/الحراس اتغيّر بلا مراجعة');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// ── ٣) استعادة JSON ترمّم طبقة ودفعة: تنجح وتُعلن، لا تُرفض بعدد الملف ──
await test('استعادة JSON: طبقة مبنية من استلام + دفعة مرحّلة من «مسدد» قديم = نجاح معلن', async () => {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'g1767-restore-'));
  const UD = path.join(TMP, 'ud'); fs.mkdirSync(UD, { recursive: true });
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
    if (r === 'electron') return { app: { getPath: () => UD, getVersion: () => '1.7.67', isPackaged: true } };
    if (r === 'better-sqlite3') return Compat;
    return origLoad.call(this, r, p, m);
  };
  try {
    const require = createRequire(import.meta.url);
    for (const k of Object.keys(require.cache)) if (k.includes('/electron/')) delete require.cache[k];
    const dbMod = require(path.join(ROOT, 'electron/db.cjs'));
    const licenseMod = require(path.join(ROOT, 'electron/license.cjs'));
    const arch = require(path.join(ROOT, 'electron/backupArchive.cjs'));
    const ctx = { dbMod, licenseMod, userDataDir: UD, appVersion: '1.7.67', appInstallDir: path.join(TMP, 'app') };
    const D = '2026-12-09';
    const payload = {
      customers: [], representatives: [{ id: 'rep1', name: 'مندوب', company: 'شركة', phone: '', openingBalance: 0, createdAt: D, updatedAt: D }],
      products: [{ id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200, currentStock: 10, createdAt: D, updatedAt: D }],
      invoices: [], collections: [], returns: [], customerSettlements: [], expenses: [],
      stockReceipts: [{ id: 's1', number: 'SR-1', date: D, representativeId: 'rep1', representativeName: 'مندوب', paidAmount: 500, items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 150, total: 1500 }], totalValue: 1500, createdAt: D, updatedAt: D }],
      representativeReturns: [], payments: [], stockMovements: [], inventoryLayers: [], auditLogs: [],
      openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
      license: { activated: false, type: 'trial' }, trialStart: D
    };
    const f = path.join(TMP, 'u.json');
    fs.writeFileSync(f, JSON.stringify(payload));
    const res = await arch.restoreBackupArchive(ctx, { filePath: f, backupBeforeRestore: false });
    assert.equal(res.success, true, String(res.error || ''));
    const data = dbMod.loadAllData();
    assert.equal((data.inventoryLayers || []).length, 1, 'الطبقة المبنية مش في الحية');
    assert.equal((data.payments || []).length, 1, 'الدفعة المرحّلة مش في الحية');
    assert.equal(Number(data.payments[0].amount), 500);
    const w = (res.warnings || []).join(' | ');
    assert.match(w, /طبقة/, 'بناء الطبقة غير معلن');
    assert.match(w, /دفعات|دفعة/, 'ترحيل الدفعة غير معلن');
    try { dbMod.closeDb(); } catch { /* ignore */ }
  } finally {
    Module._load = origLoad;
    fs.rmSync(TMP, { recursive: true, force: true });
  }
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
