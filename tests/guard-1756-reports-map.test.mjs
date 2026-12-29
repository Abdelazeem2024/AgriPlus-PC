/** 1.7.56: صفحة التقارير لا تبحث خطيًا في كل الفواتير داخل كل تحصيل (تربيعي). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const src = fs.readFileSync(path.join(process.cwd(), 'src/pages/Reports.tsx'), 'utf8');
assert.match(src, /new Map\(\(data\.invoices \|\| \[\]\)\.map\(i => \[i\.id, i\]\)\)/, 'خريطة الفواتير بالمعرّف غائبة');
assert.ok(!/data\.invoices\.some\(i => i\.id === c\.invoiceId\)/.test(src), 'بحث خطي يتيم رجع');
assert.ok(!/data\.invoices\.find\(i => i\.id === c\.invoiceId\)/.test(src), 'بحث خطي في غير محله رجع');
// محاكاة نفس المنطق: يتيم ومُزاح يبقيان كما هما بالخريطة
const invoices = [{ id: 'a', customerId: 'c1' }, { id: 'b', customerId: 'c2' }];
const collections = [
  { invoiceId: 'a', customerId: 'c1', amount: 100 },
  { invoiceId: 'b', customerId: 'c1', amount: 50 },
  { invoiceId: 'gone', customerId: 'c1', amount: 25 },
  { invoiceId: '', customerId: 'c1', amount: 10 },
];
const byId = new Map(invoices.map(i => [i.id, i]));
assert.equal(collections.filter(c => c.invoiceId && !byId.has(c.invoiceId)).length, 1);
assert.equal(collections.map(c => ({ c, inv: c.invoiceId ? byId.get(c.invoiceId) : undefined }))
  .filter(x => !!x.inv && x.inv.customerId !== x.c.customerId).length, 1);
// حجم 50 ألفاً: نفس عدّ اليتيم/المُزاح بلا تربيع (الخطي عند 5 آلاف وحده أبطأ)
{
  const N = 50000;
  const invs = Array.from({ length: N }, (_, i) => ({ id: 'inv' + i, customerId: 'c' + (i % 100) }));
  const cols = Array.from({ length: N }, (_, i) => ({
    invoiceId: i % 10 === 0 ? 'gone' + i : 'inv' + i, customerId: 'c' + ((i + 1) % 100), amount: 10
  }));
  const t0 = Date.now();
  const map = new Map(invs.map(i => [i.id, i]));
  let orphan = 0; let displaced = 0;
  for (const c of cols) {
    const inv = c.invoiceId ? map.get(c.invoiceId) : undefined;
    if (c.invoiceId && !inv) orphan++;
    if (inv && inv.customerId !== c.customerId) displaced++;
  }
  const ms = Date.now() - t0;
  assert.equal(orphan, 5000, 'يتيم 50 ألفاً');
  assert.equal(displaced, 45000, 'مُزاح 50 ألفاً');
  assert.ok(ms < 5000, `خريطة 50 ألفاً بلا تربيع: ${ms}ms`);
  console.log(`guard-1756-reports-map: 50k في ${ms}ms`);
}
console.log('guard-1756-reports-map: ناجح');
