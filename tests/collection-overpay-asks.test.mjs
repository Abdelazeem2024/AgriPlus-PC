/**
 * تحصيل أكبر من المستحق على العميل بيتقال صراحةً قبل الحفظ.
 * المقيس على 1.7.30 (قارئ B): عميل رصيده ٥٥٫٠٠ لصالحه، تحصيل ١٬٠٠٠٫٠٠ اتحفظ فوراً بلا أي حوار،
 * وشاشة العملاء بقت «١٬٠٥٥٫٠٠ له».
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tmp = path.join(os.tmpdir(), `agri-colg-${process.pid}.mjs`);
require('esbuild').buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/collectionGate.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const g = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) عميل رصيده لصالحه (−٥٥) وتحصيل ١٠٠٠ ⇒ تأكيد صريح بالرقمين', () => {
  const r = g.collectionOverpayGate(1000, -55, 'ج.م');
  assert.ok(r, 'رجّع null — الحفظ بيمشي بصامت');
  assert.equal(r.kind, 'confirm');
  assert.ok(r.message.includes('1,000.00'), 'المبلغ مش في الرسالة: ' + r.message);
  assert.ok(r.message.includes('55.00'), 'الرصيد الدائن مش في الرسالة: ' + r.message);
});

test('٢) تحصيل أكبر من المستحق (٥٠٠ على ٥٥) ⇒ تأكيد والفرق مذكور', () => {
  const r = g.collectionOverpayGate(500, 55, 'ج.م');
  assert.ok(r && r.kind === 'confirm', 'مفيش تأكيد');
  assert.ok(r.message.includes('445.00'), 'الفرق مش في الرسالة: ' + r.message);
});

test('٣) ضوابط: مساوي أو أقل ⇒ مفيش حوار', () => {
  assert.equal(g.collectionOverpayGate(55, 55, 'ج.م'), null);
  assert.equal(g.collectionOverpayGate(20, 55, 'ج.م'), null);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
