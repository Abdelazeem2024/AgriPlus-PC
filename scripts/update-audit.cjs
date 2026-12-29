'use strict';
// Read-only audit for disposable fixtures. Run with Agri Plus closed.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sumCols = { invoices: ['subtotal', 'discount', 'total'], collections: ['amount'], customer_settlements: ['amount'], returns: ['total', 'total_cost'], payments: ['amount'], expenses: ['amount'], stock_receipts: ['total_value'], representative_returns: ['total_value'], products: ['current_stock'], stock_movements: ['quantity'] };
const hash = (data) => createHash('sha256').update(data).digest('hex');
const ident = (s) => '"' + s.replaceAll('"', '""') + '"';
function snapshot(dbFile, files = []) {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const pragma = db.prepare('PRAGMA integrity_check').get().integrity_check;
    if (pragma !== 'ok') throw new Error('SQLite integrity check failed.');
    const schema = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
    const tables = {};
    for (const row of schema.filter(s => s.type === 'table')) {
      const table = row.name, tableName = ident(table);
      const names = db.prepare(`PRAGMA table_info(${tableName})`).all().map(r => r.name);
      const sums = (sumCols[table] || []).filter(c => names.includes(c)).map(c => `coalesce(sum(${ident(c)}),0) as ${ident(c)}`);
      const metrics = db.prepare(`SELECT count(*) AS rows${sums.length ? ', ' + sums.join(', ') : ''} FROM ${tableName}`).get();
      tables[table] = { ...metrics };
      if (['settings', 'license'].includes(table)) {
        // No raw names, passwords, settings or activation keys are exported.
        tables[table].rowDigest = hash(JSON.stringify(db.prepare(`SELECT * FROM ${tableName} ORDER BY id`).all()));
      }
    }
    return { integrity: 'ok', schemaDigest: hash(JSON.stringify(schema)), tables,
      files: files.map((f) => ({ name: path.basename(f), size: fs.statSync(f).size, sha256: hash(fs.readFileSync(f)) })) };
  } finally { db.close(); }
}
if (require.main === module) {
  const [, , database, ...files] = process.argv;
  if (!database) { console.error('Usage: node scripts/update-audit.cjs <test DB file> [existing fixture files or backups...]'); process.exitCode = 1; }
  else console.log(JSON.stringify(snapshot(database, files), null, 2));
}
module.exports = { snapshot };
