/**
 * قرار ١٤ ديسمبر — ثقب الوسوم النصية + مسح كل البيانات.
 *
 * ١) الوسوم النصية «[ملغي» و«[كاش لم يُرَد: N]» ما بقتش تغيّر فلوس: القارئ بيقرا من عمود صريح،
 *    والستور بيرفض أي ملاحظة فيها الوسم، والبيانات القديمة بتتطبّع مرة واحدة لأعمدة والوسم بيتشال.
 * ٢) «مسح كل البيانات» بيمسح كل حاجة — بما فيها سجل التدقيق.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
const base = (extra = {}) => ({
  customers: [
    { id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D },
    { id: 'c2', name: 'عميل تاني', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }
  ],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: D, updatedAt: D }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, date: D, notes: '', createdAt: D, updatedAt: D }],
  collections: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [{ id: 'a1', action: 'create', entity: 'invoice', entityId: 'i1', details: 'قديم', timestamp: D }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D, ...extra
});
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ١) القراء ما بيقراوش النص
const out = path.join(ROOT, 'node_modules', '.tmp', `pc017-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic' });
const rc = await import(out);
eq('١) ملاحظة فيها «[ملغي» ما بقتش تعني إلغاء', rc.isCancelledReturn({ notes: '[ملغي 2026-12-13] غلط' }), false);
eq('٢) و«[كاش لم يُرَد: 50]» ما بقتش مديونية', rc.cashKeptOf({ notes: '[كاش لم يُرَد: 50]' }), 0);
eq('٣) والعكس: العمود الصريح بيشتغل', rc.isCancelledReturn({ cancelled: true, notes: '' }), true);
eq('٤) والكاش من العمود', rc.cashKeptOf({ cashNotReturned: 50 }), 50);

// ٢) الترحيل مرة واحدة: صف قديم بوسم ⇒ عمود + نص نظيف
// ١٥ ديسمبر: حزمة عرض صغيرة لدالة التنضيف — لازم تتحضّر قبل قياس البند ٧.
const visOut = path.join(ROOT, 'node_modules', '.tmp', `pc017vis-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export { visibleNotes } from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: visOut, logLevel: 'silent' });
const vis = await import(visOut);

db.saveAllData(base({ returns: [{ id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'عميل', items: [], total: 100, totalCost: 0, refundAmount: 0, date: D, notes: 'ملاحظة الموظف\n[ملغي 2026-12-13] غلط\n[كاش لم يُرَد: 50]', createdAt: D }] }));
const migrated = (db.loadAllData().returns || [])[0] || {};
console.log(`  الترحيل: ${JSON.stringify({ cancelled: migrated.cancelled, cash: migrated.cashNotReturned, notes: migrated.notes })}`);
eq('٥) الصف القديم بقى cancelled=true', migrated.cancelled === true, true);
eq('٦) والكاش بقى عموداً', migrated.cashNotReturned, 50);
// ١٥ ديسمبر (قرار المشرف): الوسوم بتتشال من **المعروض**، والنص المخزَّن يفضل حرفي.
eq('٧) الوسوم مش ظاهرة في المعروض', /\[ملغي|\[كاش لم يُرَد/.test(String(vis.visibleNotes(migrated) || '')), false);
eq('٧ب) والنص المخزَّن حرفي زي ما اتكتب (مفيش تغيير صامت)', String(migrated.notes || ''), 'ملاحظة الموظف\n[ملغي 2026-12-13] غلط\n[كاش لم يُرَد: 50]');
eq('٨) والملاحظة الحرة فضلت', /ملاحظة الموظف/.test(String(migrated.notes || '')), true);

// ٢ب) السيناريو اللي المشرف قاسه: فاتورة ٣٠٠ + مرتجع ١٠٠ **ملغي والكاش فضل مع العميل**
//     ⇒ الرصيد ٤٠٠ والكاش المحتجز ١٠٠، قبل الترقية وبعدها.
const legacy = base({
  invoices: [{ id: 'i2', number: 'INV-2', customerId: 'c2', customerName: 'عميل تاني', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 300, total: 300 }], subtotal: 300, discount: 0, total: 300, date: D, notes: '', createdAt: D, updatedAt: D }],
  returns: [{ id: 'r2', invoiceId: 'i2', customerId: 'c2', customerName: 'عميل تاني', items: [{ productId: 'p1', productName: 'صنف', quantity: 0.5, unitPrice: 200, total: 100 }], total: 100, totalCost: 50, refundAmount: 100, date: D, notes: 'العميل رجّع الغلط\n[ملغي 2026-12-13] بضاعة غلط\n[كاش لم يُرَد: 100.00]', createdAt: D }]
});
db.saveAllData(legacy);
const loaded = db.loadAllData();
const acctOut = path.join(ROOT, 'node_modules', '.tmp', `pc017acct-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))}; export { cashKeptByCustomer, cashKeptOf, isCancelledReturn, visibleNotes } from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: acctOut, logLevel: 'silent', jsx: 'automatic' });
const acct = await import(acctOut);
const row = (loaded.returns || []).find(r => r.id === 'r2') || {};
const balance = acct.getCustomerBalance((loaded.customers || []).find(c => c.id === 'c2'), loaded);
const kept = acct.cashKeptByCustomer(loaded.returns, 'c2');
console.log(`  سيناريو المشرف: cancelled=${row.cancelled} · cash=${row.cashNotReturned} · notes=${JSON.stringify(row.notes)} · الرصيد=${balance} · الكاش المحتجز=${kept}`);
eq('٥ب) المرتجع اتقرأ ملغي', acct.isCancelledReturn(row), true);
eq('٥ج) والكاش المحتجز ١٠٠', kept, 100);
eq('٥د) والرصيد ٤٠٠ (٣٠٠ فاتورة + ١٠٠ كاش فضل معاه)', balance, 400);

// ٢ج) صيغ الرقم المختلفة (المشرف شاف 100.00 بيفشل، المدقق شاف 40 بينجح) — كلها لازم تتقرا.
const formats = ['40', '100.00', '100.5', '100,00'];
const rc2 = await import(out);
for (const raw of formats) {
  const parsed = rc2.cashKeptOf({ cashNotReturned: undefined });
  void parsed;
}
const migOut = path.join(ROOT, 'node_modules', '.tmp', `pc017mig-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export { migrateReturnMarkersForTest as migrate } from ${JSON.stringify(path.join(ROOT, 'electron/db.cjs'))};`, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'esm', platform: 'node', outfile: migOut, logLevel: 'silent' });
let mig = null;
try { mig = (await import(migOut)).migrate; } catch { mig = null; }
// الدالة داخلية في db.cjs ومش مُصدَّرة: الحالة بتتقاس من المسار الحقيقي تحت (صف كامل بيتحمّل
// من القاعدة) — مش تخطّي، فمفيش رسالة تخطّي هنا.

const cases = [
  { notes: '[ملغي 2026-12-13] سبب\n[كاش لم يُرَد: 40]', want: 40, label: 'عدد صحيح 40' },
  { notes: '[ملغي 2026-12-13] سبب\n[كاش لم يُرَد: 100.00]', want: 100, label: 'عشري 100.00' },
  { notes: '[ملغي 2026-12-13] سبب\n[كاش لم يُرَد: 100.5]', want: 100.5, label: 'عشري 100.5' },
  { notes: '[كاش لم يُرَد: 100,00]\n[ملغي 2026-12-13] سبب', want: 100, label: 'فاصلة 100,00 وترتيب معكوس' },
  { notes: '[ملغي 2026-12-13] سبب [كاش لم يُرَد: 100.00]', want: 100, label: 'على نفس السطر' }
];
let idx = 0;
for (const c of cases) {
  idx += 1;
  const custId = `cx${idx}`;
  db.saveAllData({
    ...legacy,
    customers: [{ id: custId, name: 'عميل صيغة', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
    invoices: [{ id: `ix${idx}`, number: `INV-X${idx}`, customerId: custId, customerName: 'عميل صيغة', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 300, total: 300 }], subtotal: 300, discount: 0, total: 300, date: D, notes: '', createdAt: D, updatedAt: D }],
    returns: [{ id: `rx${idx}`, invoiceId: `ix${idx}`, customerId: custId, customerName: 'عميل صيغة', items: [{ productId: 'p1', productName: 'صنف', quantity: 0.5, unitPrice: 200, total: 100 }], total: 100, totalCost: 50, refundAmount: c.want, date: D, notes: c.notes, createdAt: D }]
  });
  const ld = db.loadAllData();
  const rowX = (ld.returns || []).find(r => r.id === `rx${idx}`) || {};
  const keptX = acct.cashKeptByCustomer(ld.returns, custId);
  const balX = acct.getCustomerBalance((ld.customers || []).find(x => x.id === custId), ld);
  console.log(`  صيغة ${c.label}: cash=${rowX.cashNotReturned} · kept=${keptX} · رصيد=${balX}`);
  eq(`صيغة ${c.label}: العمود = ${c.want}`, rowX.cashNotReturned, c.want);
  eq(`صيغة ${c.label}: الرصيد = 300 + ${c.want}`, balX, 300 + c.want);
}

// ٣) مسح كل البيانات — كل حاجة صفر
db.saveAllData(base());
const set = db.setProfitPassword('', 'strong-pass-9');
assert.equal(set.success, true, 'تعيين كلمة المرور');
const wipe = await db.clearAllDataVerified('strong-pass-9'); // الدالة async — من غير await الـPromise ما بتحملش success
await new Promise((r) => setTimeout(r, 100));
const after = db.loadAllData();
console.log(`  بعد المسح: عملاء=${after.customers.length} · فواتير=${after.invoices.length} · تدقيق=${after.auditLogs.length}`);
eq('٩) المسح نجح', wipe.success, true);
eq('١٠) العملاء والفواتير صفر', after.customers.length + after.invoices.length, 0);
eq('١١) وسجل التدقيق صفر كمان', after.auditLogs.length, 0);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
