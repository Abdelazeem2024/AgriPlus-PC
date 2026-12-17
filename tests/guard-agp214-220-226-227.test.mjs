/**
 * AGP-214 · AGP-220 · AGP-226 · AGP-227 (مقاس المشرف ١١:٢٣–١١:٢٥) — أربع عيوب مؤكدة.
 *
 * ٢١٤: وقت نسخ مجدول `25:99` كان مقبول ⇒ النسخ المجدول ميّت بصامت.
 * ٢٢٠: «أقدم فاتورة غير مسددة» كان بيتجاهل المرتجعات والتحصيل الحر.
 * ٢٢٦: `npm run electron:build` كان بيتجاوز بوابة المفتاح وبوابة الأمان.
 * ٢٢٧: ملف تصحيح داخل بوابة الحراس بقوس ناقص ⇒ `npm test` بيسقّط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
let backupMod = null;
try {
  // backup.cjs بيحتاج electron stub — بنحمّله عبر Module._load زي باقي الحراس
  const Module = require('node:module');
  const origLoad = Module._load;
  Module._load = function (req) {
    if (req === 'electron') return { app: { getPath: () => path.join(ROOT, '.tmp-test'), getName: () => 'agri', getVersion: () => '1.7.40', isPackaged: false, getAppPath: () => ROOT }, ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}, safeStorage: null };
    return origLoad.apply(this, arguments);
  };
  try { backupMod = require(path.join(ROOT, 'electron', 'backup.cjs')); } finally { Module._load = origLoad; }
} catch { backupMod = null; }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ── AGP-214 ────────────────────────────────────────────────────────────────────────
if (backupMod && typeof backupMod.normalizeConfig === 'function') {
  eq('١) وقت مستحيل 25:99 ⇒ بيرجع upon_open', backupMod.normalizeConfig({ scheduledTime: '25:99' }).scheduledTime, 'upon_open');
  eq('٢) وقت حقيقي 23:30 ⇒ بيتقبل زي ما هو', backupMod.normalizeConfig({ scheduledTime: '23:30' }).scheduledTime, '23:30');
  eq('٣) دقيقة مستحيلة 12:75 ⇒ upon_open', backupMod.normalizeConfig({ scheduledTime: '12:75' }).scheduledTime, 'upon_open');
} else {
  eq('١) وحدة النسخ بتصدّر normalizeConfig', false, true);
}

// ── AGP-226: مسار البناء الكامل بيمر على البوابتين ────────────────────────────────
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const buildScript = String((pkg.scripts || {})['electron:build'] || '');
eq('٤) electron:build بيمر على update-key-gate', /update-key-gate/.test(buildScript), true);
eq('٥) وبيمر على verify:security-gate', /verify:security-gate/.test(buildScript), true);

// ── AGP-227: مفيش ملف تصحيح بايظ جوه بوابة الحراس ────────────────────────────────
const dbgPath = path.join(ROOT, 'tests', 'dbg-pc101.mjs');
eq('٦) ملف التصحيح البايظ اتشال من tests/ الجذر', fs.existsSync(dbgPath), false);
// ١٥ ديسمبر (مقاس المشرف على زيب 889b63cb1820): `tests/reviewer` **مش بيتشحن** في الزيب،
// فالتست كان بيسقط جوه الزيب على ملف مش موجود أصلاً — والملف مش عيب، الغياب هو الصح.
// المقيس بقى نيّة AGP-227 الحقيقية: الملف مش في مسار البوابة، والشحنة بتستثني مجلده بالاسم.
const shipScript = fs.readFileSync(path.join(ROOT, 'scripts', 'build-release-zip.sh'), 'utf8');
eq('٧) ومجلد الملف التصحيحي مستثنى من الشحنة (tests/reviewer)', /exclude=tests\/reviewer/.test(shipScript), true);

// ── AGP-220: أقدم فاتورة غير مسددة بتحسب المرتجعات والتحصيل الحر ──────────────────
const riskPath = path.join(ROOT, 'src', 'lib', 'customerRisk.ts');
const riskSrc = fs.readFileSync(riskPath, 'utf8');
// ١٧ ديسمبر: الفحصين دول كانوا **نص في الملف** (`/returnedByInvoice/` · `/freeCollections/`) —
// بيفضلوا أخضر حتى لو الحساب نفسه اتشال. المقيس بقى السلوك: الدالة الحقيقية على بيانات حقيقية.
const esbuild = require('esbuild');
const riskOut = path.join(ROOT, 'node_modules', '.tmp', `agp220-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(riskOut), { recursive: true });
esbuild.buildSync({ entryPoints: [riskPath], bundle: true, format: 'esm', platform: 'node', outfile: riskOut, logLevel: 'silent' });
const riskMod = await import(riskOut);
try { fs.unlinkSync(riskOut); } catch { /* ignore */ }
const riskCustomer = { id: 'c1', name: 'عميل', status: 'active', openingBalance: 0 };
const riskData = (freeAmount) => ({
  settings: { currency: 'ج.م' }, customers: [riskCustomer], products: [], stockMovements: [],
  invoices: [
    { id: 'i1', customerId: 'c1', number: 'A', date: '2026-01-01', total: 1000, items: [] },
    { id: 'i2', customerId: 'c1', number: 'B', date: '2026-02-01', total: 500, items: [] }
  ],
  collections: [{ id: 'k1', customerId: 'c1', amount: freeAmount, date: '2026-03-01' }],
  returns: [{ id: 'r1', customerId: 'c1', invoiceId: 'i1', total: 1000, date: '2026-01-10', items: [] }]
});
const riskA = riskMod.customerRiskOf(riskCustomer, riskData(300), 'ج.م');
eq('٨) المرتجع سدّد يناير والتحصيل الحر نزل على فبراير ⇒ أقدم غير مسددة = فبراير', riskA.oldestUnpaidDate, '2026-02-01');
const riskB = riskMod.customerRiskOf(riskCustomer, riskData(800), 'ج.م');
eq('٩) ولو التحصيل الحر غطّى المتبقي ⇒ مفيش فاتورة غير مسددة خالص', riskB.oldestUnpaidDate, null);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
