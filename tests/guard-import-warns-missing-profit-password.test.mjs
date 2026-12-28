/**
 * تنبيه كلمة سر الأرباح بعد استيراد JSON (قرار المشرف ١٥ ديسمبر).
 *
 * القاعدة: **التصدير العادي بلا أسرار** — لا كلمة سر ولا هاش. فالملف المستورد بيوصل بلا كلمة سر،
 * والمحل لازم يعرف إنه لازم يعيّن واحدة، مش يفتكر إن كلمة السر اتلغت أو إن حد دخل على الأرباح.
 *
 * القياس هنا على دالة الاستيراد نفسها اللي الشاشة بتناديها (`importFromJSONAsync`)، بواجهة
 * إلكترون مستعارة — يعني الرسالة اللي المحل بيشوفها فعلاً، مش نص في الكود.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');

const out = path.join(ROOT, 'node_modules', '.tmp', `import-notice-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { importFromJSONAsync } from ${JSON.stringify(path.join(ROOT, 'src/db/storage.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});

let lastImport = null;
const importedData = { settings: {} };
globalThis.window = {
  electronAPI: {
    dbImportJson: async (json) => {
      lastImport = JSON.parse(json);
      return { success: true, summary: { ok: true }, warnings: [] };
    },
    dbLoad: async () => ({ success: true, data: importedData })
  },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
};

const { importFromJSONAsync } = await import(out);

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const payload = () => ({
  customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  trialStart: new Date().toISOString()
});

await test('١) ملف بلا كلمة سر ⇒ تنبيه صريح يسمّي الإجراء', async () => {
  importedData.settings = {};
  const res = await importFromJSONAsync(JSON.stringify(payload()));
  assert.equal(res.success, true, 'الاستيراد فشل: ' + res.message);
  const notice = (res.warnings || []).find((w) => String(w).includes('كلمة سر'));
  assert.ok(notice, 'مفيش تنبيه بكلمة السر — التحذيرات: ' + JSON.stringify(res.warnings));
  assert.match(String(notice), /عيّن كلمة سر جديدة/, 'التنبيه مش بيقول يعمل إيه: ' + notice);
});

await test('٢) وملف فيه كلمة سر ⇒ مفيش تنبيه كاذب', async () => {
  importedData.settings = { hasProfitPassword: true };
  const res = await importFromJSONAsync(JSON.stringify(payload()));
  assert.equal(res.success, true);
  assert.equal((res.warnings || []).some((w) => String(w).includes('كلمة سر أرباح')), false, 'تنبيه كاذب مع إن كلمة السر موجودة');
});

await test('٣) الكامل يحمل الهاش والمنقّح وحده ما بيبعتش الهاش (سبب التنبيه)', async () => {
  const { db } = await import('./helpers/db-harness.mjs').then((m) => m.loadDbModule({ tag: 'notice-export' }));
  db.setProfitPassword('', 'shop-pass-2026');
  const full = db.exportJson();
  assert.equal(full.includes('scrypt:'), true, 'الكامل بلا تجزئة كلمة السر');
  const exported = db.exportJson({ mode: 'sanitized' });
  assert.equal(exported.includes('scrypt:'), false, 'المنقّح فيه تجزئة كلمة السر');
  assert.equal(String(JSON.parse(exported).settings.settingsPasswordHash || ''), '', 'المنقّح فيه حقل الهاش');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed > 0 ? 1 : 0);
