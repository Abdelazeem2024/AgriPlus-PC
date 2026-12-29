// Shared harness: real db.cjs (better-sqlite3 under Electron ABI) + real AppContext bundle.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { createRequire } from 'node:module';

export const ROOT = process.cwd();
export const requireFromRoot = createRequire(path.join(ROOT, 'package.json'));
const STUB_PATH = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');

export function loadDb(userDataDir) {
  fs.mkdirSync(userDataDir, { recursive: true });
  const electronStub = {
    app: {
      getPath: () => userDataDir,
      getName: () => 'agri-plus',
      getVersion: () => '1.7.23',
      isPackaged: false,
      getAppPath: () => ROOT,
      on: () => {}, once: () => {}, whenReady: () => Promise.resolve(), quit: () => {}
    },
    ipcMain: { handle() {}, on() {}, once() {}, removeHandler() {} },
    dialog: {}, BrowserWindow: function () {}, shell: {}, Menu: { setApplicationMenu() {} },
    session: { defaultSession: { webRequest: { onHeadersReceived() {}, onBeforeRequest() {} }, protocol: { handle() {} } } },
    protocol: { handle() {}, registerSchemesAsPrivileged() {} },
    nativeTheme: { on: () => {}, shouldUseDarkColors: false },
    Tray: class {}, Notification: class { show() {} }
  };
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return electronStub;
    return originalLoad.call(this, request, ...rest);
  };
  try {
    return requireFromRoot(path.join(ROOT, 'electron', 'db.cjs'));
  } finally {
    Module._load = originalLoad;
  }
}

export async function buildAppContextBundle() {
  const esbuild = requireFromRoot('esbuild');
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-appctx-'));
  const outfile = path.join(outDir, 'appcontext.cjs');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'store', 'AppContext.tsx')],
    bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'transform',
    logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'react-stub',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: STUB_PATH, external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB_PATH, external: true }));
      }
    }]
  });
  return outfile;
}

export async function buildLibBundle(entryRel, outName) {
  const esbuild = requireFromRoot('esbuild');
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-lib-'));
  const outfile = path.join(outDir, outName + '.cjs');
  await esbuild.build({
    entryPoints: [path.join(ROOT, entryRel)],
    bundle: true, format: 'cjs', platform: 'node', outfile,
    logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' }
  });
  return outfile;
}

export function makeLocalStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
    _dump: () => Object.fromEntries(store)
  };
}

export function installGlobals({ localStorageImpl, onAlert, onConfirm }) {
  const win = {
    electronAPI: null,
    addEventListener: () => {}, removeEventListener: () => {}, focus: () => {},
    alert: (m) => onAlert && onAlert(String(m)),
    confirm: (m) => { if (onConfirm) onConfirm(String(m)); return true; },
    setInterval, clearInterval, setTimeout, clearTimeout
  };
  const doc = {
    documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: {} },
    body: { style: {} }, visibilityState: 'visible',
    addEventListener: () => {}, removeEventListener: () => {},
    activeElement: null
  };
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = localStorageImpl;
  if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node-sim' }, configurable: true });
  return { win, doc };
}

/**
 * Mounts the real AppProvider with the real SQLite write path behind it.
 */
export async function mountWithRealDb({ dbMod, bundlePath, tag }) {
  const stub = requireFromRoot(STUB_PATH);
  stub.__resetHooks();
  const alerts = [];
  const confirms = [];
  const storage = makeLocalStorage();
  const env = installGlobals({ localStorageImpl: storage, onAlert: (m) => alerts.push(m), onConfirm: (m) => confirms.push(m) });
  const mod = requireFromRoot(bundlePath);

  let pending = false, dirty = true;
  stub.__setScheduler(() => { pending = true; dirty = true; });

  const saveCalls = [];
  const saveResults = [];
  const api = {
    dbInitStatus: async () => ({ ok: true }),
    dbLoad: async () => {
      try { return { success: true, data: dbMod.loadAllData() }; }
      catch (e) { return { success: false, error: String(e && e.message || e) }; }
    },
    dbSave: async (payload, options) => {
      const o = options && typeof options === 'object' ? { ...options } : {};
      delete o.fullRestore;
      saveCalls.push({ tag, payload, options: o });
      try {
        const res = dbMod.saveAllData(payload, o);
        saveResults.push(res);
        return res;
      } catch (e) {
        const res = { success: false, error: String(e && e.message || e) };
        saveResults.push(res);
        return res;
      }
    },
    dbNextInvoiceNumber: async () => {
      try { return { success: true, number: dbMod.allocateNextInvoiceNumber() }; }
      catch (e) { return { success: false, error: String(e && e.message || e) }; }
    },
    dbExportJson: async () => {
      try { return { success: true, data: dbMod.exportJson() }; }
      catch (e) { return { success: false, error: String(e && e.message || e) }; }
    },
    dbAckInvoiceSeqWarning: async () => ({ ok: true }),
    onRequestFlushBeforeClose: () => () => {},
    notifyFlushComplete: () => {},
    focusWindow: () => {},
    showMessageSync: (m) => alerts.push(String(m)),
    showConfirmSync: (m) => { confirms.push(typeof m === 'object' && m ? JSON.stringify(m) : String(m)); return true; }
  };
  env.win.electronAPI = api;

  function pump() {
    let guard = 0;
    while (dirty && guard++ < 60) {
      dirty = false;
      stub.__beginRender();
      mod.AppProvider({ children: null });
      for (const eff of stub.__takeEffects()) { try { eff(); } catch { /* ignore */ } }
    }
  }
  pump();

  async function settle(ms = 60) {
    const end = Date.now() + ms;
    do {
      await new Promise((r) => setTimeout(r, 1));
      pump();
    } while (Date.now() < end);
  }
  await settle(80);
  pump();

  return { mod, stub, api, alerts, confirms, saveCalls, saveResults, settle, pump, storage, env, ctx: () => stub.__lastProviderValue() };
}

// ============================================================================
// إعادة إنتاج مصغّرة: تصدير ← استيراد بيغيّر إجمالي المرتجع (فاتورة عليها خصم).
// التشغيل:  ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron repro-import-return-total.mjs
// الكود بيستخدم مسار الكتابة الحقيقي (AppContext) والقاعدة الحقيقية، وما بيلمسش أي ملف في الحزمة.
// الخروج: 1 = العيب موجود (الإجمالي اتغيّر) · 0 = ما اتغيّرش.
// ============================================================================
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'repro-import-'));
const userData = path.join(work, 'shop', 'userData');
const dbMod = loadDb(userData);
dbMod.initDatabase();
const bundlePath = await buildAppContextBundle();
const h = await mountWithRealDb({ dbMod, bundlePath, tag: 'repro' });
const ctx = () => h.ctx();
const today = new Date().toLocaleDateString('en-CA');

await ctx().addCustomer({ name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0 });
await h.settle(250);
await ctx().addProduct({ name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, category: 'insecticide', notes: '' });
await h.settle(250);
await ctx().addRepresentative({ name: 'مندوب', phone: '', company: '', region: '', notes: '' });
await h.settle(250);
const d1 = ctx().data;
await ctx().addStockReceipt({ representativeId: d1.representatives[0].id, representativeName: d1.representatives[0].name, items: [{ productId: d1.products[0].id, productName: d1.products[0].name, quantity: 10, unitCost: 100 }], date: today, notes: '', paidAmount: 0 });
await h.settle(350);
const d2 = ctx().data;
// فاتورة: بندين × 150 = 300، خصم 30 ⇒ الصافي 270
await ctx().addInvoice({
  customerId: d2.customers[0].id, customerName: d2.customers[0].name,
  items: [{ productId: d2.products[0].id, productName: d2.products[0].name, quantity: 2, unitPrice: 150, total: 300 }],
  subtotal: 300, discount: 30, total: 270, notes: '', date: today
}, 0);
await h.settle(450);
const d3 = ctx().data;
const inv = d3.invoices[0];
// مرتجع وحدة واحدة من الاثنتين: إجماليها 150، ونصيبها من الخصم 15 ⇒ الصافي 135
await ctx().addReturn({
  invoiceId: inv.id, customerId: inv.customerId, customerName: inv.customerName,
  items: [{ productId: inv.items[0].productId, productName: inv.items[0].productName, quantity: 1, unitPrice: 150, total: 150 }],
  total: 150, refundAmount: 0, date: today, notes: ''
});
await h.settle(450);

const retStored = ctx().data.returns[0];
const exportA = dbMod.exportJson();

// تنصيب نضيف تماماً ← استيراد نفس الملف ← تصدير تاني
const freshUser = path.join(work, 'fresh', 'userData');
const fresh = loadDb(freshUser);
fresh.initDatabase();
const imp = fresh.importJson(exportA, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
const exportB = fresh.exportJson();

const A = JSON.parse(exportA), B = JSON.parse(exportB);
const rA = (A.returns || [])[0] || {};
const rB = (B.returns || [])[0] || {};
const iA = (A.invoices || [])[0] || {};
const grossPi = Math.round((rA.items || []).reduce((s, it) => s + Number(it.total || 0), 0) * 100);

console.log('الفاتورة: إجمالي ' + iA.subtotal + ' · خصم ' + iA.discount + ' · صافي ' + iA.total);
console.log('المرتجع: مجموع سطوره ' + (grossPi / 100).toFixed(2) + ' (إجمالي، قبل حصة الخصم)');
console.log('إجمالي المرتجع بعد الكتابة الحقيقية : ' + rA.total);
console.log('إجمالي المرتجع بعد التصدير ← الاستيراد: ' + rB.total);
console.log('تحذيرات الاستيراد: ' + JSON.stringify(imp && imp.warnings || []));
console.log('رصيد العميل قبل الاستيراد: ' + ((Number(iA.total || 0) - Number(rA.total || 0))).toFixed(2)
  + ' · بعده: ' + ((Number((B.invoices || [])[0]?.total || 0) - Number(rB.total || 0))).toFixed(2));
const changed = Math.round(Number(rA.total || 0) * 100) !== Math.round(Number(rB.total || 0) * 100);
// تسجيل تأكيد حقيقي للبوابة: الملف ده سكربت بيخرج بـexit code، والبوابة بتعدّ التأكيدات — بدون
// السطر ده بيتقرا «بلا تنفيذ» رغم إنه بيفحص فعلاً. الاتنين: المقارنة نفسها + اللي اتقال في التحذيرات.
assert.equal(changed, false, 'إجمالي المرتجع اتغيّر بالاستيراد: ' + rA.total + ' ← ' + rB.total);
assert.equal(Math.round(Number((B.invoices || [])[0]?.total || 0) * 100), Math.round(Number(iA.total || 0) * 100), 'إجمالي الفاتورة اتغيّر في الرحلة');
console.log(changed ? 'النتيجة: العيب اتكرر — إجمالي المرتجع اتغيّر بالاستيراد.' : 'النتيجة: ما اتغيّرش.');
console.log('مجلد العمل: ' + work);
process.exit(changed ? 1 : 0);
