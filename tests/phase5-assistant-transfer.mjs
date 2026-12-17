/**
 * حارس قاعدة المالك ١٤:٣٢ — المساعد ناقل فقط
 * «هو ناقل فقط، ما يعطي معلومات غير دقيقة أو غير صحيحة.»
 *
 * تلات قواعد، كل واحدة ليها تأكيد هنا:
 *   ق١) مفيش رقم ما اتقراش من الداتا. ممنوع أي حساب على قيمة غير مقروءة، وممنوع رقم يطلع للمالك كأنه كامل وهو ناقص.
 *   ق٢) مش فاهم ⇒ «مش فاهم»، مش نية قريبة بثقة.
 *   ق٣) فشل قراءة ⇒ يقول فشل (حارسه `phase5-M95-query-error-visible`).
 *
 * نوع الحارس: بيشغّل المنتج — بينادي `understandAndExecute` من `src/lib/aiEngine.ts`.
 * التشغيل من جذر الشجرة: node tests/phase5-assistant-transfer.mjs
 *
 * الحالات اللي كشفها القائد على `20c95f9b` + باتش الخمسة:
 *   «مين العملاء اللي عليهم أقل من 50» ⇒ «لم أجد عميلاً أو مندوباً بهذا الاسم» (ق٢)
 *   «كمية المطر في أسوان» ⇒ بيرد بـ«المنتجات المتاحة بالمخزون» (ق٢)
 *   فاتورة إجماليها غير مقروء ⇒ «إجمالي المبيعات … NaN ج.م» (ق١)
 *   عميل رصيده غير مقروء ⇒ بيتشال من الإجمالي بالسكوت (ق١)
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const out = path.join(os.tmpdir(), `agri-1432-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/aiEngine.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error'
});
const { understandAndExecute } = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const NOW = new Date(2026, 11, 11, 12, 0, 0);
const cust = (id, name, ob) => ({ id, name, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: ob, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
const inv = (id, num, cid, cname, date, total) => ({ id, number: num, customerId: cid, customerName: cname, items: [], subtotal: total, discount: 0, total, notes: '', date, createdAt: date + 'T10:00:00Z', updatedAt: date + 'T10:00:00Z' });
const data = (customers, invoices = []) => ({
  customers, representatives: [], products: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], invoices,
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' },
  auditLogs: [], trialStart: '2026-01-01'
});
const ask = (t, d) => understandAndExecute(t, d, { now: NOW });
const all = (r) => [r.title, r.summary, r.periodLabel, ...(r.stats || []).map(s => `${s.label} ${s.value}`)].filter(Boolean).join(' | ');

const NOT_UNDERSTOOD = /مش فاهم|لم أفهم|مش قادر أفهم|مقدرتش أفهم/;
const NAME_UNREAD = /غير مقروء|غير معروف|مجهول|مش مقروء/;

test('ق١ · فاتورة إجماليها غير مقروء: ممنوع NaN على الشاشة', () => {
  const d = data([cust('c1', 'أحمد', 0)], [inv('i2', 'INV-2', 'c1', 'أحمد', '2026-12-01', 'غير مقروء')]);
  const r = ask('مبيعات الشهر', d);
  assert.doesNotMatch(all(r), /NaN/, `المساعد طلع NaN للمالك: «${all(r)}»`);
});

test('ق١ · فاتورة إجماليها غير مقروء: الرقم ما يتقالش كأنه كامل', () => {
  const d = data([cust('c1', 'أحمد', 0)], [inv('i2', 'INV-2', 'c1', 'أحمد', '2026-12-01', 'غير مقروء')]);
  const r = ask('مبيعات الشهر', d);
  assert.match(all(r), NAME_UNREAD, `المساعد طلع إجمالي بلا ما يسمّي الفاتورة اللي قيمتها مش مقروءة: «${all(r)}»`);
});

test('ق١ · عميل رصيده غير مقروء: ما يتشالش من الإجمالي بالسكوت', () => {
  const d = data([cust('c1', 'أحمد', 30), cust('c2', 'بدر', 'غير مقروء')], [inv('i1', 'INV-1', 'c1', 'أحمد', '2026-12-01', 100)]);
  const r = ask('رصيد العملاء', d);
  assert.match(all(r), NAME_UNREAD, `المساعد جمع الإجمالي وسكت عن بدر اللي رصيده مش مقروء: «${all(r)}»`);
});

test('ق٢ · «مين العملاء اللي عليهم أقل من 50»: مش سؤال عن اسم', () => {
  const d = data([cust('c1', 'أحمد', 30), cust('c2', 'بدر', 500)]);
  const r = ask('مين العملاء اللي عليهم أقل من 50', d);
  const t = all(r);
  assert.doesNotMatch(t, /لم أجد عميلاً/, `ردّ على سؤال شرط بأنه مفيش عميل بالاسم ده: «${t}»`);
  const answeredRight = r.understood && /أحمد/.test(t) && !/بدر/.test(t);
  assert.ok(answeredRight || NOT_UNDERSTOOD.test(t), `مش رد صح ومش قال مش فاهم: «${t}»`);
});

test('ق٢ · سؤال برّه المحل: «مش فاهم» مش نية قريبة', () => {
  const d = data([cust('c1', 'أحمد', 30)]);
  const r = ask('كمية المطر في أسوان', d);
  const t = all(r);
  assert.ok(!r.understood || NOT_UNDERSTOOD.test(t), `رد بثقة على سؤال مش فاهمه: «${t}»`);
});
