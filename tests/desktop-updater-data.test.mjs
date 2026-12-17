import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { basePayload, loadDbModule } from './helpers/db-harness.mjs';
const require = createRequire(import.meta.url);
const { snapshot } = require('../scripts/update-audit.cjs');
if (process.argv[2] === '--seed' || process.argv[2] === '--reopen') {
  const { db } = loadDbModule({ work: process.argv[3], userData: process.argv[3] });
  db.initDatabase();
  if (process.argv[2] === '--seed') {
    const s = db.saveAllData(basePayload());
    assert.equal(s.success, true, JSON.stringify(s));
  }
  const d = db.loadAllData();
  assert.equal(d.invoices.length, 1);
  assert.equal(d.invoices[0].total, 300);
  assert.equal(d.settings.name, 'محل المبيدات');
  db.closeDb();
} else {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'agg-upgrade-fixture-'));
  try {
    const run = (arg) => {
      const r = spawnSync(process.execPath, [new URL(import.meta.url).pathname, arg, p], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
    };
    run('--seed');
    const db = path.join(p, 'data', 'agri-plus.db');
    const keep = path.join(p, 'keep-this.txt');
    const backup = path.join(p, 'backup-fixture.agpbackup');
    fs.writeFileSync(keep, 'persistent user fixture');
    fs.copyFileSync(db, backup);
    const before = snapshot(db, [keep, backup]);
    run('--reopen');
    const after = snapshot(db, [keep, backup]);
    assert.deepEqual(after, before);
    assert.deepEqual(after.tables.invoices, { rows: 1, subtotal: 300, discount: 0, total: 300 });
    assert.deepEqual(after.tables.collections, { rows: 1, amount: 100 });
    console.log(JSON.stringify({ measured: 'synthetic SQLite fixture reopened in new processes; not NSIS install', schemaDigest: before.schemaDigest,
      invoices: before.tables.invoices, collections: before.tables.collections, settingsDigestMatch: true, backupDigestMatch: true }));
  } finally { fs.rmSync(p, { recursive: true, force: true }); }
}
