/**
 * المرحلة 1 — البند 38: تصدير حركة المخزون لا يسقط بصمت إلى القائمة المقطوعة.
 *
 * loadAllData تعيد نافذة 10,000 حركة (سقف متعمّد) بلا مجموع وبلا علامة، ومسار التصدير يبدأ من
 * تلك النافذة ويكمّل بصمت إن فشلت القراءة الكاملة — فيخرج ملف يبدو كاملاً وينقصه آلاف الحركات.
 * الآن: المجموع الحقيقي وعلامة القطع موجودان، والتصدير يرفض الملف الناقص ويقول السبب.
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

console.log('\n=== البند 38: التصدير لا ينقص بصمت ===\n');
const { db } = loadDbModule({ tag: 'm38' });
db.saveAllData(basePayload(), { replaceAll: true });
// 10,200 حركة: فوق سقف النافذة بـ 200
const payload = JSON.parse(JSON.stringify(db.loadAllData()));
delete payload.damagedJsonCells; delete payload.damagedInvoiceIds; delete payload.duplicateNumberIds;
delete payload.stockMovementsTotal; delete payload.stockMovementsTruncated;
const base = payload.stockMovements[0];
for (let i = 0; i < 10199; i++) {
  payload.stockMovements.push({ ...base, id: 'sm-extra-' + i, date: '2026-11-0' + ((i % 9) + 1), notes: 'حركة ' + i });
}
assert.equal(db.saveAllData(payload).success, true);

test('38.1 التحميل يعلن المجموع الحقيقي وعلامة القطع', () => {
  const loaded = db.loadAllData();
  assert.equal(loaded.stockMovements.length, 10000, 'النافذة تغيّرت عن السقف المتعمّد: ' + loaded.stockMovements.length);
  assert.equal(loaded.stockMovementsTotal, 10200, 'المجموع غير معلن: ' + loaded.stockMovementsTotal);
  assert.equal(loaded.stockMovementsTruncated, true, 'علامة القطع غير مضبوطة');
});

test('38.2 القراءة الكاملة تعطي كل الحركات', () => {
  const all = db.queryStockMovementsReadOnly({ exportAll: true });
  assert.equal(Number(all.totalCount), 10200, 'القراءة الكاملة لا تعطي المجموع: ' + all.totalCount);
  assert.equal(all.rows.length, 10200, 'القراءة الكاملة لا تعطي كل الصفوف: ' + all.rows.length);
});

test('38.3 مسار التصدير يرفض الملف الناقص بدل كتابته', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'pages', 'Reports.tsx'), 'utf8');
  assert.match(src, /stockMovementsTruncated/, 'مسار التصدير لا يفحص علامة القطع');
  assert.match(src, /throw new Error\('movements export incomplete'\)/, 'مسار التصدير لا يرفض');
  const excel = src.slice(src.indexOf('const exportMovementsExcel'), src.indexOf('const exportMovementsPdf'));
  assert.match(excel, /catch \{ return; \}/, 'تصدير Excel قد يكتب ملفاً بعد الرفض');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
