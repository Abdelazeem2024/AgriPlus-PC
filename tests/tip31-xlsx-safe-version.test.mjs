// GXQ1A: xlsx 0.18.5 فيه ثغرتان (prototype pollution وReDoS) وبيقرا ملفات المستخدم.
// 0.20.3 هو أول إصدار فيه الإصلاحين — والحارس ده بيمنع الرجوع لـ0.18.x من غير ما حد ياخد باله.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(path.join(ROOT, 'package.json'));

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const spec = String(pkg.dependencies?.xlsx || pkg.devDependencies?.xlsx || '');
assert.ok(spec, 'xlsx مش في dependencies/devDependencies');
assert.ok(!/\^?0\.18\./.test(spec), 'المواصفة لسه بتسمح بـ0.18.x: ' + spec);

const installed = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'xlsx', 'package.json'), 'utf8')).version;
const [maj, min] = installed.split('.').map(Number);
assert.ok(maj > 0 || (maj === 0 && min >= 20), 'الإصدار المثبَّت أقدم من 0.20: ' + installed);

// الملف اللي بيقرا ملفات المستخدم لازم يستخدم نفس الحزمة المثبَّتة.
const opening = fs.readFileSync(path.join(ROOT, 'src/lib/openingInventory.ts'), 'utf8');
assert.match(opening, /import\('xlsx'\)/, 'قارئ ملفات المستخدم مش بيستخدم xlsx');

console.log(`\nالنتيجة: نجح (4 فحوص) — xlsx ${installed} · spec ${spec}`);
