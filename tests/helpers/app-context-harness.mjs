/**
 * حزمة اختبار: تحزم src/store/AppContext.tsx مع بديل React مصغّر وتُركّب AppProvider
 * داخل Node مع window/document/localStorage وهميين، حتى تُختبر سلوكيات الحفظ
 * والتراجع الحقيقية (لا نص الشيفرة).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';
import { applySavePayload } from './apply-save-payload.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const STUB_PATH = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');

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

function installGlobals({ localStorageImpl, onAlert, onConfirm, matchMedia }) {
  const listeners = { window: [], document: [] };
  const win = {
    electronAPI: null,
    addEventListener: (t, fn) => listeners.window.push([t, fn]),
    removeEventListener: () => {},
    focus: () => {},
    alert: (m) => onAlert && onAlert(String(m)),
    confirm: (m) => { if (onConfirm) onConfirm(String(m)); return true; },
    setInterval: setInterval,
    clearInterval: clearInterval,
    ...(matchMedia ? { matchMedia } : {})
  };
  const doc = {
    documentElement: { classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: {} },
    body: { style: {} },
    visibilityState: 'visible',
    addEventListener: (t, fn) => listeners.document.push([t, fn]),
    removeEventListener: () => {}
  };
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = localStorageImpl;
  if (!globalThis.navigator) { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node-test' }, configurable: true }); }
  return { win, doc, listeners };
}

// ١٢ ديسمبر: الباندل كان بيتعمل من الأول في **كل** `mountAppProvider` — حارس بيعمل ٥ تركيبات
// كان بيصرف ~٧٥ ثانية في esbuild وحده وبيتقاس «بطيء» أو بيتقتل على المهلة. نفس العملية، نفس
// الملفات: باندل واحد لكل عملية كفاية (مفيش حارس بيعدّل src في نص التشغيل).
let appContextBundleMemo = null;
export async function buildAppContextBundle() {
  if (appContextBundleMemo && fs.existsSync(appContextBundleMemo)) return appContextBundleMemo;
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agriplus-appctx-'));
  const outfile = path.join(outDir, 'appcontext.cjs');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'store', 'AppContext.tsx')],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile,
    jsx: 'transform',
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'react-stub',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: STUB_PATH, external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB_PATH, external: true }));
      }
    }]
  });
  // ١٢ ديسمبر: **مافيش `esbuild.stop()` هنا.** جرّبتها لإفراغ مقبض الخدمة، فقتلت بناءات
  // متزامنة في نفس العملية وخرّبت حراس (tip25/tip30 بقوا أحمر). الحارس اللي بيسيب العملية
  // حية (m74) اتعالج في ملفه: خروج صريح.
  appContextBundleMemo = outfile;
  return outfile;
}

/**
 * @param {object} opts
 * @param {(payload:any)=>any} opts.dbSave سلوك dbSave الوهمي
 * @param {any} opts.initialData بيانات dbLoad الأولية
 */
export async function mountAppProvider(opts = {}) {
  const alerts = [];
  const confirms = [];
  const storage = opts.storage || makeLocalStorage();
  const env = installGlobals({ localStorageImpl: storage, onAlert: (m) => alerts.push(m), onConfirm: (m) => confirms.push(m), matchMedia: opts.matchMedia });
  const stub = require(STUB_PATH);
  stub.__resetHooks();

  const bundlePath = opts.bundlePath || (await buildAppContextBundle());
  delete require.cache[require.resolve(bundlePath)];
  const mod = require(bundlePath);

  let pending = false;
  let dirty = true;
  stub.__setScheduler(() => { pending = true; dirty = true; });

  const emptyData = {
    customers: [], representatives: [], products: [], invoices: [], collections: [],
    returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
    payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'شركة المباح', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: new Date().toISOString()
  };

  const saveCalls = [];
  const rawSaveCalls = [];
  // M08: saveCalls entries are the state after the DB applies the payload
  // (delta upserts/deletes merged), with the raw envelope markers attached.
  let appliedState = JSON.parse(JSON.stringify(opts.initialData || emptyData));
  let closeFlush = null;
  // AG-P1-س2 (د): الخيارات التي جاءت مع كل حفظ (مثل إقرار حذف واسع) — الشاشة تقرؤها القاعدة.
  const saveOptions = [];
  const ackCalls = [];
  const api = {
    dbInitStatus: async () => ({ ok: true }),
    // loadExtra: حقول تُضاف إلى نتيجة التحميل كما تُعاد من العملية الرئيسية (مثل إشعار عدّاد الفواتير).
    dbLoad: async () => ({ success: true, data: { ...(opts.initialData || emptyData), ...(opts.loadExtra || {}) } }),
    dbAckInvoiceSeqWarning: async () => { ackCalls.push(1); return { ok: true }; },
    dbSave: async (payload, options) => {
      rawSaveCalls.push(payload);
      const idx = saveCalls.length;
      saveCalls.push(payload);
      saveOptions.push(options || null);
      const res = opts.dbSave ? await opts.dbSave(payload, options) : { success: true };
      if (!res || res.success !== false) {
        appliedState = applySavePayload(appliedState, payload);
        saveCalls[idx] = appliedState;
      }
      return res;
    },
    dbExportJson: async () => ({ success: true, data: '{}' }),
    // AG-P2-N1: مسار الإغلاق الحقيقي — يُستدعى من الاختبار لقياس ما يُكتب عند الإغلاق
    onRequestFlushBeforeClose: (cb) => { closeFlush = cb; return () => { closeFlush = null; }; },
    notifyFlushComplete: () => {},
    focusWindow: () => {},
    showMessageSync: (m) => alerts.push(String(m)),
    // tip25-ج: الحوار يُسجَّل كما يُعرض — جملة لم يلتقطها أحد جملة لا يمكن مراجعتها
    showConfirmSync: (m) => { confirms.push(typeof m === 'object' && m ? JSON.stringify(m) : String(m)); return true; }
  };
  if (opts.electronAPI) Object.assign(api, opts.electronAPI);
  env.win.electronAPI = api;

  function pump() {
    let guard = 0;
    while (dirty && guard++ < 50) {
      dirty = false;
      stub.__beginRender();
      mod.AppProvider({ children: null });
      for (const eff of stub.__takeEffects()) {
        try { eff(); } catch { /* ignore */ }
      }
    }
  }

  pump();

  async function settle(ms = 40) {
    const end = Date.now() + ms;
    do {
      await new Promise((r) => setTimeout(r, 1));
      pump();
    } while (Date.now() < end);
  }

  await settle(60);
  pump();

  const ctx = () => stub.__lastProviderValue();

  return { mod, ctx, stub, env, alerts, confirms, saveCalls, rawSaveCalls, savedState: () => appliedState, saveOptions, ackCalls, settle, pump, storage, api, emptyData, closeFlush: async () => { if (closeFlush) await closeFlush(); } };
}
