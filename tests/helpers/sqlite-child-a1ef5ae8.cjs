/**
 * تشغيل خطوة SQLite في عملية منفصلة — لحارس محتاج `node:sqlite` وجنبه كود بيحمّل
 * `better-sqlite3` في نفس العملية.
 *
 * السبب: الاتنين بيسجّلوا امتداد SQLite أصلي (native) في نفس العملية، فتحميل التاني بيرمي
 * `Module did not self-register` (أو انهيار ABI). الفصل بعملية فرعية بيخلي كل حارس يشوف محرّكه
 * وحده، والنتيجة بترجع JSON على stdout.
 *
 * الاستخدام من حارس .mjs:
 *
 *   import { runSqliteChild } from './helpers/sqlite-child.cjs';
 *   const out = runSqliteChild(`
 *     const { DatabaseSync } = require('node:sqlite');
 *     const db = new DatabaseSync(process.env.DB_PATH);
 *     const n = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get().n;
 *     db.close();
 *     return { tables: Number(n) };
 *   `, { env: { DB_PATH: dbPath } });
 *   // out = { tables: 17 }
 *
 * السكربت بيشتغل كـ CommonJS في عملية node جديدة، ومعاه `require` عادي، و`process.env` بياخد
 * اللي تبعته في `env`. أي خطأ في السكربت بيرجع كـ{ error } ومعاه كود الخروج، فالحارس يقدر يقول
 * «مش قادر أقيس» بدل ما يعدّي أخضر كاذب.
 */
'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

/**
 * @param {string} body  جسم دالة: بيستخدم require/process، ويرجّع كائن قابل للتحويل لـJSON.
 * @param {{env?: object, timeoutMs?: number, cwd?: string}} [opts]
 * @returns {{ok: boolean, value?: any, error?: string, stderr?: string, status?: number}}
 */
function runSqliteChild(body, opts = {}) {
  const script = [
    "'use strict';",
    'try {',
    '  const __out = (function () {',
    body,
    '  })();',
    "  process.stdout.write(JSON.stringify({ ok: true, value: __out === undefined ? null : __out }));",
    '} catch (e) {',
    "  process.stdout.write(JSON.stringify({ ok: false, error: String((e && e.message) || e) }));",
    '  process.exitCode = 9;',
    '}'
  ].join('\n');

  const res = spawnSync(process.execPath, ['-e', script], {
    cwd: opts.cwd || path.resolve(__dirname, '..', '..'),
    env: { ...process.env, ...(opts.env || {}) },
    encoding: 'utf8',
    timeout: opts.timeoutMs || 60000,
    maxBuffer: 8 * 1024 * 1024
  });

  const raw = String(res.stdout || '').trim();
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  if (!parsed) {
    return {
      ok: false,
      error: 'العملية الفرعية ما رجعتش JSON' + (res.error ? ' (' + res.error.message + ')' : ''),
      stderr: String(res.stderr || '').slice(0, 2000),
      status: res.status === null ? -1 : res.status
    };
  }
  if (parsed.ok !== true) {
    return { ok: false, error: parsed.error || 'خطأ غير مسمّى', stderr: String(res.stderr || '').slice(0, 2000), status: res.status };
  }
  return { ok: true, value: parsed.value, status: res.status };
}

module.exports = { runSqliteChild };
