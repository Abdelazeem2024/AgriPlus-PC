/**
 * حارس دائم: لا جدول في REPLACEABLE_TABLES يُحمَّل بحد أقصى (LIMIT).
 *
 * الحفظ العادي يستبدل محتوى الجداول القابلة للاستبدال بما وصل من الواجهة. فإذا حُمِّل أحدها
 * بحد أقصى، صار كل حفظ عادي يحذف ما بعد الحد — وهو نفسه عيب A1 باسم آخر. القيد اليوم محفوظ
 * لأن الجدولين المحدودين (stock_movements, audit_logs) مستثنيان من الاستبدال، وهذا الاختبار
 * يجعل كسر القيد يفشل هنا بدل أن يفشل في محل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.join(process.cwd(), 'electron', 'db.cjs'), 'utf8');

const block = src.match(/const REPLACEABLE_TABLES = \[([\s\S]*?)\];/);
assert.ok(block, 'REPLACEABLE_TABLES غير موجودة في db.cjs');
const replaceable = block[1].split(',').map((s) => s.trim().replace(/['"\s]/g, '')).filter(Boolean);
const snake = (t) => t.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== حارس: لا LIMIT على جدول قابل للاستبدال ===\n');
console.log('  الجداول القابلة للاستبدال: ' + replaceable.join(', '));

// جسم loadAllData وحده: الاستعلامات المرقّمة (LIMIT ? OFFSET ?) للعرض ليست تحميلاً كاملاً،
// والخطر هو أن يُحمَّل جدول قابل للاستبدال بحد أقصى ثم يستبدله الحفظ العادي بما حمله.
const start = src.indexOf('function loadAllDataInner');
assert.ok(start > -1, 'loadAllData غير موجودة في db.cjs');
const after = src.indexOf('\nfunction ', start + 10);
const loadBody = src.slice(start, after === -1 ? src.length : after);

function limitedTables(body) {
  // كل استعلام على حدة: التقسيم عند prepare( حتى لا يمتد بحث LIMIT إلى استعلام تالٍ.
  const found = [];
  for (const chunk of body.split('.prepare(')) {
    if (!/\bLIMIT\b/.test(chunk)) continue;
    for (const m of chunk.matchAll(/FROM\s+([a-z_]+)/g)) found.push(m[1]);
  }
  return [...new Set(found)];
}

test('كل جدول يُحمَّل في loadAllData بحد أقصى مستثنى من الاستبدال', () => {
  const limited = limitedTables(loadBody);
  const offenders = limited.filter((t) => replaceable.includes(t) || replaceable.includes(t.replace(/_([a-z])/g, (x, c) => c.toUpperCase())));
  assert.deepEqual(offenders, [], 'جداول قابلة للاستبدال تُحمَّل بحد أقصى في loadAllData: ' + offenders.join(', '));
});

test('التحميل المحدود اليوم مقتصر على الجدولين المستثنيين (stock_movements, audit_logs)', () => {
  const limited = limitedTables(loadBody);
  assert.ok(limited.includes('stock_movements'), 'تغيّر شكل التحميل: stock_movements لم يعد محدوداً — راجع الحارس');
  for (const t of limited) {
    const camel = t.replace(/_([a-z])/g, (x, c) => c.toUpperCase());
    assert.ok(!replaceable.includes(camel), 'جدول محدود وقابل للاستبدال: ' + t);
  }
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
