/**
 * M-58 — ملف قفل واحد. `package-lock.json` هو المعتمد (`npm ci` بيمشي منه)؛ `bun.lock` اتشال
 * عشان المالك ما يتلخبطش بين اتنين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('package-lock.json موجود (المعتمد)', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'package-lock.json')), 'package-lock.json مش موجود');
});

test('bun.lock / bun.lockb مش موجودين', () => {
  for (const f of ['bun.lock', 'bun.lockb']) {
    assert.ok(!fs.existsSync(path.join(ROOT, f)), `${f} لسه موجود — ملفا قفل مع بعض`);
  }
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
