/**
 * tip28-ج (قرار المالك 22:31) — «الحفظ متوقف» على المداخل، مقيساً على DOM مُنتَج لا على نص المصدر.
 *
 * الحالة: ترخيص canWrite=false (tampered). المطلوب: المداخل التلاتة اللي بتفتح شاشة كتابة
 * (الشريط العلوي، صفحة الفواتير، اختصارات لوحة البداية) ما تفضلش شكلها شغال، والسبب مكتوب
 * في الشاشة نفسها مش في tooltip بس.
 *
 * الضابط: نفس الشاشات بترخيص canWrite=true — المداخل بترجع روابط شغالة، ومفيش أي علامة تعطيل.
 *
 * ده مستوى DOM مش مستوى بكسل: بيثبت إن العنصر بيتولّد بحالته ونصه، ومش بيثبت الشكل ولا التخطيط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const baseData = {
  products: [{ id: 'p1', name: 'سكر', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة',
    purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
  inventoryLayers: [], invoices: [], returns: [], customers: [], representatives: [], repReturns: [], collections: [],
  payments: [], expenses: [], stockReceipts: [], stockMovements: [], openingInventoryDocs: [], suppliers: [],
  settings: { currency: 'ج.م' },
  license: { activated: true, type: 'yearly', machineId: 'M', state: 'valid', canRead: true, canWrite: true }
};
const stoppedData = { ...baseData, license: { ...baseData.license, state: 'tampered', canWrite: false } };

const stubPath = path.join(ROOT, `.ss-stub-${process.pid}.tsx`);
const entryPath = path.join(ROOT, `.ss-entry-${process.pid}.tsx`);
const bundlePath = path.join(ROOT, `.ss-bundle-${process.pid}.mjs`);
fs.writeFileSync(stubPath, `import React from 'react';
export const __fixture: any = { current: null };
const noop = () => undefined;
export function useApp(): any {
  const data = __fixture.current || {};
  return new Proxy({ data, darkMode: false, trialDaysLeft: 30, licenseValid: true }, { get(t: any, prop) { return prop in t ? t[prop] : noop; } });
}
export function AppProvider({ children }: { children: React.ReactNode }) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entryPath, `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { __fixture } from ${JSON.stringify('./' + path.basename(stubPath))};
import TopBar from ${JSON.stringify('./src/components/TopBar')};
import Invoices from ${JSON.stringify('./src/pages/Invoices')};
import Dashboard from ${JSON.stringify('./src/pages/Dashboard')};
import { SavingGate } from ${JSON.stringify('./src/components/SavingGate')};
export function renderGate(data: any) {
  __fixture.current = data;
  return renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: ['/'] },
    React.createElement(SavingGate, null, React.createElement('div', { 'data-invoice-form': '1' }, 'شاشة الفاتورة'))));
}
export function render(which: 'topbar' | 'invoices' | 'dashboard', data: any) {
  __fixture.current = data;
  const Comp: any = which === 'topbar' ? TopBar : which === 'invoices' ? Invoices : Dashboard;
  return renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: ['/'] }, React.createElement(Comp)));
}
`);
process.on('exit', () => {
  for (const p of [stubPath, entryPath, bundlePath]) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
});

await esbuild.build({
  entryPoints: [entryPath],
  bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'alias-app-context',
    setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); }
  }]
});
const { render, renderGate } = await import(bundlePath);

const NOTICE = /الحفظ متوقف/;

test('١. الشريط العلوي: الزر معطّل، والسبب مكتوب جنبه', () => {
  const html = render('topbar', stoppedData);
  assert.ok(html.includes('data-saving-stopped="topbar"'), 'مفيش علامة تعطيل في الشريط العلوي');
  assert.match(html, NOTICE, 'الشريط العلوي ما بيقولش إن الحفظ متوقف');
  const button = html.match(/<button[^>]*data-new-invoice-button="topbar"[^>]*>/);
  assert.ok(button, 'مفيش زر فاتورة جديدة في الشريط العلوي');
  assert.match(button[0], /\sdisabled(?:=""|=)/, 'الزر لسه شغال في حالة الحفظ المتوقف');
});

test('٢. صفحة الفواتير: المدخل بقى span معطّل مش رابط، والنص ظاهر', () => {
  const html = render('invoices', stoppedData);
  assert.ok(html.includes('data-saving-stopped="invoices"'), 'مفيش علامة تعطيل في صفحة الفواتير');
  assert.ok(html.includes('data-saving-stopped-notice="invoices"'), 'مفيش سطر بيقول إن الحفظ متوقف');
  assert.equal(/href="\/invoices\/new"/.test(html), false, 'المدخل لسه رابط بيفتح شاشة الكتابة');
  assert.match(html, NOTICE, 'نص الحفظ المتوقف مش ظاهر');
});

test('٣. لوحة البداية: اختصار «فاتورة جديدة» بقى غير قابل للنقر', () => {
  const html = render('dashboard', stoppedData);
  assert.ok(html.includes('data-saving-stopped="dashboard"'), 'مفيش علامة تعطيل في لوحة البداية');
  assert.equal(/href="\/invoices\/new"/.test(html), false, 'اختصار الفاتورة لسه رابط');
  assert.match(html, NOTICE, 'اختصار الفاتورة ما بيقولش إن الحفظ متوقف');
});

test('٤. ضابط: ترخيص بيكتب — التلات مداخل روابط شغالة وبلا علامات تعطيل', () => {
  for (const which of ['topbar', 'invoices', 'dashboard']) {
    const html = render(which, baseData);
    assert.equal(html.includes('data-saving-stopped'), false, which + ': علامة تعطيل ظهرت في محل شغال');
  }
  // الشريط العلوي بينقل برمجياً (navigate) مش برابط، فالضابط بتاعه إن الزر شغال.
  for (const which of ['invoices', 'dashboard']) {
    assert.ok(render(which, baseData).includes('href="/invoices/new"'), which + ': مدخل الفاتورة مش رابط في محل شغال');
  }
  const topbar = render('topbar', baseData);
  const button = topbar.match(/<button[^>]*data-new-invoice-button="topbar"[^>]*>/);
  assert.ok(button, 'مفيش زر فاتورة جديدة في الشريط العلوي');
  assert.equal(/\sdisabled(?:=""|=)/.test(button[0]), false, 'زر الشريط العلوي معطّل في محل شغال');
});

test('٥. النص نفسه بيسمّي اللي لسه شغال (القراءة والتصدير والنسخة الاحتياطية)', () => {
  const html = render('invoices', stoppedData);
  assert.match(html, /البيانات سليمة ومقروءة/, 'ما بيقولش إن البيانات سليمة');
  assert.match(html, /التصدير والنسخة الاحتياطية شغالين من شاشة الإعدادات/, 'ما بيسمّيش طريق التصدير');
});


test('٦. المسار المباشر: شاشة الفاتورة ما بتفتحش للكتابة في حالة الحفظ المتوقف', () => {
  const html = renderGate(stoppedData);
  assert.ok(html.includes('data-saving-stopped="route"'), 'البوابة ما عرضتش رسالة المنع');
  assert.equal(html.includes('data-invoice-form="1"'), true === false, 'شاشة الكتابة اتولدت في DOM رغم الحفظ المتوقف');
  assert.match(html, /الحفظ متوقف/, 'رسالة المسار ما بتقولش إن الحفظ متوقف');
  assert.match(html, /التصدير والنسخة الاحتياطية شغالين/, 'رسالة المسار ما بتسمّيش طريق التصدير');
});

test('٧. ضابط المسار: ترخيص بيكتب — شاشة الفاتورة بتتولد عادي', () => {
  const html = renderGate(baseData);
  assert.equal(html.includes('data-saving-stopped'), false, 'البوابة قفلت مسار في محل شغال');
  assert.ok(html.includes('data-invoice-form="1"'), 'شاشة الكتابة ما اتولدتش في محل شغال');
});

test('٨. ربط المسار في App.tsx: مساري الفاتورة الجديدة والتعديل جوه البوابة', () => {
  const app = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(app, /path="\/invoices\/new" element=\{<SavingGate>/, 'مسار /invoices/new مش جوه البوابة');
  assert.match(app, /path="\/invoices\/:id\/edit" element=\{<ItemsGate[^>]*><SavingGate>/, 'مسار التعديل مش جوه البوابة');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed ? 1 : 0);
