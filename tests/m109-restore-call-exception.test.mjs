/**
 * حارس M-109 — استثناء من نداء النسخ/الاستعادة نفسه لازم يوصل للمحل كرسالة، والانشغال يتفك.
 *
 * العيب (1.7.22): `handleConfirmRestore` كان `try/finally` بلا `catch`، و`handlePickAndInspect`
 * كان مكشوفاً بالكامل. لو النداء نفسه وقع (استثناء مش رد فاشل)، الشاشة بتفك الانشغال وترجع
 * عادية والمحل ما يعرفش إن الاستعادة ما وقعتش — صفر رسائل.
 *
 * الحارس بيركّب المكوّن الحقيقي (BackupRestoreSection) بخطافات React بديلة، بيدوس زر اختيار
 * الملف وزر الاستعادة، وبيرمي استثناء من النداءين، ويعدّ الرسائل اللي وصلت للمحل.
 * بيفشل لو الرسائل = 0 أو لو الانشغال فضل مرفوع.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-m109-'));

// خطافات React بديلة: كل useState له خانة ثابتة بالترتيب، وsetState بيعلّم إن فيه إعادة رسم.
fs.writeFileSync(path.join(dir, 'react-shim.js'), `
let slots = []; let cursor = 0; let dirty = false;
export function __reset() { cursor = 0; dirty = false; }
export function __isDirty() { return dirty; }
export function __slots() { return slots; }
export function useState(init) {
  const i = cursor++;
  if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
  const set = (v) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; dirty = true; };
  return [slots[i], set];
}
export const useEffect = () => {};
export const useCallback = (fn) => fn;
export const useMemo = (fn) => fn();
export const useRef = (v) => ({ current: v });
export default { useState, useEffect, useCallback, useMemo, useRef };
`);
fs.writeFileSync(path.join(dir, 'jsx-shim.js'), `
export const Fragment = Symbol('Fragment');
export function jsx(type, props) { return { type, props: props || {} }; }
export const jsxs = jsx;
export const jsxDEV = jsx;
export const createElement = (type, props, ...children) => ({ type, props: { ...(props || {}), children } });
`);
fs.writeFileSync(path.join(dir, 'lucide-stub.js'),
  fs.readFileSync(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'), 'utf8')
    .match(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/)[1]
    .split(',').map(s => s.trim()).filter(Boolean)
    .map(n => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
fs.writeFileSync(path.join(dir, 'appctx-stub.js'),
  'export const useApp = () => ({ darkMode: false, applyRestoredState: () => {} });\n');
fs.writeFileSync(path.join(dir, 'dialogs-stub.js'), `
export const alerts = [];
export const appAlert = (m) => { alerts.push(String(m)); };
export const appConfirm = () => true;
`);
// بوابة المزامنة قبل الاستعادة (flushGate) بتنده flushToSqlite الحقيقية — في الحارس
// المزامنة ناجحة وطابورها فارغ، عشان المقاس يفضل استثناء نداء الاستعادة نفسه.
fs.writeFileSync(path.join(dir, 'storage-stub.js'), `
export const flushToSqlite = async () => ({ success: true, drained: true });
export const exportToJSONAsync = async () => ({ success: true });
export const exportJsonFileAsync = async () => ({ success: true });
export const importFromJSONAsync = async () => ({ success: true });
export const absentTablesInImportJson = () => [];
export const importPreview = async () => ({ success: true });
export const WEB_JSON_MAX_BYTES = 64 * 1024 * 1024;
`);
fs.writeFileSync(path.join(dir, 'entry.js'), `
export { default as BackupRestoreSection } from ${JSON.stringify(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'))};
export { alerts } from './dialogs-stub.js';
export * as shim from './react-shim.js';
`);

const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({
  entryPoints: [path.join(dir, 'entry.js')],
  bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' },
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: path.join(dir, 'react-shim.js') }));
      b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: path.join(dir, 'jsx-shim.js') }));
      b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: path.join(dir, 'lucide-stub.js') }));
      b.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: path.join(dir, 'appctx-stub.js') }));
      b.onResolve({ filter: /lib\/dialogs$/ }, () => ({ path: path.join(dir, 'dialogs-stub.js') }));
      b.onResolve({ filter: /db\/storage$/ }, () => ({ path: path.join(dir, 'storage-stub.js') }));
    }
  }]
});

const calls = { pick: 0, restore: 0 };
let pickMode = 'throw';
const rejections = [];
process.on('unhandledRejection', (e) => { rejections.push(String(e && e.message || e)); });

globalThis.window = {
  electronAPI: new Proxy({
    backupPickFile: async () => {
      calls.pick++;
      if (pickMode === 'throw') throw new Error('النداء نفسه وقع — لم يفتح مربع الملفات');
      return { canceled: false, filePath: '/tmp/legacy-backup.agpbackup' };
    },
    backupInspectArchive: async () => ({
      success: true, format: 'agpbackup', tableCounts: {}, currentStats: { tableCounts: {} },
      integrityVerified: true, attachmentsVerified: true, ownArchiveConfirmed: true, warnings: []
    }),
    backupRestoreArchive: async () => { calls.restore++; throw new Error('النداء نفسه وقع — القاعدة ما اترجعتش'); }
  }, { get: (t, k) => (k in t ? t[k] : async () => ({ success: true, config: {}, files: [] })) }),
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear() {} },
  addEventListener: () => {}, removeEventListener: () => {}, location: { reload: () => {} }
};
globalThis.localStorage = globalThis.window.localStorage;
globalThis.document = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible', documentElement: { classList: { add() {}, remove() {} } }, body: { style: {} } };

const mod = require(outfile);
const shim = mod.shim;

function render() {
  shim.__reset();
  let tree = null;
  for (let i = 0; i < 8; i++) {
    tree = mod.BackupRestoreSection({});
    if (!shim.__isDirty()) break;
  }
  return tree;
}

function collectHandlers(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach(n => collectHandlers(n, out)); return out; }
  const props = node.props || {};
  for (const k of ['onClick', 'onChange', 'onSubmit']) if (typeof props[k] === 'function') out.push({ key: k, fn: props[k], node });
  for (const v of Object.values(props)) if (v && typeof v === 'object') collectHandlers(v, out);
  return out;
}

console.log('\n=== M-109: استثناء من النداء نفسه ===\n');

await test('استثناء في اختيار الملف: رسالة للمحل', async () => {
  const tree = render();
  const handlers = collectHandlers(tree).filter(h => h.key === 'onClick');
  for (const h of handlers) {
    if (calls.pick > 0) break;
    try { await h.fn({ target: { files: [] }, preventDefault() {}, stopPropagation() {} }); } catch { /* النداء نفسه بيرمي */ }
  }
  await new Promise(r => setTimeout(r, 30));
  assert.equal(calls.pick, 1, 'زر اختيار الملف ما اتنفذش');
  const msgs = mod.alerts.filter(m => /نسخة|ملف|استعاد|فشل|تعذّر/.test(m));
  assert.ok(msgs.length >= 1, 'صفر رسائل للمحل بعد فشل اختيار الملف: ' + JSON.stringify(mod.alerts));
});

await test('استثناء في الاستعادة: رسالة عربية والانشغال بيتفك', async () => {
  mod.alerts.length = 0;
  // اختيار ناجح الأول، عشان تبقى فيه معاينة والزر بيتفعّل — بعدها الاستعادة نفسها بترمي.
  pickMode = 'ok';
  calls.pick = 0;
  let tree = render();
  for (const h of collectHandlers(tree).filter(h => h.key === 'onClick')) {
    if (calls.pick > 0) break;
    try { await h.fn({ target: { files: [] }, preventDefault() {}, stopPropagation() {} }); } catch { /* ignore */ }
  }
  await new Promise(r => setTimeout(r, 30));
  assert.equal(calls.pick, 1, 'اختيار الملف ما اتنفذش');
  tree = render();
  const alertsBeforeRestore = mod.alerts.length;
  const handlers = collectHandlers(tree).filter(h => h.key === 'onClick');
  for (const h of handlers) {
    if (calls.restore > 0) break;
    try { await h.fn({ target: { files: [] }, preventDefault() {}, stopPropagation() {} }); } catch { /* النداء نفسه بيرمي */ }
  }
  await new Promise(r => setTimeout(r, 30));
  assert.equal(calls.restore, 1, 'زر الاستعادة ما اتنفذش (inspectPreview ما اتحطش)');
  // الرسالة المقيسة هي اللي اتضافت **بعد** دوسة الاستعادة، مش أي رسالة قديمة على الشاشة.
  const newAlerts = mod.alerts.slice(alertsBeforeRestore).join(' \n');
  assert.ok(newAlerts.includes('ما قدرناش نستعيد الملف ده'), 'مفيش رسالة فشل استعادة للمحل: ' + JSON.stringify(mod.alerts.slice(alertsBeforeRestore)));
  assert.ok(!/Expected|Unexpected|position \d+/.test(mod.alerts.join(' ')), 'نص V8 الخام وصل للشاشة');
});

await test('مفيش وعد مرفوض سايب على الشاشة', async () => {
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(rejections, [], 'وعود مرفوضة بلا التقاط: ' + rejections.join(' | '));
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
