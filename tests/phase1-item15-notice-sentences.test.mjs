/**
 * المرحلة 1 — البند 15: جملة عدّ الفواتير التالفة، بالاتفاق الصحيح في كل عدد
 *
 * الاختبار يفحص الجملة كاملة كما تُعرض، لا جزءاً منها: المثنى له فعل وضمير مثنى («تُصلَحا»،
 * «أحدهما»)، و3-10 جمع مؤنث، و11+ مفرد مؤنث. اختبارٌ على مقطع لن يكشف انقلاب المثنى إلى مفرد.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// ملف البناء المؤقت في مجلد النظام المؤقت، لا في الشجرة: تشغيل الاختبار لا يغيّر بصمة الشجرة.
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agri-arabic-')), 'arabicCount.cjs');
fs.mkdirSync(path.dirname(out), { recursive: true });
execFileSync('npx', ['esbuild', 'src/lib/arabicCount.ts', '--bundle', '--format=cjs', '--platform=node', '--outfile=' + out], { stdio: 'pipe' });
const { damagedInvoicesNotice } = await import(out);

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 15: جمل عدّ الفواتير التالفة ===\n');

test('واحدة: مفرد مؤنث في كل الجملة', () => {
  assert.equal(damagedInvoicesNotice(1), 'لا تُقرأ بنود فاتورة واحدة: لا تدخل في حساب الأرباح والتكلفة حتى تُصلَح، بدل أن تُحسب ربحاً كاملاً بلا تكلفة. الفاتورة معلَّمة بعلامة «بنودها لا تُقرأ» في قائمة الفواتير: افتحها، أعد إدخال البنود، واحفظ.');
});

test('اثنتان: المثنى في الفعل والضمير معاً', () => {
  assert.equal(damagedInvoicesNotice(2), 'لا تُقرأ بنود فاتورتين: لا تدخلان في حساب الأرباح والتكلفة حتى تُصلَحا، بدل أن تُحسبا ربحاً كاملاً بلا تكلفة. الفاتورتان معلَّمتان بعلامة «بنودها لا تُقرأ» في قائمة الفواتير: افتحهما، أعد إدخال بنودهما، واحفظ.');
});

test('ثلاث إلى عشر: جمع مؤنث', () => {
  assert.equal(damagedInvoicesNotice(3), 'لا تُقرأ بنود 3 فواتير: لا تدخل في حساب الأرباح والتكلفة حتى تُصلَح، بدل أن تُحسب ربحاً كاملاً بلا تكلفة. الفواتير معلَّمة بعلامة «بنودها لا تُقرأ» في قائمة الفواتير: افتحها، أعد إدخال بنودها، واحفظ.');
});

test('أحد عشر وأكثر: مفرد مؤنث', () => {
  assert.equal(damagedInvoicesNotice(11), 'لا تُقرأ بنود 11 فاتورة: لا تدخل في حساب الأرباح والتكلفة حتى تُصلَح، بدل أن تُحسب ربحاً كاملاً بلا تكلفة. الفواتير معلَّمة بعلامة «بنودها لا تُقرأ» في قائمة الفواتير: افتحها، أعد إدخال بنودها، واحفظ.');
});

test('كل جملة تدل على مكان الإصلاح (القائمة) لا على شاشة فقط', () => {
  for (const n of [1, 2, 3, 11]) assert.match(damagedInvoicesNotice(n), /قائمة الفواتير/);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
