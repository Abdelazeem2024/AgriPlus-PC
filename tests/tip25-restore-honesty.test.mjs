import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { DatabaseSync } from 'node:sqlite'; import Module from 'node:module';
const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'torn-'));
class Compat {
  constructor(f) { this._db = new DatabaseSync(f); }
  exec(s) { return this._db.exec(s); }
  pragma(s, o = {}) { const r = this._db.prepare(`PRAGMA ${s}`).all(); return o.simple ? (r.length ? Object.values(r[0])[0] : undefined) : r; }
  prepare(s) { const n = s.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, ':$1'); const st = this._db.prepare(n);
    const w = (a) => a.length === 1 && a[0] && typeof a[0] === 'object' && !Array.isArray(a[0]) && !(a[0] instanceof Uint8Array) ? [Object.fromEntries(Object.entries(a[0]).map(([k, v]) => [k, v === undefined ? null : v]))] : a.map(x => (x === undefined ? null : x));
    return { run: (...a) => st.run(...w(a)), get: (...a) => st.get(...w(a)), all: (...a) => st.all(...w(a)) }; }
  transaction(fn) { return (...a) => { this._db.exec('BEGIN IMMEDIATE'); try { const r = fn(...a); this._db.exec('COMMIT'); return r; } catch (e) { try { this._db.exec('ROLLBACK'); } catch {} throw e; } }; }
  async backup(dest) { return null; }
  close() { return this._db.close(); }
}
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return { app: { getPath: () => TMP, getVersion: () => '1.7.6', isPackaged: true } };
  if (req === 'better-sqlite3') return Compat;
  return origLoad.call(this, req, parent, isMain);
};
const require = Module.createRequire(path.join(ROOT, 'package.json'));
const dbMod = require(path.join(ROOT, 'electron/db.cjs'));

const payload = {
  customers: [{ id: 'c1', name: 'أحمد', phone: '0100', address: '', openingBalance: 0, createdAt: '2026-12-09', updatedAt: '2026-12-09' }],
  products: [{ id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200, currentStock: 100, createdAt: '2026-12-09', updatedAt: '2026-12-09' }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', date: '2026-12-09', subtotal: 400, discount: 0, total: 400, items: '{"torn": true', createdAt: '2026-12-09', updatedAt: '2026-12-09' }],
  collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [],
  stockMovements: [], inventoryLayers: [], auditLogs: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial' }, trialStart: new Date().toISOString()
};

const checked = dbMod.validateAndSanitizeImportPayload(payload);

const base = {
  customers: [{ id: 'c1', name: 'أحمد', phone: '0100', address: '', openingBalance: 0, createdAt: '2026-12-09', updatedAt: '2026-12-09' }],
  products: [{ id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200, currentStock: 100, createdAt: '2026-12-09', updatedAt: '2026-12-09' }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', date: '2026-12-09', subtotal: 400, discount: 0, total: 400, items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }], createdAt: '2026-12-09', updatedAt: '2026-12-09' }],
  collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [],
  stockMovements: [], inventoryLayers: [], auditLogs: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial' }, trialStart: new Date().toISOString()
};

const failures = [];

// 1) بنود ممزوقة: رفض بالاسم، ولا '[]' في القاعدة
const torn = JSON.parse(JSON.stringify(base));
torn.invoices[0].items = '{"torn": true';
const tornChecked = dbMod.validateAndSanitizeImportPayload(torn);
console.log('torn ->', JSON.stringify({ ok: tornChecked.ok, error: tornChecked.error ? String(tornChecked.error).slice(0, 120) : undefined }));
{ const __agriCond = (tornChecked.ok); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('ملف ببنود ممزوقة اتقبل — والصح يُرفض بالاسم');
else { const __agriCond = (!String(tornChecked.error || '').includes('INV-1')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('الرفض ما سمّاش الفاتورة: ' + tornChecked.error); } }

// 2) نسخة بلا طبقات تكلفة مع أرصدة: تُستعاد بتحذير مسمّى لا كنجاح نظيف
const noLayers = JSON.parse(JSON.stringify(base));
delete noLayers.inventoryLayers;
const noLayersChecked = dbMod.validateAndSanitizeImportPayload(noLayers);
const layerWarning = (noLayersChecked.warnings || []).find((w) => String(w).includes('طبقات'));
console.log('no-layers ->', JSON.stringify({ ok: noLayersChecked.ok, layerWarning: layerWarning ? layerWarning.slice(0, 140) : null }));
{ const __agriCond = (!noLayersChecked.ok); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('نسخة بلا طبقات اترفضت — المطلوب استعادة بتحذير');
else { const __agriCond = (!layerWarning); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('مافيش تحذير بغياب الطبقات');
else { const __agriCond = (!String(layerWarning).includes('مبيد')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('التحذير ما سمّاش الصنف'); } } }

// 3) الكنترول: نسخة كاملة بطبقات وبنود سليمة — بلا تحذير طبقات
const full = JSON.parse(JSON.stringify(base));
full.inventoryLayers = [{ id: 'l1', productId: 'p1', quantity: 100, unitCost: 150, date: '2026-12-09', seq: 1 }];
const fullChecked = dbMod.validateAndSanitizeImportPayload(full);
console.log('full ->', JSON.stringify({ ok: fullChecked.ok, warnings: (fullChecked.warnings || []).length }));
{ const __agriCond = (!fullChecked.ok); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('نسخة سليمة اترفضت: ' + fullChecked.error);
else { const __agriCond = ((fullChecked.warnings || []).some((w) => String(w).includes('طبقات'))); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('تحذير طبقات على نسخة فيها طبقات'); } }

// ١١ ديسمبر (بوابة عدّاد التنفيذ): الملف كان بيعدّ فشله في مصفوفة ويكتب سطر، فعدّاد التنفيذ
// شافه «صفر تأكيد» — حارس سليم بلا أثر تنفيذي. التحويل لـ`assert` بيحفظ نفس الفحوص وبيخلي
// التنفيذ مقيس. نفس الفحوص بالحرف، بس الفشل بقى تأكيدًا.
assert.deepEqual(failures, [], failures.join(' | '));
console.log('OK: بنود ممزوقة تُرفض بالاسم، ونسخة بلا طبقات تُستعاد بتحذير مسمّى، والنسخة الكاملة بلا تحذير');
process.exit(0);
