/**
 * كشف المندوب بفلتر تاريخ: الرصيد والاتجاه من الحساب الحقيقي، مش من سطور الفترة.
 * ======================================================================
 * تدقيق عدائي (١١ ديسمبر): مندوب عليه استلام 1000 (١ نوفمبر) + دفعة 200 (٢٠ نوفمبر) + مرتجع
 * 200 (٢٥ نوفمبر). الرصيد الحقيقي +600 («المستحق للمندوب»). كشف ١٥–٣٠ نوفمبر كان بيطبع
 * «المستحق للمحل على المندوب 400» — رقم غلط واتجاه معكوس على ورقة تسليم فلوس.
 *
 * كمان: مرجع المستند كان `id.slice(0,8)` — UUID مقطوع على الورق (نفس العيب اللي اتشال من
 * ورقة الفاتورة).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'repstmt-'));
const bundle = path.join(tmp, 'stmt.mjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/representativeStatement.ts')], bundle: true, format: 'esm',
  platform: 'node', outfile: bundle, logLevel: 'error', loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' }
});
const mod = await import(pathToFileURL(bundle).href);

const rep = { id: 'r1', name: 'مندوب الدلتا' };
const data = {
  products: [{ id: 'p1', name: 'صنف', purchasePrice: 50 }],
  stockReceipts: [{ id: '9f8e7d6c-1111-2222-3333-444455556666', representativeId: 'r1', date: '2026-11-01', totalValue: 1000, items: [{ productId: 'p1', productName: 'صنف', quantity: 20, unitCost: 50 }] }],
  representativeReturns: [{ id: 'aaaa1111-2222-3333-4444-555566667777', representativeId: 'r1', date: '2026-11-25', totalValue: 200, items: [{ productId: 'p1', productName: 'صنف', quantity: 4, unitPrice: 50 }] }],
  payments: [{ id: 'bbbb1111-2222-3333-4444-555566667777', representativeId: 'r1', date: '2026-11-20', amount: 200 }]
};

console.log('\n=== كشف المندوب: الفلتر مش بيلغي الحركة ===\n');

const full = mod.buildRepresentativeStatement(rep, data, '', '');
const filtered = mod.buildRepresentativeStatement(rep, data, '2026-11-15', '2026-11-30');

test('٠) بلا فلتر: الرصيد 600 والاتجاه «المستحق للمندوب على المحل»', () => {
  assert.equal(full.balance, 600, 'الرصيد بلا فلتر: ' + full.balance);
  assert.equal(full.verdictText, 'المستحق للمندوب على المحل (استلم بضاعة ودفع أقل)', full.verdictText);
});

test('١) بفلتر ١٥–٣٠ نوفمبر: الرصيد الختامي 600 زي الحساب الحقيقي', () => {
  assert.equal(filtered.balance, 600, 'الرصيد الختامي ' + filtered.balance + ' — الفلتر لغى حركة نوفمبر الأولى');
  assert.equal(filtered.openingBalance, 1000, 'الرصيد الافتتاحي ' + filtered.openingBalance);
});

test('٢) والاتجاه ما اتقلبش: موجب ⇒ «للمندوب على المحل»', () => {
  assert.equal(filtered.verdictText, 'المستحق للمندوب على المحل (استلم بضاعة ودفع أقل)', filtered.verdictText);
  assert.equal(filtered.remainingText, '600', filtered.remainingText);
});

test('٣) سطور الفترة هي الفترة بس (الدفعة والمرتجع)', () => {
  assert.equal(filtered.rows.length, 2, 'عدد سطور الفترة: ' + filtered.rows.length);
  assert.deepEqual(filtered.rows.map((r) => r.type).sort(), ['دفعة', 'مرتجع بضاعة']);
});

test('٤) المرجع على الورق مش UUID مقطوع', () => {
  const refs = filtered.rows.map((r) => r.ref).join(' | ');
  assert.ok(!/[0-9a-f]{8}-/i.test(refs), 'فيه UUID على الكشف: ' + refs);
  assert.ok(!/^[0-9a-f]{8}$/i.test(filtered.rows[0].ref), 'مرجع مقطوع: ' + refs);
  // المرجع: نوع المستند (أو رقمه لو موجود) — التاريخ عمود أصلاً في الكشف.
  assert.match(refs, /دفعة|مرتجع/, 'المرجع مش مفهوم: ' + refs);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
