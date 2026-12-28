/**
 * حزمة المشرف: تُركّب المتجر الحقيقي (src/store/AppContext.tsx كما هو) فوق طبقة الحفظ الحقيقية
 * (electron/db.cjs على SQLite)، فمافيش أي محاكاة لأي منهما. الكتابة تمرّ: دالة المتجر ⇒ dbSave ⇒
 * قاعدة SQLite على القرص. والقراءة من ثلاث جهات: (١) الملف المحفوظ عبر loadAllData، (٢) قيم
 * المتجر ودوال المحاسبة الحقيقية، (٣) الصفحة الحقيقية عند الحاجة.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';


import { buildAll, libs, CACHE } from './build.mjs';

// ١٥ ديسمبر: كان المسار مثبّتاً على شجرة قديمة (`/downloads/x/AgriPlus-PC-1.7.38-patch18`)،
// فأي تشغيل على زيب مفكوك في مكان تاني كان بيفشل بـ`ERR_MODULE_NOT_FOUND` ويبان كأنه عيب منتج.
// الشجرة بقت بتتحدّد من موقع الحزمة نفسها (`tests/super/` ⇒ جذر الشجرة).
export const TREE = process.env.AGRI_TREE || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
// أدوات الشجرة نفسها — بمسار نسبي للشجرة عشان الحزمة تشتغل على أي جهاز.
const { loadDbModule } = await import(path.join(TREE, 'tests/helpers/db-harness.mjs'));
const { makeLocalStorage } = await import(path.join(TREE, 'tests/helpers/app-context-harness.mjs'));
process.chdir(TREE);
const require = createRequire(import.meta.url);
const STUB = path.join(CACHE, 'react-stub.cjs');

function installGlobals(localStorageImpl, alerts, confirms) {
  const listeners = { window: [], document: [] };
  const win = {
    electronAPI: null,
    addEventListener: (t, fn) => listeners.window.push([t, fn]),
    removeEventListener: () => {},
    focus: () => {},
    alert: (m) => alerts.push(String(m)),
    confirm: (m) => { confirms.push(String(m)); return true; },
    setInterval, clearInterval,
    location: { href: 'file:///index.html' },
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
  };
  const doc = {
    documentElement: { classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: {} },
    body: { style: {} },
    visibilityState: 'visible',
    addEventListener: (t, fn) => listeners.document.push([t, fn]),
    removeEventListener: () => {},
    querySelector: () => null
  };
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = localStorageImpl;
  if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node-super' }, configurable: true });
  return win;
}

export const OLD = '2026-10-01T09:00:00.000Z';
const liveTrial = () => new Date(Date.now() - 2 * 86400000).toISOString();

export function emptyData(over = {}) {
  return {
    customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل المشرف', phone: '0100', address: 'القاهرة', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: liveTrial(), ...over
  };
}

/**
 * @param {object} opts
 * @param {object} opts.initialData بيانات تُكتب في القاعدة الحقيقية قبل التركيب
 */
export async function mount(opts = {}) {
  const dbm = loadDbModule({ tag: opts.tag || 'sup' });
  const db = dbm.db;
  const initial = opts.initialData || emptyData();
  const seedRes = db.saveAllData(JSON.parse(JSON.stringify(initial)), { internal: true, replaceAll: true, fullRestore: true });
  if (!seedRes || seedRes.success !== true) throw new Error('seed failed: ' + JSON.stringify(seedRes));
  if (opts.trialStartPastDays) {
    const past = new Date(Date.now() - opts.trialStartPastDays * 86400000).toISOString();
    try { db.writeTrialStart(past); } catch (e) { /* ignore */ }
    try { db.writeFirstSeenAt(past); } catch (e) { /* ignore */ }
  }

  const alerts = [];
  const confirms = [];
  const storage = makeLocalStorage();
  const win = installGlobals(storage, alerts, confirms);

  const calls = { save: [], load: 0, unknown: [] };
  const api = {
    dbLoad: async () => { calls.load++; return { success: true, data: db.loadAllData() }; },
    dbSave: async (payload, options) => {
      calls.save.push({ at: Date.now(), tables: Object.keys(payload || {}).length });
      return payload && payload.__delta ? db.saveDeltaData(payload, options || {}) : db.saveAllData(payload, options || {});
    },
    dbNextInvoiceNumber: async () => ({ success: true, number: db.allocateNextInvoiceNumber() }),
    dbAckInvoiceSeqWarning: async () => ({ ok: true }),
    dbExportJson: async () => ({ success: true, data: JSON.stringify(db.loadAllData()) }),
    dbImportJson: async (jsonStr) => db.importJson(jsonStr),
    authVerifyProfitPassword: async (p) => db.verifyProfitPassword(p),
    authSetProfitPassword: async (o, n) => db.setProfitPassword(o, n),
    authClearAllData: async (p) => db.clearAllDataVerified(p),
    getMachineId: async () => 'SUPER-MACHINE',
    licenseValidate: async () => ({ valid: true, ok: true, state: 'valid', canRead: true, canWrite: true }),
    openExternal: () => {},
    onRequestFlushBeforeClose: () => () => {},
    notifyFlushComplete: () => {},
    focusWindow: () => {},
    showMessageSync: (m) => alerts.push(String(m)),
    // PC-003: طابور مزامنة قابل للتحكم من السيناريو — عشان نقيس التكرار عند انقطاع بين
    // تطبيق العملية وتعليمها مطبقة. __syncOps بيرجّع العمليات، __syncMarks بيسجل التعليمات،
    // و__syncFire بيشغّل الدورة تاني زي حدث «ops-pending».
    syncPendingOps: async () => ({ ops: typeof globalThis.__syncOps === 'function' ? globalThis.__syncOps() : [] }),
    syncMarkApplied: async (ids, err) => { (globalThis.__syncMarks = globalThis.__syncMarks || []).push({ ids, err: err ?? null }); },
    onSyncEvent: (cb) => { globalThis.__syncFire = cb; return () => {}; },
    showConfirmSync: (m) => { confirms.push(String(m)); return true; }
  };
  win.electronAPI = api;

  const stub = require(STUB);
  stub.__resetHooks();
  const { appctx } = await buildAll();
  const bundlePath = appctx;
  delete require.cache[require.resolve(bundlePath)];
  const mod = require(bundlePath);

  let pending = false, dirty = true;
  stub.__setScheduler(() => { pending = true; dirty = true; });
  const pump = () => {
    let g = 0;
    while (dirty && g++ < 60) {
      dirty = false;
      stub.__beginRender();
      mod.AppProvider({ children: null });
      for (const eff of stub.__takeEffects()) { try { eff(); } catch (e) { /* ignore */ } }
    }
  };
  const settle = async (ms = 80) => {
    const end = Date.now() + ms;
    do { await new Promise(r => setTimeout(r, 2)); pump(); } while (Date.now() < end);
  };
  pump();
  await settle(120);
  pump();

  const ctx = () => stub.__lastProviderValue();
  const saved = () => db.loadAllData();
  return { db, ctx, stub, alerts, confirms, settle, pump, calls, saved, dbm, storage };
}

/** مقارنة رقمية بقروش */
export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** مجموعة قياسات: كل بند له متوقع وواقع وحكم. */
export function makeChecks() {
  const list = [];
  return {
    eq(label, expected, actual, tol = 0.005) {
      const ok = Math.abs(Number(expected) - Number(actual)) <= tol;
      list.push({ label, expected: r2(expected), actual: r2(actual), ok });
      return ok;
    },
    is(label, expected, actual) {
      const ok = expected === actual;
      list.push({ label, expected, actual, ok });
      return ok;
    },
    note(label, actual) { list.push({ label, actual, ok: null }); },
    get list() { return list; },
    dump(name, extra = {}) {
      const bad = list.filter(c => c.ok === false);
      console.log('RESULT ' + JSON.stringify({ scenario: name, pass: bad.length === 0, failed: bad.length, checks: list, ...extra }));
      return bad.length;
    }
  };
}
export { libs };
