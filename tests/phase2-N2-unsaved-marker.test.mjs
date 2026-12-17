/**
 * المرحلة 2 — N2 (الحلقة الأخيرة): الطابور الذي لا يفرغ في المهلة لا يُسكت.
 *
 * القاعدة عند المالك: لو لم يفرغ الطابور في 1500 مللي، تُكتب علامة على القرص، ويُعرض على المحل
 * عند الفتح التالي سطر واحد «آخر تغيير قبل الإغلاق لم يُحفظ» — مرة واحدة، ثم تُمحى العلامة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';

/** حزمة تُصدّر ما يحتاجه هذا الاختبار من نفس وحدات الشاشة، لا نسخة منها. */
async function buildBundleWithMarkers() {
  const esbuild = (await import('esbuild')).default;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-n2mark-'));
  const entry = path.join(dir, 'entry.js');
  const root = process.cwd();
  fs.writeFileSync(entry,
    'export { AppProvider } from ' + JSON.stringify(path.join(root, 'src/store/AppContext.tsx')) + ';\n' +
    'export { flushToSqlite, registerMutationDrain, writeUnsavedMarker, readUnsavedMarker, clearUnsavedMarker, UNSAVED_MARKER_MESSAGE } from ' + JSON.stringify(path.join(root, 'src/db/storage.ts')) + ';\n');
  const outfile = path.join(dir, 'bundle.cjs');
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'transform', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'react-stub',
      setup(build) {
        const stubPath = path.join(root, 'tests/helpers/react-stub.cjs');
        build.onResolve({ filter: /^react$/ }, () => ({ path: stubPath, external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: stubPath, external: true }));
      }
    }]
  });
  return outfile;
}

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; }
  };
}

console.log('\n=== N2: علامة «لم يُحفظ» ورسالتها مرة واحدة ===\n');

await test('N2أ) طابور لا يفرغ في المهلة ⇒ علامة مكتوبة، والإغلاق يكتب على أي حال', async () => {
  const bundlePath = await buildBundleWithMarkers();
  const h = await mountAppProvider({ bundlePath, initialData: null });
  assert.equal(h.mod.readUnsavedMarker(), null, 'علامة موجودة قبل أي إغلاق');
  // طابور معلَّق: يحاكي حركة لم تنتهِ عند الإغلاق
  h.mod.registerMutationDrain(() => new Promise(() => {}));
  const started = Date.now();
  const res = await h.mod.flushToSqlite();
  const took = Date.now() - started;
  assert.equal(res.success, true, 'الإغلاق فشل: ' + res.error);
  assert.ok(took >= 1400 && took < 2500, 'الإغلاق استغرق ' + took + ' مللي');
  assert.ok(h.mod.readUnsavedMarker(), 'لا علامة بعد طابور لم يفرغ');
});

await test('N2ب) الفتح التالي يعرض السطر مرة واحدة فقط ثم تُمحى العلامة', async () => {
  const bundlePath = await buildBundleWithMarkers();
  const ls = memoryStorage();
  const first = await mountAppProvider({ bundlePath, initialData: null, storage: ls });
  first.mod.writeUnsavedMarker();
  assert.ok(ls.getItem('agri_unsaved_at_close'), 'العلامة لم تُكتب في الوسيط');
  const second = await mountAppProvider({ bundlePath, initialData: null, storage: ls });
  assert.equal(second.ctx().saveError, first.mod.UNSAVED_MARKER_MESSAGE, 'الرسالة لم تُعرض عند الفتح: ' + second.ctx().saveError);
  assert.equal(ls.getItem('agri_unsaved_at_close'), null, 'العلامة لم تُمحَ بعد العرض');
  const third = await mountAppProvider({ bundlePath, initialData: null, storage: ls });
  assert.equal(third.ctx().saveError, null, 'الرسالة تكررت في فتح ثالث');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
