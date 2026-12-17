/**
 * المرحلة 2 — ص9ب: الإصلاح اللي بيشتغل دايماً — نقل أسطر أول المدة اليتيمة إلى مندوب موجود.
 *
 * الهوية: نقل الملكية مش المقدار. قيمة المخزون قبل وبعد واحدة، وكل حقل في السطر غير
 * representativeId بايت-بايت زي ما هو، وسطر تدقيق واحد بيسمّي من وإلى وعدد السطور والوحدات والقيمة.
 * وفعل واحد بيخلّص كل سطور المندوب الميت (سطرين هنا). ورفض: مندوب مش مفقود، ومندوب هدف مش موجود.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadDbModule } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const rep = (id, name) => ({ id, name, phone: '', company: '', region: '', notes: '', createdAt: DAY, updatedAt: DAY });
const product = { id: 'p1', name: 'مبيد حشري', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const line = (id, repId, qty, cost, extra = {}) => ({ id, productId: 'p1', productName: 'مبيد حشري', quantity: qty, unitCost: cost, total: qty * cost, representativeId: repId, batchNumber: 'B-7', expiryDate: '2027-01-01', ...extra });
const doc = (id, docNumber, items) => ({ id, docNumber, openingDate: DAY, notes: 'ملاحظة المستند', status: 'approved', createdAt: DAY, updatedAt: DAY, items });

const shop = (reps, docs) => ({
  customers: [], representatives: reps, products: [product], invoices: [], collections: [], returns: [],
  stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [], inventoryLayers: [],
  openingInventoryDocs: docs, openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
});

console.log('\n=== ص9ب: نقل أسطر أول المدة اليتيمة ===\n');

const { db } = loadDbModule({ tag: 'p9b-reassign' });
const database = db.initDatabase();
const docs = [
  doc('o1', 'OPEN-1', [line('l1', 'dead', 10, 100, { representativeName: 'الميت' }), line('l2', 'rep2', 3, 100)]),
  doc('o2', 'OPEN-2', [line('l3', 'dead', 5, 200, { representativeName: 'الميت' })])
];
db.saveAllData(shop([rep('rep2', 'مندوب حي')], docs), { replaceAll: true });
const loaded = db.loadAllData();
const mount = () => mountAppProvider({
  initialData: loaded,
  dbSave: async (payload, options) => db.saveAllData(payload, options && typeof options === 'object' ? options : {})
});
const docRows = () => database.prepare('SELECT id, doc_number, opening_date, notes, status, items_json FROM opening_inventory_docs ORDER BY id').all();
const itemsOf = (r) => JSON.parse(r.items_json || '[]');
const totalValue = () => docRows().reduce((a, r) => a + itemsOf(r).reduce((s, it) => s + Number(it.quantity) * Number(it.unitCost), 0), 0);

const before = docRows();
const valueBefore = totalValue();

await test('ص9ب.8 الفرض: سطران يتيمان على 1000+1000، والقيمة الكلية 2300', () => {
  const orphans = docRows().flatMap(itemsOf).filter((it) => it.representativeId === 'dead');
  assert.equal(orphans.length, 2, 'الأيتام مش 2');
  assert.equal(valueBefore, 2300, 'القيمة الكلية قبل مش 2300: ' + valueBefore);
});

await test('ص9ب.9 فعل واحد ينقل سطرين إلى مندوب موجود', async () => {
  const h = await mount();
  const ok = await h.ctx().reassignOpeningLines('dead', 'rep2');
  await h.settle(120);
  assert.equal(ok, true, 'النقل اترفض');
  const after = docRows().flatMap(itemsOf);
  assert.equal(after.filter((it) => it.representativeId === 'dead').length, 0, 'سطر لسه على المندوب الميت');
  assert.equal(after.filter((it) => it.representativeId === 'rep2').length, 3, 'سطور المندوب المستلم مش 3');
});

await test('ص9ب.10 القيمة زي ما هي، والاسم مشي مع المعرّف، وكل حقل تاني بايت-بايت زي ما هو', () => {
  assert.equal(totalValue(), valueBefore, 'قيمة المخزون اتغيّرت بالنقل');
  const afterDocs = docRows();
  const after = afterDocs.flatMap(itemsOf);
  const strip = (rows) => rows.map((r) => ({ ...r, items_json: JSON.stringify(itemsOf(r).map((it) => (it.representativeId === 'dead' || it.representativeName === 'الميت'
    ? { ...it, representativeId: 'rep2', representativeName: 'مندوب حي' }
    : it))) }));
  assert.deepEqual(strip(afterDocs), strip(before), 'حقل غير الحقلين (representativeId وrepresentativeName) اتغيّر في المستند');
  const moved = after.filter((it) => it.representativeId === 'rep2');
  assert.equal(moved.length, 3);
  assert.equal(moved.filter((it) => it.representativeName === 'الميت').length, 0, 'اسم المندوب القديم لسه على السطر');
  const movedIn = after.filter((it) => ['l1', 'l3'].includes(it.id));
  assert.equal(movedIn.every((it) => it.representativeName === 'مندوب حي'), true, 'الاسم ما مشيش مع المعرّف');
});

await test('ص9ب.11 سطر تدقيق واحد بيسمّي من وإلى والعدد والوحدات والقيمة', () => {
  const audit = database.prepare("SELECT * FROM audit_logs WHERE action = 'reassign'").get();
  assert.ok(audit, 'مفيش سطر تدقيق للنقل');
  const d = String(audit.details);
  assert.match(d, /من: dead/);
  assert.match(d, /إلى: rep2/);
  assert.match(d, /السطور: 2/);
  assert.match(d, /15 وحدة/);
  assert.match(d, /2000\.00/);
  assert.match(d, /OPEN-1/);
  assert.match(d, /OPEN-2/);
});

await test('ص9ب.12 مندوب مش مفقود: النقل مرفوض', async () => {
  const h = await mount();
  assert.equal(await h.ctx().reassignOpeningLines('rep2', 'rep2'), false);
  assert.equal(await h.ctx().reassignOpeningLines('rep2', 'dead'), false, 'النقل من مندوب موجود عدّى');
});

await test('ص9ب.13 مندوب هدف مش موجود: النقل مرفوض ولا سطر اتحرك', async () => {
  const h = await mount();
  const snapshot = docRows().map((r) => r.items_json).join('|');
  assert.equal(await h.ctx().reassignOpeningLines('dead', 'ghost'), false);
  assert.equal(docRows().map((r) => r.items_json).join('|'), snapshot, 'سطر اتحرك لمندوب مش موجود');
});

await test('ص9ب.14 من ناحية المحل: كشف المستلم بيحمل الوحدات والقيمة، والمعرّف الميت مش في أي كشف ولا في الفحص', () => {
  const fresh = db.loadAllData();
  const inName = (fresh.openingInventoryDocs || [])
    .filter((d) => d.status === 'approved')
    .flatMap((d) => (d.items || []))
    .filter((it) => String(it.representativeId || '') === 'rep2');
  const units = inName.reduce((a, it) => a + Number(it.quantity), 0);
  const value = inName.reduce((a, it) => a + Number(it.quantity) * Number(it.unitCost), 0);
  assert.equal(units, 18, 'وحدات المستلم مش 18: ' + units);
  assert.equal(value, 2300, 'قيمة المستلم مش 2300: ' + value);
  const anyDead = (fresh.openingInventoryDocs || []).flatMap((d) => d.items || []).some((it) => String(it.representativeId || '') === 'dead');
  assert.equal(anyDead, false, 'المعرّف الميت لسه على سطر');
  const stats = db.inspectDatabaseIntegrityAndStats(database);
  assert.equal(stats.foreignKeysOk, true, 'الفحص لسه شايف يتيم');
  assert.equal(JSON.stringify(stats.foreignKeyOrphans || []).includes('dead'), false, 'الفحص لسه بيسمّي الميت');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
