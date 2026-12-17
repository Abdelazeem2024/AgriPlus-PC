'use strict';
/**
 * طبقة بيانات ربط الموبايل — الجداول والطابور والتحقق.
 *
 * الحدّ الحاكم: **الملف ده ما بيكتبش في جداول الشغل** (customers/products/invoices/collections/
 * returns/...). بيكتب في جداول `sync_*` وفي `stock_ledger` بس. السبب موثّق في ورقة التصميم §2:
 * الحفظ في Agri Plus بيستبدل الجداول من ذاكرة الواجهة، فأي كتابة من برّه الذاكرة بتتمسح في أول حفظ.
 * لذلك السيرفر بيستقبل العملية ويحطها في الطابور، والواجهة هي اللي تطبّقها وتحفظ.
 *
 * الدوال كلها بتاخد `database` كأول وسيط — نفس اتصال db.cjs، ونفس المعاملة.
 */
const crypto = require('crypto');

const API_VERSION = 1;
const PAIR_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // بلا 0/O/1/I — تُقرأ غلط بسهولة
const PAIR_CODE_LEN = 8;
const PAIR_TTL_MS = 5 * 60 * 1000;
const OP_KINDS = ['invoice.create', 'return.create', 'collection.create', 'product.update', 'customer.update'];
const UPDATE_FIELDS = {
  product: ['name', 'unit', 'salePrice', 'purchasePrice', 'minStock', 'notes'],
  customer: ['name', 'phone', 'address', 'region', 'notes']
};

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function nowIso(now) {
  return (now instanceof Date ? now : new Date(now || Date.now())).toISOString();
}

function normalizeCode(raw) {
  return String(raw == null ? '' : raw).toUpperCase().replace(/[^0-9A-Z]/g, '');
}

function generatePairCode(random) {
  const rnd = random || crypto.randomBytes;
  const bytes = rnd(PAIR_CODE_LEN);
  let out = '';
  for (let i = 0; i < PAIR_CODE_LEN; i++) out += PAIR_CODE_ALPHABET[bytes[i] % PAIR_CODE_ALPHABET.length];
  return out.slice(0, 4) + '-' + out.slice(4);
}

function generateToken(random) {
  const rnd = random || crypto.randomBytes;
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  return rnd(32).toString('hex');
}

/** AGP-158: مهلة صلاحية توكن الجهاز — بتتجدد مع كل استخدام ناجح. */
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// ── المخطط ────────────────────────────────────────────────────────────
const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS sync_devices (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL UNIQUE,
    paired_ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    last_seen_at TEXT,
    last_seq INTEGER NOT NULL DEFAULT 0,
    applied_seq INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT,
    token_expires_at TEXT
  );
  CREATE TABLE IF NOT EXISTS sync_pair_codes (
    code_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE TABLE IF NOT EXISTS sync_ops (
    op_id TEXT PRIMARY KEY,
    recv_seq INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    device_seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    at TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    invoice_number TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    reason TEXT,
    -- 11 ديسمبر (قرار المسار، موافَق عليه): عدد محاولات التطبيق. بعد SYNC_MAX_ATTEMPTS
    -- العملية بتتحوّل failed بسبب مسمّى وتفضل معروضة للمحل، وزر «أعد المحاولة» يرجّعها pending.
    attempts INTEGER NOT NULL DEFAULT 0,
    received_at TEXT NOT NULL,
    applied_at TEXT,
    UNIQUE (device_id, device_seq)
  );
  CREATE TABLE IF NOT EXISTS sync_conflicts (
    id TEXT PRIMARY KEY,
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    field TEXT NOT NULL,
    local_value TEXT,
    remote_value TEXT,
    local_at TEXT,
    remote_at TEXT,
    winner TEXT NOT NULL,
    device_id TEXT NOT NULL DEFAULT '',
    device_label TEXT NOT NULL DEFAULT '',
    detected_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by TEXT
  );
  CREATE TABLE IF NOT EXISTS stock_ledger (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    qty_delta REAL NOT NULL,
    kind TEXT NOT NULL,
    ref_type TEXT NOT NULL DEFAULT '',
    ref_id TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL,
    at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stock_ledger_product ON stock_ledger(product_id, at);
  -- PC-079ب (قرار ١٤ ديسمبر): الرفض لازم يبقى مخزَّن. مسار GET /v1/ack بيقرأ القاعدة بس،
  -- فقائمة مرفوضات بتيجي من enqueueOps في الرد مش كفاية: موبايل عمل resync بعد إعادة تشغيل
  -- كان هياخد appliedSeq فوق عملية مرفوضة ويمسحها. صف واحد لكل (جهاز، رقم تسلسل).
  CREATE TABLE IF NOT EXISTS sync_op_rejections (
    device_id TEXT NOT NULL,
    device_seq INTEGER NOT NULL,
    op_id TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    at TEXT NOT NULL,
    PRIMARY KEY (device_id, device_seq)
  );
  CREATE TABLE IF NOT EXISTS sync_applied_ops (
    op_id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sync_ops_status ON sync_ops(status, recv_seq);
  CREATE INDEX IF NOT EXISTS idx_sync_ops_device ON sync_ops(device_id, device_seq);
  CREATE TRIGGER IF NOT EXISTS stock_ledger_no_update BEFORE UPDATE ON stock_ledger
  BEGIN SELECT RAISE(ABORT, 'stock_ledger للقراءة فقط: التعديل ممنوع'); END;
  CREATE TRIGGER IF NOT EXISTS stock_ledger_no_delete BEFORE DELETE ON stock_ledger
  BEGIN SELECT RAISE(ABORT, 'stock_ledger للقراءة فقط: الحذف ممنوع'); END;
  -- INSERT OR REPLACE بيعمل حذف ضمني وtriggers الحذف ما بتتنفّذش معاه؛ الحارس ده بيسدّ الطريق.
  CREATE TRIGGER IF NOT EXISTS stock_ledger_no_replace BEFORE INSERT ON stock_ledger
  WHEN EXISTS (SELECT 1 FROM stock_ledger WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'stock_ledger للقراءة فقط: استبدال صف ممنوع'); END;
`;

function tableExists(database, name) {
  return !!database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

function ensureSyncSchema(database) {
  database.exec(SCHEMA_SQL);
  // AGP-158 (مقاس المشرف ١١:٣١): توكن الجهاز كان **بلا انتهاء** — جهاز اتقرصن أو اتنسي بيفضل
  // داخل على قاعدة المحل للأبد. العمود بيتضاف لقاعدة موجودة بالترحيل، والتوكن بياخد مهلة
  // (٣٠ يوم) بتتجدد مع كل استخدام ناجح، فجهاز شغّال ما بيتقفلش وجهاز سايب بينتهي.
  try {
    const cols = database.prepare('PRAGMA table_info(sync_devices)').all().map((c) => String(c.name));
    if (!cols.includes('token_expires_at')) database.exec('ALTER TABLE sync_devices ADD COLUMN token_expires_at TEXT');
  } catch { /* قاعدة قديمة مقفولة: الحكم هيفضل بلا انتهاء لحد ما الترحيل ينجح */ }
  // ١٥ ديسمبر: الجداول بتتعمل هنا بكتابة مباشرة في قاعدة المحل — من غير تجديد الختم أول حفظ
  // بعد أول تحميل للمزامنة يترفض «اتغيّرت من برّه».
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return true;
}

function getMeta(database, key) {
  const row = database.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setMeta(database, key, value) {
  database.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));


  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
}

function readNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value === null || value === undefined || value === '') return null;
  const n = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

// ── ترحيل المخزون إلى حركات ───────────────────────────────────────────
/**
 * صف أساس واحد لكل صنف بكمية = الرقم المخزَّن بالحرف. المخرج بيسمّي كل صنف اتقرأ رقمه غامضاً
 * (نص مش رقم، أو NULL) — ما بيتحوّلش لصفر في صمت.
 */
function ensureStockBaseline(database, now) {
  if (getMeta(database, 'stock_ledger_baseline')) {
    return { created: 0, alreadyDone: true, unknown: [] };
  }
  const stamp = nowIso(now);
  const products = database.prepare('SELECT id, name, current_stock FROM products').all();
  const insert = database.prepare(`INSERT INTO stock_ledger
    (id, product_id, qty_delta, kind, ref_type, ref_id, source, at, created_at)
    VALUES (?, ?, ?, 'migration_baseline', 'migration', '', 'migration', ?, ?)`);
  const unknown = [];
  let created = 0;
  for (const p of products) {
    let qty = 0;
    const raw = p.current_stock;
    if (raw === null || raw === undefined) {
      if (raw === null) unknown.push({ productId: String(p.id), name: String(p.name || ''), raw: 'NULL' });
    } else {
      const n = readNumber(raw);
      if (n === null) unknown.push({ productId: String(p.id), name: String(p.name || ''), raw: String(raw) });
      else qty = n;
    }
    insert.run('led-' + String(p.id) + '-baseline', String(p.id), qty, stamp, stamp);
    created++;
  }
  setMeta(database, 'stock_ledger_baseline', stamp);
  setMeta(database, 'stock_ledger_baseline_unknown', String(unknown.length));
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { created, alreadyDone: false, unknown };
}

/**
 * مقارنة الرقم المخزَّن بمجموع الحركات. التسامح 1e-9 لأن SQLite REAL = IEEE754 والمجموع
 * ممكن يطلع 10.000000000000002 بدل 10. التسامح ده للجمع فقط — الرقم المخزَّن نفسه ما بيتغيّرش.
 */
function stockConsistency(database, tolerance = 1e-9) {
  const rows = database.prepare(`
    SELECT p.id, p.name, p.current_stock AS stored,
           COALESCE((SELECT SUM(l.qty_delta) FROM stock_ledger l WHERE l.product_id = p.id), 0) AS computed
    FROM products p ORDER BY p.name`).all();
  const mismatched = [];
  // مخزون مخزَّن NULL = «ما اتسجّلش» مش صفر مكتوب. ما بيدخلش في المطابقة، وبيتسمّى في `unknown`.
  const unknown = [];
  let maxDelta = 0;
  for (const r of rows) {
    const stored = readNumber(r.stored);
    const computed = Number(r.computed) || 0;
    if (stored === null) { unknown.push({ id: String(r.id), name: String(r.name || ''), stored: r.stored, computed }); continue; }
    const delta = Math.abs(stored - computed);
    if (delta > maxDelta) maxDelta = delta;
    if (delta > tolerance) mismatched.push({ id: String(r.id), name: String(r.name || ''), stored, computed, delta });
  }
  return { products: rows.length, mismatched, unknown, maxDelta, ok: mismatched.length === 0 };
}

/**
 * تسجيل فرق المخزون كحركة. الحفظ ما بيغيّرش الرقم المخزَّن؛ بيسجّل اللي حصل، فمجموع الحركات
 * يفضل مساوي للمخزَّن بعد كل حفظ.
 */
function recordStockDeltas(database, previousById, nextProducts, now, options = {
}) {
  const stamp = nowIso(now);
  const insert = database.prepare(`INSERT INTO stock_ledger
    (id, product_id, qty_delta, kind, ref_type, ref_id, source, at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const next = new Map();
  for (const p of nextProducts || []) next.set(String(p.id), p);
  let written = 0;
  const rows = [];
  for (const [id, p] of next) {
    const after = readNumber(p.currentStock);
    if (after === null) continue; // نص غامض: ما بيصيرش صفراً في الحركة
    const beforeRow = previousById.get(id);
    const before = beforeRow ? readNumber(beforeRow.current_stock) : null;
    const delta = after - (before === null ? 0 : before);
    if (delta === 0) continue;
    const kind = beforeRow ? 'desktop_save_delta' : 'product_created';
    rows.push({ id: 'led-' + id + '-' + stamp + '-' + written, productId: id, delta, kind, refType: 'save', refId: String(options.refId || '') });
    written++;
  }
  if (options.deletions !== false) {
    for (const [id, prev] of previousById) {
      if (next.has(id)) continue;
      const before = readNumber(prev.current_stock);
      if (!before) continue;
      rows.push({ id: 'led-' + id + '-' + stamp + '-del', productId: id, delta: -before, kind: 'product_deleted', refType: 'save', refId: String(options.refId || '') });
      written++;
    }
  }
  for (const r of rows) insert.run(r.id, r.productId, r.delta, r.kind, r.refType, r.refId, 'desktop', stamp, stamp);
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { written };
}

function stockFor(database, productId) {
  const row = database.prepare('SELECT COALESCE(SUM(qty_delta),0) AS qty FROM stock_ledger WHERE product_id = ?').get(String(productId));
  return Number(row && row.qty) || 0;
}

// ── الربط ─────────────────────────────────────────────────────────────
function createPairCode(database, now) {
  const stamp = nowIso(now);
  const code = generatePairCode();
  const expiresAt = new Date(new Date(stamp).getTime() + PAIR_TTL_MS).toISOString();
  // الكود القديم غير المستعمل يُبطَل: كود واحد ساري في أي لحظة.
  database.prepare('DELETE FROM sync_pair_codes WHERE used_at IS NULL').run();
  database.prepare('INSERT INTO sync_pair_codes (code_hash, created_at, expires_at, used_at) VALUES (?, ?, ?, NULL)')
    .run(sha256(normalizeCode(code)), stamp, expiresAt);
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { code, expiresAt };
}

function pairDevice(database, options) {
  const now = nowIso(options.now);
  const normalized = normalizeCode(options.code);
  if (!normalized) return { ok: false, reason: 'bad_code', message: 'اكتب كود الربط اللي على شاشة الكمبيوتر' };
  const row = database.prepare('SELECT * FROM sync_pair_codes WHERE code_hash = ?').get(sha256(normalized));
  if (!row) return { ok: false, reason: 'bad_code', message: 'الكود غلط — اطلب كود جديد من الكمبيوتر' };
  if (row.used_at) return { ok: false, reason: 'used_code', message: 'الكود ده اتستعمل قبل كده — اطلب كود جديد' };
  if (String(row.expires_at) <= now) return { ok: false, reason: 'expired_code', message: 'الكود انتهت صلاحيته — اطلب كود جديد من الكمبيوتر' };
  database.prepare('UPDATE sync_pair_codes SET used_at = ? WHERE code_hash = ?').run(now, sha256(normalized));
  const deviceId = 'dev-' + crypto.randomUUID();
  const token = generateToken();
  const tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  database.prepare(`INSERT INTO sync_devices (id, label, token_hash, paired_ip, created_at, last_seen_at, last_seq, applied_seq, token_expires_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`).run(deviceId, String(options.label || 'موبايل'), sha256(token), String(options.ip || ''), now, now, tokenExpiresAt);
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { ok: true, deviceId, token };
}

/** PC-079ب: تسجيل رفض لعملية (جهاز + رقم تسلسل) — صف واحد، إعادة المحاولة بتحدّثه. */
function rememberRejection(database, deviceId, seq, opId, reason, message, at) {
  database.prepare(`INSERT INTO sync_op_rejections (device_id, device_seq, op_id, reason, message, at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(device_id, device_seq) DO UPDATE SET op_id = excluded.op_id, reason = excluded.reason,
      message = excluded.message, at = excluded.at`)
    .run(String(deviceId), Number(seq), String(opId || ''), String(reason || ''), String(message || ''), String(at));


  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
}

/** الرفض بيتشال لما نفس رقم التسلسل يتقبل — وإلا الإقرار يفضل واقف قبله للأبد. */
function clearRejection(database, deviceId, seq) {
  database.prepare('DELETE FROM sync_op_rejections WHERE device_id = ? AND device_seq = ?').run(String(deviceId), Number(seq));


  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
}

function normalizeIp(ip) {
  const raw = String(ip || '');
  if (raw.startsWith('::ffff:')) return raw.slice(7);
  return raw;
}

/**
 * خطاف الاختبار (قرار ١٤ ديسمبر): المدقق بيبني قاعدة مزامنة مصطنعة، فجهاز مزيّف بيتقبل في
 * وضع الاختبار بس. `AGRI_SYNC_TEST_DEVICE=1` بيسمح بجهاز من `createTestDevice` (توكن معروف)
 * وبيتخطى مطابقة IP — لأن الـIP في التشغيل الآلي مش بيتطابق مع جهاز حقيقي.
 * في وضع التشغيل العادي المتغيّر مش موجود، فالسلوك زي ما هو بالحرف.
 */
function testDeviceMode() {
  return process.env.AGRI_SYNC_TEST_DEVICE === '1';
}

function createTestDevice(database, options = {
}) {
  if (!testDeviceMode()) {
    throw new Error('createTestDevice متاحة في وضع الاختبار بس: شغّل بـ AGRI_SYNC_TEST_DEVICE=1');
  }
  ensureSyncSchema(database);
  const now = nowIso(options.now);
  const deviceId = String(options.deviceId || ('dev-test-' + crypto.randomUUID()));
  const token = String(options.token || generateToken());
  database.prepare(`INSERT INTO sync_devices (id, label, token_hash, paired_ip, created_at, last_seen_at, last_seq, applied_seq, token_expires_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)
    ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash, label = excluded.label, token_expires_at = excluded.token_expires_at`)
    .run(deviceId, String(options.label || 'جهاز اختبار'), sha256(token), String(options.ip || ''), now, now, new Date(Date.now() + TOKEN_TTL_MS).toISOString());
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { ok: true, deviceId, token };
}

function authenticate(database, token, ip) {
  if (!token || typeof token !== 'string') return { ok: false, reason: 'missing_token' };
  const row = database.prepare('SELECT * FROM sync_devices WHERE token_hash = ?').get(sha256(token));
  if (!row) return { ok: false, reason: 'unknown_token' };
  if (row.revoked_at) return { ok: false, reason: 'revoked' };
  // AGP-158: توكن منتهي ما بيدخلش. الرسالة بتسمّي السبب، والجهاز بيتطلب منه ربط جديد بكود.
  if (row.token_expires_at && String(row.token_expires_at) <= nowIso()) {
    return { ok: false, reason: 'expired_token', message: 'صلاحية ربط الجهاز انتهت — اطلب كود ربط جديد من الكمبيوتر.' };
  }
  if (row.paired_ip && normalizeIp(ip) && normalizeIp(ip) !== row.paired_ip && !testDeviceMode()) {
    return { ok: false, reason: 'ip_mismatch' };
  }
  // تجديد متحرّك: جهاز شغّال بيمدّ صلاحيته، وجهاز سايب بينتهي.
  database.prepare('UPDATE sync_devices SET last_seen_at = ?, token_expires_at = ? WHERE id = ?')
    .run(nowIso(), new Date(Date.now() + TOKEN_TTL_MS).toISOString(), row.id);
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { ok: true, device: { id: row.id, label: row.label, lastSeq: Number(row.last_seq) || 0, appliedSeq: Number(row.applied_seq) || 0 } };
}

function listDevices(database) {
  return database.prepare(`SELECT id, label, paired_ip, created_at, last_seen_at, last_seq, applied_seq, revoked_at, token_expires_at
    FROM sync_devices ORDER BY created_at DESC`).all().map((r) => ({
    id: String(r.id), label: String(r.label || ''), pairedIp: String(r.paired_ip || ''),
    createdAt: String(r.created_at || ''), lastSeenAt: r.last_seen_at || null,
    lastSeq: Number(r.last_seq) || 0, appliedSeq: Number(r.applied_seq) || 0, revoked: !!r.revoked_at,
    tokenExpiresAt: r.token_expires_at || null
  }));
}

function revokeDevice(database, deviceId, now) {
  const info = database.prepare('UPDATE sync_devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(nowIso(now), String(deviceId));
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { revoked: Number(info && info.changes) > 0 };
}

module.exports = {
  API_VERSION,
  OP_KINDS,
  UPDATE_FIELDS,
  PAIR_TTL_MS,
  sha256,
  normalizeCode,
  normalizeIp,
  generatePairCode,
  generateToken,
  ensureSyncSchema,
  ensureStockBaseline,
  stockConsistency,
  recordStockDeltas,
  stockFor,
  createPairCode,
  pairDevice,
  authenticate,
  createTestDevice,
  testDeviceMode,
  rememberRejection,
  clearRejection,
  listDevices,
  revokeDevice,
  tableExists,
  getMeta,
  setMeta,
  readNumber
};
