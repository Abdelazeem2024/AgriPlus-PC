import assert from 'node:assert/strict';
import fs from 'node:fs';
import { transformSync } from 'esbuild';
const file = fs.readFileSync(new URL('../src/lib/updateFlush.ts', import.meta.url), 'utf8');
const { prepareUpdateFlush } = await import('data:text/javascript;base64,' + Buffer.from(transformSync(file, { loader: 'ts', format: 'esm' }).code).toString('base64'));
let draft = true, writes = 0, locks = [], result;
const lock = (v) => locks.push(v);
const flush = async () => { writes++; return result; };
assert.equal(await prepareUpdateFlush(() => draft, lock, flush), false);
assert.deepEqual(locks, []); assert.equal(writes, 0);
draft = false;
for (const response of [{ success: false }, { success: true }, { success: true, drained: false }]) {
  result = response;
  assert.equal(await prepareUpdateFlush(() => draft, lock, flush), false);
  assert.deepEqual(locks.splice(0), [true, false]);
}
assert.equal(await prepareUpdateFlush(() => draft, lock, async () => { throw new Error('write fault'); }), false);
assert.deepEqual(locks.splice(0), [true, false]);
assert.equal(await prepareUpdateFlush(() => draft, lock, async () => { draft = true; return { success: true, drained: true }; }), false);
assert.deepEqual(locks.splice(0), [true, false]);
draft = false;
result = { success: true, drained: true };
assert.equal(await prepareUpdateFlush(() => draft, lock, flush), true);
assert.deepEqual(locks, [true]);
console.log('PASS: actual renderer flush decision refuses draft, failed write, and undrained queue; input locks only while safe.');
