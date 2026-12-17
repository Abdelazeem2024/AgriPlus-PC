/**
 * AGP-146 — «أخطاء تحميل صامتة ترجع ثم يمسحها الحفظ التالي؛ `groups_json` والتالف يُكتب فوقه».
 *
 * المطلوب: خلية JSON تالفة (زي `][` من ملف اتقطع) **تترصد بالاسم** (اسم الجدول والصف والخانة)،
 * والتحميل يرجّع علامة واضحة بدل ما يبلع الخطأ، والحفظ اللي بعده **ما يكتبش فوق** النص التالف.
 *
 * الحارس بيشتغل على المسار الحقيقي: تلف الخلية بـSQL مباشرة، ثم `loadAllData` ثم `saveAllData`،
 * ويقرا الخلية الخام من القرص قبل وبعد.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { SqliteCompat } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-agp146-'));
const userDataDir = path.join(work, 'userData');
fs.mkdirSync(userDataDir, { recursive: true });
const stub = { app: { getPath: () => userDataDir, getName: () => 'agri-plus', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => ROOT }, ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {} };
const origLoad = Module._load;
Module._load = function (request) { if (request === 'electron') return stub; if (request === 'better-sqlite3') return SqliteCompat; return origLoad.apply(this, arguments); };
let db;
try { db = require(path.join(ROOT, 'electron', 'db.cjs')); } finally { Module._load = origLoad; }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const now = new Date().toISOString();
const date = now.slice(0, 10);
db.initDatabase();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 10, salePrice: 15, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 15, total: 15 }], subtotal: 15, discount: 0, total: 15, notes: '', createdAt: now, updatedAt: now }],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});

// تلف خليتين: بنود فاتورة، ومجموعات مستند أول المدة
db.initDatabase().prepare("UPDATE invoices SET items_json='][' WHERE id='i1'").run();
try {
  db.initDatabase().prepare("UPDATE opening_inventory_docs SET groups_json='][' WHERE 1=1").run();
} catch { /* الجدول ممكن يكون فاضي */ }
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
const rawItems = () => db.initDatabase().prepare("SELECT items_json FROM invoices WHERE id='i1'").get().items_json;
const before = rawItems();

const loaded = db.loadAllData();
const cells = Array.isArray(loaded.damagedJsonCells) ? loaded.damagedJsonCells : [];
console.log('  الخلايا المرصودة: ' + JSON.stringify(cells).slice(0, 240));
eq('١) التحميل رصد خلية الفاتورة التالفة بالاسم', cells.some((c) => c.table === 'invoices' && c.id === 'i1' && c.field === 'items'), true);
eq('٢) والعلامة فيها معاينة النص التالف (مش بلع صامت)', cells.some((c) => String(c.preview || '').includes('][')), true);

db.saveAllData(loaded);
const after = rawItems();
console.log('  الخلية الخام: قبل=' + JSON.stringify(before) + ' بعد=' + JSON.stringify(after));
eq('٣) الحفظ اللي بعد التحميل ما كتبش فوق النص التالف', after, before);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
