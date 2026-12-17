// محوّل better-sqlite3 ← node:sqlite، بنفس سطح المكتبة المستخدم في الشجرة.
const { DatabaseSync, backup: nodeSqliteBackup } = require('node:sqlite');
class SqliteCompat {
  constructor(file, options = {}) { this._db = new DatabaseSync(file, options.readonly ? { readOnly: true } : {}); this._depth = 0; }
  pragma(sql, options = {}) {
    let rows = [];
    try { rows = this._db.prepare('PRAGMA ' + sql).all(); } catch { return options && options.simple ? undefined : []; }
    if (options && options.simple) { const first = rows && rows[0]; return first ? Object.values(first)[0] : undefined; }
    return rows;
  }
  exec(sql) { return this._db.exec(sql); }
  prepare(sql) { return this._db.prepare(sql); }
  close() { if (this._db) { this._db.close(); this._db = null; } }
  get open() { return !!this._db; }
  transaction(fn) {
    return (...args) => {
      const sp = 'sp_' + (this._depth++);
      this._db.exec('SAVEPOINT ' + sp);
      try { const out = fn(...args); this._db.exec('RELEASE ' + sp); return out; }
      catch (err) { try { this._db.exec('ROLLBACK TO ' + sp); this._db.exec('RELEASE ' + sp); } catch { /* ignore */ } throw err; }
      finally { this._depth--; }
    };
  }
  async backup(destPath) { return nodeSqliteBackup(this._db, destPath); }
}
module.exports = SqliteCompat;
module.exports.default = SqliteCompat;
