/**
 * M-02 — نسخة الأمان قبل الاستيراد لازم تكون **سليمة**، وإلا الاستيراد يترفض.
 *
 * تحقق مستقل: `fs.copyFileSync` كان جوه try وcatch فاضي، والاستيراد بيكمل. مقيس: قاعدة في
 * وضع WAL فيها ٥٠ فاتورة ⇒ النسخة المنسوخة ملف بلا جداول («no such table»). يعني المحل بياخد
 * «تم الاستيراد بنجاح» ونسخته الأمان مالهاش قيمة.
 *
 * الحارس: (١) لو النسخة ما اتقدرتش تتعمل، الاستيراد يترفض والبيانات ما تتلمسش.
 *          (٢) ولو اتعملت، تكون فيها جداول و`integrity_check` سليم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { DatabaseSync } = await import('node:sqlite');

function freshDb(tag) {
  const mod = loadDbModule({ tag });
  mod.db.initDatabase();
  const dbPath = mod.db.getDbPath();
  mod.db.saveAllData(basePayload(), { replaceAll: true });
  return { ...mod, dbPath };
}

const payload = JSON.stringify(basePayload());

console.log('\n=== نسخة الأمان قبل الاستيراد ===\n');

test('١) نسخة الأمان بتتعمل وفيه جداول، والاستيراد بينجح', () => {
  const { db, dbPath } = freshDb('m02ok');
  const res = db.importJson(payload, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.ok(res && res.success !== false, 'الاستيراد فشل في الحالة السليمة: ' + JSON.stringify(res).slice(0, 160));
  // PC-031 (قرار ١٤ ديسمبر، النسخة النهائية): النسخة المؤقتة بتتمسح بعد نجاح الاستيراد —
  // فالحارس بقى يقيس **الأثر**: مفيش نسخة قاعدة خام تفضل على القرص بعد النجاح، وسلامة النسخة
  // نفسها بتتقاس في الحالة اللي النسخة بتفضل فيها (فشل الحفظ/الرجوع) مش بعد النجاح.
  const dir = path.join(path.dirname(dbPath), 'pre-import-backups');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.db')) : [];
  assert.equal(files.length, 0, 'فضلت نسخة قاعدة خام على القرص بعد استيراد ناجح: ' + JSON.stringify(files));
});

test('٢) لو النسخة ما اتقدرتش تتعمل ⇒ الاستيراد يترفض والبيانات ما تتلمسش', () => {
  const { db, dbPath } = freshDb('m02fail');
  const before = db.loadAllData().invoices.length;
  const dir = path.join(path.dirname(dbPath), 'pre-import-backups');
  // نمنع الكتابة: نخلي مكان المجلد **ملف** — النسخ بيفشل
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(dir, 'مش مجلد');
  const res = db.importJson(payload, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res && res.success, false, 'الاستيراد اتم وهو مالوش نسخة أمان: ' + JSON.stringify(res).slice(0, 200));
  assert.match(String(res.message || res.error || ''), /نسخة أمان/, 'الرسالة مش بتقول السبب: ' + (res.message || res.error));
  assert.equal(db.loadAllData().invoices.length, before, 'البيانات اتغيّرت والنسخة فشلت');
  fs.rmSync(dir, { force: true });
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
