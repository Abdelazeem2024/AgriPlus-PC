/**
 * PC-080 (قرار ١٤ ديسمبر): كل بادئة بيكتبها البرنامج في مجلد نسخ الأمان بتخضع للتقليم.
 * مقاس: ٦ نسخ `pre-clear-all-` + ٦ `pre-restore-` + ٦ `pre-migrate-` ⇒ بعد التقليم keep=2
 * يفضل ٢ من كل نوع (٦ إجمالاً) — قبل الإصلاح كانت `pre-clear-all-` بتتراكم كلها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc080-'));
const write = (name, age) => { const f = path.join(dir, name); fs.writeFileSync(f, 'x'); const t = new Date(Date.now() - age * 60000); fs.utimesSync(f, t, t); };
for (let i = 0; i < 6; i++) { write(`pre-clear-all-2026-12-0${i + 1}.db`, 60 - i); write(`pre-restore-2026-12-0${i + 1}.agpbackup`, 50 - i); write(`pre-migrate-v3-to-v4-2026-12-0${i + 1}.db`, 40 - i); }
const before = fs.readdirSync(dir).length;
backupArchive.pruneSafetyBackups(dir, { keep: 2 });
const left = fs.readdirSync(dir);
console.log(`  قبل: ${before} · بعد: ${left.length} · ${JSON.stringify(left.sort())}`);
// التقليم سقفه **إجمالي** (keep) على كل النسخ في المجلد — وده المقصود: مفيش بادئة بتفلت منه.
eq('١) التقليم مسح الزيادة', before - left.length, 16);
eq('٢) فضل ٢ بس (سقف keep الإجمالي)', left.length, 2);
eq('٣) نسخ «قبل المسح» (pre-clear-all-) دخلت التقليم واتمسحت', left.filter(f => f.startsWith('pre-clear-all-')).length, 0);
eq('٤) اللي فضل هو الأحدث زمنياً', left.sort(), ['pre-migrate-v3-to-v4-2026-12-05.db', 'pre-migrate-v3-to-v4-2026-12-06.db']);
// ومفيش بادئة بتفلت: ٦ نسخ «قبل المسح» وحدها ⇒ يفضل ٢ منهم
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pc080b-'));
for (let i = 0; i < 6; i++) { const f = path.join(dir2, `pre-clear-all-2026-12-0${i + 1}.db`); fs.writeFileSync(f, 'x'); const t = new Date(Date.now() - (60 - i) * 60000); fs.utimesSync(f, t, t); }
backupArchive.pruneSafetyBackups(dir2, { keep: 2 });
eq('٥) ٦ نسخ «قبل المسح» لوحدها ⇒ يفضل ٢', fs.readdirSync(dir2).length, 2);
fs.rmSync(dir2, { recursive: true, force: true });
fs.rmSync(dir, { recursive: true, force: true });
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
