// خطر «شاشة قفل على عميل دافع»: صف نوعه القديم 'full' بكود متحقق ⇒ الشاشة تفتح (state=valid).
// و'full' بلا تحقق ⇒ مش سارية (المحرّك والواجهة بنفس الحكم، مش حكمين).
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `lic-full-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export { isLicenseValid, getTrialDaysLeft } from ${JSON.stringify(path.join(ROOT, 'src/db/storage.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react'] });
const mod = await import(out);

// نضبط الذاكرة المخبأة عبر localStorage المحلي (loadData بيقرا منه في وضع غير إلكترون).
const now = new Date().toISOString();
const mk = (license) => JSON.stringify({
  customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' },
  license, auditLogs: [], trialStart: now
});
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.window = { localStorage: globalThis.localStorage };

let loadNo = 0;
async function withLicense(license) {
  store.set('agri-plus-data', mk(license));
  // الوحدة بتخزّن الذاكرة المخبأة، فكل حالة بتاخد نسخة وحدة جديدة (كاش-باستينج بالـURL).
  loadNo += 1;
  return import(out + '?case=' + loadNo);
}
const valid = await withLicense({ activated: true, type: 'full', state: 'valid', machineId: 'M', licenseCode: 'AGRI2.X' });
assert.equal(valid.isLicenseValid(), true, 'صف full بكود متحقق ⇒ الشاشة بتقفل على عميل دافع');
assert.equal(valid.getTrialDaysLeft(), 999, 'صف full متحقق ما اتعاملش كدائم في الأيام');

const unknown = await withLicense({ activated: true, type: 'full', state: 'unknown', machineId: 'M' });
assert.equal(unknown.isLicenseValid(), false, 'صف full بلا تحقق عدّى كساري');
assert.equal(unknown.getTrialDaysLeft(), 0, 'صف full بلا تحقق ما رجعش صفر');

try { fs.unlinkSync(out); } catch { /* ignore */ }
console.log('\nالنتيجة: نجح (4 فحوص)');
process.exit(0);
