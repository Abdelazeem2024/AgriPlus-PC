/**
 * R-084: يقيس كودًا حقيقيًا (electron/db.cjs + electron/license.cjs) لا نموذجًا داخل الاختبار.
 * Run: node tests/accounting-test.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const license = require('../electron/license.cjs');
// وحدة المحاسبة الحقيقية src/lib/accounting (AGP-052): تُبنى بـesbuild وتُقاس، لا تُعاد كتابتها هنا.
const esbuild = require('esbuild');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const accOut = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agri-acc-')), 'accounting.cjs');
esbuild.buildSync({ entryPoints: [path.resolve('src/lib/accounting.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: accOut, logLevel: 'silent' });
const accounting = require(accOut);
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; globalThis.__agriCheck?.(1); }
  catch (e) { console.log('  ✗', name, '-', e.message); failed++; }
};

const { db } = loadDbModule({ tag: 'accounting-real' });
db.initDatabase();

test('حفظ حقيقي ثم تحميل يرجّع نفس الفاتورة والتحصيل', () => {
  const res = db.saveAllData(basePayload(), { internal: true });
  assert.equal(res.success, true, JSON.stringify(res));
  const loaded = db.loadAllData();
  assert.equal(loaded.invoices.length, 1);
  assert.equal(Number(loaded.invoices[0].total), 300);
  assert.equal(loaded.collections.length, 1);
  assert.equal(Number(loaded.collections[0].amount), 100);
  assert.equal(loaded.invoices[0].items[0].costAtSale, 100);
});

test('رصيد العميل من البيانات المحمّلة: فاتورة 300 - تحصيل 100 = 200', () => {
  const loaded = db.loadAllData();
  const inv = loaded.invoices.reduce((s, i) => s + Number(i.total || 0), 0);
  const col = loaded.collections.reduce((s, c) => s + Number(c.amount || 0), 0);
  assert.equal(inv - col, 200);
});

test('رقم المراجعة يزيد مع كل حفظ حقيقي', () => {
  const a = db.saveAllData(basePayload(), { internal: true });
  const b = db.saveAllData(basePayload(), { internal: true });
  assert.ok(b.writeRevision > a.writeRevision, `${a.writeRevision} -> ${b.writeRevision}`);
  assert.equal(db.loadAllData().__loadRevision, b.writeRevision);
});

test('ترخيص حقيقي: PERM/YEAR/DAYS7 مقبولة وغير الموقّع مرفوض', () => {
  const mid = 'TEST-MACHINE-1';
  for (const type of ['PERM', 'YEAR', 'DAYS7']) {
    const r = license.evaluatePayload(
      { productId: license.PRODUCT_ID, machineId: mid, type, issuedAt: new Date().toISOString() }, mid, true);
    assert.equal(r.valid, true, type + ' ' + JSON.stringify(r));
  }
  assert.equal(license.evaluatePayload(
    { productId: license.PRODUCT_ID, machineId: mid, type: 'PERM' }, mid, false).valid, false);
});

test('مصروف محفوظ يرجع بنفس القيمة', () => {
  const p = basePayload({ expenses: [{ id: 'e1', date: '2026-11-02', category: 'إيجار', amount: 50, notes: '', createdAt: '2026-11-02T09:15:00.000Z' }] });
  assert.equal(db.saveAllData(p, { internal: true }).success, true);
  const loaded = db.loadAllData();
  assert.equal((loaded.expenses || []).length, 1);
  assert.equal(Number(loaded.expenses[0].amount), 50);
  // صافي الربح من النواة: مبيعات 300 - تكلفة 200 - مصروفات 50 = 50
  const summary = accounting.getProfitSummary(loaded.invoices, loaded.returns, loaded.products, 50);
  assert.equal(summary.netProfitAfterExpenses ?? summary.netProfit, 50, JSON.stringify(summary));
});

test('حذف تحصيل يرجّع رصيد العميل لـ300', () => {
  const p = basePayload({ collections: [] });
  assert.equal(db.saveAllData(p, { internal: true, replaceAll: true }).success, true);
  const loaded = db.loadAllData();
  assert.equal(loaded.collections.length, 0);
  assert.equal(Number(loaded.invoices[0].total), 300);
});

test('تعديل إجمالي فاتورة ينعكس في التحميل', () => {
  const p = basePayload();
  p.invoices[0].items[0].quantity = 3; p.invoices[0].items[0].total = 450;
  p.invoices[0].subtotal = 450; p.invoices[0].total = 450;
  assert.equal(db.saveAllData(p, { internal: true }).success, true);
  assert.equal(Number(db.loadAllData().invoices[0].total), 450);
});

test('مخزون المنتج وطبقاته يرجعان كما حُفظا', () => {
  assert.equal(db.saveAllData(basePayload(), { internal: true }).success, true);
  const loaded = db.loadAllData();
  assert.equal(Number(loaded.products[0].currentStock), 10);
  assert.equal(loaded.inventoryLayers.length, 1);
  assert.equal(Number(loaded.inventoryLayers[0].unitCost), 100);
});

test('حركة مخزون البيع محفوظة بمرجع الفاتورة', () => {
  const loaded = db.loadAllData();
  assert.equal(loaded.stockMovements.length, 1);
  assert.equal(loaded.stockMovements[0].reference, 'INV-261102-0001');
});

test('سجل التدقيق يرجع مع البيانات', () => {
  const loaded = db.loadAllData();
  assert.ok(loaded.auditLogs.some((a) => a.entityId === 'i1'));
});

test('ترخيص لجهاز آخر مرفوض ونوع غير معروف مرفوض', () => {
  const mid = 'TEST-MACHINE-1';
  assert.equal(license.evaluatePayload(
    { productId: license.PRODUCT_ID, machineId: 'OTHER', type: 'PERM' }, mid, true).valid, false);
  assert.equal(license.evaluatePayload(
    { productId: license.PRODUCT_ID, machineId: mid, type: 'BOGUS' }, mid, true).valid, false);
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
