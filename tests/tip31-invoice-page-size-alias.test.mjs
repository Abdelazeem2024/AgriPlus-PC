/**
 * tip31 — مقاس ورق الفاتورة: الأسماء البديلة بتشتغل، والمجهول ما بيطبعش بصمت.
 *
 * المقيس قبل الإصلاح: `resolveInvoicePageSize` كانت بترجّع **A4** لـ`thermal` · `THERMAL` ·
 * `80` · `''` — محل مستعيد نسخة قديمة فاكر إنه بيطبع رول، بيلاقي ورقة A4 تالفة ومحدش قاله ليه.
 * القاعدة: اسم مفهوم ⇒ مقاسه؛ اسم مش مفهوم ⇒ A4 **وتحذير بيسمّي القيمة والمقاس**.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `pagesize-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/invoicePrint.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  loader: { '.ttf': 'dataurl', '.png': 'dataurl' }
});
globalThis.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');
const m = await import(out);
globalThis.window = { atob: globalThis.atob, btoa: globalThis.btoa, alert: () => {}, electronAPI: { showMessageSync: () => {}, focusWindow: () => {} } };

let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; } };
const size = (v) => m.resolveInvoicePageSizeDetailed({ invoicePaperSize: v });

console.log('\n=== tip31: مقاس ورق الفاتورة ===\n');

test("«thermal» ⇒ 80mm بلا تحذير", () => {
  const r = size('thermal');
  assert.equal(r.size, '80mm');
  assert.equal(r.warning, undefined, 'تحذير على اسم مفهوم: ' + r.warning);
});
test('«THERMAL» بحروف كبيرة ⇒ 80mm', () => assert.equal(size('THERMAL').size, '80mm'));
test("«80» ⇒ 80mm", () => assert.equal(size('80').size, '80mm'));
test("«رول» ⇒ 80mm", () => assert.equal(size('رول').size, '80mm'));
test("«a5» ⇒ A5", () => assert.equal(size('a5').size, 'A5'));
test('«A4» ⇒ A4 بلا تحذير', () => {
  const r = size('A4');
  assert.equal(r.size, 'A4');
  assert.equal(r.warning, undefined);
});
test("«» (المحل ما ضبطش مقاس) ⇒ A4 بلا تحذير — ده الافتراضي مش خطأ", () => {
  const r = size('');
  assert.equal(r.size, 'A4');
  assert.equal(r.warning, undefined, 'تحذير على الفراغ — الفراغ افتراضي مش قيمة غلط');
});
test('قيمة غريبة ⇒ A4 مع تحذير بيسمّي القيمة', () => {
  const r = size('rolll-300');
  assert.equal(r.size, 'A4');
  assert.match(String(r.warning), /rolll-300/, 'التحذير مش بيسمّي القيمة الغلط');
  assert.match(String(r.warning), /A4/);
});

// السلوك المركّب: التحذير بيوصل لنتيجة بناء الورقة (اللي شاشة الطباعة بتقراه)
const data = (v) => ({
  settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', invoicePaperSize: v },
  collections: [], returns: [], customers: [], invoices: []
});
const inv = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-11',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }],
  subtotal: 100, discount: 0, total: 100, notes: '', createdAt: '', updatedAt: ''
};
test('بناء الورقة بيحمل التحذير (اللي شاشة الطباعة بتعرضه)', () => {
  const bad = m.buildInvoiceSheet(inv, data('rolll-300'));
  assert.equal(bad.ok, true, 'الورقة اترفضت: ' + bad.message);
  assert.match(String(bad.pageSizeWarning), /rolll-300/);
  const good = m.buildInvoiceSheet(inv, data('thermal'));
  assert.equal(good.pageSize, '80mm');
  assert.equal(good.pageSizeWarning, undefined, 'ورقة سليمة معاها تحذير');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
try { fs.unlinkSync(out); } catch { /* ignore */ }
process.exit(failed === 0 ? 0 : 1);
