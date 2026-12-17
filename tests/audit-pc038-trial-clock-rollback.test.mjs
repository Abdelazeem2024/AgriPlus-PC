/**
 * PC-038 (قرار عبدالعظيم ١٤ ديسمبر): التجربة تبدأ من أول فتح، والمرجع **آخر تاريخ متسجل** يتقدّم
 * للأمام بس. رجوع ساعة الجهاز لورا ما يمدّدش التجربة ولا يفتح ترخيص منتهي.
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const T0 = Date.parse('2026-12-14T09:00:00Z');
let fakeNow = T0;
const realNow = Date.now;
Date.now = () => fakeNow;
const D = '2026-12-04';
db.saveAllData({ customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D });
window.electronAPI = { getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }), dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p), licenseRead: async () => ({ success: true, license: db.loadAllData().license }), showMessageSync: () => {}, showConfirmSync: () => true };
const out = path.join(ROOT, 'node_modules', '.tmp', `pc038-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { getTrialDaysLeft } from ${JSON.stringify(path.join(ROOT, 'src/db/storage.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' } });
const { getTrialDaysLeft } = await import(out);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const normal = getTrialDaysLeft();
console.log(`  ساعة مظبوطة (بدأت ٤/١٢): متبقي ${normal} يوم`);
fakeNow = T0 - 30 * 86400000; // الساعة رجعت ٣٠ يوم لورا
const rolled = getTrialDaysLeft();
console.log(`  بعد رجوع الساعة ٣٠ يوم: متبقي ${rolled} يوم`);
eq('أ) رجوع الساعة ما زوّدش أيام التجربة', rolled <= normal, true);
eq('أ٢) ولا نقّصها (المرجع هو المتسجل)', rolled, normal);
const { DatabaseSync } = b;
const rawDb = new DatabaseSync(path.join(b.userData, 'data', 'agri-plus.db'));
try {
  rawDb.exec(`UPDATE license SET activated = 1, type = 'yearly', expires_at = '2026-12-01T00:00:00Z'`);
} catch (e) { console.log('  (تعذّر تحديث صف الترخيص مباشرة: ' + e.message + ')'); }
rawDb.close();
const out2 = path.join(ROOT, 'node_modules', '.tmp', `pc038b-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export { getTrialDaysLeft } from ${JSON.stringify(path.join(ROOT, 'src/db/storage.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out2, logLevel: 'silent', jsx: 'automatic', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' } });
const mod2 = await import(out2);
fakeNow = T0 - 60 * 86400000;
// (ب) و(ج) محتاجين ترخيصاً منتهياً حقيقياً = كود موقَّع بمفتاح المولّد. صف «مفعَّل» بلا كود
// بيتقري غير مفعّل بالتصميم (بوابة التحقق)، فالقياس ده مستحيل من غير المولّد.
const expiredProbe = mod2.getTrialDaysLeft();
console.log(`  (ب/ج) غير مقيس: صف ترخيص منتهٍ بلا كود موقَّع بيتقري «غير مفعّل» — القيمة المقاسة ${expiredProbe} · محتاج كوداً موقَّعاً من المولّد`);
Date.now = realNow;
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
