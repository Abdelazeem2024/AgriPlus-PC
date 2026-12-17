/**
 * المرحلة 1 — البند 13 (الوجه الآخر): الحالة في الذاكرة لا تسبق تأكيد قاعدة البيانات
 *
 * saveData كانت تضع الحمولة في الذاكرة فوراً ثم تنتظر القاعدة. فإذا رُفضت الكتابة،
 * ظلّ الصف «الوهمي» في الذاكرة: أي قارئ لـ loadData()/exportToJSON() يراه ويُبنى عليه
 * الحفظ التالي، مع أن القاعدة لم تقبله. هذا الاختبار يفرض فشلاً ويسأل الذاكرة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 13ب: لا صف وهمي في الذاكرة بعد حفظ مرفوض ===\n');

const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agri-storage-')), 'storage.cjs');
await build({ entryPoints: [path.join(process.cwd(), 'src/db/storage.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent' });

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear()
};
const seed = { customers: [{ id: 'c1', name: 'قائم', createdAt: '2026-11-02T09:00:00.000Z', updatedAt: '2026-11-02T09:00:00.000Z', openingBalance: 0 }], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: {}, license: {}, trialStart: '2026-11-02T09:00:00.000Z' };

let saveBehaviour = { success: true };
globalThis.window = {
  electronAPI: {
    dbLoad: async () => ({ success: true, data: seed }),
    dbSave: async () => saveBehaviour
  }
};
const storage = require(out);
storage.setSaveErrorListener(() => {});
storage.setRestoredDataInMemory(seed);
storage.loadData();

await test('13ب.1 حفظ ناجح يُحدّث الذاكرة', async () => {
  const next = { ...storage.loadData(), customers: [...storage.loadData().customers, { id: 'c2', name: 'مقبول', openingBalance: 0 }] };
  const res = await storage.saveData(next);
  assert.equal(res.success, true, 'الحفظ الناجح أعلن الفشل');
  assert.equal(storage.loadData().customers.length, 2, 'الحفظ الناجح لم يُحدّث الذاكرة');
});

await test('13ب.2 حفظ مرفوض لا يُبقي الصف في الذاكرة (لا صف وهمي)', async () => {
  saveBehaviour = { success: false, error: 'disk full (simulated)' };
  const before = storage.loadData().customers.length;
  const next = { ...storage.loadData(), customers: [...storage.loadData().customers, { id: 'c-phantom', name: 'وهمي', openingBalance: 0 }] };
  const res = await storage.saveData(next);
  assert.equal(res.success, false, 'الحفظ المرفوض أعلن النجاح');
  assert.equal(storage.loadData().customers.length, before, 'الصف الوهمي بقي في الذاكرة بعد رفض الكتابة');
  const exported = JSON.parse(storage.exportToJSON());
  assert.ok(!exported.customers.some((c) => c.id === 'c-phantom'), 'التصدير يحتوي صفاً لم تقبله قاعدة البيانات');
});

await test('13ب.3 الحفظ التالي بعد فشل لا يكتب الصف الوهمي', async () => {
  saveBehaviour = { success: true };
  const res = await storage.saveData({ ...storage.loadData(), customers: [...storage.loadData().customers, { id: 'c3', name: 'سليم', openingBalance: 0 }] });
  assert.equal(res.success, true, 'الحفظ التالي فشل');
  const ids = storage.loadData().customers.map((c) => c.id);
  assert.ok(!ids.includes('c-phantom'), 'الصف الوهمي عاد مع الحفظ التالي: ' + ids.join(','));
  assert.ok(ids.includes('c3'), 'الحفظ السليم لم يصل');
});

await test('13ب.4 حفظ مرفوض لا يُبقي الصف في التخزين المحلي (إعادة تشغيل)', async () => {
  saveBehaviour = { success: false, error: 'disk full (simulated)' };
  const next = { ...storage.loadData(), customers: [...storage.loadData().customers, { id: 'c-ls-phantom', name: 'وهمي محلي', openingBalance: 0 }] };
  const res = await storage.saveData(next);
  assert.equal(res.success, false, 'الحفظ المرفوض أعلن النجاح');
  const raw = JSON.parse(store.get('agri-plus-data') || '{}');
  assert.ok(!(raw.customers || []).some((c) => c.id === 'c-ls-phantom'), 'الصف المرفوض بقي في التخزين المحلي');
});

await test('13ب.5 الحفظ الناجح بعد فشل لا يحمل العملية المرفوضة ولا سجل تدقيقها', async () => {
  saveBehaviour = { success: false, error: 'disk full (simulated)' };
  const before = storage.loadData().customers.length;
  await storage.saveData({ ...storage.loadData(), customers: [...storage.loadData().customers, { id: 'c-refused', name: 'مرفوض', openingBalance: 0 }] });
  storage.addAudit('delete', 'customer', 'c-refused', 'حذف مرفوض');
  await new Promise((r) => setTimeout(r, 30));
  saveBehaviour = { success: true };
  await storage.saveData({ ...storage.loadData(), customers: [...storage.loadData().customers, { id: 'c-ok', name: 'سليم', openingBalance: 0 }] });
  const ids = storage.loadData().customers.map((c) => c.id);
  assert.ok(!ids.includes('c-refused'), 'العملية المرفوضة عادت مع الحفظ الناجح التالي: ' + ids.join(','));
  assert.equal(storage.loadData().customers.length, before + 1, 'عدد العملاء بعد الحفظ الناجح غير متوقع');
  assert.ok(!storage.loadData().auditLogs.some((a) => a.entityId === 'c-refused'), 'سجل تدقيق لعملية مرفوضة كُتب');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
