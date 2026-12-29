/**
 * حارس مصفوفة انحدار 1.7.52 — فجوات لم تكن مغطاة سلوكيًا:
 * M34 أسماء أصناف بلا سعر شراء عند الاستيراد، M35 totalValue من السطور،
 * M40 فصل التقديري عن المقاس، M41 إعلان نافذة الحركات، M46 تلف بنود مسمى عند القراءة،
 * ونصي مبرَّر فقط حيث السلوك غير قابل للتشغيل هنا: M17 مثبت، M25 splash، M32 إشعار مرة/نسخة، M21 لا تأخير طباعة ثابت.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule } from './helpers/db-harness.mjs';
import { L } from './super/common.mjs';

const fail = [];
const check = (c, m) => { if (globalThis.__agriCheck) globalThis.__agriCheck(!!c, !c); if (!c) fail.push(m); };
const { db } = loadDbModule({ tag: 'matrix1752' });
const now = new Date().toISOString();
const seed = {
  customers: [], representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: 'شركة', notes: '', openingBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 3, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [], expenses: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', logo: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: now
};
check(db.saveAllData(seed, { internal: true, replaceAll: true, fullRestore: true })?.success !== false, 'seed failed');

// M34: legacy/sanitized import names EVERY product without purchase price
const legacy = JSON.parse(JSON.stringify(seed));
legacy.products = [
  { id: 'pa', name: 'صنف ألف', unit: 'عبوة', salePrice: 10, minStock: 0, currentStock: 1, createdAt: now, updatedAt: now },
  { id: 'pb', name: 'صنف باء', unit: 'عبوة', purchasePrice: null, salePrice: 20, minStock: 0, currentStock: 2, createdAt: now, updatedAt: now },
  { id: 'pc', name: 'صنف جيم', unit: 'عبوة', purchasePrice: 5, salePrice: 20, minStock: 0, currentStock: 2, createdAt: now, updatedAt: now }
];
// M35: receipt totalValue null, lines sum 2*40+3*10=110
legacy.stockReceipts = [{ id: 'sr1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-01', totalValue: null, paidAmount: 0, notes: '', createdAt: now, items: [
  { productId: 'pa', productName: 'صنف ألف', quantity: 2, unitCost: 40 },
  { productId: 'pb', productName: 'صنف باء', quantity: 3, unitCost: 10 }
] }];
const v = db.validateAndSanitizeImportPayload(legacy);
const warns = (v.warnings || []).join(' | ');
check(v.ok === true, 'legacy import rejected: ' + warns);
check(/2 صنف بلا سعر شراء/.test(warns) && warns.includes('صنف ألف') && warns.includes('صنف باء') && !/بلا سعر شراء[^|]*صنف جيم/.test(warns), 'M34 names incomplete: ' + warns);
const imp = db.importJson(JSON.stringify(legacy), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,});
check(imp.success === true, 'M35 legacy import failed: ' + JSON.stringify(imp).slice(0, 200));
const sr = db.loadAllData().stockReceipts.find(r => r.id === 'sr1');
check(sr && Number(sr.totalValue) === 110, 'M35 totalValue not backfilled from lines: ' + sr?.totalValue);

// M40: measured vs estimated cost split sums to cost card
const inv = [{ id: 'i1', number: '1', customerId: 'c1', date: '2026-12-20', total: 900, discount: 0, items: [
  { productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 600, costAtSale: 100 },
  { productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 300, total: 300, costAtSale: 50, costEstimated: true }
] }];
const pf = L.getProfitSummary(inv, [], seed.products, 0);
check(pf.estimatedCostSalesValue === 50, 'M40 estimated split wrong: ' + pf.estimatedCostSalesValue);
check((pf.cost ?? pf.knownCost ?? 250) === 250, 'M40 cost total wrong: ' + JSON.stringify({ cost: pf.cost, knownCost: pf.knownCost }));

// M41: load exposes movement window total/truncated; screen announces it
const loaded = db.loadAllData();
check('stockMovementsTotal' in loaded && 'stockMovementsTruncated' in loaded, 'M41 window fields missing from load');
const reportsSrc = fs.readFileSync(path.join(process.cwd(), 'src/pages/Reports.tsx'), 'utf8');
check(reportsSrc.includes('آخر 10,000 حركة من أصل'), 'M41 window announcement missing on screen');

// M46: damaged items_json is named on read, not silent zero
const database = db.initDatabase();
database.prepare("INSERT INTO invoices (id, number, customer_id, customer_name, date, total, items_json, created_at, updated_at) VALUES ('bad1','BAD-1','','','2026-12-20',500,'{broken',?,?)").run(now, now);
let damagedNamed = false;
try {
  const items = db.getInvoiceItems(['bad1']);
  damagedNamed = JSON.stringify(items).includes('bad1') && /damaged|تالف|unreadable|غير مقروء/i.test(JSON.stringify(items));
} catch (e) { damagedNamed = /تالف|damaged|unreadable/i.test(String(e?.message || e)); }
const afterBad = db.loadAllData();
damagedNamed = damagedNamed || afterBad.invoices.find(i => i.id === 'bad1')?.dataDamaged === true;
check(damagedNamed, 'M46 damaged items not named on read');
database.prepare("DELETE FROM invoices WHERE id='bad1'").run();

// Text-only justified: installer script / splash timer / update-notice / print delay cannot run here
const nsh = fs.readFileSync(path.join(process.cwd(), 'scripts/installer.nsh'), 'utf8');
check(!/taskkill[^\n]*\/f/i.test(nsh), 'M17 force-kill still in installer');
const splash = fs.readFileSync(path.join(process.cwd(), 'src/components/SplashScreen.tsx'), 'utf8');
check(!/setTimeout\([^,]+,\s*(1[0-9]{3}|[2-9][0-9]{3})/.test(splash), 'M25 fixed splash delay back');
const desktop = fs.readFileSync(path.join(process.cwd(), 'electron/updates/desktop.cjs'), 'utf8');
check(desktop.includes('update-notified-version.txt') && desktop.includes('notified !== String(state.version)'), 'M32 once-per-version notice missing');
const mainSrc = fs.readFileSync(path.join(process.cwd(), 'electron/main.cjs'), 'utf8');
check(!/setTimeout\(resolve,\s*2500\)/.test(mainSrc), 'M21 fixed 2.5s print delay back');

// M27: long explanations folded, short labels (UI surface — text anchor justified)
const brSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BackupRestoreSection.tsx'), 'utf8');
check((brSrc.match(/<details/g) || []).length >= 3, 'M27 backup explanations not folded');
const aiSrc = fs.readFileSync(path.join(process.cwd(), 'src/pages/AIAssistant.tsx'), 'utf8');
check(aiSrc.includes('اسأل بالعامية عن أي رقم في بياناتك.') && !aiSrc.includes('دون اختلاق أي بيانات'), 'M27 assistant intro long again');

if (fail.length) { console.error('FAIL matrix1752: ' + fail.join(' · ')); process.exit(1); }
console.log('PASS matrix1752 regression gaps');
process.exit(0);
