/**
 * AGP-158 (مقاس المشرف ١١:٣١): توكن جهاز المزامنة كان بلا انتهاء.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();

const store = require(path.join(ROOT, 'electron', 'sync', 'syncStore.cjs'));
const { SqliteCompat } = await import(path.join(ROOT, 'tests/helpers/db-harness.mjs'));
const database = new SqliteCompat(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agp158-')), 'sync.db'));
store.ensureSyncSchema(database);

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? 'OK' : 'FAIL'} ${name}${ok ? '' : ' expected ' + JSON.stringify(want) + ' got ' + JSON.stringify(got)}`);
};

const created = store.createPairCode(database);
const code = created && (created.code || created);
const paired = store.pairDevice(database, { code, label: 'mobile', ip: '10.0.0.5' });
assert.ok(paired && paired.ok, 'pair failed: ' + JSON.stringify(paired));

const ok1 = store.authenticate(database, paired.token, '10.0.0.5');
eq('1) fresh token accepted', ok1.ok, true);

let row = null;
try { row = database.prepare('SELECT token_expires_at FROM sync_devices WHERE id = ?').get(paired.deviceId); } catch { row = null; }
console.log('  token expiry:', row && row.token_expires_at);
eq('2) token has stored expiry', !!row && !!row.token_expires_at, true);

try { database.prepare('UPDATE sync_devices SET token_expires_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', paired.deviceId); } catch { /* مفيش عمود في البناء القديم */ }
const expired = store.authenticate(database, paired.token, '10.0.0.5');
console.log('  after expiry:', JSON.stringify(expired));
eq('3) expired token refused', expired.ok, false);
eq('4) reason named expired_token', expired.reason, 'expired_token');

try { database.prepare('UPDATE sync_devices SET token_expires_at = ? WHERE id = ?').run('2030-01-01T00:00:00.000Z', paired.deviceId); } catch { /* مفيش عمود */ }
const again = store.authenticate(database, paired.token, '10.0.0.5');
let renewed = {};
try { renewed = database.prepare('SELECT token_expires_at FROM sync_devices WHERE id = ?').get(paired.deviceId) || {}; } catch { renewed = {}; }
eq('5) active device accepted and expiry renewed', [again.ok, String(renewed.token_expires_at) !== '2030-01-01T00:00:00.000Z'], [true, true]);

console.log('summary: ' + pass + ' ok / ' + fail + ' fail');
process.exit(fail === 0 ? 0 : 1);
