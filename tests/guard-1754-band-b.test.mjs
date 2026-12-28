/**
 * Band B (500 ألف فاتورة): بنود كسولة، تحقق مفهرس، ختم مدمج، تغليف أخف.
 * الدقة قبل السرعة: لا حساب على items:[] صامتاً، لا فقد فاتورة، لا تغيير محاسبي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log('\n=== Band B ===\n');
const { db } = loadDbModule({ tag: 'bandb' });
db.saveAllData(basePayload(), { replaceAll: true });

await test('فتح بالرؤوس فقط + جلب محدود بالمعرّف', () => {
  const data = db.loadAllData({ invoiceHeadersOnly: true });
  const inv = data.invoices.find(i => i.id === 'i1');
  assert.equal(inv.itemsLoaded, false);
  assert.deepEqual(inv.items, []);
  const got = db.getInvoiceItemsDetailed(['i1', 'missing-x']);
  assert.equal(got.items.i1.length, 1);
  assert.deepEqual(got.missing, ['missing-x']);
  assert.deepEqual(got.damaged, []);
});

await test('حفظ رأس بلا بنود يبقي items_json حرفياً', () => {
  const conn = db.initDatabase();
  const before = conn.prepare('SELECT items_json FROM invoices WHERE id=?').get('i1').items_json;
  const data = db.loadAllData({ invoiceHeadersOnly: true });
  data.invoices[0].notes = 'ملحوظة رأس فقط';
  const res = db.saveAllData(data, {});
  assert.equal(res.success, true, JSON.stringify(res));
  const after = conn.prepare('SELECT items_json FROM invoices WHERE id=?').get('i1').items_json;
  assert.equal(after, before);
});

await test('رأس فاتورة بلا صف مخزّن يُرفض بالاسم لا يُحفظ ببنود فارغة', () => {
  const data = db.loadAllData({ invoiceHeadersOnly: true });
  data.invoices.push({ id: 'ghost', number: 'INV-GHOST-1', customerId: 'c1', customerName: 'x', items: [], itemsLoaded: false, subtotal: 0, discount: 0, total: 0, notes: '', date: '2026-11-02', createdAt: '', updatedAt: '' });
  const res = db.saveAllData(data, {});
  assert.equal(res.success, false);
  const conn = db.initDatabase();
  assert.equal(conn.prepare('SELECT COUNT(*) c FROM invoices WHERE id=?').get('ghost').c, 0);
});

await test('تصادم رقم بعد trim (تاب) خارج الحمولة يُرفض', () => {
  const data = db.loadAllData({ invoiceHeadersOnly: true });
  const inv = { ...data.invoices[0], id: 'i2', number: '\tINV-261102-0001 ', items: [{ productId: 'p1', productName: 'x', quantity: 1, unitPrice: 10, total: 10 }], itemsLoaded: true, subtotal: 10, total: 10 };
  data.invoices.push(inv);
  const res = db.saveAllData(data, {});
  assert.equal(res.success, false, JSON.stringify(res));
});

await test('فهارس Band B موجودة', () => {
  const conn = db.initDatabase();
  const names = conn.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r => r.name);
  for (const n of ['idx_invoices_number_trim', 'idx_collections_invoice', 'idx_returns_invoice', 'idx_payments_receipt', 'idx_customers_rep', 'idx_expenses_rep']) {
    assert.ok(names.includes(n), 'مفقود ' + n);
  }
});

await test('بصمة مخطط: حذف فهرس يكسر البصمة فتُصلح الهجرة الكاملة', () => {
  const conn = db.initDatabase();
  conn.exec('DROP INDEX idx_collections_invoice');
  db.applySchemaAndMigrations(conn);
  const names = conn.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r => r.name);
  assert.ok(names.includes('idx_collections_invoice'));
});

await test('تغليف: تبعيات إنتاجية = الأصلية فقط، لغات ar/en-US، بلا تكرار public', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['better-sqlite3', 'electron-updater']);
  assert.deepEqual(pkg.build.electronLanguages, ['ar', 'en-US']);
  assert.ok(!pkg.build.files.some(f => f.startsWith('public/')));
  assert.ok(!pkg.build.extraResources.some(r => r.from === 'public/fonts'));
  assert.ok(pkg.build.asarUnpack.every(f => f.includes('win32-x64') || f.includes('build/Release')));
  assert.ok(!('date-fns' in pkg.devDependencies) && !('file-saver' in pkg.devDependencies));
});

await test('واجهة: لا جلب شامل عند الفتح، قائمة فارغة محدودة لا تعني الكل', () => {
  const storage = fs.readFileSync(path.join(process.cwd(), 'src/db/storage.ts'), 'utf8');
  assert.match(storage, /ids !== undefined/);
  assert.doesNotMatch(storage, /startInvoiceItemsFetch[\s\S]{0,300}dbInvoiceItems/);
  const gate = fs.readFileSync(path.join(process.cwd(), 'src/components/ItemsGate.tsx'), 'utf8');
  assert.match(gate, /data-items-loading/);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed) process.exit(1);
