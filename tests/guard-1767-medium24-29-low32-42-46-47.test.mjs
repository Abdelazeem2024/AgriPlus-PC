/**
 * متوسط ٢٤-٢٩ + منخفض ٣٢،٤٢،٤٦،٤٧ — حارس سلوكي بالأرقام (قاعدة اليقين).
 * كل بند بضابط سلبي: إعادة العيب الأصلي تُسقط تأكيدًا هنا.
 * ٢٤ seq لكل صنف بلا كسور · ٢٥ مخطط drizzle = القاعدة الفعلية ·
 * ٢٦ ترميم الفتح على القرص · ٢٧ تصدير JSON مرمّم مسمّى ثم استيراد ·
 * ٢٨ إسناد طبقة مجهولة · ٢٩ currentStock تعارض مسمّى لا نزع صامت ·
 * ٣٢ أول مدة بلا حالة معتمد في كل سطح · ٤٢ اختلاف إجمالي استلام مسمّى ·
 * ٤٦ عدّاد أجزاء صادق · ٤٧ نصا مصدر في شاشة الأصناف.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';
import { loadDbModule, basePayload, SqliteCompat } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
const require = createRequire(ROOT + '/package.json');
let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, m); };
const deep = (a, b, m) => { checks++; assert.deepEqual(a, b, m); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const DAY = '2026-12-01';

// ── حزمة المحاسبة + شاشة الأصناف ─────────────────────────────────────
const stubPath = path.join(ROOT, `.m2429-stub-${process.pid}.tsx`);
const entryPath = path.join(ROOT, `.m2429-entry-${process.pid}.tsx`);
const bundlePath = path.join(ROOT, `.m2429-bundle-${process.pid}.mjs`);
fs.writeFileSync(stubPath, `import React from 'react';
export const __fixture: any = { current: null };
const noop = () => undefined;
export function useApp(): any {
  const data = __fixture.current || {};
  return new Proxy({ data }, { get(t: any, prop) { return prop in t ? t[prop] : noop; } });
}
export function AppProvider({ children }: { children: React.ReactNode }) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entryPath, `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { __fixture } from ${JSON.stringify('./' + path.basename(stubPath))};
import * as accounting from './src/lib/accounting';
import { applyOpeningAdjustmentToData } from './src/lib/openingInventory';
import { repKnownLayers } from './src/lib/repReturnPricing';
import Products from './src/pages/Products';
export const acc: any = accounting;
export const applyOpeningAdjustment: any = applyOpeningAdjustmentToData;
export const knownLayers: any = repKnownLayers;
export function renderProducts(d: any) {
  __fixture.current = d;
  return renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(Products)));
}
`);
process.on('exit', () => { for (const p of [stubPath, entryPath, bundlePath]) { try { fs.unlinkSync(p); } catch { /* ignore */ } } });
await esbuild.build({
  entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'alias-app-context', setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); } }]
});
const { acc, applyOpeningAdjustment, knownLayers, renderProducts } = await import(bundlePath);

// ── ٢٤: seq لكل صنف ──────────────────────────────────────────────────
const { db, work } = loadDbModule({ tag: 'guard-m2429' });
deep(db.resolveLayerSeqs([1, 1, 2, 2, 3], ['a', 'b', 'a', 'b', 'a']), [1, 1, 2, 2, 3],
  '٢٤: seq=1 عند صنفين ليس مكررًا — صفر إعادة ترقيم');
deep(db.resolveLayerSeqs([10, 10, 11]), [1, 2, 3], '٢٤: فجوة مستحيلة ترقّم الصنف وحده بلا كسر 10.5');
deep(db.resolveLayerSeqs([1, 1.0166, 2]), [1, 2, 3], '٢٤: كسر قديم يُطبَّع صحيحًا بترتيبه');
deep(db.resolveLayerSeqs([10, 20, 20, 40]), [10, 20, 21, 40], '٢٤: مكرر بفجوة يأخذ الصحيح الحر فقط');
deep(db.resolveLayerSeqs([5], ['a'], new Map([['a', [5, 6]]])), [7],
  '٢٤: محجوز التفاضلي لا يُعاد لطبقة واردة');

// ── تجهيز محل: صنفان، استلام، أول مدة بلا حالة، طبقات ─────────────────
const rep = { id: 'r1', name: 'مندوب الشركة', phone: '', address: '', region: '', notes: '', status: 'active', createdAt: DAY, updatedAt: DAY };
const prod = (id, stock) => ({
  id, name: 'صنف ' + id, tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: stock,
  category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY
});
const openingDocNoStatus = {
  id: 'od1', docNumber: 'OD-1', openingDate: '2026-11-01', createdAt: DAY, updatedAt: DAY,
  entryMode: 'manual', groups: [], itemCount: 1, totalQuantity: 10, totalValuedAmount: 1000,
  unknownCostCount: 0, notes: '',
  items: [{ productId: 'p1', productName: 'صنف p1', quantity: 10, unitCost: 100, representativeId: 'r1' }]
  // بلا status عمدًا (٣٢)
};
const payload = basePayload({
  representatives: [rep],
  products: [prod('p1', 15), prod('p2', 5)],
  invoices: [], collections: [], stockMovements: [],
  stockReceipts: [{
    id: 'R1', representativeId: 'r1', representativeName: 'مندوب الشركة', date: '2026-11-05',
    items: [{ productId: 'p1', productName: 'صنف p1', quantity: 5, unitCost: 100 }],
    totalValue: 500, paidAmount: 0, notes: '', createdAt: DAY
  }],
  openingInventoryDocs: [openingDocNoStatus],
  inventoryLayers: [
    { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-05', seq: 1, createdAt: DAY },
    { id: 'L2', productId: 'p2', quantity: 5, unitCost: 100, receiptId: 'R2', date: '2026-11-05', seq: 1, createdAt: DAY },
    { id: 'L3', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'opening:od1', date: '2026-11-01', seq: 2, createdAt: DAY }
  ]
});
const saved = db.saveAllData(payload, { destructiveConfirmed: true });
ok(saved.success, 'حفظ التجهيز نجح: ' + JSON.stringify(saved).slice(0, 300));
const live = db.liveDatabase();
deep(live.prepare('SELECT id, seq FROM inventory_layers ORDER BY id').all().map(r => [r.id, r.seq]),
  [['L1', 1], ['L2', 1], ['L3', 2]], '٢٤: الحفظ أبقى seq كل صنف حرفيًا');
eq(live.prepare("SELECT status FROM opening_inventory_docs WHERE id='od1'").get().status, 'approved',
  '٣٢: غياب الحالة طُبّع معتمدًا عند الحفظ');

// ── ٢٥: مخطط drizzle = القاعدة الفعلية ───────────────────────────────
const schemaText = fs.readFileSync(path.join(ROOT, 'src/db/schema.ts'), 'utf8');
function parseSchema(text) {
  const out = new Map();
  const tableRe = /sqliteTable\('([^']+)', \{([\s\S]*?)\n\}(?:, \(table\) => \[primaryKey\(\{ columns: \[([^\]]*)\] \}\)\])?\);/g;
  let m;
  while ((m = tableRe.exec(text))) {
    const cols = [...m[2].matchAll(/(?:text|real|integer)\('([^']+)'\)/g)].map(x => x[1]);
    out.set(m[1], cols);
  }
  return out;
}
function schemaDiff(text, database) {
  const declared = parseSchema(text);
  const actual = new Map();
  for (const t of database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
    actual.set(t.name, database.prepare(`PRAGMA table_info(${t.name})`).all().map(c => c.name));
  }
  const diffs = [];
  for (const [t, cols] of actual) {
    if (!declared.has(t)) { diffs.push('جدول غائب من المخطط: ' + t); continue; }
    for (const c of cols) if (!declared.get(t).includes(c)) diffs.push(`عمود غائب: ${t}.${c}`);
    for (const c of declared.get(t)) if (!cols.includes(c)) diffs.push(`عمود زائد في المخطط: ${t}.${c}`);
  }
  for (const t of declared.keys()) if (!actual.has(t)) diffs.push('جدول زائد في المخطط: ' + t);
  return diffs;
}
deep(schemaDiff(schemaText, live), [], '٢٥: فرق المخطط عن القاعدة صفر جدولًا وعمودًا');
ok(schemaDiff(schemaText.replace("invoiceId: text('invoice_id')", "invoiceId: text('invoice_id_removed')"), live)
  .some(d => d.includes('collections.invoice_id')),
  '٢٥ ضابط سلبي: حذف عمود ربط التحصيل من المخطط يُكشف بالاسم');

// ── ٣٢: أول مدة بلا حالة في كل سطح ───────────────────────────────────
eq(acc.isOpeningDocApproved(openingDocNoStatus), true, '٣٢: بلا حالة = معتمد');
eq(acc.isOpeningDocApproved({ status: 'draft' }), false, '٣٢ ضابط سلبي: مسودة صريحة ليست اعتمادًا');
eq(acc.getRepresentativeOpeningStock('r1', { openingInventoryDocs: [openingDocNoStatus], products: payload.products }).value,
  1000, '٣٢: دين المندوب 10×100=1000');
ok(knownLayers({ stockReceipts: [], openingInventoryDocs: [openingDocNoStatus], inventoryLayers: payload.inventoryLayers }, 'r1', '2026-12-01')
  .some(l => String(l.id) === 'L3'), '٣٢: طبقة أول المدة تقبل مرتجع المندوب');
const adj = applyOpeningAdjustment(
  { ...payload, openingInventoryAdjustments: [] },
  { docId: 'od1', adjustmentType: 'reconciliation', reason: 'جرد', adjustedBy: 'المالك', date: DAY, lines: [{ productId: 'p1', deltaQuantity: 1, unitCost: 100 }] });
ok(adj.ok, '٣٢: تسوية أول مدة تقبل المستند بلا حالة: ' + JSON.stringify(adj).slice(0, 200));

// ── ٤٢: اختلاف إجمالي استلام ─────────────────────────────────────────
const mismatchReceipt = {
  id: 'R9', representativeId: 'r1', representativeName: 'مندوب الشركة', date: DAY, paidAmount: 0,
  items: [{ productId: 'p1', productName: 'صنف p1', quantity: 8, unitCost: 100 }], totalValue: 1000
};
const bd = acc.getStockReceiptValueBreakdown(mismatchReceipt, payload.products);
eq(bd.value, 1000, '٤٢: الرصيد على المخزَّن 1000');
eq(bd.linesValue, 800, '٤٢: سطوره 8×100=800');
eq(bd.mismatch, 200, '٤٢: الفرق مسمّى 200');
eq(acc.getStockReceiptValueBreakdown({ ...mismatchReceipt, totalValue: 800 }, payload.products).mismatch, 0,
  '٤٢ ضابط سلبي: مطابق = لا فرق');
ok(acc.documentTotalMismatches({ stockReceipts: [mismatchReceipt] })
  .some(m => m.kind === 'stockReceipt' && m.stored === 1000 && m.lines === 800),
  '٤٢: كشف الاختلاف يسمّي المستند برقميه');

// ── ٤٦: عدّاد الأجزاء ────────────────────────────────────────────────
const { repairLayerData } = require(path.join(ROOT, 'electron/layerRepair.cjs'));
const healthyParts = Array.from({ length: 12 }, () => ({ layerId: 'L1', productId: 'p1', quantity: 1, unitCost: 100 }));
const rep46 = repairLayerData({
  products: [{ id: 'p1' }],
  inventoryLayers: [{ id: 'L1', productId: 'undefined', quantity: 5, unitCost: 100, receiptId: 'R1' }],
  stockReceipts: [{ id: 'R1', items: [{ productId: 'p1', unitCost: 100 }] }],
  representativeReturns: [{ id: 'rr1', items: [{ productId: 'p1', consumedLayers: healthyParts }] }]
}).report;
eq(rep46.repairedLayers, 1, '٤٦: طبقة واحدة صُلحت');
eq(rep46.repairedParts, 0, '٤٦: 12 جزءًا سليمًا لا يُحسب (كان التنبيه يقول 13)');
const rep46b = repairLayerData({
  products: [{ id: 'p1' }],
  inventoryLayers: [{ id: 'L1', productId: '', quantity: 5, unitCost: 100 }],
  representativeReturns: [{ id: 'rr1', items: [{ productId: 'p1', consumedLayers: [{ layerId: 'L1', quantity: 1, unitCost: 100 }] }] }]
}).report;
eq(rep46b.repairedParts, 1, '٤٦: جزء هويته ناقصة فعلًا يُحسب واحدًا');

// ── ٢٨: إسناد طبقة مجهولة بالأرقام ───────────────────────────────────
const assignData = {
  products: [prod('p1', 15), prod('p2', 5)],
  inventoryLayers: [
    { id: 'LX', productId: '', quantity: 4, unitCost: 0, costUnknown: true, receiptId: 'R?', date: DAY, seq: 9 },
    { id: 'LY', productId: 'p2', quantity: 3, unitCost: 0, costUnknown: true, receiptId: 'ret-1', date: DAY, seq: 2 }
  ]
};
const assigned = acc.assignUnknownLayerInData(assignData, 'LX', 'p1', 50);
ok(assigned.ok, '٢٨: إسناد بلا صنف نجح');
eq(assigned.value, 200, '٢٨: قيمة الطبقة 4×50=200');
eq(assigned.nextData.products.find(p => p.id === 'p1').currentStock, 19, '٢٨: الرصيد 15+4=19');
const lx = assigned.nextData.inventoryLayers.find(l => l.id === 'LX');
eq(lx.productId, 'p1', '٢٨: الصنف كُتب');
ok(lx.costUnknown !== true, '٢٨: وسم المجهول مُسح');
eq(acc.assignUnknownLayerInData(assigned.nextData, 'LX', 'p1', 50).ok, false,
  '٢٨ ضابط سلبي: ضغط مكرر بعد الإسناد مرفوض');
eq(acc.assignUnknownLayerInData(assignData, 'LX', 'p1', 0).ok, false,
  '٢٨ ضابط سلبي: صفر بلا تأكيد هدية مرفوض');
const costFix = acc.assignUnknownLayerInData(assignData, 'LY', 'p2', 70);
ok(costFix.ok && costFix.value === 210, '٢٨: تصحيح تكلفة معروف الصنف 3×70=210');
eq(costFix.nextData.products.find(p => p.id === 'p2').currentStock, 5, '٢٨: تصحيح التكلفة لا يحرّك الرصيد');
eq(acc.assignUnknownLayerInData(assignData, 'LY', 'p1', 70).ok, false,
  '٢٨ ضابط سلبي: نقل طبقة معروفة الصنف مرفوض');

// ── ٤٧: نصا المصدر في شاشة الأصناف ───────────────────────────────────
const html = renderProducts({
  ...payload,
  inventoryLayers: [
    { id: 'LX', productId: '', quantity: 4, unitCost: 0, costUnknown: true, receiptId: 'R?', date: DAY },
    { id: 'LY', productId: 'p2', quantity: 3, unitCost: 0, costUnknown: true, receiptId: 'ret-1', date: DAY }
  ]
});
ok(html.includes('بلا صنف قابل للاستنتاج'), '٤٧: نص الطبقة المرمّمة بلا صنف');
ok(html.includes('صنفها معروف وتكلفتها غير معروفة'), '٤٧: نص التكلفة المجهولة من مستند');
ok(!html.includes('رجعت للرف بحذف أو تعديل مستند'), '٤٧: النص المضلّل القديم غائب');
ok(!html.includes('صحّح تكلفة السطر الأصلي'), '٤٧: لا طلب تعديل مستند بلا سطر');

// ── ٢٦: ترميم الفتح على القرص ────────────────────────────────────────
live.prepare("UPDATE inventory_layers SET product_id='undefined' WHERE id='L1'").run();
db.resignDbSeal(live);
const loaded1 = db.loadAllData();
ok(String(loaded1.layerRepairNotice || '').includes('ترميم'), '٢٦: تنبيه ترميم عند الفتح');
eq(live.prepare("SELECT product_id FROM inventory_layers WHERE id='L1'").get().product_id, 'p1',
  '٢٦: الترميم مكتوب على القرص لا الذاكرة');
const loaded2 = db.loadAllData();
ok(!loaded2.layerRepairNotice, '٢٦: فتح ثانٍ بلا تنبيه ترميم');

// ── ٢٧: تصدير JSON مرمّم مسمّى + استيراد ─────────────────────────────
live.prepare("UPDATE inventory_layers SET product_id='undefined' WHERE id='L1'").run();
db.resignDbSeal(live);
const exportPath = path.join(work, 'export-m2429.json');
const exp = db.exportJsonToFile(exportPath, { mode: 'full' });
ok(exp.success, '٢٧: تصدير متدفق نجح: ' + JSON.stringify(exp).slice(0, 200));
ok((exp.warnings || []).some(w => w.includes('ترميم')), '٢٧: تحذير الترميم في نتيجة التصدير');
const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
eq(exported.inventoryLayers.find(l => l.id === 'L1').productId, 'p1', '٢٧: قسم الطبقات مرمّم في الملف');
ok(!exported.inventoryLayers.some(l => !l.productId || l.productId === 'undefined'),
  '٢٧: لا طبقة بلا صنف/undefined في الملف كله');
ok(String(exported.exportMeta.layerRepair || '').includes('ترميم'), '٢٧: exportMeta يسمّي الترميم');
eq(live.prepare("SELECT product_id FROM inventory_layers WHERE id='L1'").get().product_id, 'p1',
  '٢٧: القرص نفسه ترمّم قبل التصدير');
const imp = db.importJsonFromFile(exportPath, {});
ok(imp && imp.success !== false, '٢٧: استيراد الملف المصدَّر نجح: ' + JSON.stringify(imp).slice(0, 300));
eq(db.liveDatabase().prepare("SELECT product_id FROM inventory_layers WHERE id='L1'").get().product_id, 'p1',
  '٢٧: بعد الاستيراد الطبقة بصنفها');

// ── ٢٩: currentStock تعارض مسمّى ─────────────────────────────────────
const store = require(path.join(ROOT, 'electron/sync/syncStore.cjs'));
const queue = require(path.join(ROOT, 'electron/sync/syncQueue.cjs'));
const syncFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'g-m2429-sync-')), 'sync.db');
const sdb = new SqliteCompat(syncFile);
store.ensureSyncSchema(sdb);
sdb.exec(`CREATE TABLE products (id TEXT PRIMARY KEY, sync_op_id TEXT DEFAULT '', name TEXT, unit TEXT,
  sale_price REAL, purchase_price REAL, min_stock REAL, current_stock REAL, notes TEXT, created_at TEXT, updated_at TEXT)`);
sdb.exec(`CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT, phone TEXT, address TEXT, region TEXT, notes TEXT, updated_at TEXT)`);
sdb.prepare("INSERT INTO sync_devices (id,label,token_hash,created_at,last_seq,applied_seq) VALUES ('d1','موبايل','h1',?,0,0)").run(DAY);
sdb.prepare("INSERT INTO products (id,name,unit,sale_price,purchase_price,min_stock,current_stock,notes,created_at,updated_at) VALUES ('p1','صنف p1','عبوة',150,100,0,15,'',?,?)").run(DAY, DAY);
const device = { id: 'd1', label: 'موبايل', lastSeq: 0 };
const op = {
  id: 'op-stock-1', seq: 1, kind: 'product.update', at: '2026-12-01T10:00:00.000Z',
  payload: { productId: 'p1', fields: { salePrice: 175, currentStock: 99 }, baseUpdatedAt: '2026-12-01T00:00:00.000Z' }
};
const enq = queue.enqueueOps(sdb, device, [op], new Date('2026-12-01T11:00:00.000Z'));
deep(enq.accepted.map(a => a.id), ['op-stock-1'], '٢٩: الحقل المشروع (السعر) مرّ ولم يعلق');
const pending = queue.pendingOps(sdb, 10);
eq(pending[0].payload.fields.salePrice, 175, '٢٩: سعر البيع الجديد في الطابور');
ok(!('currentStock' in pending[0].payload.fields), '٢٩: رصيد الهاتف لم يُطبَّق');
const conflicts = queue.listConflicts(sdb, true);
eq(conflicts.length, 1, '٢٩: تعارض واحد مسجّل لا نزع صامت');
eq(conflicts[0].field, 'currentStock', '٢٩: التعارض على حقل الرصيد');
ok(conflicts[0].message.includes('صنف p1') && conflicts[0].message.includes('99') && conflicts[0].message.includes('15'),
  '٢٩: الرسالة تسمّي الصنف والرقمين: ' + conflicts[0].message);
const opEqual = {
  id: 'op-stock-2', seq: 2, kind: 'product.update', at: '2026-12-01T10:05:00.000Z',
  payload: { productId: 'p1', fields: { salePrice: 180, currentStock: 15 }, baseUpdatedAt: '2026-12-01T00:00:00.000Z' }
};
queue.enqueueOps(sdb, { ...device, lastSeq: 1 }, [opEqual], new Date('2026-12-01T11:05:00.000Z'));
eq(queue.listConflicts(sdb, true).length, 1, '٢٩ ضابط سلبي: رصيد مطابق صدى سليم بلا تعارض جديد');
const opOnly = {
  id: 'op-stock-3', seq: 3, kind: 'product.update', at: '2026-12-01T10:10:00.000Z',
  payload: { productId: 'p1', fields: { currentStock: 3 }, baseUpdatedAt: null }
};
const enqOnly = queue.enqueueOps(sdb, { ...device, lastSeq: 2 }, [opOnly], new Date('2026-12-01T11:10:00.000Z'));
ok(enqOnly.rejected.some(r => r.id === 'op-stock-3'), '٢٩: رصيد وحده مرفوض بالاسم');

console.log(`guard-1767-medium24-29-low32-42-46-47: ${checks} checks passed`);
process.exit(0);
