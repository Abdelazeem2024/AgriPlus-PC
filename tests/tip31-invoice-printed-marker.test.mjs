/**
 * tip31 · JBWN6: الفاتورة اللي اتطُبعت وبعدها اتعدّلت — الورق لازم يقول كده.
 *
 * المشكلة: الورق القديم في إيد العميل، والجديد بيطلع بنفس الشكل، فمحدش يعرف إن فيه نسخة
 * أحدث. القرار: وقت الطبع يتخزن على الفاتورة (`printedAt`)، ولما `updatedAt` يبقى بعده
 * الورقة بتحمل «نسخة معدّلة — استبدل القديمة».
 *
 * الحالات المقاسة:
 *  ١. اتطُبعت ثم اتعدّلت  ⇒ العلامة على A4
 *  ٢. اتعدّلت قبل الطبع   ⇒ بلا علامة (الورق المطبوع أصلاً هو الأحدث)
 *  ٣. ما اتطُبعتش خالص    ⇒ بلا علامة
 *  ٤. الطبع والتعديل في نفس اللحظة ⇒ بلا علامة (مفيش تعديل لاحق)
 *  ٥. على الرول ٨٠مم      ⇒ العلامة على سطر المدفوع، والملاحظات تفضل سطرين
 *  ٦. `markInvoicePrinted` ⇒ بيكتب `printedAt` في القاعدة فعلاً (مش على الشاشة بس)
 *  ٧. القاعدة رفضت الحفظ  ⇒ الدالة ما بتقولش نجاح
 *  ٨. ربط الشاشة          ⇒ الختم بعد نجاح الطبع فقط (فحص نصي للربط، لأن قناة الطبع مش في Node)
 *
 * التشغيل: node tests/tip31-invoice-printed-marker.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0;
let failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const MARK = 'نسخة معدّلة — استبدل القديمة';

// ---------- ورقة الفاتورة: الدالة الحقيقية من invoicePrint.ts ----------
const bundlePath = path.join(os.tmpdir(), `agri-printed-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.resolve('src/lib/invoicePrint.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  loader: { '.ts': 'ts', '.ttf': 'dataurl', '.png': 'dataurl' },
  logLevel: 'error'
});
globalThis.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');
const sheet = await import(bundlePath);
globalThis.window = {
  atob: globalThis.atob, btoa: globalThis.btoa,
  alert: () => {}, electronAPI: { showMessageSync: () => {}, focusWindow: () => {} }
};

const baseData = {
  settings: { name: 'أجري بلس', phone: '', address: 'القاهرة', logo: '', currency: 'ج.م', pageSize: 'A4' },
  collections: []
};
function invoice(extra = {}) {
  return {
    id: 'inv1', number: '1024', customerId: 'cu1', customerName: 'أحمد',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 3, unitPrice: 120, total: 360 }],
    subtotal: 360, discount: 0, total: 360, notes: '',
    date: '2026-12-11', createdAt: '2026-12-11T08:00:00.000Z', updatedAt: '2026-12-11T08:00:00.000Z',
    ...extra
  };
}
const notesOf = (inv, data = baseData) => sheet.buildInvoiceSheet(inv, data).options.notes;

test('JBWN6.1 اتطُبعت ثم اتعدّلت ⇒ الورق بيقول «نسخة معدّلة»', () => {
  const inv = invoice({ printedAt: '2026-12-11T09:00:00.000Z', updatedAt: '2026-12-11T10:30:00.000Z' });
  const notes = notesOf(inv);
  assert.equal(notes.some((n) => n.includes(MARK)), true,
    'الفاتورة اتعدّلت بعد الطبع والورق مش بيقول: ' + notes.join(' | '));
});

test('JBWN6.2 اتعدّلت قبل الطبع ⇒ بلا علامة', () => {
  const inv = invoice({ updatedAt: '2026-12-11T08:30:00.000Z', printedAt: '2026-12-11T09:00:00.000Z' });
  assert.equal(notesOf(inv).some((n) => n.includes(MARK)), false, 'علامة على ورق مطبوع بعد آخر تعديل');
});

test('JBWN6.3 ما اتطُبعتش ⇒ بلا علامة', () => {
  assert.equal(notesOf(invoice()).some((n) => n.includes(MARK)), false, 'علامة على فاتورة ما اتطُبعتش');
});

test('JBWN6.4 نفس لحظة الطبع ⇒ بلا علامة', () => {
  const t = '2026-12-11T09:00:00.000Z';
  assert.equal(notesOf(invoice({ printedAt: t, updatedAt: t })).some((n) => n.includes(MARK)), false,
    'العلامة ظهرت بلا تعديل لاحق');
});

test('JBWN6.5 على الرول: العلامة على سطر المدفوع والملاحظات سطرين', () => {
  const data = { ...baseData, settings: { ...baseData.settings, invoicePaperSize: '80mm' } };
  const inv = invoice({ printedAt: '2026-12-11T09:00:00.000Z', updatedAt: '2026-12-11T10:30:00.000Z' });
  const notes = notesOf(inv, data);
  assert.equal(notes.length, 2, 'ملاحظات الرول مش سطرين: ' + notes.join(' | '));
  assert.match(notes[1], /مدفوع على الفاتورة 0\.00 · متبقي 360\.00/);
  assert.equal(notes[1].includes(MARK), true, 'العلامة مش على سطر المدفوع: ' + notes[1]);
});

// ---------- الختم في القاعدة: AppProvider الحقيقي ----------
const OLD = '2026-12-11T08:00:00.000Z';
function seed() {
  return {
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    representatives: [], products: [],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [], subtotal: 0, discount: 0, total: 0, notes: '', date: '2026-12-11', createdAt: OLD, updatedAt: OLD }],
    collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
    payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'شركة', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: new Date().toISOString()
  };
}
const appBundle = await buildAppContextBundle();

test('JBWN6.6 markInvoicePrinted بيكتب printedAt في القاعدة', async () => {
  const h = await mountAppProvider({ bundlePath: appBundle, initialData: seed() });
  const ok = await h.ctx().markInvoicePrinted('i1');
  await h.settle(200);
  assert.equal(ok, true, 'الدالة رجعت فشل مع قاعدة سليمة');
  const stamped = h.ctx().data.invoices.find((i) => i.id === 'i1');
  assert.ok(stamped && stamped.printedAt, 'الختم مش على الفاتورة في الحالة');
  assert.equal(h.saveCalls.length >= 1, true, 'مفيش أي كتابة للقاعدة');
  const savedInv = (h.saveCalls.at(-1).invoices || []).find((i) => i.id === 'i1');
  assert.ok(savedInv && savedInv.printedAt === stamped.printedAt,
    'الختم مش في اللي اتكتب للقاعدة: ' + JSON.stringify(savedInv && savedInv.printedAt));
  assert.equal(new Date(stamped.printedAt).toISOString(), stamped.printedAt, 'الختم مش ISO صالح');
});

test('JBWN6.7 القاعدة رفضت الحفظ ⇒ مفيش نجاح', async () => {
  const h = await mountAppProvider({
    bundlePath: appBundle, initialData: seed(),
    dbSave: () => ({ success: false, error: 'disk full (simulated)' })
  });
  const ok = await h.ctx().markInvoicePrinted('i1');
  await h.settle(200);
  assert.equal(ok, false, 'الدالة قالت نجاح والقاعدة رفضت');
});

test('JBWN6.8 الشاشة بتختم بعد نجاح الطبع فقط', () => {
  const src = fs.readFileSync(path.resolve('src/pages/Invoices.tsx'), 'utf8');
  assert.match(src, /markInvoicePrinted/, 'الشاشة مش بتنادي الختم خالص');
  // ١٣ ديسمبر: الختم بقى جوه هوية طلب الكتابة (توكن الضغط المكرر) — الشرط نفسه.
  assert.match(src, /if\s*\(\s*res\?\.ok\s*\)\s*await\s+(?:write\(\(\)\s*=>\s*)?markInvoicePrinted\(inv\.id\)/,
    'الختم مش مربوط بنجاح الطبع: ' + (src.match(/markInvoicePrinted[^\n]*/) || [''])[0]);
});

console.log('\n=== tip31 · JBWN6: ورق الفاتورة المعدّلة ===\n');
for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
try { fs.unlinkSync(bundlePath); } catch { /* ignore */ }
process.exit(failed === 0 ? 0 : 1);
