/**
 * محقق مستقل 1.7.54 (زاوية مختلفة): حفظ تفاضلي ذري، استيراد متدفق
 * مقطوع/معبث به يرتد كاملًا بلا فقد فاتورة، تجميع SQL = حساب مباشر (M47).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
};
console.log('\n=== محقق 1.7.54 المستقل ===\n');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-verifier1754-'));
const { db } = loadDbModule({ tag: 'verifier1754', work: path.join(ROOT, 'a') });
assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
const conn = () => db.initDatabase();
const cnt = (tb) => conn().prepare(`SELECT COUNT(*) n FROM ${tb}`).get().n;
const sumInv = () => conn().prepare('SELECT COALESCE(SUM(total),0) s FROM invoices').get().s;

test('تفاضلي: إضافة/تعديل يحفظ غير الملموس حرفيًا', () => {
  const res = db.saveDeltaData({ __delta: { tables: {
    invoices: { upsert: [{ id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100 }], subtotal: 1500, discount: 0, total: 1500, notes: '', date: '2026-11-03', createdAt: '2026-11-03T00:00:00Z', updatedAt: '2026-11-03T00:00:00Z' }] },
    expenses: { upsert: [{ id: 'e1', title: 'نقل', amount: 50, date: '2026-11-03', category: 'transport', notes: '', createdAt: '2026-11-03T00:00:00Z' }] }
  }, settings: { name: 'محل المبيدات', phone: '0100', address: 'القاهرة', logo: '', currency: 'ج.م', profitPassword: '' } } });
  assert.equal(res.success, true, JSON.stringify(res));
  assert.equal(cnt('invoices'), 2); assert.equal(sumInv(), 1800); assert.equal(cnt('collections'), 1);
});

test('تفاضلي: حذف عميل مرجعي يرفض الحفظ كله ذريًا', () => {
  const res = db.saveDeltaData({ __delta: { tables: {
    customers: { deleteIds: ['c1'] },
    expenses: { upsert: [{ id: 'e2', title: 'x', amount: 9, date: '2026-11-03', category: 'other', notes: '', createdAt: '2026-11-03T00:00:00Z' }] }
  }, settings: {} } });
  assert.equal(res.success, false);
  assert.equal(cnt('customers'), 1);
  assert.equal(conn().prepare("SELECT COUNT(*) n FROM expenses WHERE id='e2'").get().n, 0);
});

test('تفاضلي: حذف صنف داخل items_json فقط يُرفض، وحذف مصروف حر ينجح', () => {
  assert.equal(db.saveDeltaData({ __delta: { tables: { products: { deleteIds: ['p1'] } }, settings: {} } }).success, false);
  assert.equal(cnt('products'), 1);
  assert.equal(db.saveDeltaData({ __delta: { tables: { expenses: { deleteIds: ['e1'] } }, settings: {} } }).success, true);
  assert.equal(cnt('expenses'), 0);
});

test('M47: تجميع SQL يساوي الحساب المباشر بالقرش', () => {
  const rows = conn().prepare('SELECT total FROM invoices').all();
  assert.equal(rows.reduce((a, x) => a + x.total, 0), sumInv());
});

const out = path.join(ROOT, 'full.json');
test('استيراد مقطوع في المنتصف: رفض والقاعدة كما هي', () => {
  assert.equal(db.exportJsonToFile(out, { mode: 'full' }).success, true);
  const buf = fs.readFileSync(out);
  const trunc = path.join(ROOT, 'trunc.json');
  fs.writeFileSync(trunc, buf.subarray(0, Math.floor(buf.length * 0.6)));
  assert.equal(db.importJsonFromFile(trunc, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true }).success, false);
  assert.equal(cnt('invoices'), 2); assert.equal(sumInv(), 1800); assert.equal(cnt('customers'), 1);
});

test('استيراد معبث برقم إجمالي: رفض بالبصمة والقاعدة كما هي', () => {
  const p = path.join(ROOT, 'tamper.json');
  fs.writeFileSync(p, fs.readFileSync(out, 'utf8').replace('"total":1500', '"total":1501'));
  assert.equal(db.importJsonFromFile(p, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true }).success, false);
  assert.equal(sumInv(), 1800);
});

test('إعادة استيراد نظيفة: عدّادات وأرصدة وتكلفة وقت البيع حرفيًا', () => {
  assert.equal(db.importJsonFromFile(out, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true }).success, true);
  assert.equal(cnt('invoices'), 2); assert.equal(sumInv(), 1800);
  const items = JSON.parse(conn().prepare("SELECT items_json FROM invoices WHERE id='i2'").get().items_json);
  assert.equal(items[0].costAtSale, 100);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed) process.exit(1);
