/** Final-defect guards (1.7.52): D1 UI JSON digest, D2 sanitized audit leak,
 * D3 seal tamper-after-own-save, D4 CustomerReturns lazy items, unlinked-return
 * discount import, assistant mismatch naming, receipt-preview net basis,
 * Reports uiPreferences, auto needs-password text, profitVisible mutation. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule } from './helpers/db-harness.mjs';
import { buildAll } from './super/build.mjs';
await buildAll(); // حزمة مكتبات حديثة من المصدر الحالي، لا كاش قديم
const { L, seedHistory } = await import('./super/common.mjs');

const fail = [];
const check = (c, m) => { if (globalThis.__agriCheck) globalThis.__agriCheck(!!c, !c); if (!c) fail.push(m); };
const src = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const { db } = loadDbModule({ tag: 'final1752' });
const now = new Date().toISOString();
const PLANTED = '777001';
const seed = {
  customers: [{ id: 'c1', name: 'عميل الاختبار', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 777001, salePrice: 300, minStock: 0, currentStock: 3, createdAt: now, updatedAt: now }],
  invoices: [{
    id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'عميل الاختبار', date: '2026-12-20',
    subtotal: 1500, discount: 300, total: 1200, notes: '', createdAt: now, updatedAt: now,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100, discountSharePi: 30000 }]
  }],
  collections: [],
  returns: [{
    id: 'ret1', invoiceId: '', customerId: 'c1', customerName: 'عميل الاختبار', date: '2026-12-21',
    total: 240.25, totalCost: 100, discount: 9.75, refundAmount: 0, notes: '', createdAt: now,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 250, total: 250, costAtSale: 100, discountSharePi: 975 }]
  }],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', logo: '' },
  license: { activated: false, type: 'trial', machineId: '' },
  auditLogs: [{ id: 'a1', action: 'update', entity: 'product', entityId: 'p1', timestamp: now,
    details: `تعديل صنف «مبيد» | سعر الشراء: {"old":null,"new":${PLANTED}} | سعر البيع: {"old":null,"new":300}` }],
  trialStart: now
};
check(db.saveAllData(seed, { internal: true, replaceAll: true, fullRestore: true }).success !== false, 'seed save failed');

// D2: planted purchase price absent sanitized, present full (audit details too)
const fullStr = db.exportJson({ mode: 'full' });
const sanStr = db.exportJson({ mode: 'sanitized' });
check(fullStr.includes(PLANTED), 'full export lost planted purchase price');
check(!sanStr.includes(PLANTED), 'sanitized leaks planted purchase price (audit details)');
check(!/سعر الشراء:\s*\{/.test(sanStr), 'sanitized audit details still carry purchase-price pair');
check(src('electron/backupArchive.cjs').includes('sanitizeSnapshotDatabase') && src('electron/db.cjs').includes('redactSanitizedAuditDetails'), 'sanitized archive does not redact audit details'); // 1.7.56 H1: التنقية الصنفية في db.cjs
check(src('src/db/storage.ts').includes('redactDetails(a?.details)'), 'browser sanitized export does not redact audit details');

// D1: UI path — prepare authenticates original, full import sends original verbatim
const storageSrc = src('src/db/storage.ts');
check(storageSrc.includes('payloadJson = json;'), 'storage does not pass full file verbatim');
check(!storageSrc.includes('digest: undefined'), 'storage still strips digest from rebuilt payload');
check(storageSrc.includes('preparedInternal: true'), 'storage sanitized rebuilt payload not marked prepared-internal');
check(src('electron/preload.cjs').includes('opts || undefined'), 'preload does not forward import opts');
check(src('electron/main.cjs').includes('preparedInternal'), 'main does not forward preparedInternal');
const prepFull = db.importJson(fullStr, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
check(prepFull.success === true, 'full prepare failed: ' + (prepFull.error || ''));
const impFull = db.importJson(fullStr, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
check(impFull.success === true, 'UI full import (original verbatim) rejected: ' + (impFull.error || impFull.message || ''));
// unlinked-return discount roundtrip: 240.25 stays, not re-derived 250
const afterFull = db.loadAllData();
const retAfter = (afterFull.returns || []).find(r => r.id === 'ret1');
check(retAfter && Math.abs(Number(retAfter.total) - 240.25) < 0.001, `unlinked return total after import ${retAfter && retAfter.total} != 240.25`);
check(retAfter && Math.abs(Number(retAfter.discount) - 9.75) < 0.001, 'unlinked return discount lost on import');
// tampered full rejected at prepare and at import, even with preparedInternal flag
const tamperedFull = JSON.parse(fullStr); tamperedFull.customers[0].name = 'اسم معبث';
check(db.importJson(JSON.stringify(tamperedFull), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true }).tampered === true, 'tampered full passed prepare');
check(db.importJson(JSON.stringify(tamperedFull), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, preparedInternal: true }).success === false, 'tampered full accepted via preparedInternal');
// sanitized: rebuilt payload (realloc simulation) imports only as prepared-internal
const sanPrep = db.importJson(sanStr, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
check(sanPrep.success === true, 'sanitized prepare failed');
const rebuilt = { ...sanPrep.data, invoices: (sanPrep.data.invoices || []).map(inv => ({ ...inv, items: (inv.items || []).map(it => ({ ...it, costAtSale: 100 })) })) };
check(db.importJson(JSON.stringify(rebuilt), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }).success === false, 'rebuilt sanitized payload accepted without prepared-internal authentication');
check(db.importJson(JSON.stringify(rebuilt), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, preparedInternal: true }).success === true, 'rebuilt sanitized payload rejected as prepared-internal');
const tamperedSan = JSON.parse(sanStr); tamperedSan.customers[0].name = 'اسم معبث';
check(db.importJson(JSON.stringify(tamperedSan), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true }).tampered === true, 'tampered sanitized passed prepare');

// D4: CustomerReturns gate + ensure on selection before caps/price
check(src('src/App.tsx').includes('path="/customer-returns" element={<CustomerReturns />}'), 'CustomerReturns route fetches all items (N8)');
const crSrc = src('src/pages/CustomerReturns.tsx');
check(crSrc.includes('ensureCustomerItems') && crSrc.includes('await ensureCustomerItems(customerId, invoiceId'), 'CustomerReturns does not ensure items on pick/submit');
check((crSrc.match(/ensureCustomerItems\(/g) || []).length >= 4, 'CustomerReturns ensure not wired to customer/invoice/product/submit');

// Assistant: stored 9999 vs lines 500 named in customer-balance reply
if (typeof L.runAssistantQuerySync === 'function') {
  const data = seedHistory({
    invoices: [{ id: 'invX', number: 'INV-X', customerId: 'c1', customerName: 'مزارع أ', date: '2026-12-20', subtotal: 500, discount: 0, total: 9999, items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 500, total: 500, costAtSale: 100 }] }],
    returns: [], collections: []
  });
  const r = L.runAssistantQuerySync('رصيد مزارع أ كام؟', data, {});
  const text = JSON.stringify(r.result);
  check(/اختلاف إجمالي مستند/.test(text) && /9,?999/.test(text) && text.includes('500'),
    'assistant customer balance does not name stored/lines discrepancy: ' + text.slice(0, 300));
} else check(false, 'assistant runner unavailable in guard bundle');

// Receipt preview: cost 615 exact, profit on net-discount basis (1200-615=585)
if (typeof L.repricedInvoiceMoves === 'function') {
  const before = [{ id: 'inv1', number: 'INV-1', subtotal: 1500, discount: 300, total: 1200, items: [{ productId: 'p1', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100, discountSharePi: 30000 }] }];
  const after = [{ ...before[0], items: [{ ...before[0].items[0], costAtSale: 123 }] }];
  const moves = L.repricedInvoiceMoves(before, after);
  check(moves.length === 1 && moves[0].afterCost === 615, `receipt preview cost ${moves[0] && moves[0].afterCost} != 615 exact`);
  check(moves.length === 1 && moves[0].profitAfter === 585, `receipt preview profit ${moves[0] && moves[0].profitAfter} != 585 net-discount basis`);
  check(moves.length === 1 && moves[0].profitBefore === 700, `receipt preview profitBefore ${moves[0] && moves[0].profitBefore} != 700`);
} else check(false, 'repricedInvoiceMoves unavailable in guard bundle');

// Minor: Reports full export carries uiPreferences; auto needs-password wording
check(src('src/pages/Reports.tsx').includes("exportToJSONAsync('full', collectUiPreferences(darkMode))"), 'Reports full export drops uiPreferences');
check(src('electron/backup.cjs').includes('enabled-needs-password') && src('electron/backup.cjs').includes('يحتاج كلمة سر البرنامج — الجدول مش هيشتغل'), 'auto nextScheduledText needs-password wording missing');
// profitVisible mutation sensitivity: exact locked definition only
const reportsSrc = src('src/pages/Reports.tsx');
check(/const profitVisible = costSheetUnlocked \|\| profitGate\.unlocked;/.test(reportsSrc), 'profitVisible definition mutated from locked gate');
check(!/profitVisible\s*=\s*true/.test(reportsSrc) && !/profitVisible[^;\n]*!hasProfitPassword/.test(reportsSrc), 'profitVisible open-by-default mutation present');

// D3 (last): external edit after own save, same revision — next save + exit refuse, no launder
const dbPath = db.getDbPath();
const sealPath = dbPath.replace(/[^/]+$/, 'db-seal.json');
check(db.saveAllData(db.loadAllData(), { internal: true }).success !== false, 'own save before tamper failed');
const sealAfterOwn = JSON.parse(fs.readFileSync(sealPath, 'utf8'));
const fileHash = () => crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');
check(sealAfterOwn.sha256 === fileHash(), 'fast seal does not bind content hash after own save');
const raw = new DatabaseSync(dbPath);
raw.prepare('UPDATE customers SET name = ? WHERE id = ?').run('عميل الاختباز', 'c1');
raw.close();
check(db.verifyDbSeal(db.initDatabase(), { forceHash: true }).match === false, 'tamper-after-save not detected by hash verify');
const saveAfterTamper = db.saveAllData(db.loadAllData(), { internal: true });
check(saveAfterTamper.success === false && saveAfterTamper.externalModification === true, 'save after tamper-after-own-save laundered external edit');
db.closeDb();
const sealAfterClose = JSON.parse(fs.readFileSync(sealPath, 'utf8'));
check(sealAfterClose.sha256 !== fileHash(), 'exit/close resealed (laundered) tampered file');
// power-cut recovery shape preserved in code: intent + anchor + advanced revision only
const dbSrc = src('electron/db.cjs');
check(dbSrc.includes('revision <= sealRevision || revision <= (Number(intent.revision) || 0)'), 'own-save recovery not restricted to advanced revision');
check(dbSrc.includes('clearSealIntent();\n      recordSealDbStat();'), 'intent not cleared after completed own save');

if (fail.length) { console.error('FAIL final1752: ' + fail.join(' · ')); process.exit(1); }
console.log('PASS final1752 defect guards');
process.exit(0);
