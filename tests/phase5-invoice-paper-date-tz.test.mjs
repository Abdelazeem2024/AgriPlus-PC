/**
 * تاريخ الفاتورة **على الورق** = تاريخ المستند المخزَّن، في أي توقيت.
 *
 * المقيس على جهاز المالك: تقرير المبيعات (PDF) بيقول `2026-12-11` (صح، ده اللي في القاعدة)،
 * وورق الفاتورة نفسه بيقول «10 ديسمبر 2026» — **يوم أقل**. السبب إن الورق بيرسم
 * `new Date('2026-12-11')` (منتصف ليل UTC) بالتوقيت المحلي، فأي جهاز غرب جرينتش بيشوف اليوم اللي قبله.
 * في القاهرة ما بيظهرش — فالبيت اللي بيقيس لازم يكون غرب جرينتش.
 *
 * بيقيس الورق اللي المنتج بيبنيه فعلاً (`buildInvoiceSheetHtml`)، وبيتحقق من **النص المرسوم**.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `invpaper-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/invoicePrint.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'error', loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' } });

const probe = `
globalThis.window = { atob: globalThis.atob, btoa: globalThis.btoa, alert: () => {}, electronAPI: { showMessageSync: () => {}, focusWindow: () => {} } };
const sheet = await import(${JSON.stringify(bundle)});
const data = { settings: { name: 'محل', phone: '0100', address: 'القاهرة', logo: '' }, collections: [] };
const inv = { id: 'i1', number: 'INV-261211-9921', customerId: 'c1', customerName: 'مزارع',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }],
  subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-12-11', createdAt: '', updatedAt: '' };
const html = await sheet.buildInvoiceSheetHtml(inv, data, { forPrint: false });
const notes = (sheet.buildInvoiceSheet(inv, data).options.notes || []).join(' | ');
const text = (String(html).replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ') + ' ' + notes);
process.stdout.write(JSON.stringify({ text }));
`;

function paperTextIn(tz) {
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
    env: { ...process.env, TZ: tz }, encoding: 'utf8'
  });
  const line = raw.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop();
  assert.ok(line, 'مفيش ناتج: ' + raw.slice(0, 200));
  return JSON.parse(line).text;
}

console.log('\n=== تاريخ الفاتورة على الورق في كل توقيت ===\n');

for (const tz of ['America/Los_Angeles', 'America/New_York', 'Africa/Cairo', 'UTC']) {
  await test(`${tz}: ورق فاتورة 2026-12-11 مكتوب عليه «11 ديسمبر 2026»`, () => {
    const text = paperTextIn(tz);
    assert.match(text, /11\s+ديسمبر\s+2026/, `${tz}: الورق بيقول تاريخ تاني — ${(text.match(/التاريخ:[^·]{0,40}/) || [''])[0]}`);
    assert.equal(/10\s+ديسمبر\s+2026/.test(text), false, `${tz}: الورق بيقول «10 ديسمبر» — يوم أقل من المخزَّن`);
  });
}

fs.rmSync(bundle, { force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
