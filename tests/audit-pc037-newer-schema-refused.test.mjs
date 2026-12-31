/**
 * PC-037 (قرار ١٤ ديسمبر): قاعدة بمخطط أحدث من البرنامج ⇒ الفتح مرفوض، والعلامة ما تتكتبش.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs');
const dbPath = db.getDbPath();
db.initDatabase();
const D = '2026-12-13';
db.saveAllData({ customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D });
db.closeDb();
// اكتب علامة مخطط أحدث (٦؛ الحالي ٥ منذ extra_json) مباشرة على الملف
const raw = new DatabaseSync(dbPath);
raw.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '6')");
raw.close();
let threw = null, opened = null;
try { opened = db.initDatabase(); } catch (e) { threw = e; }
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
eq('١) الفتح مرفوض', threw != null, true);
eq('٢) الرسالة بتقول «إصدار أحدث»', /أحدث/.test(String(threw && threw.message || '')), true);
try { db.closeDb(); } catch { /* ignore */ }
const after = new DatabaseSync(dbPath);
const marker = String(after.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value || '');
after.close();
eq('٣) العلامة فضلت ٦ (ما اتكتبتش)', marker, '6');
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
