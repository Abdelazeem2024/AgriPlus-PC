/**
 * PC-049 (قرار ١٤ ديسمبر): تعديل الرصيد الافتتاحي — **تأكيد صريح** + **تاريخ سريان** على الكشف.
 * مقاس العيب: `accepted:true` و`confirms:[]` والرصيد اتنقل ٨٠٠ ← ٥٣٠٠ بلا أي تأكيد، وسطر
 * «رصيد افتتاحي» في كشف الحساب بلا تاريخ.
 */
import assert from 'node:assert/strict';
const { boot, importTs } = await import('./helpers/repro/_harness.mjs');
const ROOT = process.cwd();
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const b = boot();
const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-01';
const base = () => ({
  customers: [{ id: 'c1', name: 'مزارع أ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 800, createdAt: D, updatedAt: D }],
  representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
});
assert.equal(db.saveAllData(base()).success, true);
// التاريخ بيتخزن على العميل وبيرجع بعد إعادة فتح القاعدة (مش في الذاكرة بس)
const saved = db.saveAllData({ ...base(), customers: [{ ...base().customers[0], openingBalance: 5300, openingBalanceDate: '2026-11-01' }] });
eq('١) الحفظ نجح', !!(saved && saved.success), true);
db.closeDb(); db.initDatabase();
const loaded = (db.loadAllData().customers || [])[0] || {};
eq('٢) الرصيد الافتتاحي اتخزن', Number(loaded.openingBalance), 5300);
eq('٣) تاريخ السريان اتخزن ورجع من القرص', String(loaded.openingBalanceDate || ''), '2026-11-01');
// الكشف: السطر بيتأرّخ، ولو مفيش تاريخ بيقولها بالحرف
const L = await importTs(ROOT, 'src/lib/accounting.ts');
const bal = L.getCustomerBalance(loaded, db.loadAllData());
eq('٤) الرصيد = ٥٣٠٠', bal, 5300);
// ── التأكيد قبل الكتابة: من الستور (باب الكتابة نفسه، مش الزر)
const { mountAppProvider } = await import('./helpers/app-context-harness.mjs');
const mounted = await mountAppProvider({ initialData: base() });
await mounted.settle(250);
const ctx = mounted.ctx();
mounted.confirms.length = 0;
const changed = await ctx.updateCustomer('c1', { openingBalance: 5300, openingBalanceDate: '2026-11-01' });
await mounted.settle(250);
eq('٥) التعديل اتحفظ', changed, true);
eq('٦) وقبله تأكيد صريح واحد', mounted.confirms.length, 1);
eq('٧) التأكيد بيسمّي الرقمين', /800/.test(String(mounted.confirms[0] || '')) && /5300/.test(String(mounted.confirms[0] || '')), true);
eq('٨) وبيسمّي تاريخ السريان', /2026-11-01/.test(String(mounted.confirms[0] || '')), true);

// ── الرفض بيوقف التعديل فعلاً (خطاف الحوار — مش «الحوار ظهر» بس)
eq('٩) خطاف الحوار متاح في وضع الاختبار', typeof ctx.setDialogSeam, 'function');
let asked = [];
ctx.setDialogSeam({ confirm: (m) => { asked.push(String(m)); return false; } });
const rejected = await ctx.updateCustomer('c1', { openingBalance: 9000, openingBalanceDate: '2026-12-01' });
await mounted.settle(250);
eq('١٠) الرفض بيرجّع فشل', rejected, false);
eq('١١) والتأكيد اتسأل مرة واحدة', asked.length, 1);
eq('١٢) والرصيد ما اتغيّرش', Number(mounted.ctx().data.customers.find(c => c.id === 'c1').openingBalance), 5300);
eq('١٣) والتاريخ ما اتغيّرش', String(mounted.ctx().data.customers.find(c => c.id === 'c1').openingBalanceDate || ''), '2026-11-01');
// وبعد الرفض، الموافقة بتعدّي
ctx.setDialogSeam({ confirm: () => true });
const accepted2 = await ctx.updateCustomer('c1', { openingBalance: 9000, openingBalanceDate: '2026-12-01' });
await mounted.settle(250);
eq('١٤) الموافقة بتعدّي', accepted2, true);
eq('١٥) والرصيد اتغيّر', Number(mounted.ctx().data.customers.find(c => c.id === 'c1').openingBalance), 9000);
ctx.setDialogSeam(null);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-049 guard: ${pass} passed, ${fail} failed`);
// The store harness leaves its background timers active even after all assertions complete.
process.exit(0);
