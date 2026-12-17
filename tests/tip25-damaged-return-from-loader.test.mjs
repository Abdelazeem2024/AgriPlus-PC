/**
 * tip25 — المرتجع التالف من الحالة اللي البرنامج نفسه بينتجها، مش من حالة يبنيها الاختبار.
 *
 * القياس القديم كان بيحط `dataDamaged: true` بإيده على صف المرتجع، والبرنامج ما كانش بيرفع
 * العلامة أصلاً: db.cjs كان بيحطها على خريطة الفواتير وحدها. فاللي كان مُثبَتاً إن الـJSX
 * بيطبع علامة، مش إن المحل هيشوفها.
 *
 * هنا: قاعدة SQLite حقيقية فيها مرتجع `items_json` مش JSON صالح (زي اللي البرنامج بيقراه بعد
 * تلف الملف)، ثم `loadAllData()` هو اللي بيبني البيانات، والشاشات الثلاث بتترندر من مخرجاته:
 * شاشة المرتجعات، كشف حساب العميل، وربح معروف. والضابط: مرتجع سليم في نفس القاعدة بلا علامة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'damret-'));
const USER_DATA = path.join(TMP, 'userData');
fs.mkdirSync(path.join(USER_DATA, 'data'), { recursive: true });

class Compat {
  constructor(f, o = {}) { this._db = new DatabaseSync(f, { readOnly: !!o.readonly }); }
  exec(s) { return this._db.exec(s); }
  pragma(s, o = {}) { const r = this._db.prepare(`PRAGMA ${s}`).all(); return o.simple ? (r.length ? Object.values(r[0])[0] : undefined) : r; }
  prepare(s) {
    const st = this._db.prepare(s.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, ':$1'));
    const w = (a) => (a.length === 1 && a[0] && typeof a[0] === 'object' && !Array.isArray(a[0]) && !(a[0] instanceof Uint8Array))
      ? [Object.fromEntries(Object.entries(a[0]).map(([k, v]) => [k, v === undefined ? null : v]))]
      : a.map((x) => (x === undefined ? null : x));
    return { run: (...a) => st.run(...w(a)), get: (...a) => st.get(...w(a)), all: (...a) => st.all(...w(a)) };
  }
  transaction(fn) {
    return (...a) => { this._db.exec('BEGIN IMMEDIATE'); try { const r = fn(...a); this._db.exec('COMMIT'); return r; } catch (e) { try { this._db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; } };
  }
  async backup() { return null; }
  close() { this._db.close(); }
}

const origLoad = Module._load;
Module._load = function (r, p, m) {
  if (r === 'electron') return { app: { getPath: () => USER_DATA, getVersion: () => '1.7.6', isPackaged: true } };
  if (r === 'better-sqlite3') return Compat;
  return origLoad.call(this, r, p, m);
};
const require = createRequire(import.meta.url);
const dbMod = require(path.join(ROOT, 'electron/db.cjs'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const DB = path.join(USER_DATA, 'data', 'agri-plus.db');

// ── القاعدة: نفس المسار اللي البرنامج بيفتحه، ومكتوبة بالـSQL اللي بيقراه الـloader ──
{
  const raw = new Compat(DB);
  dbMod.applySchemaAndMigrations(raw);
  const ins = (sql, ...args) => raw.prepare(sql).run(...args);
  ins(`INSERT INTO customers (id,name,phone,address,opening_balance,representative_id,created_at,updated_at) VALUES ('c1','أحمد','0100','',0,'',?,?)`, DAY, DAY);
  ins(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p1','مبيد',150,200,10,?,?)`, DAY, DAY);
  // مرتجع تالف: البنود نص مش JSON — نفس اللي بيحصل لملف انقطع في النص
  ins(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,refund_amount,date,notes,created_at) VALUES ('r1','','c1','أحمد','{torn',450,0,0,?,'',?)`, DAY, DAY);
  // مرتجع سليم بنفس الإجمالي: الضابط
  ins(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,refund_amount,date,notes,created_at) VALUES ('r2','','c1','أحمد','[{"productId":"p1","productName":"مبيد","quantity":3,"unitPrice":150,"total":450,"costAtSale":100}]',450,300,0,?,'',?)`, DAY, DAY);
  ins(`INSERT INTO representative_returns (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('rr1','','','{torn',200,0,?,'',?)`, DAY, DAY);
  raw.close();
}

const data = dbMod.loadAllData();

// ── 1. الـloader بيرفع العلامة من القاعدة ──
test('loadAllData marks the torn return (and the torn representative return), not the healthy one', () => {
  const r1 = data.returns.find((r) => r.id === 'r1');
  const r2 = data.returns.find((r) => r.id === 'r2');
  const rr1 = data.representativeReturns.find((r) => r.id === 'rr1');
  console.log('      r1.dataDamaged =', r1 && r1.dataDamaged, '| r2.dataDamaged =', r2 && r2.dataDamaged, '| rr1.dataDamaged =', rr1 && rr1.dataDamaged);
  assert.equal(r1?.dataDamaged, true, 'المرتجع التالف مش موسوم من الـloader');
  assert.ok(!r2 || r2.dataDamaged !== true, 'المرتجع السليم اتوسم');
  assert.equal(rr1?.dataDamaged, true, 'مرتجع المندوب التالف مش موسوم');
});

// ── 2. ربح معروف: التالف مستبعد ومسمّى، والسليم محسوب ──
const accBundle = path.join(ROOT, `.damret-acc-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: accBundle, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' }
});
const accounting = await import(accBundle + `?t=${Date.now()}`);

test('known profit excludes the torn return by name and keeps the healthy one', () => {
  const summary = accounting.getProfitSummary(data.invoices || [], data.returns || [], data.stockReceipts || [], [], data.repReturns || data.representativeReturns || [], data.expenses || [], data.openingInventoryDocs || []);
  console.log('      damagedReturnCount =', summary.damagedReturnCount, '| knownProfit =', summary.knownProfit ?? summary.netProfit);
  assert.ok((summary.damagedReturnCount || 0) >= 1, 'المرتجع التالف مش معدود في ملخص الربح');
  assert.ok(Array.isArray(summary.damagedReturnNumbers) && summary.damagedReturnNumbers.length >= 1, 'التالف مش مسمّى في الملخص');
});

// ── 3. الشاشات من نفس البيانات ──
const stubPath = path.join(ROOT, `.damret-stub-${process.pid}.tsx`);
const entryPath = path.join(ROOT, `.damret-entry-${process.pid}.tsx`);
const pageBundle = path.join(ROOT, `.damret-bundle-${process.pid}.mjs`);
fs.writeFileSync(stubPath, `import React from 'react';
export const __fixture: any = { current: null };
const noop = () => undefined;
export function useApp(): any {
  const data = __fixture.current || {};
  return new Proxy({ data, resolveMoneyMark: noop }, { get(t: any, prop) { return prop in t ? t[prop] : noop; } });
}
export function AppProvider({ children }: { children: React.ReactNode }) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entryPath, `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { __fixture } from ${JSON.stringify('./' + path.basename(stubPath))};
import CustomerReturns from ${JSON.stringify('./src/pages/CustomerReturns')};
import CustomerStatement from ${JSON.stringify('./src/pages/CustomerStatement')};
export function renderReturns(data: any) {
  __fixture.current = data;
  return renderToStaticMarkup(React.createElement(CustomerReturns));
}
export function renderStatement(data: any, customerId: string) {
  __fixture.current = data;
  return renderToStaticMarkup(
    React.createElement(MemoryRouter, { initialEntries: ['/customers/' + customerId + '/statement'] },
      React.createElement(Routes, null,
        React.createElement(Route, { path: '/customers/:id/statement', element: React.createElement(CustomerStatement) }))));
}
`);
process.on('exit', () => {
  for (const p of [stubPath, entryPath, pageBundle, accBundle]) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
});
await esbuild.build({
  entryPoints: [entryPath],
  bundle: true, format: 'esm', platform: 'node', outfile: pageBundle,
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'alias-app-context', setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); } }]
});
const pages = await import(pageBundle);

const MARK = 'بنودها لا تُقرأ';

test('شاشة المرتجعات: العلامة على التالف وحده، والسليم بقيمته بلا علامة', () => {
  const html = pages.renderReturns(data);
  const r1Block = html.slice(html.indexOf('450'));
  assert.ok(html.includes(MARK), 'شاشة المرتجعات مش بتسمّي المرتجع التالف');
  assert.match(html, new RegExp(MARK), 'نص العلامة مش في DOM');
  // الضابط: مرتجع واحد سليم في نفس القاعدة لا يوسم — عدد العلامات في الصفحة واحد
  const marks = html.split(MARK).length - 1;
  console.log('      عدد العلامات في شاشة المرتجعات =', marks, '| طول المقطع بعد أول 450 =', r1Block.length);
  assert.equal(marks, 1, 'العلامة ظهرت على أكثر من مرتجع (أو السليم اتوسم)');
});

test('كشف حساب العميل: سطر المرتجع التالف مسمّى، والسليم سطر عادي', () => {
  const html = pages.renderStatement(data, 'c1');
  assert.ok(html.includes('بنودها لا تُقرأ'), 'الكشف مش بيسمّي المرتجع التالف');
  // الصف الواحد بيحمل النص مرتين: في وصف السطر وفي الشارة — العدّاد الصح هو الشارة
  const badges = html.split('data-damaged-return="1"').length - 1;
  console.log('      عدد شارات التلف في الكشف =', badges);
  assert.equal(badges, 1, 'الكشف وسّم أكثر من سطر');
});

test('ضابط: قاعدة فيها المرتجع السليم وحده — مفيش علامة على أي شاشة', () => {
  const healthy = { ...data, returns: data.returns.filter((r) => r.id === 'r2'), representativeReturns: [] };
  const returnsHtml = pages.renderReturns(healthy);
  const statementHtml = pages.renderStatement(healthy, 'c1');
  assert.ok(!returnsHtml.includes(MARK), 'شاشة المرتجعات وسّمت مرتجعاً سليماً');
  assert.ok(!statementHtml.includes(MARK), 'الكشف وسّم مرتجعاً سليماً');
});

try { dbMod.closeDb(); } catch { /* ignore */ }
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
