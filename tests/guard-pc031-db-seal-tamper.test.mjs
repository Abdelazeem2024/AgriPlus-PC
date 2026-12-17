/**
 *
 * **القاعدة:** أي تعديل على ملف القاعدة من برّه البرنامج يتكشف بختم SHA-256، والحفظ يتوقف — التعديل الخارجي ما يتدهسش.
 * حارس سلوكي — PC-031/PC-027: تعديل ملف القاعدة بأداة SQLite من برّه البرنامج لازم يتكشف،
 * والحفظ يتوقف. لو الختم اتشال، الحفظ بيدهس التعديل بصمت والحارس بيفشل.
 */
import { mount, seedHistory } from './super/common.mjs';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const m = await mount({ initialData: seedHistory(), tag: 'g031' });
await m.settle(300);
await m.db.saveAllData(m.saved(), { internal: true });
await m.settle(200);
const dbPath = m.db.getDbPath();
const sealPath = dbPath.replace(/[^/]+$/, 'db-seal.json');
const sealWritten = fs.existsSync(sealPath);
const raw = new DatabaseSync(dbPath);
const cust = raw.prepare('SELECT id FROM customers ORDER BY id LIMIT 1').get();
raw.prepare('UPDATE customers SET name = ? WHERE id = ?').run('اسم متلاعب بيه', cust.id);
raw.close();
const payload = JSON.parse(JSON.stringify(m.db.loadAllData()));
const res = m.db.saveAllData(payload, { internal: false });
const fail = [];
{ const __agriCond = (!sealWritten); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش ختم db-seal.json اتكتب بعد الحفظ'); }
{ const __agriCond = (!res || res.success !== false); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الحفظ بعد التعديل الخارجي رجّع success=${res && res.success} — التعديل اتدّهس بصمت`); }
{ const __agriCond = (!(res && /برّه البرنامج/.test(String(res.error || '')))); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الرفض بلا رسالة تقول إن التعديل من برّه البرنامج'); }
if (fail.length) { console.error('FAIL: PC-031 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-031 — الختم اتكتب، وتعديل خارجي على customers أوقف الحفظ برسالته');
process.exit(0);
