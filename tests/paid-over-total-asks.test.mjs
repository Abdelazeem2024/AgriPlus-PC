/**
 * المبلغ المسدد أكبر من إجمالي الفاتورة: بيتقال صراحةً مش بيتحفظ بصامت.
 * المقيس على 1.7.30 (قارئ B): فاتورة ٥٥٫٠٠ بمدفوع ١٬٠٠٠٫٠٠ اتحفظت بلا حوار والعميل بقى دائن.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-paid-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/invoiceSaveGate.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const g = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) مدفوع ١٠٠٠ على إجمالي ٥٥ ⇒ تأكيد صريح والرقمين مذكورين', () => {
  const r = g.invoiceSaveGate({ itemCount: 1, paidNow: 1000, total: 55, currency: 'ج.م' });
  assert.ok(r, 'البوابة رجّعت null — الحفظ بيمشي بصامت');
  assert.equal(r.kind, 'confirm', 'النوع "' + r.kind + '" مش تأكيد');
  assert.ok(r.message.includes('1,000.00'), 'المبلغ المسدد مش في الرسالة: ' + r.message);
  assert.ok(r.message.includes('55.00'), 'إجمالي الفاتورة مش في الرسالة: ' + r.message);
});

test('٢) ضوابط: مدفوع = الإجمالي أو أقل ⇒ مفيش تأكيد', () => {
  assert.equal(g.invoiceSaveGate({ itemCount: 1, paidNow: 55, total: 55, currency: 'ج.م' }), null);
  assert.equal(g.invoiceSaveGate({ itemCount: 1, paidNow: 20, total: 55, currency: 'ج.م' }), null);
  assert.equal(g.invoiceSaveGate({ itemCount: 1, paidNow: 0, total: 55, currency: 'ج.م' }), null);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
