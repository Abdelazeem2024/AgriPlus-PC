/**
 * س2: أرقام التقارير لا تتغيّر بتعديل قراءة البنود.
 *
 * القاعدة تُبنى مرة، والأرقام تُحسب من الحمولة كما تحسبها التقارير: إجمالي المبيعات، مجموع البنود،
 * أكثر صنف مبيعاً، والإجمالي المشتق لكل فاتورة. القيم مثبَّتة هنا، فأي تغيير في الحمولة يظهر كفشل.
 * وقد قُورنت الحمولة نفسها بايتاً بين شجرة ما قبل التعديل (c2f6a093) وبعده: متطابقة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: أرقام التقارير بعد قراءة البنود عند الطلب ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s2reports-'));
try {
  const { db } = loadDbModule({ tag: 's2reports', work });
  db.saveAllData(basePayload(), { replaceAll: true });
  const c = db.initDatabase();
  const ins = c.prepare('INSERT INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const A = [{ productId: 'p1', name: 'مبيد أ', unit: 'عبوة', quantity: 3, price: 100, total: 300 }, { productId: 'p2', name: 'سماد ب', unit: 'كيس', quantity: 2, price: 50, total: 100 }];
  const B = [{ productId: 'p2', name: 'سماد ب', unit: 'كيس', quantity: 5, price: 50, total: 250 }];
  const C = [{ productId: 'p3', name: 'مبيد ج', unit: 'لتر', quantity: 1, price: 999.99, total: 999.99 }];
  for (let i = 0; i < 40; i++) {
    const items = i % 3 === 0 ? A : (i % 3 === 1 ? B : C);
    const sub = items.reduce((s, it) => s + it.total, 0);
    const disc = i % 5 === 0 ? 10 : 0;
    const at = new Date(Date.UTC(2026, i % 9, 5, 10)).toISOString();
    ins.run('ci' + i, 'INV-C-' + i, 'c1', 'مزارع ' + (i % 7), JSON.stringify(items), sub, disc, sub - disc, '', '2026-0' + ((i % 9) + 1) + '-05', at, at);
  }
  c.prepare('UPDATE invoices SET items_json = ? WHERE id = ?').run('{تالف', 'ci7');

  const round = (n) => Math.round((Number(n) || 0) * 100) / 100;

  await test('س2ت.1 إجمالي المبيعات ومجموع البنود والخصم كما هي', () => {
    const data = db.loadAllData();
    const invoices = data.invoices || [];
    const sales = round(invoices.reduce((s, i) => s + Number(i.total || 0), 0));
    const subs = round(invoices.reduce((s, i) => s + Number(i.subtotal || 0), 0));
    const disc = round(invoices.reduce((s, i) => s + Number(i.discount || 0), 0));
    console.log('     مبيعات', sales, '| بنود', subs, '| خصم', disc, '| فواتير', invoices.length);
    assert.equal(invoices.length, 41);
    assert.equal(sales, 22069.87);
    assert.equal(subs, 22149.87);
    assert.equal(disc, 80);
  });

  await test('س2ت.2 أكثر صنف مبيعاً كما هو', () => {
    const data = db.loadAllData();
    const byProduct = new Map();
    for (const inv of data.invoices || []) {
      for (const it of inv.items || []) {
        const key = String(it.productId || '');
        const cur = byProduct.get(key) || { productId: key, name: it.name || '', quantity: 0, value: 0 };
        cur.quantity = round(cur.quantity + (Number(it.quantity) || 0));
        cur.value = round(cur.value + (Number(it.total) || 0));
        byProduct.set(key, cur);
      }
    }
    const top = [...byProduct.values()].sort((a, b) => (b.quantity - a.quantity) || String(a.productId).localeCompare(String(b.productId)))[0];
    console.log('     أكثر صنف:', top && top.name, top && top.quantity);
    assert.equal(top.productId, 'p2');
    assert.equal(top.quantity, 88);
    assert.equal(top.value, 4400);
  });

  await test('س2ت.3 الإجمالي المشتق من البنود يطابق المخزَّن في كل فاتورة سليمة', () => {
    const data = db.loadAllData();
    let checked = 0;
    for (const inv of data.invoices || []) {
      if (inv.dataDamaged) continue;
      const derived = round((inv.items || []).reduce((s, it) => s + Number(it.total || 0), 0) - Number(inv.discount || 0));
      assert.equal(derived, round(inv.total), 'فاتورة ' + inv.id + ': مشتق ' + derived + ' ومخزَّن ' + inv.total);
      checked++;
    }
    assert.ok(checked >= 40, 'عدد الفواتير المفحوصة ' + checked);
  });

  await test('س2ت.4 الفاتورة التالفة معلومة ولا تُحسب بنودها صفراً', () => {
    const data = db.loadAllData();
    const bad = (data.invoices || []).find((i) => i.id === 'ci7');
    assert.ok(bad, 'الفاتورة التالفة غير موجودة');
    assert.equal(bad.dataDamaged, true);
    assert.deepEqual(bad.items, []);
    assert.ok((data.damagedInvoiceIds || []).includes('ci7'));
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
