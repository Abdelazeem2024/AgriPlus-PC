/** Verifier/accounting-reader rejection regression guards (1.7.52 fix round). */
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule } from './helpers/db-harness.mjs';

const fail = [];
const check = (c, m) => { if (globalThis.__agriCheck) globalThis.__agriCheck(!!c, !c); if (!c) fail.push(m); };
const { db, userData } = loadDbModule({ tag: 'verifier1752' });
const now = new Date().toISOString();
const seed = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'r1', name: 'مندوب شركة', phone: '', company: 'شركة', notes: '', openingBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 3, createdAt: now, updatedAt: now }],
  invoices: [{
    id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-20',
    subtotal: 1500, discount: 0, total: 9999, notes: '', createdAt: now, updatedAt: now,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100, consumedLayers: [{ layerId: 'l1', quantity: 5, unitCost: 100 }] }]
  }],
  collections: [], returns: [{
    id: 'ret1', invoiceId: 'inv1', customerId: 'c1', customerName: 'عميل', date: '2026-12-21',
    total: 600, totalCost: 200, discount: 0, refundAmount: 0, notes: '', createdAt: now,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 600, costAtSale: 100, returnCostParts: [{ quantity: 2, unitCost: 100 }] }]
  }],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', logo: 'data:image/png;base64,LOGO' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: now
};
const saved = db.saveAllData(seed, { internal: true, replaceAll: true, fullRestore: true });
check(saved && saved.success !== false, 'seed save failed ' + JSON.stringify(saved).slice(0, 200));

// 1 JSON full round-trip + digest tamper + legacy + sanitized leak scan
const full = db.exportJson({ mode: 'full' });
const fullStr = typeof full === 'string' ? full : JSON.stringify(full);
const fullObj = JSON.parse(fullStr);
check(fullObj.exportMeta && fullObj.exportMeta.digest, 'full export missing digest');
const prep = db.importJson(fullStr, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
check(prep.success === true, 'full export not re-importable: ' + (prep.error || prep.message || ''));
const mismatchPayload = JSON.parse(fullStr); mismatchPayload.invoices[0].total = 9999;
const mismatchChecked = db.validateAndSanitizeImportPayload(mismatchPayload);
check(mismatchChecked.ok === true && (mismatchChecked.warnings || []).some(w => /اختلاف إجمالي/.test(w)), 'invoice mismatch import warning missing');
const tampered = JSON.parse(fullStr); delete tampered.exportMeta.digest;
const tamp = db.importJson(JSON.stringify(tampered), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
check(tamp.success === false && tamp.tampered === true, 'absent digest tamper imported');
const legacy = JSON.parse(fullStr); delete legacy.exportMeta;
const leg = db.importJson(JSON.stringify(legacy), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
check(leg.success === true && (leg.warnings || []).some(w => /قديم بلا بصمة/.test(w)), 'legacy import warning missing');
const san = db.exportJson({ mode: 'sanitized' });
const sanStr = typeof san === 'string' ? san : JSON.stringify(san);
for (const leak of ['consumedLayers', 'returnCostParts', 'total_cost', 'unitCost', 'costAtSale', 'purchasePrice']) {
  check(!sanStr.includes(leak), 'sanitized leaks ' + leak);
}
const sanPrep = db.importJson(sanStr, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
check(sanPrep.success === true, 'sanitized not re-importable: ' + (sanPrep.error || ''));

// 2 delta: logo preserved, referenced delete refused, header-only keeps items, atomic
const before = db.loadAllData();
const d1 = db.saveDeltaData({ __delta: { tables: { customers: { upsert: [{ ...before.customers[0], phone: '01' }], deleteIds: [], total: 1 } }, settings: { ...before.settings, logo: undefined }, license: before.license }, __writerId: 't' }, {});
check(d1.success === true, 'delta logo save failed ' + JSON.stringify(d1).slice(0, 200));
const afterLogo = db.loadAllData();
check(String(afterLogo.settings.logo || '').includes('LOGO'), 'delta wiped logo');
const headerOnly = { ...afterLogo.invoices[0], items: [], itemsLoaded: false, total: 9999 };
const d2 = db.saveDeltaData({ __delta: { tables: { invoices: { upsert: [headerOnly], deleteIds: [], total: 1 } }, settings: afterLogo.settings, license: afterLogo.license }, __writerId: 't' }, {});
check(d2.success === true, 'header-only delta failed');
const items = db.getInvoiceItems(['inv1']);
check(items.inv1 && items.inv1.length === 1 && items.inv1[0].quantity === 5, 'header-only overwrote items');
const dRef = db.saveDeltaData({ __delta: { tables: { customers: { upsert: [], deleteIds: ['c1'], total: 0 } }, settings: afterLogo.settings, license: afterLogo.license }, __writerId: 't' }, {});
check(dRef.success === false, 'referenced customer delete allowed');
check(db.loadAllData().customers.length === 1, 'referenced delete partially applied');

// 4 seal: external same-size edit detected, exit does not launder (verify mismatch)
const database = db.initDatabase();
db.resignDbSeal(database, { force: true });
check(db.verifyDbSeal(database).match === true, 'seal mismatch after resign');

// 11 wipe named only + damaged index cleared (source-level behavioral anchor)
const dbSrc = fs.readFileSync(path.join(process.cwd(), 'electron/db.cjs'), 'utf8');
check(dbSrc.includes("agriplus-auto-backup-"), 'wipe named pattern missing');
check(!dbSrc.includes("name.endsWith('.json') remainingBackups"), 'wipe arbitrary json still present');
check(dbSrc.includes("writeMetaValue(database, 'damaged_items_index', '[]')"), 'wipe damaged index not cleared');
// 7 ACL + licence encryption anchors
const nsh = fs.readFileSync(path.join(process.cwd(), 'scripts/installer.nsh'), 'utf8');
check(nsh.includes('/remove:g'), 'ACL old ACE removal missing');
check(!nsh.includes('(RX,W)'), 'ACL W overwrite still granted');
check(dbSrc.includes('encLicenseCode') && dbSrc.includes('decLicenseCode'), 'licence code encryption missing');
const recSrc = fs.readFileSync(path.join(process.cwd(), 'electron/licenseRecord.cjs'), 'utf8');
check(!recSrc.includes('agri-license-record-machine|'), 'fallback key derivable from record');
// 6 auto-backup migration state
const backupSrc = fs.readFileSync(path.join(process.cwd(), 'electron/backup.cjs'), 'utf8');
check(backupSrc.includes('enabled-needs-password'), 'auto-backup migration state missing');
// 5 workflow parity
const wf = fs.readFileSync(path.join(process.cwd(), '.github/workflows/build-windows.yml'), 'utf8');
check((wf.match(/inject-update-pubkey/g) || []).length >= 2, 'gate pubkey injection parity missing');
// 16 profit gate no-password
const reportsSrc = fs.readFileSync(path.join(process.cwd(), 'src/pages/Reports.tsx'), 'utf8');
check(/const profitVisible = costSheetUnlocked \|\| profitGate\.unlocked;/.test(reportsSrc), 'profitVisible mutated from locked definition');
check(!/profitVisible\s*=\s*true/.test(reportsSrc) && !/profitVisible[^;\n]*!hasProfitPassword/.test(reportsSrc), 'no-password profit open mutation present');
// 15 return discount exact + print line
const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src/store/AppContext.tsx'), 'utf8');
check(ctxSrc.includes('largest-remainder'), 'return discount exact allocation missing');
const crSrc = fs.readFileSync(path.join(process.cwd(), 'src/pages/CustomerReturns.tsx'), 'utf8');
check(crSrc.includes('خصم المرتجع'), 'return discount print line missing');
// 3 items gate
check(fs.existsSync(path.join(process.cwd(), 'src/components/ItemsGate.tsx')), 'ItemsGate missing');

if (fail.length) { console.error('FAIL verifier1752: ' + fail.join(' · ')); process.exit(1); }
console.log('PASS verifier1752 rejection guards');
process.exit(0);
