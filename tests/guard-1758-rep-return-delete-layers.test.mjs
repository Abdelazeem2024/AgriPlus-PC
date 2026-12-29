/**
 * 1.7.58 — حذف مرتجع مندوب لا يفسد الطبقات (مراجعة خارجية على 1.7.57).
 * الحالتان: استهلاك دفعة كاملة (طبقة بلا صنف) وبقاء جزء (معرّف مكرر يرفض الحفظ)،
 * واليدوي، وترميم بيانات متضررة أصلًا، واستيراد JSON المتضرر متدفقًا ونصيًا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';
const require = createRequire(import.meta.url);
const { repairLayerData } = require('../electron/layerRepair.cjs');
let checks = 0; const eq = (a, b, m) => { checks++; assert.equal(a, b, m); };
const ok = (c, m) => { checks++; assert.ok(c, m); };

const DAY = '2026-12-01';
const rep = { id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active' };
const product = (id, stock) => ({ id, name: id, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: stock, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY });
const initial = () => ({
  customers: [], representatives: [rep], products: [product('p1', 10)], invoices: [], collections: [], returns: [],
  stockReceipts: [
    { id: 'R1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-01', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: DAY },
    { id: 'R2', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-20', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitCost: 200 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: DAY }
  ],
  inventoryLayers: [
    { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01', seq: 1, createdAt: DAY },
    { id: 'L2', productId: 'p1', quantity: 5, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2, createdAt: DAY }
  ],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  expenses: [], auditLogs: [], trialStart: DAY,
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }
});
const layerSummary = (layers) => layers.map((l) => [l.id, l.productId, l.quantity, l.unitCost, l.seq]).sort();

for (const [qty, label] of [[6, 'استهلاك كامل+جزئي'], [3, 'بقاء جزء من الدفعة'], [5, 'استهلاك دفعة كاملة بالضبط']]) {
  const h = await mountAppProvider({ initialData: initial() });
  eq(await h.ctx().addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'p1', quantity: qty, unitPrice: 150 }], totalValue: 0, paidAmount: 0 }), true, label + ' حفظ');
  await h.settle(40);
  const parts = h.ctx().data.representativeReturns[0].items[0].consumedLayers;
  ok(parts.every((p) => p.productId === 'p1' && typeof p.seq === 'number'), label + ' هوية كاملة ' + JSON.stringify(parts));
  eq(await h.ctx().deleteRepresentativeReturn(h.ctx().data.representativeReturns[0].id), true, label + ' حذف');
  await h.settle(400);
  eq(JSON.stringify(layerSummary(h.ctx().data.inventoryLayers)), JSON.stringify(layerSummary(initial().inventoryLayers)), label + ' طبقات رجعت حرفيًا');
  eq(h.ctx().data.products[0].currentStock, 10, label + ' رصيد');
}

// يدوي مجهول الطبقة لصنفين في مرتجع واحد: معرّفان مختلفان وهوية كاملة، والحذف يرجّع.
{
  const data = initial();
  data.products = [product('p1', 10), product('p2', 4)];
  data.stockReceipts = [
    { id: 'R1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-01', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitCost: 100 }, { productId: 'p2', productName: 'p2', quantity: 4, unitCost: 50 }], totalValue: 700, paidAmount: 0, notes: '', createdAt: DAY }
  ];
  data.inventoryLayers = [
    { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01', seq: 1, createdAt: DAY },
    { id: 'LX', productId: 'p2', quantity: 4, unitCost: 50, receiptId: 'unknown-old', date: '2026-11-01', seq: 2, createdAt: DAY }
  ];
  const h = await mountAppProvider({ initialData: data });
  const saved = await h.ctx().addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', items: [
    { productId: 'p1', productName: 'p1', quantity: 7, unitPrice: 150, manualUnitCost: 200 },
    { productId: 'p2', productName: 'p2', quantity: 2, unitPrice: 80, manualUnitCost: 60 }
  ], totalValue: 0, paidAmount: 0 });
  // p1 متاح للارتجاع 5 فقط بسقف الاستلام — الرفض هنا صحيح؛ اليدوي يُختبر بسطر p2 وحده تحت.
  eq(saved, false, 'سقف الاستلام يمنع 7 من 5');
  const h2 = await mountAppProvider({ initialData: data });
  eq(await h2.ctx().addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', items: [
    { productId: 'p2', productName: 'p2', quantity: 2, unitPrice: 80, manualUnitCost: 60 }
  ], totalValue: 0, paidAmount: 0 }), true, 'يدوي حفظ');
  await h2.settle(40);
  const parts = h2.ctx().data.representativeReturns[0].items[0].consumedLayers;
  ok(parts.length && parts.every((p) => p.productId === 'p2'), 'يدوي هوية ' + JSON.stringify(parts));
  eq(await h2.ctx().deleteRepresentativeReturn(h2.ctx().data.representativeReturns[0].id), true, 'يدوي حذف');
  await h2.settle(400);
  const ids = h2.ctx().data.inventoryLayers.map((l) => l.id);
  eq(new Set(ids).size, ids.length, 'يدوي بلا معرّف مكرر');
  ok(h2.ctx().data.inventoryLayers.every((l) => l.productId), 'يدوي بلا طبقة يتيمة');
}

// ترميم متضرر: كاملة بلا صنف + مكررة جزئية + جزء ناقص الهوية.
{
  const damaged = {
    products: [{ id: 'p1' }],
    stockReceipts: initial().stockReceipts,
    representativeReturns: [{ id: 'rr1', items: [{ productId: 'p1', quantity: 6, consumedLayers: [
      { layerId: 'L1', quantity: 5, unitCost: 100 }, { layerId: 'L2', quantity: 1, unitCost: 200 }] }] }],
    inventoryLayers: [
      { id: 'L1', productId: 'undefined', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01', seq: 1 },
      { id: 'L2', productId: 'p1', quantity: 4, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2 },
      { id: 'L2', quantity: 1, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2 }
    ]
  };
  const r = repairLayerData(damaged);
  eq(JSON.stringify(layerSummary(r.data.inventoryLayers)), JSON.stringify(layerSummary(initial().inventoryLayers)), 'ترميم يرجّع الطبقتين');
  ok(r.data.representativeReturns[0].items[0].consumedLayers.every((p) => p.productId === 'p1' && typeof p.seq === 'number'), 'ترميم الأجزاء');
  ok(r.report.warnings.length > 0, 'ترميم مسمّى');
  const again = repairLayerData(r.data);
  eq(again.report.warnings.length, 0, 'ترميم ثابت عند الإعادة');
}

// استيراد JSON متضرر: متدفق من ملف ونصي — لا رفض تكرار ولا طبقة يتيمة.
{
  const { db, work } = loadArchiveModule({ tag: 'guard-1758' });
  const payload = basePayload({
    representatives: [{ id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active', createdAt: DAY, updatedAt: DAY }],
    stockReceipts: initial().stockReceipts,
    inventoryLayers: [
      { id: 'L1', productId: 'undefined', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01', seq: 1, createdAt: DAY },
      { id: 'L2', productId: 'p1', quantity: 4, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2, createdAt: DAY },
      { id: 'L2', quantity: 1, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2, createdAt: DAY }
    ]
  });
  const file = path.join(work, 'damaged.json');
  fs.writeFileSync(file, JSON.stringify(payload));
  let res = db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res.success, 'استيراد متدفق متضرر ' + JSON.stringify(res).slice(0, 400));
  ok((res.warnings || []).some((w) => w.includes('ترميم طبقات')), 'تحذير ترميم متدفق');
  let layers = db.liveDatabase().prepare('SELECT id, product_id, quantity, unit_cost FROM inventory_layers ORDER BY id').all();
  eq(JSON.stringify(layers.map((l) => [l.id, l.product_id, l.quantity, l.unit_cost])),
    JSON.stringify([['L1', 'p1', 5, 100], ['L2', 'p1', 5, 200]]), 'طبقات بعد المتدفق');
  res = db.importJson(JSON.stringify(payload), [], { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res.success, 'استيراد نصي متضرر ' + JSON.stringify(res).slice(0, 400));
  layers = db.liveDatabase().prepare('SELECT id, product_id, quantity, unit_cost FROM inventory_layers ORDER BY id').all();
  eq(layers.length, 2, 'طبقات بعد النصي');
  // تصدير بعد الترميم ثم إعادة استيراده: الدورة التي كانت تنكسر.
  const exported = db.exportJson({ mode: 'full' });
  const file2 = path.join(work, 'roundtrip.json');
  fs.writeFileSync(file2, typeof exported === 'string' ? exported : JSON.stringify(exported));
  res = db.importJsonFromFile(file2, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res.success, 'دورة تصدير/استيراد ' + JSON.stringify(res).slice(0, 400));
}
{
  // أرشيف .agpbackup: نفس الترميم على قاعدة مرحلية قبل الاستبدال.
  const Database = require('better-sqlite3');
  const adb = new Database(path.join(os.tmpdir(), 'agri1758-archive-stage-' + process.pid + '.db'));
  adb.exec(`CREATE TABLE products(id TEXT PRIMARY KEY);
    CREATE TABLE inventory_layers(id TEXT PRIMARY KEY, product_id TEXT, quantity REAL, unit_cost REAL, cost_unknown INTEGER, receipt_id TEXT, date TEXT, seq INTEGER, available_from TEXT);
    CREATE TABLE stock_receipts(id TEXT, items_json TEXT); CREATE TABLE opening_inventory_docs(id TEXT, items_json TEXT);
    CREATE TABLE representative_returns(id TEXT, items_json TEXT); CREATE TABLE returns(id TEXT, items_json TEXT);
    CREATE TABLE invoices(id TEXT, items_json TEXT);`);
  adb.prepare('INSERT INTO products VALUES (?)').run('p1');
  adb.prepare('INSERT INTO inventory_layers VALUES (?,?,?,?,?,?,?,?,?)').run('L1','undefined',5,100,null,'r1','2026-01-01',1,null);
  adb.prepare('INSERT INTO stock_receipts VALUES (?,?)').run('r1', JSON.stringify([{productId:'p1',quantity:5,unitCost:100}]));
  const { db: db2 } = loadArchiveModule({ tag: 'guard-1758-archive' });
  const rep = db2.repairDamagedLayersInDb(adb);
  ok(rep.warnings.length > 0, 'تحذير ترميم الأرشيف');
  eq(adb.prepare('SELECT product_id FROM inventory_layers WHERE id=?').get('L1').product_id, 'p1', 'طبقة الأرشيف اترممت');
  adb.close();
}
{
  // محقق مستقل: صنف تاريخي لا يُنسب لغيره، وسالب مكرر لا يُدمج مخفيًا.
  const hist = repairLayerData({ products: [{ id: 'p1' }],
    stockReceipts: [{ id: 'R1', items: [{ productId: 'p1', unitCost: 100 }] }],
    inventoryLayers: [{ id: 'LH', productId: 'pGone', quantity: 5, unitCost: 100, receiptId: 'R1' }] });
  eq(hist.data.inventoryLayers[0].productId, 'pGone', 'تاريخي لا يُنسب');
  const neg = repairLayerData({ products: [{ id: 'p1' }],
    inventoryLayers: [
      { id: 'L1', productId: 'p1', quantity: -2, unitCost: 100, receiptId: 'R1', date: '2026-01-01' },
      { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-01-01' }] });
  eq(neg.data.inventoryLayers.length, 2, 'سالب مكرر لا يُدمج');
  eq(neg.data.inventoryLayers.reduce((a, l) => a + l.quantity, 0), 3, 'كمية السالب محفوظة للرفض');
}
console.log(`guard-1758: ${checks} checks passed`);
process.exit(0);
