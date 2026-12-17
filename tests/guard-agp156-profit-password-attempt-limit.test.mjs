/**
 * AGP-156 (مقاس المشرف ١١:٣١): مفيش حد للمحاولات على كلمة سر الأرباح.
 *
 * العيب: ١٠ محاولات خاطئة ورا بعض على `db.verifyProfitPassword` كلها اترفضت فوراً بلا قفل
 * ولا تأخير، والرد مفيهوش أي حقل عدّاد/قفل — أي حد واقف على الشاشة يجرّب بلا حد.
 *
 * الحارس بيمشي على دالة القاعدة نفسها (نفس اللي `ipcMain` بينادي عليها).
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const { loadArchiveModule } = await import(path.join(ROOT, 'tests/helpers/db-harness.mjs'));
const { db } = loadArchiveModule({ tag: 'agp156' });
db.initDatabase();
db.setProfitPassword('', 'Test12345');

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const attempts = [];
for (let i = 0; i < 10; i++) attempts.push(db.verifyProfitPassword('wrong' + i));
console.log('  المحاولات:', JSON.stringify(attempts.map((r) => ({ valid: r.valid, locked: !!r.locked, left: r.attemptsLeft }))));

eq('١) أول محاولة خاطئة بترجع عدّاد محاولات متبقية', typeof attempts[0].attemptsLeft, 'number');
eq('٢) العشر محاولات كلها مرفوضة', attempts.every((r) => r.valid === false), true);
eq('٣) المحاولة الخامسة بتقفل', [!!attempts[4].locked, !!attempts[9].locked], [true, true]);
eq('٤) والرد فيه وقت إعادة المحاولة', attempts[9].retryAfterMs > 0, true);
eq('٥) والكلمة الصحيحة أثناء القفل مرفوضة كمان', (() => { const r = db.verifyProfitPassword('Test12345'); return [r.valid, !!r.locked]; })(), [false, true]);
eq('٦) والرسالة بتسمّي القفل', /مقفولة/.test(String(attempts[9].error || '')), true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
