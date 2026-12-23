/**
 * PC-019 (١٥ ديسمبر، مقاس): تعديل تاريخ/تكلفة استلام فيه **سطرين لنفس الصنف بنفس التكلفة**
 * كان بيترفض بالكامل. السبب: مفتاح الطبقة `receipt::date::cost` بيتكرر، فالقاعدة بترفض الحفظ
 * («صفّان في طبقات المخزون يحملان المعرّف نفسه») والتخصيص كله بيقف.
 *
 * الحارس بيمشي المسار الحقيقي: `reallocateProductFifo` ⇒ `saveAllData` (SQLite) ⇒ `loadAllData`.
 * مقاس قبل الإصلاح: الحفظ فشل والطبقات صفر · بعده: ٦ وحدات في طبقتين.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import esbuild from 'esbuild';
import { loadDbModule } from './helpers/db-harness.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules/.tmp', `pc019g-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export { reallocateProductFifo } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const { reallocateProductFifo } = await import(out);
const { db } = loadDbModule({ tag: 'pc019-guard' });
db.initDatabase();

const receipt = { id: 'rc1', date: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z', items: [{ productId: 'p1', quantity: 3, unitCost: 50 }, { productId: 'p1', quantity: 3, unitCost: 50 }] };
const r = reallocateProductFifo({ productId: 'p1', receipts: [receipt], layers: [] });
const ids = r.layers.map((l) => l.id);
console.log('  مفاتيح الطبقات:', JSON.stringify(ids));

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

eq('١) الطبقتين اتولدوا بمفتاحين مختلفين', new Set(ids).size, 2);
eq('٢) والكمية الكلية ٦', r.layers.reduce((s, l) => s + Number(l.quantity), 0), 6);

const base = {
  customers: [], representatives: [],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 50, salePrice: 90, minStock: 0, currentStock: 6, createdAt: '2026-12-01', updatedAt: '2026-12-01' }],
  invoices: [], collections: [], returns: [], stockReceipts: [receipt], inventoryLayers: r.layers,
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'م', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: new Date().toISOString()
};
const saved = db.saveAllData(base, { internal: true, replaceAll: true, fullRestore: true });
console.log('  الحفظ:', JSON.stringify({ ok: saved && saved.success, err: String((saved && saved.error) || '').slice(0, 90) }));
eq('٣) الحفظ اتحفظ (مكانش بيترفض)', saved && saved.success, true);

const back = db.loadAllData().inventoryLayers || [];
eq('٤) الطبقات اللي على القرص: ٦ وحدات', back.reduce((s, l) => s + Number(l.quantity), 0), 6);
eq('٥) ومعرّفين مختلفين', new Set(back.map((l) => l.id)).size, 2);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
