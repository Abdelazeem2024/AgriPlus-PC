/**
 * حارس M-96 — فحص الصوت في شاشة المساعد ما بيوقّعش العملية لما النداء يرفض.
 *
 * العيب (1.7.22): `AIAssistant.tsx` كان بيعمل `api.aiVoiceAvailable().then(...)` بلا `.catch`.
 * لو النداء رفض (وحدة الصوت مش موجودة في نسخة مبنية ناقصة)، الوعد يفضل مرفوض بلا التقاط ⇒
 * unhandled rejection، والعملية بتقع، والموظف ما بيشوفش أي رسالة.
 *
 * الحارس بيركّب الشاشة الحقيقية بخطافات React بديلة، بيشغّل useEffect بتاعها، وبيخلّي
 * `aiVoiceAvailable` يرفض، ويعدّ الوعود المرفوضة اللي ما اتلقطتش.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-m96-'));
fs.writeFileSync(path.join(dir, 'react-shim.js'), `
let slots = []; let cursor = 0; let dirty = false; let effects = [];
export function __reset() { cursor = 0; dirty = false; effects = []; }
export function __isDirty() { return dirty; }
export function __effects() { return effects; }
export function useState(init) {
  const i = cursor++;
  if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
  const set = (v) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; dirty = true; };
  return [slots[i], set];
}
export function useEffect(fn) { effects.push(fn); }
export const useCallback = (fn) => fn;
export const useMemo = (fn) => fn();
export const useRef = (v) => ({ current: v });
export const useLayoutEffect = (fn) => { effects.push(fn); };
export default { useState, useEffect, useCallback, useMemo, useRef, useLayoutEffect };
`);
fs.writeFileSync(path.join(dir, 'jsx-shim.js'), `
export const Fragment = Symbol('Fragment');
export function jsx(type, props) { return { type, props: props || {} }; }
export const jsxs = jsx;
export const jsxDEV = jsx;
export const createElement = (type, props, ...children) => ({ type, props: { ...(props || {}), children } });
`);
const pageSrc = fs.readFileSync(path.join(ROOT, 'src/pages/AIAssistant.tsx'), 'utf8');
const icons = [...pageSrc.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)]
  .flatMap(m => m[1].split(',').map(s => s.trim()).filter(Boolean));
fs.writeFileSync(path.join(dir, 'lucide-stub.js'), icons.map(n => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
fs.writeFileSync(path.join(dir, 'appctx-stub.js'),
  'export const useApp = () => ({ data: { products: [], customers: [], settings: {} }, darkMode: false });\n');
fs.writeFileSync(path.join(dir, 'router-stub.js'),
  'export const useNavigate = () => () => {};\nexport const useLocation = () => ({ pathname: "/", search: "" });\nexport const Link = () => null;\nexport const NavLink = () => null;\n');
// المتصفح/الإلكترون الحقيقي فيه MediaRecorder، ففحص الصوت بيتنفذ. الهارنس بيقول «مدعوم» عشان
// النداء يتنفذ فعلاً — لو سابه false، الفرع كله بيتخطى والحارس بيعدّي وهو مش قايس حاجة.
fs.writeFileSync(path.join(dir, 'audio-stub.js'), `
export const isRecordingSupported = () => true;
export const startRecording = async () => {};
export const stopRecording = async () => null;
`);
fs.writeFileSync(path.join(dir, 'entry.js'), `
export { default as AIAssistant } from ${JSON.stringify(path.join(ROOT, 'src/pages/AIAssistant.tsx'))};
export * as shim from './react-shim.js';
`);

const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({
  entryPoints: [path.join(dir, 'entry.js')],
  bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.png': 'empty', '.svg': 'text' },
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: path.join(dir, 'react-shim.js') }));
      b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: path.join(dir, 'jsx-shim.js') }));
      b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: path.join(dir, 'lucide-stub.js') }));
      b.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: path.join(dir, 'appctx-stub.js') }));
      b.onResolve({ filter: /lib\/audioRecorder$/ }, () => ({ path: path.join(dir, 'audio-stub.js') }));
      b.onResolve({ filter: /^react-router(-dom)?$/ }, () => ({ path: path.join(dir, 'router-stub.js') }));
    }
  }]
});

const rejections = [];
process.on('unhandledRejection', (e) => { rejections.push(String(e && e.message || e)); });
globalThis.window = {
  electronAPI: {
    // نسخة مبنية بلا وحدة صوت: النداء بيرفض
    aiVoiceAvailable: () => Promise.reject(new Error('Cannot find module ./aiVoice.cjs')),
    aiTranscribeAudio: async () => ({ success: false })
  },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear() {} },
  addEventListener: () => {}, removeEventListener: () => {}
};
globalThis.localStorage = globalThis.window.localStorage;
globalThis.document = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible', documentElement: { classList: { add() {}, remove() {} } }, body: { style: {} } };

const mod = require(outfile);
const shim = mod.shim;

console.log('\n=== M-96: فحص الصوت ما بيوقّعش الشاشة ===\n');

await test('نداء فحص الصوت بيرفض: مفيش وعد مرفوض سايب', async () => {
  rejections.length = 0;
  shim.__reset();
  try { mod.AIAssistant({}); } catch { /* الرسم نفسه مش هو المقيس */ }
  for (const eff of shim.__effects()) {
    try { eff(); } catch { /* الخطأ المتزامن مش هو المقيس هنا */ }
  }
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(rejections, [], 'وعود مرفوضة بلا التقاط (العملية بتقع): ' + rejections.join(' | '));
});

await test('الرفض ما بيوقفش شاشة المساعد: الرسم بيكمل', async () => {
  shim.__reset();
  let threw = null;
  try { mod.AIAssistant({}); } catch (e) { threw = e; }
  assert.equal(threw, null, 'الرسم نفسه رمى: ' + (threw && threw.message));
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
