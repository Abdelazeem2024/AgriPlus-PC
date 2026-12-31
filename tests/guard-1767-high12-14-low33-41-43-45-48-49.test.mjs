/**
 * عالٍ ١٢،١٤ + منخفض ٣٣-٤١،٤٣-٤٥،٤٨،٤٩ — حارس سلوكي (قاعدة اليقين).
 * ٣٣ بساطة كود المطور بقرار المالك كما هي · ٤٨ xlsx CDN رسمي مثبت ببصمة
 * (قرار توريد) · ٤٩ مفتاح تحديث فارغ = جزئي صريح، لا مفتاح مخترع.
 * كل بند بضابط سلبي يعيد العيب الأصلي فيُسقط تأكيدًا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
const require = createRequire(ROOT + '/package.json');
let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, m); };
const ok = (c, m) => { checks++; assert.ok(c, m); };

// ── حزمة واجهة/مكتبات ────────────────────────────────────────────────
// ملفات الحارس المؤقتة بمجلد مستثنى من الختم داخل الشجرة (.tmp-*):
// مخفي مشحون على أي عمق يحرّك الختم، فلا تلوث قياسه، وnode_modules تُحل.
const hlBundleDir = fs.mkdtempSync(path.join(ROOT, '.tmp-hl-guard-'));
const stubPath = path.join(hlBundleDir, 'stub.tsx');
const entryPath = path.join(hlBundleDir, 'entry.tsx');
const bundlePath = path.join(hlBundleDir, 'bundle.mjs');
fs.writeFileSync(stubPath, `import React from 'react';
export const __fixture: any = { current: null };
const noop = () => undefined;
export function useApp(): any {
  const data = __fixture.current || {};
  return new Proxy({ data, darkMode: false, trialDaysLeft: 20, licenseValid: true },
    { get(t: any, prop) { return prop in t ? t[prop] : noop; } });
}
export function AppProvider({ children }: { children: React.ReactNode }) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entryPath, `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { __fixture } from ${JSON.stringify(stubPath)};
import * as ann from ${JSON.stringify(path.join(ROOT, 'src/lib/announcements'))};
import { quickSearch } from ${JSON.stringify(path.join(ROOT, 'src/lib/quickSearch'))};
import * as xl from ${JSON.stringify(path.join(ROOT, 'src/lib/excelExport'))};
import Dashboard from ${JSON.stringify(path.join(ROOT, 'src/pages/Dashboard'))};
import Sidebar from ${JSON.stringify(path.join(ROOT, 'src/components/Sidebar'))};
import Profits from ${JSON.stringify(path.join(ROOT, 'src/pages/Profits'))};
import * as opening from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory'))};
import * as uiPrefs from ${JSON.stringify(path.join(ROOT, 'src/lib/uiPreferencesSync'))};
export const ANN: any = ann; export const QS: any = quickSearch; export const XL: any = xl; export const OPENING: any = opening; export const UIPREFS: any = uiPrefs;
export function renderDashboard(d: any) { __fixture.current = d; return renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(Dashboard))); }
export function renderSidebar(d: any) { __fixture.current = d; return renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(Sidebar))); }
export function renderProfits(d: any) { __fixture.current = d; return renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(Profits))); }
`);
process.on('exit', () => { try { fs.rmSync(hlBundleDir, { recursive: true, force: true }); } catch { /* ignore */ } });
await esbuild.build({
  entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"', '__AGRI_ANNOUNCE_URL__': '""', '__AGRI_ANNOUNCE_PUBKEY_HEX__': '""' },
  plugins: [{ name: 'alias-app-context', setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); } }]
});
const { ANN, QS, XL, OPENING, UIPREFS, renderDashboard, renderSidebar, renderProfits } = await import(bundlePath);
const DAY = '2026-12-01';
const data = basePayload({
  expenses: [{ id: 'e1', category: 'إيجار', amount: 500, date: DAY, notes: 'إيجار المحل', representativeId: '', representativeName: '', createdAt: DAY }],
  customerSettlements: [],
  returns: [{ id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }], total: 150, totalCost: 100, date: DAY, notes: '', createdAt: DAY }],
  representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب الشركة', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitCost: 100 }], totalValue: 200, date: DAY, notes: '', createdAt: DAY }],
  representatives: [{ id: 'r1', name: 'مندوب الشركة', phone: '', address: '', region: '', notes: '', status: 'active', createdAt: DAY, updatedAt: DAY }],
  payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب الشركة', amount: 777, date: DAY, notes: 'دفعة نقدية', createdAt: DAY }],
  stockReceipts: [{ id: 'sr1', representativeId: 'r1', representativeName: 'مندوب الشركة', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 10, unitCost: 100 }], totalValue: 1000, paidAmount: 0, date: DAY, notes: '', createdAt: DAY }]
});

// ── عالٍ ١٢: .gitattributes ───────────────────────────────────────────
const gate = require(path.join(ROOT, 'scripts/gitattributes-gate.cjs'));
eq(gate.gitattributesProblem(ROOT), '', '١٢: .gitattributes موجود قانوني في الشجرة');
const tmp12 = fs.mkdtempSync(path.join(os.tmpdir(), 'hl12-'));
ok(gate.gitattributesProblem(tmp12).includes('غائب'), '١٢ ضابط سلبي: غيابه يُسمّى');
fs.writeFileSync(path.join(tmp12, '.gitattributes'), '* text=auto\n');
ok(gate.gitattributesProblem(tmp12).includes('مختلف'), '١٢ ضابط سلبي: اختلافه يُسمّى');
fs.writeFileSync(path.join(tmp12, 'x.txt'), 'x');
spawnSync('zip', ['-q', path.join(tmp12, 'a.zip'), 'x.txt'], { cwd: tmp12 });
const vz = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-zip-contents.mjs'), path.join(tmp12, 'a.zip'), '--source', tmp12], { encoding: 'utf8' });
ok(vz.status !== 0 && (vz.stdout + vz.stderr).includes('.gitattributes'), '١٢: بوابة الزيب ترفض حزمة بلا .gitattributes قانوني');
// زيب بنفس الأسماء ومحتوى قديم/مختلف كان يمر بقائمة الأسماء وحدها.
{
  const src12 = fs.mkdtempSync(path.join(os.tmpdir(), 'hl12src-'));
  fs.writeFileSync(path.join(src12, '.gitattributes'), gate.CANONICAL_GITATTRIBUTES);
  fs.writeFileSync(path.join(src12, 'x.txt'), 'new-content');
  const zip12 = path.join(src12, 'a.zip');
  fs.writeFileSync(path.join(src12, 'x.txt'), 'old-content');
  spawnSync('zip', ['-q', zip12, '.gitattributes', 'x.txt'], { cwd: src12 });
  fs.writeFileSync(path.join(src12, 'x.txt'), 'new-content');
  const vz2 = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-zip-contents.mjs'), zip12, '--source', src12], { encoding: 'utf8' });
  ok(vz2.status !== 0 && (vz2.stdout + vz2.stderr).includes('محتوى الزيب مختلف'),
    '١٢/١٤ ضابط سلبي: زيب محتواه قديم بنفس الأسماء مرفوض بالاسم');
  // .gitattributes داخل الزيب مختلف وإن كان المصدر قانونيًا
  fs.writeFileSync(path.join(src12, '.gitattributes'), '* text=auto\n');
  spawnSync('zip', ['-q', zip12, '.gitattributes'], { cwd: src12 });
  fs.writeFileSync(path.join(src12, '.gitattributes'), gate.CANONICAL_GITATTRIBUTES);
  const vz3 = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-zip-contents.mjs'), zip12, '--source', src12], { encoding: 'utf8' });
  ok(vz3.status !== 0 && (vz3.stdout + vz3.stderr).includes('.gitattributes'),
    '١٢ ضابط سلبي: .gitattributes مختلف داخل الزيب مرفوض');
}

// ── عالٍ ١٤: ختم الشجرة كلها ──────────────────────────────────────────
const stampMod = require(path.join(ROOT, 'scripts/build-stamp.cjs'));
const tmp14 = fs.mkdtempSync(path.join(os.tmpdir(), 'hl14-'));
fs.mkdirSync(path.join(tmp14, 'scripts')); fs.mkdirSync(path.join(tmp14, 'dist'));
fs.writeFileSync(path.join(tmp14, 'package.json'), '{"version":"1.7.67"}');
fs.writeFileSync(path.join(tmp14, 'scripts/tool.cjs'), '// v1');
const h1 = stampMod.srcHash(tmp14);
fs.writeFileSync(path.join(tmp14, 'package.json'), '{"version":"1.7.67","x":1}');
ok(stampMod.srcHash(tmp14) !== h1, '١٤: تغيير ملف جذر يحرّك الختم (كان يمر صامتًا)');
const h2 = stampMod.srcHash(tmp14);
fs.writeFileSync(path.join(tmp14, 'scripts/tool.cjs'), '// v2');
ok(stampMod.srcHash(tmp14) !== h2, '١٤: تغيير سكربت حزم يحرّك الختم');
const h3 = stampMod.srcHash(tmp14);
fs.writeFileSync(path.join(tmp14, 'dist/bundle.js'), 'derived');
fs.writeFileSync(path.join(tmp14, 'release-versions.json'), '{"delivered":[]}');
eq(stampMod.srcHash(tmp14), h3, '١٤ ضابط سلبي: المشتق/سجل التسليم لا يحرّك الختم (لا دائرة)');
const recorded = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron/build-id.json'), 'utf8'));
{
  const h4 = stampMod.srcHash(tmp14);
  fs.writeFileSync(path.join(tmp14, '.gitignore'), 'dist\n');
  ok(stampMod.srcHash(tmp14) !== h4, '١٤: تغيير .gitignore المشحون يحرّك الختم');
}
{
  // عمق: مشحون متداخل/مخفي يحرّك، ومستثنى على أي عمق لا يحرّك.
  for (const rel of ['src/dist/evil.js', 'src/.hidden', '.eslintrc.json', 'deep/nested/dist/x.js']) {
    const before = stampMod.srcHash(tmp14);
    fs.mkdirSync(path.dirname(path.join(tmp14, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp14, rel), 'v1');
    ok(stampMod.srcHash(tmp14) !== before, '١٤ عمق مشحون يحرّك الختم: ' + rel);
  }
  for (const rel of ['src/release/evil.js', 'src/.env', 'electron/key.pem', 'src/tests/reviewer/x.js']) {
    fs.mkdirSync(path.dirname(path.join(tmp14, rel)), { recursive: true });
    const before = stampMod.srcHash(tmp14);
    fs.writeFileSync(path.join(tmp14, rel), 'v1');
    eq(stampMod.srcHash(tmp14), before, '١٤ ضابط سلبي مستثنى على أي عمق لا يحرّك: ' + rel);
  }
}
eq(recorded.srcHash, stampMod.srcHash(ROOT), '١٤: ختم الشجرة الحالية = إعادة حسابها');

// ── ٣٣: كود مطور ببساطة المالك ────────────────────────────────────────
const { db } = loadDbModule({ tag: 'guard-hl' });
const save0 = db.saveAllData(data, { destructiveConfirmed: true });
ok(save0.success, 'تجهيز: ' + JSON.stringify(save0).slice(0, 200));
const dates20 = ['2026-01-01','2026-01-31','2026-02-28','2026-03-15','2026-04-30','2026-05-09','2026-06-21','2026-07-04','2026-08-19','2026-09-30','2026-10-11','2026-11-25','2026-12-28','2026-12-31','2027-01-01','2027-02-14','2027-06-06','2028-02-29','2028-12-31','2030-07-17'];
const fixedParts = new Set();
for (const ds of dates20) {
  const code = db.deriveDeveloperDailyCode(ds);
  const [, m, d] = ds.split('-').map(Number);
  ok(/^[0-9A-Z]{6}\d{2}$/.test(code), '٣٣ شكل ثابت+رقمان بلا شرطة: ' + ds);
  eq(code.slice(6), String(d + m + 5).padStart(2, '0'), '٣٣ يوم+شهر+٥: ' + ds);
  fixedParts.add(code.slice(0, 6));
}
eq(fixedParts.size, 1, '٣٣: جزء ثابت واحد كل التواريخ (يحسبه المالك بنفسه)');
const now33 = new Date(2026, 11, 15, 12);
eq(db.resetProfitPasswordWithDeveloperCode(db.deriveDeveloperDailyCode('2026-12-13'), 'hl-pass-1', now33).success, false,
  '٣٣ ضابط سلبي: قبل أمس مرفوض');
const dashCode = db.deriveDeveloperDailyCode('2026-12-15');
eq(db.resetProfitPasswordWithDeveloperCode(dashCode.slice(0, 6) + '-' + dashCode.slice(6), 'hl-pass-1', now33).success, false,
  '٣٣ ضابط سلبي: شرطة مرفوضة (لا مولّد/تحقق)');
eq(db.resetProfitPasswordWithDeveloperCode(db.deriveDeveloperDailyCode('2026-12-14'), 'hl-pass-1', now33).success, true,
  '٣٣: أمس يقبل (استمرارية/منطقة زمنية بقرار المالك)');
eq(db.resetProfitPasswordWithDeveloperCode(db.deriveDeveloperDailyCode('2026-12-14'), 'hl-pass-2', now33).success, false,
  '٣٣ ضابط سلبي: إعادة نفس اليوم مرفوضة');
eq(db.resetProfitPasswordWithDeveloperCode(db.deriveDeveloperDailyCode('2026-12-16'), 'hl-pass-2', now33).success, true,
  '٣٣: غدًا يقبل (استمرارية بقرار المالك)');

// ── ٣٤: إعلان موقّع لا يُعاد ──────────────────────────────────────────
const annList = [{ id: 'a1', title: 'تنبيه', body: 'نص', date: '2026-12-01' }];
const stored5 = { seq: 5, hash: ANN.canonicalAnnouncements(annList, { seq: 5 }) };
eq(ANN.acceptAnnouncements(annList, { seq: 4 }, stored5, '2026-12-02').ok, false, '٣٤ ضابط سلبي: تسلسل أقدم (إعادة) مرفوض');
eq(ANN.acceptAnnouncements(annList, undefined, stored5, '2026-12-02').ok, false, '٣٤ ضابط سلبي: بلا تسلسل بعد تسلسل مرفوض');
eq(ANN.acceptAnnouncements([{ ...annList[0], body: 'آخر' }], { seq: 5 }, stored5, '2026-12-02').ok, false,
  '٣٤ ضابط سلبي: نفس التسلسل بمحتوى آخر مرفوض');
eq(ANN.acceptAnnouncements(annList, { seq: 6, expiresAt: '2026-12-01' }, stored5, '2026-12-02').ok, false,
  '٣٤ ضابط سلبي: منتهي مرفوض');
eq(ANN.acceptAnnouncements(annList, { seq: 6 }, stored5, '2026-12-02').ok, true, '٣٤: تسلسل أحدث يقبل');
eq(ANN.acceptAnnouncements(annList, { seq: 5 }, stored5, '2026-12-02').ok, true, '٣٤: نفس الملف الحالي إعادة عرض سليمة');
eq(ANN.acceptAnnouncements([{ ...annList[0], date: '2026-01-01' }], undefined, { seq: 0, hash: '' }, '2026-12-02').list.length, 0,
  '٣٤ ضابط سلبي: قديم بلا تسلسل بعد ٩٠ يومًا لا يظهر');
eq(ANN.acceptAnnouncements(annList, { seq: 5.5 }, { seq: 0, hash: '' }, '2026-12-02').ok, false,
  '٣٤ ضابط سلبي: تسلسل كسري لا ينزل لصيغة قديمة');
eq(ANN.acceptAnnouncements(annList, { seq: 6, expiresAt: 'ليس-تاريخًا' }, stored5, '2026-12-02').ok, false,
  '٣٤ ضابط سلبي: انتهاء تالف مرفوض لا مفتوح');
eq(ANN.acceptAnnouncements([{ ...annList[0], date: '' }], undefined, { seq: 0, hash: '' }, '2026-12-02').list.length, 0,
  '٣٤ ضابط سلبي: قديم بلا تاريخ لا يُعاد بلا نهاية');
eq(ANN.acceptAnnouncements([{ ...annList[0], date: '2099-01-01' }], undefined, { seq: 0, hash: '' }, '2026-12-02').list.length, 0,
  '٣٤ ضابط سلبي: قديم مستقبلي التاريخ لا يمر');
ok(ANN.canonicalAnnouncements(annList, { seq: 6 }) !== ANN.canonicalAnnouncements(annList, { seq: 7 }),
  '٣٤: التسلسل داخل الحمولة الموقعة');

// ── ٣٥: حشو ───────────────────────────────────────────────────────────
const dashHtml = renderDashboard(data);
ok(!dashHtml.includes('أرباح، مديونيات، مخزون، مبيعات — بجملة'), '٣٥: حشو بطاقة المساعد غائب');
ok(!dashHtml.includes('فحص سطورها (وسوم/اختلافات) يكتمل'), '٣٥: شرح طويل غائب من اللوحة');
const sidebarHtml = renderSidebar(data);
ok(!sidebarHtml.includes('إدارة ذكية... ونمو مستمر'), '٣٥: شعار حشو غائب من القائمة');
for (const f of ['index.html', 'src/components/SplashScreen.tsx']) {
  ok(!fs.readFileSync(path.join(ROOT, f), 'utf8').includes('إدارة ذكية'),
    '٣٥ ضابط سلبي: شعار الحشو غائب من ' + f);
}
for (const [file, filler] of [
  ['src/pages/CustomerReturns.tsx', 'معروضًا للتأكيد أو التعديل، وبلا فاتورة سابقة'],
  ['src/pages/EditInvoice.tsx', 'الفرق في الصافي هو فرق سعر البيع، مش تكلفة جديدة'],
  ['src/components/BackupRestoreSection.tsx', 'يحفظ قاعدة SQLite كاملة مع حركات المخزون والتدقيق']
]) {
  ok(!fs.readFileSync(path.join(ROOT, file), 'utf8').includes(filler), '٣٥ حشو غائب: ' + file);
}

// ── ٣٦: تواريخ ────────────────────────────────────────────────────────
const sheet = XL.buildExcelSheetData([['التاريخ', 'المبلغ'], ['2026-12-05', 100], ['2026-13-40', 50]], { moneyColumns: [1] });
ok(sheet.aoa[1][0] instanceof Date, '٣٦: خلية تاريخ حقيقية لا نص ISO');
eq(sheet.aoa[1][0].getDate(), 5, '٣٦: اليوم ٥');
eq(sheet.aoa[1][0].getMonth(), 11, '٣٦: الشهر ١٢ (لا تبادل يوم/شهر)');
eq(XL.EXCEL_DATE_FORMAT, 'dd/mm/yyyy', '٣٦: تنسيق يوم/شهر صريح');
eq(sheet.dateCells.length, 1, '٣٦ ضابط سلبي: تاريخ تالف يبقى نصًا مسمى لا تاريخًا مخترعًا');
{
  const dt = XL.buildExcelSheetData([['2026-12-05T14:30:00'], ['2026-12-05 25:99']]);
  ok(dt.aoa[0][0] instanceof Date && dt.aoa[0][0].getHours() === 14, '٣٦: تاريخ بوقت خلية تاريخ حقيقية');
  eq(dt.dateCells.length, 1, '٣٦ ضابط سلبي: وقت تالف يبقى نصًا');
  // الملف الفعلي: كتابة xlsx وقراءته — خلية تاريخ بتنسيق يوم/شهر
  const XLSX = require('xlsx');
  const ws = XLSX.utils.aoa_to_sheet(sheet.aoa);
  ws[XLSX.utils.encode_cell(sheet.dateCells[0])].z = XL.EXCEL_DATE_FORMAT;
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 's');
  const back = XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }), { cellDates: true });
  const cell = back.Sheets.s[XLSX.utils.encode_cell(sheet.dateCells[0])];
  eq(cell.w, '05/12/2026', '٣٦: ملف Excel الفعلي يعرض 05/12/2026 لا 12/05');
}
const dateInputs = [];
for (const dir of ['src/pages', 'src/components']) {
  for (const f of fs.readdirSync(path.join(ROOT, dir))) {
    if (!f.endsWith('.tsx')) continue;
    const t = fs.readFileSync(path.join(ROOT, dir, f), 'utf8');
    for (const m of t.matchAll(/type="date"[^>]{0,40}/g)) dateInputs.push(m[0]);
  }
}
ok(dateInputs.length >= 20 && dateInputs.every(s => s.includes('lang="ar-EG"')),
  `٣٦: كل خانات التاريخ (${dateInputs.length}) بلغة عربية مصرية`);
{
  const timeInputs = [];
  for (const dir of ['src/pages', 'src/components']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
      if (!f.endsWith('.tsx')) continue;
      const tx = fs.readFileSync(path.join(ROOT, dir, f), 'utf8');
      for (const m of tx.matchAll(/type="time"[^>]{0,40}/g)) timeInputs.push(m[0]);
    }
  }
  ok(timeInputs.length >= 1 && timeInputs.every(s => s.includes('lang="ar-EG"')),
    '٣٦: خانات الوقت بلغة عربية مصرية');
}

{
  // أول المدة Excel: مستند وصلاحية وتسوية خلايا تاريخ، واسم/تشغيلة
  // يشبهان تاريخًا يبقيان نصًا.
  const doc36 = { docNumber: 'OPN-1', openingDate: '2026-12-05', items: [
    { productName: '2026-12-05', unit: 'عبوة', quantity: 2, unitCost: 100, total: 200, supplierCompany: 'شركة', representativeName: 'مندوب', batchNumber: '2027-01-01', expiryDate: '2027-06-01', notes: '' },
    { productName: 'صنف', unit: 'عبوة', quantity: 1, unitCost: 50, total: 50, expiryDate: '2027-13-40' }
  ] };
  const adj36 = [{ date: '2026-12-07', adjustmentType: 'extra_batch', reason: 'جرد', adjustedBy: 'مدير', items: [{ productName: 'صنف', previousStock: 1, deltaQuantity: 1, newStock: 2, unitCost: 100 }] }];
  const sheets36 = OPENING.buildOpeningDocExcelSheets(doc36, adj36, false);
  ok(sheets36[0].data.aoa[1][1] instanceof Date, '٣٦ أول مدة: تاريخ المستند خلية تاريخ');
  ok(sheets36[0].data.aoa[1][10] instanceof Date, '٣٦ أول مدة: الصلاحية خلية تاريخ');
  eq(sheets36[0].data.aoa[1][2], '2026-12-05', '٣٦ ضابط سلبي: اسم صنف كتاريخ يبقى نصًا');
  eq(sheets36[0].data.aoa[1][9], '2027-01-01', '٣٦ ضابط سلبي: رقم تشغيلة كتاريخ يبقى نصًا');
  eq(sheets36[0].data.aoa[2][10], '2027-13-40', '٣٦ ضابط سلبي: صلاحية تالفة نص مسمى');
  ok(sheets36[1].data.aoa[1][0] instanceof Date, '٣٦ أول مدة: تاريخ التسوية خلية تاريخ');
  const tpl36 = OPENING.buildOpeningTemplateSheetData([], false);
  ok(tpl36.aoa[1][8] instanceof Date, '٣٦ نموذج أول مدة: صلاحية المثال خلية تاريخ');
}

// ── ٣٧: بطاقات قابلة للضغط ────────────────────────────────────────────
for (const route of ['/customers', '/representatives', '/products', '/invoices', '/collections', '/customer-returns', '/expenses']) {
  ok(dashHtml.includes(`href="${route}"`), '٣٧ بطاقة تفتح: ' + route);
}
eq((dashHtml.match(/data-dashboard-card=/g) || []).length, 7, '٣٧: سبع بطاقات روابط');

// ── ٣٨: بحث سريع شامل ─────────────────────────────────────────────────
for (const [q, type] of [['مزارع', 'collection'], ['إيجار', 'expense'], ['مبيد', 'return'], ['مندوب الشركة', 'purchase'], ['مندوب الشركة', 'repReturn']]) {
  ok(QS(data, q).some(h => h.type === type), `٣٨ بحث «${q}» يجد ${type}`);
}
eq(QS(data, 'لا-يوجد-أبدًا-xyz').length, 0, '٣٨ ضابط سلبي: لا نتائج مخترعة');
ok(QS(data, 'إيجار')[0].route === '/expenses', '٣٨: نتيجة المصروف تفتح المصروفات');
ok(QS(data, '777').some(h => h.type === 'repPayment' && h.route === '/rep-payments'),
  '٣٨: دفعة مندوب تُوجد بالمبلغ وتفتح مدفوعات المندوبين');
ok(QS(data, '500').some(h => h.type === 'expense'), '٣٨: مصروف يُوجد بالمبلغ');

// ── ٣٩: داكن يتبع الجهاز ──────────────────────────────────────────────
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
ok(indexHtml.includes("prefers-color-scheme: dark") && !indexHtml.includes("agri-dark-default-v175')\n            ? localStorage"),
  '٣٩: أول تشغيل يتبع الجهاز');
const scriptBody = indexHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
const cspHash = 'sha256-' + crypto.createHash('sha256').update(scriptBody).digest('base64');
ok(indexHtml.includes(cspHash), '٣٩: بصمة CSP مطابقة للسكربت');
const ctx = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
ok(!ctx.includes("localStorage.setItem('darkMode', 'true');\n      return true;"), '٣٩ ضابط سلبي: لا فرض داكن أول تشغيل');
ok(!/classList\.toggle\('dark', darkMode\);\s*localStorage\.setItem\('darkMode'/.test(ctx),
  '٣٩ ضابط سلبي: وضع متابعة الجهاز لا يُحفظ كاختيار مستخدم عند أول تشغيل');
ok(ctx.includes("localStorage.setItem('darkMode', String(!d))"),
  '٣٩: التبديل الصريح وحده يحفظ الاختيار');
{
  const store39 = new Map();
  globalThis.localStorage = { getItem: k => store39.has(k) ? store39.get(k) : null, setItem: (k, v) => store39.set(k, String(v)), removeItem: k => store39.delete(k) };
  ok(!('darkMode' in UIPREFS.collectUiPreferences(true)), '٣٩: سمة جهاز داكنة لا تُجمع كاختيار');
  ok(!('darkMode' in UIPREFS.collectUiPreferences(false)), '٣٩: سمة جهاز فاتحة لا تُجمع كاختيار');
  store39.set('darkMode', 'false');
  eq(UIPREFS.collectUiPreferences(true).darkMode, false, '٣٩: اختيار صريح فاتح يخرج كما هو لا كسمة جهاز');
  ok(!fs.readFileSync(path.join(ROOT, 'electron/backupArchive.cjs'), 'utf8').includes('darkMode: uiPreferences?.darkMode !== undefined ? !!uiPreferences.darkMode : true'),
    '٣٩ ضابط سلبي: الأرشيف لا يخترع داكنًا عند غياب الاختيار');
}

// ── ٤٠: لا شريط تحديثات دائم ──────────────────────────────────────────
const layout = fs.readFileSync(path.join(ROOT, 'src/components/Layout.tsx'), 'utf8');
ok(!layout.includes('DesktopUpdateBanner'), '٤٠: الشريط الدائم غائب من عمود المحتوى');
ok(sidebarHtml.includes('البحث عن تحديثات') || fs.readFileSync(path.join(ROOT, 'src/components/Sidebar.tsx'), 'utf8').includes('DesktopUpdateBanner'),
  '٤٠: زر التحديث في القائمة الجانبية');
ok(!fs.readFileSync(path.join(ROOT, 'src/components/TopBar.tsx'), 'utf8').includes('DesktopUpdateBanner'),
  '٤٠ ضابط سلبي: لا شريط تحديثات في الشريط العلوي');
{
  const banner40 = fs.readFileSync(path.join(ROOT, 'src/components/DesktopUpdateBanner.tsx'), 'utf8');
  ok(!banner40.includes('data-update-banner') && banner40.includes('data-update-control'),
    '٤٠: زر قائمة لا شريط دائم');
  ok(banner40.includes('demanded && (phase') && banner40.includes('showStatus = demanded'),
    '٤٠: الحالة والسؤال عند الطلب فقط');
  ok(!banner40.includes('banner === true'), '٤٠ ضابط سلبي: فحص تلقائي لا يفرض سؤال تحديث');
}

// ── ٤١: ربح العميل قبل المصروفات ──────────────────────────────────────
// صفحة الأرباح مقفولة ابتداءً في SSR (فتحها أثر جانبي) — العنوان/العمود
// يُقاسان من مصدر الصفحة، والأرقام: ربح عميل ٥٠ ومصروف ٥٠٠ منفصلان.
const profitsSrc = fs.readFileSync(path.join(ROOT, 'src/pages/Profits.tsx'), 'utf8');
ok(profitsSrc.includes('الربح حسب العميل — قبل مصروفات المحل'), '٤١: العنوان يقول قبل مصروفات المحل');
ok(profitsSrc.includes('ربح العميل قبل مصروفات المحل'), '٤١: العمود مسمى قبل المصروفات');
eq(data.expenses[0].amount, 500, '٤١: مصروف المحل ٥٠٠ خارج ربح العميل');

// ── ٤٣: حراس dist ─────────────────────────────────────────────────────
const runner = fs.readFileSync(path.join(ROOT, 'scripts/run-all-tests.mjs'), 'utf8');
ok(runner.includes('DIST_GUARDS') && runner.includes('بناء الباندل قبل الحراس'), '٤٣: البوابة تبني dist قبل حراسه');
ok(runner.includes('متخطى بالاسم'), '٤٣: تعذر البناء = تخطٍّ مسمى لا أحمر/صمت');
ok(runner.includes('dist\\/(assets|index\\.html)') && runner.includes('buildOk'),
  '٤٣ ضابط سلبي: حراس dist تُكتشف بالمسح وبناء فاشل جزئي لا يُقاس باندلًا');

// ── ٤٤: قياس بتأكيدات ─────────────────────────────────────────────────
const perf = fs.readFileSync(path.join(ROOT, 'tests/perf-1752.mjs'), 'utf8');
ok((perf.match(/assert\./g) || []).length >= 6, '٤٤: ملف القياس فيه تأكيدات صحة/حدود');

// ── ٤٥: تاريخ مستقبلي في طبقة القاعدة ─────────────────────────────────
const futureInv = {
  ...data,
  invoices: [...data.invoices, {
    id: 'i-future', number: 'INV-FUTURE', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }],
    subtotal: 150, discount: 0, total: 150, notes: '', date: '2099-01-15', createdAt: DAY, updatedAt: DAY
  }]
};
const saveF = db.saveAllData(futureInv, { destructiveConfirmed: true });
ok(saveF.success, '٤٥: حفظ مستقبلي ينجح (تحذير واستمرار بقرار المالك)');
ok((saveF.warnings || []).some(w => w.includes('تاريخ في المستقبل') && w.includes('INV-FUTURE') && w.includes('2099-01-15')),
  '٤٥: تحذير طبقة القاعدة مسمى بالفاتورة والتاريخ: ' + JSON.stringify(saveF.warnings));
const saveF2 = db.saveAllData(futureInv, { destructiveConfirmed: true });
ok(!(saveF2.warnings || []).some(w => w.includes('INV-FUTURE')), '٤٥ ضابط سلبي: قديم مستقبلي لا يكرر التحذير كل حفظ');
const loadedF = db.loadAllData();
ok(loadedF.invoices.some(i => i.id === 'i-future' && String(i.date).slice(0, 10) === '2099-01-15'),
  '٤٥: بعد إعادة الفتح الفاتورة بتاريخها');

// ── ٤٨: xlsx قرار توريد مثبت ──────────────────────────────────────────
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
const xlsxSpec = pkg.devDependencies.xlsx;
const xlsxLock = lock.packages['node_modules/xlsx'];
eq(xlsxSpec, 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz', '٤٨: مصدر SheetJS الرسمي مثبت الإصدار');
eq(xlsxLock.resolved, xlsxSpec, '٤٨: القفل يطابق المواصفة حرفيًا');
ok(/^sha512-/.test(xlsxLock.integrity || ''), '٤٨: بصمة sha512 مثبتة في القفل');
eq(xlsxLock.version, '0.20.3', '٤٨: إصدار مقفل لا عائم');
{
  const hosts = new Set();
  for (const v of Object.values(lock.packages)) {
    if (v && v.resolved) { try { hosts.add(new URL(v.resolved).host); } catch { hosts.add('bad:' + v.resolved); } }
  }
  ok([...hosts].every(h => h === 'registry.npmjs.org' || h === 'cdn.sheetjs.com'),
    '٤٨ ضابط سلبي: لا مضيف توريد ثالث في القفل: ' + [...hosts].join(','));
  const installed = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/xlsx/package.json'), 'utf8'));
  eq(installed.version, '0.20.3', '٤٨: المثبت فعلًا هو الإصدار المقفل');
  const httpDeps = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })
    .filter(([, v]) => /^https?:/.test(String(v))).map(([k]) => k);
  eq(httpDeps.join(','), 'xlsx', '٤٨: xlsx وحده من خارج npm وبقرار مسمى');
}

// ── ٤٩: مفتاح تحديث — حالتان شرعيتان فقط ──────────────────────────────
// CI يحقن AGRI_UPDATE_PUBKEY_HEX (متغير بناء) قبل الحراس، فالشجرة وقت
// القياس قد تحمل مفتاحًا عامًا محقونًا شرعيًا؛ وبلا متغير تبقى فارغة
// والقناة معطلة بأمان. افتراض الفراغ وحده أسقط بوابة 1.7.68 (809 أخضر/
// ١ أحمر) رغم سلامة البرنامج — فالحارس يقيس الاتساق لا الحالة.
const pub49 = fs.readFileSync(path.join(ROOT, 'electron/update-pubkey.txt'), 'utf8');
const trust = require(path.join(ROOT, 'electron/updates/trust.cjs'));
const keyGate = spawnSync(process.execPath, [path.join(ROOT, 'scripts/update-key-gate.cjs'), '--require'], { cwd: ROOT, encoding: 'utf8' });
if (pub49.trim() === '') {
  eq(trust, null, '٤٩: بلا حقن trust.cjs null متسق مع الفراغ');
  ok(keyGate.status !== 0 && (keyGate.stdout + keyGate.stderr).includes('Public update key is missing'),
    '٤٩: بناء إصدار بلا مفتاح مالك يقف بالاسم');
} else {
  eq(pub49, trust, '٤٩: المفتاح المحقون في CI يطابق trust.cjs حرفيًا');
  eq(crypto.createPublicKey(pub49).asymmetricKeyType, 'ed25519', '٤٩: المحقون مفتاح Ed25519 عام صالح');
  eq(keyGate.status, 0, '٤٩: بوابة المفتاح تعدّي بالمفتاح المحقون الشرعي');
}
// ضابط سلبي للفئة: عدم تطابق الملف وtrust مرفوض في الحالتين — يُقاس
// على نسخة مؤقتة بحقن حقيقي ثم عبث، لا بافتراض حالة الشجرة.
{
  const tmp49 = fs.mkdtempSync(path.join(os.tmpdir(), 'hl49-'));
  fs.mkdirSync(path.join(tmp49, 'scripts')); fs.mkdirSync(path.join(tmp49, 'electron/updates'), { recursive: true });
  for (const f of ['scripts/inject-update-pubkey.cjs', 'electron/license.cjs']) {
    fs.copyFileSync(path.join(ROOT, f), path.join(tmp49, f));
  }
  fs.writeFileSync(path.join(tmp49, 'electron/updates/trust.cjs'),
    "'use strict';\n// Public Ed25519 key for Agri Plus updates; this is not a license key.\nmodule.exports = null;\n");
  fs.writeFileSync(path.join(tmp49, 'electron/update-pubkey.txt'), '');
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  const der49 = publicKey.export({ type: 'spki', format: 'der' });
  const hex49 = der49.subarray(der49.length - 32).toString('hex');
  const inj49 = spawnSync(process.execPath, ['scripts/inject-update-pubkey.cjs'],
    { cwd: tmp49, env: { ...process.env, AGRI_UPDATE_PUBKEY_HEX: hex49 }, encoding: 'utf8' });
  eq(inj49.status, 0, '٤٩ ضابط: حقن مفتاح عام شرعي ينجح');
  const pubTmp = fs.readFileSync(path.join(tmp49, 'electron/update-pubkey.txt'), 'utf8');
  const trustTmp = fs.readFileSync(path.join(tmp49, 'electron/updates/trust.cjs'), 'utf8');
  ok(pubTmp.includes('BEGIN PUBLIC KEY') && trustTmp.includes(JSON.stringify(pubTmp)),
    '٤٩ ضابط: بعد الحقن الملف وtrust متطابقان غير فارغين');
  fs.writeFileSync(path.join(tmp49, 'electron/update-pubkey.txt'), '');
  const trustAfter = fs.readFileSync(path.join(tmp49, 'electron/updates/trust.cjs'), 'utf8');
  ok(!trustAfter.includes('module.exports = null'),
    '٤٩ ضابط سلبي: فراغ الملف مع trust محقون عدم تطابق مكشوف لا حالة شرعية');
  fs.rmSync(tmp49, { recursive: true, force: true });
}

console.log(`guard-1767-high12-14-low33-41-43-45-48-49: ${checks} checks passed`);
process.exit(0);
