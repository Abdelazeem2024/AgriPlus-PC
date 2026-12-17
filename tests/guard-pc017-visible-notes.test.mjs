/**
 * PC-017 — الوسوم ما تظهرش للمحل في الملاحظات، والنص المخزَّن ما يتغيّرش.
 *
 * قرار المشرف (١٥ ديسمبر): **المخزَّن حرفي، والعرض هو اللي ينضّف** — والتنضيف بالنمط اللي
 * البرنامج بيكتبه بالحرف، مش أي حاجة بين قوسين. سطر المستخدم اللي شبه الوسم بيفضل زي ما هو.
 *
 * الحراس هنا بتقيس **القيمة** (`visibleNotes` على صفوف حقيقية من القاعدة)، مش وجود نص في الكود.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');

const out = path.join(ROOT, 'node_modules', '.tmp', `pc017-visible-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: `export { visibleNotes, cancellationLabel, cancellationNotes, cashKeptMarker } from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};`,
    resolveDir: ROOT,
    loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const L = await import(out);

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const PROG = 'ملاحظة الموظف\n[ملغي 13/12/2026] العميل غيّر رأيه\n[كاش لم يُرَد: 40.00]';

test('١) سطور البرنامج (تاريخ يوم/شهر/سنة) بتتشال من المعروض', () => {
  assert.equal(L.visibleNotes({ notes: PROG }), 'ملاحظة الموظف');
});

test('٢) ونفس الوسم بتاريخ ISO كمان بيتشال', () => {
  assert.equal(L.visibleNotes({ notes: 'سبب\n[ملغي 2026-12-13] غلط' }), 'سبب');
});

test('٣) ووسم الكاش لوحده بيتشال', () => {
  assert.equal(L.visibleNotes({ notes: '[كاش لم يُرَد: 100.50]\nملاحظة' }), 'ملاحظة');
});

test('٤) سطر المستخدم اللي شبه الوسم بيفضل زي ما هو (مش بين قوسين وخلاص)', () => {
  const userLine = '[ملغي للعميل] رجّع النقلة';
  assert.equal(L.visibleNotes({ notes: userLine }), userLine, 'سطر المستخدم اتشال — التنضيف بقى بالشكل مش بالنمط');
});

test('٥) و«[كاش لم يُرَد]» بلا رقم بيفضل (مش من نمط البرنامج)', () => {
  const userLine = '[كاش لم يُرَد] ملحوظة الموظف';
  assert.equal(L.visibleNotes({ notes: userLine }), userLine);
});

test('٦) الدالة ما بتغيّرش المخزَّن: النص الخام زي ما هو بعد الاستدعاء', () => {
  const row = { notes: PROG };
  L.visibleNotes(row);
  assert.equal(row.notes, PROG, 'visibleNotes عدّلت الصف نفسه');
});

test('٧) والوسم ما بيروحش: الليبل لسه بيقول ملغي والسبب', () => {
  const label = L.cancellationLabel({ cancelled: true, cancelledAt: '13/12/2026', cancelReason: 'العميل غيّر رأيه', notes: PROG });
  assert.equal(label, 'ملغي 13/12/2026 — العميل غيّر رأيه');
});

// قياس على صف حقيقي من القاعدة: الكتابة بالوسوم، القراءة حرفية، العرض نظيف.
const { db } = loadDbModule({ tag: 'guard-pc017-visible' });
const now = new Date().toISOString();
const typed = 'ملاحظة الموظف';
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], collections: [],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150, total: 300 }], subtotal: 300, discount: 0, total: 300, date: '2026-12-10', notes: '', createdAt: now, updatedAt: now }],
  returns: [{
    id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'عميل',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 150, total: 150 }],
    subtotal: 150, discount: 0, total: 150, refundAmount: 150, date: '2026-12-11',
    notes: L.cancellationNotes(typed, 'العميل غيّر رأيه', '13/12/2026') + '\n' + L.cashKeptMarker(40),
    cancelled: true, cashNotReturned: 40, createdAt: now
  }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  trialStart: now
});

const row = (db.loadAllData().returns || [])[0] || {};
test('٨) بعد الحفظ والتحميل: المعروض نص الموظف بس', () => {
  assert.equal(L.visibleNotes(row), typed, 'المعروض: ' + JSON.stringify(L.visibleNotes(row)));
});

test('٩) والنص المخزَّن فيه الوسوم حرفياً (أثر تدقيق محفوظ)', () => {
  assert.match(String(row.notes || ''), /\[ملغي 13\/12\/2026\]/, 'وسم الإلغاء ضاع من النص المخزَّن');
  assert.match(String(row.notes || ''), /\[كاش لم يُرَد: 40\.00\]|\[كاش لم يُرَد/, 'وسم الكاش ضاع من النص المخزَّن');
});

test('١٠) والليبل بيقول الإلغاء من الأعمدة', () => {
  assert.match(L.cancellationLabel(row), /^ملغي /, 'الليبل: ' + L.cancellationLabel(row));
});


// ── الليبل من الأعمدة، ومش بيلتخم مع سطور المستخدم (مقاس المشرف ١٥ ديسمبر) ──
test('١١) الليبل من الأعمدة: ملاحظة فيها وسم في النص ووسم في الوسط وسطر مستخدم ⇒ السبب والتاريخ بس', () => {
  const row = {
    cancelled: true,
    cancelledAt: '13/12/2026',
    cancelReason: 'العميل غيّر رأيه',
    notes: 'ملاحظة أولى\n[ملغي بلا تاريخ] ده كلام المستخدم\n[ملغي 13/12/2026] العميل غيّر رأيه\n[كاش لم يُرَد: 40.00]\nسطر المستخدم الأخير'
  };
  assert.equal(L.cancellationLabel(row), 'ملغي 13/12/2026 — العميل غيّر رأيه', 'الليبل التخم: ' + L.cancellationLabel(row));
});

test('١٢) ولو الأعمدة فاضية (صف قديم) الليبل يقف عند آخر سطر الوسم', () => {
  const row = { cancelled: true, notes: 'سطر أول\n[ملغي 13/12/2026] غلط\n[ملغي بلا تاريخ] ده كلام المستخدم\nسطر أخير' };
  assert.equal(L.cancellationLabel(row), 'ملغي 13/12/2026 — غلط', 'الليبل التخم: ' + L.cancellationLabel(row));
});

console.log(`\nالنتيجة (الليبل): ${passed} ناجح · ${failed} فاشل\n`);

process.exit(failed > 0 ? 1 : 0);
