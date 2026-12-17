/**
 * tip30-كتّاب-صامتون: تلاتة كتّاب/قرّاء صغيّرين كانوا بيقولوا «صفر/فاضي» بدل ما يسمّوا المجهول.
 *
 * ١) `backfillLegacyReturnCosts`: ترحيل قاعدة قديمة بلا `total_cost` كان بيعمل `JSON.parse` بنفسه
 *    (مش `readJsonCellEx`)، ويكتب `total_cost = 0` بلا `cost_unknown` لمرتجع بنوده مش مقروءة.
 * ٢) `readMoneyMarks`: `meta` تالف ⇒ `[]` — علامات الفلوس تختفي بلا كلمة.
 * ٣) `invoiceRowUnknownReason`: كانت بترجع بدري على `unreadableAmount` وتسكت عن المرتجع المرتبط.
 *
 * القياس على قاعدة بالشكل القديم (بلا عمود `total_cost`) — مش على حالة مصنوعة في الذاكرة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { spawnSync } from 'node:child_process';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// ── ١) الترحيل على قاعدة قديمة ─────────────────────────────────────────────
// نبني القاعدة بالشكل القديم بنفس `initDatabase` (اللي بيعمل الميجريشن)، ثم نرجّع الجدول
// لشكله القديم (بلا total_cost) ونشغّل الميجريشن تاني — نفس المسار اللي بيشتغل عند العميل.
const { db, userData } = loadDbModule({ tag: 'legacy-return-cost' });
const handle = db.initDatabase();
const OLD = '2026-12-01T09:00:00.000Z';
db.saveAllData(basePayload({
  returns: [{
    id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 450, total: 450, costAtSale: 100 }],
    total: 450, refundAmount: 450, totalCost: 100, date: '2026-12-09', notes: '', createdAt: OLD, updatedAt: OLD
  }]
}), { replaceAll: true, fullRestore: true });

handle.exec('DROP TABLE returns');
handle.exec(`CREATE TABLE returns (
  id TEXT PRIMARY KEY, invoice_id TEXT, customer_id TEXT, customer_name TEXT,
  items_json TEXT NOT NULL DEFAULT '[]', total REAL DEFAULT 0, refund_amount REAL DEFAULT 0,
  date TEXT NOT NULL, notes TEXT DEFAULT '', created_at TEXT NOT NULL
)`);
// مرتجع بنوده تالفة في قاعدة قديمة بلا عمود total_cost
handle.prepare("INSERT INTO returns (id, invoice_id, customer_id, customer_name, items_json, total, refund_amount, date, notes, created_at) VALUES ('r1','i1','c1','مزارع','[{ \"productId\": ',450,450,'2026-12-09','',?)").run(OLD);
// ومرتجع سليم بند تكلفته معروفة — الضابط
handle.prepare("INSERT INTO returns (id, invoice_id, customer_id, customer_name, items_json, total, refund_amount, date, notes, created_at) VALUES ('r2','i1','c1','مزارع',?,300,300,'2026-12-08','',?)")
  .run(JSON.stringify([{ productId: 'p1', quantity: 2, total: 300, costAtSale: 100 }]), OLD);

const colsBefore = handle.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('returns') WHERE name = 'total_cost'").get();
console.log('      قبل الميجريشن: عمود total_cost موجود؟', Number(colsBefore.n) > 0);

// إعادة تشغيل الميجريشن لازم تكون في عملية جديدة (موديول جديد) على نفس الملف — زي ما بيحصل عند العميل.
const runner = path.join(os.tmpdir(), `migrate-runner-${process.pid}.mjs`);
fs.writeFileSync(runner, `import { loadDbModule } from ${JSON.stringify(path.join(ROOT, 'tests/helpers/db-harness.mjs'))};
const { db } = loadDbModule({ userData: process.env.UD });
db.initDatabase();
const h = db.initDatabase();
const returns = h.prepare('SELECT id, total_cost, cost_unknown FROM returns ORDER BY id').all();
h.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('ambiguous_money_marks', ?)").run('[{ "table": "invoices", "id": "i1", "fields": ');
const loaded = db.loadAllData();
console.log('RESULT ' + JSON.stringify({
  returns,
  moneyMarks: loaded.moneyMarks || [],
  marksDamage: (loaded.damagedJsonCells || []).filter((c) => c && c.field === 'moneyMarks')
}));
`);
const run = spawnSync(process.execPath, [runner], { encoding: 'utf8', env: { ...process.env, UD: userData } });
process.on('exit', () => { try { fs.unlinkSync(runner); } catch { /* ignore */ } });
const line = String(run.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
assert.ok(line, 'عملية الميجريشن ما رجّعتش نتيجة: ' + String(run.stderr || '').slice(0, 400));
const R = JSON.parse(line.slice('RESULT '.length));
const r1 = R.returns.find((x) => x.id === 'r1');
const r2 = R.returns.find((x) => x.id === 'r2');
console.log('      بعد الترحيل: r1 =', JSON.stringify(r1), '| r2 =', JSON.stringify(r2));

test('المرتجع التالف في الترحيل: total_cost = NULL مش صفر', () => {
  assert.ok(r1, 'الصف مش موجود');
  assert.equal(r1.total_cost, null, 'الترحيل كتب رقماً من قراءة فاشلة: ' + JSON.stringify(r1));
});

test('المرتجع التالف في الترحيل: cost_unknown = 1 (الوسم مكتوب)', () => {
  assert.equal(Number(r1.cost_unknown), 1, 'الوسم مش مكتوب: ' + JSON.stringify(r1));
});

test('الضابط: مرتجع سليم الترحيل بيحسب تكلفته ومش بيوسمه', () => {
  assert.equal(Number(r2.total_cost), 200, 'التكلفة المحسوبة: ' + JSON.stringify(r2));
  assert.ok(r2.cost_unknown === null || r2.cost_unknown === undefined, 'وسم على مرتجع سليم: ' + JSON.stringify(r2));
});

// ── ٢) علامات الفلوس: meta تالف بيتسمّى ────────────────────────────────────
console.log('      علامات الفلوس: moneyMarks =', JSON.stringify(R.moneyMarks), '| تلف مسمّى =', JSON.stringify(R.marksDamage).slice(0, 160));

test('meta تالف لعلامات الفلوس ⇒ الخسارة مسمّاة (مش [] بصمت)', () => {
  assert.equal(R.moneyMarks.length, 0, 'العلامات اترجعت من نص تالف');
  assert.equal(R.marksDamage.length, 1, 'التلف مش مسمّى في damagedJsonCells');
  assert.equal(R.marksDamage[0].table, 'meta');
  assert.match(String(R.marksDamage[0].error || ''), /علامات الفلوس/, 'السبب مش مسمّى: ' + R.marksDamage[0].error);
});

// ── ٣) سبب «غير معروف» بيسمّي الاتنين ─────────────────────────────────────
const stub = path.join(os.tmpdir(), `profits-stub-${process.pid}.tsx`);
fs.writeFileSync(stub, `import React from 'react';
export const __fixture: any = { current: null };
const noop = () => undefined;
export function useApp(): any {
  const data = __fixture.current || {};
  return new Proxy({ data }, { get(t: any, prop) { return prop in t ? t[prop] : noop; } });
}
export function AppProvider({ children }: { children: React.ReactNode }) { return React.createElement(React.Fragment, null, children); }
export const appAlert = noop; export const appConfirm = () => true;
`);
// الباندل جوه الشجرة عشان `react` يتحل من node_modules (نفس نمط التستات التانية)
const out = path.join(ROOT, `.profits-bundle-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/pages/Profits.tsx')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  jsx: 'automatic', external: ['react', 'react-dom'],
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  plugins: [{
    name: 'stub-app',
    setup(b) {
      // الشاشة بتستورد المتجر والحوارات — بنستبدلهم بواقف واحد (الاختبار بيقيس دالة نقية)
      b.onResolve({ filter: /(AppContext|dialogs)$/ }, () => ({ path: stub }));
    }
  }]
});
const P = await import(out);
process.on('exit', () => { for (const f of [stub, out]) { try { fs.unlinkSync(f); } catch { /* ignore */ } } });

const both = P.invoiceRowUnknownReason({ unknownLines: 0, unreadableAmount: true, linkedUnknownReturns: 2 });
const onlyUnreadable = P.invoiceRowUnknownReason({ unknownLines: 0, unreadableAmount: true, linkedUnknownReturns: 0 });
const onlyReturns = P.invoiceRowUnknownReason({ unknownLines: 0, unreadableAmount: false, linkedUnknownReturns: 1 });
console.log('      الاتنين ⇒', JSON.stringify(both));

test('فاتورة مبلغها غير مقروء وعندها مرتجع مجهول ⇒ السبب بيسمّي الاتنين', () => {
  assert.match(both, /غير مقروء/, 'ما سمّاش المبلغ: ' + both);
  assert.match(both, /2 مرتجع مرتبط/, 'سكت عن المرتجع المرتبط: ' + both);
});

test('مبلغ غير مقروء لوحده ⇒ بيسمّيه بلا زيادة', () => {
  assert.match(onlyUnreadable, /غير مقروء/);
  assert.ok(!/مرتجع مرتبط/.test(onlyUnreadable), 'اخترع سبب مش موجود: ' + onlyUnreadable);
});

test('مرتجع مرتبط لوحده ⇒ بيسمّيه', () => {
  assert.match(onlyReturns, /1 مرتجع مرتبط/, 'ما سمّاش المرتجع: ' + onlyReturns);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
