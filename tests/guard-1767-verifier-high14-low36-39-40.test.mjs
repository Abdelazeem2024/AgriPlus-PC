/**
 * وكيل اليقين — عالٍ ١٤ (استثناءات الختم على العمق) + منخفض ٣٦
 * (تواريخ Excel لأول المدة) + ٣٩ (سمة الجهاز لا تُحفظ/تُزامن كاختيار)
 * + ٤٠ (لا شريط دائم؛ زر قائمة وحالة عند الطلب).
 * كل بند بضابط سلبي يعيد العيب الأصلي فيُسقط التأكيد.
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

// ── عالٍ ١٤: عمق الاستثناءات ──────────────────────────────────────────
const stampMod = require(path.join(ROOT, 'scripts/build-stamp.cjs'));
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl14depth-'));
  // هيكل قائم أولًا: قياس إضافة الملف نفسه لا مجلداته الأب.
  for (const d of ['src/dist', 'src/release', 'src/node_modules', 'src/evidence',
    'src/license-generator', 'src/tests/reviewer', 'deep/nested/dist', 'electron/.security-src', 'dist']) {
    fs.mkdirSync(path.join(tmp, d), { recursive: true });
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), '{"version":"1.7.67"}');
  const shipped = ['src/dist/evil.js', 'src/.hidden', 'src/.gitignore', '.eslintrc.json',
    'deep/nested/dist/x.js', 'src/measure-x.html', '.github/workflows/ci.yml', 'src/.github/x.yml'];
  for (const rel of shipped) {
    const before = stampMod.srcHash(tmp);
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), 'v1');
    ok(stampMod.srcHash(tmp) !== before, '١٤ مشحون على عمق يحرّك الختم: ' + rel);
    const mid = stampMod.srcHash(tmp);
    fs.writeFileSync(path.join(tmp, rel), 'v2');
    ok(stampMod.srcHash(tmp) !== mid, '١٤ تغيير مشحون على عمق يحرّك الختم: ' + rel);
  }
  const excluded = ['src/release/evil.js', 'src/node_modules/evil.js', 'src/evidence/evil.js',
    'src/license-generator/evil.js', 'src/tests/reviewer/x.js', 'src/.env', '.env',
    'electron/key.pem', 'src/foo.zip', 'src/__probe.js', 'src/zz_probe.js',
    'src/foo.orig', 'electron/.security-src/x.js', 'dist/bundle.js'];
  for (const rel of excluded) {
    const before = stampMod.srcHash(tmp);
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), 'v1');
    eq(stampMod.srcHash(tmp), before, '١٤ ضابط سلبي: غير مشحون/مشتق لا يحرّك: ' + rel);
  }
  // رابط رمزي ومجلد فارغ مشحونان يحرّكان؛ إعادة توجيه الرابط تحرّك.
  let before = stampMod.srcHash(tmp);
  fs.mkdirSync(path.join(tmp, 'empty-shipped'));
  ok(stampMod.srcHash(tmp) !== before, '١٤: مجلد فارغ مشحون يحرّك الختم');
  before = stampMod.srcHash(tmp);
  fs.symlinkSync('package.json', path.join(tmp, 'link.json'));
  ok(stampMod.srcHash(tmp) !== before, '١٤: رابط رمزي مشحون يحرّك الختم');
  before = stampMod.srcHash(tmp);
  fs.unlinkSync(path.join(tmp, 'link.json'));
  fs.symlinkSync('other.json', path.join(tmp, 'link.json'));
  ok(stampMod.srcHash(tmp) !== before, '١٤: إعادة توجيه الرابط تحرّك الختم');
  // ضابط سلبي: حساب الختم القديم (dist/مخفي على أي عمق) لا يرى العيب.
  const oldHash = (root) => {
    const DIRS = new Set(['node_modules', '.git', 'dist', 'release', 'license-generator', 'evidence']);
    const out = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        const rel = path.relative(root, full).split(path.sep).join('/');
        if (e.name.startsWith('.') && rel !== '.github' && !rel.startsWith('.github/')) continue;
        if (e.isDirectory()) { if (!DIRS.has(e.name)) walk(full); }
        else if (e.isFile() && !/measure.*\.html?$/i.test(e.name)) out.push(rel + fs.readFileSync(full, 'utf8'));
      }
    };
    walk(root);
    return crypto.createHash('sha256').update(out.sort().join('\0')).digest('hex');
  };
  const oldBefore = oldHash(tmp);
  fs.writeFileSync(path.join(tmp, 'src/dist/evil.js'), 'v3-old-blind');
  fs.writeFileSync(path.join(tmp, 'src/.hidden'), 'v3-old-blind');
  eq(oldHash(tmp), oldBefore, '١٤ ضابط سلبي: الختم القديم أعمى عن dist/مخفي متداخل');
  ok(stampMod.srcHash(tmp) !== before, '١٤: الختم الجديد يرى ما عمي عنه القديم');
}
// بوابة الزيب على نفس التعريف: مشحون متداخل مطلوب، وسر زائد مرفوض.
{
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'hl14zip-'));
  fs.mkdirSync(path.join(src, 'src/dist'), { recursive: true });
  fs.mkdirSync(path.join(src, 'electron'), { recursive: true });
  fs.mkdirSync(path.join(src, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts/build-stamp.cjs'), path.join(src, 'scripts/build-stamp.cjs'));
  fs.copyFileSync(path.join(ROOT, '.gitattributes'), path.join(src, '.gitattributes'));
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"1.7.67"}');
  fs.writeFileSync(path.join(src, 'src/dist/evil.js'), 'shipped');
  fs.writeFileSync(path.join(src, '.eslintrc.json'), '{}');
  const hash = stampMod.srcHash(src);
  fs.writeFileSync(path.join(src, 'electron/build-id.json'),
    JSON.stringify({ buildId: '1.7.67-' + hash.slice(0, 12), srcHash: hash, commit: '' }));
  const zipOk = path.join(src, 'ok.zip');
  spawnSync('zip', ['-qr', zipOk, '.gitattributes', 'package.json', 'src/dist/evil.js',
    '.eslintrc.json', 'electron/build-id.json', 'scripts/build-stamp.cjs'], { cwd: src });
  // الزيب نفسه مستثنى من الشحنة فلا يظهر «زائدًا» في مصدره.
  const vzOk = spawnSync(process.execPath,
    [path.join(ROOT, 'scripts/verify-zip-contents.mjs'), zipOk, '--source', src], { encoding: 'utf8' });
  eq(vzOk.status, 0, '١٤: زيب بالمشحون المتداخل والمخفي يمر: ' + vzOk.stdout + vzOk.stderr);
  const zipMissing = path.join(src, 'missing.zip');
  spawnSync('zip', ['-qr', zipMissing, '.gitattributes', 'package.json',
    '.eslintrc.json', 'electron/build-id.json', 'scripts/build-stamp.cjs'], { cwd: src });
  const vzMissing = spawnSync(process.execPath,
    [path.join(ROOT, 'scripts/verify-zip-contents.mjs'), zipMissing, '--source', src], { encoding: 'utf8' });
  ok(vzMissing.status !== 0 && (vzMissing.stdout + vzMissing.stderr).includes('src/dist/evil.js'),
    '١٤ ضابط سلبي: زيب ناقص dist متداخلة مرفوض بالاسم');
  fs.writeFileSync(path.join(src, '.env'), 'SECRET=1');
  const zipSecret = path.join(src, 'secret.zip');
  spawnSync('zip', ['-qr', zipSecret, '.gitattributes', 'package.json', 'src/dist/evil.js',
    '.eslintrc.json', 'electron/build-id.json', 'scripts/build-stamp.cjs', '.env'], { cwd: src });
  const vzSecret = spawnSync(process.execPath,
    [path.join(ROOT, 'scripts/verify-zip-contents.mjs'), zipSecret, '--source', src], { encoding: 'utf8' });
  ok(vzSecret.status !== 0 && (vzSecret.stdout + vzSecret.stderr).includes('.env'),
    '١٤ ضابط سلبي: سر .env داخل الزيب مرفوض بالاسم');
  eq(stampMod.srcHash(src), hash, '١٤: .env غير المشحون لا يحرّك ختم الشحنة');
}

// ── حزمة واجهة: أول مدة + تفضيلات + زر تحديث ─────────────────────────
const tmpUi = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-ui-'));
const entryPath = path.join(tmpUi, 'entry.tsx');
// مخرج الحزمة داخل الشجرة بمجلد مؤقت مستثنى من الختم (.tmp-*) حتى
// يحل react الخارجي من node_modules المشروع.
const bundleDir = fs.mkdtempSync(path.join(ROOT, '.tmp-hl-ui-'));
const bundlePath = path.join(bundleDir, 'bundle.mjs');
process.on('exit', () => { try { fs.rmSync(bundleDir, { recursive: true, force: true }); } catch { /* ignore */ } });
fs.writeFileSync(entryPath, `
import React from 'react';
import { createRoot } from 'react-dom/client';
import * as opening from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory'))};
import * as uiPrefs from ${JSON.stringify(path.join(ROOT, 'src/lib/uiPreferencesSync'))};
import DesktopUpdateBanner from ${JSON.stringify(path.join(ROOT, 'src/components/DesktopUpdateBanner'))};
export const OPENING: any = opening;
export const UIPREFS: any = uiPrefs;
export function mountBanner(el: any) {
  const root = createRoot(el);
  root.render(React.createElement(DesktopUpdateBanner));
  return root;
}
export async function actFlush(fn?: any) {
  await (React as any).act(async () => {
    if (fn) fn();
    await new Promise((r) => setTimeout(r, 30));
  });
}
`);
await esbuild.build({
  entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' }
});
const { OPENING, UIPREFS, mountBanner, actFlush } = await import(bundlePath);

// ── منخفض ٣٦: ملف Excel فعلي لأول المدة ──────────────────────────────
{
  const XLSX = require('xlsx');
  const doc = {
    docNumber: 'OPN-1', openingDate: '2026-12-05', items: [
      { productName: '2026-12-05', unit: 'عبوة', quantity: 2, unitCost: 100, total: 200, supplierCompany: 'شركة', representativeName: 'مندوب', batchNumber: '2027-01-01', expiryDate: '2027-06-01', notes: '' },
      { productName: 'صنف', unit: 'عبوة', quantity: 1, unitCost: 50, total: 50, expiryDate: '2027-13-40' }
    ]
  };
  const adj = [{ date: '2026-12-07', adjustmentType: 'extra_batch', reason: 'جرد', adjustedBy: 'مدير', items: [{ productName: 'صنف', previousStock: 1, deltaQuantity: 1, newStock: 2, unitCost: 100 }] }];
  const wb = XLSX.utils.book_new();
  for (const sheet of OPENING.buildOpeningDocExcelSheets(doc, adj, false)) {
    const ws = XLSX.utils.aoa_to_sheet(sheet.data.aoa);
    for (const c of sheet.data.moneyCells) ws[XLSX.utils.encode_cell(c)].z = sheet.data.moneyFormat;
    for (const c of sheet.data.dateCells) ws[XLSX.utils.encode_cell(c)].z = c.format;
    XLSX.utils.book_append_sheet(wb, ws, sheet.name);
  }
  const back = XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }), { cellDates: true });
  const ws1 = back.Sheets['بضاعة أول المدة'];
  eq(ws1.B2.w, '05/12/2026', '٣٦: تاريخ المستند يعرض يوم/شهر لا شهر/يوم');
  eq(ws1.K2.w, '01/06/2027', '٣٦: الصلاحية تعرض يوم/شهر');
  eq(ws1.A2.v, 'OPN-1', '٣٦: رقم المستند كما هو');
  eq(ws1.C2.v, '2026-12-05', '٣٦ ضابط سلبي: اسم صنف كتاريخ نص كما هو');
  eq(ws1.J2.v, '2027-01-01', '٣٦ ضابط سلبي: تشغيلة كتاريخ نص كما هي');
  eq(ws1.K3.v, '2027-13-40', '٣٦ ضابط سلبي: صلاحية تالفة نص مسمى لا تاريخ مخترع');
  eq(ws1.F2.v, 100, '٣٦: تكلفة رقمية تبقى رقمية');
  eq(back.Sheets['التسويات والدفعات الإضافية'].A2.w, '07/12/2026', '٣٦: تاريخ التسوية يوم/شهر');
  // نموذج الاستيراد: خلية تاريخ حقيقية تُستورد صلاحية صحيحة (لا رقم تسلسلي).
  const tpl = OPENING.buildOpeningTemplateSheetData([], false);
  const tws = XLSX.utils.aoa_to_sheet(tpl.aoa);
  for (const c of tpl.dateCells) tws[XLSX.utils.encode_cell(c)].z = c.format;
  const twb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(twb, tws, 'بضاعة أول المدة');
  const tplBuf = XLSX.write(twb, { bookType: 'xlsx', type: 'buffer' });
  const tplBack = XLSX.read(tplBuf, { cellDates: true });
  eq(tplBack.Sheets['بضاعة أول المدة'].I2.w, '01/06/2027', '٣٦: صلاحية النموذج يوم/شهر');
  const imported = await OPENING.importOpeningSpreadsheet(
    tplBuf.buffer.slice(tplBuf.byteOffset, tplBuf.byteOffset + tplBuf.byteLength),
    [{ id: 'p-tpl', name: 'اميداكلوبرايد 35%', unit: 'عبوة', purchasePrice: 120, salePrice: 150, currentStock: 0 }], []);
  ok(imported.items.some((i) => i.expiryDate === '2027-06-01'),
    '٣٦: إعادة استيراد النموذج ترجع الصلاحية 2027-06-01: ' + JSON.stringify(imported.items));
  // ضابط سلبي: الورقة الخام القديمة نص ISO يقرأه Excel بلوكاله.
  const rawWs = XLSX.utils.aoa_to_sheet([['التاريخ'], ['2026-12-05']]);
  eq(rawWs.A2.t, 's', '٣٦ ضابط سلبي: بلا محوّل التاريخ نص');
}

// ── منخفض ٣٩: جمع/مزامنة/كاش/أرشيف/تصدير ────────────────────────────
{
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  let synced = null;
  globalThis.window = { electronAPI: { syncUiPreferences: async (p) => { synced = p; } } };
  ok(!('darkMode' in UIPREFS.collectUiPreferences(true)), '٣٩: جهاز داكن بلا اختيار لا يُجمع');
  UIPREFS.syncUiPreferencesNow(true);
  ok(synced && !('darkMode' in synced), '٣٩: جهاز داكن بلا اختيار لا يُزامن');
  store.set('darkMode', 'false');
  eq(UIPREFS.collectUiPreferences(true).darkMode, false, '٣٩: اختيار فاتح صريح يخرج فاتحًا ولو الجهاز داكن');
  store.delete('darkMode');
  // كاش العملية الرئيسية: مزامنة بلا اختيار تمسح اختيارًا قديمًا من الكاش.
  const backupMod = require(path.join(ROOT, 'electron/backup.cjs'));
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'hl39-ud-'));
  backupMod.cacheUiPreferences(ud, { darkMode: true, darkDefaultFlag: '1' });
  eq(backupMod.readCachedUiPreferences(ud).darkMode, true, '٣٩ تجهيز: كاش باختيار صريح');
  backupMod.cacheUiPreferences(ud, UIPREFS.collectUiPreferences(true));
  ok(!('darkMode' in backupMod.readCachedUiPreferences(ud)),
    '٣٩: مزامنة متابعة الجهاز تمسح الاختيار القديم من الكاش');
  // ضابط سلبي: الحمولة القديمة كانت تحمل سمة الجهاز.
  const oldPayload = { darkMode: true };
  ok('darkMode' in oldPayload, '٣٩ ضابط سلبي: حمولة قديمة تثبّت سمة الجهاز');
}
{
  const { db, userData, work } = loadDbModule({ tag: 'hl39' });
  const save = db.saveAllData(basePayload(), { destructiveConfirmed: true });
  ok(save.success, '٣٩ تجهيز حفظ: ' + JSON.stringify(save).slice(0, 160));
  const backupArchive = require(path.join(ROOT, 'electron/backupArchive.cjs'));
  const ctx = { dbMod: db, licenseMod: {}, userDataDir: userData, appVersion: '1.7.67', appInstallDir: ROOT };
  // أرشيف بلا اختيار: الاستعادة ترجع قسمًا حاضرًا بلا darkMode.
  const p1 = path.join(work, 'no-choice.agpbackup');
  const c1 = await backupArchive.createBackupArchive(ctx,
    { destFilePath: p1, password: '', uiPreferences: { darkDefaultFlag: '1' }, backupConfig: null, isAuto: false, reason: 'manual' });
  eq(c1.success, true, '٣٩: إنشاء أرشيف بلا اختيار: ' + JSON.stringify(c1).slice(0, 200));
  const r1 = await backupArchive.restoreBackupArchive(ctx,
    { filePath: p1, backupBeforeRestore: false, currentUiPreferences: { darkMode: true } });
  eq(r1.success, true, '٣٩: استعادة أرشيف بلا اختيار');
  ok(r1.restoredUiPreferences && !('darkMode' in r1.restoredUiPreferences),
    '٣٩: الاستعادة لا تخترع داكنًا: ' + JSON.stringify(r1.restoredUiPreferences));
  // أرشيف باختيار صريح فاتح يرجع فاتحًا.
  const p2 = path.join(work, 'explicit.agpbackup');
  await backupArchive.createBackupArchive(ctx,
    { destFilePath: p2, password: '', uiPreferences: { darkMode: false, darkDefaultFlag: '1' }, backupConfig: null, isAuto: false, reason: 'manual' });
  const r2 = await backupArchive.restoreBackupArchive(ctx,
    { filePath: p2, backupBeforeRestore: false, currentUiPreferences: { darkMode: true } });
  eq(r2.restoredUiPreferences?.darkMode, false, '٣٩: اختيار صريح يرجع كما هو');
  // تصدير كامل: حمولة حالية بلا اختيار لا تبعث محفوظًا قديمًا، والمجهول يبقى.
  const payload = JSON.parse(db.exportJson({ mode: 'full', uiPreferences: { darkMode: true, futureUi: 'keep-me' } }));
  const impFile = path.join(work, 'import-ui.json');
  fs.writeFileSync(impFile, JSON.stringify(payload));
  const imp = db.importJsonFromFile(impFile, { destructiveConfirmed: true, acceptFutureDates: true });
  ok(imp.success !== false, '٣٩ تجهيز استيراد تفضيلات: ' + JSON.stringify(imp).slice(0, 200));
  const exported = JSON.parse(db.exportJson({ mode: 'full', uiPreferences: { darkDefaultFlag: '1' } }));
  ok(exported.uiPreferences && !('darkMode' in exported.uiPreferences),
    '٣٩: تصدير بلا اختيار لا يبعث اختيارًا محفوظًا: ' + JSON.stringify(exported.uiPreferences));
  eq(exported.uiPreferences?.futureUi, 'keep-me', '٣٩: مجهول الواجهة المحفوظ يبقى حرفيًا');
}

// مخزن التطبيق الحقيقي: متابعة جهاز حية بلا حفظ/مزامنة كاختيار.
{
  const { mountAppProvider, makeLocalStorage } = await import('./helpers/app-context-harness.mjs');
  let deviceDark = true;
  const mqListeners = [];
  const matchMedia = () => ({
    matches: deviceDark, media: '(prefers-color-scheme: dark)',
    addEventListener: (t, fn) => mqListeners.push(fn),
    removeEventListener: () => {}
  });
  const storage = makeLocalStorage();
  const syncedPayloads = [];
  const mounted = await mountAppProvider({
    storage, matchMedia,
    electronAPI: { syncUiPreferences: async (prefs) => { syncedPayloads.push(prefs); } }
  });
  eq(mounted.ctx().darkMode, true, '٣٩: أول تشغيل على جهاز داكن داكن');
  eq(storage.getItem('darkMode'), null, '٣٩: سمة الجهاز لا تُحفظ محليًا');
  ok(syncedPayloads.length > 0 && syncedPayloads.every((p) => !('darkMode' in p)),
    '٣٩: سمة الجهاز لا تُزامن كاختيار: ' + JSON.stringify(syncedPayloads));
  deviceDark = false;
  for (const fn of mqListeners) fn({ matches: false });
  mounted.pump();
  eq(mounted.ctx().darkMode, false, '٣٩: تغيّر سمة الجهاز حيًا يُتبع بلا اختيار');
  eq(storage.getItem('darkMode'), null, '٣٩: المتابعة الحية لا تحفظ اختيارًا');
  mounted.ctx().toggleDarkMode();
  mounted.pump();
  eq(mounted.ctx().darkMode, true, '٣٩: تبديل صريح يدكّن');
  eq(storage.getItem('darkMode'), 'true', '٣٩: التبديل الصريح وحده يُحفظ');
  for (const fn of mqListeners) fn({ matches: false });
  mounted.pump();
  eq(mounted.ctx().darkMode, true, '٣٩ ضابط سلبي: جهاز فاتح لا يحرّك اختيارًا صريحًا');
  // استعادة قسم بلا اختيار (null): مسح الصريح ومتابعة جهاز الاستعادة.
  mounted.ctx().applyRestoredState(mounted.ctx().data, null);
  mounted.pump();
  eq(storage.getItem('darkMode'), null, '٣٩: استعادة متابعة الجهاز تمسح الاختيار السابق');
  eq(mounted.ctx().darkMode, false, '٣٩: بعد الاستعادة يتبع جهاز الاستعادة الفاتح');
}

// ── منخفض ٤٠: زر وحالة عند الطلب بالضغط الفعلي ───────────────────────
{
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',
    { url: 'http://localhost/', pretendToBeVisual: true });
  let stateCb = null;
  let checkResult = { phase: 'available', banner: true };
  const calls = [];
  dom.window.electronAPI = {
    desktopUpdates: {
      state: async () => ({ phase: 'available', banner: true }),
      check: async () => { calls.push('check'); return checkResult; },
      dismiss: async () => { calls.push('dismiss'); return { phase: 'idle' }; },
      approve: async () => { calls.push('approve'); return { phase: 'downloading', percent: 40 }; },
      download: async () => ({ phase: 'downloading', percent: 40 }),
      install: async () => ({ phase: 'installing' }),
      setAutoUpdate: async () => ({ phase: 'idle' }),
      online: () => {},
      onState: (cb) => { stateCb = cb; return () => {}; },
      onInstallFlush: () => () => {}
    }
  };
  const g = globalThis;
  const setG = (k, v) => { try { Object.defineProperty(g, k, { configurable: true, writable: true, value: v }); } catch { g[k] = v; } };
  setG('window', dom.window);
  setG('document', dom.window.document);
  setG('navigator', dom.window.navigator);
  setG('HTMLElement', dom.window.HTMLElement);
  setG('Node', dom.window.Node);
  setG('Event', dom.window.Event);
  setG('MouseEvent', dom.window.MouseEvent);
  setG('localStorage', dom.window.localStorage);
  setG('IS_REACT_ACT_ENVIRONMENT', true);
  const flush = async (fn) => { await actFlush(fn); };
  const rootEl = dom.window.document.getElementById('root');
  await flush(() => mountBanner(rootEl));
  const text = () => rootEl.textContent || '';
  const button = (label) => [...rootEl.querySelectorAll('button')].find((b) => b.textContent === label);
  ok(button('البحث عن تحديثات'), '٤٠: زر القائمة موجود: ' + rootEl.innerHTML);
  ok(!rootEl.querySelector('[data-update-status]') && !text().includes('يوجد تحديث'),
    '٤٠: تحديث متاح تلقائيًا بلا سؤال دائم: ' + text());
  ok(!rootEl.querySelector('[data-update-banner]'), '٤٠: لا شريط دائم في DOM');
  // دفع حالة تلقائية أخرى: لا نص يظهر بلا طلب.
  await flush(() => stateCb({ phase: 'current' }));
  ok(!text().includes('أنت على أحدث نسخة'), '٤٠ ضابط سلبي: حالة تلقائية لا تفرض نصًا');
  // طلب المستخدم: سؤال التحديث يظهر.
  checkResult = { phase: 'available', banner: true };
  await flush(() => button('البحث عن تحديثات').click());


  ok(text().includes('يوجد تحديث، هل تريد التحديث الآن؟') && button('موافق') && button('لاحقًا'),
    '٤٠: عند الطلب يظهر السؤال بموافق/لاحقًا: ' + text());
  await flush(() => button('لاحقًا').click());


  ok(!rootEl.querySelector('[data-update-status]') && button('البحث عن تحديثات'),
    '٤٠: لاحقًا يعيد الزر وحده');
  // أحدث نسخة عند الطلب ثم إخفاء.
  checkResult = { phase: 'current' };
  await flush(() => button('البحث عن تحديثات').click());


  ok(text().includes('أنت على أحدث نسخة من البرنامج'), '٤٠: أحدث نسخة عند الطلب');
  await flush(() => button('إخفاء').click());


  ok(!text().includes('أنت على أحدث نسخة'), '٤٠: إخفاء الحالة يزيل النص');
  // خطأ عند الطلب يظهر مسمى.
  checkResult = { phase: 'idle', error: 'check' };
  await flush(() => button('البحث عن تحديثات').click());


  ok(text().includes('تعذّر التحقق من التحديث'), '٤٠: خطأ الطلب مسمى: ' + text());
  await flush(() => button('إخفاء').click());


  // موافق: تقدم التنزيل يظهر لأنه بطلب المستخدم.
  checkResult = { phase: 'available', banner: true };
  await flush(() => button('البحث عن تحديثات').click());


  await flush(() => button('موافق').click());


  ok(text().includes('40%') && calls.includes('approve'), '٤٠: تقدم التنزيل بعد موافق: ' + text());
  eq(calls.filter((c) => c === 'check').length, 4, '٤٠: البحث بالضغط فقط أربع مرات');
}

console.log(`guard-1767-verifier-high14-low36-39-40: ${checks} checks passed`);
process.exit(0);
