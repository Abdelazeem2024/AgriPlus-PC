/**
 * حارس M-03 — مفيش مسار استيراد بيرجّع «نجاح» قبل ما الكتابة تخلص.
 *
 * العيب (1.7.22): `importFromJSON` المتزامن كان بيرجّع `{success:true}` في ١ ملّي ثانية،
 * والكتابة في القاعدة بتخلص بعدها بـ١٢٠ ملّي ثانية (مقيس). مفيش مكان في الواجهة كان بيناديه،
 * فالكود كان ميت — لكن أي نداء مستقبلي كان بيقول للمحل «تم» لعملية لسه ما وقعتش.
 *
 * الحارس بيفشل لو رجع أي دالة استيراد متزامنة بترجّع نجاح قبل رد القاعدة، أو لو المسار
 * غير المتزامن بقى ما يستناش الكتابة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

async function buildStorage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-m03-'));
  const outfile = path.join(dir, 'storage.cjs');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src/db/storage.ts')],
    bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' }
  });
  return require(outfile);
}

const writes = [];
globalThis.window = {
  electronAPI: {
    dbImportJson: () => new Promise((resolve) => { const w = { done: false }; writes.push(w); setTimeout(() => { w.done = true; resolve({ success: true }); }, 120); }),
    dbLoad: async () => ({ success: true, data: {} })
  },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear() {} },
  addEventListener: () => {}, removeEventListener: () => {}
};
globalThis.localStorage = globalThis.window.localStorage;
globalThis.document = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible', documentElement: { classList: { add() {}, remove() {} } } };

console.log('\n=== M-03: الاستيراد ما بيعلنش نجاح قبل الكتابة ===\n');

let storage;
await test('بناء حزمة طبقة التخزين', async () => { storage = await buildStorage(); assert.ok(storage.importFromJSONAsync); });

await test('مفيش دالة استيراد متزامنة في طبقة التخزين', async () => {
  assert.equal(typeof storage.importFromJSON, 'undefined', 'دالة importFromJSON المتزامنة رجعت');
});

await test('importFromJSONAsync ما بترجعش قبل ما القاعدة ترد', async () => {
  writes.length = 0;
  const res = await storage.importFromJSONAsync(JSON.stringify({ customers: [], products: [], invoices: [] }));
  assert.equal(res.success, true, 'الاستيراد فشل: ' + res.message);
  assert.equal(writes.length, 1, 'مفيش نداء كتابة');
  assert.equal(writes[0].done, true, 'رجعت نجاح والكتابة لسه ما خلصتش');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
