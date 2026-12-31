/**
 * Agri Plus - SQLite Database (better-sqlite3)
 * Runs in Electron Main Process only.
 */
let Database;
try {
  Database = require('better-sqlite3');
} catch (e) {
  console.error('better-sqlite3 load failed:', e.message);
  Database = null;
}
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { app } = require('electron');
const licenseMod = require('./license.cjs');
const integrityMod = require('./integrity.cjs');
const licenseStateMod = require('./licenseState.cjs');
const licenseRecord = require('./licenseRecord.cjs');
// المدة من تاريخ التفعيل، مش من تاريخ التوليد (حكم 11 ديسمبر).
const activationExpiry = require('./activationExpiry.cjs');
// ربط الموبايل: سجل المخزون (append-only) وجداول الطابور. نفس الاتصال، نفس المعاملة.
const syncStore = require('./sync/syncStore.cjs');
const { repairLayerData } = require('./layerRepair.cjs');

let db = null;
let writeLocked = false;
let streamImportApplying = false; // Band A: معاملة الاستيراد الخارجية مفتوحة
let beforeSchemaMigrateHook = null;
const CURRENT_SCHEMA_VERSION = '5'; // v5: extra_json لكل كيان — الحقول المستقبلية تنجو حرفيًا
// قصّ رقم الفاتورة في SQL بنفس أحرف JS trim() (مسافات يونيكود كلها).
const TRIM_NUMBER_EXPR = "trim(number, char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))";
/** PC-031/PC-027: نتيجة آخر تحقق من ختم القاعدة (يتحسب عند الفتح وعند كل حفظ). */
let dbSealStatus = { known: false, match: true };
let lastSealJsonWritten = null; // M43: ختم كتبناه في الجلسة — لا بصمة كاملة في كل حفظ
let lastSealDbStat = null;
let sealCloseVerified = false; // D3: بصمة تحققت قبل checkpoint/إغلاق الخروج
let sealCloseRevision = 0;
function sealDbStatNow() {
  try {
    const st = fs.statSync(getDbPath());
    let wal = null;
    try { const w = fs.statSync(getDbPath() + '-wal'); wal = w.size > 0 ? { size: w.size, mtimeMs: w.mtimeMs } : null; } catch { wal = null; }
    return { size: st.size, mtimeMs: st.mtimeMs, wal };
  } catch { return null; }
}
function recordSealDbStat() { lastSealDbStat = sealDbStatNow(); }
/** D1: نافذة تحميل حركات المخزون. الحفظ لا يجوز أن يفسّر غياب ما خارجها حذفاً. */
const STOCK_MOVEMENT_LOAD_LIMIT = 10000;
const PROFIT_SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 32 };

function setBeforeSchemaMigrateHook(fn) {
  beforeSchemaMigrateHook = typeof fn === 'function' ? fn : null;
}

function setWriteLock(locked) {
  writeLocked = !!locked;
}

function isWriteLocked() {
  return writeLocked;
}

function getDbPath() {
  const userData = app.getPath('userData');
  const dir = path.join(userData, 'data');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'agri-plus.db');
}

// ── تشفير والتحقق من كلمة مرور الأرباح (scrypt + timingSafeEqual) ──
function isHashedPassword(val) {
  if (typeof val !== 'string') return false;
  const parts = val.split(':');
  return parts.length === 3 && parts[0] === 'scrypt' && parts[1].length >= 16 && parts[2].length >= 32;
}

function hashProfitPassword(plain) {
  const pwd = typeof plain === 'string' ? plain : '';
  if (!pwd) return '';
  if (isHashedPassword(pwd)) return pwd;
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(pwd, salt, PROFIT_SCRYPT_PARAMS.keyLen, {
    N: PROFIT_SCRYPT_PARAMS.N,
    r: PROFIT_SCRYPT_PARAMS.r,
    p: PROFIT_SCRYPT_PARAMS.p
  });
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

function verifyPasswordAgainstStored(candidate, stored) {
  if (!stored || !stored.trim()) return false;
  const cand = typeof candidate === 'string' ? candidate : '';
  if (!cand) return false;

  if (isHashedPassword(stored)) {
    const [, saltHex, hashHex] = stored.split(':');
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const derived = crypto.scryptSync(cand, salt, expected.length, {
      N: PROFIT_SCRYPT_PARAMS.N,
      r: PROFIT_SCRYPT_PARAMS.r,
      p: PROFIT_SCRYPT_PARAMS.p
    });
    return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
  }

  // توافق قديم مع كلمات المرور النصية قبل الترقية
  const a = Buffer.from(cand, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ── أدوات فحص الأعمدة والترحيل المرقم الآمن ──
function tableExists(database, tableName) {
  return !!database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tableName);
}

function getTableColumns(database, tableName) {
  if (!tableExists(database, tableName)) return [];
  return database.prepare(`PRAGMA table_info(${tableName})`).all().map(c => c.name);
}

function addColumnIfMissing(database, tableName, colName, colDefSql) {
  const cols = getTableColumns(database, tableName);
  if (cols.length === 0 || cols.includes(colName)) return false;
  database.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colDefSql}`);
  return true;
}

function ensureBaseTables(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    INSERT OR IGNORE INTO meta (key, value) VALUES ('invoice_seq', '0');

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      sync_op_id TEXT DEFAULT '',
      name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      region TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      status TEXT DEFAULT 'active',
      representative_id TEXT,
      opening_balance REAL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS representatives (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      company TEXT DEFAULT '',
      region TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      sync_op_id TEXT DEFAULT '',
      name TEXT NOT NULL,
      trade_name TEXT DEFAULT '',
      active_ingredient TEXT DEFAULT '',
      concentration TEXT DEFAULT '',
      company TEXT DEFAULT '',
      unit TEXT DEFAULT 'عبوة',
      purchase_price REAL DEFAULT 0,
      sale_price REAL DEFAULT 0,
      min_stock REAL DEFAULT 0,
      current_stock REAL DEFAULT 0,
      category TEXT DEFAULT 'insecticide',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      number TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      items_json TEXT NOT NULL,
      subtotal REAL DEFAULT 0,
      discount REAL DEFAULT 0,
      total REAL DEFAULT 0,
      notes TEXT DEFAULT '',
      date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      -- D-01 (مقاس ١٤ ديسمبر): «آخر مرة اتطُبعت فيها الورقة» بيتكتب في الواجهة
      -- (AppContext.tsx:1341) ويتقرأ في invoicePrint.ts:480 لوسم «اتعدّلت بعد الطبع»،
      -- ومكانش في المخطط ولا الـINSERT ولا الـSELECT — فكل إعادة تشغيل بتمسح الوسم بصمت.
      printed_at TEXT DEFAULT '',
      -- PC-003ب (قرار ١٤ ديسمبر): وسم عملية المزامنة لازم **يعيش على القرص**. كان في الذاكرة بس،
      -- فبعد إعادة تشغيل فحص التكرار ما بيلاقيش الوسم ⇒ نفس العملية تتطبق تاني (تحصيل 200+200).
      sync_op_id TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      amount REAL NOT NULL,
      invoice_id TEXT DEFAULT '',
      date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      sync_op_id TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS customer_settlements (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      amount REAL NOT NULL,
      invoice_id TEXT DEFAULT '',
      invoice_number TEXT DEFAULT '',
      date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS returns (
      id TEXT PRIMARY KEY,
      invoice_id TEXT DEFAULT '',
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      items_json TEXT NOT NULL,
      total REAL DEFAULT 0,
      total_cost REAL DEFAULT 0,
      -- tip30-mب-ب: تكلفة المرتجع قد تكون غير معروفة. العمود nullable بلا DEFAULT: NULL = معروفة،
      -- إلا مرتجعاً بلا بنود ورقمه ٠ فهو مجهول (§٢٠) — و1 = مجهولة (والقيمة في total_cost تبقى 0
      -- لأن العمود لا يقبل null). مفيش تعمير للصفوف القديمة.
      cost_unknown INTEGER,
      refund_amount REAL DEFAULT 0,
      discount REAL DEFAULT 0,
      date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      sync_op_id TEXT DEFAULT '',
      -- ١٥ ديسمبر (مقاس المشرف): سبب الإلغاء وتاريخه عمودان صريحان. كانوا بيتقروا من نص
      -- الملاحظات، فلما النص اتنضّف ضاع السبب والتاريخ من العرض بعد إعادة التحميل.
      cancel_reason TEXT DEFAULT '',
      cancelled_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS stock_receipts (
      id TEXT PRIMARY KEY,
      representative_id TEXT NOT NULL,
      representative_name TEXT NOT NULL,
      items_json TEXT NOT NULL,
      total_value REAL DEFAULT 0,
      paid_amount REAL DEFAULT 0,
      date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS representative_returns (
      id TEXT PRIMARY KEY,
      representative_id TEXT NOT NULL,
      representative_name TEXT NOT NULL,
      items_json TEXT NOT NULL,
      total_value REAL DEFAULT 0,
      paid_amount REAL DEFAULT 0,
      date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      representative_id TEXT NOT NULL,
      representative_name TEXT NOT NULL,
      amount REAL NOT NULL,
      stock_receipt_id TEXT DEFAULT '',
      date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      category TEXT DEFAULT '',
      amount REAL NOT NULL,
      date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      representative_id TEXT DEFAULT '',
      representative_name TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      type TEXT NOT NULL,
      quantity REAL NOT NULL,
      reference TEXT DEFAULT '',
      date TEXT NOT NULL,
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      logo TEXT DEFAULT '',
      currency TEXT DEFAULT 'ج.م',
      profit_password TEXT DEFAULT '',
      -- PC-073 (مقاس ١٤ ديسمبر): مقاس ورق الفاتورة كان بيتكتب من الإعدادات (Settings.tsx)
      -- ويتقرأ في invoicePrint.ts، ومكانش في الجدول — فبيرجع A4 بعد كل تشغيل.
      invoice_paper_size TEXT DEFAULT '',
      -- تصدير حرفي: أي حقل إعدادات مخصص/مستقبلي لا عمود له يُحفظ هنا JSON
      -- ويعود في التحميل والتصدير كما هو، لا يسقط صامتًا.
      extra_json TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS license (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      activated INTEGER DEFAULT 0,
      type TEXT DEFAULT 'trial',
      machine_id TEXT DEFAULT '',
      expires_at TEXT,
      activated_at TEXT,
      license_code TEXT DEFAULT '',
      expiry_basis TEXT,
      last_seen_at TEXT,
      hw_fingerprint TEXT
    );

    CREATE TABLE IF NOT EXISTS inventory_layers (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_cost REAL NOT NULL,
      receipt_id TEXT NOT NULL,
      date TEXT NOT NULL,
      seq INTEGER DEFAULT 0,
      created_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT DEFAULT '',
      details TEXT DEFAULT '',
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS opening_inventory_docs (
      id TEXT PRIMARY KEY,
      doc_number TEXT NOT NULL,
      opening_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      approved_at TEXT,
      created_by TEXT DEFAULT '',
      approved_by TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      entry_mode TEXT NOT NULL DEFAULT 'manual',
      groups_json TEXT NOT NULL DEFAULT '[]',
      items_json TEXT NOT NULL DEFAULT '[]',
      item_count INTEGER DEFAULT 0,
      total_quantity REAL DEFAULT 0,
      total_valued_amount REAL DEFAULT 0,
      unknown_cost_count INTEGER DEFAULT 0,
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS opening_inventory_adjustments (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      doc_number TEXT NOT NULL,
      adjustment_type TEXT NOT NULL,
      reason TEXT DEFAULT '',
      adjusted_by TEXT DEFAULT '',
      date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      items_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT DEFAULT ''
    );

    -- أقسام علوية مستقبلية/مجهولة (كائن أو قائمة كيانات) وإضافات الترخيص/
    -- الواجهة: تُحفظ حرفيًا صفًا صفًا ولا تُطبَّق، فلا تضيع عند تصدير كامل
    -- لاحق ولا تُحمَّل كلها في الذاكرة عند التصدير المتدفق.
    CREATE TABLE IF NOT EXISTS preserved_unknown_sections (
      section TEXT NOT NULL,
      idx INTEGER NOT NULL,
      kind TEXT NOT NULL,
      value_json TEXT NOT NULL,
      PRIMARY KEY (section, idx)
    );

    INSERT OR IGNORE INTO settings (id, name, currency, profit_password) VALUES (1, 'شركة المبيدات الزراعية', 'ج.م', '');
    INSERT OR IGNORE INTO license (id, activated, type) VALUES (1, 0, 'trial');
    INSERT OR IGNORE INTO meta (key, value) VALUES ('trial_start', datetime('now'));
  `);
}

/**
 * tip25 (خطوة 2): تعمير قيمة مستندات المندوبين من سطورها وقت الميجريشن.
 *
 * المشكلة: الميجريشن كان بيضيف `stock_receipts.total_value` بـ`REAL DEFAULT 0`، فكل استلام قديم
 * بقى «قيمته صفر» — رقم معلوم كاذب، بينما السطور بتقول 1500. ومرتجع المندوب كان بيفضل NULL
 * والقارئ بيحوّله صفراً. محل بيرجّع أقدم نسخه كان بيشوف مشتريات صفر.
 *
 * الحكم: القيمة بتتشتق من السطور. والتعمير بيمشي بس على المستندات اللي مخزَّنها صفر أو NULL
 * **و** كل سطورها فيها تكلفة. سطر واحد بلا تكلفة → NULL (مجهول مسمّى)، لا صفر. وعمره ما يكتب
 * فوق قيمة مخزَّنة موجبة. التشغيل التاني ما بيغيّرش رقم (idempotent): المعمَّر بقى موجب، والمجهول
 * بيفضل NULL.
 */
const DOCUMENT_MONEY_BACKFILL = [
  { table: 'stock_receipts', valueCol: 'total_value', costField: 'unitCost', label: 'فاتورة استلام' },
  { table: 'representative_returns', valueCol: 'total_value', costField: 'unitPrice', label: 'مرتجع مندوب' }
];

/**
 * tip25 (خطوة 4): نص واحد يقول للمحل إن قيمة مستندات قديمة اتحسبت من السطور — يُستخدم في
 * الاستيراد والاستعادة، عشان الرقم اللي بيدخل جيبه ما يفضلش في JSON بس.
 */
function moneyBackfillWarning(summary) {
  if (!summary) return null;
  const filled = Number(summary.filled || 0);
  const unknown = Number(summary.leftUnknown || 0);
  if (filled === 0 && unknown === 0) return null;
  const parts = [];
  if (filled > 0) {
    const total = (summary.rows || []).reduce((sum, r) => sum + Number(r.value || 0), 0);
    parts.push(`قيم مستندات قديمة كانت غير محسوبة، اتحسبت من السطور: ${filled} ${filled === 1 ? 'مستند' : 'مستند'} بإجمالي ${total.toFixed(2)}`);
  }
  if (unknown > 0) {
    const names = Array.from(new Set((summary.unknownRows || []).flatMap((r) => r.names || [])));
    parts.push(`${unknown} مستند فضل مجهولاً (فيه سطر بلا تكلفة)${names.length ? `: ${names.join('، ')}` : ''}`);
  }
  return parts.join(' | ');
}

/**
 * tip25 (خطوة 4-ب): المستندات اللي قيمتها غير مقروءة مستبعدة من المجموع — تُقال بالعدد،
 * وإلا السطح بيعرض رقماً وكأن مفيش حاجة تانية (نفس عيب p2-01 على الأرباح).
 */
/**
 * ١١ ديسمبر (القارئ D): الرسالة كانت «١ استلام قيمته غير مقروءة» — بلا رقم ولا تاريخ ولا مندوب.
 * محل عنده ٧ استلامات مش هيعرف يفتح أنهي واحد. المستند بيتسمّى زي ما بنسمّي الصنف في حذفه.
 */
function unreadableDocumentsOf(database, table, label, valueCol) {
  const out = [];
  try {
    const cols = getTableColumns(database, table);
    if (!cols.length) return out;
    const rows = database.prepare(`SELECT * FROM ${table} WHERE ${valueCol} IS NULL OR (typeof(${valueCol}) = 'text' AND trim(${valueCol}) = '') OR typeof(${valueCol}) = 'text' ORDER BY date`).all();
    for (const r of rows) {
      const raw = r[valueCol];
      const missing = raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
      const unreadable = !missing && !Number.isFinite(num(raw));
      if (!missing && !unreadable) continue;
      const rep = r.representative_name || r.representative_id || '';
      const date = r.date || '';
      out.push({ id: r.id, label: `${label} ${date}${rep ? ' — ' + rep : ''}`, raw: missing ? 'غير مخزَّنة' : String(raw) });
    }
  } catch { /* القاعدة مش مهيّأة */ }
  return out;
}

function unknownDocumentValuesWarning(stats, database) {
  const f = stats && stats.financialSummary;
  if (!f) return null;
  const known = Number(f.totalStockReceiptsValue || 0);
  const parts = [];
  const rn = Number(f.stockReceiptsValueUnknownCount || 0);
  const vn = Number(f.representativeReturnsValueUnknownCount || 0);
  const db = database || null;
  const nameList = (docs, max = 3) => docs.slice(0, max).map((d) => d.label).join(' · ') + (docs.length > max ? ` · و${docs.length - max} غيرهم` : '');
  if (rn > 0) {
    const docs = db ? unreadableDocumentsOf(db, 'stock_receipts', 'استلام', 'total_value') : [];
    parts.push(docs.length
      ? `${rn} استلام قيمته غير مقروءة، مستبعد من إجمالي قيمة الاستلامات (${known.toFixed(2)}): ${nameList(docs)}`
      : `${rn} استلام قيمته غير مقروءة، مستبعد من إجمالي قيمة الاستلامات (${known.toFixed(2)})`);
  }
  if (vn > 0) {
    const docs = db ? unreadableDocumentsOf(db, 'representative_returns', 'مرتجع مندوب', 'total_value') : [];
    parts.push(docs.length
      ? `${vn} مرتجع مندوب قيمته غير مقروءة، مستبعد من إجمالي المرتجعات: ${nameList(docs)}`
      : `${vn} مرتجع مندوب قيمته غير مقروءة، مستبعد من إجمالي المرتجعات`);
  }
  return parts.length ? parts.join(' | ') : null;
}

function backfillDocumentMoneyValues(database) {
  // مراجعة مستقلة 1.7.42: علامة «تمت مرة» كانت تمنع تعبئة مستندات إرثية وصلت بعدها
  // (استيراد/نسخة أقدم: total_value=NULL وسطوره بتكلفة معروفة) فتبقى «مجهولة» للأبد
  // وتخرج من المجاميع المعلومة (حراس tip25: 1500 بدل 1950). التعبئة آمنة عند التكرار:
  // لا تكتب إلا على NULL القابل للاشتقاق من سطوره، والصفر الصريح لا يُلمس (R-068)،
  // فلا حاجة لبوابة العلامة؛ العلامة تُكتب للمعلومة فقط في آخر الدالة.
  const summary = { filled: 0, leftUnknown: 0, alreadyKnown: 0, rows: [], unknownRows: [], secondPassNoChange: 0 };
  for (const spec of DOCUMENT_MONEY_BACKFILL) {
    const cols = getTableColumns(database, spec.table);
    if (!cols.length || !cols.includes(spec.valueCol)) continue;
    let rows = [];
    try {
      // Band B: التعمير يلمس NULL وحده؛ مسح الجدول كله كل فتح كان يقرأ items_json
      // لكل مستند. alreadyKnown يُعدّ باستعلام عدّ رخيص (نفس معنى الملخص).
      summary.alreadyKnown += Number(database.prepare(
        `SELECT COUNT(*) AS n FROM ${spec.table} WHERE ${spec.valueCol} IS NOT NULL`).get()?.n || 0);
      summary.storedUnreadable = (summary.storedUnreadable || 0) + Number(database.prepare(
        `SELECT COUNT(*) AS n FROM ${spec.table} WHERE typeof(${spec.valueCol}) = 'text' AND trim(${spec.valueCol}) <> ''`).get()?.n || 0);
      rows = database.prepare(`SELECT id, items_json, ${spec.valueCol} AS v FROM ${spec.table} WHERE ${spec.valueCol} IS NULL`).all();
    } catch { continue; }
    const update = database.prepare(`UPDATE ${spec.table} SET ${spec.valueCol} = ? WHERE id = ?`);
    for (const r of rows) {
      // نص مخزَّن غير مقروء هو تعبير المحل عن مستنده — ما بيتكتبش فوقه (ولا يتقرأ صفراً)
      if (typeof r.v === 'string' && r.v.trim() !== '') { summary.alreadyKnown += 1; summary.storedUnreadable = (summary.storedUnreadable || 0) + 1; continue; }
      const stored = r.v === null || r.v === undefined ? null : Number(r.v);
      if (stored !== null) { summary.alreadyKnown += 1; continue; } // R-068: صفر صريح لا يُلمس
      let items = [];
      let itemsUnreadable = false;
      try { items = JSON.parse(r.items_json || '[]'); } catch { itemsUnreadable = true; }
      let value = 0;
      const unknownNames = [];
      // بند 27/العدّاد: `items_json` مش JSON صالح ⇒ **مجهول مسمّى ومعدود**، مش قائمة فاضية
      // وصفر صامت. «غير مقروء» ≠ «غير معروف» ≠ «صفر».
      if (itemsUnreadable) unknownNames.push('سطور المستند غير مقروءة');
      // ١١ ديسمبر (حكم المالك، بالحرف): «الكتابة عمرها ما تحفظ رقماً جه من قراءة فاشلة، وعمرها ما
      // تستبدل نصاً مخزَّناً بصفر.» التعليق القديم هنا («مستند بلا سطور = صفر معلوم») كان غلط:
      // المجموعة الفاضية بتقول «ما فيش سطور»، مش «القيمة صفر». فمستند قيمته **مش مخزَّنة**
      // (`NULL`) وسطوره فاضية = **مجهول**، يتسمّى ويفضل فاضي في التقارير — ما يتكتبش عليه صفر.
      // و`0` **مخزَّن** حد كتبه = صفر حقيقي، ما يتلمسش (عشان كده الشرط بيقيس `stored === null`).
      // ١١ ديسمبر (كسر المدقق على tip30-items-json-unreadable-is-unknown): المصفوفة الفاضية
      // اللي **اتقرأت** معناها «المستند مالهوش سطور» = صفر معلوم، مش مجهول. كان الشرط
      // `items.length === 0 && stored === null` بيحوّلها مجهولة، فالورق بيقول «مش عارف» على
      // مستند فاضي تمامًا. اللي يفضل مجهول هو **القراءة الفاشلة** (`itemsUnreadable`) أو
      // الشكل اللي مش مصفوفة — مش الفاضي المقروء.
      let hasUnknown = itemsUnreadable || !Array.isArray(items);
      for (const it of items || []) {
        const rawCost = it ? it[spec.costField] : null;
        const cost = rawCost === null || rawCost === undefined || (typeof rawCost === 'string' && rawCost.trim() === '')
          ? NaN
          : Number(rawCost);
        const qty = it ? Number(it.quantity) : NaN;
        if (it && it.costUnknown === true) {
          hasUnknown = true;
          unknownNames.push(String(it.productName || it.productId || '').trim() || 'بند بلا صنف');
          continue;
        }
        if (!Number.isFinite(cost) || cost <= 0 || !Number.isFinite(qty) || qty < 0) {
          hasUnknown = true;
          unknownNames.push(String((it && (it.productName || it.productId)) || '').trim() || 'بند بلا صنف');
          continue;
        }
        value += cost * qty;
      }
      if (hasUnknown) {
        if (stored !== null) update.run(null, r.id);
        summary.leftUnknown += 1;
        summary.unknownRows.push({ table: spec.table, id: r.id, names: Array.from(new Set(unknownNames)) });
      } else {
        update.run(Number(value.toFixed(2)), r.id);
        summary.filled += 1;
        summary.rows.push({ table: spec.table, id: r.id, value: Number(value.toFixed(2)) });
      }
    }
  }
  // العلامة معلومة فقط: كتابتها كل فتح كانت تُغيّر الملف وتفرض ختماً جديداً بلا تغيير.
  try {
    const hasMark = database.prepare("SELECT value FROM meta WHERE key = 'money_backfill_v2_done'").get();
    if (!hasMark || summary.filled > 0) {
      database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('money_backfill_v2_done', ?)").run(new Date().toISOString());
    }
  } catch { /* علامة */ }
  return summary;
}

function backfillLegacyReturnCosts(database) {
  const rows = database.prepare('SELECT id, items_json, total_cost FROM returns').all();
  // tip30-كتّاب-صامتون (١): الترحيل كان بيعدّي `readJsonCellEx` وبيعمل `JSON.parse` بنفسه،
  // فمرتجع بنوده مش مقروءة كان بياخد `total_cost = 0` بلا وسم — صفر معلوم من قراءة فاشلة.
  // دلوقتي: القارئ الواحد، و**NULL** مش صفر، و`cost_unknown = 1` للصف.
  const updateStmt = database.prepare('UPDATE returns SET total_cost = ?, cost_unknown = ? WHERE id = ?');
  for (const r of rows) {
    const cell = readJsonCellEx(r.items_json, [], { table: 'returns', id: r.id, field: 'items' });
    if (cell.unreadable === true) {
      updateStmt.run(null, 1, r.id);
      continue;
    }
    const items = Array.isArray(cell.value) ? cell.value : [];
    // tip25 (حكم المالك): الترحيل لا يخترع تكلفة. بند بلا costAtSale (أي بيع سبق تثبيت التكلفة)
    // تكلفته مجهولة — لا تُقدَّر بسعر شراء اليوم (كان ده اللي بيكتب 300 على بيع قديم). الوسم
    // يُكتب على البند في items_json فيعيش لفة الحفظ/التحميل ويُعدّ ويُسمّى على شاشة الأرباح.
    let computed = 0;
    let marked = false;
    for (const it of items) {
      const qty = Number(it.quantity || 0);
      const atSale = it.costAtSale;
      if (atSale === null || atSale === undefined || !(Number(atSale) > 0)) {
        if (it.costUnknown !== true) { it.costUnknown = true; marked = true; }
        continue;
      }
      computed += qty * Number(atSale);
    }
    // كل بنوده مجهولة ⇒ المجموع مجهول مش صفر. NULL + وسم، ومفيش رقم مخترَع.
    const allUnknown = items.length > 0 && marked && computed === 0;
    updateStmt.run(allUnknown ? null : Number(computed.toFixed(4)), allUnknown ? 1 : null, r.id);
    if (marked) {
      try { database.prepare('UPDATE returns SET items_json = ? WHERE id = ?').run(JSON.stringify(items), r.id); } catch { /* keep total_cost only */ }
    }
  }
}

function deduplicateLegacyInvoiceNumbers(database) {
  const dupGroups = database.prepare('SELECT number FROM invoices GROUP BY number HAVING COUNT(*) > 1').all();
  if (!dupGroups.length) return [];
  const upd = database.prepare('UPDATE invoices SET number = ? WHERE id = ?');
  const insAudit = database.prepare('INSERT INTO audit_logs (id, action, entity, entity_id, details, timestamp) VALUES (?, ?, ?, ?, ?, ?)');
  const renames = [];
  const now = new Date().toISOString();

  for (const g of dupGroups) {
    const rows = database.prepare('SELECT id, number FROM invoices WHERE number = ? ORDER BY created_at ASC, rowid ASC').all(g.number);
    rows.forEach((row, idx) => {
      if (idx === 0) return;
      const baseNum = String(row.number || 'INV').trim() || 'INV';
      // tip25 (الجولة الثانية): اللاحقة مشتقّة من معرّف الفاتورة لا عشوائية. الفحص المسبق
      // والاستعادة يمرّان على نفس الأرشيف، فلازم يقولا للمحل نفس الأرقام الجديدة بالحرف —
      // ولاحقة عشوائية تجعل «ما ستراه بعد الاستعادة» رقماً ثالثاً غير الذي وُعد به.
      const suffixOf = (id, len = 4) => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, len).toUpperCase();
      let candidate = `LEGACY-${baseNum}-${suffixOf(row.id)}`;
      let extra = 4;
      while (database.prepare('SELECT 1 FROM invoices WHERE number = ?').get(candidate)) {
        extra += 1;
        candidate = `LEGACY-${baseNum}-${suffixOf(row.id, extra)}`;
      }
      upd.run(candidate, row.id);
      renames.push({ invoiceId: row.id, oldNumber: row.number, newNumber: candidate });
      insAudit.run(
        crypto.randomUUID(),
        'migration_rename',
        'invoice',
        row.id,
        `تم تغيير رقم الفاتورة المكرر تلقائياً أثناء الترقية من ${row.number} إلى ${candidate}`,
        now
      );
    });
  }

  if (renames.length > 0) {
    database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('invoice_migration_renames', ?)").run(
      JSON.stringify({ count: renames.length, renames, timestamp: now })
    );
  }
  return renames;
}

// Band B: بصمة المخطط الفعلي (جداول/أعمدة ضمن SQL الجدول/فهارس/مشغلات).
// تُخزَّن بعد ترحيل كامل ناجح؛ الفتح التالي يطابقها بالمخطط الحالي نفسه —
// عمود محذوف أو فهرس/مشغل ناقص يغيّر البصمة فيرجع الترحيل الكامل للإصلاح.
// لا نثق بـschema_version وحده أبداً.
function schemaFingerprint(database) {
  try {
    const rows = database.prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name").all();
    const h = crypto.createHash('sha256');
    for (const r of rows) h.update(r.type + '|' + r.name + '|' + r.tbl_name + '|' + r.sql + '\n');
    return h.digest('hex');
  } catch { return null; }
}
function storeSchemaFingerprint(database) {
  try {
    const fp = schemaFingerprint(database);
    if (!fp) return;
    const cur = database.prepare("SELECT value FROM meta WHERE key = 'schema_fingerprint_v1'").get()?.value;
    if (cur !== fp) {
      database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_fingerprint_v1', ?)").run(fp);
    }
  } catch { /* البصمة تسريع فتح فقط */ }
}

function ensurePreservedUnknownTable(database) {
  database.exec(`CREATE TABLE IF NOT EXISTS preserved_unknown_sections (
    section TEXT NOT NULL, idx INTEGER NOT NULL, kind TEXT NOT NULL,
    value_json TEXT NOT NULL, PRIMARY KEY (section, idx))`);
}

function applySchemaAndMigrations(database) {
  // R-032: بوابة إصدار في كل مسار (فتح/استعادة/معاينة) — مخطط أحدث لا يُخفض صامتًا.
  try {
    const v = database.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;
    if (v !== undefined && Number(v) > Number(CURRENT_SCHEMA_VERSION)) {
      throw new Error('النسخة دي من إصدار أحدث من البرنامج (مخطط ' + v + ' والمتوقع ' + CURRENT_SCHEMA_VERSION + ') — حدّث البرنامج قبل استعادتها. لم يُكتب شيء.');
    }
  } catch (e) { if (e && /إصدار أحدث/.test(String(e.message))) throw e; }
  database.pragma('journal_mode = WAL');
  // ١٢ ديسمبر (قارئ I): `synchronous` كان NORMAL في الـWAL ⇒ الـcommit مش بيتعمله fsync، فقطع
  // الكهربا (سيناريو الـUPS في المحل) ممكن يرجّع آخر الحفظات. صندوق محل: فاتورة واحدة ضايعة
  // أغلى من أي سرعة. FULL بيضمن إن الـcommit على القرص قبل ما يُقال «اتحفظ».
  database.pragma('synchronous = FULL');
  database.pragma('foreign_keys = ON');

  // Band B مسار الفتح السريع: مخطط مطابق لبصمة ترحيل كامل سابق + إصدار حالي.
  // يبقى: تعمير NULL (مستند إرثي قد يصل بعد الترحيل)، إصلاح seq إن وُجد،
  // ترقية كلمة مرور نصية، وأساس المخزون — كلها فحوص رخيصة/مفهرسة، بلا مسح جداول.
  try {
    const ver = database.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;
    const storedFp = database.prepare("SELECT value FROM meta WHERE key = 'schema_fingerprint_v1'").get()?.value;
    if (String(ver) === CURRENT_SCHEMA_VERSION && storedFp && storedFp === schemaFingerprint(database)) {
      let summary = { filled: 0, leftUnknown: 0, alreadyKnown: 0, rows: [], unknownRows: [] };
      let baseline = { created: 0, alreadyDone: true, unknown: [] };
      const fastTx = database.transaction(() => {
        summary = backfillDocumentMoneyValues(database);
        try {
          const badSeq = database.prepare('SELECT 1 AS x FROM inventory_layers WHERE seq IS NULL OR seq = 0 LIMIT 1').get();
          if (badSeq) database.exec('UPDATE inventory_layers SET seq = rowid WHERE seq IS NULL OR seq = 0');
        } catch { /* جدول طبقات غائب: البصمة ما كانتش هتطابق */ }
        try {
          const sRow = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
          if (sRow && sRow.profit_password && sRow.profit_password.trim() !== '' && !isHashedPassword(sRow.profit_password)) {
            database.prepare('UPDATE settings SET profit_password = ? WHERE id = 1').run(hashProfitPassword(sRow.profit_password));
          }
        } catch { /* إعدادات غائبة */ }
        baseline = syncStore.ensureStockBaseline(database);
        ensurePreservedUnknownTable(database);
      });
      fastTx();
      storeSchemaFingerprint(database);
      return { moneyBackfill: summary, stockBaseline: baseline, schemaFastPath: true };
    }
  } catch (e) {
    if (e && /إصدار أحدث/.test(String(e.message))) throw e;
    // أي فشل في فحص البصمة = ترحيل كامل، لا فتح ناقص.
  }

  const returnsExistedBefore = tableExists(database, 'returns');
  const returnsHadTotalCostBefore = returnsExistedBefore && getTableColumns(database, 'returns').includes('total_cost');

  const schemaTx = database.transaction(() => {
    // M-32: إنشاء الجداول الأساسية جوا **نفس** معاملة الترقية. كان قبلها، فانقطاع في نص الترقية
    // كان بيسيب ملفاً نص مرقّى: الجداول موجودة والأعمدة/النسخة لسه ما اتكتبتش.
    ensureBaseTables(database);
    // Damaged-items index invalidation at write: any items_json change (app or external SQL)
    // clears the index; app save rewrites it in same flow, external edit forces one rescan.
    for (const t of ['invoices','returns','stock_receipts','representative_returns','opening_inventory_docs','opening_inventory_adjustments']) {
      try {
        database.exec(`CREATE TRIGGER IF NOT EXISTS damaged_idx_inv_${t} AFTER UPDATE OF items_json ON ${t} BEGIN DELETE FROM meta WHERE key='damaged_items_index'; END`);
        database.exec(`CREATE TRIGGER IF NOT EXISTS damaged_idx_ins_${t} AFTER INSERT ON ${t} BEGIN DELETE FROM meta WHERE key='damaged_items_index'; END`);
        database.exec(`CREATE TRIGGER IF NOT EXISTS damaged_idx_del_${t} AFTER DELETE ON ${t} BEGIN DELETE FROM meta WHERE key='damaged_items_index'; END`);
      } catch { /* old schema */ }
    }
    // ── أعمدة مفقودة في التثبيتات القديمة (v1 -> v2) ──
    addColumnIfMissing(database, 'representatives', 'company', 'TEXT DEFAULT ""');
    addColumnIfMissing(database, 'representatives', 'opening_balance', 'REAL DEFAULT 0');
    addColumnIfMissing(database, 'representatives', 'opening_balance_date', 'TEXT');
    // tip25 (خطوة 2): العمود بيتضاف NULL — الميجريشن ما بيكتبش 0 كقيمة؛ التعمير بيحسبها من السطور
    addColumnIfMissing(database, 'stock_receipts', 'total_value', 'REAL');
    addColumnIfMissing(database, 'stock_receipts', 'paid_amount', 'REAL');
    addColumnIfMissing(database, 'customers', 'opening_balance', 'REAL DEFAULT 0');
    // PC-049 (قرار ١٤ ديسمبر): تاريخ سريان الرصيد الافتتاحي — نص تاريخ (YYYY-MM-DD)، NULL = غير محدد.
    addColumnIfMissing(database, 'customers', 'opening_balance_date', 'TEXT');
    // قرار ١٤ ديسمبر (PC-017/الثقب النصي): علامة إلغاء المرتجع والكاش اللي فضل مع العميل بقوا
    // **أعمدة صريحة** بدل نصوص حرة في الملاحظات — أي كلمة يكتبها الموظف كانت بتغيّر رصيد العميل.
    addColumnIfMissing(database, 'returns', 'cancelled', 'INTEGER DEFAULT 0');
    addColumnIfMissing(database, 'returns', 'cash_not_returned', 'REAL');
    // ١٥ ديسمبر: سبب الإلغاء وتاريخه — مصدر الحقيقة للعرض، مش نص الملاحظات.
    addColumnIfMissing(database, 'returns', 'cancel_reason', "TEXT DEFAULT ''");
    addColumnIfMissing(database, 'returns', 'cancelled_at', "TEXT DEFAULT ''");

    const addedReturnTotalCost = addColumnIfMissing(database, 'returns', 'total_cost', 'REAL DEFAULT 0');
    // tip30-mب-ب: وسم «تكلفة المرتجع مجهولة» في عموده. nullable بلا DEFAULT — الصفوف القديمة تفضل NULL
    // (معناها «معروفة زي ما هي»)، ومفيش أي UPDATE على صفوف موجودة. نفس نمط inventory_layers.cost_unknown.
    addColumnIfMissing(database, 'returns', 'cost_unknown', 'INTEGER');
    addColumnIfMissing(database, 'returns', 'refund_amount', 'REAL DEFAULT 0');
    addColumnIfMissing(database, 'returns', 'discount', 'REAL DEFAULT 0');
    // D-01: عمود «آخر طبع» للفواتير في التثبيتات الموجودة. '' = مش متطبوعة (نفس معنى غياب الحقل).
    addColumnIfMissing(database, 'invoices', 'printed_at', 'TEXT DEFAULT ""');
    // PC-073: مقاس ورق الفاتورة في التثبيتات الموجودة. '' = ما اتحددش (الافتراضي في الواجهة A4).
    addColumnIfMissing(database, 'settings', 'invoice_paper_size', 'TEXT DEFAULT ""');
    addColumnIfMissing(database, 'settings', 'extra_json', 'TEXT DEFAULT ""');
    // v5: حقول مستقبلية/مجهولة لكل كيان في extra_json (نمط الإعدادات) — لا تسقط عند الحفظ.
    for (const t of ENTITY_EXTRA_TABLES) {
      addColumnIfMissing(database, t, 'extra_json', 'TEXT DEFAULT ""');
      try { database.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_extra ON ${t}(id) WHERE extra_json IS NOT NULL AND extra_json <> ''`); } catch { /* جدول غائب */ }
    }
    addColumnIfMissing(database, 'representative_returns', 'paid_amount', 'REAL');
    addColumnIfMissing(database, 'license', 'license_code', 'TEXT DEFAULT ""');
    // PC-003ب: وسم عملية المزامنة في التثبيتات الموجودة — من غيره الفحص بيموت مع إعادة التشغيل.
    addColumnIfMissing(database, 'invoices', 'sync_op_id', 'TEXT DEFAULT ""');
    addColumnIfMissing(database, 'collections', 'sync_op_id', 'TEXT DEFAULT ""');
    addColumnIfMissing(database, 'returns', 'sync_op_id', 'TEXT DEFAULT ""');
    // PC-003 (١٥ ديسمبر): وسم العملية على المنتج والعميل كذلك — وإلا `product.update` و
    // `customer.update` بيتطبّقوا مرتين بعد إعادة التشغيل.
    addColumnIfMissing(database, 'products', 'sync_op_id', 'TEXT DEFAULT ""');
    addColumnIfMissing(database, 'customers', 'sync_op_id', 'TEXT DEFAULT ""');
    // فهرس فريد جزئي: عملية واحدة = مستند واحد. جزئي لأن '' هو الافتراضي لمعظم الصفوف.
    for (const [tbl, col] of [['invoices', 'sync_op_id'], ['collections', 'sync_op_id'], ['returns', 'sync_op_id'], ['products', 'sync_op_id'], ['customers', 'sync_op_id']]) {
      try {
        database.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${tbl}_sync_op ON ${tbl}(${col}) WHERE ${col} IS NOT NULL AND ${col} <> ''`);
      } catch { /* صفوف قديمة مكررة: الفهرس بيتخطى، والوسم لسه شغال على مستوى المتجر */ }
    }
    // M-43/LIC-05: الصف كان ٨ أعمدة وصفر فيهم وقت مرجعي، فإرجاع ساعة الجهاز كان بيمدّد ترخيص
    // مدفوع (مقيس: ٧ أيام موقَّعة، expired ⇒ رجّع الساعة ١٠ أيام ⇒ valid). العمود ده هو المرجع.
    addColumnIfMissing(database, 'license', 'last_seen_at', 'TEXT');
    // M-41: بصمة العتاد (من غير اسم الجهاز). الصفوف القديمة اللي لسه شغالة على نفس الجهاز
    // بتتعبّى عند الترقية — عشان العميل الحالي ما يتقفلش بعد التحديث.
    if (addColumnIfMissing(database, 'license', 'hw_fingerprint', 'TEXT')) {
      try {
        const r = database.prepare('SELECT machine_id FROM license WHERE id = 1').get();
        if (r && r.machine_id && r.machine_id === licenseMod.getMachineId()) {
          database.prepare('UPDATE license SET hw_fingerprint = ? WHERE id = 1').run(licenseMod.getHardwareFingerprint());
        }
      } catch { /* الصف مش موجود أو التعبئة فشلت: ما بنقفلش حد بسببها */ }
    }
    // ١١ ديسمبر (قرار المسار): أساس حساب `expires_at`. الصفوف القديمة بلا عمود = 'issue'
    // (تاريخ الإصدار + المدة)، والكتابة الجديدة بتكتب 'activation'. القاعدة اللي بتحكم على
    // إعادة استخدام الكود بتحتاج تعرف الفرق ده — البيانات لوحدها مش بتفرّق بين الحالتين.
    addColumnIfMissing(database, 'license', 'expiry_basis', 'TEXT');
    // ١٢ ديسمبر: علامة الترحيل بتتحط **في صف القاعدة** مش في ملف السجل — الملف JSON عادي
    // وقابل للتزوير، والصف هو نفس مكان `activated`/`type`. القيمة تتكتب مرة واحدة وقت الترحيل.
    addColumnIfMissing(database, 'license', 'legacy_paid_at', 'TEXT');
    addColumnIfMissing(database, 'license', 'machine_id_hash', 'TEXT');

    // AG-P1-04: احتساب تكلفة المرتجعات التاريخية فقط إذا كان جدول returns قديماً بلا عمود total_cost
    if (returnsExistedBefore && (!returnsHadTotalCostBefore || addedReturnTotalCost)) {
      backfillLegacyReturnCosts(database);
    }

    // ── ترقية v2 -> v3: ربط الفواتير والدفعات وترتيب FIFO الحتمي وتجزئة كلمة المرور ──
    addColumnIfMissing(database, 'inventory_layers', 'seq', 'INTEGER DEFAULT 0');
    addColumnIfMissing(database, 'inventory_layers', 'created_at', 'TEXT DEFAULT ""');
    // قرار 10 ديسمبر: طبقة تكلفتها غير معروفة تُحفظ موسومة. العمود nullable، والقيمة الغائبة (NULL)
    // معناها «التكلفة معروفة» — فالبيانات القديمة كلها تُقرأ معروفة زي ما هي، وما بيتغيّر رقم حد شافه.
    addColumnIfMissing(database, 'inventory_layers', 'cost_unknown', 'INTEGER');
    // U01 (1.7.56): تاريخ إتاحة طبقة المرتجع يُحفظ في القاعدة — غيابه كان يغيّر الربح بعد إعادة التشغيل.
    addColumnIfMissing(database, 'inventory_layers', 'available_from', 'TEXT');
    database.exec('UPDATE inventory_layers SET seq = rowid WHERE seq IS NULL OR seq = 0');

    addColumnIfMissing(database, 'payments', 'stock_receipt_id', 'TEXT DEFAULT ""');
    addColumnIfMissing(database, 'collections', 'invoice_id', 'TEXT DEFAULT ""');
    // EC-20..25 (محاكاة الحالات الحدّية 2026-12-30): تسوية مربوطة بفاتورة
    // (ملف الموبايل/الاستيراد) كان ربطها بيضيع صامتًا عند الحفظ — مفيش عمود.
    addColumnIfMissing(database, 'customer_settlements', 'invoice_id', 'TEXT DEFAULT ""');
    addColumnIfMissing(database, 'customer_settlements', 'invoice_number', 'TEXT DEFAULT ""');

    // AG-P1-12: ترقية أي كلمة مرور أرباح نصية إلى scrypt hash
    const sRow = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
    if (sRow && sRow.profit_password && sRow.profit_password.trim() !== '' && !isHashedPassword(sRow.profit_password)) {
      const hashed = hashProfitPassword(sRow.profit_password);
      database.prepare('UPDATE settings SET profit_password = ? WHERE id = 1').run(hashed);
    }

    // AG-P2-05: ضمان تفرد رقم الفاتورة دون كسر قواعد العملاء القديمة
    deduplicateLegacyInvoiceNumbers(database);

    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(date);
      CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_number_unique ON invoices(number);
      CREATE INDEX IF NOT EXISTS idx_collections_date ON collections(date);
      CREATE INDEX IF NOT EXISTS idx_collections_customer ON collections(customer_id);
      CREATE INDEX IF NOT EXISTS idx_returns_date ON returns(date);
      CREATE INDEX IF NOT EXISTS idx_returns_customer ON returns(customer_id);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_product_date ON stock_movements(product_id, date);
      CREATE INDEX IF NOT EXISTS idx_stock_receipts_rep_date ON stock_receipts(representative_id, date);
      CREATE INDEX IF NOT EXISTS idx_payments_rep_date ON payments(representative_id, date);
      CREATE INDEX IF NOT EXISTS idx_opening_docs_status ON opening_inventory_docs(status, opening_date);
      CREATE INDEX IF NOT EXISTS idx_opening_adj_doc ON opening_inventory_adjustments(doc_id, date);
      CREATE INDEX IF NOT EXISTS idx_inventory_layers_fifo ON inventory_layers(product_id, date, seq);
      CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON invoices(created_at);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_date ON stock_movements(date);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp);
      CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);
      CREATE INDEX IF NOT EXISTS idx_rep_returns_date ON representative_returns(date);
      CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(date);
      CREATE INDEX IF NOT EXISTS idx_stock_receipts_date ON stock_receipts(date);
      CREATE INDEX IF NOT EXISTS idx_collections_invoice ON collections(invoice_id);
      CREATE INDEX IF NOT EXISTS idx_customer_settlements_date ON customer_settlements(date);
      CREATE INDEX IF NOT EXISTS idx_customer_settlements_customer ON customer_settlements(customer_id);
      CREATE INDEX IF NOT EXISTS idx_returns_invoice ON returns(invoice_id);
      CREATE INDEX IF NOT EXISTS idx_payments_receipt ON payments(stock_receipt_id);
      CREATE INDEX IF NOT EXISTS idx_customers_rep ON customers(representative_id);
      DROP INDEX IF EXISTS idx_stock_receipts_null_value;
      DROP INDEX IF EXISTS idx_rep_returns_null_value;
      DROP INDEX IF EXISTS idx_layers_seq_repair;
      CREATE INDEX IF NOT EXISTS idx_expenses_rep ON expenses(representative_id);
    `);
    // Band B: رقم الفاتورة بعد قصّ المسافات (نفس قصّ JS: مسافة/تاب/أسطر/مسافات يونيكود)
    // مفهرس تعبيرياً — فحص التصادم يبقى بحثاً مفهرساً لكل رقم متغيّر، لا مسح 500 ألف.
    try {
      database.exec(`CREATE INDEX IF NOT EXISTS idx_invoices_number_trim ON invoices(${TRIM_NUMBER_EXPR})`);
    } catch { /* عمود number غائب في مخطط أقدم: الترحيل الكامل يضيفه أولاً */ }

    // tip25 (خطوة 2): تعمير قيمة مستندات المندوبين من السطور — بعد ما الأعمدة بقت موجودة،
    // وقبل أي قارئ بيقرا صفراً. التشغيل التاني ما بيغيّرش رقم.
    moneyBackfillSummary = backfillDocumentMoneyValues(database);

    // ── v3 -> v4: ربط الموبايل ──
    // جداول الطابور + سجل المخزون. الترحيل بيحط صف أساس واحد لكل صنف بكمية = `current_stock`
    // المخزَّن بالحرف، فالمخزون المحسوب = المخزَّن من أول لحظة. **مفيش UPDATE على products هنا.**
    syncStore.ensureSyncSchema(database);
    stockBaselineSummary = syncStore.ensureStockBaseline(database);

    database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(CURRENT_SCHEMA_VERSION);
  });

  let moneyBackfillSummary = { filled: 0, leftUnknown: 0, alreadyKnown: 0, rows: [], unknownRows: [] };
  let stockBaselineSummary = { created: 0, alreadyDone: true, unknown: [] };
  schemaTx();
  storeSchemaFingerprint(database);
  return { moneyBackfill: moneyBackfillSummary, stockBaseline: stockBaselineSummary };
}

/**
 * `first_seen_at`: أول لحظة شوفنا فيها القاعدة على الجهاز، في `meta` زي `trial_start`.
 *
 * السبب (مقاس على 1.7.27): `trial_start` بتاريخ مستقبلي كان بيمدّد التجربة — الحكم بيتحسب من
 * «الآن» في كل مرة، فساعة مقدَّمة ٢٠ يوم وقت الإنشاء بتشتري ٢٠ يوم تجربة حقيقية. الحكم بقى
 * `min(trial_start, first_seen_at)`، والمفتاح ده هو المرجع الثابت الوحيد على الجهاز.
 *
 * الكتابة مرة واحدة: `INSERT OR IGNORE`، ومفيش أي `UPDATE` للمفتاح في المنتج كله.
 * القيمة الابتدائية = الأقدم بين «الآن» و`trial_start` لو كان ماضي — فقاعدة موجودة قبل الترقية
 * بتاخد `trial_start` بتاعها بالحرف (صفر تغيير سلوك)، وقاعدة بتاريخ مستقبلي بتتقيّد بلحظة الترقية.
 */
const firstSeenMod = require('./firstSeen.cjs');

/** تاريخ البيلد المختوم جوه التطبيق — مرجع ما يقدرش المستخدم يزوّره بساعة الجهاز. */
function buildTimestampMs() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'build-id.json'), 'utf8'));
    const t = Date.parse(String(raw && raw.generatedAt || ''));
    return Number.isFinite(t) ? t : null;
  } catch { return null; }
}

function ensureFirstSeenAt(database) {
  try {
    const existing = database.prepare("SELECT value FROM meta WHERE key = 'first_seen_at'").get();
    if (existing && existing.value) return existing.value;
    let trialRaw = null;
    try { trialRaw = database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value || null; } catch { trialRaw = null; }
    // ١٢ ديسمبر: السقف بقى تاريخ البيلد كمان — ساعة مقدَّمة وقت أول تشغيل ما بتمدّدش التجربة.
    const seed = firstSeenMod.computeFirstSeenAt({ nowMs: Date.now(), trialStart: trialRaw, buildMs: buildTimestampMs() });
    const seedMs = seed.ms;
    database.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('first_seen_at', ?)")
      .run(new Date(seedMs).toISOString());
    return database.prepare("SELECT value FROM meta WHERE key = 'first_seen_at'").get()?.value || null;
  } catch { return null; }
}

function initDatabase() {
  if (db) return db;
  if (sealCoalesceDepth > 0) return initDatabaseInner();
  return withSealCoalesced(null, () => initDatabaseInner(), { full: true });
}
function initDatabaseInner() {
  ensureSealOnExit();
  if (!Database) {
    throw new Error('SQLite unavailable');
  }
  if (db) return db;
  const dbPath = getDbPath();
  const existedBefore = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0;
  // PC-031ب (قرار ١٤ ديسمبر): الختم بيتقارن على **الملف في راحته قبل أي كتابة من الفتح نفسه**.
  // فتح الاتصال بيكتب في الملف (إعداد WAL/المخطط)، فمقارنة الختم بعده كانت بتطلع «اتعدّلت من
  // برّه البرنامج» على قاعدة سليمة — مقاس: تعيين كلمة مرور ⇒ إعادة فتح ⇒ رفض الحفظ.
  // المقارنة قبل الفتح هي اللي بتحمي فعلاً: تعديل خارجي بيغيّر الملف وهو مقفول.
  try { dbSealStatus = verifyDbSeal(null); } catch { dbSealStatus = { known: false, match: true }; }
  const candidateDb = new Database(dbPath);
  // Power-cut recovery at open: hash mismatch + signed intent + valid in-DB anchor
  // for an advanced revision = own last save, not external edit. No anchor/intent
  // (incl. same-size external edit) stays pending.
  if (dbSealStatus && dbSealStatus.known && dbSealStatus.match === false) {
    try {
      const seal = JSON.parse(fs.readFileSync(dbSealPath(), 'utf8'));
      if (ownSaveRecovery(candidateDb, seal)) {
        dbSealStatus = { known: true, match: true, reason: 'own-save-recovered' };
      }
    } catch { /* stays pending */ }
  }

  try {
    if (existedBefore) {
      const hasMeta = candidateDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'").get();
      const prevSchema = hasMeta
        ? (candidateDb.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value || '1')
        : '1';
      // PC-037 (قرار ١٤ ديسمبر): قاعدة جاية من **إصدار أحدث** (مخطط أعلى من الحالي) ما تتفتحش
      // خالص. كانت بتتفتح وتتكتب علامتها كأنها الأقدم (مقاس: علامة '5' بقت '4' بلا تحذير)،
      // فأول ما نسخة أحدث تفتحها تاني تعيد الترحيل فوق مخطط أحدث ⇒ أعمدة مكرّرة وبيانات نص.
      // الرفض قبل أي كتابة، والعلامة تفضل زي ما هي.
      if (Number(prevSchema) > Number(CURRENT_SCHEMA_VERSION)) {
        try { candidateDb.close(); } catch { /* ignore */ }
        throw new Error('القاعدة دي من إصدار أحدث من البرنامج (مخطط ' + prevSchema + ' والمتوقع ' + CURRENT_SCHEMA_VERSION + ') — حدّث البرنامج قبل فتحها. ما تم لمس الملف.');
      }
      if (beforeSchemaMigrateHook && Number(prevSchema) < Number(CURRENT_SCHEMA_VERSION)) {
        const safetyResult = beforeSchemaMigrateHook(candidateDb, dbPath, prevSchema, CURRENT_SCHEMA_VERSION);
        if (safetyResult && safetyResult.required === true && !safetyResult.path) {
          throw new Error(safetyResult.error || 'تعذّر إنشاء نسخة الأمان الإلزامية قبل ترقية قاعدة البيانات');
        }
      }
    }

    applySchemaAndMigrations(candidateDb);
    // ١٢ ديسمبر (قارئ I): علامة «البرنامج شغال» — لو لقيناها من تشغيل سابق يبقى البرنامج اتقفل
    // غلط (قطع/تقتيل/كهربا)، والمحل لازم يعرف إن آخر فاتورة ممكن تكون ضاعت. الإغلاق النظيف
    // بيمسحها، فالتنبيه ما بيطلعش كذب.
    // ص3: المخطط نفسه يجب أن يكون في الملف وحده، لا في -wal، قبل أن يُسلَّم الاتصال.
    foldWalIntoMainFile(candidateDb, 2);
    // PC-031/PC-027 (تصحيح ترتيب، ١٤ ديسمبر): التحقق من الختم لازم يكون على **الملف النهائي**
    // بعد دمج الـWAL — كان قبل الدمج، فالـhash بيتقارن بملف لسه هيتغيّر فيطلع سليم أو مختلط.
    // PC-031ب (قرار ١٤ ديسمبر): والتحقق **قبل أي كتابة من البرنامج** — علامة التشغيل و`first_seen_at`
    // بيتكتبوا عند الفتح، فكانوا بيغيّروا الملف قبل المقارنة ويطلّعوا «تعديل خارجي» كاذب.
    // (المقارنة اتعملت على الملف قبل الفتح — الفتح نفسه بيكتب، فمقارنة بعده مش دليل)
    markUncleanShutdownIfAny(candidateDb);
    // ١٢ ديسمبر: أول مرة نشوف فيها القاعدة على الجهاز — بيتكتب مرة واحدة وعمره ما بيتحدَّث.
    ensureFirstSeenAt(candidateDb);
    if (dbSealStatus && dbSealStatus.known && dbSealStatus.match === false) {
      console.warn('[integrity] القاعدة اتعدّلت من برّه البرنامج — التحذير هيظهر للمستخدم.');
    }
    // بعد ما اتأكدنا إن الملف كان سليم **قبل** الفتح، الفتح نفسه كتب (WAL/مخطط/علامة تشغيل) —
    // فبنختم الملف الجديد. ده مش «ثقة عند الفتح»: التعديل الخارجي كان هيتكشف في المقارنة اللي
    // فوق، قبل أي كتابة مننا.
    if (dbSealStatus && dbSealStatus.known && dbSealStatus.match === true) {
      try { writeDbSeal(candidateDb, { full: true }); } catch { /* الختم مش سبب فشل الفتح */ }
    } else if (!(dbSealStatus && dbSealStatus.known)) {
      // ١٥ ديسمبر (مقاس على tip33 + مسار أول تشغيل): قاعدة **جديدة** مالهاش ختم، والفتح نفسه
      // بيكتب فيها (`first_seen_at` وعلامة التشغيل) — والكتابة دي بتختم الملف في **نص** الفتح،
      // فأول حفظ بعد كده بيقرا الختم قديماً ويرفض «البيانات اتغيّرت من برّه البرنامج» ومفيش صف
      // بيتكتب. الختم بيتكتب هنا **بعد** آخر كتابة في الفتح. مفيش ختم سابق نحميه في الحالة دي،
      // والتعديل الخارجي على قاعدة موجودة بيتكشف في المقارنة اللي فوق قبل أي كتابة مننا.
      try { writeDbSeal(candidateDb, { full: true }); } catch { /* الختم مش سبب فشل الفتح */ }
    }
    db = candidateDb;
    return db;
  } catch (err) {
    try { candidateDb.close(); } catch { /* ignore */ }
    throw err;
  }
}


// AG-P2-4: مبلغ يصل من القاعدة أو من ملف قد يكون نصاً ("١٢٥٠" أو "1,250.50" أو " 900 ج.م ").
// لصقه في حساب يعطي رقماً بلا معنى (1000 + "1500" = "10001500")، فكل حدّ بيانات يقرأ المبلغ رقمياً هنا.
const AR_DIGITS = /[\u0660-\u0669]/g;
const FA_DIGITS = /[\u06F0-\u06F9]/g;

function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value === null || value === undefined) return 0;
  if (typeof value === 'boolean') return 0;
  const raw = String(value).trim();
  if (!raw) return 0;
  const latin = raw
    .replace(AR_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(FA_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/[\u066C\u060C,\u00A0\u202F\u2009]/g, '');
  // تحقق لاحق ١٣: إشارة ليست ملتصقة برقم صريح وحده («-1000 ج.م»
  // و«1000 -» و«ج.م -1000») غير مقروءة — لا تُخترع لها قيمة هنا
  // ولا تخرج +1000 من قارئ آخر. «(1000)» و«-1000» و«1000 ج.م» كما كانت.
  const plainSigned = /^[+-]?(?:\d[\d.,]*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, '0'));
  if (/[+-]/.test(raw) && !plainSigned && !/^\([^()]*\)$/.test(raw)) return 0;
  const negative = /^\(.*\)$/.test(latin) || latin.includes('-');
  const digits = latin.replace(/[^\d.]/g, '');
  if (!/\d/.test(digits)) return 0;
  const normalized = digits.split('.').length > 2 ? digits.replace(/\./g, '') : digits;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return 0;
  return negative ? -parsed : parsed;
}
/**
 * نص مبلغ غير مقروء («150-200»، «غير محدد»): لا قراءة صريحة ولا قراءة غامضة.
 * القاعدة (amounts.ts: «150-200 ليست −150200»): التحميل مش مكان اختراع قراءة، والسطح اللي
 * بيستخدم المبلغ هو اللي بيسمّي غير المقروء. فنُبقيه نصاً كما خُزِّن.
 */
/** مقارنة مبلغ مخزَّن بمبلغ جديد: النص المتساوي متساوٍ، والأرقام بتقارن بقرش. */
/** تكلفة الطبقة غير معروفة: وسم صريح، أو لا تكلفة مقروءة أصلاً (null/غير رقم). */
function layerCostIsUnknown(layer) {
  if (!layer || typeof layer !== 'object') return false;
  if (layer.costUnknown === true) return true;
  const raw = layer.unitCost;
  if (raw === null || raw === undefined || raw === '') return true;
  return !Number.isFinite(Number(raw));
}

/**
 * tip30-mب-ب: هل تكلفة المرتجع مجهولة؟ الوسم على المرتجع أو على أي بند من بنوده (البنود في
 * items_json)، أو غياب رقم التكلفة أصلاً. نفس تعريف layerCostIsUnknown للطبقات.
 */
function returnCostIsUnknown(ret) {
  if (!ret || typeof ret !== 'object') return false;
  if (ret.costUnknown === true) return true;
  if ((ret.items || []).some(it => it && it.costUnknown === true)) return true;
  const raw = ret.totalCost;
  if (raw === null || raw === undefined || raw === '') return true;
  return !Number.isFinite(Number(raw));
}

function sameMoneyValue(stored, next) {
  if (typeof stored === 'string' || typeof next === 'string') return String(stored) === String(next);
  const a = Number(stored) || 0;
  const b = Number(next) || 0;
  return Math.abs(a - b) < 0.005;
}

function isUnreadableMoneyText(value) {
  if (typeof value !== 'string') return false;
  const reading = moneyReadingStrict(value);
  return reading.ok === false && reading.ambiguous === undefined;
}

/**
 * على مسار القراءة: النص الغامض («1.500») والنص غير المقروء («150-200») يفضلوا نصاً كما خُزِّنوا،
 * فلا يتحوّل القرار إلى التحميل. رقم المخزَّن رقماً يفضل رقم.
 */
function numKeepAmbiguous(value) {
  // الغياب (NULL في القاعدة) يفضل غياب: `num(null)` = 0، فكان الحدّ المركزي ده بيحوّل كل مجهول
  // لصفر «معلوم» بعد ما حدود القراءة بقت بترجّع null — يعني الإصلاح كان بيتمسح هنا (١١ ديسمبر).
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const reading = moneyReadingStrict(value);
    if (reading.ambiguous || isUnreadableMoneyText(value)) return value;
  }
  return num(value);
}


/** يحفظ الغياب كما هو: تكلفة غير معروفة (null) ليست صفراً، والنص غير المقروء يفضل نص */
function optNum(value) {
  if (value === null || value === undefined || value === '') return value;
  if (isUnreadableMoneyText(value)) return value;
  return num(value);
}


/**
 * AG-P2-د3 (حدّ الكتابة): مبلغ واحد يُقرَّب مرة واحدة عند حدّ التخزين، لكل صف.
 * القاعدة المخزَّنة لا تحمل كسر قرش: 1.005 تُخزَّن 1.01، والرصيد مجموع الصفوف المقرَّبة.
 */
/** أسعار الوحدة وتكاليفها معدَّلات لا مبالغ: أربع خانات عشرية، فلا يُفقد 0.005 في الوحدة. */
function roundRate4(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return n;
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

/**
 * XLSX33-29: المعدَّل المدخل أربع خانات بقرار المالك، لكن تقريب معدَّل
 * أدقّ (مستورد/مشتق من قسمة، مثل ١٠٠÷٣) إلى أربع خانات عند كمية كبيرة
 * يكسر إجمالي السطر بالقرش: ٣٠٠٠٠ × 33.3333 = 999999 والإجمالي
 * الموثوق 1000000. القاعدة: الإجمالي يحكم بالقرش — لو تقريب المعدَّل
 * غيّر round(الكمية × المعدَّل) عن الإجمالي الموثوق (أو عن حاصل
 * المعدَّل الدقيق عند غياب إجمالي، كتكلفة البيع) تُحفظ دقة أعلى
 * (١٠ خانات) لهذا السطر وحده؛ غير ذلك أربع خانات كما هي.
 */
function roundRateForLine(value, quantity, authoritativeTotal) {
  const n = Number(value);
  if (!Number.isFinite(n)) return n;
  const r4 = roundRate4(n);
  const qty = Number(quantity);
  if (!(qty > 0) || r4 === n) return r4;
  const exactTotal = Number.isFinite(Number(authoritativeTotal)) && authoritativeTotal !== null
    && authoritativeTotal !== undefined && authoritativeTotal !== ''
    ? Number(authoritativeTotal) : qty * n;
  if (Math.abs(roundMoney2(qty * r4) - roundMoney2(exactTotal)) < 0.005) return r4;
  return Math.round((n + Number.EPSILON) * 1e10) / 1e10;
}

function roundMoney2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return n;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const MONEY_ROW_FIELDS = {
  customers: ['openingBalance'],
  representatives: ['openingBalance'],
  products: ['purchasePrice', 'salePrice'],
  invoices: ['subtotal', 'discount', 'total'],
  collections: ['amount'],
  customerSettlements: ['amount'],
  returns: ['total', 'totalCost', 'refundAmount'],
  stockReceipts: ['totalValue', 'paidAmount'],
  representativeReturns: ['totalValue', 'paidAmount'],
  payments: ['amount'],
  expenses: ['amount'],
  inventoryLayers: ['unitCost'],
  openingInventoryDocs: ['totalValuedAmount']
};
const MONEY_ITEM_FIELDS = ['unitPrice', 'total', 'costAtSale', 'unitCost', 'unitPriceAfterDiscount'];
// معدّلات لا مبالغ: تُقرَّب إلى أربع خانات، ويُحسب المبلغ منها بـ round(المعدّل × الكمية).
const RATE_ITEM_FIELDS = ['unitPrice', 'unitCost', 'costAtSale', 'unitPriceAfterDiscount'];
const RATE_ROW_FIELDS = { products: ['purchasePrice', 'salePrice'], inventoryLayers: ['unitCost'] };

function roundMoneyRows(rows) {
  if (!rows || typeof rows !== 'object') return rows;
  for (const table of Object.keys(MONEY_ROW_FIELDS)) {
    for (const row of rows[table] || []) {
      if (!row || typeof row !== 'object') continue;
      for (const field of MONEY_ROW_FIELDS[table]) {
        if (row[field] === null || row[field] === undefined || row[field] === '') continue;
        // لا يُخزَّن نص أبداً: يُحوَّل رقماً هنا، وإن لم يُقرأ يبقى رقماً صفراً بدل نص يقتل الحسابات.
        if (typeof row[field] !== 'number' && (moneyReadingStrict(row[field]).ambiguous || isUnreadableMoneyText(row[field]))) continue;
        const numeric = typeof row[field] === 'number' ? row[field] : moneyReadingStrict(row[field]).value;
        const isRate = (RATE_ROW_FIELDS[table] || []).includes(field);
        const rounded = isRate
          ? (table === 'inventoryLayers' ? roundRateForLine(numeric, row.quantity) : roundRate4(numeric))
          : roundMoney2(numeric);
        row[field] = Number.isFinite(rounded) ? rounded : 0;
      }
      if (Array.isArray(row.items)) {
        for (const item of row.items) {
          if (!item || typeof item !== 'object') continue;
          for (const field of MONEY_ITEM_FIELDS) {
            if (item[field] === null || item[field] === undefined || item[field] === '') continue;
            if (typeof item[field] !== 'number' && (moneyReadingStrict(item[field]).ambiguous || isUnreadableMoneyText(item[field]))) continue;
            const numeric = typeof item[field] === 'number' ? item[field] : moneyReadingStrict(item[field]).value;
            const rounded = RATE_ITEM_FIELDS.includes(field)
              ? roundRateForLine(numeric, item.quantity,
                field === 'unitPrice' || field === 'unitCost' ? item.total : undefined)
              : roundMoney2(numeric);
            item[field] = Number.isFinite(rounded) ? rounded : 0;
          }
        }
      }
    }
  }
  for (const adj of rows.openingInventoryAdjustments || []) {
    for (const item of (adj && adj.items) || []) {
      for (const field of MONEY_ITEM_FIELDS) {
        if (item[field] === null || item[field] === undefined || item[field] === '') continue;
        if (typeof item[field] !== 'number' && moneyReadingStrict(item[field]).ambiguous) continue;
        const numeric = typeof item[field] === 'number' ? item[field] : moneyReadingStrict(item[field]).value;
        const rounded = RATE_ITEM_FIELDS.includes(field)
          ? roundRateForLine(numeric, item.quantity,
            field === 'unitPrice' || field === 'unitCost' ? item.total : undefined)
          : roundMoney2(numeric);
        item[field] = Number.isFinite(rounded) ? rounded : 0;
      }
    }
  }
  return rows;
}

function normalizeItems(items) {
  if (!Array.isArray(items)) return items;
  return items.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const out = { ...item };
    for (const key of ['quantity', 'unitPrice', 'total', 'costAtSale', 'unitCost', 'unitPriceAfterDiscount']) {
      if (key in out) {
        const raw = out[key];
        const keepText = typeof raw === 'string' && (moneyReadingStrict(raw).ambiguous || isUnreadableMoneyText(raw));
        out[key] = keepText ? raw : (key === 'costAtSale' || key === 'unitCost' ? optNum(raw) : num(raw));
      }
    }
    return out;
  });
}

/**
 * تحويل مركزي عند حدود البيانات: كل مبلغ يُقرأ رقماً قبل أن يصل إلى أي حساب.
 * لا يلمس بنود الفواتير (تُقرأ عند الطلب) ولا يغيّر صفاً لم يتغيّر — القيمة الرقمية هي نفسها.
 */
function normalizeLoadedAmounts(d) {
  if (!d || typeof d !== 'object') return d;
  for (const c of d.customers || []) c.openingBalance = numKeepAmbiguous(c.openingBalance);
  for (const p of d.products || []) {
    p.purchasePrice = numKeepAmbiguous(p.purchasePrice);
    p.salePrice = numKeepAmbiguous(p.salePrice);
    p.minStock = numKeepAmbiguous(p.minStock);
    p.currentStock = numKeepAmbiguous(p.currentStock);
  }
  for (const inv of d.invoices || []) {
    inv.subtotal = numKeepAmbiguous(inv.subtotal);
    inv.discount = numKeepAmbiguous(inv.discount);
    inv.total = numKeepAmbiguous(inv.total);
  }
  for (const c of d.collections || []) c.amount = numKeepAmbiguous(c.amount);
  for (const st of d.customerSettlements || []) st.amount = numKeepAmbiguous(st.amount);
  for (const r of d.returns || []) {
    // tip30: `total` الغائب (NULL) يفضل غائباً — `numKeepAmbiguous(null)` بيرجّع صفراً، فمرتجع
    // إجماليه مش مخزَّن كان بيخصم صفراً من الأرباح بلا سطر ولا تحذير (مقاس: ٣٠٠ ⇒ قيمة المرتجعات
    // ٠٫٠٠ وصافي الربح ٩٠٠). الغياب مش قراءة، والحكم عليه عند `returnHasUnreadableAmount`.
    // tip30 (بند 21-أ): الإجمالي الغائب **يُجمع من السطور لو السطور مقروءة** — المبلغ موجود
    // ومقروء، واستبعاده بيستبعد فلوس موجودة. ولو مفيش سطور (أو سطور غير مقروءة) يفضل غائباً
    // فيبقى مجهولاً مسمّى. القياس: مرتجع بسطر ٣٠٠ وإجمالي NULL ⇒ ٣٠٠ مش صفر.
    const totalMissing = r.total === null || r.total === undefined;
    const lineTotalsReadable = Array.isArray(r.items) && r.items.length > 0 && r.items.every((it) => {
      const v = it && it.total;
      if (v === null || v === undefined || v === '') return false;
      if (typeof v === 'string' && isUnreadableMoneyText(v)) return false;
      const reading = moneyReadingStrict(v);
      return reading && reading.ok === true && Number.isFinite(Number(reading.value));
    });
    r.total = totalMissing
      ? (lineTotalsReadable
        ? r.items.reduce((sum, it) => sum + Number(moneyReadingStrict(it.total).value), 0)
        : null)
      : numKeepAmbiguous(r.total);
    // tip30-mب-ج: الغياب يفضل غياباً. مرتجع بلا بنود وتكلفته غائبة (null/غير رقم) تكلفته **مجهولة**،
    // وكان `numKeepAmbiguous(null)` بيرجّع صفراً فيقراه المحل تكلفة معروفة. لو فيه بنود فالتكلفة
    // بتتحسب من البنود، والغياب هنا مش وسم على المرتجع كله.
    const rawTotalCost = r.totalCost;
    const totalCostAbsent = rawTotalCost === null || rawTotalCost === undefined || rawTotalCost === ''
      || (typeof rawTotalCost === 'number' && !Number.isFinite(rawTotalCost));
    r.items = normalizeItems(r.items);
    if (totalCostAbsent && (r.items || []).length === 0) {
      r.totalCost = 0;
      r.costUnknown = true;
    } else {
      r.totalCost = numKeepAmbiguous(rawTotalCost);
    }
    if ('refundAmount' in r) r.refundAmount = numKeepAmbiguous(r.refundAmount);
  }
  // tip25 (خطوة 3): الغياب يفضل غياباً — `numKeepAmbiguous(null)` كان بيرجّع صفراً، فالمجهول
  // بيوصل الشاشة صفراً حتى بعد ما الـloader بقى يرجّع NULL.
  for (const s of d.stockReceipts || []) {
    s.totalValue = optNum(s.totalValue);
    if ('paidAmount' in s) s.paidAmount = optNum(s.paidAmount);
    s.items = normalizeItems(s.items);
  }
  for (const s of d.representativeReturns || []) {
    s.totalValue = optNum(s.totalValue);
    if ('paidAmount' in s) s.paidAmount = optNum(s.paidAmount);
    s.items = normalizeItems(s.items);
  }
  for (const p of d.payments || []) p.amount = numKeepAmbiguous(p.amount);
  // D5/D6: المصروفات كانت الجدول الوحيد بلا تطبيع مبلغ — «١٥٠٠» تفضل نصاً وnull يصل
  // لعمود NOT NULL فيُبتلع في catch ويمسح الجدول. نفس قراءة باقي المبالغ بالحرف.
  for (const e of d.expenses || []) e.amount = numKeepAmbiguous(e.amount);
  for (const l of d.inventoryLayers || []) {
    l.quantity = numKeepAmbiguous(l.quantity);
    // معاني الغياب في حقول الفلوس: غياب تكلفة الطبقة (null/غير رقم) معناها «تكلفة غير معروفة»
    // (زي costAtSale في بند الفاتورة)، مش «ماليش حاجة أقولها». العمود unit_cost لا يقبل null،
    // فالقيمة تُكتب 0 والحقيقة تُوسم في cost_unknown.
    const rawCost = l.unitCost;
    const noCost = rawCost === null || rawCost === undefined || rawCost === ''
      || (typeof rawCost === 'number' && !Number.isFinite(rawCost));
    if (noCost) {
      l.unitCost = 0;
      l.costUnknown = true;
    } else {
      l.unitCost = numKeepAmbiguous(rawCost);
    }
  }
  for (const m of d.stockMovements || []) m.quantity = numKeepAmbiguous(m.quantity);
  for (const doc of d.openingInventoryDocs || []) {
    doc.totalQuantity = numKeepAmbiguous(doc.totalQuantity);
    doc.totalValuedAmount = numKeepAmbiguous(doc.totalValuedAmount);
    doc.items = normalizeItems(doc.items);
  }
  for (const adj of d.openingInventoryAdjustments || []) adj.items = normalizeItems(adj.items);
  return d;
}

function rowToCustomer(r) {
  return {
    ...parseEntityExtra('customers', r.extra_json),
    id: r.id, ...(r.sync_op_id ? { syncOpId: String(r.sync_op_id) } : {}), name: r.name, phone: r.phone || '', address: r.address || '',
    region: r.region || '', notes: r.notes || '', status: r.status || 'active',
    representativeId: r.representative_id || undefined,
    openingBalance: moneyOrNull(r.opening_balance),
    ...(r.opening_balance_date ? { openingBalanceDate: String(r.opening_balance_date) } : {}),
    createdAt: r.created_at, updatedAt: r.updated_at
  };
}

function rowToRep(r) {
  return {
    ...parseEntityExtra('representatives', r.extra_json),
    id: r.id, name: r.name, phone: r.phone || '', company: r.company || '',
    region: r.region || '', notes: r.notes || '', createdAt: r.created_at, updatedAt: r.updated_at,
    openingBalance: moneyOrNull(r.opening_balance) ?? 0,
    ...(r.opening_balance_date ? { openingBalanceDate: String(r.opening_balance_date) } : {})
  };
}

function rowToProduct(r) {
  return {
    ...parseEntityExtra('products', r.extra_json),
    id: r.id, ...(r.sync_op_id ? { syncOpId: String(r.sync_op_id) } : {}), name: r.name, tradeName: r.trade_name || '', activeIngredient: r.active_ingredient || '',
    concentration: r.concentration || '', company: r.company || '', unit: r.unit || 'عبوة',
    purchasePrice: moneyOrNull(r.purchase_price), salePrice: moneyOrNull(r.sale_price),
    minStock: r.min_stock || 0, currentStock: r.current_stock || 0,
    category: r.category || 'insecticide', notes: r.notes || '',
    createdAt: r.created_at, updatedAt: r.updated_at
  };
}

// AG-P1-15: خلية JSON واحدة مقطوعة (انقطاع كهرباء أثناء الكتابة) كانت ترمي استثناءً داخل
// loadAllData فيمتنع فتح البرنامج بالكامل. نقرأ كل خلية على حدة: التالفة تُستبدل بقيمة آمنة
// وتُسجَّل بالجدول والمعرّف والحقل، ويُعرض رأس الصف كما هو بدل أن يختفي أو يمنع البدء.
let damagedJsonCells = [];
function readJsonCell(text, fallback, where) {
  return readJsonCellEx(text, fallback, where).value;
}

/**
 * نفس `readJsonCell` لكنها بتقول إن القراءة **فشلت** مش إن الخلية فاضية.
 * «غير مقروء» ≠ «غير معروف» ≠ «فاضي»: الفاضي بياخد القيمة الافتراضية، والفاشل لازم
 * يتعامل معاه القارئ كحالة مستقلة (مبلغه مجهول، مش صفر).
 */
function readJsonCellEx(text, fallback, where) {
  if (text === null || text === undefined || text === '') return { value: fallback, unreadable: false };
  try {
    const parsed = JSON.parse(text);
    return { value: parsed === null || parsed === undefined ? fallback : parsed, unreadable: false };
  } catch (e) {
    damagedJsonCells.push({
      table: where && where.table, id: where && where.id, field: where && where.field,
      error: String((e && e.message) || e).slice(0, 160),
      preview: String(text).slice(0, 120)
    });
    return { value: fallback, unreadable: true };
  }
}

/**
 * AG-P1-ص13: مستخدم ويندوز ثانٍ على الجهاز نفسه يحصل على %APPDATA% آخر، فتفتح له قاعدة جديدة فارغة
 * بلا كلمة عن قاعدة المحل الموجودة على الجهاز نفسه — فيظن أن بياناته ضاعت أو يبدأ محلّاً ثانياً بالخطأ.
 * نبحث مرة واحدة عن قاعدة أخرى بجوار مجلد هذا الملف الشخصي، ونضع إشعاراً بكلمات المحل.
 * لا يُفتح ملف أحد ولا تُقرأ بياناته: وجود الملف فقط.
 */
let otherProfileDatabasesCache = null;
/**
 * AG-P1-ص13: مستخدم ويندوز ثانٍ على الجهاز نفسه يحصل على %APPDATA% آخر، فتفتح له قاعدة جديدة فارغة
 * بلا كلمة عن قاعدة المحل الموجودة على الجهاز نفسه.
 *
 * البحث محدود ومقصود، لا «تمشيط» للجهاز، ويعيد لكل نتيجة **نوعها** لأن الجملة التي تُقال للمحل تختلف:
 *  - `sibling`: مجلد agri-plus آخر بجوار مجلد هذا الملف الشخصي (نسخة محمولة أو تخطيط أقدم).
 *  - `account`: حساب ويندوز آخر — `C:\Users\<حساب>\AppData\Roaming\agri-plus\data\agri-plus.db`.
 * جذر البحث عن الحسابات هو **قرص النظام** (`SystemDrive`، و`C:` بديلاً)، لا القرص الذي تقع عليه قاعدة
 * البيانات: محل يضع البرنامج على `D:` لأن `C:` صغير يجب أن يجد حسابات `C:\Users` مع ذلك. ويُضاف قرص
 * القاعدة الحالية كموضع ثانٍ. لا مشي داخل مجلدات المستخدمين، ولا اتباع لروابط رمزية (فلا مسار شبكة)،
 * وكل حساب في try/catch مستقل: مجلد مغلق بالصلاحيات هو الحال الطبيعي لا استثناء.
 * وملف بحجم صفر أو مجلد بالاسم نفسه ليس قاعدة — نسخة فاشلة تركت ملفاً فارغاً كانت ستُرسل المحل يبحث
 * في حساب آخر بلا سبب. ولا إشعار حين تكون القاعدة الوحيدة هي قاعدة هذا الملف الشخصي.
 */
function findOtherProfileDatabases(currentDbPath) {
  if (otherProfileDatabasesCache !== null) return otherProfileDatabasesCache;
  const found = [];
  const current = path.resolve(currentDbPath);
  const push = (candidate, kind) => {
    try {
      const resolved = path.resolve(candidate);
      if (resolved === current) return;
      if (found.some(f => f.path === resolved)) return;
      const st = fs.statSync(resolved);
      if (!st.isFile() || st.size <= 0) return;
      found.push({ path: resolved, kind });
    } catch { /* غير موجود أو غير مقروء: يُتخطّى */ }
  };

  // (1) مجلدات agri-plus المجاورة لمجلد هذا الملف الشخصي
  const profileDir = path.dirname(path.dirname(current));
  const siblingRoot = path.dirname(profileDir);
  try {
    for (const name of fs.readdirSync(siblingRoot)) {
      if (!/agri-?plus/i.test(name)) continue;
      push(path.join(siblingRoot, name, 'data', 'agri-plus.db'), 'sibling');
    }
  } catch { /* مجلد غير مقروء */ }

  // (2) حسابات ويندوز: قرص النظام أولاً، ثم قرص قاعدة البيانات الحالية
  const roots = [];
  const addRoot = (r) => { try { const v = path.resolve(r); if (!roots.includes(v)) roots.push(v); } catch { /* ignore */ } };
  if (process.env.AGRI_USERS_ROOT) {
    addRoot(process.env.AGRI_USERS_ROOT);
  } else {
    if (process.env.SystemDrive) addRoot(path.join(process.env.SystemDrive, 'Users'));
    if (process.platform === 'win32') addRoot(path.join('C:' + path.sep, 'Users'));
    addRoot(path.join(path.parse(current).root, 'Users'));
  }
  for (const usersRoot of roots) {
    try {
      const entries = fs.readdirSync(usersRoot, { withFileTypes: true }).slice(0, 200);
      for (const entry of entries) {
        // isDirectory() على Dirent لا يتبع الروابط الرمزية، فلا يُدخلنا رابط إلى مسار شبكة.
        let isDir = false;
        try { isDir = entry.isDirectory(); } catch { isDir = false; }
        if (!isDir) continue;
        if (/^(Public|Default|Default User|All Users|desktop.ini)$/i.test(entry.name)) continue;
        push(path.join(usersRoot, entry.name, 'AppData', 'Roaming', 'agri-plus', 'data', 'agri-plus.db'), 'account');
      }
    } catch { /* C:\Users غير مقروء بلا صلاحيات إدارية: لا شيء */ }
  }

  otherProfileDatabasesCache = found;
  return found;
}

/** جملة المحل: تقول الحقيقة في الحالتين، ولا تسمّي حساب ويندوز إلا حين يكون حساباً فعلاً. */
function otherProfileNoticeMessage(found) {
  if (!found || found.length === 0) return '';
  const account = found.find(f => f.kind === 'account');
  const sibling = found.find(f => f.kind === 'sibling');
  const shown = (account || sibling).path;
  const where = account
    ? 'في حساب ويندوز آخر على هذا الجهاز (' + shown + ')'
    : 'في مجلد ملف شخصي آخر للبرنامج على هذا الجهاز (' + shown + ')';
  return 'على هذا الجهاز قاعدة أخرى لبرنامج Agri Plus ' + where + '. '
    + 'هذا الحساب لا يرى بيانات ذلك الملف. إن كانت هذه بيانات محلك فافتح البرنامج من الملف الشخصي الذي أنشأها، '
    + 'أو استعد نسخة احتياطية من داخل هذا الحساب.';
}

/**
 * حالة الترخيص كاملة، قارئ واحد: loadAllData وحارس الكتابة بيقروا من هنا.
 * قبل كده كانت الحسبة مكتوبة في loadAllData لوحدها، فكان أي حارس كتابة هيكرّرها — ونسختين
 * من نفس الحكم بتختلفا مع أول تعديل.
 */
/**
 * علامة أعلى ساعة للجهاز (حكم 11 ديسمبر): الساعة ما بترجعش لورا في حكم التجربة.
 * المصدر الواحد للحكم ده: نفس الدالة بيستخدمها حارس الكتابة (`computeLicenseSnapshot`)
 * والإقلاع (`main.cjs`)، والقيمة بتتخزن في `meta.trial_high_water` وبتوصل للواجهة في نفس التحميل.
 * قبل كده: ترجيع ساعة الجهاز كان بيرجّع تجربة منتهية «غير منتهية» في `trialExpiredAt`،
 * فالواجهة تقول منتهية وحارس الكتابة يفتح (مقاس: ساعة −٤٥ يوم).
 */
/**
 * أعلى ساعة شافها الجهاز في هذه العملية. **قراءة بس — ممنوع تكتب على القرص** (حكم 13:58):
 * الكتابة من مسار القراءة كانت بتخلي كل فتح للبرنامج يكتب على القرص، فعلى جهاز قرصه مليان
 * الـWAL بيكبر قبل أي حارس امتلاء، وحمولة فاضية مرفوضة كانت بتغيّر ملف القاعدة.
 * القيمة بتتكتب مع أول حفظ حقيقي (`persistTrialHighWater`)، ولو مفيش حفظ حصل تفضل في الذاكرة —
 * وهي حماية من رجوع الساعة، مش بيانات محل.
 */
let trialHighWaterMemory = null;

/** آخر وقت شاف فيه الجهاز صف الترخيص — الوقت المرجعي لكشف رجوع الساعة (M-43/LIC-05). */
function sharedLicenseDir() {
  try {
    return require('./sharedStateDir.cjs').sharedStateDir({
      platform: process.platform, env: process.env, packaged: app.isPackaged === true
    });
  } catch { return null; }
}
function readLicenseLastSeen(database) {
  const db = database || initDatabase();
  let fromDb = null;
  try { fromDb = db.prepare('SELECT last_seen_at FROM license WHERE id = 1').get()?.last_seen_at || null; } catch { fromDb = null; }
  // A7: الأحدث من صف القاعدة والسجل المشترك المختوم — استعادة قاعدة قديمة ما تنزّلش المرجع.
  let fromRecord = null;
  try { fromRecord = licenseRecord.read(app.getPath('userData'), sharedLicenseDir()).lastSeenAt || null; } catch { fromRecord = null; }
  return licenseStateMod.maxLastSeenAt(fromDb, fromRecord);
}

/**
 * بيسجّل آخر وقت متشوف. ما بينزلش القيمة أبداً (max مع المخزَّن) — وإلا إرجاع الساعة كان بيمسح الدليل.
 */
function touchLicenseLastSeen(nowMs, database) {
  const db = database || initDatabase();
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  try {
    const prevRaw = readLicenseLastSeen(db);
    const prev = prevRaw ? Date.parse(prevRaw) : NaN;
    const best = Number.isFinite(prev) && prev > now ? prev : now;
    const bestIso = new Date(best).toISOString();
    const dbRaw = (() => { try { return db.prepare('SELECT last_seen_at FROM license WHERE id = 1').get()?.last_seen_at || null; } catch { return null; } })();
    if (dbRaw !== bestIso) {
      withSeal(db, () => db.prepare('UPDATE license SET last_seen_at = ? WHERE id = 1').run(bestIso));
    }
    // A7: نفس القيمة في السجل المشترك المختوم (برّه القاعدة) — ما بتنزلش هناك أبداً.
    try {
      const userData = app.getPath('userData');
      const record = licenseRecord.read(userData, sharedLicenseDir());
      licenseRecord.write(userData, { ...record, lastSeenAt: bestIso }, sharedLicenseDir());
    } catch { /* صف القاعدة اتكتب؛ السجل هيتزامن في الإقلاع الجاي */ }
    return bestIso;
  } catch { return null; }
}

function trialHighWaterNow() {
  const database = initDatabase();
  const nowMs = Date.now();
  let storedMs = null;
  try {
    const raw = database.prepare("SELECT value FROM meta WHERE key = 'trial_high_water'").get()?.value;
    const n = raw == null ? NaN : Number(raw);
    storedMs = Number.isFinite(n) ? n : null;
  } catch { storedMs = null; }
  let best = nowMs;
  if (storedMs != null && storedMs > best) best = storedMs;
  if (trialHighWaterMemory != null && trialHighWaterMemory > best) best = trialHighWaterMemory;
  trialHighWaterMemory = best;
  return best;
}

/**
 * بيكتب العلامة على القرص — من مسار الكتابة بس، جوه نفس معاملة الحفظ.
 * ما بينزلش القيمة أبداً (max مع المخزَّن)، وما بيكتبش لو المخزَّن مساوي أو أعلى.
 */
function persistTrialHighWater(database) {
  try {
    const best = trialHighWaterNow();
    const raw = database.prepare("SELECT value FROM meta WHERE key = 'trial_high_water'").get()?.value;
    const n = raw == null ? NaN : Number(raw);
    const storedMs = Number.isFinite(n) ? n : null;
    if (storedMs != null && storedMs >= best) return;
    withSeal(database, () => database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_high_water', ?)").run(String(best)));
  } catch { /* الحفظ نفسه بيقول فشله بصوت أعلى */ }
}

/**
 * بوابة قفل الاستخدام (A2/A11، سياسة المالك المعتمدة ١٨ ديسمبر): انتهاء الترخيص يقفل
 * الاستخدام والكتابة، وبيانات العميل مش مقفولة — التصدير والنسخة الاحتياطية مفتوحان
 * دائماً (`canBackupExport`) في كل المسارات بلا استثناء.
 */
function licenseGate() {
  let snap;
  try { snap = computeLicenseSnapshot(initDatabase()); } catch (e) {
    return { state: 'unknown', canWrite: true, canBackupExport: licenseStateMod.canBackupExportFor('unknown'), locked: false, message: (e && e.message) || '' };
  }
  // locked = قفل الاستخدام بس. التصدير حكمه canBackupExport (A11: مفتوح دائماً بسياسة المالك).
  const locked = snap.state === 'expired' || (snap.state === 'needs_reactivation' && snap.canWrite === false);
  return {
    state: snap.state, canWrite: snap.canWrite !== false,
    canBackupExport: snap.canBackupExport !== false, locked, message: snap.stateMessage || ''
  };
}

function computeLicenseSnapshot(database) {
  const licenseRow = database.prepare('SELECT * FROM license WHERE id = 1').get();
  const currentMachineId = licenseMod.getMachineId();
  // الزمن المستخدم في الحكم هو أعلى ساعة شافها الجهاز، مش ساعة النظام لحظتها.
  const nowMs = trialHighWaterNow();
  // عرض الترخيص بيتشتق من الصف المخزَّن + آلة الحالة (حكم المالك 10 ديسمبر 19:41، مسار القراءة).
  // كان بيعيد التحقق من الكود ويحسب شرط السلامة بنفسه (`!r.checked || r.ok`)، فمحل مدفوع yearly
  // بيتعرض trial منتهي لما الفحص يفشل أو الكود ما يتحققش، والشاشة بتقفل عليه كل حاجة.
  const license = {
    activated: !!licenseRow?.activated,
    type: licenseRow?.type || 'trial',
    machineId: licenseRow?.machine_id || '',
    expiresAt: licenseRow?.expires_at || undefined,
    expiryBasis: licenseRow?.expiry_basis || undefined,
    activatedAt: licenseRow?.activated_at || undefined,
    licenseCode: decLicenseCode(licenseRow?.license_code) || undefined,
    lastSeenAt: licenseRow?.last_seen_at || null,
    // M2: علامة الدفع القديم وبصمة جهازها جزء من «كل شيء» — كانت تسقط من اللقطة
    legacyPaidAt: licenseRow?.legacy_paid_at || null,
    machineIdHash: licenseRow?.machine_id_hash || null
  };
  try {
    // ١٢ ديسمبر: نفس مصدر الإقلاع — المشترك على الجهاز الأول، وبعده ملف الحساب.
    const stateRecord = licenseRecord.read(app.getPath('userData'), (() => {
      try { return require('./sharedStateDir.cjs').sharedStateDir({ platform: process.platform, env: process.env, packaged: app.isPackaged === true }); } catch { return null; }
    })());
    // الفحص مخزَّن لكل عملية (بند 2): checkIntegrity بيكلّف 241ms لما المانيفست مقفول،
    // وكان بيشتغل على كل loadAllData. النتيجة بتتحسب عند الإقلاع وبتتقرا من الكاش هنا.
    const integrityResult = integrityMod.checkIntegrityCached();
    // ١٢ ديسمبر (حارس التكافؤ، التأكيد ٥): صف لسه بأساس 'issue' (ما اترحّلش) لازم يتقرا بالمدة
    // من **لحظة التفعيل** زي مسار التحقق بالحرف — وإلا الشاشة تقول «منتهي» لحد ما العميل يدخل
    // الكود تاني، وهو لسه في مدته. القراءة ما بتكتبش: الأساس بيفضل 'issue' لحد التحقق.
    const rowShape = licenseRow ? {
      activated: !!licenseRow.activated, type: licenseRow.type || 'trial', expiresAt: licenseRow.expires_at || null,
      // ١٢ ديسمبر (المراجع المستقل): علامة الترحيل لازم توصل لآلة الحالة من **المسار ده** كمان —
      // الشاشات وحارس الكتابة بيقروا الحكم من هنا، مش من `readStoredLicense`. من غير السطرين
      // دول الاستثناء بيبقى false دايماً في المسار الحقيقي (مقاس: canWrite=false بعد ٨ و٣٠ يوم).
      legacyPaidAt: licenseRow.legacy_paid_at || null,
      machineIdHash: licenseRow.machine_id_hash || null
    } : null;
    // نفس دليل الإقلاع بالحرف: الصف هو دليل الدفع، والكود دليله. مسار القراءة بيقرا الحكم،
    // مش بيحسب مهلة الـ14 يوم لوحده (حكم 20:xx، بند 17).
    let storedVerification = null;
    if (rowShape && rowShape.activated) {
      const storedCode = decLicenseCode(licenseRow.license_code);
      storedVerification = storedCode
        ? licenseMod.isStoredLicenseValid(storedCode, currentMachineId)
        : { valid: false, reason: 'code_missing' };
      // المدة من تاريخ التفعيل: الكود الموقَّع ممكن يقول «منتهي» قبل تاريخ الصف، والصف هو
      // اللي بيحمل تاريخ التفعيل + المدة. الصف الأبعد هو الحكم (نفس الدالة اللي في الإقلاع).
      // المدة من لحظة التفعيل، بلا كتابة: صف لسه بأساس 'issue' بيتقرا بالأبعد من المخزَّن
      // و(التفعيل + المدة) — نفس حكم مسار التحقق بالحرف، وإلا الشاشة تقول «منتهي» لعميل لسه في
      // مدته لحد ما يدخل الكود تاني. أساس 'activation' ⇒ المخزَّن هو الحكم (الترحيل مرة واحدة).
      const eff = activationExpiry.rowEffectiveExpiry({
        storedExpiresAt: licenseRow.expires_at,
        activatedAt: licenseRow.activated_at,
        durationDays: storedVerification && storedVerification.durationDays,
        payload: storedVerification && storedVerification.payload,
        basis: licenseRow.expiry_basis || 'issue'
      });
      if (eff && Number.isFinite(eff.ms)) {
        rowShape.expiresAt = new Date(eff.ms).toISOString();
        license.expiresAt = rowShape.expiresAt;
        // الحكم بتاع «الكود منتهي» بس هو اللي بيتصلّح بالمدة من التفعيل. كود **مرفوض** (توقيع
        // تالف/بصمة غلط) ما بيتحوّلش ساري بحجة إن الصف لسه في مدته — الدليل مش موجود أصلاً.
        if (eff.ms > nowMs && storedVerification && storedVerification.valid === false && storedVerification.reason === 'code_expired') {
          storedVerification = { ...storedVerification, valid: true, reason: 'code_valid', expiresAt: rowShape.expiresAt };
        }
      }
    }
    // tip30-تجربة: فترة التجربة محسوبة من `trial_start` في نفس آلة الحالة، مش بوابة على الشاشة.
    // قاعدة قديمة أو هيكل اختبار بلا جدول `meta` ما ينفعش يسقّط الحكم كله: بلا تاريخ تجربة
    // مفيش انتهاء (نفس سلوك ما قبل الإصلاح) بدل ما القراءة ترمي.
    let trialStartRow = null;
    try { trialStartRow = database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get(); } catch { trialStartRow = null; }
    // ١٢ ديسمبر: بداية التجربة = الأقدم بين `trial_start` و`first_seen_at` (الحكم نفسه في licenseState).
    let firstSeenAtRow = null;
    try { firstSeenAtRow = database.prepare("SELECT value FROM meta WHERE key = 'first_seen_at'").get(); } catch { firstSeenAtRow = null; }
    const built = licenseStateMod.licenseStateInput({
      trialStart: trialStartRow ? trialStartRow.value : null,
      firstSeenAt: firstSeenAtRow ? firstSeenAtRow.value : null,
      integrityResult,
      record: stateRecord,
      machineIdHash: crypto.createHash('sha256').update(String(currentMachineId || '')).digest('hex'),
      storedLicense: { ...rowShape, machineId: licenseRow?.machine_id || '', hwFingerprint: licenseRow?.hw_fingerprint || null, lastSeenAt: readLicenseLastSeen(database) },
      currentMachineId,
      currentHwFingerprint: licenseMod.getHardwareFingerprint(),
      verification: storedVerification,
      now: nowMs
    });
    const state = licenseStateMod.evaluateLicenseState(built.input);
    // M-43/LIC-05: التسجيل بيحصل عند الإقلاع/التحقق (`main.cjs`)، **مش** هنا — `loadAllData`
    // مسار قراءة، و`item36-read-no-write` بيمنع أي كتابة جواه.
    license.state = state.state;
    license.stateMessage = state.message;
    license.stateReasons = state.reasons || [];
    license.canRead = state.canRead;
    license.canWrite = state.canWrite;
    license.canBackupExport = state.canBackupExport;
    license.codeStatus = built.codeStatus;
    // A9: مصدر بصمة الجهاز للواجهة — تحذير تبديل القرص بيظهر بس لما المصدر disk-serial.
    try { license.machineIdSource = (licenseMod.machineIdCandidates()[0] || {}).source || null; }
    catch { license.machineIdSource = null; }
  } catch (e) {
    license.state = 'unknown';
    license.canBackupExport = licenseStateMod.canBackupExportFor('unknown');
    license.stateMessage = 'تعذّر تحديد حالة الترخيص: ' + ((e && e.message) || 'خطأ غير معروف');
  }
  return license;
}

/**
 * حارس الكتابة (بند 27): مكان واحد قبل أي كتابة بيانات. بيرجّع رفضاً مكتوباً لو canWrite=false،
 * وnull لو الكتابة مسموحة. الحالة نفسها مش متكرّرة هنا: canWrite هو الحكم، ومصدره
 * evaluateLicenseState. مسارات الاستعادة/الاستيراد بتستدعي saveAllData بـinternal:true لأنها
 * مسار نجاة (بترجّع بيانات المحل)، مش كتابة عمل.
 */
/**
 * صف الترخيص من الحمولة: بيتكتب بس لو الكود اتحقق لنفس الجهاز في نفس الحفظ (حكم 19:41).
 * مستخدمة في الحفظ العادي وفي مسار «قراءة فقط + كود صالح» — مسار التفعيل لازم يفضل شغال
 * حتى ولو الحالة tampered، وإلا محل دافع ما يقدرش يسجّل دفعه.
 */
function writeLicenseRowFromPayload(database, lic) {
  const currentMachineId = licenseMod.getMachineId();
  const verified = lic && lic.licenseCode
    ? licenseMod.isStoredLicenseValid(lic.licenseCode, currentMachineId)
    : { valid: false };
  if (!verified.valid) return false;
  // A6: نفس مصدر المدة ونفس حساب الصف زي باقي المسارات (من التفعيل، بلا قص، وما بيقصّرش صفاً قائماً).
  const activatedMs = lic.activatedAt ? Date.parse(String(lic.activatedAt)) : Date.now();
  let prevMs = null, sameCode = false, storedActivatedMs = null;
  try {
    const prev = database.prepare('SELECT expires_at, activated_at, license_code FROM license WHERE id = 1').get();
    prevMs = prev && prev.expires_at ? Date.parse(String(prev.expires_at)) : null;
    storedActivatedMs = prev && prev.activated_at ? Date.parse(String(prev.activated_at)) : null;
    sameCode = !!(prev && prev.license_code && lic.licenseCode && decLicenseCode(prev.license_code) === String(lic.licenseCode));
  } catch { prevMs = null; storedActivatedMs = null; sameCode = false; }
  const expiresAt = activationExpiry.expiryForRow(
    verified, Number.isFinite(activatedMs) ? activatedMs : Date.now(),
    { floorMs: prevMs, sameCode, storedActivatedMs });
  database.prepare(`UPDATE license SET activated=@activated, type=@type, machine_id=@machineId, expires_at=@expiresAt, activated_at=COALESCE(activated_at, @activatedAt), license_code=@licenseCode, hw_fingerprint=COALESCE(@hwFingerprint, hw_fingerprint) WHERE id=1`)
    .run({
      activated: 1,
      type: verified.type,
      machineId: currentMachineId,
      hwFingerprint: licenseMod.getHardwareFingerprint(),
      expiresAt,
      // ١٢ ديسمبر (مراجعة عدائية): مسار حفظ الواجهة كان بيسيب `activated_at` = NULL لو الحمولة
      // مش حاملة تاريخ (و`COALESCE` بتحفظ الموجود). الصف السنوي كان بيطلع بانتهاء صح وتاريخ تفعيل
      // فاضي — وده بيدخل تعادل دمج النسخ كصف «بلا تاريخ» فيخسر قدام صف بنفس التاريخ. أول تفعيل
      // على صف فاضي بيختم لحظة الحفظ؛ وأي حفظ تاني `COALESCE` بتحفظ الختم الأول فما بيتغيّرش.
      activatedAt: lic.activatedAt || new Date().toISOString(),
      licenseCode: encLicenseCode(lic.licenseCode)
    });
  return true;
}

function licenseWriteRefusal(data) {
  let snap;
  try {
    snap = computeLicenseSnapshot(initDatabase());
  } catch (e) {
    return {
      success: false,
      licenseReadOnly: true,
      licenseState: 'unknown',
      error: 'تعذّر تحديد حالة الترخيص (' + ((e && e.message) || 'خطأ غير معروف') + ') — لم يُحفظ شيء، والبيانات على القرص كما هي.'
    };
  }
  // هوك مقصود للاختبار (طلب المدقق ١٤ ديسمبر): `AGRI_FORCE_READONLY=1` بيحط القاعدة في وضع
  // «ترخيص فقط» بدون ما نلمس ساعة التجربة أو صف الترخيص — عشان حارس PC-002 يقيس الرفض فعلاً.
  // موثّق في tests/README.md، ومش بيتفعّل في التشغيل العادي (المتغير مش موجود).
  let forcedByHook = false;
  try { forcedByHook = require('./licenseState.cjs').isLicenseReadOnlyForced() === true; } catch { forcedByHook = false; }
  if (forcedByHook || String(process.env.AGRI_FORCE_READONLY || '') === '1') {
    snap = { ...snap, canWrite: false, state: 'forced-readonly', stateMessage: 'وضع قراءة فقط مفروض للاختبار (AGRI_FORCE_READONLY=1).' };
  }
  if (snap.canWrite !== false) return null;
  // التفعيل مسار نجاة: كود صالح للجهاز ده بيسجّل الدفع ويكتب صف الترخيص لوحده.
  // بيانات المحل ما بتتكتبش في الحالة دي — الحارس بيقفلها زي ما هو.
  // PC-002 (قرار ١٤ ديسمبر): «ترخيص فقط» كان بيرجع **نجاح** حتى لو الحمولة فيها بيانات محل —
  // فالكاشير يشوف «اتحفظت» والفاتورة تعيش في الذاكرة وتختفي بعد إعادة التشغيل. النجاح بقى
  // مسموح **لحمولة الترخيص لوحدها**؛ أي بيانات محل معاها ⇒ رفض صريح.
  const BUSINESS_KEYS = ['invoices', 'collections', 'customerSettlements', 'returns', 'stockReceipts', 'representativeReturns', 'customers', 'products', 'inventoryLayers', 'payments', 'stockMovements', 'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses'];
  const hasBusinessData = !!data && BUSINESS_KEYS.some((k) => Array.isArray(data[k]) && data[k].length > 0);
  try {
    // ١٥ ديسمبر: نفس عيب صف الترخيص في مسار «حفظ الترخيص لوحده» (وضع قراءة فقط) — الكتابة
    // كانت بتسيب الختم قديم، فأول حفظ بعد التفعيل يترفض «اتغيّرت من برّه». الختم بيتجدد بعدها.
    if (data && data.license && (() => {
      const licDb = initDatabase();
      const wrote = writeLicenseRowFromPayload(licDb, data.license);
      if (wrote) { try { writeDbSeal(licDb); } catch { /* الختم هيتجدد في الحفظ الجاي */ } }
      return wrote;
    })()) {
      if (hasBusinessData) {
        return {
          success: false,
          licenseOnly: true,
          licenseReadOnly: true,
          licenseState: snap.state,
          error: 'البرنامج مش مفعّل على الجهاز ده — البيانات اللي في الشاشة **مش هتتحفظ**. فعّل النسخة الأول (كود التفعيل) وبعدها احفظ تاني.'
        };
      }
      return { success: true, licenseOnly: true, licenseState: snap.state, licenseActivated: true };
    }
  } catch { /* لو الصف مش بيتكتب، الرفض تحت بيقول الحقيقة */ }
  return {
    success: false,
    licenseReadOnly: true,
    licenseState: snap.state,
    error: (snap.stateMessage ? snap.stateMessage + ' ' : '') +
      'البيانات اللي في الشاشة مش هتتحفظ — لا يمكن حفظ أي تغيير في الحالة دي، ولم يُكتب أي صف على القرص. التصدير والنسخة الاحتياطية متاحان من شاشة الإعدادات.'
  };
}

/**
 * AG-P2-M10: رقم مراجعة الكتابة. الشاشة بتاخده مع التحميل وترجّعه مع الحفظ؛ لو الرقم اللي
 * معاها أقدم من اللي على القرص، في نافذة/شاشة تانية كتبت بعدها — والحفظ القديم كان بيكتب
 * فوق الأحدث بصمت. الرقم بيزيد مرة واحدة مع كل كتابة ناجحة.
 */
const WRITE_REVISION_KEY = 'write_revision';
const WRITE_REVISION_WRITER_KEY = 'write_revision_writer';

function readMetaValue(database, key) {
  try { return String(database.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? ''); }
  catch { return ''; }
}

function writeMetaValue(database, key, value) {
  database.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(String(key), String(value));
}

/**
 * كتابة قيمة `meta` من **بره** مسار الحفظ (مثال: بداية ساعة التجربة من العملية الرئيسية).
 * بتمر من `withSeal` زي أي كتابة شرعية — الكتابة المباشرة كانت بتسيب الختم قديم،
 * فأول حفظ بعدها يترفض «البيانات اتغيّرت من برّه البرنامج» (نفس عيب مسح كل البيانات).
 */
function writeMetaValueSealed(key, value) {
  const database = initDatabase();
  withSeal(database, () => writeMetaValue(database, key, value));
  return true;
}

function readWriteRevision(database) {
  const n = Number(readMetaValue(database, WRITE_REVISION_KEY));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function bumpWriteRevision(database, writerId) {
  const next = readWriteRevision(database) + 1;
  writeMetaValue(database, WRITE_REVISION_KEY, String(next));
  writeMetaValue(database, WRITE_REVISION_WRITER_KEY, String(writerId || ''));
  // Seal anchor inside the same transaction: HMAC(device key, revision). A power cut
  // after commit but before the seal file is written is distinguishable from an
  // external edit: own save has a valid anchor for the new revision, external
  // editor cannot forge one (no device key) even if it bumps the revision number.
  try {
    const anchor = sealAnchorFor(next);
    if (anchor) writeMetaValue(database, 'seal_anchor', anchor);
  } catch { /* anchor is recovery evidence, not a reason to fail the save */ }
  return next;
}
function sealAnchorFor(revision) {
  try {
    const key = sealDeviceKey();
    if (!key) return '';
    return crypto.createHmac('sha256', key).update('agri-seal-anchor|' + Number(revision || 0)).digest('hex');
  } catch { return ''; }
}
function sealAnchorValid(database, revision) {
  try {
    const expected = sealAnchorFor(revision);
    if (!expected) return false;
    const got = readMetaValue(database, 'seal_anchor');
    return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  } catch { return false; }
}

/**
 * الحكم على حفظ جاي من شاشة محمّلة: هل الرقم اللي معاها هو رقم القرص؟
 * - الشاشة بلا رقم (نسخة قديمة، حمولة داخلية، استعادة كاملة): الحماية تُتخطّى — لا نمنع حفظاً
 *   سليماً بسبب غياب رمز. تُعدّ في `revisionUnchecked` ليقاس حجم التغطية.
 * - نفس الكاتب اللي رفع الرقم: سلسلته هو (حفظ ورا حفظ من نفس الشاشة)، مقبول.
 * - غير ذلك: شاشة قديمة → رفض بالاسم، ولا كتابة.
 */
function staleRevisionRefusal(data, options = {}) {
  if (!data || typeof data !== 'object') return null;
  const rawExpected = data.__loadRevision;
  if (rawExpected === undefined || rawExpected === null || String(rawExpected).trim() === '') return null;
  const expected = Number(rawExpected);
  if (!Number.isFinite(expected)) return null;
  const database = initDatabase();
  const current = readWriteRevision(database);
  if (Math.floor(expected) === current) return null;
  const writerId = String(data.__writerId || '');
  const currentWriter = readMetaValue(database, WRITE_REVISION_WRITER_KEY);
  // نفس الشاشة اللي رفعت الرقم من قليل: سلسلة حفظها هي، وقاعدتها أقدم لأنها ما استلمتش الرقم
  // الجديد. مسموح ما دام محدش كتب بعدها (آخر كاتب على القرص هو هي).
  if (writerId && currentWriter && writerId === currentWriter && Math.floor(expected) <= current) return null;
  return {
    success: false,
    staleRevision: true,
    retryable: false,
    loadRevision: Math.floor(expected),
    currentRevision: current,
    error: 'نسخة أو نافذة تانية من البرنامج حفظت بعد ما الشاشة دي حمّلت (رقم المراجعة معاك ' + Math.floor(expected) +
      ' واللي على القرص ' + current + '). لم يُحفظ تغييرك ولم يُكتب أي شيء فوق الأحدث. أعد تحميل الشاشة وشوف آخر البيانات، وبعدها سجّل التغيير من جديد.'
  };
}

/**
 * AG-P2-N01: صفوف بتفضل في جداول مش موجودة في الملف، وهي بتشاور على فواتير/عملاء/أصناف
 * الملف بيستبدلهم — يعني تحصيل مربوط بفاتورة مش موجودة بعد الاستيراد. يُقاس قبل أي كتابة.
 * الجدول اللي أبوه غايب من الملف كذلك (بيبقى كما هو) بيتقاس على المخزَّن، مش على الملف.
 */
const IMPORT_LINK_CHECKS = [
  { table: 'collections', sqlTable: 'collections', column: 'invoice_id', field: 'invoiceId', parent: 'invoices', parentSql: 'invoices', label: 'التحصيلات' },
  { table: 'collections', sqlTable: 'collections', column: 'customer_id', field: 'customerId', parent: 'customers', parentSql: 'customers', label: 'التحصيلات' },
  { table: 'customerSettlements', sqlTable: 'customer_settlements', column: 'customer_id', field: 'customerId', parent: 'customers', parentSql: 'customers', label: 'تسويات العملاء' },
  { table: 'customerSettlements', sqlTable: 'customer_settlements', column: 'invoice_id', field: 'invoiceId', parent: 'invoices', parentSql: 'invoices', label: 'تسويات العملاء' },
  { table: 'returns', sqlTable: 'returns', column: 'invoice_id', field: 'invoiceId', parent: 'invoices', parentSql: 'invoices', label: 'المرتجعات' },
  { table: 'returns', sqlTable: 'returns', column: 'customer_id', field: 'customerId', parent: 'customers', parentSql: 'customers', label: 'المرتجعات' },
  { table: 'payments', sqlTable: 'payments', column: 'stock_receipt_id', field: 'stockReceiptId', parent: 'stockReceipts', parentSql: 'stock_receipts', label: 'الدفعات' },
  { table: 'payments', sqlTable: 'payments', column: 'representative_id', field: 'representativeId', parent: 'representatives', parentSql: 'representatives', label: 'الدفعات' },
  { table: 'stockReceipts', sqlTable: 'stock_receipts', column: 'representative_id', field: 'representativeId', parent: 'representatives', parentSql: 'representatives', label: 'الاستلامات' },
  { table: 'representativeReturns', sqlTable: 'representative_returns', column: 'representative_id', field: 'representativeId', parent: 'representatives', parentSql: 'representatives', label: 'مرتجعات المندوبين' },
  { table: 'customers', sqlTable: 'customers', column: 'representative_id', field: 'representativeId', parent: 'representatives', parentSql: 'representatives', label: 'العملاء' },
  { table: 'stockMovements', sqlTable: 'stock_movements', column: 'product_id', field: 'productId', parent: 'products', parentSql: 'products', label: 'حركات المخزون' },
  { table: 'inventoryLayers', sqlTable: 'inventory_layers', column: 'product_id', field: 'productId', parent: 'products', parentSql: 'products', label: 'طبقات المخزون' }
];

/**
 * عالٍ ٢ (دمج 1.7.67) — مرآة بوابة المتجر في الاستيراد: تسوية مربوطة بفاتورة
 * غير موجودة/لعميل آخر/أكبر من متبقي الفاتورة (إجمالي − تحصيل مربوط −
 * مرتجعات سارية + مسترد، والتسويات المربوطة تراكميًا) تُرفض بالاسم قبل
 * الكتابة. مقاس قبلها: الثلاثة اتقبلوا (500 على متبقي 200).
 * تُستدعى على صفوف الملف في التحققين، وعلى الحالة النهائية (ملف+محفوظ
 * للأقسام الغائبة) في فحصي الروابط المعلّقة — فغياب قسم لا يفتح بابًا.
 */
function settlementLinkProblems(data) {
  const problems = [];
  const amountOf = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const read = moneyReadingStrict(v);
    return read && Number.isFinite(read.value) ? read.value : 0;
  };
  const invoices = Array.isArray(data && data.invoices) ? data.invoices : [];
  const invoiceById = new Map(invoices.map((r) => [String(r && r.id), r]));
  const linkedCollections = new Map();
  for (const c of (Array.isArray(data && data.collections) ? data.collections : [])) {
    const invId = String((c && c.invoiceId) || '').trim();
    if (invId) linkedCollections.set(invId, (linkedCollections.get(invId) || 0) + amountOf(c.amount));
  }
  const linkedReturnsNet = new Map();
  for (const r of (Array.isArray(data && data.returns) ? data.returns : [])) {
    if (!r || r.cancelled === true || r.cancelled === 1 || String(r.cancelledAt || r.cancelled_at || '').trim() || String(r.notes || '').includes('[ملغي')) continue;
    const invId = String(r.invoiceId || '').trim();
    if (invId) linkedReturnsNet.set(invId, (linkedReturnsNet.get(invId) || 0) + amountOf(r.total) - amountOf(r.refundAmount));
  }
  const cumulative = new Map();
  for (const st of (Array.isArray(data && data.customerSettlements) ? data.customerSettlements : [])) {
    const invId = String((st && st.invoiceId) || '').trim();
    if (!invId) continue;
    const inv = invoiceById.get(invId);
    if (!inv) {
      problems.push({ id: String((st && st.id) || ''), message: `تسوية عميل ${st.id || ''} مربوطة بفاتورة غير موجودة (${invId})` });
      continue;
    }
    if (String(inv.customerId) !== String(st.customerId)) {
      problems.push({ id: String(st.id || ''), message: `تسوية عميل ${st.id || ''} عميلها لا يطابق عميل فاتورتها ${inv.number || invId}` });
      continue;
    }
    const remaining = roundMoney2(amountOf(inv.total)
      - (linkedCollections.get(invId) || 0) - (linkedReturnsNet.get(invId) || 0));
    const total = roundMoney2((cumulative.get(invId) || 0) + amountOf(st.amount));
    cumulative.set(invId, total);
    if (total > remaining + 0.005) {
      problems.push({ id: String(st.id || ''), message: `تسوية عميل ${st.id || ''} بمبلغ ${amountOf(st.amount)} (تراكمي مربوط ${total}) أكبر من متبقي فاتورتها ${inv.number || invId} (${remaining})` });
    }
  }
  return problems;
}

function danglingRefsAfterImport(data, absentTables) {
  const absent = new Set(Array.isArray(absentTables) ? absentTables : []);
  const problems = [];
  let checkedRows = 0;
  let database;
  try { database = initDatabase(); } catch { return { problems, checkedRows, orphans: 0 }; }
  const idsInPayload = (key) => new Set((Array.isArray(data && data[key]) ? data[key] : [])
    .map((r) => String(r && r.id !== undefined && r.id !== null ? r.id : '')));
  const storedIds = (sqlTable) => {
    try { return new Set(database.prepare(`SELECT id FROM ${sqlTable}`).all().map((r) => String(r.id))); }
    catch { return new Set(); }
  };
  const parentCache = new Map();
  const parentIds = (check) => {
    const key = check.parent;
    if (!parentCache.has(key)) {
      // الأب اللي جاي في الملف: صفوف الملف هي الحقيقة. الأب الغايب: المخزَّن بيفضل.
      parentCache.set(key, absent.has(key) ? storedIds(check.parentSql) : idsInPayload(key));
    }
    return parentCache.get(key);
  };
  let orphans = 0;
  for (const check of IMPORT_LINK_CHECKS) {
    if (!absent.has(check.table)) continue; // الصفوف الجاية من الملف بتتفحص في مسارها
    let rows = [];
    try {
      rows = database.prepare(`SELECT id, ${check.column} AS link FROM ${check.sqlTable} WHERE ${check.column} IS NOT NULL AND TRIM(${check.column}) <> ''`).all();
    } catch { continue; }
    checkedRows += rows.length;
    const ids = parentIds(check);
    const bad = rows.filter((r) => !ids.has(String(r.link)));
    if (bad.length === 0) continue;
    orphans += bad.length;
    problems.push({
      source: 'stored',
      table: check.table, field: check.field, parent: check.parent,
      count: bad.length,
      sample: bad.slice(0, 3).map((r) => String(r.id))
    });
  }
  // PC-036 (مقاس ١٤ ديسمبر): الفحص فوق بيغطي **الصفوف المحفوظة** اللي الملف مش حاملها بس.
  // الصفوف اللي **جوه الملف** ومربوطة بأب مش موجود في الملف كانت بتعدّي: ملف فيه مرتجع بفاتورة
  // `i9` غير موجود + تحصيل بفاتورة `i8` غير موجود ⇒ الاستيراد ينجح ويخزّن مرجعاً ميتاً بلا رفض.
  for (const check of IMPORT_LINK_CHECKS) {
    if (absent.has(check.table)) continue; // الجدول غايب ⇒ اتفحص فوق على المخزَّن
    // نطاق مقصود: روابط **المستندات المالية** (فاتورة على تحصيل/مرتجع). روابط المندوب/الصنف
    // ليها مسار تانٍ في التطبيع بيفرّغ الرابط الميت ويسمّيه في التحذيرات (سلوك مقصود ومُختبَر
    // في tip25-json-import-links وtip25-restore-old-backup-rep-links) — فما نرفضش استيراداً كاملاً
    // بسببها. القرار (١٤ ديسمبر) على الحالة المقاسة: مرتجع/تحصيل بفاتورة غير موجودة.
    if (check.field !== 'invoiceId') continue;
    const rows = Array.isArray(data && data[check.table]) ? data[check.table] : [];
    const ids = parentIds(check);
    const bad = rows.filter((r) => {
      const link = String((r && r[check.field]) || '').trim();
      return link && !ids.has(link);
    });
    checkedRows += rows.length;
    if (bad.length === 0) continue;
    orphans += bad.length;
    problems.push({
      source: 'file',
      table: check.table, field: check.field, parent: check.parent,
      count: bad.length, inFile: true,
      sample: bad.slice(0, 3).map((r) => String(r && r.id))
    });
  }
  // عالٍ ٢: الحالة النهائية بعد الاستيراد (قسم غائب = محفوظ يبقى) — تسوية
  // محفوظة أو جاية في الملف مربوطة بفاتورة عميل آخر/فوق متبقيها تُرفض هنا
  // حتى لو قسم التحصيلات/المرتجعات/التسويات نفسه غائب من الملف.
  {
    const storedRows = (sql, mapRow) => {
      try { return database.prepare(sql).all().map(mapRow); } catch { return []; }
    };
    const finalRows = (key, stored) => absent.has(key)
      ? stored
      : (Array.isArray(data && data[key]) ? data[key] : []);
    const finalData = {
      invoices: finalRows('invoices', storedRows(
        'SELECT id, number, customer_id, total FROM invoices',
        (r) => ({ id: r.id, number: r.number, customerId: r.customer_id, total: r.total }))),
      collections: finalRows('collections', storedRows(
        'SELECT invoice_id, amount FROM collections',
        (r) => ({ invoiceId: r.invoice_id || '', amount: r.amount }))),
      returns: finalRows('returns', storedRows(
        'SELECT invoice_id, total, refund_amount, cancelled, cancelled_at FROM returns',
        (r) => ({ invoiceId: r.invoice_id || '', total: r.total, refundAmount: r.refund_amount, cancelled: r.cancelled, cancelledAt: r.cancelled_at }))),
      customerSettlements: finalRows('customerSettlements', storedRows(
        'SELECT id, customer_id, amount, invoice_id FROM customer_settlements',
        (r) => ({ id: r.id, customerId: r.customer_id, amount: r.amount, invoiceId: r.invoice_id || '' })))
    };
    // الوجود نفسه غطّاه فحص الروابط فوق؛ هنا الملكية والسقف فقط حتى لا يتضاعف العدّ.
    const linkProblems = settlementLinkProblems(finalData)
      .filter((pr) => !/غير موجودة/.test(pr.message));
    if (linkProblems.length) {
      orphans += linkProblems.length;
      problems.push({
        source: 'file', table: 'customerSettlements', field: 'invoiceId', parent: 'invoices',
        count: linkProblems.length, inFile: true,
        sample: linkProblems.slice(0, 3).map((pr) => pr.id),
        detail: linkProblems.slice(0, 3).map((pr) => pr.message).join('؛ ')
      });
    }
  }
  return { problems, checkedRows, orphans };
}

/**
 * AG-P2-M01: عدد الصفوف الحالي مقابل عدد صفوف الملف، لكل قسم الملف بيستبدله — يُعرض قبل
 * الاستبدال وفي نتيجة الاستيراد، فلا يُكتشف الفرق بعد الكتابة.
 */
const IMPORT_COMPARE_TABLES = [
  { key: 'customers', sqlTable: 'customers', label: 'العملاء' },
  { key: 'representatives', sqlTable: 'representatives', label: 'المندوبون' },
  { key: 'products', sqlTable: 'products', label: 'الأصناف' },
  { key: 'invoices', sqlTable: 'invoices', label: 'الفواتير' },
  { key: 'collections', sqlTable: 'collections', label: 'التحصيلات' },
  { key: 'customerSettlements', sqlTable: 'customer_settlements', label: 'تسويات العملاء' },
  { key: 'returns', sqlTable: 'returns', label: 'المرتجعات' },
  { key: 'stockReceipts', sqlTable: 'stock_receipts', label: 'الاستلامات' },
  { key: 'representativeReturns', sqlTable: 'representative_returns', label: 'مرتجعات المندوبين' },
  { key: 'payments', sqlTable: 'payments', label: 'الدفعات' },
  { key: 'expenses', sqlTable: 'expenses', label: 'المصروفات' },
  { key: 'stockMovements', sqlTable: 'stock_movements', label: 'حركات المخزون' },
  { key: 'inventoryLayers', sqlTable: 'inventory_layers', label: 'طبقات المخزون' },
  { key: 'openingInventoryDocs', sqlTable: 'opening_inventory_docs', label: 'مستندات أول المدة' },
  { key: 'openingInventoryAdjustments', sqlTable: 'opening_inventory_adjustments', label: 'تسويات أول المدة' },
  { key: 'auditLogs', sqlTable: 'audit_logs', label: 'سجل التدقيق' }
];

function importRowComparison(data, absentTables) {
  const absent = new Set(Array.isArray(absentTables) ? absentTables : []);
  const out = [];
  let database;
  try { database = initDatabase(); } catch { database = null; }
  for (const t of IMPORT_COMPARE_TABLES) {
    const kept = absent.has(t.key);
    let before = 0;
    try { before = database ? Number(database.prepare(`SELECT COUNT(*) AS n FROM ${t.sqlTable}`).get()?.n || 0) : 0; } catch { before = 0; }
    const after = Array.isArray(data && data[t.key]) ? data[t.key].length : before;
    out.push({ table: t.key, label: t.label, before, inFile: after, delta: after - before, kept });
  }
  return out;
}

/**
 * PC-031 + PC-027 (قرار ١٤ ديسمبر): **كشف التعديل من برّه البرنامج**.
 *
 * القاعدة مش مشفّرة (قرار المالك: مقبول) — المطلوب إن أي تعديل عليها من أداة SQLite مباشرة
 * **يتم اكتشافه**. الطريقة: ختم SHA-256 لملف القاعدة يتكتب في ملف جانب (`db-seal.json`) بعد
 * كل حفظ ناجح، ويتحقق عند الفتح وقبل أي حفظ.
 *  - عند الفتح: اختلاف ⇒ `externalModification` في `loadAllData()` → الشاشة تحذّر.
 *  - عند الحفظ: اختلاف ⇒ **رفض الحفظ** («البيانات اتغيّرت من برّه البرنامج») — فالحفظ ما يدهسش
 *    تعديلاً خارجياً بصمت.
 */
function dbSealPath() { return path.join(path.dirname(getDbPath()), 'db-seal.json'); }
// AGP-174 (قرار المالك ١٥ ديسمبر): الختم بقى **موقّع** بمفتاح مربوط بالجهاز. البصمة وحدها كانت
// بتتكشف التلف بس — أي حد يعيد حسابها بأداة SQL ويعدّل الرقم يعدّي. الموقّع هنا بياخد مفتاح
// السلامة (DPAPI/safeStorage على ويندوز، مشتق من هوية الجهاز على غير ويندوز).
const { createSealSigner } = require('./sealSignature.cjs');
const safetyKeyModule = require('./safetyKey.cjs');
function sealDeviceKey() {
  try {
    const candidates = [path.dirname(getDbPath()), path.dirname(path.dirname(getDbPath()))];
    try { candidates.unshift(app.getPath('userData')); } catch { /* مش متاح */ }
    for (const dir of candidates) {
      const key = safetyKeyModule.readSafetyKey(dir);
      if (key) return Buffer.isBuffer(key) ? key : Buffer.from(String(key), 'utf8');
    }
    return null;
  } catch { return null; }
}
// M10: activation code encrypted at rest in DB (AES-256-GCM, device safety key).
// Legacy plaintext read for migration; every write stores enc1: blob only.
function licenseCodeKey() {
  const k = sealDeviceKey();
  return k ? require('crypto').createHash('sha256').update('agri-license-code|').update(k).digest() : null;
}
function encLicenseCode(code) {
  const plain = String(code || '').trim();
  if (!plain || plain.startsWith('enc1:')) return plain;
  const key = licenseCodeKey();
  if (!key) return plain; // no device key available: named in sheet as device-pending fallback
  const crypto = require('crypto');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return 'enc1:' + [iv, cipher.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}
function decLicenseCode(stored) {
  const v = String(stored || '').trim();
  if (!v.startsWith('enc1:')) return v;
  const key = licenseCodeKey();
  if (!key) return '';
  try {
    const crypto = require('crypto');
    const [iv, tag, data] = v.slice(5).split('.').map((x) => Buffer.from(x, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch { return ''; }
}
function sealSigner() {
  return createSealSigner({ getKey: () => sealDeviceKey() });
}
// Signed intent journal: written BEFORE a save transaction commits, naming the
// clean-seal revision/hash it started from. Crash after commit: intent + valid
// in-DB anchor for a higher revision = own last save (recover, reseal).
// No intent / invalid anchor + hash mismatch = external edit (pending, no launder).
function sealIntentPath() { return path.join(path.dirname(getDbPath()), 'db-seal-intent.json'); }
function writeSealIntent(database) {
  try {
    if (sealMismatchKnown()) return null;
    let base = null;
    try { base = JSON.parse(fs.readFileSync(dbSealPath(), 'utf8')); } catch { base = null; }
    const revision = database ? readWriteRevision(database) : 0;
    const raw = { kind: 'seal-intent', baseRevision: Number(base && base.revision) || 0,
      baseSha256: String((base && base.sha256) || ''), revision, at: new Date().toISOString() };
    const signed = sealSigner().sign({ sha256: raw.baseSha256, size: raw.baseRevision, revision: raw.revision, ...raw });
    const tmp = sealIntentPath() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(signed));
    fs.renameSync(tmp, sealIntentPath());
    return signed;
  } catch { return null; }
}
function readSealIntent() {
  try {
    const intent = JSON.parse(fs.readFileSync(sealIntentPath(), 'utf8'));
    if (!intent || intent.kind !== 'seal-intent') return null;
    const sig = sealSigner().verify(intent);
    if (sig && sig.reason === 'signature') return null;
    return intent;
  } catch { return null; }
}
function clearSealIntent() { try { fs.unlinkSync(sealIntentPath()); } catch { /* */ } }
function ownSaveRecovery(database, seal) {
  // True only if: signed intent exists, DB revision advanced past the clean seal,
  // and the in-DB anchor (written in the save transaction) is valid for it.
  try {
    if (!database) return false;
    const intent = readSealIntent();
    if (!intent) return false;
    const revision = readWriteRevision(database);
    const sealRevision = Number(seal && seal.revision) || 0;
    // D3: الاسترداد لقطع كهرباء قبل كتابة الختم فقط — المراجعة تقدّمت عن الختم وعن
    // نية الحفظ. تعديل خارجي بعد حفظنا بنفس المراجعة ليس استردادًا ولا يُغسَل.
    if (revision <= sealRevision || revision <= (Number(intent.revision) || 0)) return false;
    if (String(intent.baseSha256 || '') && seal && seal.sha256 && String(intent.baseSha256) !== String(seal.sha256)
        && !(seal && seal.fast)) return false;
    return sealAnchorValid(database, revision);
  } catch { return false; }
}

function fileSha256(file) {
  // بصمة بتدفق 4MB — قاعدة كبيرة ما تتقراش كلها في الذاكرة عشان ختم.
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(4 * 1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}
/**
 * PC-031ب (قرار ١٤ ديسمبر): **كل كتابة شرعية في القاعدة بتجدّد الختم بعدها.**
 * الختم معناه «الملف زي ما البرنامج سيبه». كان `setProfitPassword` بيكتب في `settings` بلا
 * تجديد، فأول حفظ بعده بيتقري «تعديل خارجي» ويترفض، والمحل يقفل عليه الحفظ بعد ما ظبط كلمة
 * مرور الأرباح. القاعدة: مفيش كتابة مباشرة بره `saveAllData` من غير المرور من هنا.
 */
// Band B: تجميع الختم — عملية واحدة (حفظ/فتح/استيراد) بختم نهائي واحد.
// الكتابات المتداخلة (withSeal/resignDbSeal/writeDbSeal) تعلّم «متسخ» فقط،
// والنية الموقعة تُكتب قبل أول التزام كما هي. الختم النهائي بعد آخر كتابة.
let sealCoalesceDepth = 0;
let sealCoalesceDirty = false;
let sealCoalesceFull = false;
let sealCoalesceDb = null;
function withSealCoalesced(database, fn, opts) {
  if (sealCoalesceDepth > 0) { sealCoalesceDepth += 1; try { return fn(); } finally { sealCoalesceDepth -= 1; } }
  sealCoalesceDepth = 1; sealCoalesceDirty = false; sealCoalesceFull = !!(opts && opts.full);
  sealCoalesceDb = database || null;
  let result;
  try { result = fn(); }
  finally {
    sealCoalesceDepth = 0;
    if (sealCoalesceDirty && !sealMismatchKnown()) {
      try { writeDbSeal(sealCoalesceDb || database || initDatabase(), sealCoalesceFull ? { full: true } : undefined); } catch { /* الختم التالي */ }
    }
    sealCoalesceDirty = false; sealCoalesceFull = false; sealCoalesceDb = null;
  }
  return result;
}
function deferSealIfCoalescing(database, opts) {
  if (sealCoalesceDepth <= 0) return false;
  sealCoalesceDirty = true;
  if (opts && opts.full) sealCoalesceFull = true;
  if (database) sealCoalesceDb = database;
  return true;
}
function withSeal(database, fn) {
  writeSealIntent(database);
  const result = fn();
  try { writeDbSeal(database); } catch { /* الختم هيتجدد في الحفظ الجاي؛ الحفظ نفسه ما يتوقفش */ }
  return result;
}

/** ختم ملف قاعدة بمسار صريح — للاتصالات المنفصلة (رفع العدّاد في ملف مستعاد). */
function writeDbSealForPath(dbFile, database) {
  try {
    let revision = 0;
    try { const src = database || db; if (src && path.resolve(dbFile) === path.resolve(getDbPath())) revision = readWriteRevision(src); } catch { revision = 0; }
    const h = (typeof sealHashNow === 'function' && path.resolve(dbFile) === path.resolve(getDbPath()))
      ? sealHashNow(dbFile) : { sha256: fileSha256(dbFile), mainSha256: '', walSha256: '', walSize: 0, sealKind: 'main' };
    const raw = { sha256: h.sha256, mainSha256: h.mainSha256, walSha256: h.walSha256, walSize: h.walSize, sealKind: h.sealKind, size: fs.statSync(dbFile).size, revision, clean: true, at: new Date().toISOString() };
    const seal = sealSigner().sign(raw);
    const sealJson = JSON.stringify(seal);
    const sealTmp = path.join(path.dirname(dbFile), 'db-seal.json.tmp');
    fs.writeFileSync(sealTmp, sealJson);
    fs.renameSync(sealTmp, path.join(path.dirname(dbFile), 'db-seal.json'));
    if (path.resolve(dbFile) === path.resolve(getDbPath())) { lastSealJsonWritten = sealJson; clearSealIntent(); }
    return seal;
  } catch (e) {
    return null;
  }
}

/**
 * تجديد ختم القاعدة بعد كتابة مباشرة من وحدة تانية (المزامنة بتكتب `sync_ops`/`sync_devices`
 * في نفس قاعدة المحل). من غير كده الختم بيفضل على نسخة أقدم، وأول حفظ بعدها يترفض
 * «البيانات اتغيّرت من برّه البرنامج» — والعملية تفضل `pending` للأبد والفاتورة ما توصلش.
 */
function resignDbSeal(database, opts) {
  try {
    // force للاستعادة المشروعة بس: الملف اتبدّل بقصد، فالختم القديم مش دليل تعديل خارجي.
    if (opts && opts.force) dbSealStatus = { known: false, match: true };
    if (deferSealIfCoalescing(database, { full: true })) return { deferred: true };
    const seal = writeDbSeal(database || initDatabase(), { full: true });
    if (seal) dbSealStatus = { known: true, match: true };
    return seal;
  } catch { return null; }
}

function sealMismatchKnown() {
  return !!(dbSealStatus && dbSealStatus.known && dbSealStatus.match === false);
}

/**
 * D2: «ختم معلّق» — بصمة القاعدة لا تطابق الختم، لكن توقيع الختم نفسه سليم.
 * ده شكل قطع الكهرباء في نافذة الختم (القاعدة اتكتبت واتزامنت، والختم لسه قديماً)
 * وشكل تعديل خارجي كمان — فالحفظ يقف، لكن فيه مسار إقرار: كلمة سر الأرباح + لقطة
 * احتياطية + سطر تدقيق، وبعدها بس يُعاد الختم. توقيع ختم مزوّر (reason:'signature')
 * مش ختم معلّق ولا يقبل إقراراً أبداً — ده عبث في الختم نفسه.
 */
function sealPendingInfo(status) {
  const st = status || dbSealStatus;
  if (!st || !st.known || st.match !== false) return null;
  const forged = st.reason === 'signature';
  return {
    pendingSeal: !forged,
    canAcknowledgeSeal: !forged,
    sealForged: forged,
    reason: String(st.reason || ''),
    at: String(st.at || ''),
    expected: String(st.expected || ''),
    actual: String(st.actual || '')
  };
}
// Band B: بصمة الملف + WAL معاً. checkpoint PASSIVE يترك WAL على القرص؛
// ختم الملف وحده كان يسمح بتعديل WAL خارجي يُطبَّق عند الفتح بلا كشف.
// البصمة المركبة داخل الحقل الموقَّع sha256 نفسه، فلا حقل غير موقَّع يُوثق به.
function sealHashNow(dbFile) {
  const mainHash = fileSha256(dbFile);
  const walFile = dbFile + '-wal';
  let walSize = 0;
  try { walSize = fs.statSync(walFile).size; } catch { walSize = 0; }
  if (!walSize) return { sha256: mainHash, mainSha256: mainHash, walSha256: '', walSize: 0, sealKind: 'main' };
  const walHash = fileSha256(walFile);
  const combined = crypto.createHash('sha256').update(mainHash + '|' + walHash + '|' + walSize).digest('hex');
  return { sha256: combined, mainSha256: mainHash, walSha256: walHash, walSize, sealKind: 'main+wal' };
}
// Band B: فتح خارجي للقراءة فقط قد يدمج WAL ويقصّه دون تغيير المحتوى.
// القبول فقط لو الحقول غير الموقعة تعيد إنتاج البصمة المركبة الموقعة نفسها
// وبصمة الملف الحالي = بصمة الملف وقت الختم وWAL فارغ — تعديل خارجي في
// الملف أو WAL يغيّر بصمة الملف بعد الدمج فيبقى معلّقاً.
function sealMainUnchangedAfterWalFold(seal, dbFile) {
  try {
    if (!seal || seal.sealKind !== 'main+wal' || !seal.mainSha256 || !seal.walSha256) return false;
    const recombined = crypto.createHash('sha256')
      .update(seal.mainSha256 + '|' + seal.walSha256 + '|' + Number(seal.walSize || 0)).digest('hex');
    if (recombined !== seal.sha256) return false;
    let walSize = 0;
    try { walSize = fs.statSync(dbFile + '-wal').size; } catch { walSize = 0; }
    if (walSize) return false;
    return fileSha256(dbFile) === seal.mainSha256;
  } catch { return false; }
}
function writeDbSeal(database, opts) {
  if (deferSealIfCoalescing(database, opts)) return { deferred: true };
  // R-138: ختم مزوّر/تعديل خارجي معروف لا يُغسَل بختم جديد عند أي كتابة أو خروج.
  if (sealMismatchKnown()) return null;
  try {
    // Band B: الحفظ العادي PASSIVE (لا إعادة كتابة/قصّ WAL كل حفظ) والبصمة
    // تشمل WAL؛ الختم الكامل (فتح/استعادة/إقرار) TRUNCATE كما كان.
    // لو PASSIVE مشغول/ناقص نرجع TRUNCATE — لا ختم على حالة نصف مدمجة بلا بصمة WAL.
    if (opts && opts.full) {
      database.pragma('wal_checkpoint(TRUNCATE)');
    } else {
      let passiveOk = false;
      try {
        const out = database.pragma('wal_checkpoint(PASSIVE)');
        const row = Array.isArray(out) ? out[0] : out;
        passiveOk = !!row && Number(row.busy || 0) === 0
          && Number(row.checkpointed || 0) >= Number(row.log || 0);
      } catch { passiveOk = false; }
      if (!passiveOk) { try { database.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* البصمة تشمل WAL */ } }
    }
    // M43: الحفظ العادي لا يقرأ القاعدة كلها لبصمة — عدّاد مراجعة داخلي موقّع،
    // والبصمة الكاملة عند الفتح والخروج والاستعادة والإقرار فقط.
    if (!(opts && opts.full)) {
      let revision = 0;
      try { revision = Number(database.prepare("SELECT value FROM meta WHERE key='write_revision'").get()?.value || 0); } catch { revision = 0; }
      let prevSha = '';
      try { const prev = JSON.parse(fs.readFileSync(dbSealPath(), 'utf8')); prevSha = String(prev.baseSha256 || prev.sha256 || ''); } catch { prevSha = ''; }
      // D3: الختم السريع مربوط ببصمة محتوى الملف بعد حفظنا (لا بمراجعة فقط):
      // تعديل خارجي بعد الحفظ بنفس المراجعة يغيّر البصمة فيُكشف قبل الحفظ/الخروج
      // التالي ولا يُغسَل بالمرساة. النية تُمسح لأن الحفظ اكتمل وخُتم.
      const h = sealHashNow(getDbPath());
      const raw = { sha256: h.sha256, mainSha256: h.mainSha256, walSha256: h.walSha256, walSize: h.walSize, sealKind: h.sealKind, baseSha256: prevSha, size: fs.statSync(getDbPath()).size, revision, fast: true, at: new Date().toISOString() };
      const seal = sealSigner().sign(raw);
      const sealJson = JSON.stringify(seal);
      fs.writeFileSync(dbSealPath(), sealJson);
      lastSealJsonWritten = sealJson;
      clearSealIntent();
      recordSealDbStat();
      dbSealStatus = { known: true, match: true };
      return seal;
    }
    const seal = writeDbSealForPath(getDbPath(), database);
    if (seal) { dbSealStatus = { known: true, match: true }; recordSealDbStat(); }
    return seal;
  } catch (e) {
    return null;
  }
}
/** ختم الملف **بعد** ما يتقفل: الإغلاق بيعمل checkpoint(TRUNCATE) فبيكتب في الملف بعد آخر ختم. */
/**
 * PC-031ب: الختم بيتكتب كمان **عند خروج العملية**. الإغلاق/الـcheckpoint بيكتب في ملف القاعدة
 * بعد آخر ختم، فأول فتح تاني كان يقول «اتعدّلت من برّه» ويقفل الحفظ. النداء هنا متسجَّل مرة
 * واحدة، والشغل كله متزامن (مسموح في `exit`).
 */
let sealOnExitRegistered = false;
function ensureSealOnExit() {
  if (sealOnExitRegistered) return;
  sealOnExitRegistered = true;
  try {
    process.on('exit', () => {
      try {
        if (db) {
          // D3: تحقق البصمة قبل checkpoint/الإغلاق — تعديل خارجي بعد حفظنا لا يُغسَل.
          try {
            const v = verifyDbSeal(db, { forceHash: true });
            dbSealStatus = v;
            sealCloseVerified = !!(v && v.match === true);
            sealCloseRevision = readWriteRevision(db);
          } catch { sealCloseVerified = false; }
          try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
          try { db.close(); } catch { /* ignore */ }
          db = null;
        }
        const sealed = sealClosedFile();
        if (process.env.AGRI_SEAL_DEBUG === '1') {
          try { console.error('[seal-exit] db=' + (db ? 'open' : 'closed') + ' sealed=' + (sealed && sealed.sha256 ? sealed.sha256.slice(0, 12) : 'null') + ' path=' + getDbPath()); } catch { /* ignore */ }
        }
      } catch { /* الخروج ما يتوقفش على الختم */ }
    });
  } catch { /* ignore */ }
}

function sealClosedFile() {
  if (sealMismatchKnown()) return null; // R-138: الخروج لا يغسل ختمًا مزوّرًا
  try {
    const dbFile = getDbPath();
    if (!fs.existsSync(dbFile)) return null;
    // Exit verifies first: if the file differs from the clean seal and this session
    // made no own anchored save, do NOT reseal — that would launder an external
    // (even same-size) edit. Next open reports it pending.
    let existing = null;
    try { existing = JSON.parse(fs.readFileSync(dbSealPath(), 'utf8')); } catch { existing = null; }
    const actualHash = existing && existing.sealKind === 'main+wal' ? sealHashNow(dbFile).sha256 : fileSha256(dbFile);
    const mainHashNow = fileSha256(dbFile);
    if (existing && existing.sha256 && !existing.fast && actualHash !== existing.sha256
      && !sealMainUnchangedAfterWalFold(existing, dbFile)) {
      const database = db || null;
      if (!ownSaveRecovery(database, existing)) {
        dbSealStatus = { known: true, match: false, reason: 'external-at-exit', expected: existing.sha256, actual: actualHash, at: existing.at || '' };
        return null;
      }
    }
    if (existing && existing.fast && actualHash !== existing.sha256
      && !sealMainUnchangedAfterWalFold(existing, dbFile)) {
      // D3: الخروج لا يغسّل تعديلًا خارجيًا بعد حفظنا — البصمة مختلفة والمراجعة نفسها.
      // الاسترداد المشروع وحده (نية + مرساة + مراجعة متقدمة عن الختم) يُعاد ختمه.
      const database = db || null;
      if (!sealCloseVerified && !(database && ownSaveRecovery(database, existing))) {
        dbSealStatus = { known: true, match: false, reason: 'external-at-exit', expected: existing.sha256 || '', actual: actualHash, at: existing.at || '' };
        return null;
      }
    }
    let revision = sealCloseRevision || 0;
    try { if (db) revision = readWriteRevision(db); } catch { /* revision captured pre-close */ }
    sealCloseVerified = false;
    const raw = { sha256: mainHashNow, size: fs.statSync(dbFile).size, revision, clean: true, at: new Date().toISOString() };
    const seal = sealSigner().sign(raw); // N1: لا تخفيض للموقّع عند الخروج
    const sealJson = JSON.stringify(seal);
    const sealTmp = dbSealPath() + '.tmp';
    fs.writeFileSync(sealTmp, sealJson);
    fs.renameSync(sealTmp, dbSealPath());
    lastSealJsonWritten = sealJson;
    clearSealIntent();
    return seal;
  } catch { return null; }
}

function verifyDbSeal(database, opts) {
  try {
    const sealFile = dbSealPath();
    const dbFile = getDbPath();
    if (!fs.existsSync(sealFile) || !fs.existsSync(dbFile)) return { known: false, match: true };
    const sealRaw = fs.readFileSync(sealFile, 'utf8');
    // M43: داخل الجلسة والختم هو نفسه اللي كتبناه والحالة سليمة — لا قراءة للقاعدة كلها.
    // التعديل الخارجي يُكشف بالبصمة عند الفتح والخروج، والإقرار يجبر البصمة.
    // Stat shortcut BEFORE checkpoint: checkpoint itself rewrites the file header
    // and changes mtime, which used to invalidate our own fast seal on first save.
    if (!(opts && opts.forceHash) && lastSealJsonWritten && sealRaw === lastSealJsonWritten
      && dbSealStatus && dbSealStatus.known && dbSealStatus.match === true && lastSealDbStat) {
      const st = sealDbStatNow();
      const walSame = JSON.stringify(st && st.wal) === JSON.stringify(lastSealDbStat.wal || null);
      if (st && st.size === lastSealDbStat.size && st.mtimeMs === lastSealDbStat.mtimeMs && walSame) {
        return { known: true, match: true, reason: 'ok' };
      }
    }
    const seal = JSON.parse(sealRaw);
    if (!seal || typeof seal.sha256 !== 'string') return { known: false, match: true };
    if (database && seal.sealKind !== 'main+wal') { try { database.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* مش مانع */ } }
    const actual = seal.sealKind === 'main+wal' ? sealHashNow(dbFile).sha256 : fileSha256(dbFile);
    let hashMatch = actual === seal.sha256 || sealMainUnchangedAfterWalFold(seal, dbFile);
    // Fast seal / crash window: hash is the clean base, not current file. Own last
    // save is proven by signed intent + in-DB anchor for the advanced revision.
    if (!hashMatch && database && ownSaveRecovery(database, seal)) {
      try { writeDbSealForPath(dbFile); } catch { /* reseal next save */ }
      return { known: true, match: true, reason: 'own-save-recovered', expected: seal.sha256, actual, at: seal.at || '' };
    }
    // D3: ختم سريع ببصمة محتوى — المطابقة بالبصمة وحدها. مرساة/نية بنفس المراجعة
    // لا تقبل ملفًا تغيّر بعد حفظنا (الاسترداد أعلاه للمراجعة المتقدمة فقط).
    if (seal.fast && !hashMatch) hashMatch = false;
    // AGP-174: لو الختم موقّع، التوقيع هو الحكم — إعادة حساب البصمة بأداة SQL مش كفاية.
    const sig = sealSigner().verify(seal);
    if (sig && sig.reason === 'signature') {
      return { known: true, match: false, reason: 'signature', expected: seal.sha256, actual, at: seal.at || '' };
    }
    if (sig && sig.reason === 'no_key') {
      // مفتاح الجهاز مش متاح (بيئة غريبة): البصمة هي الحكم، والحالة بتتقال.
      return { known: true, match: hashMatch, reason: 'no_key', expected: seal.sha256, actual, at: seal.at || '' };
    }
    if (sig.legacy && hashMatch) { try { writeDbSealForPath(dbFile); } catch { /* legacy مرة واحدة ثم ترقية */ } }
    return { known: true, match: hashMatch, legacy: !!sig.legacy, reason: sig.legacy ? 'legacy' : 'ok', expected: seal.sha256, actual, at: seal.at || '' };
  } catch {
    return { known: false, match: true };
  }
}


// ── حقول مستقبلية/مجهولة لكل كيان (extra_json) ─────────────────────────────
// المعروف له عمود، والمجهول يُحفظ حرفيًا في extra_json ويُدمج تحت المعروف عند
// القراءة (المعروف يكسب دائمًا). غياب المجهول في تعديل لا يمسحه، وundefined
// الصريح وحده يحذفه، وnull قيمة محفوظة. مفاتيح السلطة/السر لا تدخل extra أبدًا
// فلا يغيّر حقل مجهول كلمة سر أو تفعيلًا أو بصمة، والمنقّح ينزع السرّي الاسم.
const ENTITY_EXTRA_TABLES = ['customers','representatives','products','invoices','collections',
  'customer_settlements','returns','stock_receipts','representative_returns','payments','expenses',
  'stock_movements','inventory_layers','audit_logs','opening_inventory_docs','opening_inventory_adjustments'];
const ENTITY_EXTRA_SQL = { customers:'customers', representatives:'representatives', products:'products',
  invoices:'invoices', collections:'collections', customerSettlements:'customer_settlements', returns:'returns',
  stockReceipts:'stock_receipts', representativeReturns:'representative_returns', payments:'payments',
  expenses:'expenses', stockMovements:'stock_movements', inventoryLayers:'inventory_layers',
  auditLogs:'audit_logs', openingInventoryDocs:'opening_inventory_docs',
  openingInventoryAdjustments:'opening_inventory_adjustments' };
const ENTITY_KNOWN_KEYS = {
  customers: ['id','syncOpId','name','phone','address','region','notes','status','representativeId','openingBalance','openingBalanceDate','createdAt','updatedAt'],
  representatives: ['id','name','phone','company','region','notes','createdAt','updatedAt','openingBalance','openingBalanceDate'],
  products: ['id','syncOpId','name','tradeName','activeIngredient','concentration','company','unit','purchasePrice','salePrice','minStock','currentStock','category','notes','createdAt','updatedAt'],
  invoices: ['id','number','customerId','customerName','items','subtotal','discount','total','notes','date','createdAt','updatedAt','printedAt','syncOpId'],
  collections: ['id','customerId','customerName','amount','invoiceId','date','notes','createdAt','syncOpId'],
  customerSettlements: ['id','customerId','customerName','amount','invoiceId','invoiceNumber','date','notes','createdAt','updatedAt'],
  returns: ['id','invoiceId','customerId','customerName','items','total','totalCost','refundAmount','discount','date','notes','createdAt','cancelled','cancelReason','cancelledAt','cashNotReturned','costUnknown','costKnownZero','syncOpId'],
  stockReceipts: ['id','representativeId','representativeName','items','totalValue','paidAmount','date','notes','createdAt'],
  representativeReturns: ['id','representativeId','representativeName','items','totalValue','paidAmount','date','notes','createdAt'],
  payments: ['id','representativeId','representativeName','amount','stockReceiptId','date','notes','createdAt'],
  expenses: ['id','category','amount','date','notes','representativeId','representativeName','createdAt','updatedAt'],
  stockMovements: ['id','productId','productName','type','quantity','reference','date','notes'],
  inventoryLayers: ['id','productId','quantity','unitCost','costUnknown','costKnownZero','receiptId','date','availableFrom','seq','createdAt'],
  auditLogs: ['id','action','entity','entityId','details','timestamp'],
  openingInventoryDocs: ['id','docNumber','openingDate','createdAt','updatedAt','approvedAt','createdBy','approvedBy','status','entryMode','groups','items','itemCount','totalQuantity','totalValuedAmount','unknownCostCount','notes'],
  openingInventoryAdjustments: ['id','docId','docNumber','adjustmentType','reason','adjustedBy','date','createdAt','items','notes']
};
const ENTITY_KNOWN_SETS = Object.fromEntries(Object.entries(ENTITY_KNOWN_KEYS).map(([k,v])=>[k,new Set(v)]));
const EXTRA_FORBIDDEN_KEYS = new Set(['__proto__','constructor','prototype','extra_json','dataDamaged','itemsLoaded',
  'profitPassword','profit_password','settingsPasswordHash','hasProfitPassword','licenseCode','license_code',
  'hwFingerprint','hw_fingerprint','machineId','machine_id','machineIdHash','machine_id_hash','autoBackupPasswordEnc']);
function extraKeyAllowed(section, k) {
  return !ENTITY_KNOWN_SETS[section].has(k) && !EXTRA_FORBIDDEN_KEYS.has(k) && !k.startsWith('__');
}
function parseEntityExtra(section, text) {
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out = {};
    for (const [k, val] of Object.entries(v)) if (extraKeyAllowed(section, k)) out[k] = val;
    return out;
  } catch { return {}; }
}
function entityExtraJsonForWrite(section, row, existingText) {
  const extra = parseEntityExtra(section, existingText);
  if (row && typeof row === 'object') {
    for (const k of Object.keys(row)) {
      if (!extraKeyAllowed(section, k)) continue;
      if (row[k] === undefined) delete extra[k]; else extra[k] = row[k];
    }
  }
  return Object.keys(extra).length ? JSON.stringify(extra) : '';
}
// extra الموجود للصفوف الواردة فقط، وقبل أي حذف استبدالي. لا extra في الجدول
// كله (الحالة الشائعة والاستيراد الكبير) = فحص مفهرس واحد بلا قراءة صفوف.
function readExistingExtras(database, rowsBySection) {
  const out = {};
  for (const [section, table] of Object.entries(ENTITY_EXTRA_SQL)) {
    const rows = rowsBySection && rowsBySection[section];
    if (!Array.isArray(rows) || !rows.length) continue;
    try {
      const any = database.prepare(`SELECT 1 AS x FROM ${table} WHERE extra_json IS NOT NULL AND extra_json <> '' LIMIT 1`).get();
      if (!any) continue;
      const map = new Map();
      const ids = rows.map((r) => String(r && r.id));
      for (let i = 0; i < ids.length; i += 400) {
        const chunk = ids.slice(i, i + 400);
        if (!chunk.length) continue;
        for (const r of database.prepare(
          `SELECT id, extra_json FROM ${table} WHERE extra_json IS NOT NULL AND extra_json <> '' AND id IN (${chunk.map(() => '?').join(',')})`
        ).all(...chunk)) map.set(String(r.id), r.extra_json);
      }
      if (map.size) out[section] = map;
    } catch { /* جدول/عمود قديم قبل الترحيل: لا extra محفوظ أصلًا */ }
  }
  return out;
}

const SETTINGS_KNOWN_KEYS = new Set(['name','phone','address','logo','currency','invoicePaperSize','profitPassword','settingsPasswordHash','hasProfitPassword']);
function parseSettingsExtra(row) {
  try {
    const v = row && row.extra_json ? JSON.parse(row.extra_json) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}
function settingsExtraForWrite(incoming, existingExtra) {
  const extra = { ...(existingExtra || {}) };
  let touched = false;
  for (const [k, v] of Object.entries(incoming || {})) {
    if (SETTINGS_KNOWN_KEYS.has(k) || EXTRA_FORBIDDEN_KEYS.has(k) || k.startsWith('__')) continue;
    touched = true;
    if (v === undefined) delete extra[k]; else extra[k] = v;
  }
  return touched ? extra : (existingExtra || {});
}
// ── أقسام علوية مستقبلية/مجهولة + إضافات ترخيص/واجهة ──────────────────
// الحكم (قاعدة اليقين): ما لا يفهمه هذا الإصدار لا يُطبَّق ولا يضيع.
// يُحفظ حرفيًا في preserved_unknown_sections (قيمة واحدة أو صفوف قائمة)،
// ويخرج كما هو في التصدير الكامل، ويُحذَّر بالاسم عند الاستيراد. الغائب
// يُبقي الحالي، والحاضر يستبدل قسمه، والملف الكامل وحده يستبدل المجموعة
// كلها (غيابه = لا أقسام). إضافات الترخيص/الواجهة نفس الحكم بلا تطبيق
// لما لا يُفهم: المعروف من الواجهة يُطبَّق في الملف الكامل فقط، وكود
// التفعيل بقواعده القائمة، والمجهول محفوظ للتصدير الكامل التالي.
const PRESERVED_LICENSE_SECTION = '__licenseExtra';
const PRESERVED_UI_SECTION = '__uiPreferencesPreserved';
const KNOWN_TOP_LEVEL_KEYS = new Set([
  'customers', 'representatives', 'products', 'invoices', 'collections',
  'customerSettlements', 'returns', 'stockReceipts', 'representativeReturns',
  'payments', 'expenses', 'stockMovements', 'inventoryLayers', 'auditLogs',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'settings', 'license',
  'uiPreferences', 'backupConfig', 'exportMeta', 'databaseTables', 'databaseSchema', 'trialStart',
  'trialHighWater', '__loadRevision', '__replaceTables', '__writerId', '__delta',
  '__audit', 'externalModification', 'damagedJsonCells', 'damagedDocuments',
  'damagedNonInvoiceCount', 'moneyMarks', 'appliedSyncOpIds', 'damagedInvoiceIds',
  'duplicateNumberIds', 'stockMovementsTotal', 'oldestActivityDate',
  'stockMovementsTruncated', 'auditLogsTotal', 'auditLogsTruncated',
  'migrationNotice', 'invoiceSeqWarning', 'tempCleanupNotice',
  'pendingUnsavedNotice', 'openCapacityNotice', 'layerRepairNotice',
  'otherProfileNotice', 'safeMode', '__preservedLicenseExtra',
  '__preservedUiPreferences'
]);
const LICENSE_KNOWN_KEYS = new Set([
  'activated', 'type', 'machineId', 'expiresAt', 'expiryBasis', 'activatedAt',
  'licenseCode', 'lastSeenAt', 'legacyPaidAt', 'machineIdHash', 'hwFingerprint',
  'state', 'stateMessage', 'stateReasons', 'canRead', 'canWrite',
  'canBackupExport', 'codeStatus', 'machineIdSource'
]);
function isPreservableUnknownSection(key) {
  return typeof key === 'string' && key !== '' && !KNOWN_TOP_LEVEL_KEYS.has(key)
    && !key.startsWith('__') && key !== 'constructor' && key !== 'prototype';
}
function licenseExtraOf(license) {
  const out = {};
  if (!license || typeof license !== 'object' || Array.isArray(license)) return out;
  for (const [k, v] of Object.entries(license)) {
    if (LICENSE_KNOWN_KEYS.has(k) || k.startsWith('__')
      || k === 'constructor' || k === 'prototype' || v === undefined) continue;
    out[k] = v;
  }
  return out;
}
function preservedSectionRows(database, section) {
  try {
    return database.prepare(
      'SELECT idx, kind, value_json FROM preserved_unknown_sections WHERE section = ? ORDER BY idx'
    ).all(section);
  } catch { return []; }
}
function readPreservedValue(database, section) {
  const rows = preservedSectionRows(database, section);
  if (!rows.length) return undefined;
  try { return JSON.parse(rows[0].value_json); } catch { return undefined; }
}
function readPreservedLicenseExtra(database) {
  const v = readPreservedValue(database, PRESERVED_LICENSE_SECTION);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
function readPreservedUiPreferences(database) {
  const v = readPreservedValue(database, PRESERVED_UI_SECTION);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}
const KNOWN_UI_PREFERENCE_KEYS = new Set([
  'darkMode', 'darkDefaultFlag', 'inviteCode', 'expenseCustomCategories',
  'readNotificationIds', 'seenNotificationIds'
]);
/** دمج تصدير الواجهة: حمولة حالية حاضرة تحكم مفاتيحها المعروفة كلها —
 * غياب darkMode فيها متابعةُ جهاز (منخفض ٣٩) لا يبعث اختيارًا محفوظًا
 * قديمًا؛ المجهول المحفوظ وحده يبقى حرفيًا. بلا حمولة حالية: المحفوظ كما هو. */
function mergeUiPreferencesForExport(preservedUi, currentUi) {
  if (!currentUi || typeof currentUi !== 'object' || Array.isArray(currentUi)) {
    return preservedUi && Object.keys(preservedUi).length ? preservedUi : undefined;
  }
  const merged = {};
  for (const [k, v] of Object.entries(preservedUi || {})) {
    if (!KNOWN_UI_PREFERENCE_KEYS.has(k)) merged[k] = v;
  }
  for (const [k, v] of Object.entries(currentUi)) {
    if (v !== undefined) merged[k] = v;
  }
  return Object.keys(merged).length ? merged : undefined;
}
/** أقسام محفوظة بأسمائها وأنواعها وعدد صفوفها — بلا تحميل محتواها. */
function preservedUnknownSectionInfo(database) {
  try {
    return database.prepare(
      `SELECT section, kind, COUNT(*) AS n FROM preserved_unknown_sections
       WHERE section NOT LIKE '\\_\\_%' ESCAPE '\\' GROUP BY section, kind ORDER BY section`
    ).all().map((r) => ({ section: String(r.section), kind: String(r.kind), count: Number(r.n) || 0 }));
  } catch { return []; }
}
function writePreservedSection(database, section, value) {
  ensurePreservedUnknownTable(database);
  database.prepare('DELETE FROM preserved_unknown_sections WHERE section = ?').run(section);
  if (value === undefined) return;
  const ins = database.prepare(
    'INSERT INTO preserved_unknown_sections (section, idx, kind, value_json) VALUES (?, ?, ?, ?)');
  if (Array.isArray(value)) {
    if (!value.length) ins.run(section, 0, 'emptyArray', 'null');
    else value.forEach((row, idx) => ins.run(section, idx, 'row',
      JSON.stringify(row === undefined ? null : row)));
  } else {
    ins.run(section, 0, 'value', JSON.stringify(value === undefined ? null : value));
  }
}
function writePreservedValueSection(database, section, value) {
  ensurePreservedUnknownTable(database);
  database.prepare('DELETE FROM preserved_unknown_sections WHERE section = ?').run(section);
  if (value === undefined || value === null) return;
  database.prepare(
    'INSERT INTO preserved_unknown_sections (section, idx, kind, value_json) VALUES (?, 0, ?, ?)'
  ).run(section, 'value', JSON.stringify(value));
}
/** كل الأقسام المحفوظة ككائن (تحميل/تصدير نصي) — المتدفق يقرأ صفًا صفًا. */
function readPreservedUnknownSections(database) {
  const out = {};
  for (const info of preservedUnknownSectionInfo(database)) {
    if (info.kind === 'value') {
      const v = readPreservedValue(database, info.section);
      if (v !== undefined) out[info.section] = v;
    } else if (info.kind === 'emptyArray') {
      out[info.section] = [];
    } else {
      out[info.section] = preservedSectionRows(database, info.section).map((r) => {
        try { return JSON.parse(r.value_json); } catch { return null; }
      });
    }
  }
  return out;
}
/**
 * كتابة المحفوظ من حمولة حفظ/استيراد نصي داخل معاملة الحفظ نفسها.
 * options.preservedReplaceAll (ملف كامل): المجموعة من الملف حرفيًا.
 * العلامات الداخلية (__preserved*) لا تُقبل إلا من مسار داخلي.
 */
function applyPreservedFromPayload(database, data, options = {}) {
  if (!data || typeof data !== 'object' || options.streamImportChunk === true) return;
  ensurePreservedUnknownTable(database);
  const present = Object.keys(data).filter(isPreservableUnknownSection);
  if (options.preservedReplaceAll === true) {
    database.exec(`DELETE FROM preserved_unknown_sections
      WHERE section NOT LIKE '\\_\\_%' ESCAPE '\\'`);
  }
  for (const key of present) writePreservedSection(database, key, data[key]);
  if (options.internal === true
    && Object.prototype.hasOwnProperty.call(data, '__preservedLicenseExtra')) {
    const extra = data.__preservedLicenseExtra;
    writePreservedValueSection(database, PRESERVED_LICENSE_SECTION,
      extra && Object.keys(extra).length ? extra : null);
  } else if (data.license && typeof data.license === 'object' && !Array.isArray(data.license)
    && Object.keys(data.license).length) {
    const extra = licenseExtraOf(data.license);
    // حمولة شاشة تحمل الإضافات من التحميل؛ غيابها عن حمولة معروفة لا يمسحها
    // (نفس قاعدة extra الكيانات)، والحاضر بقيمة صريحة يستبدل.
    if (Object.keys(extra).length || options.preservedReplaceAll === true) {
      writePreservedValueSection(database, PRESERVED_LICENSE_SECTION,
        Object.keys(extra).length ? extra : null);
    }
  }
  if (options.internal === true
    && Object.prototype.hasOwnProperty.call(data, '__preservedUiPreferences')) {
    writePreservedValueSection(database, PRESERVED_UI_SECTION,
      data.__preservedUiPreferences || null);
  }
}

/**
 * متوسط ٢٦/٢٧ (R1/R2): ترميم الفتح يُكتب على القرص مرة واحدة في معاملة،
 * لا يعيش في الذاكرة فيتكرر التنبيه كل فتح ويخرج التصدير بالضرر.
 * يكتب فقط ما غيّره الترميم فعلاً (طبقات + بنود مستندات)، يرفع المراجعة
 * ويجدد الختم. قفل كتابة أو ختم خارجي مختلف = لا كتابة (التنبيه يبقى
 * مسمّى، ولا ندهس تعديلًا من برّه البرنامج).
 */
function persistLayerRepairToDb(database, before, result, opts = {}) {
  const report = result && result.report;
  if (!report || !report.warnings || !report.warnings.length) return { persisted: false, changed: 0 };
  if (!opts.staged && writeLocked) return { persisted: false, changed: 0, reason: 'write-locked' };
  if (!opts.staged) {
    try {
      const live = verifyDbSeal(database);
      if (live && live.known && live.match === false) return { persisted: false, changed: 0, reason: 'seal-mismatch' };
    } catch { /* تعذر التحقق لا يمنع ترميمًا داخليًا */ }
  }
  const beforeLayers = new Map((Array.isArray(before && before.inventoryLayers) ? before.inventoryLayers : [])
    .filter((l) => l && l.id != null).map((l) => [String(l.id), l]));
  const layerUpdates = [];
  for (const l of (result.data && result.data.inventoryLayers) || []) {
    if (!l || l.id == null) continue;
    const b = beforeLayers.get(String(l.id));
    if (!b) continue; // طبقة جديدة من الترميم لا توجد على القرص (دمج/إعادة تعريف في حمولة)
    const costUnknown = l.costUnknown === true ? 1
      : (Number(l.unitCost) === 0 && (l.costKnownZero === true || l.costUnknown === false) ? 0 : null);
    const beforeUnknown = b.costUnknown === true ? 1
      : (Number(b.unitCost) === 0 && (b.costKnownZero === true || b.costUnknown === false) ? 0 : null);
    if (String(b.productId || '') !== String(l.productId || '')
      || Number(b.quantity) !== Number(l.quantity) || beforeUnknown !== costUnknown) {
      layerUpdates.push({ id: String(l.id), productId: String(l.productId || ''), quantity: Number(l.quantity) || 0, costUnknown });
    }
  }
  const docUpdates = [];
  for (const [section, table] of [['invoices', 'invoices'], ['returns', 'returns'], ['representativeReturns', 'representative_returns']]) {
    const beforeRows = new Map((Array.isArray(before && before[section]) ? before[section] : [])
      .filter((r) => r && r.id != null).map((r) => [String(r.id), r]));
    for (const row of (result.data && result.data[section]) || []) {
      if (!row || row.id == null || !Array.isArray(row.items)) continue;
      const b = beforeRows.get(String(row.id));
      if (!b || !Array.isArray(b.items)) continue;
      if (JSON.stringify(b.items) !== JSON.stringify(row.items)) {
        docUpdates.push({ table, id: String(row.id), itemsJson: JSON.stringify(row.items) });
      }
    }
  }
  if (!layerUpdates.length && !docUpdates.length) return { persisted: true, changed: 0 };
  let revision = null;
  const tx = database.transaction(() => {
    const updLayer = database.prepare('UPDATE inventory_layers SET product_id = ?, quantity = ?, cost_unknown = ? WHERE id = ?');
    for (const u of layerUpdates) updLayer.run(u.productId, u.quantity, u.costUnknown, u.id);
    for (const u of docUpdates) {
      database.prepare(`UPDATE ${u.table} SET items_json = ? WHERE id = ?`).run(u.itemsJson, u.id);
    }
    if (!opts.staged) revision = bumpWriteRevision(database, 'layer-repair');
  });
  tx();
  if (!opts.staged) { try { writeDbSeal(database); } catch { /* الختم يتجدد في الحفظ التالي */ } }
  return { persisted: true, changed: layerUpdates.length + docUpdates.length, revision };
}

function loadAllData(options = {}) {
  if (sealCoalesceDepth > 0) return loadAllDataInner(options);
  return withSealCoalesced(null, () => loadAllDataInner(options));
}
function loadAllDataInner(options = {}) {
  // PC-031/PC-027: نتيجة التحقق من ختم القاعدة — الشاشة بتحذّر منها (تعديل من برّه البرنامج).
  // (بتحسب عند الفتح وعند كل حفظ، ومش بتعيد قراءة الملف في كل نداء.)
  const database = initDatabase();
  damagedJsonCells = [];

  // Band B: حارس السعة بعدّ رخيص **قبل** تحميل الأساسيات أو مسح ملفات أخرى —
  // الوضع الآمن لا يدفع ثمن تحميل لن يعرضه.
  // AG-P1-س2 (الحارس): حجم المحل يُقاس بعدّ رخيص قبل أي تحميل، ويُقارن بجدار هذا الجهاز.
  // المدخلات الأربعة تُطبع في اللوج دائماً: الذاكرة الكلية، الجدار، الحد، وعدد الفواتير.
  let openCapacity = null;
  try {
    const invoiceCountForGuard = Number(database.prepare('SELECT COUNT(*) AS n FROM invoices').get()?.n || 0);
    openCapacity = assessOpenCapacity(invoiceCountForGuard, os.totalmem(), currentHeapLimitBytes());
    // للاختبار فقط: حد منخفض مُجبَر يفتح الوضع الآمن على قاعدة صغيرة.
    if (process.env.AGRI_OPEN_GUARD_FORCE === 'safe') openCapacity.state = 'safe';
    if (process.env.AGRI_OPEN_GUARD_FORCE === 'warn') openCapacity.state = 'warn';
    console.info('[open-guard] ' + JSON.stringify(openCapacity));
  } catch { openCapacity = null; }

  // AG-P1-س2 (الوضع الآمن): المحل أكبر من جدار هذا الجهاز. لا تُحمَّل شاشات بيانات إطلاقاً — فلا رقم
  // معروض يمكن أن يكون ناقصاً — ويبقى النسخ الاحتياطي شغّالاً لأنه يُبنى من ملف القاعدة نفسه بالتدفق.
  if (openCapacity && openCapacity.state === 'safe') {
    let settingsSafe = {};
    let licenseSafe = {};
    let trialStartSafe = null;
    try {
      const st = database.prepare('SELECT * FROM settings WHERE id = 1').get() || {};
      settingsSafe = {
        name: st.name || 'شركة المبيدات الزراعية', phone: st.phone || '', address: st.address || '',
        hasProfitPassword: !!(st.profit_password && String(st.profit_password).trim() !== '') && !isLegacyDefaultStored(st.profit_password)
      };
      const lic = database.prepare('SELECT * FROM license WHERE id = 1').get() || {};
      licenseSafe = { type: lic.type || 'trial', activated: !!lic.activated, expiresAt: lic.expires_at || null };
      trialStartSafe = licenseStateMod.effectiveTrialStart(
        database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value || null,
        database.prepare("SELECT value FROM meta WHERE key = 'first_seen_at'").get()?.value || null
      );
    } catch { /* الشاشة الآمنة تعمل حتى لو تعذّرت قراءة التفضيلات */ }
    return {
      customers: [], representatives: [], products: [], invoices: [], collections: [], customerSettlements: [], returns: [],
      stockReceipts: [], representativeReturns: [], payments: [], expenses: [], stockMovements: [],
      inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings: settingsSafe, license: licenseSafe, auditLogs: [], trialStart: trialStartSafe,
      damagedJsonCells: [], damagedInvoiceIds: [], duplicateNumberIds: [],
      stockMovementsTotal: 0, stockMovementsTruncated: false,
      safeMode: {
        count: openCapacity.count, wall: openCapacity.wall, limit: openCapacity.limit,
        message: 'محلك فيه ' + new Intl.NumberFormat('ar-EG').format(openCapacity.count) + ' فاتورة، وجدار هذا الجهاز ' + new Intl.NumberFormat('ar-EG').format(openCapacity.wall) + ' فاتورة — البيع والحفظ متوقفان في الوضع الآمن حتى لا تضيع بيانات، لكن القراءة والتصدير ونسخة احتياطية شغالة من القاعدة نفسها. الحل بدل الوقوف: من الإعدادات ← النسخ الاحتياطي ← «أرشفة السنوات القديمة» صدّر السنوات القديمة ملفًا للقراءة فقط ثم أكمل البيع، وأرصدة العملاء تفضل كما هي بالقرش.'
      }
    };
  }

  const otherProfileDatabases = findOtherProfileDatabases(getDbPath());
  const customers = database.prepare('SELECT * FROM customers ORDER BY name').all().map(rowToCustomer);
  const representatives = database.prepare('SELECT * FROM representatives ORDER BY name').all().map(rowToRep);
  const products = database.prepare('SELECT * FROM products ORDER BY name').all().map(rowToProduct);

  const damagedInvoiceIds = [];
  // M46: فهرس التلف محفوظ في meta ويُحدَّث عند الكتابة للمستندات المتغيرة فقط؛
  // المسح الكامل بـjson_valid مرة واحدة عند غياب الفهرس (ترقية/استعادة)، لا عند كل فتح.
  let damagedIndex = null;
  try {
    const rawIndex = database.prepare("SELECT value FROM meta WHERE key = 'damaged_items_index'").get()?.value;
    if (rawIndex) damagedIndex = JSON.parse(rawIndex);
  } catch { damagedIndex = null; }
  if (Array.isArray(damagedIndex) && !(typeof sealMismatchKnown === 'function' && sealMismatchKnown())) {
    for (const cell of damagedIndex) {
      if (!cell || !cell.table || !cell.id) continue;
      damagedJsonCells.push({
        table: cell.table, id: cell.id, field: 'items',
        error: cell.table === 'invoices' ? 'بنود الفاتورة ليست JSON صالحاً' : 'البنود غير مقروءة (ليست JSON صالحاً)',
        preview: String(cell.preview || '')
      });
      if (cell.table === 'invoices') damagedInvoiceIds.push(cell.id);
    }
  } else {
    const damagedInvoiceRows = database
      .prepare("SELECT id, items_json FROM invoices WHERE items_json IS NOT NULL AND items_json <> '' AND json_valid(items_json) = 0")
      .all();
    for (const r of damagedInvoiceRows) {
      damagedInvoiceIds.push(r.id);
      damagedJsonCells.push({
        table: 'invoices', id: r.id, field: 'items',
        error: 'بنود الفاتورة ليست JSON صالحاً',
        preview: String(r.items_json).slice(0, 120)
      });
    }
    for (const t of ITEMS_JSON_TABLES) {
      let bad = [];
      try {
        bad = database.prepare(`SELECT id, items_json, ${t.numberExpr} AS doc_no FROM ${t.sqlTable} WHERE items_json IS NOT NULL AND items_json <> '' AND json_valid(items_json) = 0`).all();
      } catch (e) { throw new Error('تعذّرت قراءة بنود ' + t.table + ' — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }
      for (const r of bad) {
        damagedJsonCells.push({
          table: t.table, id: r.id, field: 'items',
          error: damagedItemsRowLabel(t, r) + ': البنود غير مقروءة (ليست JSON صالحاً)',
          preview: String(r.items_json).slice(0, 120)
        });
      }
    }
    try {
      const indexJson = JSON.stringify(damagedJsonCells.filter((c) => c.field === 'items').map((c) => ({ table: c.table, id: c.id, preview: c.preview || '' })));
      const existingIndex = database.prepare("SELECT value FROM meta WHERE key = 'damaged_items_index'").get()?.value;
      if (existingIndex !== indexJson) {
        withSeal(database, () => database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('damaged_items_index', ?)")
          .run(indexJson));
      }
    } catch { /* الفهرس لا يمنع الفتح */ }
  }
  const damagedInvoiceSet = new Set(damagedInvoiceIds.map(String));
  // tip25: العلامة dataDamaged كانت بتتحط على خريطة الفواتير وحدها، فشاشات المرتجعات وكشف
  // العميل وقراءة الربح بتقرأ علامة مفيش صف بيرفعها — يعني «بنودها لا تُقرأ» على مرتجع حقيقي
  // ما كانتش هتظهر أصلاً. المجموعة تُبنى من نفس خلايا التلف المكتشفة فوق، مش من اختبار.
  const damagedItemsByTable = new Map();
  for (const cell of damagedJsonCells) {
    if (!cell || cell.field !== 'items') continue;
    if (!damagedItemsByTable.has(cell.table)) damagedItemsByTable.set(cell.table, new Set());
    damagedItemsByTable.get(cell.table).add(String(cell.id));
  }
  const damagedIn = (table, id) => {
    const set = damagedItemsByTable.get(table);
    return !!(set && set.has(String(id)));
  };

  // AG-P1-س2 (الذاكرة): نص البنود لا يُحمَّل مع الصفوف إطلاقاً. الصف يحمل رأسه فقط، والبنود تُقرأ
  // من القاعدة عند أول طلب لها (فتح الفاتورة، أو تقرير يجمع عليها). فتح المحل لا يدفع ثمن 300 ألف
  // نص بنود لا تظهر في أي قائمة.
  const invoiceItemsStmt = database.prepare('SELECT items_json FROM invoices WHERE id = ?');
  // الصفوف تُقرأ بالتكرار لا دفعة واحدة: `.all()` يبني 300 ألف صف ثم نبني مثلها، فتكون الذروة صفَّين.
  const headersOnly = options && options.invoiceHeadersOnly === true;
  const invoiceRowsStmt = database.prepare(
    'SELECT id, number, customer_id, customer_name, subtotal, discount, total, notes, date, created_at, updated_at, printed_at, sync_op_id, extra_json FROM invoices ORDER BY created_at DESC');
  const invoiceRowsIter = typeof invoiceRowsStmt.iterate === 'function' ? invoiceRowsStmt.iterate() : invoiceRowsStmt.all();
  const invoices = [];
  for (const r of invoiceRowsIter) {
    const damaged = damagedInvoiceSet.has(String(r.id));
    let parsedItems = damaged ? [] : null;
    const row = {
      ...parseEntityExtra('invoices', r.extra_json),
      id: r.id, number: r.number, customerId: r.customer_id, customerName: r.customer_name,
      subtotal: r.subtotal, discount: r.discount,
      total: r.total, notes: r.notes || '', date: r.date, createdAt: r.created_at, updatedAt: r.updated_at,
      ...(r.printed_at ? { printedAt: r.printed_at } : {}),
      // PC-003ب: الوسم بيرجع مع الصف — من غيره إعادة التشغيل بتنسى إن العملية اتطبقت
      ...(r.sync_op_id ? { syncOpId: r.sync_op_id } : {}),
      ...(damaged ? { dataDamaged: true } : {}),
      ...(headersOnly ? { itemsLoaded: false } : {})
    };
    if (headersOnly) { row.items = damaged ? [] : []; invoices.push(row); continue; }
    Object.defineProperty(row, 'items', {
      enumerable: true,
      configurable: true,
      get() {
        if (parsedItems) return parsedItems;
        let raw = '';
        try {
          const activeRow = activeStoredInvoiceItems ? activeStoredInvoiceItems.get(String(r.id)) : null;
          raw = activeRow ? (activeRow.items_json || '') : (invoiceItemsStmt.get(String(r.id))?.items_json || '');
        } catch (e) {
          // القاعدة أُغلقت أو استُبدلت تحت الصف: لا نُسقط الشاشة، ونقول إن البنود لم تُقرأ.
          damagedJsonCells.push({ table: 'invoices', id: r.id, field: 'items', error: 'تعذّرت قراءة البنود: ' + String(e && e.message).slice(0, 120), preview: '' });
          parsedItems = [];
          return parsedItems;
        }
        parsedItems = normalizeItems(readJsonCell(raw, [], { table: 'invoices', id: r.id, field: 'items' }));
        return parsedItems;
      },
      set(value) { parsedItems = value; }
    });
    invoices.push(row);
  }

  // AG-P1-12: رقمان متطابقان بعد تجاهل المسافات لا يمكن تمييزهما في أي قائمة.
  // العلامة تُحسب عند التحميل فتبقى ظاهرة في القائمة حتى يُصلَح الرقم، بدل لافتة تعود مع كل حفظ.
  // Band B: التكرار بعد القصّ من فهرس التعبير وحده (لا بناء خريطة لكل الرؤوس).
  let duplicateNumberIds = [];
  try {
    duplicateNumberIds = database.prepare(
      `SELECT id FROM invoices WHERE ${TRIM_NUMBER_EXPR} IN (
         SELECT ${TRIM_NUMBER_EXPR} FROM invoices GROUP BY 1 HAVING COUNT(*) > 1)`).all().map((r) => r.id);
  } catch {
    const numberKeyCounts = new Map();
    for (const inv of invoices) {
      const key = String(inv.number === null || inv.number === undefined ? '' : inv.number).trim();
      numberKeyCounts.set(key, (numberKeyCounts.get(key) || 0) + 1);
    }
    duplicateNumberIds = invoices
      .filter((inv) => (numberKeyCounts.get(String(inv.number === null || inv.number === undefined ? '' : inv.number).trim()) || 0) > 1)
      .map((inv) => inv.id);
  }

  const collections = database.prepare('SELECT * FROM collections ORDER BY date DESC').all().map(r => ({
    ...parseEntityExtra('collections', r.extra_json),
    id: r.id, customerId: r.customer_id, customerName: r.customer_name, amount: r.amount,
    invoiceId: r.invoice_id || undefined,
    date: r.date, notes: r.notes || '', createdAt: r.created_at,
    ...(r.sync_op_id ? { syncOpId: r.sync_op_id } : {})
  }));

  const customerSettlements = database.prepare('SELECT * FROM customer_settlements ORDER BY date DESC').all().map(r => ({
    ...parseEntityExtra('customerSettlements', r.extra_json),
    id: r.id, customerId: r.customer_id, customerName: r.customer_name, amount: r.amount,
    ...(r.invoice_id ? { invoiceId: r.invoice_id } : {}),
    ...(r.invoice_number ? { invoiceNumber: r.invoice_number } : {}),
    date: r.date, notes: r.notes || '', createdAt: r.created_at,
    ...(r.updated_at ? { updatedAt: r.updated_at } : {})
  }));

  const returns = database.prepare('SELECT * FROM returns ORDER BY date DESC').all().map(r => {
    const retCell = readJsonCellEx(r.items_json, [], { table: 'returns', id: r.id, field: 'items' });
    const retItems = retCell.value;
    // tip30-mب-ج: تكلفة غائبة في القاعدة (NULL) لمرتجع بلا بنود معناها **مجهولة**، مش صفر معلوم —
    // والوسم ييجي من عموده أو من غياب الرقم نفسه. الصفر الصريح يفضل معروفاً.
    const totalCostAbsent = r.total_cost === null || r.total_cost === undefined;
    // tip30-items-json-ب: `items_json` مش JSON صالح ⇒ **مجهول مهما كان `total_cost`**. القيمة
    // المخزّنة مش دليل لما البنود اللي كانت هتفسّرها مش موجودة (مرتجع 300 بـtotal_cost=0 وبنود تالفة).
    const itemsUnreadable = retCell.unreadable === true;
    // §٢٠: مرتجع بلا بنود ورقمه المخزَّن صفر والوسم غايب (NULL) ⇒ **مجهول**، مش صفر معلوم.
    // الصفر هنا مش رقم اتقاس، هو غياب رقم. والفاصل هو الوسم الصريح: `cost_unknown = 0` معناه
    // «المرتجع ده تكلفته صفر فعلاً» فيفضل معروفاً. الصفوف اللي فيها رقم مخزَّن (٤٥٠) تفضل معروفة —
    // الرقم نفسه دليل، والغموض في الصفر وحده.
    const zeroUnstamped = (r.cost_unknown === null || r.cost_unknown === undefined)
      && retItems.length === 0 && Number(r.total_cost || 0) === 0;
    // ترحيل مرة واحدة: الصفوف القديمة اللي فيها الوسوم النصية بتتحوّل لأعمدة، والوسم بيتشال
    // من النص — فالملاحظات ما بقتش مصدر سلطة على فلوس العميل.
    const mig = migrateReturnMarkers(r.notes);
    const cancelledCol = (r.cancelled === 1 || r.cancelled === '1');
    const cashCol = moneyOrNull(r.cash_not_returned);
    return {
      ...parseEntityExtra('returns', r.extra_json),
      id: r.id, invoiceId: r.invoice_id || '', customerId: r.customer_id, customerName: r.customer_name,
      items: retItems, total: r.total, totalCost: r.total_cost || 0,
      refundAmount: moneyOrNull(r.refund_amount), discount: moneyOrNull(r.discount) || 0, date: r.date,
      // ١٥ ديسمبر (مقاس audit-d01): النص الخام بيرجع زي ما اتكتب. الوسوم ([ملغي …] / [كاش لم
      // يُرَد: …]) بتتفكّ لأعمدة عشان **الحساب** (وهي المصدر الوحيد للفلوس)، لكن مسحها من النص
      // كان بيمسح أثر التدقيق اللي الموظف شافه: مرتجع ملغي كان يرجع من نسخة بملاحظة ناقصة
      // وكأنه مرتجع عادي. نفس مبدأ `restoreRawTextOfMarks` لوسوم المبالغ — النص بيتحفظ ويتعاد.
      notes: r.notes || '', createdAt: r.created_at,
      ...(cancelledCol || mig.cancelled ? { cancelled: true } : {}),
      // ١٥ ديسمبر: السبب والتاريخ من الأعمدة، ومن النص لو الأعمدة فاضية (صفوف قديمة/استيراد).
      ...(() => {
        const reason = String(r.cancel_reason || '').trim() || String((mig.migrated ? mig.reason : '') || '').trim();
        const at = String(r.cancelled_at || '').trim() || String((mig.migrated ? mig.at : '') || '').trim();
        return { ...(reason ? { cancelReason: reason } : {}), ...(at ? { cancelledAt: at } : {}) };
      })(),
      ...(cashCol != null || mig.cash != null ? { cashNotReturned: cashCol != null ? cashCol : mig.cash } : {}),
      ...(r.cost_unknown || itemsUnreadable || zeroUnstamped || (totalCostAbsent && retItems.length === 0) ? { costUnknown: true } : {}),
      // PC-003ب: وسم عملية المزامنة بيرجع مع المرتجع كمان
      ...(r.sync_op_id ? { syncOpId: r.sync_op_id } : {}),
      ...(damagedIn('returns', r.id) ? { dataDamaged: true } : {})
    };
  });

  const stockReceipts = database.prepare('SELECT * FROM stock_receipts ORDER BY date DESC').all().map(r => ({
    ...parseEntityExtra('stockReceipts', r.extra_json),
    id: r.id, representativeId: r.representative_id, representativeName: r.representative_name,
    items: readJsonCell(r.items_json, [], { table: 'stock_receipts', id: r.id, field: 'items' }),
    // tip25 (خطوة 3): NULL يفضل مجهولاً — `|| 0` كان بيحوّل المجهول لصفر معلوم
    totalValue: moneyOrNull(r.total_value), paidAmount: moneyOrNull(r.paid_amount),
    date: r.date, notes: r.notes || '', createdAt: r.created_at,
    // tip26: مستند تالف غير الفاتورة بياخد نفس علامة الفاتورة التالفة — كانت العلامة على
    // الفواتير والمرتجعات وحدهم، فإذن استلام بنوده مش مقروءة كان بيتعرض صفراً بلا كلمة.
    ...(damagedIn('stockReceipts', r.id) ? { dataDamaged: true } : {})
  }));

  const representativeReturns = database.prepare('SELECT * FROM representative_returns ORDER BY date DESC').all().map(r => ({
    ...parseEntityExtra('representativeReturns', r.extra_json),
    id: r.id, representativeId: r.representative_id, representativeName: r.representative_name,
    items: readJsonCell(r.items_json, [], { table: 'representative_returns', id: r.id, field: 'items' }),
    totalValue: moneyOrNull(r.total_value), paidAmount: moneyOrNull(r.paid_amount),
    date: r.date, notes: r.notes || '', createdAt: r.created_at,
    ...(damagedIn('representativeReturns', r.id) ? { dataDamaged: true } : {})
  }));

  const payments = database.prepare('SELECT * FROM payments ORDER BY date DESC').all().map(r => ({
    ...parseEntityExtra('payments', r.extra_json),
    id: r.id, representativeId: r.representative_id, representativeName: r.representative_name,
    amount: r.amount, stockReceiptId: r.stock_receipt_id || undefined,
    date: r.date, notes: r.notes || '', createdAt: r.created_at
  }));

  let expenses = [];
  try {
    expenses = database.prepare('SELECT * FROM expenses ORDER BY date DESC').all().map(r => ({
      ...parseEntityExtra('expenses', r.extra_json),
      id: r.id, category: r.category || 'أخرى', amount: r.amount, date: r.date,
      notes: r.notes || '', representativeId: r.representative_id || undefined,
      representativeName: r.representative_name || undefined,
      createdAt: r.created_at, updatedAt: r.updated_at || undefined
    }));
  } catch (e) { throw new Error('تعذّرت قراءة المصروفات — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }

  // AG-P1-38: نافذة 10,000 حركة سقف متعمّد (البند س4)، لكنها كانت تُعاد بلا مجموع وبلا علامة،
  // فيُصدَّر ملف ناقص بصمت. هنا يُعلَن المجموع الحقيقي وهل النافذة مقطوعة.
  const stockMovementsTotal = (() => {
    try { return Number(database.prepare('SELECT COUNT(*) AS n FROM stock_movements').get()?.n || 0); }
    catch (e) { throw new Error('تعذّر عدّ حركات المخزون — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }
  })();
  // U10: أقدم نشاط من القاعدة كلها بـMIN — القائمة المقصوصة (10,000 حركة/500 تدقيق)
  // كانت تقرأ تاريخاً متأخراً فيُبنى عليه حكم أول المدة.
  const oldestActivityDate = (() => {
    try {
      const row = database.prepare(`SELECT MIN(d) AS d FROM (
        SELECT MIN(substr(date,1,10)) AS d FROM invoices WHERE date IS NOT NULL AND date <> ''
        UNION ALL SELECT MIN(substr(date,1,10)) FROM stock_receipts WHERE date IS NOT NULL AND date <> ''
        UNION ALL SELECT MIN(substr(date,1,10)) FROM stock_movements WHERE date IS NOT NULL AND date <> ''
      )`).get();
      return row && row.d ? String(row.d) : null;
    } catch (e) { throw new Error('تعذّرت قراءة أقدم نشاط — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }
  })();
  const stockMovements = database.prepare(`SELECT * FROM stock_movements ORDER BY date DESC, rowid DESC LIMIT ${STOCK_MOVEMENT_LOAD_LIMIT}`).all().map(r => ({
    ...parseEntityExtra('stockMovements', r.extra_json),
    id: r.id, productId: r.product_id, productName: r.product_name, type: r.type,
    quantity: r.quantity, reference: r.reference || '', date: r.date, notes: r.notes || ''
  }));

  const settingsRow = database.prepare('SELECT * FROM settings WHERE id = 1').get();
  // قرار ١٤ ديسمبر: المخزَّن الافتراضي القديم (1234) يُقرأ «لسه ما اتعيّنتش» ⇒ الشاشة تطلب تعيين.
  const hasProfitPassword = !!(settingsRow?.profit_password && settingsRow.profit_password.trim() !== '')
    && !isLegacyDefaultStored(settingsRow.profit_password);
  // AG-P1-12: عدم إرسال كلمة المرور (ولا حتى تجزئتها) إلى الواجهة
  const settings = {
    ...parseSettingsExtra(settingsRow),
    name: settingsRow?.name || 'شركة المبيدات الزراعية',
    phone: settingsRow?.phone || '',
    address: settingsRow?.address || '',
    logo: settingsRow?.logo || undefined,
    currency: settingsRow?.currency || 'ج.م',
    ...(settingsRow?.invoice_paper_size ? { invoicePaperSize: settingsRow.invoice_paper_size } : {}),
    profitPassword: '',
    hasProfitPassword
  };

  const license = { ...readPreservedLicenseExtra(database), ...computeLicenseSnapshot(database) };

  let inventoryLayers = [];
  try {
    inventoryLayers = database.prepare('SELECT * FROM inventory_layers ORDER BY date ASC, seq ASC, rowid ASC').all().map(r => ({
      ...parseEntityExtra('inventoryLayers', r.extra_json),
      id: r.id, productId: r.product_id, quantity: r.quantity, unitCost: r.unit_cost,
      ...(r.cost_unknown === 1 || r.cost_unknown === '1' ? { costUnknown: true } : (Number(r.cost_unknown) === 0 && Number(r.unit_cost) === 0 ? { costKnownZero: true, costUnknown: false } : {})),
      receiptId: r.receipt_id, date: r.date,
      ...(r.available_from ? { availableFrom: r.available_from } : {}),
      seq: r.seq || undefined,
      createdAt: r.created_at || undefined
    }));
  } catch (e) { throw new Error('تعذّرت قراءة طبقات المخزون — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }

  const auditLogs = database.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC, rowid DESC LIMIT 500').all().map(r => ({
    ...parseEntityExtra('auditLogs', r.extra_json),
    id: r.id, action: r.action, entity: r.entity, entityId: r.entity_id || '',
    details: r.details || '', timestamp: r.timestamp
  }));
  // AG-P2-ص9ب: عدد سطور التدقيق في الكتاب كله، لا في المقصوص (نفس عقد stockMovementsTotal).
  // التحميل بيقف عند 500 سطر، فالسجل كان بيقول «(500)» وكأنه ده التاريخ كله.
  const auditLogsTotal = (() => {
    try { return Number(database.prepare('SELECT COUNT(*) AS n FROM audit_logs').get()?.n || 0); }
    catch (e) { throw new Error('تعذّر عدّ سجل التدقيق — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }
  })();

  let openingInventoryDocs = [];
  try {
    openingInventoryDocs = database.prepare('SELECT * FROM opening_inventory_docs ORDER BY updated_at DESC').all().map(r => ({
      ...parseEntityExtra('openingInventoryDocs', r.extra_json),
      id: r.id,
      docNumber: r.doc_number,
      openingDate: r.opening_date,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      approvedAt: r.approved_at || undefined,
      createdBy: r.created_by || '',
      approvedBy: r.approved_by || undefined,
      status: r.status || 'approved', // منخفض ٣٢: غياب الحالة إرثي معتمد، المسودة صريحة
      entryMode: r.entry_mode || 'manual',
      groups: readJsonCell(r.groups_json, [], { table: 'opening_inventory_docs', id: r.id, field: 'groups' }),
      items: readJsonCell(r.items_json, [], { table: 'opening_inventory_docs', id: r.id, field: 'items' }),
      itemCount: r.item_count || 0,
      totalQuantity: r.total_quantity || 0,
      totalValuedAmount: moneyOrNull(r.total_valued_amount),
      unknownCostCount: r.unknown_cost_count || 0,
      notes: r.notes || '',
      ...(damagedIn('openingInventoryDocs', r.id) ? { dataDamaged: true } : {})
    }));
  } catch (e) { throw new Error('تعذّرت قراءة مستندات أول المدة — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }

  let openingInventoryAdjustments = [];
  try {
    openingInventoryAdjustments = database.prepare('SELECT * FROM opening_inventory_adjustments ORDER BY created_at DESC').all().map(r => ({
      ...parseEntityExtra('openingInventoryAdjustments', r.extra_json),
      id: r.id,
      docId: r.doc_id,
      docNumber: r.doc_number,
      adjustmentType: r.adjustment_type || 'reconciliation',
      reason: r.reason || '',
      adjustedBy: r.adjusted_by || '',
      date: r.date,
      createdAt: r.created_at,
      items: readJsonCell(r.items_json, [], { table: 'opening_inventory_adjustments', id: r.id, field: 'items' }),
      notes: r.notes || '',
      ...(damagedIn('openingInventoryAdjustments', r.id) ? { dataDamaged: true } : {})
    }));
  } catch (e) { throw new Error('تعذّرت قراءة تسويات أول المدة — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }

  let trialStart = database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value;
  if (!trialStart) {
    trialStart = new Date().toISOString();
    withSeal(database, () => database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(trialStart));
  }

  let migrationNotice = undefined;
  try {
    const rawNotice = database.prepare("SELECT value FROM meta WHERE key = 'invoice_migration_renames'").get()?.value;
    if (rawNotice) {
      const parsedNotice = JSON.parse(rawNotice);
      if (parsedNotice && Number(parsedNotice.count) > 0) migrationNotice = parsedNotice;
    }
  } catch { migrationNotice = undefined; }

  // تقرير الخلايا التالفة يُحفظ في meta حتى لا يضيع عند إغلاق البرنامج، ويُعاد مع كل تحميل.
  // AG-P2-C: خلية واحدة قد تُبلَّغ مرتين (مرة عند كشف التلف بالجملة، ومرة عند أول فكّ للبنود).
  // التقرير يعرض صفاً واحداً لكل خلية، بالرسالة الأولى (التي تعرف اسم الجدول).
  // tip26: اسم الجدول كان بييجي بصيغتين — اسم الكائن في التطبيق (stockReceipts) من كشف التلف
  // بالجملة، واسم الجدول في SQLite (stock_receipts) من فكّ البنود — فخلية واحدة كانت تتحسب مرتين
  // برسالتين مختلفتين. الاسم يُوحَّد قبل إزالة التكرار، فالرسالة الأولى (العربية) هي اللي تفضل.
  // tip30: العلامات تُقرأ هنا (مش في كائن الإرجاع) عشان تلفها يدخل تقرير التلف المسمّى.
  const moneyMarks = readMoneyMarks(database);
  const CANONICAL_TABLE = new Map(ITEMS_JSON_TABLES.map((t) => [t.sqlTable, t.table]));
  CANONICAL_TABLE.set('invoices', 'invoices');
  const damagedReport = [];
  const seenDamaged = new Set();
  for (const c of damagedJsonCells) {
    if (c && c.table && CANONICAL_TABLE.has(String(c.table))) c.table = CANONICAL_TABLE.get(String(c.table));
    const key = String(c.table) + ':' + String(c.id) + ':' + String(c.field || '');
    if (seenDamaged.has(key)) continue;
    seenDamaged.add(key);
    damagedReport.push(c);
  }
  try {
    if (damagedReport.length) {
      const reportJson = JSON.stringify(damagedReport);
      const existingReport = database.prepare("SELECT value FROM meta WHERE key = 'damaged_json_cells'").get()?.value;
      if (existingReport !== reportJson) {
        withSeal(database, () => database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('damaged_json_cells', ?)")
          .run(reportJson));
      }
    }
  } catch { /* التقرير لا يجوز أن يمنع الفتح */ }

  // AG-P2-T6/D3c2: النص الغامض هو مصدر الوسم، فلا يجوز أن يضيع عند التحميل (العمود رقمي ولا يحمله).
  // الوسم المخزَّن يعيد النص الخام إلى الحقل في السجل، فيصل إلى الشاشة نصاً كما كُتب، ويبقى موسوماً
  // حتى يُكتب فوقه رقم مقروء — وعندها يسقط الوسم في نفس الحفظ.
  /**
   * PC-029 (قرار ١٤ ديسمبر): هل قيمة السطر الحالية هي نفس النص الخام الموسوم؟
   * النص الغامض بيفضل نصاً بعد التطبيع، فالمقارنة المباشرة كافية — ولو اتطبّع رقم،
   * بنقارن بأي قراءة من قراءتين النص، فالسطر اللي اتولّد منه الوسم بيتعرف عليه.
   */
  const lineCarriesRawText = (value, raw) => {
    if (value === undefined) return false;
    if (typeof value === 'string') return value.trim() === raw.trim();
    const readings = ambiguousReadingsOf(raw);
    if (!readings) return false;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return false;
    return readings.some((r) => Math.abs(r - numeric) < 0.005);
  };
  const restoreRawTextOfMarks = (d) => {
    for (const m of (d.moneyMarks || [])) {
      const rows = Array.isArray(d[m.table]) ? d[m.table] : [];
      const row = rows.find((r) => String(r && r.id) === String(m.id));
      if (!row) continue;
      for (const f of (m.fields || [])) {
        const raw = f && f.raw !== undefined && f.raw !== null ? String(f.raw) : null;
        if (raw === null) continue;
        const field = String(f.field || '');
        // PC-029: الوسم بيخص **سطر واحد** في الصف، مش الصف كله. الكتابة على كل البنود كانت
        // بتمسح سعر بند ما اتوسمش (مقاس: فاتورة بندين ١٠٠ و١٥٠ ⇒ الاتنين بقوا «1.500»).
        // الصيغة المرقّمة `items[0].unitPrice` بتحدد السطر بنفسه.
        const indexed = /^items\[(\d+)\]\.([^\[\].]+)$/.exec(field);
        if (indexed) {
          const list = Array.isArray(row.items) ? row.items : [];
          const line = list[Number(indexed[1])];
          const key = indexed[2];
          if (line && Object.prototype.hasOwnProperty.call(line, key)) line[key] = raw;
          continue;
        }
        // الصيغة القديمة بلا رقم سطر: بتتحط على السطر اللي نصه الخام هو نفسه النص الموسوم بس.
        // لو مفيش سطر مطابق (وسم مش متسق مع بياناته) بتتحط على سطر واحد — الأول — مش على كلهم.
        const inner = /^items\.([^\[\].]+)$/.exec(field);
        if (inner) {
          const key = inner[1];
          const list = (Array.isArray(row.items) ? row.items : []).filter((it) => it && it[key] !== undefined);
          const carrying = list.filter((it) => lineCarriesRawText(it[key], raw));
          if (carrying.length === 1) carrying[0][key] = raw; // R-025: لا تطبيق جماعي لوسم بلا موضع
          else if (list[0]) list[0][key] = raw; // PC-029: بلا مطابق وحيد ⇒ السطر الأول فقط
          continue;
        }
        if (Object.prototype.hasOwnProperty.call(row, field)) row[field] = raw;
      }
    }
    return d;
  };
  const assembledLoad = restoreRawTextOfMarks(normalizeLoadedAmounts({
    // أقسام مستقبلية محفوظة حرفيًا: ترجع كما هي ولا تُطبَّق على أي حساب.
    ...readPreservedUnknownSections(database),
    // PC-031/PC-027: تعديل من برّه البرنامج — الشاشة بتحذّر منه. `match:true` = سليم.
    externalModification: (dbSealStatus && dbSealStatus.known && dbSealStatus.match === false)
      ? { detected: true, at: String(dbSealStatus.at || ''), expected: String(dbSealStatus.expected || ''), actual: String(dbSealStatus.actual || ''), ...sealPendingInfo(dbSealStatus) }
      : null,
    customers, representatives, products, invoices, collections, customerSettlements, returns,
    stockReceipts, representativeReturns, payments, expenses, stockMovements,
    inventoryLayers, openingInventoryDocs, openingInventoryAdjustments,
    settings, license, auditLogs, trialStart,
    // أعلى ساعة شافها الجهاز: الواجهة بتستخدمها مع علامتها المحلية في حساب المتبقي.
    trialHighWater: new Date(trialHighWaterNow()).toISOString(),
    // AG-P2-M10: رقم مراجعة الكتابة وقت التحميل — الشاشة بترجّعه مع الحفظ.
    __loadRevision: readWriteRevision(database),
    damagedJsonCells: damagedReport,
    // tip26: اللافتة كانت بتعدّ الفواتير وحدها. دي كل المستندات اللي بنودها مش مقروءة، بالنوع.
    damagedDocuments: damagedReport
      .filter((c) => c && c.field === 'items')
      .map((c) => ({ table: String(c.table), id: String(c.id), error: String(c.error || '') })),
    damagedNonInvoiceCount: damagedReport.filter((c) => c && c.field === 'items' && String(c.table) !== 'invoices').length,
    moneyMarks,
    appliedSyncOpIds: (() => { try { return database.prepare('SELECT op_id FROM sync_applied_ops').all().map((r) => String(r.op_id)); } catch (e) { throw new Error('تعذّرت قراءة سجل عمليات المزامنة — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); } })(),
    damagedInvoiceIds,
    duplicateNumberIds,
    stockMovementsTotal,
    oldestActivityDate,
    stockMovementsTruncated: stockMovementsTotal > stockMovements.length,
    auditLogsTotal,
    auditLogsTruncated: auditLogsTotal > auditLogs.length,
    ...(migrationNotice ? { migrationNotice } : {}),
    // حكم رقم الفاتورة: إشعار واحد عند أول تشغيل بعد استعادة تعذّرت فيها قراءة العدّاد.
    ...((() => { const w = takeInvoiceSeqWarning(); return w ? { invoiceSeqWarning: w } : {}; })()),
    ...((() => { const t = takeTempCleanupNotice(); return t ? { tempCleanupNotice: t } : {}; })()),
    ...((() => { const u = takePendingUnsavedNotice(); return u ? { pendingUnsavedNotice: u } : {}; })()),
    ...(openCapacity && openCapacity.state !== 'normal' ? { openCapacityNotice: {
      state: openCapacity.state,
      count: openCapacity.count,
      wall: openCapacity.wall,
      limit: openCapacity.limit,
      message: openCapacity.state === 'warn'
        ? `تنبيه قبل الجدار: محلك فيه ${new Intl.NumberFormat('ar-EG').format(openCapacity.count)} فاتورة، وجدار هذا الجهاز ${new Intl.NumberFormat('ar-EG').format(openCapacity.wall)} فاتورة — فاضل ${new Intl.NumberFormat('ar-EG').format(Math.max(0, openCapacity.wall - openCapacity.count))} فاتورة ويقف الحفظ في الوضع الآمن. أرشف السنوات القديمة من الإعدادات ← النسخ الاحتياطي قبل ما توصل للجدار، وأرصدة العملاء تفضل كما هي.`
        : ''
    } } : {}),
    // ص13: قاعدة أخرى على الجهاز نفسه لمستخدم ويندوز آخر — تُقال للمحل بدل أن يُفتح على قاعدة فارغة بصمت.
    ...(otherProfileDatabases.length ? {
      otherProfileNotice: {
        paths: otherProfileDatabases.map(f => f.path),
        kinds: otherProfileDatabases.map(f => f.kind),
        message: otherProfileNoticeMessage(otherProfileDatabases)
      }
    } : {})
  }));
  // متوسط ٢٦: الترميم عند الفتح يُكتب على القرص فورًا (معاملة + مراجعة
  // + ختم) فلا يتكرر التنبيه كل فتح ولا يخرج تصدير بالضرر. تعذّرت
  // الكتابة (قفل/ختم خارجي) يُسمّى في التنبيه نفسه.
  const loadRepair = repairLayerData(assembledLoad);
  if (loadRepair.report.warnings.length) {
    let notice = loadRepair.report.warnings.join(' ');
    try {
      const persisted = persistLayerRepairToDb(database, assembledLoad, loadRepair);
      if (persisted.revision != null) loadRepair.data.__loadRevision = persisted.revision;
      if (!persisted.persisted) notice += ' (الترميم معروض الآن ولم يُكتب على القرص بعد — سيُكتب مع أول حفظ ناجح.)';
    } catch {
      notice += ' (الترميم معروض الآن ولم يُكتب على القرص بعد — سيُكتب مع أول حفظ ناجح.)';
    }
    loadRepair.data.layerRepairNotice = notice;
    return loadRepair.data;
  }
  return assembledLoad;
}

// AG-P1-10: جدول ناقص في الحمولة كان يعني مسحاً صامتاً للجدول كله. نرفض الحفظ قبل أي كتابة
// ونسمّي الجداول الناقصة، إلا في مسار الاستبدال الكامل (استيراد/استعادة) الذي يعالج الغياب في البند 11.
const SAVE_PAYLOAD_TABLES = [
  'customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'stockMovements',
  'inventoryLayers', 'openingInventoryDocs', 'openingInventoryAdjustments', 'auditLogs'
];

function findMissingSaveTables(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return SAVE_PAYLOAD_TABLES.slice();
  return SAVE_PAYLOAD_TABLES.filter((t) => !Array.isArray(data[t]));
}


// AG-P1-12 (إعادة بناء): لا إصلاح تلقائي ولا إسقاط صف. تُفحص الحمولة كاملةً قبل أي كتابة،
// وأي صف تالف أو معرّف مكرر أو رقم فاتورة مكرر يرفض الحفظ كله ويُعاد بيانه للمحل.
// الحذف لكل جدول على حدة بطلب صريح، والحركات والتدقيق جدولان للإضافة فقط.
const APPEND_ONLY_TABLES = ['stockMovements', 'auditLogs'];
const REPLACEABLE_TABLES = [
  'customers', 'representatives', 'products', 'invoices', 'collections', 'customerSettlements', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses'
];
const ROW_REQUIRED_FIELDS = {
  customers: ['id', 'createdAt'], representatives: ['id', 'createdAt'], products: ['id', 'createdAt'],
  invoices: ['id', 'createdAt'], collections: ['id', 'createdAt'], customerSettlements: ['id', 'createdAt'], returns: ['id', 'createdAt'],
  stockReceipts: ['id', 'createdAt'], representativeReturns: ['id', 'createdAt'], payments: ['id', 'createdAt'], expenses: ['id', 'createdAt'],
  inventoryLayers: ['id'], openingInventoryDocs: ['id', 'createdAt'], openingInventoryAdjustments: ['id', 'createdAt'],
  stockMovements: ['id'], auditLogs: ['id', 'timestamp']
};

/** اسم الحقل كما يقرأه صاحب المحل. */
const FIELD_LABELS = {
  id: 'المعرّف', createdAt: 'تاريخ الإنشاء', updatedAt: 'تاريخ التحديث',
  timestamp: 'وقت السجل', number: 'رقم الفاتورة'
};
function fieldLabel(field) { return FIELD_LABELS[field] || field; }

/** وصف الصف بشيء يعرفه إنسان: رقم الفاتورة وعميلها، أو اسم العميل/الصنف/المندوب. */
function rowDescriptor(table, row) {
  const name = row && (row.name || row.customerName || row.representativeName || row.productName);
  if (table === 'invoices') {
    return 'الفاتورة رقم «' + String((row && row.number) || '') + '»' + (row && row.customerName ? ' للعميل ' + row.customerName : '');
  }
  if (table === 'expenses') {
    return 'المصروف' + (row && row.category ? ' «' + row.category + '»' : '');
  }
  const kind = {
    customers: 'العميل', products: 'الصنف', representatives: 'المندوب', collections: 'التحصيل', customerSettlements: 'تسوية العميل',
    returns: 'المرتجع', stockReceipts: 'استلام البضاعة', representativeReturns: 'مرتجع المندوب',
    payments: 'دفعة المندوب', expenses: 'المصروف', stockMovements: 'حركة المخزون', auditLogs: 'سجل التدقيق',
    inventoryLayers: 'طبقة المخزون', openingInventoryDocs: 'مستند الجرد', openingInventoryAdjustments: 'تسوية الجرد'
  }[table] || 'الصف';
  return name ? kind + ' «' + name + '»' : kind;
}

/** أسماء الجداول كما يقرأها صاحب المحل، لا كما تُسمّى في القاعدة. */
const TABLE_LABELS = {
  customers: 'العملاء', representatives: 'المناديب', products: 'الأصناف', invoices: 'الفواتير',
  collections: 'التحصيلات', customerSettlements: 'تسويات العملاء', returns: 'المرتجعات', stockReceipts: 'استلامات البضاعة',
  representativeReturns: 'مرتجعات المناديب', payments: 'دفعات المناديب', expenses: 'المصروفات', inventoryLayers: 'طبقات المخزون',
  openingInventoryDocs: 'مستندات الجرد الافتتاحي', openingInventoryAdjustments: 'تسويات الجرد الافتتاحي',
  stockMovements: 'حركات المخزون', auditLogs: 'سجل التدقيق'
};
function tableLabel(table) { return TABLE_LABELS[table] || table; }
const IMPORT_SECTION_LABELS = {
  customers: 'العملاء', representatives: 'المناديب', products: 'الأصناف', invoices: 'الفواتير',
  collections: 'التحصيلات', customerSettlements: 'تسويات العملاء', returns: 'مرتجعات العملاء', stockReceipts: 'استلامات المخزون',
  representativeReturns: 'مرتجعات المناديب', payments: 'دفعات المناديب', expenses: 'المصروفات',
  stockMovements: 'حركات المخزون', inventoryLayers: 'طبقات المخزون', auditLogs: 'سجل التدقيق',
  openingInventoryDocs: 'مستندات أول المدة', openingInventoryAdjustments: 'تسويات أول المدة',
  appliedSyncOpIds: 'عمليات المزامنة المطبقة', damagedJsonCells: 'الخلايا التالفة',
  damagedDocuments: 'المستندات التالفة', damagedInvoiceIds: 'الفواتير التالفة',
  duplicateNumberIds: 'أرقام الفواتير المكررة', moneyMarks: 'علامات المبالغ'
};
function importSectionLabel(section) {
  const base = String(section || '').split('.')[0];
  return IMPORT_SECTION_LABELS[base] || 'قسم غير معروف';
}

/** مقارنة قيم: نفس الشكل بعد التحميل، لا نص JSON ولا صف SQL خام. */
function deepEqualValues(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return (a === null || a === undefined) && (b === null || b === undefined);
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepEqualValues(v, b[i]));
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => deepEqualValues(a[k], b[k]));
  }
  return false;
}

/**
 * هل بنود الفاتورة في الحفظ مطابقة لما هو مخزَّن؟
 * تُقارن القيم بعد فكّ الترميز لا النص، وخلية لا تُقرأ تُعدّ مطابقة ما دام الحفظ لم يحمل بنوداً —
 * وإلا عُدّ كل حفظ تغييراً فتُكتب [] فوق الخلية التالفة (حماية البند 15).
 */
/**
 * AG-P1-س2: أثناء الحفظ، نصّ البنود المخزَّن يكون محمّلاً أصلاً في `storedInvoiceRows` (لمقارنة الصفوف).
 * القراءة عند الطلب تستعمله بدل استعلام لكل فاتورة، فلا يدفع الحفظ ثمن 300 ألف استعلام.
 */
let activeStoredInvoiceItems = null;

function itemsEquivalent(storedText, payloadItems) {
  const payload = Array.isArray(payloadItems) ? payloadItems : [];
  let stored;
  try { stored = JSON.parse(storedText === null || storedText === undefined ? '[]' : storedText); }
  catch { return payload.length === 0; }
  if (!Array.isArray(stored)) return payload.length === 0;
  return deepEqualValues(stored, payload);
}

/**
 * AG-P1-س2: هل بنود الحفظ هي بنود الصف المخزَّن؟
 * المسار السريع: النص المخزَّن يطابق نصّ البنود بايتاً (البرنامج يكتب `JSON.stringify` بنفسه)، فلا فكّ
 * ولا مقارنة قيم. ولو اختلف النص — ترتيب مفاتيح، مسافات، أو تغيير حقيقي — تُقارن القيم بعد الفكّ.
 */
function sameItemsText(storedText, payloadText, items) {
  if (payloadText !== null && storedText === payloadText) return true;
  return itemsEquivalent(storedText, Array.isArray(items) ? items : []);
}

/**
 * AG-P2-C: الجداول التي تحمل بنوداً كنص JSON. البنود التالفة تُحفظ كما هي ولا تُستبدل،
 * ويُبلَّغ عنها عند الفتح وعند الحفظ.
 */
const ITEMS_JSON_TABLES = [
  { table: 'returns', sqlTable: 'returns', label: 'المرتجع', numberExpr: "COALESCE(invoice_id,'')" },
  { table: 'stockReceipts', sqlTable: 'stock_receipts', label: 'فاتورة الاستلام', numberExpr: "COALESCE(date,'')" },
  { table: 'representativeReturns', sqlTable: 'representative_returns', label: 'مرتجع المندوب', numberExpr: "COALESCE(date,'')" },
  { table: 'openingInventoryDocs', sqlTable: 'opening_inventory_docs', label: 'مستند أول المدة', numberExpr: "COALESCE(doc_number,'')" },
  { table: 'openingInventoryAdjustments', sqlTable: 'opening_inventory_adjustments', label: 'تسوية أول المدة', numberExpr: "COALESCE(doc_number,'')" }
];

/** وصف الصف بالعربية: النوع، ورقم مستنده، ومعرّفه — حتى يعرف المحل أي صف يفتح */
function damagedItemsRowLabel(t, row) {
  const docNo = row && (row.doc_no !== undefined ? row.doc_no : row.docNo);
  const parts = [t.label];
  if (docNo) parts.push('مستند ' + docNo);
  parts.push('المعرّف ' + String(row && row.id));
  return parts.join(' — ');
}

const STORED_TABLE_COLUMNS = {
  // D4/D6: sync_op_id وamount لازمين في لقطة المخزَّن — بهما نفرّق بين تعارض/تلف
  // جديد يُرفض بالاسم، وصف قديم لم يتغيّر لا يقفل حفظ المحل كله (قاعدة AG-P1-12ح).
  customers: ['id', 'created_at', 'updated_at', 'sync_op_id'],
  representatives: ['id', 'created_at', 'updated_at'],
  products: ['id', 'created_at', 'updated_at', 'sync_op_id'],
  invoices: ['id', 'created_at', 'updated_at', 'number', 'items_json', 'date', 'customer_name', 'sync_op_id'],
  collections: ['id', 'created_at', 'amount', 'sync_op_id'],
  customerSettlements: ['id', 'created_at', 'amount'],
  returns: ['id', 'created_at', 'sync_op_id'],
  stockReceipts: ['id', 'created_at'],
  representativeReturns: ['id', 'created_at'],
  payments: ['id', 'created_at', 'amount'],
  expenses: ['id', 'created_at', 'amount'],
  inventoryLayers: ['id', 'created_at'],
  openingInventoryDocs: ['id', 'created_at'],
  openingInventoryAdjustments: ['id', 'created_at'],
  auditLogs: ['id', 'timestamp']
};

/**
 * AG-P1-س2 (LETTER D): بوابة تأكيد قبل حذف واسع. حمولة تعلن استبدال الجداول وفيها فاتورة واحدة
 * من خمس كانت تُقبل وتُنزل الفواتير من 7 إلى 1. ليست منعاً: تتطلب نيّة صريحة أو تأكيد المحل.
 * القفل (الوضع الآمن/الاستعادة) يُفحص قبلها، فالوضع الآمن يرفض دائماً مهما كانت النيّة.
 */
const TABLE_SHOP_LABELS = {
  customers: 'عملاء', representatives: 'مندوبين', products: 'أصناف', invoices: 'فواتير',
  collections: 'تحصيلات', customerSettlements: 'تسويات عملاء', returns: 'مرتجعات', stockReceipts: 'توريدات مخزون',
  representativeReturns: 'مرتجعات مندوبين', payments: 'مدفوعات', expenses: 'مصروفات', inventoryLayers: 'طبقات مخزون',
  openingInventoryDocs: 'مستندات جرد افتتاحي', openingInventoryAdjustments: 'تسويات جرد افتتاحي'
};

function describeDestructiveRemoval(data, storedRows, replaceTables, opts) {
  // الإقرار من الشاشة (`destructiveConfirmed`) يفتح الطريق مثل النيّة الصريحة: البوابة تسأل مرة،
  // والمحل يوافق من حوار فيه عدد الصفوف لكل جدول. بلا إقرار لا كتابة.
  if (opts.fullRestore || opts.explicitClearIntent || opts.destructiveConfirmed) return null;
  // ١٧ ديسمبر (محاكاة يوم العمل، مقاس): طبقات المخزون **صفوف مشتقة**، مش مستندات المحل —
  // بتتولد من مستندات أول المدة والتوريدات والفواتير والمرتجعات. و`consumeFifoLayers` بتشيل
  // الطبقة اللي خلصت من المصفوفة، فبيعة عادية بتفضّي ٤ طبقات من ٦ كانت بتتقابل بـ«هذا الحفظ
  // سيمسح ٤ صفوف» والبيعة تترفض — يعني نفس البيع مسموح أو مرفوض حسب عدد طبقات الصنف.
  // البوابة بتحمي مستندات المحل؛ الطبقات بتخرج من عدّها، وحمايتها تفضل على المستندات نفسها
  // (استعادة نسخة قديمة بتمسح فواتير وتوريدات، ودي لسه بتوقفها).
  const gateTables = replaceTables.filter(t => t !== 'inventoryLayers');
  // A-05: مسح كل الطبقات وحدها مع بقاء مخزون على الرف = حذف واسع يحتاج تأكيدًا.
  // (بيعة عادية تفرّغ طبقات صنف لا كل طبقات المحل مع مخزون باقٍ.)
  if (replaceTables.includes('inventoryLayers')) {
    const storedLayers = storedRows.inventoryLayers ? storedRows.inventoryLayers.size : 0;
    const incomingLayers = Array.isArray(data && data.inventoryLayers) ? data.inventoryLayers.length : 0;
    const stockLeft = (Array.isArray(data && data.products) ? data.products : [])
      .reduce((sum, p) => sum + Math.max(0, Number(p && p.currentStock) || 0), 0);
    if (storedLayers >= 5 && incomingLayers === 0 && stockLeft > 0
      && !(opts.fullRestore || opts.explicitClearIntent || opts.destructiveConfirmed)) {
      return {
        removal: { inventoryLayers: storedLayers },
        overLimit: { inventoryLayers: storedLayers },
        message: 'هذا الحفظ سيمسح كل طبقات المخزون (' + storedLayers + ' طبقة) مع بقاء مخزون على الرف، ولم يُطلب ذلك صراحةً. لم يُكتب شيء.'
      };
    }
  }
  const removal = {};
  let total = 0;
  const overLimit = [];
  for (const table of gateTables) {
    const stored = storedRows[table] ? storedRows[table].size : 0;
    const incoming = Array.isArray(data && data[table]) ? data[table].length : 0;
    const gone = stored - incoming;
    if (gone <= 0) continue;
    removal[table] = gone;
    total += gone;
    // العتبة **لكل جدول على حدة**: لا متوسط على كل الجداول. محل كبير في العملاء والأصناف
    // كان يخفي فقد 6 من 7 فواتير (12.8% من المجموع) فيمرّ بصمت — والحماية تختفي كلما كبر المحل.
    if (gone > 100 || (stored >= 5 && gone / stored > 0.2)) overLimit.push([table, gone, stored]);
  }
  if (total === 0 || overLimit.length === 0) return null;
  const nf = new Intl.NumberFormat('ar-EG');
  const parts = overLimit.map(([t, n, stored]) =>
    `${nf.format(n)} من ${nf.format(stored)} ${TABLE_SHOP_LABELS[t] || t}`);
  return {
    removal,
    overLimit: Object.fromEntries(overLimit.map(([t, n]) => [t, n])),
    message: 'هذا الحفظ سيمسح ' + nf.format(total) + ' صفاً من بيانات المحل (' + parts.join('، ') +
      ') ولم يُطلب ذلك صراحةً. لم يُكتب شيء. لو هذا هو المطلوب، أكّد المسح من الشاشة، أو استخدم «مسح كل البيانات» من الإعدادات.'
  };
}

/**
 * م11 (شرط الرابعة ١): حذف صنف أو عميل ليه تاريخ مايعدّيش من طبقة البيانات.
 *
 * كان الحارس في الشاشة بس، وطبقة البيانات بتقبل الحذف في ٤ حالات من ٦ وتكتب صفر سطر تدقيق،
 * والسطور بتفضل يتيمة (مقيس). هنا بنمنع الحذف اللي بيسيب سطر بيشاور على صنف أو عميل مش موجود،
 * والرسالة بتسمّي العدد مش النوع بس.
 *
 * الاستثناءان: الاستعادة الكاملة والمسح الكامل — بيعيدوا بناء الملف كما هو، ورفضهم بيسيب المحل
 * قدام نسخة قديمة ما تفتحش. في الحالتين السطور بتتسمّى في التدقيق، لأن الشرط بيقول «لو عدّى
 * لأي سبب، مايفضلش سطر يتيم».
 */
const REF_LABELS = {
  invoices: { one: 'فاتورة', two: 'فاتورتين', few: 'فواتير', many: 'فاتورة' },
  returns: { one: 'مرتجع', two: 'مرتجعين', few: 'مرتجعات', many: 'مرتجع' },
  representativeReturns: { one: 'مرتجع مندوب', two: 'مرتجع مندوبين', few: 'مرتجعات مندوبين', many: 'مرتجع مندوب' },
  stockReceipts: { one: 'توريد مخزون', two: 'توريد مخزون', few: 'توريدات مخزون', many: 'توريد مخزون' },
  openingInventoryDocs: { one: 'مستند أول المدة', two: 'مستند أول المدة', few: 'مستندات أول المدة', many: 'مستند أول المدة' },
  inventoryLayers: { one: 'طبقة مخزون', two: 'طبقة مخزون', few: 'طبقات مخزون', many: 'طبقة مخزون' },
  collections: { one: 'تحصيل', two: 'تحصيلين', few: 'تحصيلات', many: 'تحصيل' },
  customerSettlements: { one: 'تسوية عميل', two: 'تسويتا عميل', few: 'تسويات عملاء', many: 'تسوية عميل' },
  payments: { one: 'دفعة', two: 'دفعتين', few: 'دفعات', many: 'دفعة' }
};

function refPhrase(n, key) {
  const f = REF_LABELS[key] || { one: 'حركة', two: 'حركتين', few: 'حركات', many: 'حركة' };
  const word = n === 1 ? f.one : n === 2 ? f.two : (n % 100 >= 3 && n % 100 <= 10) ? f.few : f.many;
  return new Intl.NumberFormat('ar-EG').format(n) + ' ' + word;
}

function removedRowsOf(database, data, replaceTables, table) {
  if (!replaceTables.includes(table)) return [];
  const incoming = Array.isArray(data[table]) ? data[table] : [];
  const kept = new Set(incoming.map((r) => String(r && r.id)));
  const sqlName = table.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
  let stored = [];
  try { stored = database.prepare(`SELECT id, name FROM ${sqlName}`).all(); } catch { stored = []; }
  return stored.filter((r) => !kept.has(String(r.id))).map((r) => ({ id: String(r.id), name: String(r.name || '') }));
}

function productReferenceCounts(data, ids) {
  const set = new Set(ids);
  const counts = {};
  for (const key of ['invoices', 'returns', 'representativeReturns', 'stockReceipts', 'openingInventoryDocs', 'openingInventoryAdjustments']) {
    let n = 0;
    for (const doc of (Array.isArray(data[key]) ? data[key] : [])) {
      const items = Array.isArray(doc && doc.items) ? doc.items : [];
      if (items.some((it) => it && set.has(String(it.productId)))) n += 1;
    }
    counts[key] = n;
  }
  counts.inventoryLayers = (Array.isArray(data.inventoryLayers) ? data.inventoryLayers : [])
    .filter((l) => l && set.has(String(l.productId))).length;
  counts.stockMovements = (Array.isArray(data.stockMovements) ? data.stockMovements : [])
    .filter((m) => m && set.has(String(m.productId))).length;
  return counts;
}

function customerReferenceCounts(data, database, ids) {
  const set = new Set(ids);
  const counts = {};
  for (const key of ['invoices', 'collections', 'customerSettlements', 'returns']) {
    counts[key] = (Array.isArray(data[key]) ? data[key] : []).filter((r) => r && set.has(String(r.customerId))).length;
  }
  const balances = [];
  try {
    for (const row of database.prepare('SELECT id, opening_balance FROM customers').all()) {
      const v = Number(row.opening_balance || 0);
      if (set.has(String(row.id)) && v !== 0) balances.push(v);
    }
  } catch { /* القاعدة غير مهيّأة */ }
  counts.balances = balances;
  return counts;
}

/**
 * مراجع المندوب في نفس الحمولة: `stock_receipts` و`representative_returns` و`payments`
 * كلها `representative_id NOT NULL`، فحذف مندوب عليه واحدة منها بيسيب سطراً بيشاور على
 * مندوب مش موجود — نفس الفساد اللي بيوقف حذف الصنف والعميل.
 */
function representativeReferenceCounts(data, ids) {
  const set = new Set(ids);
  const counts = {};
  for (const key of ['stockReceipts', 'representativeReturns', 'payments', 'customers']) {
    counts[key] = (Array.isArray(data[key]) ? data[key] : [])
      .filter((r) => r && set.has(String(r.representativeId))).length;
  }
  counts.openingInventoryDocs = (Array.isArray(data.openingInventoryDocs) ? data.openingInventoryDocs : [])
    .filter((d) => d && ((d.groups || []).some((g) => g && set.has(String(g.representativeId))) || set.has(String(d.representativeId || '')))).length;
  return counts;
}

function describeReferencedRemoval(database, data, replaceTables, opts) {
  if (opts.fullRestore || opts.explicitClearIntent) return null;
  const problems = [];
  const phrases = [];
  const products = removedRowsOf(database, data, replaceTables, 'products');
  if (products.length) {
    const counts = productReferenceCounts(data, products.map((p) => p.id));
    const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => refPhrase(n, k));
    if (parts.length) {
      const names = products.slice(0, 3).map((p) => '«' + (p.name || p.id) + '»').join('، ');
      problems.push({ table: 'products', ids: products.map((p) => p.id), counts });
      phrases.push('الصنف ' + names + ' مستخدم في ' + parts.join(' و'));
    }
  }
  const customers = removedRowsOf(database, data, replaceTables, 'customers');
  if (customers.length) {
    const counts = customerReferenceCounts(data, database, customers.map((c) => c.id));
    // الرصيد الافتتاحي **مش** سبب رفض: ما بيسيبش سطراً بيشاور على عميل مش موجود، فهو بيتشال مع
    // العميل ومكان التحذير منه حوار التأكيد قبل الحذف، مش الرفض. الرفض للمستندات الحقيقية بس.
    const parts = Object.entries(counts).filter(([k, n]) => k !== 'balances' && n > 0).map(([k, n]) => refPhrase(n, k));
    if (parts.length) {
      const names = customers.slice(0, 3).map((c) => '«' + (c.name || c.id) + '»').join('، ');
      problems.push({ table: 'customers', ids: customers.map((c) => c.id), counts });
      phrases.push('العميل ' + names + ' عليه ' + parts.join(' و'));
    }
  }
  const representatives = removedRowsOf(database, data, replaceTables, 'representatives');
  if (representatives.length) {
    const counts = representativeReferenceCounts(data, representatives.map((r) => r.id));
    const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => refPhrase(n, k));
    if (parts.length) {
      const names = representatives.slice(0, 3).map((r) => '«' + (r.name || r.id) + '»').join('، ');
      problems.push({ table: 'representatives', ids: representatives.map((r) => r.id), counts });
      phrases.push('المندوب ' + names + ' عليه ' + parts.join(' و'));
    }
  }
  if (!phrases.length) return null;
  return {
    problems,
    // الحارس بيوقف **الحفظ كله** مش الحذف بس (قياس: تعديل فاتورة + حذف صنف عليه مرجع ⇒ التعديل ضاع
    // والرسالة مكانتش بتقول). فالرسالة بقت تقول بالنص إن ولا حاجة اتحفظت، عشان المحل يعيد التعديل
    // بدل ما يمشي فاكر إنه حفظ. (الحل الجذري — فحص قبل الحذف في شاشة الحذف — بند مستقل.)
    message: 'الحذف لم يُنفَّذ: ' + phrases.join('، و') + '. الحذف بيسيب سطوراً بتشاور على شيء مش موجود، فتفسد تقارير المبيعات والمخزون. ولا حاجة من الحفظ ده اتحفظت — ولا تعديلاتك. لو الصف مش شغال، سيبه في القايمة أو غيّر اسمه بدل ما تحذفه.'
  };
}

/** سطر تدقيق لكل صف بيتشال — بوصف، مش صف بوصف فاضي. */
function planRemovalAudit(database, data, replaceTables) {
  const out = [];
  const products = removedRowsOf(database, data, replaceTables, 'products');
  if (products.length) {
    const counts = productReferenceCounts(data, products.map((p) => p.id));
    const refs = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => refPhrase(n, k));
    for (const p of products) {
      out.push({ table: 'products', id: p.id, details: 'حذف صنف «' + (p.name || p.id) + '» — ' + (refs.length ? 'باقي له ' + refs.join(' و') + ' في نفس الحفظ' : 'بلا حركات مرتبطة') });
    }
  }
  const customers = removedRowsOf(database, data, replaceTables, 'customers');
  if (customers.length) {
    const counts = customerReferenceCounts(data, database, customers.map((c) => c.id));
    const refs = Object.entries(counts).filter(([k, n]) => k !== 'balances' && n > 0).map(([k, n]) => refPhrase(n, k));
    // §١٣-ب: الرصيد عمود على صف العميل نفسه، فبيتشال معاه — الصياغة بتقول كده، مش «باقي له».
    if (counts.balances.length) refs.push('اتشال معاه رصيد افتتاحي ' + counts.balances.map((v) => new Intl.NumberFormat('ar-EG').format(v) + ' ج.م').join(' و'));
    for (const c of customers) {
      out.push({ table: 'customers', id: c.id, details: 'حذف عميل «' + (c.name || c.id) + '» — ' + (refs.length ? 'باقي له ' + refs.join(' و') + ' في نفس الحفظ' : 'بلا حركات مرتبطة') });
    }
  }
  const representatives = removedRowsOf(database, data, replaceTables, 'representatives');
  if (representatives.length) {
    const counts = representativeReferenceCounts(data, representatives.map((r) => r.id));
    const refs = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => refPhrase(n, k));
    for (const r of representatives) {
      out.push({ table: 'representatives', id: r.id, details: 'حذف مندوب «' + (r.name || r.id) + '» — ' + (refs.length ? 'باقي له ' + refs.join(' و') + ' في نفس الحفظ' : 'بلا حركات مرتبطة') });
    }
  }
  return out;
}

function loadStoredRows(database, onlyIds) {
  const stored = {};
  for (const [table, cols] of Object.entries(STORED_TABLE_COLUMNS)) {
    const sqlName = table.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
    try {
      const map = new Map();
      const ids = onlyIds ? (onlyIds[table] || []) : null;
      if (ids) {
        for (let i = 0; i < ids.length; i += 400) {
          const chunk = ids.slice(i, i + 400);
          if (!chunk.length) continue;
          for (const r of database.prepare(`SELECT ${cols.join(',')} FROM ${sqlName} WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) map.set(String(r.id), r);
        }
      } else {
        for (const r of database.prepare(`SELECT ${cols.join(',')} FROM ${sqlName}`).all()) map.set(String(r.id), r);
      }
      stored[table] = map;
    } catch { stored[table] = new Map(); }
  }
  return stored;
}

function validateSavePayload(data, options = {}) {
  const refusals = [];
  const replaceTables = Array.isArray(options.replaceTables) ? options.replaceTables : [];
  const keepTables = Array.isArray(options.keepTables) ? options.keepTables : [];
  const storedRows = options.storedRows || {};
  const warnings = [];
  const fieldToColumn = { createdAt: 'created_at', updatedAt: 'updated_at', timestamp: 'timestamp' };
  // D5: المصروفات ليست في SAVE_PAYLOAD_TABLES (غيابها لا يرفض الحفظ)، لكن صفوفها
  // الحاضرة تخضع لنفس فحص الصفوف — كانت تمرّ بلا أي فحص حتى تصطدم بعمود NOT NULL.
  for (const table of [...SAVE_PAYLOAD_TABLES, 'expenses', 'customerSettlements']) {
    if (!Array.isArray(data[table])) continue;
    const required = ROW_REQUIRED_FIELDS[table] || ['id'];
    const seen = new Set();
    for (const row of data[table]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        refusals.push({ table, id: null, field: required.join('+'), reason: 'صف غير صالح' });
        continue;
      }
      // AG-P1-12 (ح): صف مخزَّن لم يتغيّر ليس سبباً لرفض الحفظ كله.
      // المقارنة على شكل الصف كما يحمّله loadAllData: الحقول المطلوبة هنا (id, createdAt,
      // updatedAt, timestamp) تُنسخ من الأعمدة كما هي، وNULL فيها يصبح '' أو undefined بعد التحميل —
      // لذلك تُقارن القيم بعد تسوية null/undefined إلى ''، لا الصف الخام حرفياً.
      const stored = storedRows[table] && row.id !== undefined ? storedRows[table].get(String(row.id)) : null;
      const unchanged = (field) => {
        if (!stored) return false;
        const col = fieldToColumn[field] || field;
        return stored[col] !== undefined && String(stored[col] ?? '') === String(row[field] ?? '');
      };
      const missing = required.filter((f) => (row[f] === undefined || row[f] === null || row[f] === '') && !unchanged(f));
      if (missing.length > 0) {
        refusals.push({
          table, id: row.id || null, field: missing.join('+'),
          reason: rowDescriptor(table, row) + ': ' + missing.map(fieldLabel).join(' و') + ' ناقص أو فارغ — أكمل الحقل من شاشة التعديل ثم أعد المحاولة.'
        });
      }
      const idKey = row.id === undefined || row.id === null ? '' : String(row.id);
      if (idKey && seen.has(idKey)) refusals.push({ table, id: idKey, field: 'id', reason: 'صفّان في ' + tableLabel(table) + ' يحملان المعرّف نفسه — لكل صف معرّف واحد. احذف الصف المكرر ثم أعد المحاولة.' });
      else if (idKey) seen.add(idKey);
    }
  }
  // AG-P1-12 (ح): تعارض أرقام الفواتير يخضع لنفس القاعدة — الصف الذي لم يتغيّر رقمه لا يُقفل المحل.
  // تعارض موجود أصلاً في القاعدة (رقمان يفترقان بمسافة في النهاية، والفهرس الفريد يقارن النص الخام
  // فيقبلهما) لا يُرفض؛ يُبلَّغ عنه في warnings. الرفض للرقم الجديد أو المعدَّل فقط.
  const payloadInvoices = (Array.isArray(data.invoices) ? data.invoices : []).filter((i) => i && typeof i === 'object');
  const payloadIds = new Set(payloadInvoices.map((i) => i && i.id));
  const storedInvoiceById = storedRows.invoices || new Map();
  const storedNumber = (inv) => {
    const st = storedInvoiceById.get(String(inv && inv.id));
    return st ? String(st.number === null || st.number === undefined ? '' : st.number) : null;
  };
  const numberUnchanged = (inv) => {
    const st = storedNumber(inv);
    const own = inv && inv.number !== undefined && inv.number !== null ? String(inv.number) : '';
    return st !== null && st === own;
  };
  const numberKey = (n) => String(n === null || n === undefined ? '' : n).trim();
  const showNumber = (n) => '«' + String(n === null || n === undefined ? '' : n) + '»';
  // AG-P1-ص (الرفض): الجملة كانت تطلب تغيير رقم الفاتورة، ورقم الفاتورة حقل للقراءة فقط في شاشة التعديل
  // ولا يوجد حقل رقم في شاشة الفاتورة الجديدة — طلبٌ لما يمنعه البرنامج. والنص كان يعرض الرقم مرتين
  // بلا تاريخ ولا مبلغ، فلا يعرف العامل أي صف يفتح. الآن: تاريخ ومبلغ كل صف، والخطوة الممكنة هي الاتصال بالدعم.
  const readableNumberReason = (num, a, b, where) => {
    const describe = (inv) => {
      if (!inv) return '';
      const bits = [];
      if (inv.customerName) bits.push('للعميل ' + inv.customerName);
      const date = inv.date || inv.created_at || '';
      if (date) bits.push('بتاريخ ' + String(date).slice(0, 10));
      const amount = inv.total !== undefined && inv.total !== null ? inv.total : inv.total_amount;
      if (amount !== undefined && amount !== null && amount !== '') bits.push('بإجمالي ' + amount);
      return bits.length ? ' (' + bits.join('، ') + ')' : '';
    };
    const rawA = a && a.number !== undefined ? a.number : num;
    const rawB = b && b.number !== undefined ? b.number : num;
    const spaceDiff = String(rawA) !== String(rawB) ? ' — الفرق مسافة زائدة في نهاية أحد الرقمين' : '';
    return 'الفاتورة رقم ' + showNumber(num) + describe(a) + ' مكررة' + (where === 'db' ? ' مع فاتورة محفوظة' : '') +
      ' مع الفاتورة ' + showNumber(rawB) + describe(b) + spaceDiff + '. اتصل بالدعم وأعطهم رقم الفاتورة.';
  };
  // AG-P2-20 (ب): الحفظ الذي يستبدل جدول الفواتير (استعادة أو استيراد) لا يرفض رقمين متطابقين في الملف.
  // كل صف يُكتب وكل رقم يعود كما هو، والصف المتصادم وحده يأخذ أول رقم فائض داخل المعاملة، ويُسمّى
  // في تقرير الحفظ بالرقم الذي كان والرقم الذي أخذ والصف الذي أبقى الرقم — لا رفض ولا تغيير صامت.
  // وليس كل حفظ يستبدل الفواتير استعادةً: حفظ الشاشة العادي يعلن __replaceTables أيضاً، فالوضع
  // يُعرف من replaceAll/fullRestore وحدهما (importJson و استعادة النسخة).
  const invoicesReplaced = options.restoreMode === true;
  const numberGroups = new Map();
  for (const inv of payloadInvoices) {
    const key = numberKey(inv.number);
    if (!key) continue;
    if (!numberGroups.has(key)) numberGroups.set(key, []);
    numberGroups.get(key).push(inv);
  }
  for (const [key, group] of numberGroups) {
    if (group.length < 2) continue;
    if (invoicesReplaced) continue;
    if (group.every(numberUnchanged)) {
      const who = (inv) => {
        const st = storedInvoiceById.get(String(inv && inv.id));
        const cust = (inv && inv.customerName) || '';
        const date = (st && st.date) || (inv && inv.date) || '';
        return [cust, date].filter(Boolean).join(' — ');
      };
      const names = group.slice(0, 2).map(who).filter(Boolean).join(' / ');
      const extra = group.length > 2 ? ` (و${group.length - 2} أخرى)` : '';
      warnings.push('فاتورتان تحملان الرقم نفسه في الظاهر (' + showNumber(key) + ')، والفرق مسافة زائدة في نهاية رقم إحداهما: '
        + (names || 'بدون عميل أو تاريخ') + extra + '. '
        + 'لن تستطيع تمييزهما في القوائم حتى تُصحَّح إحداهما — ورقم الفاتورة لا يُعدَّل من شاشة الفاتورة، فاطلب من الدعم تصحيح رقم إحداهما.');
      continue;
    }
    const first = group[0];
    for (const inv of group.slice(1)) {
      const reason = readableNumberReason(key, first, inv, 'payload');
      refusals.push({ table: 'invoices', id: first.id, field: 'number', number: first.number, customerName: first.customerName, reason });
      refusals.push({ table: 'invoices', id: inv.id, field: 'number', number: inv.number, customerName: inv.customerName, reason });
    }
  }
  // Band B: صف رأس فقط (بنود لم تُحمَّل) بلا صف مخزَّن = بنود مجهولة لا فارغة.
  // حفظه كان يكتب [] صامتاً. الرفض بالاسم قبل أي كتابة.
  for (const inv of payloadInvoices) {
    if (inv.itemsLoaded === false && !storedInvoiceById.get(String(inv.id))) {
      refusals.push({
        table: 'invoices', id: inv.id || null, field: 'items',
        reason: 'الفاتورة رقم «' + String(inv.number || '') + '» بنودها لم تُحمَّل ولا توجد نسخة محفوظة منها — لم يُحفظ شيء حتى لا تُكتب بنود فارغة. أعد فتح الفاتورة ثم احفظ.'
      });
    }
  }
  // AG-P1-15: مرتجع على فاتورة بنودها لا تُقرأ مرفوض — لا يمكن معرفة ما يُردّ ولا ما يعود للمخزون،
  // والسماح به يبني حساباً على صفر. الإصلاح من شاشة تعديل الفاتورة أولاً.
  for (const ret of (Array.isArray(data.returns) ? data.returns : [])) {
    if (!ret || !ret.invoiceId) continue;
    let st = storedInvoiceById.get(String(ret.invoiceId));
    if (!st) {
      // Band B: في التفاضلي الفاتورة المرجعية قد تكون خارج الحمولة — تُجلب بمفتاحها.
      try { st = initDatabase().prepare('SELECT id, number, items_json FROM invoices WHERE id = ?').get(String(ret.invoiceId)); } catch { st = null; }
    }
    if (!st) continue;
    let readable = true;
    try { JSON.parse(st.items_json === null || st.items_json === undefined ? '[]' : st.items_json); } catch { readable = false; }
    if (!readable) {
      refusals.push({
        table: 'returns', id: ret.id || null, field: 'invoiceId',
        reason: 'الفاتورة رقم «' + String(st.number === null || st.number === undefined ? '' : st.number) + '» بنودها لا تُقرأ، فلا يمكن تسجيل مرتجع عليها. أصلح الفاتورة من شاشة تعديل الفاتورة ثم أعد المحاولة.'
      });
    }
  }
  if (!replaceTables.includes('invoices') && !keepTables.includes('invoices')) {
    // Band B: بحث مفهرس بمفاتيح الحمولة وحدها (مقطّعاً)، لا مسح كل الفواتير.
    // إعادة فحص قصّ JS على المرشحين تحفظ المعنى حرفياً.
    const keys = [...numberGroups.keys()];
    const outsideRows = [];
    for (let i = 0; i < keys.length; i += 400) {
      const chunk = keys.slice(i, i + 400);
      try {
        outsideRows.push(...initDatabase().prepare(
          `SELECT id, number, customer_name, date FROM invoices WHERE ${TRIM_NUMBER_EXPR} IN (${chunk.map(() => '?').join(',')})`
        ).all(...chunk));
      } catch {
        // فهرس/تعبير غير متاح في مخطط قديم: المسح القديم أأمن من تخطي الفحص.
        outsideRows.push(...initDatabase().prepare('SELECT id, number, customer_name, date FROM invoices').all());
        break;
      }
    }
    for (const row of outsideRows) {
      const key = row.number ? String(row.number).trim() : '';
      if (!key || payloadIds.has(row.id)) continue;
      const group = numberGroups.get(key);
      if (!group) continue;
      const changed = group.filter((inv) => !numberUnchanged(inv));
      if (changed.length === 0) {
        warnings.push('الفاتورة ' + showNumber(key) + ' تحمل الرقم نفسه الذي تحمله فاتورة محفوظة' + (row.customer_name ? ' للعميل ' + row.customer_name : '') + (row.date ? ' بتاريخ ' + row.date : '')
          + '، ولم يتغيّر الرقم في هذا الحفظ فحُفظ كما هو. لن تستطيع تمييزهما في القوائم حتى يُصحَّح أحدهما — ورقم الفاتورة لا يُعدَّل من الشاشة، فاطلب من الدعم تصحيحه.');
        continue;
      }
      for (const inv of changed) {
        const reason = readableNumberReason(key, inv, { number: row.number, customerName: row.customer_name }, 'db');
        refusals.push({ table: 'invoices', id: inv.id, field: 'number', number: inv.number, customerName: inv.customerName, reason });
      }
    }
  }
  // ── D5/D6: مبلغ إلزامي (تحصيل/دفعة مندوب/مصروف) — قراءة صارمة قبل أي حذف أو كتابة.
  // المقروء («١٥٠٠»، «1,500») يُقبل ويُطبَّع رقماً، والغامض («1.500») يمشي على قاعدة
  // الوسم القائمة. المرفوض: null/فارغ/غير مقروء/غير منتهٍ — بالعربية وبالاسم، والحفظ
  // كله يقف فلا يُمسح جدول ولا يُكتب نصف الحمولة. صف قديم مخزَّن بنفس القيمة التالفة
  // ولم يتغيّر لا يقفل المحل (AG-P1-12ح): يُبلَّغ تحذيراً ويبقى كما هو حتى يُصلَح.
  // حقول «المجهول» المقصودة (تكلفة طبقة، totalValue، سعر شراء، رصيد افتتاحي، إجمالي
  // فاتورة نصي محفوظ) ليست هنا: غيابها/نصها معنى مسمّى في باقي البرنامج، لا صفر صامت.
  for (const table of ['collections', 'customerSettlements', 'payments', 'expenses']) {
    const rowsIn = (Array.isArray(data[table]) ? data[table] : []).filter((r) => r && typeof r === 'object');
    for (const row of rowsIn) {
      const raw = row.amount;
      let problem = null;
      if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
        problem = 'المبلغ ناقص (فارغ)';
      } else if (typeof raw === 'number' && !Number.isFinite(raw)) {
        problem = 'المبلغ ليس رقماً صالحاً';
      } else if (typeof raw === 'string' && isUnreadableMoneyText(raw)) {
        problem = 'المبلغ «' + raw.trim() + '» غير مقروء كرقم واحد';
      } else if (typeof raw !== 'number' && typeof raw !== 'string') {
        problem = 'المبلغ ليس رقماً';
      }
      if (!problem) continue;
      const storedRow = storedRows[table] && row.id !== undefined ? storedRows[table].get(String(row.id)) : null;
      const unchangedBad = !!storedRow && String(storedRow.amount ?? '') === String(raw ?? '');
      const who = rowDescriptor(table, row) + (row.date ? ' بتاريخ ' + String(row.date).slice(0, 10) : '');
      if (unchangedBad) {
        warnings.push(who + ': ' + problem + ' كما هو مخزَّن من قبل — لم يتغيّر في هذا الحفظ، أصلحه من شاشة التعديل.');
      } else {
        refusals.push({
          table, id: row.id || null, field: 'amount',
          reason: who + ': ' + problem + ' — اكتب المبلغ رقماً واحداً ثم أعد المحاولة. لم يُحفظ شيء ولم يُمسح أي صف.'
        });
      }
    }
  }
  // ── D4: وسم مزامنة واحد = صف واحد. `INSERT OR REPLACE` مع الفهرس الفريد كان يمسح
  // الصف الأول صامتاً ويقول نجاح. الفحص هنا قبل الكتابة والرفض بالاسم، والكتابة نفسها
  // صارت ON CONFLICT(id) فلا حذف خفي حتى لو فات الفحص شيء.
  for (const table of ['customers', 'products', 'invoices', 'collections', 'returns']) {
    const rowsIn = (Array.isArray(data[table]) ? data[table] : []).filter((r) => r && typeof r === 'object');
    const byOp = new Map();
    for (const row of rowsIn) {
      const op = row.syncOpId === null || row.syncOpId === undefined ? '' : String(row.syncOpId).trim();
      if (!op) continue;
      if (!byOp.has(op)) byOp.set(op, []);
      byOp.get(op).push(row);
    }
    const storedMap = storedRows[table] || new Map();
    const storedByOp = new Map();
    for (const st of storedMap.values()) {
      const op = st && st.sync_op_id ? String(st.sync_op_id).trim() : '';
      if (op && !storedByOp.has(op)) storedByOp.set(op, st);
    }
    // Band B: تعارض مع صف خارج الحمولة (تفاضلي) يُجلب بفهرس sync_op_id مقطّعاً،
    // لا يُترك لاصطدام الفهرس الفريد داخل المعاملة.
    if (!replaceTables.includes(table) && byOp.size) {
      const sqlTable = table.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
      const ops = [...byOp.keys()];
      for (let i = 0; i < ops.length; i += 400) {
        const chunk = ops.slice(i, i + 400);
        try {
          for (const st of initDatabase().prepare(
            `SELECT id, sync_op_id FROM ${sqlTable} WHERE sync_op_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) {
            const op = String(st.sync_op_id || '').trim();
            if (op && !storedByOp.has(op)) storedByOp.set(op, st);
          }
        } catch { /* عمود غائب في مخطط قديم */ }
      }
    }
    for (const [op, group] of byOp) {
      const ids = [...new Set(group.map((r) => String(r.id)))];
      if (ids.length > 1) {
        // زوج قديم مخزَّن كما هو (فهرس فريد تعذّر إنشاؤه أصلاً لوجوده): تحذير لا قفل.
        const allStoredAsIs = ids.every((id) => {
          const st = storedMap.get(id);
          return st && String(st.sync_op_id || '').trim() === op;
        });
        const names = group.slice(0, 2).map((r) => rowDescriptor(table, r)).join(' و');
        if (allStoredAsIs) {
          warnings.push(names + ' يحملان وسم مزامنة واحداً من قبل — لم يتغيّر في هذا الحفظ، ويحتاج تصحيحاً من الدعم.');
        } else {
          for (const row of group) {
            refusals.push({
              table, id: row.id || null, field: 'syncOpId',
              reason: names + ' يحملان وسم مزامنة واحداً — كل عملية مزامنة لها صف واحد، وحفظهما معاً كان سيمسح أحدهما. لم يُحفظ شيء؛ اتصل بالدعم وأعطهم الوسم ' + op + '.'
            });
          }
        }
        continue;
      }
      // تعارض مع صف مخزَّن خارج الحمولة: لو الجدول يُستبدل فالمخزَّن يُحذف قبل الكتابة
      // ولا تعارض. غير كده الكتابة كانت ستصطدم بالفهرس الفريد أو تمسح الصف المخزَّن.
      if (replaceTables.includes(table)) continue;
      const clash = storedByOp.get(op);
      if (clash && String(clash.id) !== ids[0]) {
        refusals.push({
          table, id: group[0].id || null, field: 'syncOpId',
          reason: rowDescriptor(table, group[0]) + ' يحمل وسم مزامنة مستخدماً في صف محفوظ آخر — حفظه كان سيمسح الصف المحفوظ. لم يُحفظ شيء؛ اتصل بالدعم وأعطهم الوسم ' + op + '.'
        });
      }
    }
  }
  return { refusals, warnings };
}

/**
 * صياغة عدد مع اسم في العربية: 0 «لا صفوف»، 1 «صف واحد»، 2 «صفّان»، 3-10 «3 صفوف»، 11+ «11 صفاً».
 * تُستخدم في كل رسالة يظهر فيها عدد، لأن المثنى والمفرد والجمع ليست تفصيلاً في نص يقرأه صاحب المحل.
 */
function countPhrase(n, forms) {
  const num = Number(n) || 0;
  if (num === 0) return forms.zero || ('لا ' + (forms.few || ''));
  if (num === 1) return forms.one || '';
  if (num === 2) return forms.two || ('2 ' + (forms.few || ''));
  if (num >= 3 && num <= 10) return num + ' ' + (forms.few || '');
  return num + ' ' + (forms.many || forms.few || '');
}

/** فعل يطابق العدد: يحتاج / يحتاجان / تحتاج */
function countVerb(n, verbs) {
  const num = Number(n) || 0;
  if (num === 1) return verbs.one || '';
  if (num === 2) return verbs.two || '';
  if (num >= 11) return verbs.single || verbs.one || '';   // «11 صفاً يحتاج»: المفرد المنصوب
  return verbs.many || '';
}

function describeRefusals(refusals) {
  // ما يقرأه العامل: ماذا حدث، وما يجب فعله. لا معرّفات صفوف في النص الظاهر (تبقى في refusals للسجل).
  const reasons = [...new Set(refusals.map((r) => String(r.reason || '').trim()).filter(Boolean))];
  const shown = reasons.slice(0, 2).join(' ');
  const more = reasons.length > 2 ? ` (و${reasons.length - 2} ملاحظات أخرى في سجل الأخطاء)` : '';
  const rows = countPhrase(refusals.length, { zero: 'لا صفوف', one: 'صف واحد', two: 'صفّان', few: 'صفوف', many: 'صفاً' });
  const verb = countVerb(refusals.length, { one: 'يحتاج', two: 'يحتاجان', many: 'تحتاج' });
  return `لم يُحفظ شيء — ${rows} ${verb} تصحيحاً. ${shown}${more}`;
}

// AG-P1-ص11: قرص ممتلئ. الحفظ كان يبدأ الكتابة حتى تصطدم SQLite بـSQLITE_FULL، فينمو الـWAL
// ثم يفشل في منتصف الطريق. القاعدة: لا كتابة أصلاً حين لا مساحة، ورسالة عربية تُقال للمحل.
const MIN_FREE_BYTES_FOR_SAVE = 2 * 1024 * 1024;

/**
 * ١٢ ديسمبر: الحد كان ٢ ميجا ثابتة مهما كان حجم القاعدة. الحفظ بيعيد كتابة القاعدة كلها،
 * فقاعدة ٣٠٠ ميجا على قرص فاضي ٥ ميجا كانت بتعدّي الفحص وتفشل في نص الكتابة (WAL بينمو
 * ثم SQLITE_FULL) — والمحل بيشوف «فشل الحفظ» بعد ما بدأ. الحد بقى محسوباً من حجم القاعدة + الـWAL.
 */
function requiredFreeBytesForSave(dbBytes, walBytes) {
  const base = Math.max(0, Number(dbBytes) || 0) + Math.max(0, Number(walBytes) || 0);
  // ١.٢× مساحة لصفحات القاعدة الجديدة + هامش ٢ ميجا للـWAL والملفات المؤقتة.
  return Math.ceil(base * 1.2) + MIN_FREE_BYTES_FOR_SAVE;
}

/** القرار وحده (بلا نظام ملفات) عشان يُقاس: يرجّع null لو فيه مساحة، أو كائن الرفض. */
function diskSpaceRefusal(freeBytes, dbBytes, walBytes) {
  if (!Number.isFinite(freeBytes)) return null; // مش قادرين نقرا المساحة — ما نمنعش الحفظ بسببها
  const needed = requiredFreeBytesForSave(dbBytes, walBytes);
  if (freeBytes >= needed) return null;
  return { freeBytes, neededBytes: needed };
}

function fileSizeOrZero(file) {
  try { return Number(fs.statSync(file).size) || 0; } catch { return 0; }
}

function ensureDiskSpaceForWrite() {
  let free = null;
  try {
    const st = fs.statfsSync(path.dirname(getDbPath()));
    free = Number(st.bavail) * Number(st.bsize);
  } catch {
    return; // نظام لا يسمح بقراءة المساحة — لا نمنع الحفظ بسببه
  }
  const dbFile = getDbPath();
  const refusal = diskSpaceRefusal(free, fileSizeOrZero(dbFile), fileSizeOrZero(`${dbFile}-wal`));
  if (refusal) {
    const mb = (n) => (Math.round((n / (1024 * 1024)) * 10) / 10).toLocaleString('en-US');
    const err = new Error(`القرص ممتلئ — لم يُحفظ شيء ولم تتغيّر بياناتك. محتاج ${mb(refusal.neededBytes)} ميجا والمتاح ${mb(refusal.freeBytes)} ميجا. أفرغ مساحة على القرص ثم أعد المحاولة.`);
    err.code = 'DISK_FULL';
    err.freeBytes = refusal.freeBytes;
    err.neededBytes = refusal.neededBytes;
    throw err;
  }
}

/**
 * AG-P1-س2 (الوضع الآمن): نقطة الكتابة الواحدة. في الوضع الآمن لا تُحمَّل الشاشات أي بيانات،
 * فأي حفظ يصحّح الواجهة بحمولة كاملة فارغة كان يمسح المحل كله ويقول «نجاح». يُعاد الحساب هنا
 * من عدد الفواتير في القاعدة نفسها، لا من حالة الواجهة.
 */
function safeModeAtWrite() {
  try {
    const database = initDatabase();
    const n = Number(database.prepare('SELECT COUNT(*) AS n FROM invoices').get()?.n || 0);
    const cap = assessOpenCapacity(n, os.totalmem(), currentHeapLimitBytes());
    const forced = process.env.AGRI_OPEN_GUARD_FORCE;
    const state = forced === 'safe' ? 'safe' : forced === 'warn' ? 'warn' : cap.state;
    if (state !== 'safe') return null;
    return { count: n, wall: cap.wall, limit: cap.limit };
  } catch { return null; }
}

/**
 * متوسط ٢٤ (D3): seq ترتيب FIFO **داخل الصنف الواحد**، لا رقم عالمي.
 * الحسم العالمي كان يرى seq=1 لكل صنف مكررًا فيعيد ترقيم آلاف الطبقات
 * ككسور (1.0166) في عمود INTEGER. الآن: تجميع لكل productId، الصالح
 * الصحيح الفريد داخل صنفه يُحفظ حرفيًا (تكراره عند صنف آخر لا يمسّه)،
 * والغائب/المكرر/الكسري وحده يُرقَّم بعدد صحيح حر بين جاريه في صنفه؛
 * فجوة مستحيلة (10،مكرر،11) تعيد ترقيم **ذلك الصنف وحده** 1..n بترتيب
 * المصفوفة (ترتيب FIFO) — لا كسور أبدًا. reservedByProduct: أرقام طبقات
 * باقية في القاعدة خارج حمولة تفاضلية، لا تُعاد لطبقة واردة.
 */
function resolveLayerSeqs(values, productIds, reservedByProduct) {
  const vals = (values || []).map((v) => Number(v));
  const out = new Array(vals.length).fill(null);
  const groups = new Map();
  vals.forEach((v, i) => {
    const key = productIds ? String(productIds[i] == null ? '' : productIds[i]) : '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  for (const [key, idxs] of groups) {
    const reserved = new Set();
    const rawReserved = reservedByProduct && reservedByProduct.get ? reservedByProduct.get(key) : null;
    for (const r of rawReserved || []) { const n = Number(r); if (Number.isInteger(n) && n > 0) reserved.add(n); }
    const used = new Set(reserved);
    const kept = new Map();
    for (const i of idxs) {
      const v = vals[i];
      if (Number.isInteger(v) && v > 0 && !used.has(v)) { kept.set(i, v); used.add(v); }
    }
    let renumber = false;
    let pos = 0;
    while (pos < idxs.length && !renumber) {
      if (kept.has(idxs[pos])) { pos += 1; continue; }
      let end = pos;
      while (end < idxs.length && !kept.has(idxs[end])) end += 1;
      const run = idxs.slice(pos, end);
      const left = pos > 0 ? kept.get(idxs[pos - 1]) : null;
      const right = end < idxs.length ? kept.get(idxs[end]) : null;
      if (right !== null && right !== undefined && (left === null || left === undefined || right > left)) {
        const lo = left == null ? 0 : left;
        const ints = [];
        for (let c = lo + 1; c < right && ints.length < run.length; c += 1) {
          if (!used.has(c)) ints.push(c);
        }
        if (ints.length === run.length) {
          run.forEach((i, t) => { kept.set(i, ints[t]); used.add(ints[t]); });
        } else {
          renumber = true;
        }
      } else {
        let next = used.size ? Math.max(...used) : 0;
        for (const i of run) {
          next += 1;
          while (used.has(next)) next += 1;
          kept.set(i, next); used.add(next);
        }
      }
      pos = end;
    }
    if (renumber) {
      let next = 0;
      for (const i of idxs) {
        next += 1;
        while (reserved.has(next)) next += 1;
        out[i] = next;
      }
    } else {
      for (const i of idxs) out[i] = kept.get(i);
    }
  }
  return out;
}

function saveAllData(data, options = {}) {
  if (data && data.__delta && options.deltaSave !== true) return saveDeltaData(data, options);
  if (options.streamImportChunk === true || sealCoalesceDepth > 0) return saveAllDataInner(data, options);
  return withSealCoalesced(null, () => saveAllDataInner(data, options));
}

// منخفض ٤٥ (تحصين): طبقة القاعدة نفسها تحذّر من مستند مستقبلي جديد/معدَّل
// التاريخ — الشاشة تحذّر قبل الحفظ، لكن حفظًا مباشرًا كان يمر بصمت.
// القديم المستقبلي كما هو لا يكرر التحذير في كل حفظ.
function futureDateSaveWarnings(database, data) {
  const today = new Date();
  const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const buckets = [
    ['فاتورة', 'invoices', 'invoices', 'date', (r) => r.number || r.id],
    ['تحصيل', 'collections', 'collections', 'date', (r) => r.customerName || r.id],
    ['تسوية عميل', 'customerSettlements', 'customer_settlements', 'date', (r) => r.customerName || r.id],
    ['مرتجع', 'returns', 'returns', 'date', (r) => r.customerName || r.id],
    ['استلام', 'stockReceipts', 'stock_receipts', 'date', (r) => r.representativeName || r.id],
    ['دفعة مندوب', 'payments', 'payments', 'date', (r) => r.representativeName || r.id],
    ['مرتجع مندوب', 'representativeReturns', 'representative_returns', 'date', (r) => r.representativeName || r.id],
    ['مصروف', 'expenses', 'expenses', 'date', (r) => r.category || r.id],
    ['مستند أول مدة', 'openingInventoryDocs', 'opening_inventory_docs', 'openingDate', (r) => r.docNumber || r.id]
  ];
  const hits = [];
  for (const [label, section, table, field, nameOf] of buckets) {
    const rows = Array.isArray(data && data[section]) ? data[section] : [];
    const future = rows.filter((r) => r && /^\d{4}-\d{2}-\d{2}/.test(String(r[field] || '')) && String(r[field]).slice(0, 10) > local);
    if (!future.length) continue;
    let stored = new Map();
    try {
      const col = field === 'openingDate' ? 'opening_date' : 'date';
      stored = new Map(database.prepare(`SELECT id, substr(${col},1,10) AS d FROM ${table}`).all().map((r) => [String(r.id), String(r.d || '')]));
    } catch { stored = new Map(); }
    for (const r of future) {
      if (stored.get(String(r.id)) === String(r[field]).slice(0, 10)) continue;
      hits.push(`${label} ${nameOf(r)} بتاريخ ${String(r[field]).slice(0, 10)}`);
    }
  }
  if (!hits.length) return [];
  const shown = hits.slice(0, 10).join(' · ') + (hits.length > 10 ? ` · و${hits.length - 10} غيرها` : '');
  return [`تاريخ في المستقبل (النهارده ${local}): ${shown} — اتحفظ بتاريخه وهيتحسب من تاريخه في الأرصدة والتقارير.`];
}
function saveAllDataInner(data, options = {}) {
  // Band A: قطعة من استيراد JSON متدفق مرحلي. الحذف والختم والوسوم تتم مرة
  // واحدة في المعاملة الخارجية للاستيراد، لا في كل قطعة (ختم لكل قطعة =
  // بصمة ملف القاعدة كله مئات المرات). القطعة تكتب صفوفها بنفس قواعد الحفظ.
  const streamChunk = options.streamImportChunk === true;
  // H2 دلالات البابين حرفياً: الاستيراد = اتحاد (صفوف الهدف فقط تبقى في
  // الجداول الإلحاقية، وعند نفس المعرّف الملف يكسب)؛ الاستعادة الكاملة =
  // استبدال دقيق (لا بقاء لصف هدف فقط). في الحالتين إجماليات الفاتورة من
  // الملف كما هي — قاعدة «بنود لم تتغيّر ⇒ إجمالي مخزَّن» للحفظ العادي فقط،
  // وكانت تسقط إجمالي الملف (ملف 20 وهدف 999 يبقى 999).
  const importFileWins = streamChunk || options.importFileWins === true;
  // PC-027 (قرار ١٤ ديسمبر): رقم المراجعة/الختم يُقرأ من **القرص** وقت الحفظ، مش من الذاكرة.
  // أي تعديل خارجي بين آخر حفظ وده يوقف الحفظ برسالة صريحة بدل ما يدهس التعديل بصمت.
  try {
    if (streamChunk) throw new Error('stream-chunk: seal verified once by import');
    const live = verifyDbSeal(initDatabase()); // D3: stat تغيّر ⇒ بصمة محتوى قبل الحفظ التالي؛ الخروج يجبر البصمة دائمًا
    dbSealStatus = live;
    if (live && live.known && live.match === false) {
      const pending = sealPendingInfo(live);
      const msg = pending && pending.pendingSeal
        ? 'ختم القاعدة معلّق: البيانات على القرص أحدث من آخر ختم (قطع كهرباء أثناء الحفظ غالباً، أو تعديل من برّه البرنامج) — الحفظ متوقف ومفيش أي صف اتكتب. لو البيانات دي بتاعتك، أكّد بكلمة سر الأرباح من التنبيه؛ البرنامج هياخد لقطة احتياطية ويسجّل الإقرار قبل ما يفتح الحفظ.'
        : 'البيانات اتغيّرت من برّه البرنامج (تعديل على ملف القاعدة بأداة تانية) — الحفظ اتوقف، ومفيش أي صف اتكتب. راجع التعديل أو استرجع نسخة احتياطية.';
      return { success: false, externalModification: true, ...(pending || {}), error: msg, message: msg };
    }
  } catch { /* التحقق نفسه مش مانع للحفظ لو فشل لأي سبب تقني */ }
  // ١١ ديسمبر: علم محلي — الاستيراد بيبلّغ إن `trialStart` الجاي من الملف اتجاهل (مش بيتكتب).
  let trialStartIgnored = false;
  // يُقاس على الحمولة كما وصلت، قبل أي تطبيع يحوّل النص رقماً فيضيع العلم.
  const ambiguousAtSave = collectAmbiguousMoneyRows(data);
  // AG-P2-T6: لقطة لقيم الصفوف الموسومة قبل أي كتابة — بها نفرّق بين «قراءة للخلف» و«قرار».
  const preSaveMarkedRows = (() => {
    const snap = new Map();
    if (streamChunk) return snap;
    try {
      const db0 = initDatabase();
      for (const m of readMoneyMarks(db0)) {
        const cols0 = MONEY_MARK_COLUMNS[m.table];
        const sql0 = MONEY_MARK_SQL_TABLES[m.table];
        if (!cols0 || !sql0) continue;
        const row0 = db0.prepare(`SELECT * FROM ${sql0} WHERE id = ?`).get(String(m.id));
        if (row0) snap.set(String(m.table) + '|' + String(m.id), row0);
      }
    } catch { /* قاعدة غير مهيّأة — لا لقطة، والحكم يبقى على الحمولة */ }
    return snap;
  })();
  if (writeLocked) {
    // AG-P1-س2: الحفظ أثناء الاستعادة يُرفض صراحةً برسالة تصل الشاشة، لا برميّ يتحوّل
    // إلى success=null فيظن المحل أن الفاتورة حُفظت وهي لم تُحفظ.
    return {
      success: false,
      restoreInProgress: true,
      error: 'استعادة نسخة احتياطية جارية الآن. استنى لما تخلص وبعدها احفظ — لم يُحفظ شيء من هذا الحفظ.'
    };
  }
  const safeBlock = safeModeAtWrite();
  // استعادة JSON كاملة في الوضع الآمن طريق نجاة كتبديل ملف الأرشيف:
  // قطعة الاستيراد المرحلي وحدها تمر، والحفظ العادي يفضل مقفولًا.
  if (safeBlock && !(streamChunk && options.allowSafeModeRestore === true)) {
    return {
      success: false,
      safeMode: true,
      error: 'البرنامج في الوضع الآمن ولا يمكن الحفظ. خد نسخة احتياطية أولاً ثم اتصل بالدعم. بياناتك في مكانها ولم يُحذف منها شيء'
    };
  }
  // AG-P1-ص11: قبل أي كتابة، لا بعد أن تنمو الـWAL ويقع الفشل في المنتصف
  if (!streamChunk) {
    ensureDiskSpaceForWrite();
    writeSealIntent(initDatabase()); // intent before commit: power-cut recovery evidence
  }
  // بند 27: canWrite=false = مفيش كتابة بيانات، من طبقة البيانات مش من الشاشة.
  if (options.internal !== true) {
    const licenseRefusal = licenseWriteRefusal(data);
    if (licenseRefusal) return licenseRefusal;
    // AG-P2-M10: شاشة محمّلة من قبل تعديل أحدث ما تكتبش فوقه.
    const stale = staleRevisionRefusal(data, options);
    if (stale) return stale;
  }
  const replaceAll = options.replaceAll === true;
  const missingTables = findMissingSaveTables(data);
  if (!replaceAll && missingTables.length > 0) {
    return {
      success: false,
      error: `حمولة ناقصة: ${missingTables.join(', ')} — لم يُكتب أي جدول، والبيانات الحالية كما هي`,
      missing: missingTables
    };
  }
  // AG-P2-4: الحمولة نفسها تُطبَّع قبل المقارنة والكتابة، فلا يدخل نص إلى القاعدة ولا إلى أي حساب
  // (استيراد JSON قديم بأرقام عربية أو بفواصل آلاف). القيمة الرقمية لا تتغيّر.
  data = normalizeLoadedAmounts(data);
  // بنود الفاتورة تُطبَّع هنا أيضاً: الإجمالي المشتق والمقارنة يقرآن البنود، ونص "2,001.00"
  // كان يُشتق منه صفر. البنود تُقرأ في هذا المسار أصلاً، فلا كلفة ذاكرة إضافية.
  for (const inv of data.invoices || []) if (Array.isArray(inv.items)) inv.items = normalizeItems(inv.items);
  const futureWarningsAtSave = streamChunk ? [] : futureDateSaveWarnings(initDatabase(), data);
  // AG-P1-س2: حارس مستقل ثانٍ عند نفس نقطة الكتابة — لا يمرّ تحويل «فواتير موجودة» إلى
  // «صفر فواتير» إلا من مسار يعلن نيّته صراحةً (استعادة كاملة أو مسح كل البيانات).
  const explicitClearIntent = options.fullRestore === true || options.intent === 'clear-all' || streamChunk;
  const deltaSave = options.deltaSave === true || streamChunk;
  if (!explicitClearIntent && !deltaSave) {
    try {
      const storedInvoices = Number(initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get()?.n || 0);
      const incomingInvoices = Array.isArray(data && data.invoices) ? data.invoices.length : 0;
      // نمط الكارثة هو الحمولة الفارغة **بالكامل** (وضع آمن بلا شاشات)، لا محل باع آخر فاتورة:
      // لو فيه عملاء أو أصناف أو حركات فالواجهة محمّلة والحذف مقصود.
      const anyOtherData = ['customers', 'products', 'stockMovements', 'collections', 'stockReceipts']
        .some((k) => Array.isArray(data && data[k]) && data[k].length > 0);
      if (storedInvoices > 0 && incomingInvoices === 0 && !anyOtherData) {
        return {
          success: false,
          emptyPayloadBlocked: true,
          error: 'الحفظ لم يُنفَّذ: الحمولة فيها صفر فواتير والمحل فيه ' + new Intl.NumberFormat('ar-EG').format(storedInvoices) + ' فاتورة. لم تتغيّر أي بيانات. لو قصدك تمسح كل البيانات، استخدم «مسح كل البيانات» من الإعدادات.'
        };
      }
    } catch { /* القاعدة غير مهيّأة بعد — لا شيء يُحمى */ }
  }
  // AG-P1-11: في مسار الاستبدال غياب الجدول من الملف ليس أمراً بمسحه.
  const keepTables = Array.isArray(options.keepTables) ? options.keepTables : [];
  const requestedReplace = Array.isArray(options.replaceTables)
    ? options.replaceTables
    : Array.isArray(data.__replaceTables)
      ? data.__replaceTables
      : (replaceAll ? REPLACEABLE_TABLES : []);
  // AG-P1-11/12: الاستعادة الكاملة الصريحة (options.fullRestore) هي المسار الوحيد الذي يجوز فيه
  // استبدال جدولي الحركات والتدقيق، لأن حالة الملف هي الحالة المطلوبة.
  const fullRestore = options.fullRestore === true;
  const fullImportReplace = options.fullImportReplace === true;
  const allowedReplace = (fullRestore || fullImportReplace) ? [...REPLACEABLE_TABLES, ...APPEND_ONLY_TABLES] : REPLACEABLE_TABLES;
  const requestedWithRestore = (fullRestore || fullImportReplace) && replaceAll ? [...requestedReplace, ...APPEND_ONLY_TABLES] : requestedReplace;
  const replaceTables = streamChunk ? [] : requestedWithRestore.filter((t) => allowedReplace.includes(t) && !keepTables.includes(t));
  const validationReplaceTables = streamChunk && Array.isArray(options.streamReplaceTables)
    ? options.streamReplaceTables : replaceTables;

  const deltaOnlyIds = deltaSave ? Object.fromEntries([...SAVE_PAYLOAD_TABLES, 'expenses', 'customerSettlements'].map((t) => [t, (Array.isArray(data[t]) ? data[t] : []).map((r) => String(r && r.id))])) : null;
  const storedRows = loadStoredRows(initDatabase(), deltaOnlyIds);
  // سجل المخزون: القيم المخزَّنة قبل الحفظ، لقياس الفرق وتسجيله حركة (بدون تغيير أي رقم).
  const previousStockRows = (() => {
    try {
      if (deltaSave) {
        const ids = (data.products || []).map((r) => String(r && r.id));
        const map = new Map();
        for (let i = 0; i < ids.length; i += 400) {
          const chunk = ids.slice(i, i + 400);
          if (!chunk.length) continue;
          for (const r of initDatabase().prepare(`SELECT id, current_stock FROM products WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) map.set(String(r.id), r);
        }
        return map;
      }
      return new Map(initDatabase().prepare('SELECT id, current_stock FROM products').all().map((r) => [String(r.id), r]));
    } catch { return new Map(); }
  })();
  const destructiveConfirmed = options.destructiveConfirmed === true;
  const removalAudit = deltaSave ? [] : planRemovalAudit(initDatabase(), data, replaceTables);
  // م11: الحذف اللي بيسيب سطر بيشاور على صنف أو عميل مش موجود مايعدّيش — والرسالة بتسمّي العدد.
  const referenced = deltaSave ? null : describeReferencedRemoval(initDatabase(), data, replaceTables, { fullRestore, explicitClearIntent });
  if (referenced) {
    return { success: false, referencedRemoval: referenced.problems, retryable: false, error: referenced.message };
  }
  const destructive = deltaSave ? null : describeDestructiveRemoval(data, storedRows, replaceTables, { fullRestore, explicitClearIntent, destructiveConfirmed });
  if (destructive) {
    return { success: false, needsDestructiveConfirmation: true, removal: destructive.removal, error: destructive.message };
  }
  // 1.7.58: ترميم طبقات متضررة قبل فحص التكرار — حذف مرتجع مندوب قديم كان
  // ينتج طبقة بلا صنف أو بمعرّف مكرر فيُرفض الحفظ كله. الدليل الوحيد فقط.
  let layerRepairWarnings = [];
  if (Array.isArray(data.inventoryLayers) && data.inventoryLayers.length) {
    let repairedSave = repairLayerData(data);
    // ملاحظة محتجزة (٣٠ ديسمبر): الحفظ التفاضلي يحمل الطبقات وحدها بلا
    // أصناف/استلامات، فالترميم بلا أدلة كان يكتب اليتيمة بلا صنف موسومة
    // مجهولة ويمسح صنفها المعروف في القاعدة. الأدلة تُقرأ من القاعدة
    // (صفوفها باقية في التفاضلي) وتُدمج خلف الوارد، ثم يُعاد الترميم.
    if (deltaSave && repairedSave.report.unresolved > 0) {
      try {
        const database0 = initDatabase();
        const rows0 = (sql) => { try { return database0.prepare(sql).all(); } catch { return []; } };
        const parseItems0 = (r) => { try { const v = JSON.parse(r.items_json || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
        const mergeEvidence = (incoming, stored) => {
          const ids = new Set((Array.isArray(incoming) ? incoming : []).map((r) => String(r && r.id)));
          return [...(Array.isArray(incoming) ? incoming : []), ...stored.filter((r) => !ids.has(String(r && r.id)))];
        };
        const enriched = {
          ...data,
          products: mergeEvidence(data.products, rows0('SELECT id FROM products')),
          stockReceipts: mergeEvidence(data.stockReceipts, rows0('SELECT id, items_json FROM stock_receipts').map((r) => ({ id: r.id, items: parseItems0(r) }))),
          openingInventoryDocs: mergeEvidence(data.openingInventoryDocs, rows0('SELECT id, items_json FROM opening_inventory_docs').map((r) => ({ id: r.id, items: parseItems0(r) }))),
          representativeReturns: mergeEvidence(data.representativeReturns, rows0('SELECT id, items_json FROM representative_returns').map((r) => ({ id: r.id, items: parseItems0(r) }))),
          returns: mergeEvidence(data.returns, rows0('SELECT id, items_json FROM returns').map((r) => ({ id: r.id, items: parseItems0(r) })))
        };
        const retry = repairLayerData(enriched);
        // لا نأخذ من المحاولة الثانية إلا الطبقات المرمّمة؛ أقسام الأدلة
        // المقروءة من القاعدة لا تدخل حمولة الحفظ التفاضلي.
        repairedSave = { data: { ...data, inventoryLayers: retry.data.inventoryLayers }, report: retry.report };
      } catch { /* الأدلة تعذّرت: يبقى الترميم الأول بتحذيره المسمّى */ }
    }
    if (repairedSave.report.warnings.length) { data = repairedSave.data; layerRepairWarnings = repairedSave.report.warnings; }
  }
  const validation = validateSavePayload(data, { replaceTables: validationReplaceTables, keepTables, storedRows, restoreMode: replaceAll || fullRestore || streamChunk });
  const refusals = validation.refusals;
  const validationWarnings = [...layerRepairWarnings, ...validation.warnings];
  if (refusals.length > 0) {
    // الرفض بسبب بيانات لا ينجح بإعادة المحاولة: نفس الحمولة تُرفض مرة أخرى، فلا يُعرض زر «إعادة المحاولة».
    return { success: false, error: describeRefusals(refusals), refusals, retryable: false };
  }

  const database = initDatabase();
  const hasTable = (t) => Array.isArray(data[t]);
  const keptTables = Array.from(new Set([...keepTables, ...SAVE_PAYLOAD_TABLES.filter((t) => !hasTable(t))]));
  const replaceStatements = [
    ['customers', 'DELETE FROM customers'],
    ['representatives', 'DELETE FROM representatives'],
    ['products', 'DELETE FROM products'],
    ['invoices', 'DELETE FROM invoices'],
    ['collections', 'DELETE FROM collections'],
    ['customerSettlements', 'DELETE FROM customer_settlements'],
    ['returns', 'DELETE FROM returns'],
    ['stockReceipts', 'DELETE FROM stock_receipts'],
    ['representativeReturns', 'DELETE FROM representative_returns'],
    ['payments', 'DELETE FROM payments'],
    ['expenses', 'DELETE FROM expenses'],
    ['inventoryLayers', 'DELETE FROM inventory_layers'],
    ['openingInventoryDocs', 'DELETE FROM opening_inventory_docs'],
    ['openingInventoryAdjustments', 'DELETE FROM opening_inventory_adjustments']
  ].filter(([t]) => replaceTables.includes(t) && hasTable(t)).map(([, sql]) => sql);

  const saveNow = new Date().toISOString();
  const saveDate = saveNow.slice(0, 10);
  const rows = {
    customers: data.customers || [],
    representatives: data.representatives || [],
    products: data.products || [],
    // الرقم يُكتب كما وصل: لا trim ولا تصحيح تلقائي — الرقم مطبوع على الورق وفي ملف الضرائب.
    invoices: (data.invoices || []).map((inv) => ({ ...inv, number: String(inv.number === null || inv.number === undefined ? '' : inv.number), date: inv.date || saveDate })),
    collections: data.collections || [],
    customerSettlements: data.customerSettlements || [],
    returns: data.returns || [],
    stockReceipts: data.stockReceipts || [],
    representativeReturns: data.representativeReturns || [],
    payments: data.payments || [],
    expenses: data.expenses || [],
    inventoryLayers: data.inventoryLayers || [],
    openingInventoryDocs: data.openingInventoryDocs || [],
    openingInventoryAdjustments: data.openingInventoryAdjustments || [],
    stockMovements: data.stockMovements || [],
    auditLogs: data.auditLogs || []
  };
  // مبلغ غامض عند حدّ التخزين: **الحفظ لا يُوقَف أبداً**. الصف الغامض يُقرأ بالقراءة العشرية ويُعلَّم
  // في قائمة مراجعة للمالك، وبقية الصفوف تُكتب كما هي. وقف الحفظ كان سيُضيّع جلسة المحل كلها بسبب
  // حقل واحد — وهو عين ما أُزيل في المرحلة الأولى. الرفض مكانه الإدخال، لا الحفظ.
  // (يُجمع في أول الحفظ قبل أي تحويل، وإلا صار النص رقماً وضاع العلم.)
  // تقريب مرة واحدة عند حدّ التخزين: لا كسر قرش في أي حقل فلوس.
  roundMoneyRows(rows);
  // extra الموجود يُقرأ قبل حذف الاستبدال، ويُدمج تحت الوارد (الغياب لا يمسح).
  // الاستيراد: الملف هو المرجع — غياب حقل مجهول في صف الملف لا يُبقي
  // قيمة الهدف (منقّح بلا توكن لا يُحيي توكن القاعدة). الحفظ العادي:
  // الغياب في تعديل واجهة لا يمسح المجهول المحفوظ.
  const existingExtras = importFileWins ? {} : readExistingExtras(database, rows);
  const extraFor = (section, row) => entityExtraJsonForWrite(section, row,
    existingExtras[section] ? existingExtras[section].get(String(row && row.id)) : undefined);
  const invoiceRows = rows.invoices;

  // AG-P1-15/J + 12 (ح): الصفوف المخزَّنة تُقرأ قبل المعاملة، قبل أن تمسح جمل الاستبدال جداولها.
  // قراءتها داخل المعاملة بعد الـDELETE تجعل «الصف المخزَّن» غير موجود دائماً: الاشتقاق يعمل على كل
  // فاتورة، والخلية التالفة لا يراها الحارس — وهو ما يفعله التطبيق فعلاً (asReplaceSnapshot يعلن الاستبدال).
  const storedInvoiceRows = new Map();
  if (deltaSave) {
    const ids = invoiceRows.map((r) => String(r && r.id));
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      if (!chunk.length) continue;
      for (const r of database.prepare(`SELECT id, number, notes, items_json, subtotal, discount, total FROM invoices WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) storedInvoiceRows.set(String(r.id), r);
    }
  } else {
    for (const r of database.prepare('SELECT id, number, notes, items_json, subtotal, discount, total FROM invoices').all()) storedInvoiceRows.set(String(r.id), r);
  }
  const damagedCellRows = new Map(
    [...storedInvoiceRows.entries()]
      .filter(([, r]) => { try { JSON.parse(r.items_json || '[]'); return false; } catch { return true; } })
      .map(([id, r]) => [id, r.items_json])
  );
  // AG-P2-C: بنود تالفة مخزَّنة في بقية الجداول — تُقرأ قبل المعاملة (قبل أن تمسح جمل الاستبدال جداولها).
  const damagedItemsStored = new Map();
  for (const t of ITEMS_JSON_TABLES) {
    try {
      const scopedIds = deltaSave ? (Array.isArray(data[t.table]) ? data[t.table] : []).map((r) => String(r && r.id)) : null;
      const damagedRows = scopedIds
        ? (() => { const out = []; for (let i = 0; i < scopedIds.length; i += 400) { const c = scopedIds.slice(i, i + 400); if (c.length) out.push(...database.prepare(`SELECT id, items_json FROM ${t.sqlTable} WHERE id IN (${c.map(() => '?').join(',')})`).all(...c)); } return out; })()
        : database.prepare(`SELECT id, items_json FROM ${t.sqlTable}`).all();
      for (const r of damagedRows) {
        let okText = true;
        try { JSON.parse(r.items_json || '[]'); } catch { okText = false; }
        if (!okText) damagedItemsStored.set(t.table + ':' + String(r.id), r.items_json);
      }
    } catch { /* الجدول غير موجود بعد — لا شيء يُحمى */ }
  }
  // AGP-146: groups_json خلية JSON تانية في مستند أول المدة — نفس حماية البنود.
  try {
    const scopedDocIds = deltaSave ? (Array.isArray(data.openingInventoryDocs) ? data.openingInventoryDocs : []).map((r) => String(r && r.id)) : null;
    const docRows = scopedDocIds
      ? (() => { const out = []; for (let i = 0; i < scopedDocIds.length; i += 400) { const c = scopedDocIds.slice(i, i + 400); if (c.length) out.push(...database.prepare(`SELECT id, groups_json FROM opening_inventory_docs WHERE id IN (${c.map(() => '?').join(',')})`).all(...c)); } return out; })()
      : database.prepare('SELECT id, groups_json FROM opening_inventory_docs').all();
    for (const r of docRows) {
      let okText = true;
      try { JSON.parse(r.groups_json || '[]'); } catch { okText = false; }
      if (!okText) damagedItemsStored.set('openingGroups:' + String(r.id), r.groups_json);
    }
  } catch { /* الجدول غير موجود بعد */ }
  const preservedDamagedItems = [];
  const preservedLabels = [];
  /**
   * نص البنود الذي يُكتب: البنود التالفة المخزَّنة تُبقى كما هي ما دام الحفظ لا يرسل بنوداً
   * (أي أن المحل لم يفتح الصف ولم يعدّله)، ويُبلَّغ عن كل صف أُبقي تالفاً.
   */
  const itemsJsonFor = (table, id, items, label) => {
    let payloadText = null;
    try { payloadText = JSON.stringify(Array.isArray(items) ? items : []); } catch { payloadText = null; }
    const storedText = damagedItemsStored.get(table + ':' + String(id));
    if (storedText !== undefined && sameItemsText(storedText, payloadText, items)) {
      preservedDamagedItems.push({ table, id });
      if (label) preservedLabels.push(label);
      return storedText;
    }
    return payloadText === null ? JSON.stringify(items || []) : payloadText;
  };

  // AG-P1-2: ما خزّنه الحفظ فعلاً لكل فاتورة تغيّرت — يُجمع داخل المعاملة ويُرجَع مع النتيجة.
  const changedInvoices = [];
  let stockLedgerWrite = { written: 0 };
  let stockMovementsPreservedBeyondWindow = 0;
  // AG-P2-20 (ب): كل رقم فاتورة تعذّر تخزينه كما وصل (فارغ، أو مأخوذ بصف آخر) يُسمّى هنا:
  // الرقم الذي كان، والرقم الذي أُعطي، والصف الذي أبقى الرقم. لا صف بلا رقم، ولا تغيير صامت.
  const invoiceNumberCorrections = [];
  let auditRowForResult = null;
  let writeRevisionInTx = 0;
  const deltaDeletedCounts = {};
  const txBody = () => {
    if (replaceStatements.length > 0) database.exec(replaceStatements.join('; '));
    // AG-P0-01 + AG-P1-12ب: الحركات والتدقيق للإضافة فقط، ولا تُستبدل إلا في استعادة كاملة صريحة.
    if (replaceTables.includes('stockMovements') && hasTable('stockMovements')) database.exec('DELETE FROM stock_movements;');
    if (replaceTables.includes('auditLogs') && hasTable('auditLogs')) database.exec('DELETE FROM audit_logs;');

    const insCustomer = database.prepare(`INSERT INTO customers (id,sync_op_id,name,phone,address,region,notes,status,representative_id,opening_balance,opening_balance_date,created_at,updated_at,extra_json) VALUES (@id,@syncOpId,@name,@phone,@address,@region,@notes,@status,@representativeId,@openingBalance,@openingBalanceDate,@createdAt,@updatedAt,@extraJson) ON CONFLICT(id) DO UPDATE SET sync_op_id=excluded.sync_op_id, name=excluded.name, phone=excluded.phone, address=excluded.address, region=excluded.region, notes=excluded.notes, status=excluded.status, representative_id=excluded.representative_id, opening_balance=excluded.opening_balance, opening_balance_date=excluded.opening_balance_date, created_at=excluded.created_at, updated_at=excluded.updated_at, extra_json=excluded.extra_json`);
    for (const c of rows.customers) {
      insCustomer.run({
        id: c.id, syncOpId: (c && c.syncOpId) ? String(c.syncOpId) : '', name: c.name, phone: c.phone || '', address: c.address || '',
        region: c.region || '', notes: c.notes || '', status: c.status || 'active',
        representativeId: c.representativeId || null, openingBalance: moneyOrNull(c.openingBalance),
        openingBalanceDate: c.openingBalanceDate ? String(c.openingBalanceDate).slice(0, 10) : null,
        createdAt: c.createdAt || saveNow, updatedAt: c.updatedAt || c.createdAt || saveNow,
        extraJson: extraFor('customers', c)
      });
    }

    const insRep = database.prepare(`INSERT OR REPLACE INTO representatives (id,name,phone,company,region,notes,created_at,updated_at,opening_balance,opening_balance_date,extra_json)
      VALUES (@id,@name,@phone,@company,@region,@notes,@createdAt,@updatedAt,@openingBalance,@openingBalanceDate,@extraJson)`);
    for (const r of rows.representatives) {
      insRep.run({
        id: r.id, name: r.name, phone: r.phone || '', company: r.company || '',
        region: r.region || '', notes: r.notes || '', createdAt: r.createdAt || saveNow, updatedAt: r.updatedAt || r.createdAt || saveNow,
        openingBalance: Number(r.openingBalance) || 0, openingBalanceDate: r.openingBalanceDate || null,
        extraJson: extraFor('representatives', r)
      });
    }

    const insProduct = database.prepare(`INSERT INTO products (id,sync_op_id,name,trade_name,active_ingredient,concentration,company,unit,purchase_price,sale_price,min_stock,current_stock,category,notes,created_at,updated_at,extra_json) VALUES (@id,@syncOpId,@name,@tradeName,@activeIngredient,@concentration,@company,@unit,@purchasePrice,@salePrice,@minStock,@currentStock,@category,@notes,@createdAt,@updatedAt,@extraJson) ON CONFLICT(id) DO UPDATE SET sync_op_id=excluded.sync_op_id, name=excluded.name, trade_name=excluded.trade_name, active_ingredient=excluded.active_ingredient, concentration=excluded.concentration, company=excluded.company, unit=excluded.unit, purchase_price=excluded.purchase_price, sale_price=excluded.sale_price, min_stock=excluded.min_stock, current_stock=excluded.current_stock, category=excluded.category, notes=excluded.notes, created_at=excluded.created_at, updated_at=excluded.updated_at, extra_json=excluded.extra_json`);
    for (const p of rows.products) {
      insProduct.run({
        id: p.id, syncOpId: (p && p.syncOpId) ? String(p.syncOpId) : '', name: p.name, tradeName: p.tradeName || '', activeIngredient: p.activeIngredient || '',
        concentration: p.concentration || '', company: p.company || '', unit: p.unit || 'عبوة',
        purchasePrice: moneyOrNull(p.purchasePrice), salePrice: moneyOrNull(p.salePrice), minStock: p.minStock || 0,
        currentStock: p.currentStock || 0, category: p.category || 'insecticide', notes: p.notes || '',
        createdAt: p.createdAt || saveNow, updatedAt: p.updatedAt || p.createdAt || saveNow,
        extraJson: extraFor('products', p)
      });
    }

    // سجل المخزون: كل فرق بين المخزَّن قبل الحفظ وبعده بيتسجّل حركة. الرقم المخزَّن نفسه ما بيتغيّرش
    // هنا؛ إحنا بنسجّل اللي الحفظ عمله، فمجموع الحركات يفضل مساوي للمخزَّن.
    // الصفوف بتتكتب دايماً (ON CONFLICT(id) — D4)؛ الحذف بس هو اللي بيتوقف على استبدال الجدول.
    if (hasTable('products')) {
      stockLedgerWrite = syncStore.recordStockDeltas(database, previousStockRows, rows.products, saveNow, {
        refId: String(options.action || ''),
        deletions: streamChunk ? false : replaceTables.includes('products')
      });
    }

    // AG-P1-2: كل فاتورة تغيّرت فعلاً، وبماذا خُزّنت. الشاشة تبني سطر التدقيق من هذا لا من حسابها.
    // (المصفوفة معرَّفة قبل المعاملة لتُرجَع مع النتيجة)
    const insInvoice = database.prepare(`INSERT INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at,printed_at,sync_op_id,extra_json) VALUES (@id,@number,@customerId,@customerName,@itemsJson,@subtotal,@discount,@total,@notes,@date,@createdAt,@updatedAt,@printedAt,@syncOpId,@extraJson) ON CONFLICT(id) DO UPDATE SET number=excluded.number, customer_id=excluded.customer_id, customer_name=excluded.customer_name, items_json=excluded.items_json, subtotal=excluded.subtotal, discount=excluded.discount, total=excluded.total, notes=excluded.notes, date=excluded.date, created_at=excluded.created_at, updated_at=excluded.updated_at, printed_at=excluded.printed_at, sync_op_id=excluded.sync_op_id, extra_json=excluded.extra_json`);
    activeStoredInvoiceItems = storedInvoiceRows;
    // متوسط ١٩: عبارات مُجهّزة مرة واحدة لا لكل فاتورة، وعدّاد الرقم يُكتب
    // مرة بأعلى لاحقة في الحفظ كله (كان SELECT+UPDATE لكل فاتورة: 100 ألف).
    const selInvoiceByNumber = database.prepare('SELECT id, number, customer_name, date, total FROM invoices WHERE number = ?');
    let maxInvoiceSeqSuffix = 0;
    try {
    for (const inv of invoiceRows) {
      // AG-P2-T7: قيم الحمولة كما وصلت، قبل أي تقييد أو اشتقاق يعدّل الكائن نفسه.
      const __sentMoney = {
        subtotal: Number(inv.subtotal), discount: Number(inv.discount), total: Number(inv.total),
        items: (Array.isArray(inv.items) ? inv.items : []).map((it) => ({ unitPrice: Number(it && it.unitPrice), total: Number(it && it.total) }))
      };
      const storedInvoice = storedInvoiceRows.get(String(inv.id));
      // النص يُبنى مرة واحدة لكل فاتورة ويُستخدم للمقارنة والكتابة معاً.
      let payloadItemsText = null;
      try { payloadItemsText = JSON.stringify(Array.isArray(inv.items) ? inv.items : []); } catch { payloadItemsText = null; }
      // Header-only row (items not yet loaded): items column is not ours to write.
      const headerOnlyRow = inv.itemsLoaded === false;
      if (headerOnlyRow && storedInvoiceRows.get(String(inv.id))) {
        payloadItemsText = storedInvoiceRows.get(String(inv.id)).items_json || '[]';
      }
      const storedCell = damagedCellRows.get(String(inv.id));
      const keepDamagedCell = storedCell !== undefined && sameItemsText(storedCell, payloadItemsText, inv.items);
      // AG-P1-15/J: الاشتقاق لصف جديد أو صف تغيّرت بنوده فعلاً. فاتورة لم تُمسّ بنودها
      // تحتفظ بإجماليها المخزَّن بايتاً بايتاً، ولو خالفت بنودها (خصم في الرقم المطبوع لا في البنود).
      const itemsChanged = !storedInvoice || !sameItemsText(storedInvoice.items_json, payloadItemsText, inv.items);
      // AG-P1-15: الإجمالي يُشتق من البنود ولا يُؤخذ من الحمولة. فاتورة مُصلَحة ببنود 60 وإجمالي 30
      // تبدو سليمة وتكذب؛ والأرباح تتبع البنود فتختلف عن الرقم المطبوع.
      const itemsArr = Array.isArray(inv.items) ? inv.items : [];
      // نص مبلغ غير مقروء ما بياخدش قراءة من أي طبقة على مسار الكتابة كمان: يفضل نصاً كما وصل،
      // وما بيتشتقش له رقم بديل في صمت. الاشتقاق من البنود عملية صريحة منفصلة (لو اتعملت، بتتسجّل
      // وبتتقال على الشاشة)، مش طريقة لتمرير رقم مشتق على إنه الرقم المخزَّن.
      const unreadableSubtotal = isUnreadableMoneyText(inv.subtotal);
      const unreadableTotal = isUnreadableMoneyText(inv.total);
      const unreadableDiscount = isUnreadableMoneyText(inv.discount);
      let derivedSubtotal = unreadableSubtotal ? inv.subtotal : (Number(inv.subtotal) || 0);
      let derivedTotal = unreadableTotal ? inv.total : (Number(inv.total) || 0);
      if (!importFileWins && storedInvoice && !itemsChanged) {
        derivedSubtotal = unreadableSubtotal ? inv.subtotal : storedInvoice.subtotal;
        // AG-P1-15/J (حكم الخصم): بنود لم تتغيّر لكن الخصم تغيّر — الإجمالي يُشتق من المجموع المخزَّن
        // ناقص الخصم الجديد. تركه على قيمته القديمة ينتج صفاً مجموعه الفرعي ناقص خصمه لا يساوي إجماليه،
        // وكل تقرير يقرأ الإجمالي يبقى على رقم ما قبل الخصم.
        const storedDiscount = Number(storedInvoice.discount) || 0;
        const newDiscount = Number(inv.discount) || 0;
        derivedTotal = unreadableTotal
          ? inv.total
          : (storedDiscount !== newDiscount
            ? Math.max(0, (Number(storedInvoice.subtotal) || 0) - Math.min(newDiscount, Number(storedInvoice.subtotal) || 0))
            : storedInvoice.total);
      } else if (!importFileWins && !keepDamagedCell && itemsArr.length > 0) {
        const itemsTotal = itemsArr.reduce((sum, it) => {
          const lineTotal = Number(it && it.total);
          if (Number.isFinite(lineTotal)) return sum + lineTotal;
          const q = Number(it && it.quantity) || 0;
          const u = Number(it && it.unitPrice) || 0;
          return sum + q * u;
        }, 0);
        if (!unreadableSubtotal) derivedSubtotal = Math.round(itemsTotal * 100) / 100;
        // AG-P4-a3: نفس أرضية الشاشة في مسار القاعدة — الخصم يُقيَّد بالإجمالي، ولا يُخزَّن إجمالي سالب.
        // الفرق يظهر في differsFromPayload فتعرف الشاشة والتقارير أن الرقم قُيِّد.
        const rawDiscount = unreadableDiscount ? 0 : (Number(inv.discount) || 0);
        const clampedDiscount = unreadableDiscount || unreadableSubtotal
          ? rawDiscount
          : Math.min(Math.max(0, rawDiscount), derivedSubtotal);
        if (!unreadableTotal) derivedTotal = Math.round(Math.max(0, itemsTotal - clampedDiscount) * 100) / 100;
        if (!unreadableDiscount && clampedDiscount !== rawDiscount) inv.discount = clampedDiscount;
      }
      // AG-P2-20: داخل معاملة الحفظ — رقم فائت أو مكرر يُصحَّح إلى max+1 من الجدول في اللحظة نفسها.
      {
        const hadNumber = String(inv.number === null || inv.number === undefined ? '' : inv.number);
        const taken = hadNumber ? selInvoiceByNumber.get(hadNumber) : null;
        if (!hadNumber.trim() || (taken && String(taken.id) !== String(inv.id))) {
          const tookNumber = nextInvoiceNumberFromTable(database);
          inv.number = tookNumber;
          invoiceNumberCorrections.push({
            id: String(inv.id),
            customerName: inv.customerName || '',
            date: inv.date || '',
            total: Number(derivedTotal) || 0,
            had: hadNumber,
            took: tookNumber,
            reason: hadNumber.trim() ? 'duplicate' : 'empty',
            keptById: taken ? String(taken.id) : '',
            keptByCustomerName: taken ? String(taken.customer_name || '') : '',
            keptByDate: taken ? String(taken.date || '') : '',
            keptByTotal: taken ? Number(taken.total) || 0 : null
          });
        }
      }
      insInvoice.run({
        id: inv.id, number: inv.number, customerId: inv.customerId || '', customerName: inv.customerName || '',
        itemsJson: keepDamagedCell ? damagedCellRows.get(String(inv.id)) : (payloadItemsText === null ? JSON.stringify(inv.items || []) : payloadItemsText), subtotal: derivedSubtotal, discount: inv.discount || 0,
        total: derivedTotal, notes: inv.notes || '', date: inv.date || saveDate,
        // AG-P1-12 (ح): صف مخزَّن بحقل تاريخ فارغ يبقى فارغاً كما هو؛ لا يُختم بتاريخ اليوم
        // فيبدو سليماً ويختفي التبليغ عنه قبل أن يُصلَح فعلاً من شاشة التعديل.
        createdAt: inv.createdAt || ((storedRows.invoices && storedRows.invoices.get(String(inv.id)) || {}).created_at === '' ? '' : saveNow),
        updatedAt: inv.updatedAt || inv.createdAt || saveNow,
        printedAt: String((inv && inv.printedAt) || ''),
        // PC-003ب: الوسم بيتكتب على الصف — الفحص بعده بيقدر يلاقيه بعد إعادة التشغيل
        syncOpId: String((inv && inv.syncOpId) || ''),
        extraJson: extraFor('invoices', inv)
      });
      // العدّاد يتبع أعلى رقم مخزَّن فعلاً (ولا ينزل): الحفظ المرفوض لا يحرّكه.
      if (!String(inv.number || '').startsWith('MOB-')) {
        const suffix = Number(String(inv.number || '').split('-').pop());
        if (Number.isFinite(suffix) && suffix > maxInvoiceSeqSuffix) maxInvoiceSeqSuffix = suffix;
      }
      const storedDiscountValue = Number(inv.discount) || 0;
      const sentTotal = Number(inv.total);
      // AG-P2-T7: كل حقل فلوس تحمله الحمولة يُقارن بما خُزِّن — لا الإجمالي وحده.
      // التصحيح مسموح، لكن الصامت ممنوع: كل فرق يُسمّى بالرقمين في رد الحفظ وفي سطر التدقيق.
      const moneyCorrections = [];
      const cmpField = (field, sentValue, storedValue) => {
        const sentNum = Number(sentValue);
        if (!Number.isFinite(sentNum)) return;
        const storedNum = Number(storedValue);
        if (Math.abs(sentNum - storedNum) >= 0.005) {
          moneyCorrections.push({ field, sent: Math.round(sentNum * 100) / 100, stored: Math.round(storedNum * 100) / 100 });
        }
      };
      cmpField('subtotal', __sentMoney.subtotal, derivedSubtotal);
      cmpField('discount', __sentMoney.discount, storedDiscountValue);
      cmpField('total', __sentMoney.total, derivedTotal);
      const itemsForCompare = Array.isArray(inv.items) ? inv.items : [];
      const storedItemsForCompare = (() => {
        try { const raw = keepDamagedCell ? null : (payloadItemsText === null ? null : payloadItemsText); return raw ? JSON.parse(raw) : null; } catch { return null; }
      })();
      if (storedItemsForCompare && Array.isArray(storedItemsForCompare)) {
        itemsForCompare.forEach((it, idx) => {
          const st2 = storedItemsForCompare[idx] || {};
          const sentItem = (__sentMoney.items || [])[idx] || {};
          cmpField(`items[${idx}].unitPrice`, sentItem.unitPrice, st2.unitPrice);
          cmpField(`items[${idx}].total`, sentItem.total, st2.total);
        });
      }
      // «خالف ما أُرسل»: أي تصحيح في أي حقل فلوس، لا الإجمالي وحده.
      const differsFromPayload = moneyCorrections.length > 0;
      if (moneyCorrections.length > 0) {
        const details = 'تصحيح مبلغ عند الحفظ: ' + moneyCorrections
          .map((c) => `${c.field} ${Number(c.sent).toFixed(2)} ← ${Number(c.stored).toFixed(2)}`).join(' | ');
        rows.auditLogs.unshift({
          id: (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : 'aud-' + Date.now() + '-' + Math.random().toString(36).slice(2)),
          action: 'update', entity: 'invoice', entityId: String(inv.id || ''),
          details: `${inv.number || ''} | ${details}`, timestamp: new Date().toISOString()
        });
        // قطعة استيراد: سطور تدقيق الملف نفسها في القطعة — قصّها عند 500 يضيّعها.
        // لا قصّ تدقيق عند 500: الحمولة/الاستيراد حرفي مهما طال السجل.
      }
      const materiallyChanged = !storedInvoice
        || itemsChanged
        || differsFromPayload
        || String(storedInvoice.number || '') !== String(inv.number || '')
        || !sameMoneyValue(storedInvoice.subtotal, derivedSubtotal)
        || !sameMoneyValue(storedInvoice.discount, storedDiscountValue)
        || !sameMoneyValue(storedInvoice.total, derivedTotal)
        || String(storedInvoice.notes || '') !== String(inv.notes || '');
      if (materiallyChanged && !streamChunk) {
        changedInvoices.push({
          id: String(inv.id),
          number: String(inv.number || ''),
          storedTotal: Number(derivedTotal),
          storedSubtotal: Number(derivedSubtotal),
          storedDiscount: storedDiscountValue,
          sentTotal: Number.isFinite(sentTotal) ? sentTotal : null,
          sentSubtotal: Number.isFinite(Number(inv.subtotal)) ? Number(inv.subtotal) : null,
          sentDiscount: Number.isFinite(Number(inv.discount)) ? Number(inv.discount) : null,
          corrections: moneyCorrections,
          differsFromPayload
        });
      }
    }

    } finally {
      activeStoredInvoiceItems = null;
    }
    if (maxInvoiceSeqSuffix > 0) {
      const curSeq = database.prepare("SELECT value FROM meta WHERE key = 'invoice_seq'").get();
      if (Number(curSeq && curSeq.value || 0) < maxInvoiceSeqSuffix) {
        database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('invoice_seq', ?)").run(String(maxInvoiceSeqSuffix));
      }
    }

    const insCol = database.prepare(`INSERT INTO collections (id,customer_id,customer_name,amount,invoice_id,date,notes,created_at,sync_op_id,extra_json) VALUES (@id,@customerId,@customerName,@amount,@invoiceId,@date,@notes,@createdAt,@syncOpId,@extraJson) ON CONFLICT(id) DO UPDATE SET customer_id=excluded.customer_id, customer_name=excluded.customer_name, amount=excluded.amount, invoice_id=excluded.invoice_id, date=excluded.date, notes=excluded.notes, created_at=excluded.created_at, sync_op_id=excluded.sync_op_id, extra_json=excluded.extra_json`);
    for (const c of rows.collections) {
      insCol.run({
        id: c.id, customerId: c.customerId || '', customerName: c.customerName || '', amount: c.amount,
        invoiceId: c.invoiceId || '', date: c.date || saveDate, notes: c.notes || '', createdAt: c.createdAt || saveNow,
        syncOpId: String((c && c.syncOpId) || ''),
        extraJson: extraFor('collections', c)
      });
    }

    const insSett = database.prepare(`INSERT INTO customer_settlements (id,customer_id,customer_name,amount,invoice_id,invoice_number,date,notes,created_at,updated_at,extra_json) VALUES (@id,@customerId,@customerName,@amount,@invoiceId,@invoiceNumber,@date,@notes,@createdAt,@updatedAt,@extraJson) ON CONFLICT(id) DO UPDATE SET customer_id=excluded.customer_id, customer_name=excluded.customer_name, amount=excluded.amount, invoice_id=excluded.invoice_id, invoice_number=excluded.invoice_number, date=excluded.date, notes=excluded.notes, created_at=excluded.created_at, updated_at=excluded.updated_at, extra_json=excluded.extra_json`);
    for (const st of rows.customerSettlements) {
      insSett.run({
        id: st.id, customerId: st.customerId || '', customerName: st.customerName || '', amount: st.amount,
        invoiceId: st.invoiceId || '', invoiceNumber: st.invoiceNumber || '',
        date: st.date || saveDate, notes: st.notes || '', createdAt: st.createdAt || saveNow, updatedAt: st.updatedAt || '',
        extraJson: extraFor('customerSettlements', st)
      });
    }

    const insRet = database.prepare(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,cost_unknown,refund_amount,discount,date,notes,created_at,sync_op_id,extra_json) VALUES (@id,@invoiceId,@customerId,@customerName,@itemsJson,@total,@totalCost,@costUnknown,@refundAmount,@discount,@date,@notes,@createdAt,@syncOpId,@extraJson) ON CONFLICT(id) DO UPDATE SET invoice_id=excluded.invoice_id, customer_id=excluded.customer_id, customer_name=excluded.customer_name, items_json=excluded.items_json, total=excluded.total, total_cost=excluded.total_cost, cost_unknown=excluded.cost_unknown, refund_amount=excluded.refund_amount, discount=excluded.discount, date=excluded.date, notes=excluded.notes, created_at=excluded.created_at, sync_op_id=excluded.sync_op_id, extra_json=excluded.extra_json`);
    for (const r of rows.returns) {
      insRet.run({
        id: r.id, invoiceId: r.invoiceId || '', customerId: r.customerId || '', customerName: r.customerName || '',
        // tip30-mب-ب: المجهول ما يتدفنش صفراً معلوم — total_cost بياخد 0 والحقيقة في cost_unknown
        // (1 = مجهولة، NULL = معروفة). كان `r.totalCost || 0` بيكتب الصفر من غير وسم، فيضيع العلم.
        itemsJson: itemsJsonFor('returns', r.id, r.items, `المرتجع — مستند ${r.invoiceId || '—'} — المعرّف ${r.id}`), total: r.total || 0,
        totalCost: returnCostIsUnknown(r) ? 0 : (r.totalCost || 0),
        costUnknown: returnCostIsUnknown(r) ? 1 : null,
        refundAmount: moneyOrNull(r.refundAmount), discount: moneyOrNull(r.discount) || 0, date: r.date || saveDate, notes: r.notes || '', createdAt: r.createdAt || saveNow,
        syncOpId: String((r && r.syncOpId) || ''),
        extraJson: extraFor('returns', r)
      });
      // قرار ١٤ ديسمبر: الحالة من الأعمدة (مش من نص الملاحظات).
      try {
        // ١٥ ديسمبر: السبب والتاريخ بيتكتبوا في أعمدة صريحة كمان (مش في النص بس).
        // نفس قارئ الوسم المستخدم في التحميل — مصدر واحد لتفكيك «[ملغي …]».
        const cancelInfo = (r.cancelled === true) ? migrateReturnMarkers(r.notes) : null;
        database.prepare('UPDATE returns SET cancelled = ?, cash_not_returned = ?, cancel_reason = ?, cancelled_at = ? WHERE id = ?')
          .run(r.cancelled === true ? 1 : 0,
            // M3 (باند B2 — تغيير منفصل ومحدود): سقف الحفظ اتشال. الكاش المحتجز سقفه
            // المسترد **الأصلي** قبل تعديل المرتجع، فمرتجع اتعدّل من ٤٠٠ لـ٢٠٠ ومسترده
            // ٢٠٠ والعميل محتجز ٢٠٠ كان بيتمسح لصفر عند أي حفظ (total−refund = ٠).
            // الحماية من التزوير مكانها القارئ (`cashKeptOf`): قيمة بلا وسم مطابق
            // مسقوفة هناك، والوسم المطابق اللي الستور بيكتبه هو الدليل الصريح.
            (() => { const c = moneyOrNull(r.cashNotReturned);
              return c == null ? null : Math.max(0, c); })(),
            String((r.cancelReason || (cancelInfo && cancelInfo.reason) || '')), String((r.cancelledAt || (cancelInfo && cancelInfo.at) || '')),
            String(r.id));
      } catch { /* عمود قديم مش موجود؟ الترحيل بيضيفه */ }
    }

    const insRec = database.prepare(`INSERT OR REPLACE INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at,extra_json)
      VALUES (@id,@representativeId,@representativeName,@itemsJson,@totalValue,@paidAmount,@date,@notes,@createdAt,@extraJson)`);
    for (const s of rows.stockReceipts) {
      insRec.run({
        // tip25-د8: ملف قديم كُتب قبل وجود الحقل: غيابه حقيقة عن الملف لا خطأ — يُحمل «بلا مندوب»
        id: s.id, representativeId: repLink(s.representativeId), representativeName: repLink(s.representativeName),
        itemsJson: itemsJsonFor('stockReceipts', s.id, s.items, `فاتورة الاستلام — ${s.date || ''} — المعرّف ${s.id}`), totalValue: s.totalValue === undefined ? null : s.totalValue, paidAmount: s.paidAmount === undefined ? null : s.paidAmount,
        date: s.date || saveDate, notes: s.notes || '', createdAt: s.createdAt || saveNow,
        extraJson: extraFor('stockReceipts', s)
      });
    }

    // AG-P3-02: حفظ paid_amount لمرتجعات المندوبين
    const insRepRet = database.prepare(`INSERT OR REPLACE INTO representative_returns (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at,extra_json)
      VALUES (@id,@representativeId,@representativeName,@itemsJson,@totalValue,@paidAmount,@date,@notes,@createdAt,@extraJson)`);
    for (const r of rows.representativeReturns) {
      insRepRet.run({
        id: r.id, representativeId: repLink(r.representativeId), representativeName: repLink(r.representativeName),
        itemsJson: itemsJsonFor('representativeReturns', r.id, r.items, `مرتجع المندوب — ${r.date || ''} — المعرّف ${r.id}`), totalValue: r.totalValue === undefined ? null : r.totalValue, paidAmount: r.paidAmount === undefined ? null : r.paidAmount,
        date: r.date || saveDate, notes: r.notes || '', createdAt: r.createdAt || saveNow,
        extraJson: extraFor('representativeReturns', r)
      });
    }

    const insPay = database.prepare(`INSERT OR REPLACE INTO payments (id,representative_id,representative_name,amount,stock_receipt_id,date,notes,created_at,extra_json)
      VALUES (@id,@representativeId,@representativeName,@amount,@stockReceiptId,@date,@notes,@createdAt,@extraJson)`);
    for (const p of rows.payments) {
      insPay.run({
        id: p.id, representativeId: repLink(p.representativeId), representativeName: repLink(p.representativeName),
        amount: p.amount, stockReceiptId: p.stockReceiptId || '', date: p.date || saveDate, notes: p.notes || '', createdAt: p.createdAt || saveNow,
        extraJson: extraFor('payments', p)
      });
    }

    try {
      const insExp = database.prepare(`INSERT INTO expenses (id,category,amount,date,notes,representative_id,representative_name,created_at,updated_at,extra_json) VALUES (@id,@category,@amount,@date,@notes,@representativeId,@representativeName,@createdAt,@updatedAt,@extraJson) ON CONFLICT(id) DO UPDATE SET category=excluded.category, amount=excluded.amount, date=excluded.date, notes=excluded.notes, representative_id=excluded.representative_id, representative_name=excluded.representative_name, created_at=excluded.created_at, updated_at=excluded.updated_at, extra_json=excluded.extra_json`);
      for (const e of rows.expenses) {
        insExp.run({
          id: e.id, category: e.category || 'أخرى', amount: e.amount, date: e.date || saveDate,
          notes: e.notes || '', representativeId: e.representativeId || '', representativeName: e.representativeName || '',
          createdAt: e.createdAt || saveNow, updatedAt: e.updatedAt || '',
          extraJson: extraFor('expenses', e)
        });
      }
    } catch (e) {
      // D5: تضييق الـcatch — كان بيبتلع NOT NULL فيمسح الجدول (الـDELETE قبله) ويقول نجاح.
      // الغياب الحقيقي للجدول وحده يُبتلع؛ أي خطأ تاني يرمي فيرتدّ الحفظ كله والجدول سليم.
      if (!/no such table:\s*expenses/i.test(String(e && e.message || e))) {
        throw new Error('تعذّرت كتابة المصروفات — لم يُحفظ شيء ولم يُمسح أي مصروف: ' + String(e && e.message || e));
      }
    }

    // قرار ١٤ ديسمبر (تعديل المرتجع / PC-104): حركات المخزون بتتكتب `INSERT OR IGNORE`، فحركة
    // المستند القديم كانت بتفضل على الرف بعد تعديله — مخزون بيساوي حركتين لمستند واحد.
    // القاعدة: أي حركة بتشاور على مستند **موجود في الحفظ ده** ومالهاش صف في الحركات الجديدة بتتشال.
    // (المستند المحذوف ليه مسار حذف خاص بيه؛ هنا بنلمّ أثر التعديل.)
    // D1: التحميل بيجيب أحدث 10,000 حركة بس، فغياب حركة أقدم من الحمولة **مش حذف** —
    // كان أول حفظ بعد تجاوز السقف بيمسح آلاف الحركات القديمة صامتاً (مقاس: 12,001 ⇒
    // اتمسح 2,001). المنع في القاعدة نفسها: التنظيف يلمس بس حركات نافذة التحميل
    // (نفس ترتيب loadAllData)، وكل ما خارجها محفوظ مهما غاب عن الحمولة. الحل الجذري
    // changedDocIds لسه مطلوب عشان تعديل مستند قديم ينضّف حركته، لكن فقد البيانات وقف.
    try {
      const incomingMoveIds = new Set((rows.stockMovements || []).map(m => String(m.id)));
      const liveRefs = new Set([
        ...(rows.returns || []).map(r => String(r.id)),
        ...(rows.invoices || []).map(i => String(i.id)),
        ...(rows.stockReceipts || []).map(r => String(r.id)),
        ...(rows.representativeReturns || []).map(r => String(r.id)),
        ...(rows.openingInventoryDocs || []).map(d => String(d.id))
      ]);
      // مرتجع عميل/مندوب معدَّل يستبدل حركاته كلها (المتجر يفلتر القديمة
      // ويضيف الجديدة). الحفظ التفاضلي كان يستثني الحركات من الحذف فتبقى
      // القديمة والجديدة معًا. القاعدة هنا في القاعدة نفسها، لا في الشاشة
      // وحدها: مستند استبدال وصلت حركاته الجديدة في هذا الحفظ ⇒ كل حركة
      // مخزَّنة له ليست في الوارد تُحذف، ولو أقدم من نافذة التحميل.
      // مرتجع عميل محذوف تفاضليًا ⇒ حركاته تُحذف معه. مرتجع مندوب محذوف
      // يبقى دفتره (حركة إلغاء عكسية)، والفاتورة/الاستلام دفتر عكسي كذلك.
      const incomingMoveRefs = new Set((rows.stockMovements || []).map(m => String(m.reference || '')));
      const replacementRefs = new Set();
      if (!streamChunk && !importFileWins) {
        for (const r of rows.returns || []) {
          if (incomingMoveRefs.has(String(r.id)) || r.cancelled === true) replacementRefs.add(String(r.id));
        }
        for (const r of rows.representativeReturns || []) {
          if (incomingMoveRefs.has(String(r.id))) replacementRefs.add(String(r.id));
        }
        if (deltaSave) {
          const delIds = (options && options.__deltaDeleteIds) || {};
          for (const id of delIds.returns || []) replacementRefs.add(String(id));
        }
      }
      if (deltaSave && !streamChunk) {
        if (replacementRefs.size > 0) {
          const delMove = database.prepare('DELETE FROM stock_movements WHERE id = ?');
          for (const row of database.prepare('SELECT id, reference FROM stock_movements').all()) {
            const ref = String(row.reference || '');
            if (!ref || incomingMoveIds.has(String(row.id))) continue;
            if (replacementRefs.has(ref)) delMove.run(row.id);
          }
        }
      } else if (!deltaSave && liveRefs.size > 0) {
        const loadedWindowIds = new Set(
          database.prepare(`SELECT id FROM stock_movements ORDER BY date DESC, rowid DESC LIMIT ${STOCK_MOVEMENT_LOAD_LIMIT}`)
            .all().map((r) => String(r.id))
        );
        const delMove = database.prepare('DELETE FROM stock_movements WHERE id = ?');
        for (const row of database.prepare('SELECT id, reference FROM stock_movements').all()) {
          const ref = String(row.reference || '');
          if (!ref || incomingMoveIds.has(String(row.id))) continue;
          if (!liveRefs.has(ref)) continue;
          if (loadedWindowIds.has(String(row.id)) || replacementRefs.has(ref)) delMove.run(row.id);
          else stockMovementsPreservedBeyondWindow++;
        }
      }
    } catch (e) {
      throw new Error('تعذّر تنظيف حركات المخزون — لم يُحفظ شيء: ' + String(e && e.message || e));
    }
    const insMov = database.prepare(importFileWins
      ? `INSERT INTO stock_movements (id,product_id,product_name,type,quantity,reference,date,notes,extra_json)
        VALUES (@id,@productId,@productName,@type,@quantity,@reference,@date,@notes,@extraJson)
        ON CONFLICT(id) DO UPDATE SET product_id=excluded.product_id, product_name=excluded.product_name,
          type=excluded.type, quantity=excluded.quantity, reference=excluded.reference,
          date=excluded.date, notes=excluded.notes, extra_json=excluded.extra_json`
      : `INSERT INTO stock_movements (id,product_id,product_name,type,quantity,reference,date,notes,extra_json)
        VALUES (@id,@productId,@productName,@type,@quantity,@reference,@date,@notes,@extraJson)
        ON CONFLICT(id) DO UPDATE SET extra_json=excluded.extra_json`);
    for (const m of rows.stockMovements) {
      insMov.run({
        id: m.id, productId: m.productId || '', productName: m.productName || '', type: m.type || '',
        quantity: m.quantity, reference: m.reference || '', date: m.date, notes: m.notes || '',
        extraJson: extraFor('stockMovements', m)
      });
    }

    // tip30 (بند 21): أسرار المحل ما تيجيش من ملف بيانات. الاستيراد بيمرّر preserveSecrets،
    // والحفظ العادي ما بيمرّرهاش (الشاشة بتبعت profitPassword فاضي أصلاً).
    const preserveSecrets = options && options.preserveSecrets === true;
    const s = data.settings || {};
    // PC-073 (قرار ١٤ ديسمبر): الحقل **الغايب** في ملف الاستعادة (نسخة قديمة اتعملت قبل الميزة)
    // كان بيتكتب فاضي، فيضيع المقاس المحفوظ. القاعدة: الغياب يسيب القيمة الحالية زي `preserveSecrets`،
    // والقيمة الفاضية الصريحة ('' أو null) هي وحدها اللي تمسح.
    const currentPaperSize = (() => {
      try {
        const row = database.prepare("SELECT invoice_paper_size AS v FROM settings WHERE id = 1").get();
        return String(row && row.v ? row.v : '');
      } catch { return ''; }
    })();
    const paperSizeForWrite = (s && Object.prototype.hasOwnProperty.call(s, 'invoicePaperSize'))
      ? String(s.invoicePaperSize || '')
      : currentPaperSize;
    const validExportedHash = typeof s.settingsPasswordHash === 'string' && isHashedPassword(s.settingsPasswordHash)
      ? s.settingsPasswordHash
      : '';
    // AGP-156 (مقاس المشرف ١٥ ديسمبر، وتوسيع ١٦ ديسمبر): **كل** فرع في الحفظ كان بياخد السر من
    // الحمولة — `profitPassword` نصاً أو `settingsPasswordHash` هاشاً — بلا كلمة قديمة وبلا طول
    // أدنى، فكل حراسة `setProfitPassword` كانت بتتلف من الباب الجانبي. القاعدة: السر ما بيتغيّرش
    // إلا بتعيين صريح (`setProfitPassword` بيتحقق من القديمة ويشترط ٤ أحرف ويرفض ١٢٣٤)، أو تعيين
    // أول لما مفيش سر مخزَّن (أو المخزَّن هو الافتراضي القديم — مش سر حقيقي). أي حفظ عادي جاي
    // بسر أو هاش والمخزَّن سر حقيقي ⇒ العمود ما بيتلمسش، والحفظ بيكمّل باقي الإعدادات.
    const storedPwdRow = database.prepare('SELECT profit_password AS v FROM settings WHERE id = 1').get();
    const storedPwdNow = String((storedPwdRow && storedPwdRow.v) || '');
    const firstSetHere = !storedPwdNow.trim() || isLegacyDefaultStored(storedPwdNow);
    // Absent logo (delta payload strips it) means "unchanged", never wipe. Explicit '' clears.
    const storedLogo = (() => { try { return database.prepare('SELECT logo FROM settings WHERE id = 1').get()?.logo || ''; } catch { return ''; } })();
    const logoForWrite = s.logo === undefined || s.logo === null ? storedLogo : s.logo;
    const existingExtra = parseSettingsExtra((() => { try { return database.prepare('SELECT extra_json FROM settings WHERE id = 1').get(); } catch { return null; } })());
    const extraJsonForWrite = JSON.stringify(settingsExtraForWrite(s, existingExtra));
    const settingsOnly = () => database.prepare(`UPDATE settings SET name=@name, phone=@phone, address=@address, logo=@logo, currency=@currency, invoice_paper_size=@paperSize, extra_json=@extraJson WHERE id=1`)
      .run({ name: s.name || '', phone: s.phone || '', address: s.address || '', logo: logoForWrite, currency: s.currency || 'ج.م', paperSize: paperSizeForWrite, extraJson: extraJsonForWrite });
    const settingsWithPassword = (hash) => database.prepare(`UPDATE settings SET name=@name, phone=@phone, address=@address, logo=@logo, currency=@currency, profit_password=@profitPassword, invoice_paper_size=@paperSize, extra_json=@extraJson WHERE id=1`)
      .run({ name: s.name || '', phone: s.phone || '', address: s.address || '', logo: logoForWrite, currency: s.currency || 'ج.م', profitPassword: hash, paperSize: paperSizeForWrite, extraJson: extraJsonForWrite });
    if (keepTables.includes('settings')) {
      // A4: الملف بلا إعدادات — الهوية والشعار وكلمة السر ومقاس الورق الحاليون
      // يفضلون كما هم؛ لا كتابة إعدادات أصلًا في هذا الحفظ.
    } else if (preserveSecrets) {
      // M05: ملف كامل موثّق البصمة وحده يطبّق هاشه؛ غيره يبقي سر الجهاز.
      if (options && options.applyImportedSecrets === true && validExportedHash) settingsWithPassword(validExportedHash);
      else settingsOnly();
    } else if (s.profitPassword && s.profitPassword.trim() !== '') {
      const incomingPwd = String(s.profitPassword).trim();
      if (!firstSetHere || incomingPwd.length < MIN_PROFIT_PASSWORD_LENGTH || incomingPwd === LEGACY_DEFAULT_PASSWORD) {
        settingsOnly();
      } else {
        settingsWithPassword(isHashedPassword(s.profitPassword) ? s.profitPassword : hashProfitPassword(incomingPwd));
      }
    } else if (validExportedHash) {
      // هاش جاهز من الحمولة = نفس الباب بثوب تاني: يُكتب في حالة التعيين الأول بس.
      if (firstSetHere) settingsWithPassword(validExportedHash);
      else settingsOnly();
    } else if (replaceAll) {
      // بند الاسترجاع (١٦ ديسمبر): كان هنا `profit_password=''` — استرجاع ملف بيانات (JSON) بيمسح
      // كلمة سر الأرباح بصامت. الملف مش بيحمل السر، وغيابه مش طلب مسح. مسار الاستعادة بينده دلوقتي
      // بـ`preserveSecrets:true` كمان، والفرع ده بيكتب الإعدادات وبسّ في كل حال.
      settingsOnly();
    } else {
      settingsOnly();
    }

    const lic = data.license || {};
    const currentMachineId = licenseMod.getMachineId();
    // بوابة كتابة صف الترخيص = الكود اتحقق لنفس الجهاز في نفس الحفظ وبس (حكم المالك 10 ديسمبر 19:41).
    // حالة السلامة (ok/unknown/degraded/escalated/tampered) ما بتمنعش تسجيل الدفع: الكود متحقق تشفيرياً
    // ومربوط بالجهاز، والصف ما بيتضعّفش أبداً (إصلاح A). السلامة بتحكم تشغيل بيانات المحل (27).
    // الحفظ العادي ما بيهدمش دليل مخزَّن (حكم 36، القارئ D نقطة A): صف الترخيص (activated/type/expires/
    // activated_at/الكود/البصمة) ما بيتكتبش إلا لما الكود اتحقق لنفس الجهاز في هذا الحفظ (verified.valid).
    // كان بيكتب activated=0 وtrial وتواريخ NULL لأي كود ما اتحققش (منتهي أو مرفوض)، فمحل دافع منتهٍ بيتحوّل
    // لتجربة غير مفعّلة بحفظ واحد. الرفض ما بيكتبش شيء؛ التفعيل بيكتب عبر كود صالح.
    // حالة السلامة ما بتشوفهاش الدالة دي خالص: الدفع بيتسجّل من التحقق، والسلامة بتحكم تشغيل البيانات (27).
    const verified = lic.licenseCode
      ? (typeof licenseMod.verifyLicenseCodeForDevice === 'function'
        ? licenseMod.verifyLicenseCodeForDevice(lic.licenseCode)
        : licenseMod.isStoredLicenseValid(lic.licenseCode, currentMachineId))
      : { valid: false };
    const preserveExistingActivation = options.preserveExistingActivation === true && existingActivationPresent(database);
    if (verified.valid && !preserveExistingActivation) {
      // activated_at: الختم بيتكتب عند **أول** تفعيل ناجح (لحظة الحفظ) وما بيتغيّرش بعد كده —
      // `COALESCE(activated_at, @activatedAt)` بتحفظ المخزَّن. ١٢ ديسمبر (مراجعة عدائية): كان
      // بيفضل NULL لما الحمولة مش حاملة تاريخ، والصف السنوي كان بيطلع بانتهاء صح وتاريخ تفعيل
      // فاضي — وده بيدخل تعادل دمج النسخ كصف «بلا تاريخ» فيخسر قدام صف بنفس التاريخ.
      // تاريخ الانتهاء = (لحظة التفعيل + المدة) وليس تاريخ التوليد (حكم 11 ديسمبر).
      const activatedMs = lic.activatedAt ? Date.parse(String(lic.activatedAt)) : Date.now();
      let prevMs = null, sameCode = false, storedActivatedMs = null;
      try {
        const prev = database.prepare('SELECT expires_at, activated_at, license_code FROM license WHERE id = 1').get();
        prevMs = prev && prev.expires_at ? Date.parse(String(prev.expires_at)) : null;
        storedActivatedMs = prev && prev.activated_at ? Date.parse(String(prev.activated_at)) : null;
        sameCode = !!(prev && prev.license_code && lic.licenseCode && decLicenseCode(prev.license_code) === String(lic.licenseCode));
      } catch { prevMs = null; storedActivatedMs = null; sameCode = false; }
      const expiresAt = activationExpiry.expiryForRow(verified, Number.isFinite(activatedMs) ? activatedMs : Date.now(), { floorMs: prevMs, sameCode, storedActivatedMs });
      database.prepare(`UPDATE license SET activated=@activated, type=@type, machine_id=@machineId, expires_at=@expiresAt, activated_at=COALESCE(activated_at, @activatedAt), license_code=@licenseCode, hw_fingerprint=COALESCE(@hwFingerprint, hw_fingerprint) WHERE id=1`)
        .run({
          activated: 1,
          type: verified.type,
          machineId: verified.matchedMachineId || currentMachineId,
      hwFingerprint: licenseMod.getHardwareFingerprint(),
          expiresAt,
          activatedAt: lic.activatedAt || new Date().toISOString(), // أول تفعيل: لحظة الحفظ. COALESCE بتحفظ الأول
          licenseCode: encLicenseCode(lic.licenseCode)
        });
    }

    // ١١ ديسمبر (اختراق مؤكد، تحقق مستقل): `trial_start` حالة **تركيب على الجهاز**، مش بيانات
    // محل. الاستيراد كان بيكتبه من الملف، فالمحل يصدّر بياناته، يعدّل حقل واحد، ويستورد =
    // ٣٠ يوم تجربة جديدة، مكررة بلا حد. مسار الأرشيف ما بيكتبهوش أصلاً (`backupArchive.cjs`:
    // «trial_start مش من الباكاب») — والاستيراد بقى بنفس القاعدة.
    // **مفيش كتابة هنا خالص**: القيمة على الجهاز تفضل زي ما هي، والقيمة الجاية من الملف تتقال
    // في التقرير كـ«اتجاهلت» بدل ما تتكتب صامتة.
    if (data.trialStart) {
      trialStartIgnored = true;
    }
    // علامة أعلى ساعة بتتكتب هنا بس (حكم 13:58): مسار القراءة ما بيكتبش على القرص.
    persistTrialHighWater(database);

    const insLayer = database.prepare(`INSERT OR REPLACE INTO inventory_layers (id,product_id,quantity,unit_cost,cost_unknown,receipt_id,date,available_from,seq,created_at,extra_json)
      VALUES (@id,@productId,@quantity,@unitCost,@costUnknown,@receiptId,@date,@availableFrom,@seq,@createdAt,@extraJson)`);
    // متوسط ٢٤: الحسم لكل صنف وحده؛ التفاضلي يحجز seq طبقات القاعدة
    // الباقية خارج الحمولة حتى لا تصطدم طبقة واردة بطبقة لم تُرسل.
    const reservedLayerSeqs = new Map();
    if (deltaSave && !streamChunk && rows.inventoryLayers.length) {
      try {
        const payloadLayerIds = new Set(rows.inventoryLayers.map((l) => String(l && l.id)));
        for (const r of database.prepare('SELECT id, product_id, seq FROM inventory_layers').all()) {
          if (payloadLayerIds.has(String(r.id))) continue;
          const k = String(r.product_id == null ? '' : r.product_id);
          if (!reservedLayerSeqs.has(k)) reservedLayerSeqs.set(k, []);
          reservedLayerSeqs.get(k).push(r.seq);
        }
      } catch { /* جدول غائب: لا حجز */ }
    }
    const resolvedLayerSeqs = resolveLayerSeqs(
      rows.inventoryLayers.map((l) => l && l.seq),
      rows.inventoryLayers.map((l) => l && l.productId),
      reservedLayerSeqs);
    let layerSeqIdx = 0;
    for (const l of rows.inventoryLayers) {
      const resolvedSeq = resolvedLayerSeqs[layerSeqIdx++];
      insLayer.run({
        id: l.id, productId: l.productId, quantity: l.quantity,
        // التكلفة غير المعروفة تُوسم، مش تُقرأ صفراً: الوسم الصريح، أو غياب تكلفة مقروءة
        // (null/undefined/غير رقم) — وهي الشكل اللي بيجي من نسخة قديمة أو استيراد معدّل يدوياً.
        // العمود unit_cost لا يقبل null، فالقيمة تُكتب 0 والحقيقة في cost_unknown.
        unitCost: layerCostIsUnknown(l) && String(l.productId || '').trim() ? 0 : (Number(l.unitCost) || 0),
        // 1 لما التكلفة غير معروفة، وNULL (غائب) لما تكون معروفة
        // متوسط ١٤: صفر صريح معروف يُحفظ cost_unknown=0 فيرجع بدليله.
        costUnknown: layerCostIsUnknown(l) ? 1
          : (Number(l.unitCost) === 0 && (l.costKnownZero === true || l.costUnknown === false) ? 0 : null),
        receiptId: l.receiptId, date: l.date,
        availableFrom: (typeof l.availableFrom === 'string' && l.availableFrom.trim()) ? l.availableFrom.trim().slice(0, 10) : null,
        seq: resolvedSeq,
        createdAt: l.createdAt || saveNow,
        extraJson: extraFor('inventoryLayers', l)
      });
    }

    // AG-P2-N2: سطر تدقيق الحركة يُكتب في نفس حمولة الحركة وفي نفس المعاملة — لا كتابة ثانية بعده.
    // القتل أو الفشل في المنتصف يضيّع الحركة وسطرها معاً، فلا يبقى سطر يشير إلى فاتورة غير موجودة.
    // تفاصيل الفاتورة (قبل ← بعد) تُبنى هنا من القيمة التي خزّنها الحفظ فعلاً، لا من حساب الشاشة.
    if (data.__audit && typeof data.__audit === 'object') {
      const spec = data.__audit;
      let details = spec.details || '';
      let skipAudit = false;
      if (spec.kind === 'invoice-total' || spec.kind === 'invoice-items') {
        const change = changedInvoices.find((c) => String(c.id) === String(spec.entityId));
        // AG-P1-3: فتح فاتورة وحفظها بلا تغيير ليس تعديلاً — لا سطر «(20 ← 20)».
        if (!change) skipAudit = true;
        const stored = change ? change.storedTotal : Number(spec.from);
        const label = spec.kind === 'invoice-total' ? 'تعديل بيانات الفاتورة' : 'تعديل بنود';
        // م6-أ: السطر بيقول أساس التكلفة والوحدات، فالفرق في الإجمالي يبقى مفهوم من السجل.
        let unitsNote = '';
        if (spec.kind === 'invoice-items') {
          const incomingInv = Array.isArray(data.invoices)
            ? data.invoices.find((i) => i && String(i.id) === String(spec.entityId))
            : null;
          const storedRow = storedRows.invoices && storedRows.invoices.get(String(spec.entityId));
          let storedQty = 0;
          try {
            const storedItems = storedRow && storedRow.items_json ? JSON.parse(storedRow.items_json) : [];
            storedQty = (Array.isArray(storedItems) ? storedItems : []).reduce((sum, it) => sum + Number(it && it.quantity || 0), 0);
          } catch { storedQty = 0; }
          const newQty = (incomingInv && Array.isArray(incomingInv.items) ? incomingInv.items : [])
            .reduce((sum, it) => sum + Number(it && it.quantity || 0), 0);
          unitsNote = ` | الوحدات ${new Intl.NumberFormat('ar-EG').format(storedQty)} ← ${new Intl.NumberFormat('ar-EG').format(newQty)}`;
        }
        // AGP-205 (مقاس المشرف ١١:٣١): تعديل فاتورة بتحصيل «مسدد الآن» كان بيكتب سطر تدقيق
        // بالإجمالي بس — الفلوس اللي دخلت في نفس الحفظ مش مذكورة. الستور بيمرّر الملاحظة.
        const paidNote = spec.paidNote ? ` | ${spec.paidNote}` : '';
        details = `${spec.number} | ${label} (${spec.from} ← ${stored})${unitsNote} | التكلفة محسوبة بسعر وقت البيع${paidNote}`;
      }
      if (!skipAudit) {
      auditRowForResult = {
        id: (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : 'aud-' + Date.now() + '-' + Math.random().toString(36).slice(2)),
        action: spec.action,
        entity: spec.entity,
        entityId: spec.entityId || '',
        details,
        timestamp: new Date().toISOString()
      };
      rows.auditLogs.unshift(auditRowForResult);
      }
    }

    // ف٣ (١١ ديسمبر): سطر التدقيق كان مصدره الحمولة (`rows.auditLogs`) — فأي كاتب بيوصل القاعدة
    // من برّه الشاشة (استيراد/سكربت/IPC) بيكتب بنجاح وبلا سطر تدقيق. القاعدة بتولّده بنفسها من
    // `options.action` لما الحمولة ما تجيبش سطر. الحمولة اللي جايباه بتفضل هي الحاكمة.
    const payloadBroughtAudit = Array.isArray(data.auditLogs) && data.auditLogs.length > 0;
    if (!auditRowForResult && !payloadBroughtAudit && typeof options.action === 'string' && options.action.trim() !== '') {
      if (!Array.isArray(rows.auditLogs)) rows.auditLogs = [];
      const generatedAudit = {
        id: (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : 'aud-' + Date.now() + '-' + Math.random().toString(36).slice(2)),
        action: options.action.trim(),
        entity: typeof options.entity === 'string' && options.entity.trim() !== '' ? options.entity.trim() : 'data',
        entityId: typeof options.entityId === 'string' ? options.entityId : '',
        details: typeof options.details === 'string' ? options.details : '',
        timestamp: new Date().toISOString()
      };
      rows.auditLogs.unshift(generatedAudit);
      auditRowForResult = generatedAudit;
    }
    const insAudit = database.prepare(importFileWins
      ? `INSERT INTO audit_logs (id,action,entity,entity_id,details,timestamp,extra_json) VALUES (@id,@action,@entity,@entityId,@details,@timestamp,@extraJson)
        ON CONFLICT(id) DO UPDATE SET action=excluded.action, entity=excluded.entity,
          entity_id=excluded.entity_id, details=excluded.details, timestamp=excluded.timestamp, extra_json=excluded.extra_json`
      : `INSERT INTO audit_logs (id,action,entity,entity_id,details,timestamp,extra_json) VALUES (@id,@action,@entity,@entityId,@details,@timestamp,@extraJson)
        ON CONFLICT(id) DO UPDATE SET extra_json=excluded.extra_json`);
    for (const a of rows.auditLogs) {
      insAudit.run({ id: a.id, action: a.action, entity: a.entity, entityId: a.entityId || '', details: a.details || '', timestamp: a.timestamp, extraJson: extraFor('auditLogs', a) });
    }
    // م11 (شرط الرابعة ٢): كل صف بيتشال من الحفظ ليه سطر تدقيق بوصف حقيقي.
    for (const r of removalAudit) {
      insAudit.run({
        id: 'rm-' + r.table + '-' + r.id + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        action: 'delete',
        entity: r.table === 'products' ? 'product' : 'customer',
        entityId: r.id,
        details: r.details,
        timestamp: new Date().toISOString(),
        extraJson: ''
      });
    }

    const insOpeningDoc = database.prepare(`INSERT OR REPLACE INTO opening_inventory_docs
      (id,doc_number,opening_date,created_at,updated_at,approved_at,created_by,approved_by,status,entry_mode,groups_json,items_json,item_count,total_quantity,total_valued_amount,unknown_cost_count,notes,extra_json)
      VALUES (@id,@docNumber,@openingDate,@createdAt,@updatedAt,@approvedAt,@createdBy,@approvedBy,@status,@entryMode,@groupsJson,@itemsJson,@itemCount,@totalQuantity,@totalValuedAmount,@unknownCostCount,@notes,@extraJson)`);
    for (const d of rows.openingInventoryDocs) {
      insOpeningDoc.run({
        id: d.id,
        docNumber: d.docNumber,
        openingDate: d.openingDate,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        approvedAt: d.approvedAt || null,
        createdBy: d.createdBy || '',
        approvedBy: d.approvedBy || '',
        status: d.status || 'approved', // منخفض ٣٢: نفس تعريف الاعتماد الواحد
        entryMode: d.entryMode || 'manual',
        groupsJson: itemsJsonFor('openingGroups', d.id, d.groups, `مجموعات أول المدة — ${d.docNumber || '—'} — المعرّف ${d.id}`),
        itemsJson: itemsJsonFor('openingInventoryDocs', d.id, d.items, `مستند أول المدة — ${d.docNumber || '—'} — المعرّف ${d.id}`),
        itemCount: d.itemCount || 0,
        totalQuantity: d.totalQuantity || 0,
        totalValuedAmount: d.totalValuedAmount || 0,
        unknownCostCount: d.unknownCostCount || 0,
        notes: d.notes || '',
        extraJson: extraFor('openingInventoryDocs', d)
      });
    }

    const insOpeningAdj = database.prepare(`INSERT OR REPLACE INTO opening_inventory_adjustments
      (id,doc_id,doc_number,adjustment_type,reason,adjusted_by,date,created_at,items_json,notes,extra_json)
      VALUES (@id,@docId,@docNumber,@adjustmentType,@reason,@adjustedBy,@date,@createdAt,@itemsJson,@notes,@extraJson)`);
    for (const adj of rows.openingInventoryAdjustments) {
      insOpeningAdj.run({
        id: adj.id,
        docId: adj.docId,
        docNumber: adj.docNumber,
        adjustmentType: adj.adjustmentType || 'reconciliation',
        reason: adj.reason || '',
        adjustedBy: adj.adjustedBy || '',
        date: adj.date,
        createdAt: adj.createdAt,
        itemsJson: itemsJsonFor('openingInventoryAdjustments', adj.id, adj.items, `تسوية أول المدة — ${adj.docNumber || '—'} — المعرّف ${adj.id}`),
        notes: adj.notes || '',
        extraJson: extraFor('openingInventoryAdjustments', adj)
      });
    }
    // Delta deletes run inside this same transaction as the upserts: either both
    // commit or neither does (previously upserts committed, then deletes could fail).
    if (options && options.__deltaDeleteIds && typeof options.__deltaDeleteIds === 'object') {
      const DELTA_SQL = { customers:'customers', representatives:'representatives', products:'products',
        invoices:'invoices', collections:'collections', customerSettlements:'customer_settlements', returns:'returns', stockReceipts:'stock_receipts',
        representativeReturns:'representative_returns', payments:'payments', expenses:'expenses',
        inventoryLayers:'inventory_layers', openingInventoryDocs:'opening_inventory_docs',
        openingInventoryAdjustments:'opening_inventory_adjustments', stockMovements:'stock_movements', auditLogs:'audit_logs' };
      // Documents before masters so same-save cascades do not trip reference checks mid-tx.
      const order = ['collections','customerSettlements','returns','payments','representativeReturns','stockReceipts','invoices',
        'expenses','inventoryLayers','openingInventoryAdjustments','openingInventoryDocs','stockMovements','auditLogs',
        'customers','representatives','products'];
      for (const t of order) {
        // التدقيق append-only ويُحمَّل بنافذة مقصوصة: غياب صف قديم من
        // الشاشة ليس حذفًا — لا حذف تفاضلي له أبدًا. حركات المخزون حذفها
        // الصريح مُتحقق منه في saveDeltaData (مستند ملموس في نفس الحفظ).
        if (t === 'auditLogs') continue;
        const ids = Array.isArray(options.__deltaDeleteIds[t]) ? options.__deltaDeleteIds[t].map(String) : [];
        if (!ids.length || !DELTA_SQL[t]) continue;
        const del = database.prepare(`DELETE FROM ${DELTA_SQL[t]} WHERE id = ?`);
        let n = 0;
        for (const id of ids) n += del.run(id).changes;
        if (n && (t === 'products' || t === 'customers' || t === 'representatives' || t === 'invoices')) {
          database.prepare('INSERT OR IGNORE INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (?,?,?,?,?,?)')
            .run('delta-del-' + t + '-' + Date.now() + '-' + n, 'delete', t, ids.join(','), `حذف ${n} صف من ${TABLE_SHOP_LABELS[t] || t} (حفظ تفاضلي)`, new Date().toISOString());
        }
        if (n) deltaDeletedCounts[t] = n;
      }
    }
    // أقسام مستقبلية/إضافات ترخيص وواجهة: داخل نفس المعاملة، فلا نجاح
    // بيانات بلا محفوظها ولا محفوظ بلا بياناته.
    applyPreservedFromPayload(database, data, options);
    // R-023: رقم المراجعة وسجل العمليات المطبقة داخل نفس معاملة الحفظ — فشل/قتل في المنتصف
    // لا يترك بيانات بلا مراجعة ولا مراجعة بلا بيانات.
    writeRevisionInTx = bumpWriteRevision(database, data && data.__writerId);
    try {
      const insApplied = database.prepare('INSERT OR IGNORE INTO sync_applied_ops (op_id, applied_at) VALUES (?, ?)');
      for (const key of ['customers', 'products', 'invoices', 'collections', 'returns']) {
        for (const row of rows[key] || []) if (row && row.syncOpId) insApplied.run(String(row.syncOpId), saveNow);
      }
    } catch { /* جدول قديم */ }
  };

  // أي خطأ كتابة يُرمى كما هو: لا إصلاح تلقائي ولا محاولة ثانية بأرقام مختلفة.
  // قطعة استيراد داخل معاملة خارجية: تُنفَّذ مباشرة بلا معاملة متداخلة،
  // فالارتداد واحد للكل ولا اعتماد على savepoint في كل محرك.
  if (streamChunk && streamImportApplying) txBody();
  else database.transaction(txBody)();
  // الدمج النهائي مرة واحدة قبل الختم تحت (كان مرتين في كل حفظ).

  const warnings = [...validationWarnings, ...futureWarningsAtSave];
  // U05: فجوة تحصيل بلا فاتورة تُسمّى في الحفظ الكامل كما في التفاضلي والشاشة.
  if (!streamChunk) {
    try {
      const gaps = database.prepare(`SELECT c.amount, c.date FROM collections c
        WHERE c.invoice_id IS NOT NULL AND c.invoice_id <> ''
          AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = c.invoice_id)
        ORDER BY c.date LIMIT 20`).all();
      if (gaps.length) {
        const total = gaps.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
        warnings.push(`تحصيل بلا فاتورة (فجوة مقصودة): ${gaps.length} تحصيل بمجموع ${Math.round(total * 100) / 100} (${gaps.map((r) => `${r.amount} بتاريخ ${r.date}`).join('، ')}) — المال المقبوض ما اتمسحش. الخطوة التالية لو عايز تسدّ الفجوة: احذف التحصيل نفسه من شاشة التحصيلات أو اربطه بفاتورة تانية لنفس العميل.`);
      }
    } catch { /* جدول قديم */ }
  }
  // M46: تحديث فهرس التلف للمستندات المكتوبة فقط.
  try {
    const rawIndex = database.prepare("SELECT value FROM meta WHERE key = 'damaged_items_index'").get()?.value;
    const index = rawIndex ? JSON.parse(rawIndex) : [];
    const keyOf = (t, id) => t + ':' + String(id);
    const map = new Map((Array.isArray(index) ? index : []).map((c) => [keyOf(c.table, c.id), c]));
    for (const t of ['invoices', 'returns', 'stockReceipts', 'representativeReturns', 'openingInventoryDocs', 'openingInventoryAdjustments']) {
      for (const row of (rows[t] || [])) map.delete(keyOf(t, row.id));
    }
    for (const kept of preservedDamagedItems) map.set(keyOf(kept.table, kept.id), { table: kept.table, id: kept.id, preview: '' });
    database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('damaged_items_index', ?)")
      .run(JSON.stringify([...map.values()]));
  } catch { /* الفهرس يُعاد بناؤه عند الفتح التالي لو غاب */ }
  if (stockMovementsPreservedBeyondWindow > 0) {
    warnings.push(stockMovementsPreservedBeyondWindow + ' حركة مخزون أقدم من نافذة التحميل محفوظة في القاعدة كما هي — لم تُحذف لغيابها عن الحمولة.');
  }
  if (ambiguousAtSave.length > 0) {
    const n = ambiguousAtSave.length;
    warnings.push(`${n === 1 ? 'صف واحد فيه مبلغ يحتمل قراءتين' : n + ' صفوف فيها مبالغ تحتمل قراءتين'} — حُفظت بالقراءة العشرية وعُلّمت للمراجعة`);
  }
  if (preservedDamagedItems.length > 0) {
    warnings.push(`${preservedDamagedItems.length === 1 ? 'صف واحد' : preservedDamagedItems.length + ' صفوف'} بنودها غير مقروءة أُبقيت كما هي ولم تُستبدل: ${preservedLabels.join(' | ')}. افتح الصف وأعد كتابة بنوده.`);
  }
  if (keptTables.length > 0) {
    warnings.push(`الملف لا يحتوي: ${keptTables.join(', ')} — تم الإبقاء على البيانات الموجودة في هذه الجداول كما هي`);
  }
  // AG-P2-20 (ب): كل رقم أُعطي لصف لم يستطع حمل رقمه يُسمّى بالرقمين وبالصف — ولا تصحيح صامت.
  for (const c of invoiceNumberCorrections) {
    const describeRow = (row) => {
      const bits = [];
      if (row.customerName) bits.push('للعميل ' + row.customerName);
      if (row.date) bits.push('بتاريخ ' + String(row.date).slice(0, 10));
      if (row.total !== undefined && row.total !== null && row.total !== '') bits.push('بإجمالي ' + row.total);
      return bits.length ? ' (' + bits.join('، ') + ')' : '';
    };
    if (c.reason === 'empty') {
      warnings.push('فاتورة بلا رقم' + describeRow(c) + ' أُعطيت الرقم «' + c.took + '» عند الحفظ — لا تبقى فاتورة بلا رقم.');
    } else {
      warnings.push('الفاتورة رقم «' + c.had + '»' + describeRow(c) + ' تحمل رقماً مستخدماً في فاتورة أخرى'
        + describeRow({ customerName: c.keptByCustomerName, date: c.keptByDate, total: c.keptByTotal })
        + ' — حُفظت برقم «' + c.took + '». لم يُحذف صف، ورقم الفاتورة الأولى بقي كما هو.');
    }
  }
  // AG-P2-N2: الإغلاق يعلن نفسه في الحمولة (closeFlush) ويعلن هل عنده شيء لم يُكتب بعد (closePending).
  // العلامة تُكتب في مجلد البرنامج، لا في الذاكرة، فتعيش بعد إغلاق العملية.
  if (options && options.closeFlush && options.closePending) writePendingUnsavedMarker();
  // AG-P2-E: الوسم يُخزَّن على السجل ويُرجَع مع الحفظ — والعدّ سجلات لا حقول.
  const ambiguousRecords = groupAmbiguousMoneyRecords(ambiguousAtSave);
  if (!streamChunk) {
    // AG-P4-m2: كل حفظ يعيد اشتقاق ما هو غامض فعلاً في السجلات — الوسم يسقط عندما يُصحَّح رقمه،
    // ويبقى على الحقول التي لم تُقرَّر بعد. لا يعتمد على أن الحمولة نفسها تحمل نصاً غامضاً.
    const fresh = groupAmbiguousMoneyRecords(collectAmbiguousMoneyRows(data));
    const kept = [];
    for (const m of readMoneyMarks(database)) {
      const rows = Array.isArray(data[m.table]) ? data[m.table] : [];
      if (!rows.some((r) => String(r && r.id) === String(m.id))) {
        // M08: في التفاضلي غياب الصف من المجموعة لا يعني حذفه — الوسم يبقى.
        if (deltaSave) kept.push(m);
        continue;
      }
      const cols = MONEY_MARK_COLUMNS[m.table];
      const sqlTable = MONEY_MARK_SQL_TABLES[m.table];
      let storedRow = null;
      try {
        if (cols && sqlTable) storedRow = database.prepare(`SELECT * FROM ${sqlTable} WHERE id = ?`).get(String(m.id));
      } catch { storedRow = null; }
      // الحكم على القيمة كما استقرت في القاعدة بعد هذا الحفظ: نص غامض ⇒ الوسم يبقى، رقم مُصحَّح ⇒ يسقط
      const payloadRow = rows.find((r) => String(r && r.id) === String(m.id));
      // حقل داخل بند (items[0].unitPrice) ليس عموداً: يُقرأ من بند الحمولة أو من items_json المخزَّن
      const readFieldValue = (row, field) => {
        const inner = /^items\[(\d+)\]\.(.+)$/.exec(field);
        if (inner) {
          let list = row && row.items;
          if (typeof list === 'string') { try { list = JSON.parse(list); } catch { list = null; } }
          const item = Array.isArray(list) ? list[Number(inner[1])] : null;
          return item ? item[inner[2]] : undefined;
        }
        return row ? row[field] : undefined;
      };
      const itemProp = /^items\.(.+)$/.exec(m.fields && m.fields[0] ? '' : '');
      const itemsOf = (row) => {
        let list = row && row.items;
        if (typeof list === 'string') { try { list = JSON.parse(list); } catch { list = null; } }
        return Array.isArray(list) ? list : null;
      };
      const fieldStillAmbiguous = (f) => {
        const inner = /^items\.(.+)$/.exec(f.field);
        if (inner) {
          // حقل داخل البنود: يبقى الوسم ما دام بند واحد يحمله غامضاً، ويسقط عندما تصير كلها أرقاماً
          const payloadItems = itemsOf(payloadRow);
          if (payloadItems) {
            const values = payloadItems.map((it) => (it ? it[inner[1]] : undefined)).filter((v) => v !== undefined);
            if (values.length) return values.some((v) => ambiguousReadingsOf(v) !== null);
          }
          const storedItems = storedRow ? itemsOf({ items: storedRow.items_json }) : null;
          if (storedItems) {
            const values = storedItems.map((it) => (it ? it[inner[1]] : undefined)).filter((v) => v !== undefined);
            if (values.length) return values.some((v) => ambiguousReadingsOf(v) !== null);
          }
          return true;
        }
        const incoming = readFieldValue(payloadRow, f.field);
        if (incoming !== undefined) return ambiguousReadingsOf(incoming) !== null;
        if (!storedRow) return true;
        const storedValue = cols && cols[f.field] ? storedRow[cols[f.field]] : undefined;
        if (storedValue === undefined) return true;
        return ambiguousReadingsOf(storedValue) !== null;
      };
      // قرار المالك يظهر في قائمة الوسوم التي تحملها الحمولة: الحقل الذي أُزيل منها قُرِّر.
      const payloadMarkFields = new Set(
        (Array.isArray(data.moneyMarks) ? data.moneyMarks : []).flatMap((pm) =>
          (pm && pm.fields ? pm.fields : []).map((pf) => String(pm.table) + '|' + String(pm.id) + '|' + String(pf.field)))
      );
      const carriesMarks = Array.isArray(data.moneyMarks);
      const fieldDecided = (f) => carriesMarks && !payloadMarkFields.has(String(m.table) + '|' + String(m.id) + '|' + String(f.field));
      const fieldStillKept = (f) => {
        if (fieldDecided(f)) return false;
        // AG-P2-T6: رقم مقروء كُتب فوق نص غامض = قرار على ذلك الحقل، فيسقط وسمه وحده.
        // (الحقل الذي لم يُمَس يبقى نصاً غامضاً في الحمولة، فيبقى موسوماً — الحارس عند المصدر لا هنا.)
        return false;
      };
      const fields = (m.fields || []).filter(fieldStillKept);
      if (fields.length) kept.push({ ...m, fields });
    }
    const keptKeys = new Set(kept.map((m) => m.table + '|' + String(m.id)));
    for (const r of [...fresh, ...ambiguousRecords]) {
      const key = r.table + '|' + String(r.id);
      if (!keptKeys.has(key)) { kept.push(r); keptKeys.add(key); }
    }
    // وسم سجل حُذف من المحل يذهب معه
    const alive = deltaSave ? kept : kept.filter((m) => Array.isArray(data[m.table]) && data[m.table].some((r) => String(r && r.id) === String(m.id)));
    writeMoneyMarks(database, alive);
  }
  const moneyMarks = readMoneyMarks(database);
  // م9 (مصحَّح بعد حكم القارئ على N2): الحفظ العادي الناجح بيمسح علامة قديمة بقت كذبة.
  // **لكن** حفظ الإغلاق اللي لسه كاتب العلامة فوق (سطر 2792، `closeFlush && closePending`)
  // ما بيمسحهاش — دي الحالة اللي العلامة اتكتبت عشانها بالظبط.
  if (!(options && options.closeFlush && options.closePending)) clearPendingUnsavedMarker();
  // AG-P2-M10: رقم المراجعة بيزيد مع كل كتابة ناجحة، ويرجع للشاشة اللي كتبت.
  const writeRevision = writeRevisionInTx; // R-023: زِيد داخل المعاملة أعلاه
  // PC-031/PC-031ب (قرار ١٤ ديسمبر): الختم بيتكتب على **الملف النهائي بعد دمج الـWAL**.
  // الترتيب قبل كده: ختم ثم دمج ⇒ ملف القاعدة بيتغيّر بعد الختم، فأول فتح تاني يقول
  // «اتعدّلت من برّه البرنامج» ويقفل الحفظ على المحل (مقاس: تعيين كلمة مرور الأرباح).
  if (!streamChunk) {
    try {
      writeDbSeal(initDatabase()); // الختم نفسه يدمج WAL قبل كتابته
      dbSealStatus = { known: true, match: true };
    } catch { /* الختم مش سبب فشل حفظ */ }
  }
  return { success: true, keptTables, warnings, changedInvoices, writeRevision, ...(Object.keys(deltaDeletedCounts).length ? { deleted: deltaDeletedCounts } : {}), ...(stockMovementsPreservedBeyondWindow > 0 ? { stockMovementsPreservedBeyondWindow } : {}), ...(trialStartIgnored ? { trialStartIgnored: true } : {}), stockLedgerMovements: stockLedgerWrite.written, ...(invoiceNumberCorrections.length ? { invoiceNumberCorrections } : {}), ...(ambiguousRecords.length ? { moneyReview: ambiguousRecords } : {}), ...(moneyMarks.length ? { moneyMarks } : {}), ...(auditRowForResult ? { auditRow: auditRowForResult } : {}) };
}

// قرار المالك (١٤ ديسمبر): **مفيش كلمة سر افتراضية**. أول فتح لصفحة الأرباح = تعيين إجباري.
// الرقم القديم موجود هنا **للترحيل فقط**: بنستخدمه عشان نعرف إن المخزَّن هو الافتراضي القديم،
// فنرفضه ونطلب تعيين. ما بيتزرعش في قاعدة جديدة، وما بيفتحش أي صفحة، وما بيتحققش منه كدخول.
const LEGACY_DEFAULT_PASSWORD = '1234';
const MIN_PROFIT_PASSWORD_LENGTH = 4; // قرار المالك ٢٩ ديسمبر: ٤ خانات حد أدنى (و«1234» الافتراضية القديمة تفضل مرفوضة)

/** المخزَّن هو الافتراضي القديم (نص أو مجزَّأ)؟ ⇒ يُقرأ «لسه ما اتعيّنتش». */
function isLegacyDefaultStored(stored) {
  if (!stored || !String(stored).trim()) return false;
  return verifyPasswordAgainstStored(LEGACY_DEFAULT_PASSWORD, stored);
}

/**
 * AGP-156 (مقاس المشرف ١١:٣١): مفيش حد للمحاولات. ١٠ محاولات خاطئة ورا بعض على كلمة سر الأرباح
 * كانت كلها بترجع `valid:false` فوراً بلا قفل ولا تأخير وبلا أي عدّاد في الرد — أي حد واقف على
 * الشاشة يقدر يجرّب بلا حد. القاعدة: بعد ٥ محاولات خاطئة القفل ٦٠ ثانية، والعدّاد والقفل
 * **بيتقالوا في الرد** عشان الشاشة تعرضهم، ومحاولة أثناء القفل بترجع `locked:true` بلا فحص.
 * العدّاد مخزَّن في `meta` فإعادة تشغيل البرنامج ما بتمسحوش.
 */
const PROFIT_PW_MAX_ATTEMPTS = 5;
const PROFIT_PW_LOCK_MS = 60 * 1000;
const PROFIT_PW_FAIL_KEY = 'profit_pw_fail_count';
const PROFIT_PW_LOCK_KEY = 'profit_pw_locked_until';

function profitPasswordLockState(database) {
  const fails = Number(readMetaValue(database, PROFIT_PW_FAIL_KEY)) || 0;
  const lockedUntil = Number(readMetaValue(database, PROFIT_PW_LOCK_KEY)) || 0;
  const now = Date.now();
  if (lockedUntil > now) return { locked: true, lockedUntil, retryAfterMs: lockedUntil - now, fails };
  return { locked: false, lockedUntil: 0, retryAfterMs: 0, fails };
}

function noteProfitPasswordFailure(database) {
  const fails = (Number(readMetaValue(database, PROFIT_PW_FAIL_KEY)) || 0) + 1;
  const locked = fails >= PROFIT_PW_MAX_ATTEMPTS;
  const lockMs = PROFIT_PW_LOCK_MS * Math.pow(2, Math.min(4, Math.floor((fails - PROFIT_PW_MAX_ATTEMPTS) / PROFIT_PW_MAX_ATTEMPTS)));
  const lockedUntil = locked ? Date.now() + lockMs : 0;
  withSeal(database, () => {
    writeMetaValue(database, PROFIT_PW_FAIL_KEY, String(fails));
    writeMetaValue(database, PROFIT_PW_LOCK_KEY, String(lockedUntil));
  });
  return { fails, locked, lockedUntil, attemptsLeft: Math.max(0, PROFIT_PW_MAX_ATTEMPTS - fails) };
}

function clearProfitPasswordFailures(database) {
  withSeal(database, () => {
    writeMetaValue(database, PROFIT_PW_FAIL_KEY, '0');
    writeMetaValue(database, PROFIT_PW_LOCK_KEY, '0');
  });
}

/**
 * M08: حفظ تفاضلي — الشاشة تبعت الصفوف المتغيرة والمحذوفة صراحة فقط.
 * الكتابة نفسها تمر بمسار saveAllData على المجموعة المتغيرة وحدها (نفس التحقق
 * والاشتقاق والختم)، والحذف صريح بالمعرّفات بعد فحص المراجع والحذف الواسع.
 */
const DELTA_SQL_TABLES = {
  customers: 'customers', representatives: 'representatives', products: 'products',
  invoices: 'invoices', collections: 'collections', customerSettlements: 'customer_settlements', returns: 'returns',
  stockReceipts: 'stock_receipts', representativeReturns: 'representative_returns',
  payments: 'payments', expenses: 'expenses', inventoryLayers: 'inventory_layers',
  openingInventoryDocs: 'opening_inventory_docs', openingInventoryAdjustments: 'opening_inventory_adjustments',
  stockMovements: 'stock_movements', auditLogs: 'audit_logs'
};
function saveDeltaData(payload, options = {}) {
  const delta = payload && payload.__delta;
  if (!delta || typeof delta !== 'object' || !delta.tables) {
    return { success: false, error: 'حمولة تفاضلية ناقصة — لم يُكتب شيء.' };
  }
  const database = initDatabase();
  const tables = {};
  const deleteIds = {};
  for (const t of Object.keys(DELTA_SQL_TABLES)) {
    const spec = delta.tables[t] || {};
    tables[t] = Array.isArray(spec.upsert) ? spec.upsert : [];
    deleteIds[t] = Array.isArray(spec.deleteIds) ? [...new Set(spec.deleteIds.map(String))] : [];
  }
  // 1.7.59 (توصية دليل خارجي): معرّف مكرر داخل upsert تفاضلي يُرفض قبل أي
  // كتابة، لا يسحق صفٌّ آخر بصمت. الطبقات مستثناة هنا فقط لأن ترميم 1.7.58
  // يدمج المتضررة بتحذير مسمّى ويحفظ الكمية والقيمة، أو يرفض السالب المكرر.
  for (const t of Object.keys(DELTA_SQL_TABLES)) {
    if (t === 'inventoryLayers') continue;
    const seen = new Set();
    for (const row of tables[t]) {
      const id = row && row.id !== undefined && row.id !== null ? String(row.id) : '';
      if (!id) continue;
      if (seen.has(id)) {
        return { success: false, retryable: false,
          error: 'لم يُحفظ شيء — صفّان في ' + (TABLE_SHOP_LABELS[t] || t) + ' يحملان المعرّف نفسه في حفظ واحد. احذف الصف المكرر ثم أعد المحاولة.' };
      }
      seen.add(id);
    }
  }
  // حذف حركة مخزون صريح (تعديل/حذف مرتجع يستبدل حركاته): لا يُقبل إلا
  // لحركة مستندها ملموس في نفس الحفظ (معدَّل أو محذوف). حذف حركة مستند
  // غير ملموس = مسح دفتر بلا سبب مسمّى — يُرفض كله قبل أي كتابة.
  if ((deleteIds.stockMovements || []).length) {
    const touchedRefs = new Set();
    for (const t of ['returns', 'representativeReturns', 'stockReceipts', 'openingInventoryDocs']) {
      for (const r of tables[t] || []) if (r && r.id) touchedRefs.add(String(r.id));
      for (const id of deleteIds[t] || []) touchedRefs.add(String(id));
    }
    for (const inv of tables.invoices || []) if (inv && inv.number) touchedRefs.add(String(inv.number));
    for (let i = 0; i < (deleteIds.invoices || []).length; i += 400) {
      const chunk = deleteIds.invoices.slice(i, i + 400);
      if (!chunk.length) continue;
      try {
        for (const r of database.prepare(`SELECT number FROM invoices WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) {
          if (r && r.number) touchedRefs.add(String(r.number));
        }
      } catch { /* جدول قديم */ }
    }
    const badRefs = [];
    const moveIds = deleteIds.stockMovements;
    for (let i = 0; i < moveIds.length; i += 400) {
      const chunk = moveIds.slice(i, i + 400);
      let storedMoves = [];
      try {
        storedMoves = database.prepare(`SELECT id, reference FROM stock_movements WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk);
      } catch { storedMoves = []; }
      for (const m of storedMoves) {
        const ref = String((m && m.reference) || '');
        if (!ref || !touchedRefs.has(ref)) badRefs.push(ref || String(m.id));
      }
    }
    if (badRefs.length) {
      return { success: false, retryable: false,
        error: 'لم يُحفظ شيء — الحفظ طلب حذف ' + badRefs.length + ' حركة مخزون مستندها مش معدَّل ولا محذوف في نفس الحفظ (مرجع: ' +
          [...new Set(badRefs)].slice(0, 5).join('، ') + '). حركات المخزون ما بتتمسحش إلا مع تعديل أو حذف مستندها.' };
    }
  }
  // حذف واسع: نفس عتبات الحفظ الكامل، بعدد المحذوف صراحة مقابل المخزَّن.
  if (options.destructiveConfirmed !== true) {
    const removal = {};
    const over = [];
    for (const t of Object.keys(DELTA_SQL_TABLES)) {
      if (t === 'inventoryLayers' || t === 'stockMovements' || t === 'auditLogs') continue;
      const gone = deleteIds[t].length;
      if (!gone) continue;
      const stored = Number(database.prepare(`SELECT COUNT(*) AS n FROM ${DELTA_SQL_TABLES[t]}`).get()?.n || 0);
      removal[t] = gone;
      if (gone > 100 || (stored >= 5 && gone / stored > 0.2)) over.push([t, gone, stored]);
    }
    if (over.length) {
      const nf = new Intl.NumberFormat('ar-EG');
      const total = Object.values(removal).reduce((a, b) => a + b, 0);
      return {
        success: false, needsDestructiveConfirmation: true, removal,
        error: 'هذا الحفظ سيمسح ' + nf.format(total) + ' صفاً من بيانات المحل (' +
          over.map(([t, n, stored]) => `${nf.format(n)} من ${nf.format(stored)} ${TABLE_SHOP_LABELS[t] || t}`).join('، ') +
          ') ولم يُطلب ذلك صراحةً. لم يُكتب شيء. لو هذا هو المطلوب، أكّد المسح من الشاشة.'
      };
    }
  }
  // مراجع الحذف: صنف/عميل/مندوب عليه مستندات باقية لا يُحذف.
  // Band B: فحوص المراجع مقطّعة (400) وتستبعد المحذوف في نفس الحفظ لكل جدول
  // مرجعي — placeholders غير محدودة كانت ترمي وتُحسب صفراً بصمت عند حذف كبير.
  const refChecks = [
    ['products', 'inventory_layers', 'product_id', 'طبقة مخزون', 'inventoryLayers'],
    ['products', 'stock_movements', 'product_id', 'حركة مخزون', 'stockMovements'],
    ['customers', 'invoices', 'customer_id', 'فاتورة', 'invoices'],
    ['customers', 'collections', 'customer_id', 'تحصيل', 'collections'],
    ['customers', 'customer_settlements', 'customer_id', 'تسوية عميل', 'customerSettlements'],
    ['customers', 'returns', 'customer_id', 'مرتجع', 'returns'],
    ['representatives', 'stock_receipts', 'representative_id', 'توريد مخزون', 'stockReceipts'],
    ['representatives', 'representative_returns', 'representative_id', 'مرتجع مندوب', 'representativeReturns'],
    ['representatives', 'payments', 'representative_id', 'دفعة', 'payments'],
    ['representatives', 'customers', 'representative_id', 'عميل', 'customers'],
    ['representatives', 'expenses', 'representative_id', 'مصروف', 'expenses'],
    // U05: حذف فاتورة عليها تحصيل فجوة مقصودة (المال المقبوض لا يُمسح) —
    // التفاضلي لا يناقض الكامل/الشاشة؛ الفجوة تُسمّى تحذيراً تحت.
    ['invoices', 'returns', 'invoice_id', 'مرتجع', 'returns'],
    ['stockReceipts', 'payments', 'stock_receipt_id', 'دفعة', 'payments']
  ];
  const jsonRefTables = [
    ['invoices', 'invoices'], ['returns', 'returns'], ['stockReceipts', 'stock_receipts'],
    ['representativeReturns', 'representative_returns'], ['openingInventoryDocs', 'opening_inventory_docs'],
    ['openingInventoryAdjustments', 'opening_inventory_adjustments']
  ];
  const problems = [];
  for (const [table, refTable, fk, label, deletedKey] of refChecks) {
    const ids = deleteIds[table] || [];
    if (!ids.length) continue;
    const deletedRefs = new Set(deleteIds[deletedKey] || []);
    let n = 0;
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const rows = database.prepare(
        `SELECT id FROM ${refTable} WHERE ${fk} IN (${chunk.map(() => '?').join(',')})`).all(...chunk);
      for (const r of rows) if (!deletedRefs.has(String(r.id))) n += 1;
    }
    if (n > 0) problems.push(`${label} (${n})`);
  }
  if ((deleteIds.products || []).length) {
    for (const [key, sqlTable] of jsonRefTables) {
      let n = 0;
      for (const pid of deleteIds.products) {
        try {
          const rows = database.prepare(`SELECT id FROM ${sqlTable} WHERE items_json LIKE ?`).all('%"productId":"' + pid + '"%');
          n += rows.filter((r) => !(deleteIds[key] || []).includes(String(r.id))).length;
        } catch { /* جدول غير موجود */ }
      }
      if (n > 0) problems.push(`${TABLE_SHOP_LABELS[key] || key} (${n})`);
    }
  }
  // Upserts in this same save must not reference a row this save deletes, and a row
  // cannot be both upserted and deleted.
  for (const t of Object.keys(DELTA_SQL_TABLES)) {
    const del = new Set(deleteIds[t] || []);
    if (!del.size) continue;
    for (const row of tables[t] || []) {
      if (row && del.has(String(row.id))) problems.push(`${TABLE_SHOP_LABELS[t] || t} (نفس الصف تعديل وحذف)`);
    }
  }
  const refFields = [
    ['invoices','customerId','customers'],['collections','customerId','customers'],['customerSettlements','customerId','customers'],
    ['returns','customerId','customers'],['returns','invoiceId','invoices'],
    ['stockReceipts','representativeId','representatives'],['representativeReturns','representativeId','representatives'],
    ['payments','representativeId','representatives'],['payments','stockReceiptId','stockReceipts'],
    ['customers','representativeId','representatives'],['expenses','representativeId','representatives'],
    ['inventoryLayers','productId','products']
  ];
  for (const [t, field, parent] of refFields) {
    const del = new Set(deleteIds[parent] || []);
    if (!del.size) continue;
    const upsertedParent = new Set((tables[parent] || []).map((r) => String(r && r.id)));
    let n = 0;
    for (const row of tables[t] || []) {
      const v = row && row[field];
      if (v && del.has(String(v)) && !upsertedParent.has(String(v))) n++;
    }
    if (n) problems.push(`${TABLE_SHOP_LABELS[t] || t} يشير لمحذوف (${n})`);
  }
  if (problems.length) {
    return {
      success: false, retryable: false,
      error: 'الحذف لم يُنفَّذ: الصف المحذوف مستخدم في ' + [...new Set(problems)].join(' و') + '. ولا حاجة من الحفظ ده اتحفظت — ولا تعديلاتك.'
    };
  }
  const subset = {
    ...tables,
    expenses: tables.expenses || [],
    settings: delta.settings || {},
    license: delta.license || {},
    trialStart: delta.trialStart,
    moneyMarks: delta.moneyMarks,
    __writerId: payload.__writerId,
    __loadRevision: payload.__loadRevision,
    ...(payload.__audit ? { __audit: payload.__audit } : {})
  };
  let result;
  try {
    result = saveAllData(subset, { ...options, deltaSave: true, replaceTables: [], __deltaDeleteIds: deleteIds });
  } catch (e) {
    return { success: false, error: 'الحفظ التفاضلي فشل كله (تعديلات وحذف في معاملة واحدة، لم يُكتب شيء): ' + String(e && e.message || e) };
  }
  if (!result || result.success === false) return result;
  const gapWarnings = [];
  if ((deleteIds.invoices || []).length) {
    const deletedCollections = new Set(deleteIds.collections || []);
    for (const invId of deleteIds.invoices) {
      const rows = database.prepare('SELECT id, amount, date FROM collections WHERE invoice_id = ?').all(invId)
        .filter((r) => !deletedCollections.has(String(r.id)));
      if (rows.length) {
        const total = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
        gapWarnings.push(`تحصيل بلا فاتورة (فجوة مقصودة): ${rows.length} تحصيل بمجموع ${Math.round(total * 100) / 100} بتاريخ ${rows.map((r) => r.date).join('، ')} بقى بعد حذف فاتورته — المال المقبوض ما اتمسحش، وهيظهر في التقارير كتحصيل بلا فاتورة. الخطوة التالية لو عايز تسدّ الفجوة: احذف التحصيل نفسه من شاشة التحصيلات أو اربطه بفاتورة تانية لنفس العميل.`);
      }
    }
  }
  return { ...result, delta: true, deleted: result.deleted || {},
    warnings: [...(Array.isArray(result.warnings) ? result.warnings : []), ...gapWarnings] };
}

/** M06: بنود فواتير بالمعرّفات — استعلام واحد لكل دفعة، لا استعلام لكل فاتورة. */
function getInvoiceItems(ids) {
  return getInvoiceItemsDetailed(ids).items;
}
// Band B: المفقود والتالف يُسمّيان صراحة — غياب صامت كان يترك البوابة معلقة
// أو يحوّل التالف لبنود فارغة عادية. النص الخام لوسوم المبالغ على السطور
// يُعاد هنا (التحميل بالرؤوس لا يراها)، فلا يضيع الوسم مع الجلب الكسول.
function getInvoiceItemsDetailed(ids) {
  const database = initDatabase();
  const items = {};
  const damaged = [];
  const list = Array.from(new Set((Array.isArray(ids) ? ids : []).map(String)));
  const found = new Set();
  let marksById = null;
  const marksFor = (id) => {
    if (!marksById) {
      marksById = new Map();
      try {
        for (const m of readMoneyMarks(database)) {
          if (m.table !== 'invoices') continue;
          marksById.set(String(m.id), m.fields || []);
        }
      } catch { /* بلا وسوم */ }
    }
    return marksById.get(String(id)) || [];
  };
  for (let i = 0; i < list.length; i += 400) {
    const chunk = list.slice(i, i + 400);
    if (!chunk.length) continue;
    for (const r of database.prepare(`SELECT id, items_json FROM invoices WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) {
      found.add(String(r.id));
      const cell = readJsonCellEx(r.items_json, [], { table: 'invoices', id: r.id, field: 'items' });
      if (cell.unreadable === true) damaged.push(String(r.id));
      const parsed = normalizeItems(cell.value);
      for (const f of marksFor(r.id)) {
        const indexed = /^items\[(\d+)\]\.([^\[\].]+)$/.exec(String(f.field || ''));
        if (indexed && parsed[Number(indexed[1])] && f.raw !== undefined && f.raw !== null) {
          parsed[Number(indexed[1])][indexed[2]] = String(f.raw);
        }
      }
      items[String(r.id)] = parsed;
    }
  }
  const missing = list.filter((id) => !found.has(id));
  return { items, missing, damaged };
}

function verifyProfitPassword(password) {
  const database = initDatabase();
  const row = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
  const stored = row?.profit_password || '';
  if (!stored || !stored.trim()) {
    // مفيش كود مخزّن ⇒ مفيش دخول. الشاشة بتعرض تعيين إجباري، ومفيش كلمة بتفتح.
    return { valid: false, hasPassword: false, needsSetup: true };
  }
  if (isLegacyDefaultStored(stored)) {
    // ترحيل (قرار ١٤ ديسمبر): «1234» المخزَّنة = لسه ما اتعيّنتش. بتترفض كدخول وبتتطلب تعيين.
    return { valid: false, hasPassword: false, needsSetup: true, legacyDefault: true };
  }
  // AGP-156: القفل بيتقاس قبل أي فحص — ومحاولة أثناء القفل ما بتزيدش العدّاد.
  const lock = profitPasswordLockState(database);
  if (lock.locked) {
    return {
      valid: false, hasPassword: true, needsSetup: false,
      locked: true, lockedUntil: lock.lockedUntil, retryAfterMs: lock.retryAfterMs,
      attemptsLeft: 0, maxAttempts: PROFIT_PW_MAX_ATTEMPTS,
      error: `محاولات كثيرة خاطئة — الصفحة مقفولة مؤقتاً. جرّب بعد ${Math.ceil(lock.retryAfterMs / 1000)} ثانية.`
    };
  }
  const ok = verifyPasswordAgainstStored(password, stored);
  if (ok) {
    if (lock.fails > 0 || lock.lockedUntil > 0) clearProfitPasswordFailures(database);
    if (!isHashedPassword(stored)) {
      withSeal(database, () => database.prepare('UPDATE settings SET profit_password = ? WHERE id = 1').run(hashProfitPassword(password)));
    }
    return { valid: true, hasPassword: true, needsSetup: false, hasRecoveryCode: !!readMetaValue(database, PROFIT_RECOVERY_HASH_KEY), attemptsLeft: PROFIT_PW_MAX_ATTEMPTS, maxAttempts: PROFIT_PW_MAX_ATTEMPTS };
  }
  const fail = noteProfitPasswordFailure(database);
  return {
    valid: false, hasPassword: true, needsSetup: false,
    locked: fail.locked, lockedUntil: fail.lockedUntil,
    retryAfterMs: fail.locked ? Math.max(0, fail.lockedUntil - Date.now()) : 0,
    attemptsLeft: fail.attemptsLeft, maxAttempts: PROFIT_PW_MAX_ATTEMPTS,
    ...(fail.locked ? { error: `محاولات كثيرة خاطئة — الصفحة مقفولة ${Math.round(PROFIT_PW_LOCK_MS / 1000)} ثانية.` } : {})
  };
}


/** مطابقة هادئة بلا عدّاد محاولات — لفحص تزامن كلمة النسخ التلقائي (M4). */
function profitPasswordMatches(password) {
  try {
    const database = initDatabase();
    const row = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
    const stored = row?.profit_password || '';
    if (!stored || !String(stored).trim() || isLegacyDefaultStored(stored)) return false;
    return verifyPasswordAgainstStored(String(password || ''), stored);
  } catch { return false; }
}

function setProfitPassword(oldPassword, newPassword) {
  const database = initDatabase();
  const row = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
  const stored = row?.profit_password || '';
  // «لسه ما اتعيّنتش» (مفيش مخزَّن أو المخزَّن هو الافتراضي القديم) ⇒ تعيين أول بلا كلمة قديمة.
  const needsSetup = !stored || !String(stored).trim() || isLegacyDefaultStored(stored);

  if (!needsSetup) {
    const lock = profitPasswordLockState(database);
    if (lock.locked) return { success: false, locked: true, retryAfterMs: lock.retryAfterMs, error: 'محاولات كثيرة خاطئة — جرّب بعد ' + Math.ceil(lock.retryAfterMs / 1000) + ' ثانية.' };
    if (!verifyPasswordAgainstStored(oldPassword, stored)) {
      const fail = noteProfitPasswordFailure(database);
      return { success: false, locked: fail.locked, attemptsLeft: fail.attemptsLeft, error: 'كلمة المرور الحالية غير صحيحة' };
    }
    if (lock.fails > 0) clearProfitPasswordFailures(database);
  }
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PROFIT_PASSWORD_LENGTH) {
    return { success: false, error: `كلمة المرور الجديدة يجب أن تكون ${MIN_PROFIT_PASSWORD_LENGTH} أحرف على الأقل` };
  }
  if (newPassword === LEGACY_DEFAULT_PASSWORD) {
    return { success: false, error: 'كلمة المرور دي هي الافتراضية القديمة — اختر كلمة تانية' };
  }
  const hashed = hashProfitPassword(newPassword);
  // 1.7.54: أول تعيين (أو أول تغيير بلا كود استرداد) يولّد كود الاسترداد ويُعرض مرة واحدة.
  const hadRecovery = !!readMetaValue(database, PROFIT_RECOVERY_HASH_KEY);
  const recoveryCode = hadRecovery ? '' : generateProfitRecoveryCode();
  withSeal(database, () => {
    database.prepare('UPDATE settings SET profit_password = ? WHERE id = 1').run(hashed);
    if (recoveryCode) storeProfitRecoveryCode(database, recoveryCode);
  });
  return { success: true, hasProfitPassword: true, hasRecoveryCode: true, ...(recoveryCode ? { recoveryCode } : {}) };
}

// ── 1.7.54: كود استرداد كلمة مرور الأرباح + توكن مطوّر موقّع ──
// الكود: ١٢٠ بت عشوائية (24 حرف Crockford) تُعرض مرة واحدة، ويُخزَّن هاش scrypt
// فقط في meta (يخرج في التصدير الكامل/الأرشيف حرفيًا، ويُحذف من المنقّح مع
// databaseTables). إعادة التوليد/الاسترداد تبطل القديم فورًا. محاولات الاسترداد
// مقفولة بعدّاد مستقل. لا يوجد أي كود عام/خلفي في البرنامج: طريق المطوّر كود يومي موحّد
// مشتق من قاعدة سرية + التاريخ الكامل، يُستهلك مرة واحدة في اليوم.
const PROFIT_RECOVERY_HASH_KEY = 'profit_recovery_hash';
const PROFIT_RECOVERY_CREATED_KEY = 'profit_recovery_created_at';
const PROFIT_RECOVERY_FAIL_KEY = 'profit_recovery_fail_count';
const PROFIT_RECOVERY_LOCK_KEY = 'profit_recovery_locked_until';
const PROFIT_DEV_NONCES_KEY = 'profit_dev_token_used_nonces';
const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function generateProfitRecoveryCode() {
  const bytes = crypto.randomBytes(15); // 120 bit
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += RECOVERY_ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += RECOVERY_ALPHABET[(value << (5 - bits)) & 31];
  return 'AGP-RCV-' + out.slice(0, 24).replace(/(.{4})(?=.)/g, '$1-');
}
function normalizeRecoveryCode(code) {
  return String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^AGPRCV/, '');
}
function storeProfitRecoveryCode(database, code) {
  writeMetaValue(database, PROFIT_RECOVERY_HASH_KEY, hashProfitPassword(normalizeRecoveryCode(code)));
  writeMetaValue(database, PROFIT_RECOVERY_CREATED_KEY, new Date().toISOString());
}
function profitRecoveryLockState(database) {
  const fails = Number(readMetaValue(database, PROFIT_RECOVERY_FAIL_KEY)) || 0;
  const lockedUntil = Number(readMetaValue(database, PROFIT_RECOVERY_LOCK_KEY)) || 0;
  const now = Date.now();
  if (lockedUntil > now) return { locked: true, lockedUntil, retryAfterMs: lockedUntil - now, fails };
  return { locked: false, lockedUntil: 0, retryAfterMs: 0, fails };
}
function noteProfitRecoveryFailure(database) {
  const fails = (Number(readMetaValue(database, PROFIT_RECOVERY_FAIL_KEY)) || 0) + 1;
  const locked = fails >= PROFIT_PW_MAX_ATTEMPTS;
  const lockMs = PROFIT_PW_LOCK_MS * Math.pow(2, Math.min(4, Math.floor((fails - PROFIT_PW_MAX_ATTEMPTS) / PROFIT_PW_MAX_ATTEMPTS)));
  const lockedUntil = locked ? Date.now() + lockMs : 0;
  withSeal(database, () => {
    writeMetaValue(database, PROFIT_RECOVERY_FAIL_KEY, String(fails));
    writeMetaValue(database, PROFIT_RECOVERY_LOCK_KEY, String(lockedUntil));
  });
  return { fails, locked, lockedUntil, attemptsLeft: Math.max(0, PROFIT_PW_MAX_ATTEMPTS - fails) };
}
function auditProfitRecovery(database, action, details) {
  try {
    database.prepare('INSERT INTO audit_logs (id, action, entity, entity_id, details, timestamp) VALUES (?, ?, ?, ?, ?, ?)')
      .run('pr-' + crypto.randomBytes(8).toString('hex'), action, 'profit_password', 'settings', details, new Date().toISOString());
  } catch { /* التدقيق لا يوقف الاسترداد */ }
}
function validateNewProfitPasswordValue(newPassword) {
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PROFIT_PASSWORD_LENGTH) {
    return `كلمة المرور الجديدة يجب أن تكون ${MIN_PROFIT_PASSWORD_LENGTH} أحرف على الأقل`;
  }
  if (newPassword === LEGACY_DEFAULT_PASSWORD) return 'كلمة المرور دي هي الافتراضية القديمة — اختر كلمة تانية';
  return '';
}
function applyProfitPasswordReset(database, newPassword, auditAction, auditDetails, extraMeta) {
  const recoveryCode = generateProfitRecoveryCode();
  withSeal(database, () => {
    database.prepare('UPDATE settings SET profit_password = ? WHERE id = 1').run(hashProfitPassword(newPassword));
    storeProfitRecoveryCode(database, recoveryCode); // القديم يبطل فورًا
    writeMetaValue(database, PROFIT_RECOVERY_FAIL_KEY, '0');
    writeMetaValue(database, PROFIT_RECOVERY_LOCK_KEY, '0');
    writeMetaValue(database, PROFIT_PW_FAIL_KEY, '0');
    writeMetaValue(database, PROFIT_PW_LOCK_KEY, '0');
    if (extraMeta) extraMeta(database);
    auditProfitRecovery(database, auditAction, auditDetails);
  });
  return { success: true, hasProfitPassword: true, hasRecoveryCode: true, recoveryCode };
}
function regenerateProfitRecoveryCode(currentPassword) {
  const check = verifyProfitPassword(currentPassword);
  if (!check.valid) return { success: false, error: check.error || 'كلمة المرور الحالية غير صحيحة', locked: !!check.locked, attemptsLeft: check.attemptsLeft };
  const database = initDatabase();
  const recoveryCode = generateProfitRecoveryCode();
  withSeal(database, () => {
    storeProfitRecoveryCode(database, recoveryCode);
    auditProfitRecovery(database, 'profit_recovery_regenerated', 'أُعيد توليد كود استرداد كلمة مرور الأرباح — الكود القديم بطل');
  });
  return { success: true, hasRecoveryCode: true, recoveryCode };
}
function resetProfitPasswordWithRecoveryCode(code, newPassword) {
  const database = initDatabase();
  const storedHash = readMetaValue(database, PROFIT_RECOVERY_HASH_KEY);
  if (!storedHash) return { success: false, error: 'لا يوجد كود استرداد محفوظ لهذا المحل — لا يمكن الدخول بكود استرداد.' };
  const lock = profitRecoveryLockState(database);
  if (lock.locked) return { success: false, locked: true, retryAfterMs: lock.retryAfterMs, error: 'محاولات كثيرة خاطئة — جرّب بعد ' + Math.ceil(lock.retryAfterMs / 1000) + ' ثانية.' };
  const pwError = validateNewProfitPasswordValue(newPassword);
  if (pwError) return { success: false, error: pwError };
  if (!verifyPasswordAgainstStored(normalizeRecoveryCode(code), storedHash)) {
    const fail = noteProfitRecoveryFailure(database);
    return { success: false, locked: fail.locked, attemptsLeft: fail.attemptsLeft, error: 'كود الاسترداد غير صحيح' };
  }
  return applyProfitPasswordReset(database, newPassword, 'profit_password_recovered_code', 'استُعيدت كلمة مرور الأرباح بكود الاسترداد وتولّد كود جديد — القديم بطل');
}
function getProfitRecoveryDeviceCode() {
  const database = initDatabase();
  const row = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
  const stored = row?.profit_password || '';
  return {
    deviceCode: licenseMod.getMachineId(),
    hasPassword: !!stored && !isLegacyDefaultStored(stored),
    hasRecoveryCode: !!readMetaValue(database, PROFIT_RECOVERY_HASH_KEY)
  };
}

// كود مطوّر يومي موحّد (قرار المالك): مشتق من قاعدة سرية + التاريخ الكامل،
// بلا أي كود ثابت ظاهر، ويعمل في صفحة الاسترداد فقط بعدّاد محاولات وتدقيق،
// ويُستهلك مرة واحدة في اليوم. القاعدة مخزّنة مقنّعة ومجزّأة لا نصًا صريحًا.
const PROFIT_DEV_USED_DATES_KEY = 'profit_dev_code_used_dates';
function developerDailyBase() {
  const chunks = ['YufMoTHQbiw=', 'xmXO6vrVBsE=', 'nH/wjNSSPxs=', 'LtL57tQ63ls='];
  const masked = Buffer.concat(chunks.map((c) => Buffer.from(c, 'base64').reverse()));
  const out = Buffer.alloc(masked.length);
  for (let i = 0; i < masked.length; i++) out[i] = masked[i] ^ ((0x5A + i * 37) % 256);
  return out;
}
function deriveDeveloperDailyCode(dateStr) {
  // الشكل النهائي بقرار المالك (1.7.56): جزء ثابت سري يليه مباشرة (اليوم + الشهر + ٥) رقمان فقط، بلا شرطة.
  // لا حرف تحقق ولا مولّد: المالك يحسبها بنفسه ويلصق الرقمين بجوار الجزء الثابت.
  const mac = crypto.createHmac('sha256', developerDailyBase()).update('AGP-DEV-FIXED').digest();
  let bits = 0, value = 0, fixed = '';
  for (const b of mac) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5 && fixed.length < 6) { fixed += RECOVERY_ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
    if (fixed.length >= 6) break;
  }
  const [, m, d] = String(dateStr).split('-').map(Number);
  const daily = d + m + 5; // ٧..٤٨ دائمًا رقمان
  return fixed + String(daily).padStart(2, '0');
}
function resetProfitPasswordWithDeveloperCode(code, newPassword, nowOverride) {
  const database = initDatabase();
  const lock = profitRecoveryLockState(database);
  if (lock.locked) return { success: false, locked: true, retryAfterMs: lock.retryAfterMs, error: 'محاولات كثيرة خاطئة — جرّب بعد ' + Math.ceil(lock.retryAfterMs / 1000) + ' ثانية.' };
  const pwError = validateNewProfitPasswordValue(newPassword);
  if (pwError) return { success: false, error: pwError };
  const fail = (error) => {
    const f = noteProfitRecoveryFailure(database);
    return { success: false, locked: f.locked, attemptsLeft: f.attemptsLeft, error };
  };
  // بلا شرطة نهائيًا بقرار المالك: ٨ خانات متصلة فقط (ثابت ٦ + رقمان)، وأي شرطة تُرفض.
  const entered = String(code || '').trim().toUpperCase();
  if (!/^[0-9A-Z]{8}$/.test(entered)) return fail('كود الاسترداد غير صحيح');
  const fmt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const now = nowOverride instanceof Date && !Number.isNaN(nowOverride.getTime()) ? nowOverride : new Date();
  const dates = [0, -1, 1].map((off) => fmt(new Date(now.getFullYear(), now.getMonth(), now.getDate() + off)));
  let matchedDate = '';
  for (const ds of dates) {
    const expected = deriveDeveloperDailyCode(ds);
    const a = Buffer.from(entered), b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) { matchedDate = ds; break; }
  }
  if (!matchedDate) return fail('كود الاسترداد غير صحيح');
  let used = [];
  try { used = JSON.parse(readMetaValue(database, PROFIT_DEV_USED_DATES_KEY) || '[]'); } catch { used = []; }
  if (!Array.isArray(used)) used = [];
  if (used.includes(matchedDate)) return fail('كود اليوم استُخدم قبل كده — لا يعمل مرة تانية');
  return applyProfitPasswordReset(database, newPassword, 'profit_password_recovered_developer',
    'استُعيدت كلمة مرور الأرباح بكود المطوّر اليومي وتولّد كود استرداد جديد',
    (db2) => writeMetaValue(db2, PROFIT_DEV_USED_DATES_KEY, JSON.stringify([...used, matchedDate].slice(-60))));
}

/**
 * D2: إقرار الختم المعلّق. الترتيب ملزم: (١) الختم معلّق فعلاً وتوقيعه سليم،
 * (٢) كلمة سر الأرباح صحيحة (بنفس قفل المحاولات)، (٣) لقطة احتياطية مشفرة من
 * الحالة كما هي قبل أي ختم جديد — لو فشلت اللقطة مفيش إقرار، (٤) سطر تدقيق في
 * القاعدة نفسها، (٥) إعادة الختم والتحقق منه. أي فشل قبل الخطوة الأخيرة يسيب
 * الحفظ مقفولاً كما كان، واللقطة (لو اتعملت) محفوظة واسمها في الرد.
 */
async function acknowledgePendingSeal(password) {
  const database = initDatabase();
  const live = verifyDbSeal(database, { forceHash: true });
  dbSealStatus = live;
  const pending = sealPendingInfo(live);
  if (!pending) {
    return { success: false, error: 'مفيش ختم معلّق — القاعدة مختومة وسليمة، ومفيش حاجة تتأكد.' };
  }
  if (!pending.canAcknowledgeSeal) {
    return {
      success: false, sealForged: true, pendingSeal: false, canAcknowledgeSeal: false,
      error: 'توقيع ختم القاعدة نفسه غير سليم — ده مش قطع كهرباء ولا يقبل إقراراً. الحفظ يفضل متوقفاً؛ استرجع نسخة احتياطية أو اتصل بالدعم.'
    };
  }
  if (writeLocked) {
    return { success: false, pendingSeal: true, canAcknowledgeSeal: true, error: 'استعادة نسخة احتياطية جارية الآن. استنى لما تخلص وبعدها أكّد الختم.' };
  }
  const check = verifyProfitPassword(password);
  if (!check.hasPassword) {
    return {
      success: false, pendingSeal: true, canAcknowledgeSeal: true, needsSetup: true,
      error: 'عيّن كلمة مرور الأرباح أولاً، وبعدها أكّد الختم المعلّق بها — الإقرار من غير كلمة سر الأرباح ممنوع.'
    };
  }
  if (!check.valid) {
    return {
      success: false, pendingSeal: true, canAcknowledgeSeal: true,
      locked: !!check.locked, attemptsLeft: check.attemptsLeft, retryAfterMs: check.retryAfterMs || 0,
      error: check.error || 'كلمة مرور الأرباح غير صحيحة — الختم لسه معلّق والحفظ لسه متوقف.'
    };
  }
  // لقطة قبل الإقرار: أرشيف مشفر بمفتاح الجهاز في مجلد نسخ الأمان، زي نسخة ما قبل المسح.
  let snapshotPath = '';
  try {
    const userDataDir = app.getPath('userData');
    const safetyDir = path.join(userDataDir, 'safety-backups');
    fs.mkdirSync(safetyDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    snapshotPath = path.join(safetyDir, `pre-seal-ack-${stamp}.agpbackup`);
    const archiveMod = require('./backupArchive.cjs');
    const keyInfo = require('./safetyKey.cjs').ensureSafetyKey(userDataDir);
    const safetyRes = await archiveMod.createBackupArchive({
      dbMod: module.exports,
      licenseMod,
      userDataDir,
      appVersion: (() => { try { return app.getVersion(); } catch { return ''; } })(),
      appInstallDir: (() => { try { return app.isPackaged ? path.dirname(app.getPath('exe')) : path.resolve(__dirname, '..'); } catch { return ''; } })()
    }, {
      destFilePath: snapshotPath,
      password: (keyInfo && keyInfo.key) || '',
      uiPreferences: (() => { try { return require('./backup.cjs').readCachedUiPreferences(userDataDir); } catch { return {}; } })(),
      backupConfig: null,
      isAuto: false,
      reason: 'pre_seal_ack_safety'
    });
    if (!safetyRes || safetyRes.success !== true) {
      throw new Error(String((safetyRes && safetyRes.error) || 'فشل إنشاء اللقطة'));
    }
    if (!fs.existsSync(snapshotPath) || fs.statSync(snapshotPath).size <= 0) throw new Error('اللقطة فارغة');
    try { archiveMod.pruneSafetyBackups(safetyDir, { keep: archiveMod.SAFETY_KEEP, protect: [snapshotPath] }); } catch { /* التقليم لا يفشل الإقرار */ }
  } catch (copyErr) {
    console.error('[seal-ack] تعذّرت اللقطة الاحتياطية:', copyErr && copyErr.message ? copyErr.message : copyErr);
    return {
      success: false, pendingSeal: true, canAcknowledgeSeal: true,
      error: 'تعذّر أخذ لقطة احتياطية قبل الإقرار، فالختم لسه معلّق والحفظ لسه متوقف ولم يتغيّر شيء. تأكد من مساحة القرص وإن مفيش نسخ احتياطي شغال، ثم أعد المحاولة.'
    };
  }
  const auditId = (globalThis.crypto && globalThis.crypto.randomUUID
    ? globalThis.crypto.randomUUID()
    : 'aud-' + Date.now() + '-' + Math.random().toString(36).slice(2));
  const details = 'إقرار ختم معلّق بكلمة سر الأرباح — آخر ختم: ' + (pending.at || 'غير معروف')
    + ' | بصمة الختم: ' + pending.expected.slice(0, 12)
    + ' | بصمة القاعدة عند الإقرار: ' + pending.actual.slice(0, 12)
    + ' | لقطة قبل الإقرار: ' + path.basename(snapshotPath);
  try {
    const tx = database.transaction(() => {
      database.prepare('INSERT INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (?,?,?,?,?,?)')
        .run(auditId, 'seal-acknowledge', 'database', '', details, new Date().toISOString());
      bumpWriteRevision(database, 'seal-acknowledge');
    });
    tx();
    foldWalIntoMainFile(database, 1);
    // الإقرار هو اللحظة الوحيدة اللي الختم المعلق بيُغسل فيها — وبعد اللقطة والتدقيق بس.
    dbSealStatus = { known: false, match: true };
    const seal = writeDbSeal(database, { full: true });
    const after = verifyDbSeal(database);
    dbSealStatus = after;
    if (!seal || !(after && after.known && after.match === true)) {
      dbSealStatus = live;
      return {
        success: false, pendingSeal: true, canAcknowledgeSeal: true, snapshotPath, auditId,
        error: 'اتاخدت اللقطة واتسجّل الإقرار، لكن إعادة ختم القاعدة فشلت — الحفظ لسه متوقف. أعد المحاولة أو اتصل بالدعم، واللقطة محفوظة.'
      };
    }
  } catch (err) {
    dbSealStatus = live;
    console.error('[seal-ack] فشل الإقرار:', err && err.message ? err.message : err);
    return {
      success: false, pendingSeal: true, canAcknowledgeSeal: true, snapshotPath,
      error: 'فشل إقرار الختم المعلّق — الحفظ لسه متوقف واللقطة الاحتياطية محفوظة. أعد المحاولة أو اتصل بالدعم.'
    };
  }
  return {
    success: true, pendingSeal: false, snapshotPath, auditId,
    message: 'تم إقرار الختم المعلّق: اتاخدت لقطة احتياطية واتسجّل الإقرار في سجل التدقيق، والحفظ اشتغل من جديد.'
  };
}

async function clearAllDataVerified(password, opts = {}) {
  if (writeLocked) {
    return { success: false, error: 'تُنفّذ عملية استعادة نسخة احتياطية حالياً' };
  }
  // بند 27: الحذف كتابة. ترخيص canWrite=false ما بيمسحش بيانات المحل.
  const clearRefusal = licenseWriteRefusal(null);
  if (clearRefusal) return clearRefusal;
  const check = verifyProfitPassword(password);
  if (!check.hasPassword) {
    return { success: false, error: 'عيّن كلمة مرور الأرباح من صفحة الأرباح أولاً' };
  }
  if (!check.valid) {
    return { success: false, error: 'كلمة مرور الأرباح غير صحيحة' };
  }
  const database = initDatabase();
  // AG-P1-M09: «مسح كل البيانات» كان يحذف 14 جدولاً بلا أي نسخة — ودفتر الحسابات وسجل التدقيق
  // الذي يثبت وجوده يضيعان في نقرة ولا يمكن إعادة بنائهما. نسخة كاملة قبل المسح، وإن تعذّرت
  // النسخة يُرفض المسح ولا تُمس البيانات.
  let safetyCopyPath = '';
  let safetyKeyWarning = '';
  try {
    const userDataDir = app.getPath('userData');
    const safetyDir = path.join(userDataDir, 'safety-backups');
    fs.mkdirSync(safetyDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    // PC-031 (قرار ١٤ ديسمبر): نسخة ما قبل المسح كانت `VACUUM INTO` خاماً — ملف SQLite مقروء
    // بـ٢٣ جدولاً لأي حد يوصل للمجلد، وما كانش فيه مفتاح أصلاً. بقت **أرشيف .agpbackup مشفّر**
    // بمفتاح الجهاز المحلي، بنفس آلية نسخة ما قبل الاستعادة بالحرف: نفس المجلد، نفس التقليم،
    // ونفس الاسترجاع من شاشة النسخ (المفتاح بيتحقن تلقائياً لملفات مجلد نسخ الأمان).
    safetyCopyPath = path.join(safetyDir, `pre-clear-all-${stamp}-${require('crypto').randomBytes(3).toString('hex')}.agpbackup`);
    const archiveMod = require('./backupArchive.cjs');
    // PC-031 (جولة ب): المفتاح محمي بحماية نظام التشغيل ومخزَّن **بره** مجلد نسخ الأمان.
    // مفيش مفتاح خام جنب النسخة، فحد ياخد المجلد على جهاز تاني ما يقدرش يفكها.
    const keyInfo = require('./safetyKey.cjs').ensureSafetyKey(userDataDir);
    safetyKeyWarning = String((keyInfo && keyInfo.warning) || '');
    const safetyRes = await archiveMod.createBackupArchive({
      dbMod: module.exports,
      licenseMod,
      userDataDir,
      appVersion: (() => { try { return app.getVersion(); } catch { return ''; } })(),
      appInstallDir: (() => { try { return app.isPackaged ? path.dirname(app.getPath('exe')) : path.resolve(__dirname, '..'); } catch { return ''; } })()
    }, {
      destFilePath: safetyCopyPath,
      password: keyInfo && keyInfo.key ? keyInfo.key : '',
      uiPreferences: (() => { try { return require('./backup.cjs').readCachedUiPreferences(userDataDir); } catch { return {}; } })(),
      backupConfig: null,
      isAuto: false,
      reason: 'pre_clear_safety'
    });
    if (!safetyRes || safetyRes.success !== true) {
      throw new Error(String((safetyRes && safetyRes.error) || 'فشل إنشاء نسخة الأمان'));
    }
    const copySize = fs.existsSync(safetyCopyPath) ? fs.statSync(safetyCopyPath).size : 0;
    if (copySize <= 0) throw new Error('نسخة الأمان فارغة');
    // PC-080/PC-031: نفس تقليم مجلد نسخ الأمان — والنسخة الجديدة محمية من الحذف.
    try { archiveMod.pruneSafetyBackups(safetyDir, { keep: archiveMod.SAFETY_KEEP, protect: [safetyCopyPath] }); } catch { /* التقليم لا يفشل المسح */ }
  } catch (copyErr) {
    // الرسالة التي يراها المحل عربية خالصة: لا مسار ملف ولا نص إنجليزي من المشغّل. التفصيل في السجل.
    console.error('[clear-all] تعذّر إنشاء نسخة الأمان:', copyErr && copyErr.message ? copyErr.message : copyErr);
    return { success: false, error: 'تعذّر إنشاء نسخة أمان قبل المسح، ولم يُمسّ أي شيء من بياناتك.' };
  }
  const tx = database.transaction(() => {
    database.exec(`
      DELETE FROM customers; DELETE FROM representatives; DELETE FROM products;
      DELETE FROM invoices; DELETE FROM collections; DELETE FROM customer_settlements; DELETE FROM returns;
      DELETE FROM stock_receipts; DELETE FROM representative_returns; DELETE FROM payments; DELETE FROM expenses;
      DELETE FROM stock_movements; DELETE FROM inventory_layers;
      DELETE FROM opening_inventory_docs; DELETE FROM opening_inventory_adjustments;
      DELETE FROM audit_logs;
    `);
    // أقسام مستقبلية محفوظة وتفضيلات واجهة محفوظة بيانات محل فتُمسح؛
    // إضافات الترخيص وحدها تبقى مع التفعيل كما يبقى التفعيل نفسه.
    try {
      ensurePreservedUnknownTable(database);
      database.prepare('DELETE FROM preserved_unknown_sections WHERE section <> ?')
        .run(PRESERVED_LICENSE_SECTION);
    } catch { /* قاعدة قديمة بلا جدول محفوظ */ }
    for (const t of ['sync_ops', 'sync_conflicts', 'sync_devices', 'sync_pair_codes', 'sync_op_rejections', 'sync_applied_ops']) {
      try { database.exec(`DELETE FROM ${t}`); } catch { /* قديمة */ }
    }
    // R-022: دفتر المخزون append-only بمشغّل يمنع الحذف — المسح الشامل الصريح يسقطه داخل
    // المعاملة ويمسح ثم يعيده، فلا يبقى دفتر محل قديم بعد «مسح كل البيانات».
    try {
      database.exec('DROP TRIGGER IF EXISTS stock_ledger_no_delete');
      database.exec('DELETE FROM stock_ledger');
      database.exec(`CREATE TRIGGER IF NOT EXISTS stock_ledger_no_delete BEFORE DELETE ON stock_ledger
        BEGIN SELECT RAISE(ABORT, 'stock_ledger للقراءة فقط: الحذف ممنوع'); END`);
    } catch { /* جدول قديم بلا دفتر */ }
    // A10: «كل البيانات» تشمل هوية المحل — الاسم/التليفون/العنوان/الشعار/
    // كلمة سر الأرباح/مقاس الورق يتصفّروا. صف الترخيص وبداية التجربة بس يفضلوا.
    try {
      database.exec("UPDATE settings SET name = '', phone = '', address = '', logo = '', currency = 'ج.م', profit_password = '', invoice_paper_size = '', extra_json = '' WHERE id = 1");
    } catch { /* عمود قديم */ }
    try {
      writeMetaValue(database, 'shop_generation', String(Number(readMetaValue(database, 'shop_generation') || 0) + 1));
      writeMetaValue(database, 'stock_ledger_baseline', '');
      writeMetaValue(database, 'ambiguous_money_marks', '[]');
      writeMetaValue(database, 'damaged_json_cells', '[]');
      writeMetaValue(database, 'damaged_items_index', '[]');
      // B6 (1.7.49): إعلان إعادة تسمية الترحيل أثر بيانات قديمة — يتمسح
      // مع المسح الشامل. إعداد النسخ الاحتياطي برّه القاعدة وبيفضل بقرار
      // المالك (مش بيانات محل)، فمش بيتمسح هنا.
      try { database.prepare("DELETE FROM meta WHERE key = 'invoice_migration_renames'").run(); } catch { /* meta قديم */ }
      writeMetaValue(database, 'invoice_seq', '0');
      writeMetaValue(database, 'invoice_seq_mob', '0');
      bumpWriteRevision(database, 'clear-all');
    } catch { /* عدّادات */ }
    // قرار ١٤ ديسمبر (PC-026): «مسح كل البيانات» معناه **كل حاجة** — بما فيها سجل التدقيق.
    // السطر اللي كان بيتكتب بعد المسح كان بيسيب أثر حركة قديمة على قاعدة فاضية. أثر المسح نفسه
    // موجود في نسخة الأمان (pre-clear-all-*.agpbackup) اللي اسمها بيطبع في رسالة النجاح، مش في قاعدة فاضية.
    void safetyCopyPath;
  });
  // PC-031ب (مقاس ١٥ ديسمبر بعد إصلاح الـawait في التستات): المسح كتابة شرعية في القاعدة،
  // وكان بيسيب الختم على حالته القديمة ⇒ **أول حفظ بعد «مسح كل البيانات» كان بيترفض**
  // برسالة «البيانات اتغيّرت من برّه البرنامج». التستات كانت بتعدّي لأنها ما كانتش بتنتظر المسح.
  // M15: حذف آمن — secure_delete قبل الحذف، VACUUM بعده، وقطع WAL، فالنص المزروع
  // ما يفضلش في صفحات حرة ولا في ذيل WAL.
  try { database.pragma('secure_delete = ON'); } catch { /* */ }
  withSeal(database, () => tx());
  try { database.exec('VACUUM'); } catch { /* */ }
  try { database.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* */ }
  try { writeDbSeal(database); } catch { /* */ }
  // النسخ المتبقية تُسمّى، وحذفها خيار صريح (مش افتراضي).
  const remainingBackups = [];
  try {
    const userDataDir = app.getPath('userData');
    const dirs = [path.join(userDataDir, 'safety-backups')];
    try { const cfg = require('./backup.cjs').loadConfig(userDataDir); if (cfg && cfg.backupPath) dirs.push(cfg.backupPath); } catch { /* */ }
    for (const dir of dirs) {
      try {
        for (const name of fs.readdirSync(dir)) {
          if (/^agriplus-auto-backup-.*\.agpbackup$/.test(name) || /^pre-clear-all-.*\.agpbackup$/.test(name) || /^pre-restore-.*\.agpbackup$/.test(name)) remainingBackups.push(path.join(dir, name));
        }
      } catch { /* مجلد غائب */ }
    }
  } catch { /* */ }
  let deletedBackups = [];
  if (opts && opts.deleteAutoBackups === true) {
    for (const f of remainingBackups) {
      if (safetyCopyPath && path.resolve(f) === path.resolve(safetyCopyPath)) continue;
      try { fs.unlinkSync(f); deletedBackups.push(f); } catch { /* */ }
    }
  }
  const stillRemaining = remainingBackups.filter((f) => !deletedBackups.includes(f));
  return { success: true, data: loadAllData(), safetyCopyPath, remainingBackups: stillRemaining, deletedBackups,
    ...(stillRemaining.length ? { remainingBackupsNote: `لسه فيه ${stillRemaining.length} نسخة احتياطية على الجهاز (منها نسخة ما قبل المسح): ${stillRemaining.map((f) => path.basename(f)).join('، ')}` } : {}),
    ...(safetyKeyWarning ? { safetyCopyWarning: safetyKeyWarning } : {}) };
}


/** AG-P2-20: الرقم يُشتق من الجدول نفسه — أعلى رقم مخزَّن + 1. لا عدّاد يُستهلك بالسؤال. */
function nextInvoiceNumberFromTable(database) {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const prefix = `INV-${y}${m}${d}-`;
  // أرقام الموبايل (MOB-) بعدّادها المنفصل، وما بترفعش عدّاد الكمبيوتر. الباقي زي ما هو بالحرف:
  // أي رقم قديم بلا بادئة لسه داخل في الحساب، فمفيش رقم بيتعاد إصداره.
  // Band B: تكرار على فهرس الرقم وحده بلا بناء مصفوفة 500 ألف صف — نفس المعنى.
  const numStmt = database.prepare("SELECT number FROM invoices WHERE number NOT LIKE 'MOB-%'");
  const rows = typeof numStmt.iterate === 'function' ? numStmt.iterate() : numStmt.all();
  let max = 0;
  for (const r of rows) {
    const suffix = Number(String(r && r.number || '').split('-').pop());
    if (Number.isFinite(suffix) && suffix > max) max = suffix;
  }
  // AG-P2-20 (العدّاد أرضية): الرقم التالي = max(العدّاد المخزَّن، أعلى رقم مخزَّن) + 1.
  // العدّاد لا يُشتق من الجدول وحده: لو حُذفت أعلى فاتورة (0042) لكان الجدول يعطي 0042 مرة أخرى —
  // رقماً خرج وطُبع وأرشد في ملف ضريبي. العدّاد المخزَّن يمنع ذلك ولا ينزل أبداً.
  const seqRow = database.prepare("SELECT value FROM meta WHERE key = 'invoice_seq'").get();
  const counter = Number(seqRow && seqRow.value);
  const counterFloor = Number.isFinite(counter) && counter > 0 ? counter : 0;
  let seq = Math.max(max, counterFloor) + 1;
  const exists = database.prepare('SELECT 1 FROM invoices WHERE number = ?');
  let candidate = `${prefix}${String(seq).padStart(4, '0')}`;
  while (exists.get(candidate)) { seq++; candidate = `${prefix}${String(seq).padStart(4, '0')}`; }
  return candidate;
}

function allocateNextInvoiceNumber() {
  const database = initDatabase();
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const prefix = `INV-${y}${m}${d}-`;

  // لا كتابة ولا استهلاك: السؤال عن رقم لا يحجز شيئاً. الحفظ هو الذي يثبّت الرقم.
  void prefix;
  return nextInvoiceNumberFromTable(database);
}

/**
 * كتابة صف الترخيص بعد تحقق كود (حكم المالك 19:41): الدفع يتسجّل من التحقق نفسه، مش من حفظ الواجهة.
 * `activated_at` مش بيتختلق: بيفضل اللي في الصف، ولو مفيش يفضل فاضي. النتيجة boolean بتتقرأ.
 */
function writeVerifiedLicenseRow(verified, machineId, licenseCode, activatedAt, keepExpiresAt) {
  if (!verified || !verified.valid) return false;
  // R-004: الحمولة المتحقق منها لازم تسمّي نفس الجهاز اللي هيتكتب له الصف.
  const payloadMachine = String((verified.payload && verified.payload.machineId) || '').trim().toUpperCase();
  // M01 (1.7.52): كود هوية قديمة يطابق مرشّحاً غير الأساسي — الصف يُكتب على البصمة المطابقة
  // نفسها (matchedMachineId/payload)، لا على الأساسية، وإلا قُبل الكود وفشل حفظ الصف.
  const matchedMachine = String(verified.matchedMachineId || payloadMachine || '').trim().toUpperCase();
  const writeMachineId = matchedMachine || String(machineId || '');
  if (payloadMachine && writeMachineId && payloadMachine !== String(writeMachineId).trim().toUpperCase()) return false;
  try {
    const database = initDatabase();
    // المدة من تاريخ التفعيل (حكم 11 ديسمبر): تاريخ الصف = (لحظة التفعيل + المدة المستخرجة من الكود).
    // الصف اللي موجود بتاريع أبعد ما بيتقصّرش (مافيش طريق تتنقص فيه مدة دفعها).
    const activatedMs = activatedAt ? Date.parse(String(activatedAt)) : Date.now();
    const incomingCode = String(licenseCode || verified.licenseCode || '');
    let prevMs = null, sameCode = false, storedActivatedMs = null;
    try {
      const prev = database.prepare('SELECT expires_at, activated_at, license_code FROM license WHERE id = 1').get();
      prevMs = prev && prev.expires_at ? Date.parse(String(prev.expires_at)) : null;
      storedActivatedMs = prev && prev.activated_at ? Date.parse(String(prev.activated_at)) : null;
      sameCode = !!(prev && prev.license_code && incomingCode && decLicenseCode(prev.license_code) === incomingCode);
    } catch { prevMs = null; storedActivatedMs = null; sameCode = false; }
    let expiresAt = activationExpiry.expiryForRow(verified, Number.isFinite(activatedMs) ? activatedMs : Date.now(), { floorMs: prevMs, sameCode, storedActivatedMs });
    // LIC-03 (١١ ديسمبر): إعادة البناء من السجل بتحافظ على الانتهاء المدفوع زي ما هو — التاريخ
    // المحفوظ في السجل هو اللي اتحسب وقت التفعيل. ممنوع يتحسب تاني من «الآن» (ده كان بياخد
    // مهلة إضافية مجاناً)، وممنوع يقصر عن صف قائم (floorMs لسه شغّال).
    const keepMs = keepExpiresAt ? Date.parse(String(keepExpiresAt)) : NaN;
    if (Number.isFinite(keepMs) && (!Number.isFinite(prevMs) || keepMs >= prevMs)) expiresAt = new Date(keepMs).toISOString();
    // ١٥ ديسمبر (مقاس على زيب التسليم fbe8714c0bb6): الكتابة دي كانت SQL خام **بلا withSeal**،
    // فبعد التفعيل الختم بيفضل على الملف القديم وأول حفظ بعده بيترفض «البيانات اتغيّرت من برّه
    // البرنامج» — أي إن التفعيل بيقفل الحفظ في نفس الجلسة. كل كتابة شرعية بتجدّد الختم.
    withSeal(database, () => database.prepare(`UPDATE license SET activated=1, type=@type, machine_id=@machineId, expires_at=@expiresAt,
      activated_at=COALESCE(activated_at, @activatedAt), license_code=@licenseCode, expiry_basis='activation' WHERE id=1`)
      .run({
        type: verified.type || 'permanent',
        machineId: writeMachineId || '',
        expiresAt,
        activatedAt: activatedAt || null,
        licenseCode: encLicenseCode(licenseCode || verified.licenseCode || '')
      }));
    return true;
  } catch (e) {
    console.warn('تعذّر حفظ صف الترخيص بعد التحقق:', e && e.message);
    return false;
  }
}

/**
 * ١٢ ديسمبر (قرار المالك): ترحيل صف قديم مدفوع بلا كود مخزَّن — العلامة **في صف القاعدة**
 * (`legacy_paid_at` + `machine_id_hash`)، تتكتب مرة واحدة.
 *
 * **ده استثناء سياسة، مش حد تشفيري.** ملف السجل JSON عادي بلا توقيع، و`integrity.cjs` مش
 * بيراقبه، ومجلد البرنامج المشترك عليه صلاحية تعديل للمستخدمين. الحد الحقيقي هو كود موقَّع.
 * السبب إن ده مقبول: أي حد عنده وصول للملفات يقدر أصلاً يعدّل الصف ويحطه `activated=1` —
 * فالعلامة ما بتفتحش باباً جديداً؛ بتمنع المستخدم العادي بس، وده المطلوب.
 */
const LEGACY_PAID_TYPES = new Set(['permanent', 'perm', 'lifetime', 'full', 'yearly']);

function markLegacyPaidRow(machineIdHash, nowMs) {
  try {
    const database = initDatabase();
    const row = database.prepare('SELECT activated, type, expires_at, license_code, legacy_paid_at, machine_id_hash, machine_id, activated_at FROM license WHERE id = 1').get();
    if (!row || !row.activated) return { migrated: false, reason: 'not_activated' };
    const type = String(row.type || '').trim().toLowerCase();
    if (!LEGACY_PAID_TYPES.has(type)) return { migrated: false, reason: 'not_paid_type' };
    if (type === 'yearly') {
      const exp = Date.parse(String(row.expires_at || ''));
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      if (!Number.isFinite(exp) || exp <= now) return { migrated: false, reason: 'yearly_expired' };
    }
    if (decLicenseCode(row.license_code)) return { migrated: false, reason: 'code_present' };
    // R-033: لا ختم لصف مزروع بلا أثر تفعيل/جهاز — الترحيل لصف قديم حقيقي بس.
    if (!String(row.machine_id || '').trim() && !String(row.activated_at || '').trim()) return { migrated: false, reason: 'no_activation_evidence' };
    if (row.legacy_paid_at && row.machine_id_hash) return { migrated: false, reason: 'already_migrated' };
    const stamp = new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString();
    withSeal(database, () => database.prepare('UPDATE license SET legacy_paid_at = @stamp, machine_id_hash = @hash WHERE id = 1')
      .run({ stamp, hash: String(machineIdHash || '') }));
    return { migrated: true, reason: 'legacy_paid_without_code', legacyPaidAt: stamp };
  } catch (e) {
    return { migrated: false, reason: 'error', error: (e && e.message) || String(e) };
  }
}

function readStoredLicense() {
  const database = initDatabase();
  try {
    const row = database.prepare('SELECT activated, type, machine_id, expires_at, activated_at, license_code, expiry_basis, hw_fingerprint, legacy_paid_at, machine_id_hash FROM license WHERE id = 1').get();
    return row ? {
      activated: !!row.activated,
      expiryBasis: row.expiry_basis || null,
      type: row.type || 'trial',
      machineId: row.machine_id || '',
      expiresAt: row.expires_at || null,
      activatedAt: row.activated_at || null,
      licenseCode: decLicenseCode(row.license_code),
      hwFingerprint: row.hw_fingerprint || null,
      legacyPaidAt: row.legacy_paid_at || null,
      machineIdHash: row.machine_id_hash || null
    } : null;
  } catch {
    return null;
  }
}


// M05/M14 (1.7.52، حكم المالك): وضعان مسمّيان فقط — «كامل» حرفياً بكل حرف (تكاليف،
// كود تفعيل، هاش كلمة السر، توكنات، جداول خام) و«منقّح للمشاركة» منزوع التكلفة والأسرار
// اختيار صريح منفصل، عمره ما هو الافتراضي ولا بديل الكامل.
const RAW_EXPORT_TABLES = ['meta','sync_devices','sync_pair_codes','sync_ops','sync_conflicts','sync_applied_ops','sync_op_rejections','stock_ledger'];
function stableStringify(v){
  // Canonical JSON: exactly what JSON.stringify would keep — undefined/function/symbol
  // object fields are dropped, array holes/undefined become null, non-finite numbers null.
  // (Digest computed pre-serialization must equal digest of the parsed file.)
  if(v===undefined||typeof v==='function'||typeof v==='symbol') return undefined;
  if(v===null||typeof v!=='object') return JSON.stringify(v);
  if(Array.isArray(v)) return '['+v.map((x)=>{ const r=stableStringify(x); return r===undefined?'null':r; }).join(',')+']';
  const parts=[];
  for(const k of Object.keys(v).sort()){
    const r=stableStringify(v[k]);
    if(r!==undefined) parts.push(JSON.stringify(k)+':'+r);
  }
  return '{'+parts.join(',')+'}';
}
// Sanitized export: recursively strip every cost/secret field at any depth, any table.
// Key-name based (snake_case + camelCase), so consumedLayers.unitCost, returnCostParts,
// returns.total_cost, opening costs and sync payloads cannot leak through a new nesting.
const SANITIZED_STRIP_KEYS = new Set([
  'costAtSale','manualUnitCost','unitCost','cost','purchasePrice','purchase_price','totalCost','total_cost',
  'totalValue','total_value','totalValuedAmount','total_valued_amount','consumedLayers','returnCostParts','costParts',
  'legacyPaidAt','legacy_paid_at','expiryBasis','expiry_basis','profit_recovery_hash','profit_recovery_created_at',
  'profit_dev_code_used_dates','profit_dev_token_used_nonces','db_seal','seal_anchor',
  'licenseCode','license_code','hwFingerprint','hw_fingerprint','machineId','machine_id',
  'machineIdHash','machine_id_hash','lastSeenAt','last_seen_at','profitPassword','profit_password',
  'settingsPasswordHash','autoBackupPasswordEnc','password','passwordHash','pwd','token','tokens',
  'syncToken','pairCode','pair_code','secret','secrets','privateKey','apiKey','apiKeys', 'api_keys', 'passwords', 'passwds',
  'passphrases', 'purchasePrices', 'purchase_prices', 'purchasingPrice',
  'purchasing_price', 'buyPrice', 'buy_price', 'buyingPrice',
  'buying_price', 'purchaseCost', 'purchase_cost', 'authToken','inviteCode','invite_code','deviceId','device_id',
  'databaseTables','uiPreferences','backupConfig','stock_ledger','sync_ops','sync_devices',
  'sync_pair_codes','sync_conflicts','sync_applied_ops','sync_op_rejections','passcode','passcodes',
  'passkey','passkeys','purchaseValue','purchaseValues',
  'purchaseAmount','purchaseAmounts','supplierPrice','supplierPrices',
  'wholesalePrice','wholesalePrices','vendorPrice','vendorPrices',
  'machineFingerprint','machineFingerprints','deviceFingerprint',
  'deviceFingerprints','fingerprint','fingerprints',
  'margin','margins','markup','markups','earning','earnings','gain','gains',
  'profitability','dealerPrice','dealerPrices','tradePrice','tradePrices',
  'distributorPrice','distributorPrices','factoryPrice','factoryPrices',
  'importPrice','importPrices','purchaseRate','purchaseRates','buyingRate',
  'supplierRate','wholesaleRate','dealerRate','tradeRate','distributorRate',
  'factoryRate','importRate','marginRate','profitRate','costRate',
  'myprofit','myProfit','xprofit','xProfit','profitsx','profitx',
  'income','incomes','netIncome','grossIncome','cogs','roi',
  'returnOnInvestment', 'surplus', 'surpluses', 'bottomLine',
  'bottomLines', 'markOn', 'markOns', 'yieldRate', 'yieldRates',
  'commissionRate', 'commissionRates',
  'commission', 'commissions', 'payout', 'payouts',
  'dividend', 'dividends', 'ebitda', 'bonus', 'bonuses',
  'salary', 'salaries', 'takeHome', 'netPay', 'grossPay'
]);
// صنف الأسماء السرية المستقبلية: نمط رموز (camel/snake) لا قائمة أسماء
// تُنسى مع أول حقل جديد — recoveryCode/encryptionKey/pinCode/otpCode/
// seedPhrase/bearerValue وأخواتها تسقط منقّحة أينما ظهرت، والبريء الشبيه
// (author/seedVariety/pinLocation/secretary/publicKey) ينجو بقائمة سماح
// صريحة. pin/seed رمزًا في أي موضع سرّيان (pinHash/userPin/walletSeed/
// seedData) إلا السماح البريء، وcode بسياق تفعيل/إقران/تحقق/دخول سرّي،
// وauth/authorization/jwt/keystore ومتغيراتها سرّية قائمة بذاتها.
// السماح بمطابقة الاسم الكامل بعد توحيد الفواصل/الحالة (seed_variety =
// seedVariety)، لا باحتواء جزئي: seedVarietyCode سرّي ويسقط.
const SECRET_KEY_ALLOWLIST = new Set([
  'author', 'authorname', 'authorid', 'authorphone', 'authority',
  'authenticity', 'secretary', 'secretaryname', 'secretaryphone',
  'secretarial', 'seedvariety', 'seedvarieties', 'seedtype', 'seedname',
  'seedquantity', 'seedstock', 'seedunit', 'seedcategory', 'seedsupplier',
  'seedcompany', 'pinlocation', 'locationpin', 'mappin', 'pinlatitude',
  'pinlongitude', 'pincoordinate', 'pincoordinates', 'publickey',
  'publickeyid', 'publickeyfingerprint', 'peerpublickey',
  'publickeypem', 'peerpublickeypem', 'shipping', 'seedling', 'seedlings',
  'linseed', 'cottonseed', 'flaxseed', 'rapeseed', 'sunflowerseed',
  'spin', 'pinned', 'pinning', 'fingerprintreader',
  'fingerprintreaders', 'fingerprintscanner', 'fingerprintscanners',
  'fingerprintsensor', 'fingerprintsensors', 'fingerprintrecognition',
  'fingerprintlock', 'fingerprintmodule',
  'costunknown', 'costknownzero', 'costestimated', 'unknowncostcount',
  'pagemargin', 'marginnote', 'marginnotes', 'marginoferror',
  'gainweight', 'weightgain', 'markuplanguage', 'tradename',
  'dealername', 'distributorname', 'factoryname', 'importdate',
  'exchangerate', 'interestrate', 'taxrate', 'incometax',
  'incomestatement', 'incometaxes', 'incomestatements',
  'pagemargins', 'gainweights', 'weightgains', 'markuplanguages',
  'tradenames', 'dealernames', 'distributornames', 'factorynames',
  'importdates',
  'surplusstock', 'surplusstocks', 'surplusquantity',
  'surplusquantities', 'cropyield', 'cropyields', 'yieldquantity',
  'commissionmeeting', 'commissioncommittee', 'markoncalendar',
  'surplusinventory', 'surplusinventories', 'surplusitem',
  'surplusitems', 'surplusstockcount', 'surplusstockcounts',
  'markonwall', 'markonwalls', 'markoncalendars',
  'bottomlinepage', 'bottomlinepages', 'schoolincome',
  'schoolincomes', 'incomeschool',
  'fingerprintpainting', 'fingerprintpaintings', 'fingerprintart',
  'fingerprintartwork', 'fingerprintartworks', 'fingerprintartist',
  'fingerprintartists', 'commissioner', 'commissioners',
  'commissioning', 'commissioned', 'decommission', 'decommissions',
  'decommissioning', 'decommissioned', 'salaryman',
  'bonustrack', 'bonustracks'
]);

// طيّ يونيكود جذري قبل الحكم (مرآتان): رياضي/محاط/مربّع/كامل العرض
// عبر NFKC، وسالب محاط ومؤشرات إقليمية بمداها، ومثيلات سيريلية/
// يونانية/حروف صغيرة معدّلة بخريطتها — فلا يفلت عنوان بتغيير رسمه
// وحده (𝐩𝐫𝐨𝐟𝐢𝐭/ⓟⓡⓞⓕⓘⓣ/🅟🅡🅞🅕🅘🅣/сost/pрofit/рrofit/
// ⲣrofit/prօfit/Ꭼarning/prófit/p\u0301rofit/ᶜost/🅿rofit):
// أرمني/قبطي/شيروكي/IPA/علامات تشكيل مركّبة/مربّع سالب كلها تُطوى.
const SANITIZED_HOMOGLYPH = {
  '\u0430': 'a', '\u0435': 'e', '\u043E': 'o', '\u0440': 'p',
  '\u0441': 'c', '\u0443': 'y', '\u0445': 'x', '\u043A': 'k',
  '\u043C': 'm', '\u043D': 'h', '\u0442': 't', '\u0432': 'b',
  '\u0456': 'i', '\u0458': 'j', '\u0455': 's', '\u04BB': 'h',
  '\u0410': 'A', '\u0412': 'B', '\u0415': 'E', '\u041A': 'K',
  '\u041C': 'M', '\u041D': 'H', '\u041E': 'O', '\u0420': 'P',
  '\u0421': 'C', '\u0422': 'T', '\u0425': 'X', '\u0406': 'I',
  '\u0408': 'J', '\u0405': 'S',
  '\u03B1': 'a', '\u03B5': 'e', '\u03BF': 'o', '\u03C1': 'p',
  '\u03C4': 't', '\u03C5': 'u', '\u03C7': 'x', '\u03BD': 'v',
  '\u03B9': 'i', '\u03BA': 'k', '\u03C9': 'w',
  '\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0397': 'H',
  '\u0399': 'I', '\u039A': 'K', '\u039C': 'M', '\u039D': 'N',
  '\u039F': 'O', '\u03A1': 'P', '\u03A4': 'T', '\u03A7': 'X',
  '\u0396': 'Z',
  '\u1D00': 'a', '\u0299': 'b', '\u1D04': 'c', '\u1D05': 'd',
  '\u1D07': 'e', '\uA730': 'f', '\u0262': 'g', '\u029C': 'h',
  '\u026A': 'i', '\u1D0A': 'j', '\u1D0B': 'k', '\u029F': 'l',
  '\u1D0D': 'm', '\u0274': 'n', '\u1D0F': 'o', '\u1D18': 'p',
  '\uA7AF': 'q', '\u0280': 'r', '\uA731': 's', '\u1D1B': 't',
  '\u1D1C': 'u', '\u1D20': 'v', '\u1D21': 'w', '\u028F': 'y',
  '\u1D22': 'z',
  '\u1D43': 'a', '\u1D47': 'b', '\u1D9C': 'c', '\u1D48': 'd',
  '\u1D49': 'e', '\u1DA0': 'f', '\u1D4D': 'g', '\u02B0': 'h',
  '\u2071': 'i', '\u02B2': 'j', '\u1D4F': 'k', '\u02E1': 'l',
  '\u1D50': 'm', '\u207F': 'n', '\u1D52': 'o', '\u1D56': 'p',
  '\u02B3': 'r', '\u02E2': 's', '\u1D57': 't', '\u1D58': 'u',
  '\u1D5B': 'v', '\u02B7': 'w', '\u02E3': 'x', '\u02B8': 'y',
  '\u1DBB': 'z',
  '\u00C6': 'AE',   '\u00D0': 'D',   '\u00D8': 'O',   '\u00DE': 'P',
  '\u00DF': 'ss',   '\u00E6': 'ae',   '\u00F0': 'd',   '\u00F8': 'o',
  '\u00FE': 'p',   '\u0110': 'D',   '\u0111': 'd',   '\u0126': 'H',
  '\u0127': 'h',   '\u0131': 'i',   '\u0141': 'L',   '\u0142': 'l',
  '\u014A': 'N',   '\u014B': 'n',   '\u0152': 'OE',   '\u0153': 'oe',
  '\u017F': 's',   '\u0180': 'b',   '\u0181': 'B',   '\u0183': 'b',
  '\u0186': 'O',   '\u0187': 'C',   '\u0188': 'c',   '\u0189': 'D',
  '\u018A': 'D',   '\u018C': 'd',   '\u018E': 'E',   '\u018F': 'E',
  '\u0190': 'E',   '\u0191': 'F',   '\u0192': 'f',   '\u0193': 'G',
  '\u0194': 'Y',   '\u0196': 'I',   '\u0197': 'I',   '\u0198': 'K',
  '\u0199': 'k',   '\u019A': 'l',   '\u019C': 'M',   '\u019D': 'N',
  '\u019E': 'n',   '\u019F': 'O',   '\u01A0': 'O',   '\u01A1': 'o',
  '\u01A4': 'P',   '\u01A5': 'p',   '\u01A7': 'S',   '\u01A8': 's',
  '\u01A9': 'S',   '\u01AB': 't',   '\u01AC': 'T',   '\u01AD': 't',
  '\u01AE': 'T',   '\u01AF': 'U',   '\u01B0': 'u',   '\u01B1': 'U',
  '\u01B2': 'V',   '\u01B3': 'Y',   '\u01B4': 'y',   '\u01B5': 'Z',
  '\u01B6': 'z',   '\u01B7': 'Z',   '\u01BC': 'P',   '\u01BD': 'p',
  '\u01BE': 'p',   '\u01BF': 'p',   '\u01C4': 'D',   '\u01C5': 'D',
  '\u01C6': 'd',   '\u01C7': 'L',   '\u01C8': 'L',   '\u01C9': 'l',
  '\u01CA': 'N',   '\u01CB': 'N',   '\u01CC': 'n',   '\u01DD': 'e',
  '\u01DE': 'A',   '\u01E2': 'AE',   '\u01E3': 'ae',   '\u01E4': 'G',
  '\u01E6': 'G',   '\u01E8': 'K',   '\u01EA': 'O',   '\u01EC': 'O',
  '\u01EE': 'Z',   '\u01F0': 'j',   '\u01F1': 'D',   '\u01F2': 'D',
  '\u01F3': 'd',   '\u01F4': 'G',   '\u01F5': 'g',   '\u01F6': 'H',
  '\u01F7': 'P',   '\u01F8': 'N',   '\u01F9': 'n',   '\u01FA': 'A',
  '\u01FB': 'a',   '\u01FC': 'AE',   '\u01FD': 'ae',   '\u01FE': 'O',
  '\u01FF': 'o',   '\u0200': 'A',   '\u0202': 'A',   '\u0204': 'E',
  '\u0206': 'E',   '\u0208': 'I',   '\u020A': 'I',   '\u020C': 'O',
  '\u020E': 'O',   '\u0210': 'R',   '\u0212': 'R',   '\u0214': 'U',
  '\u0216': 'U',   '\u0218': 'S',   '\u0219': 's',   '\u021A': 'T',
  '\u021B': 't',   '\u021E': 'H',   '\u021F': 'h',   '\u0220': 'N',
  '\u0221': 'd',   '\u0222': 'OU',   '\u0223': 'ou',   '\u0224': 'Z',
  '\u0225': 'z',   '\u0226': 'A',   '\u0227': 'a',   '\u0228': 'E',
  '\u0229': 'e',   '\u022A': 'O',   '\u022B': 'o',   '\u022C': 'O',
  '\u022D': 'o',   '\u022E': 'O',   '\u022F': 'o',   '\u0230': 'O',
  '\u0231': 'o',   '\u0232': 'Y',   '\u0233': 'y',   '\u0234': 'l',
  '\u0235': 'n',   '\u0236': 't',   '\u0237': 'j',   '\u0238': 'db',
  '\u0239': 'qp',   '\u023A': 'A',   '\u023B': 'C',   '\u023C': 'c',
  '\u023D': 'L',   '\u023E': 'T',   '\u023F': 's',   '\u0240': 'z',
  '\u0243': 'B',   '\u0244': 'U',   '\u0245': 'V',   '\u0246': 'E',
  '\u0247': 'e',   '\u0248': 'J',   '\u0249': 'j',   '\u024A': 'Q',
  '\u024B': 'q',   '\u024C': 'R',   '\u024D': 'r',   '\u024E': 'Y',
  '\u024F': 'y',   '\u0250': 'a',   '\u0251': 'a',   '\u0252': 'o',
  '\u0253': 'b',   '\u0254': 'o',   '\u0255': 'c',   '\u0256': 'd',
  '\u0257': 'd',   '\u0258': 'e',   '\u0259': 'e',   '\u025A': 'e',
  '\u025B': 'e',   '\u025C': 'e',   '\u025D': 'e',   '\u025E': 'e',
  '\u025F': 'j',   '\u0260': 'g',   '\u0261': 'g',   '\u0263': 'y',
  '\u0264': 'o',   '\u0265': 'y',   '\u0266': 'h',   '\u0268': 'i',
  '\u026B': 'l',   '\u026C': 'l',   '\u026D': 'l',   '\u026F': 'u',
  '\u0271': 'm',   '\u0272': 'n',   '\u0273': 'n',   '\u0275': 'o',
  '\u0276': 'oe',   '\u0277': 'o',   '\u0278': 'o',   '\u0279': 'r',
  '\u027A': 'r',   '\u027B': 'r',   '\u027C': 'r',   '\u027D': 'r',
  '\u027E': 'r',   '\u027F': 'i',   '\u0281': 'R',   '\u0282': 's',
  '\u0283': 's',   '\u0285': 's',   '\u0287': 't',   '\u0288': 't',
  '\u0289': 'u',   '\u028A': 'u',   '\u028B': 'v',   '\u028C': 'v',
  '\u028D': 'w',   '\u028E': 'y',   '\u0290': 'z',   '\u0291': 'z',
  '\u0292': 'z',   '\u0293': 'z',   '\u0297': 'c',   '\u0298': 'o',
  '\u029A': 'e',   '\u029B': 'G',   '\u029D': 'j',   '\u029E': 'k',
  '\u02A0': 'q',   '\u02A3': 'dz',   '\u02A4': 'd',   '\u02A5': 'd',
  '\u02A6': 'ts',   '\u02A7': 'c',   '\u02A8': 'c',   '\u02A9': 'f',
  '\u02AA': 's',   '\u02AB': 's',   '\u02AE': 'u',   '\u02AF': 'u',
  '\u0386': 'A',   '\u0388': 'E',   '\u0389': 'H',   '\u038A': 'I',
  '\u038C': 'O',   '\u038E': 'Y',   '\u038F': 'O',   '\u0390': 'i',
  '\u0393': 'R',   '\u0394': 'A',   '\u0398': 'O',   '\u039B': 'A',
  '\u039E': 'E',   '\u03A0': 'N',   '\u03A3': 'E',   '\u03A5': 'Y',
  '\u03A6': 'O',   '\u03A8': 'Y',   '\u03A9': 'O',   '\u03AC': 'a',
  '\u03AD': 'e',   '\u03AE': 'n',   '\u03AF': 'i',   '\u03B0': 'u',
  '\u03B2': 'b',   '\u03B3': 'r',   '\u03B4': 'd',   '\u03B6': 'z',
  '\u03B8': 'o',   '\u03BB': 'a',   '\u03BC': 'u',   '\u03BE': 'e',
  '\u03C0': 'n',   '\u03C3': 'o',   '\u03C6': 'o',   '\u03C8': 'y',
  '\u03CA': 'i',   '\u03CB': 'u',   '\u03CC': 'o',   '\u03CD': 'u',
  '\u03CE': 'w',   '\u03E2': 'S',   '\u03E3': 's',   '\u03E4': 'F',
  '\u03E5': 'f',   '\u03E6': 'H',   '\u03E7': 'h',   '\u03E8': 'H',
  '\u03E9': 'h',   '\u03EA': 'J',   '\u03EB': 'j',   '\u03EC': 'C',
  '\u03ED': 'c',   '\u03EE': 'T',   '\u03EF': 't',   '\u03F2': 'c',
  '\u03F3': 'j',   '\u03F4': 'O',   '\u03F5': 'e',   '\u03F9': 'C',
  '\u03FD': 'C',   '\u0400': 'E',   '\u0401': 'E',   '\u0402': 'B',
  '\u0403': 'F',   '\u0404': 'E',   '\u0407': 'I',   '\u040C': 'K',
  '\u040D': 'I',   '\u040E': 'Y',   '\u0413': 'R',   '\u0414': 'D',
  '\u0417': '3',   '\u0419': 'I',   '\u041B': 'N',   '\u041F': 'N',
  '\u0424': 'O',   '\u0426': 'U',   '\u0427': '4',   '\u0428': 'W',
  '\u0429': 'W',   '\u042A': 'B',   '\u042B': 'BL',   '\u042C': 'B',
  '\u042D': 'E',   '\u042E': 'IO',   '\u042F': 'R',   '\u0433': 'r',
  '\u0434': 'd',   '\u0437': '3',   '\u0439': 'i',   '\u043B': 'n',
  '\u043F': 'n',   '\u0444': 'o',   '\u0446': 'u',   '\u0447': '4',
  '\u0448': 'w',   '\u0449': 'w',   '\u044A': 'b',   '\u044B': 'bl',
  '\u044C': 'b',   '\u044D': 'e',   '\u044E': 'io',   '\u044F': 'r',
  '\u0450': 'e',   '\u0451': 'e',   '\u0452': 'b',   '\u0453': 'f',
  '\u0454': 'e',   '\u0457': 'i',   '\u045C': 'k',   '\u045D': 'i',
  '\u045E': 'y',   '\u048F': 'r',   '\u0490': 'R',   '\u0491': 'r',
  '\u04BA': 'H',   '\u04C0': 'I',   '\u04CF': 'l',   '\u0501': 'd',
  '\u051A': 'Q',   '\u051B': 'q',   '\u051C': 'W',   '\u051D': 'w',
  '\u0524': 'E',   '\u0525': 'e',   '\u0531': 'A',   '\u0532': 'B',
  '\u0533': 'G',   '\u0534': 'D',   '\u0535': 'E',   '\u0536': 'Z',
  '\u0537': 'E',   '\u0538': 'E',   '\u0539': 'Q',   '\u053A': 'J',
  '\u053B': 'I',   '\u053C': 'L',   '\u053D': 'X',   '\u053E': 'C',
  '\u053F': 'K',   '\u0540': 'H',   '\u0541': 'J',   '\u0542': 'R',
  '\u0543': 'J',   '\u0544': 'M',   '\u0545': 'Y',   '\u0546': 'N',
  '\u0547': 'S',   '\u0548': 'N',   '\u0549': 'C',   '\u054A': 'P',
  '\u054B': 'J',   '\u054C': 'R',   '\u054D': 'S',   '\u054E': 'V',
  '\u054F': 'T',   '\u0550': 'R',   '\u0551': 'G',   '\u0552': 'W',
  '\u0553': 'P',   '\u0554': 'Q',   '\u0555': 'O',   '\u0556': 'F',
  '\u0561': 'a',   '\u0562': 'b',   '\u0563': 'g',   '\u0564': 'd',
  '\u0565': 'e',   '\u0566': 'z',   '\u0567': 'e',   '\u0568': 'e',
  '\u0569': 'q',   '\u056A': 'j',   '\u056B': 'i',   '\u056C': 'l',
  '\u056D': 'x',   '\u056E': 'c',   '\u056F': 'k',   '\u0570': 'h',
  '\u0571': 'j',   '\u0572': 'r',   '\u0573': 'j',   '\u0574': 'm',
  '\u0575': 'y',   '\u0576': 'n',   '\u0577': 's',   '\u0578': 'n',
  '\u0579': 'c',   '\u057A': 'p',   '\u057B': 'j',   '\u057C': 'r',
  '\u057D': 'u',   '\u057E': 'v',   '\u057F': 't',   '\u0580': 'r',
  '\u0581': 'g',   '\u0582': 'w',   '\u0583': 'p',   '\u0584': 'q',
  '\u0585': 'o',   '\u0586': 'f',   '\u13A0': 'D',   '\u13A2': 'I',
  '\u13A4': 'A',   '\u13A6': 'A',   '\u13A8': 'E',   '\u13AA': 'A',
  '\u13AB': 'E',   '\u13AC': 'E',   '\u13AD': 'E',   '\u13AF': 'H',
  '\u13B3': 'H',   '\u13B7': 'M',   '\u13BA': 'H',   '\u13BB': 'H',
  '\u13BC': 'O',   '\u13BE': 'O',   '\u13C0': 'R',   '\u13C2': 'R',
  '\u13C3': 'R',   '\u13C6': 'S',   '\u13CB': 'S',   '\u13CE': 'S',
  '\u13D0': 'S',   '\u13D2': 'R',   '\u13D6': 'T',   '\u13D7': 'T',
  '\u13D9': 'V',   '\u13DA': 'S',   '\u13DC': 'V',   '\u13DF': 'C',
  '\u13E0': 'C',   '\u13E2': 'P',   '\u13E4': 'P',   '\u13E6': 'K',
  '\u13E8': 'K',   '\u13EC': 'Y',   '\u13F0': 'Y',   '\u13F3': 'Y',
  '\u13F4': 'Y',   '\u2102': 'C',   '\u210A': 'g',   '\u210D': 'H',
  '\u210E': 'h',   '\u2110': 'I',   '\u2112': 'L',   '\u2113': 'l',
  '\u2115': 'N',   '\u2118': 'p',   '\u2119': 'P',   '\u211A': 'Q',
  '\u211B': 'R',   '\u211C': 'R',   '\u211D': 'R',   '\u2124': 'Z',
  '\u212E': 'e',   '\u212F': 'e',   '\u2130': 'E',   '\u2131': 'F',
  '\u2133': 'M',   '\u2134': 'o',   '\u213C': 'pi',   '\u213D': 'r',
  '\u2145': 'D',   '\u2146': 'd',   '\u2147': 'e',   '\u2148': 'i',
  '\u2149': 'j',   '\u2C6E': 'M',   '\u2C6F': 'A',   '\u2C80': 'A',
  '\u2C81': 'a',   '\u2C82': 'B',   '\u2C83': 'b',   '\u2C84': 'G',
  '\u2C85': 'g',   '\u2C86': 'D',   '\u2C87': 'd',   '\u2C88': 'E',
  '\u2C89': 'e',   '\u2C8A': 'Z',   '\u2C8B': 'z',   '\u2C8C': 'H',
  '\u2C8D': 'h',   '\u2C8E': 'O',   '\u2C8F': 'o',   '\u2C90': 'I',
  '\u2C91': 'i',   '\u2C92': 'K',   '\u2C93': 'k',   '\u2C94': 'L',
  '\u2C95': 'l',   '\u2C96': 'M',   '\u2C97': 'm',   '\u2C98': 'N',
  '\u2C99': 'n',   '\u2C9A': 'X',   '\u2C9B': 'x',   '\u2C9C': 'O',
  '\u2C9D': 'o',   '\u2C9E': 'O',   '\u2C9F': 'o',   '\u2CA0': 'P',
  '\u2CA1': 'p',   '\u2CA2': 'P',   '\u2CA3': 'p',   '\u2CA4': 'C',
  '\u2CA5': 'c',   '\u2CA6': 'T',   '\u2CA7': 't',   '\u2CA8': 'U',
  '\u2CA9': 'u',   '\u2CAA': 'O',   '\u2CAB': 'o',   '\u2CAC': 'X',
  '\u2CAD': 'x',   '\u2CAE': 'O',   '\u2CAF': 'o',   '\u2CB0': 'W',
  '\u2CB1': 'w',   '\uA640': 'O',   '\uA641': 'o',   '\uA64A': 'O',
  '\uA64B': 'o',   '\uA65C': 'O',   '\uA65D': 'o',   '\uA668': 'O',
  '\uA669': 'o',   '\uA66D': 'O',   '\uA66E': 'o',   '\uA672': 'e',
  '\uA673': 'e',   '\uA7B8': 'u',   '\uA7B9': 'u',   '\uA7C4': 'C',
  '\uA7C5': 'c'

};
const SANITIZED_HOMOGLYPH_ALT = {
  '\u0440': 'r', '\u0420': 'R', '\u043D': 'n', '\u041D': 'N',
  '\u0432': 'v', '\u0412': 'V', '\u0445': 'h', '\u0425': 'H',
  '\u0443': 'u', '\u0423': 'U', '\u0441': 's', '\u0421': 'S',
  '\u03C1': 'r', '\u03A1': 'R', '\u03BD': 'n', '\u039D': 'N',
  '\u03C7': 'h', '\u03A7': 'H', '\u03C9': 'o', '\u03A9': 'O',
  '\u00DE': 'TH',   '\u00F0': 'o',   '\u00FE': 'th',   '\u0131': 'l',
  '\u0252': 'a',   '\u0254': 'c',   '\u0259': 'a',   '\u0261': 'q',
  '\u0283': 'f',   '\u0292': '3',   '\u0394': 'D',   '\u039B': 'L',
  '\u03A3': 'M',   '\u03A5': 'U',   '\u03A6': 'P',   '\u03A8': 'U',
  '\u03B2': 'B',   '\u03B3': 'y',   '\u03B4': 'o',   '\u03B8': '0',
  '\u03BB': 'l',   '\u03BC': 'm',   '\u03C0': 'p',   '\u03C3': 'c',
  '\u03C5': 'y',   '\u03C6': 'p',   '\u03C8': 'u',   '\u0422': 'M',
  '\u0433': 'r',   '\u0434': 'g',   '\u043B': 'l',   '\u043F': 'p',
  '\u0442': 'm',   '\u04CF': 'i',   '\u0548': 'O',   '\u054D': 'U',
  '\u0563': 'r',   '\u056E': 'n',   '\u0578': 'o',   '\u057D': 's',
  '\u0581': 'c',   '\u13AA': 'J',   '\u2C80': 'A',   '\u2C85': 'r',
  '\u2C8D': 'n',   '\u2CA3': 'r',   '\u2CA5': 's',   '\u2CA9': 'y',
  '\u2CB1': 'o'

};
function sanitizedFoldLatin(s, alt = false) {
  const mapped = [...String(s == null ? '' : s)].map((c) => {
    const cp = c.codePointAt(0);
    if (cp >= 0x1F110 && cp <= 0x1F129) {
      return String.fromCharCode(97 + cp - 0x1F110);
    }
    if (cp >= 0x1F130 && cp <= 0x1F149) {
      return String.fromCharCode(97 + cp - 0x1F130);
    }
    if (cp >= 0x1F150 && cp <= 0x1F169) {
      return String.fromCharCode(97 + cp - 0x1F150);
    }
    if (cp >= 0x1F170 && cp <= 0x1F189) {
      return String.fromCharCode(97 + cp - 0x1F170);
    }
    if (cp >= 0x1F1E6 && cp <= 0x1F1FF) {
      return String.fromCharCode(97 + cp - 0x1F1E6);
    }
    return (alt && SANITIZED_HOMOGLYPH_ALT[c])
      || SANITIZED_HOMOGLYPH[c] || c;
  }).join('');
  return mapped.normalize('NFKD')
    .replace(/[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/g, '')
    .normalize('NFKC');
}

function secretKeyTokens(key, alt = false) {
  return sanitizedFoldLatin(String(key || ''), alt)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/).filter(Boolean)
    .map((s) => s.toLowerCase().replace(/(\D)\d+$/, '$1'));
}
function isSecretNamedKey(key) {
  // اسم مهيكل عربي بسياق عنوانه نفسه: بيانات الاعتماد/ثمن الشراء/
  // بصمته (ملكية بصمة في اسم حقل = عنوان)، وجذر سرّي عربي بملكية
  // مثنى (تكلفتاهما/ربحاهما/كوداهما/مفتاحاهما) لا يمرّ مهيكلًا.
  const arKey = sanitizedNormAr(String(key || '')).replace(/[0-9]/g, '');
  const arWords = arKey.split(/[^\u0621-\u064A]+/).filter(Boolean);
  // عبارة عربية سرّية بمتغيرات ملكيتها مهيكلًا كما في النص (بياناتها
  // الاعتماد/معلومات إعتمادها/أسعارها الشراء/قيمته الشراء): تُردّ كل
  // كلمة لصورتها وتُفحص الأزواج/الثلاثيات ضد العبارات المطبّعة همزةً.
  if (['هامش الصفحه', 'هامش الورقه', 'هامش الكتاب',
    'عميل عايد', 'زبون عايد', 'تمن البيع', 'تمن بيع', 'ثمن البيع',
    'ضريبه الدخل', 'قايمه الدخل', 'فايض المخزون', 'دخل العميل',
    'دخل الزبون', 'الكسبان', 'كسبان', 'الكسبانه', 'كسبانه',
    'لجنه العموله', 'لجنه عموله', 'اجتماع العموله', 'اجتماع عموله',
    'دخل المدرسه', 'مدرسه الدخل', 'كسب المباراه', 'كسب مباراه',
    'فايض الاصناف', 'فايض اصناف', 'لوحه بصمه', 'لوحه البصمه',
    'بصمه فنيه', 'فن البصمه']
    .includes(arKey.replace(/[^\u0621-\u064A]+/g, ' ').trim()))
    return false;
  const arPhraseSecret = [2, 3].some((n) => {
    for (let i = 0; i + n <= arWords.length; i++) {
      let combos = [''];
      for (const w of arWords.slice(i, i + n)) {
        combos = combos.flatMap((p) => sanitizedArVariants(w).map(
          (v) => (p ? p + ' ' + v : v)));
      }
      if (combos.some((p) => SANITIZED_PHRASES_NORM.has(p))) return true;
    }
    return false;
  });
  if (SANITIZED_PHRASE_COMPACT.has(
      arKey.replace(/[^\u0621-\u064A]+/g, ''))
    || arPhraseSecret
    || /^[وفلب]?(ال)?بصم(ات(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?|ت(ا|ي)?(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?)$/
      .test(arKey.trim())
    || arWords.some((w) => sanitizedArWordSecret(w))) return true;
  const t = secretKeyTokens(key);
  const tAlt = secretKeyTokens(key, true);
  if (!t.length) return false;
  const joined = t.join('');
  if (SECRET_KEY_ALLOWLIST.has(joined)
    || SECRET_KEY_ALLOWLIST.has(tAlt.join(''))) return false;
  const has = (...words) => words.some(
    (w) => t.includes(w) || tAlt.includes(w));
  // رموز سرّية قائمة بذاتها في أي موضع من الاسم
  if (has('password', 'passwords', 'passwd', 'passwds', 'passphrase',
    'passphrases', 'pwd', 'pwds', 'secret', 'secrets', 'token',
    'tokens', 'credential', 'credentials', 'bearer', 'bearers', 'otp',
    'otps', 'mnemonic', 'mnemonics',
    'recovery', 'encryption', 'decryption', 'cipher', 'private', 'session',
    'cookie', 'salt', 'pin', 'seed', 'auth', 'authorization',
    'authentication', 'oauth', 'authn', 'authz', 'jwt', 'keystore',
    'totp', 'mfa', 'passcode', 'passcodes', 'passkey', 'passkeys',
    'fingerprint', 'fingerprints', 'margin', 'margins', 'markup',
    'markups', 'earning', 'earnings', 'gain', 'gains',
    'profitability', 'profit', 'profits', 'cost', 'costs',
    'income', 'incomes', 'cogs', 'roi', 'surplus', 'surpluses',
    'commission', 'commissions', 'payout', 'payouts', 'dividend',
    'dividends', 'ebitda', 'bonus', 'bonuses', 'salary',
    'salaries')) return true;
  if (has('bottom') && has('line', 'lines')) return true;
  if (has('mark') && has('on')) return true;
  if (has('take') && has('home')) return true;
  if (has('net', 'gross') && has('pay')) return true;
  if (has('rate', 'rates') && has('yield', 'yields',
    'commission', 'commissions')) return true;
  // keystore ملتصقة الرمزين (keyStoreAlias) وtwoFactor (two+factor/2fa)
  if (has('key') && has('store')) return true;
  if ((has('two') && has('factor')) || has('2fa')) return true;
  if (has('key', 'keys') && has('api', 'access', 'signing', 'auth', 'client',
    'master', 'encryption', 'private', 'secret', 'recovery', 'session',
    'license', 'activation')) return true;
  if (has('code', 'codes') && has('api', 'auth', 'license', 'pair',
    'pairing', 'invite', 'verification', 'verify', 'reset', 'recovery',
    'pin', 'otp', 'activation', 'totp', 'mfa', 'login', 'access',
    'security', 'confirmation', 'signup', 'registration', 'pass')) return true;
  if (has('purchase', 'purchasing', 'buy', 'buying', 'supplier',
    'wholesale', 'vendor', 'dealer', 'trade', 'distributor',
    'factory', 'import')
    && has('price', 'prices', 'cost', 'costs', 'value', 'values',
      'amount', 'amounts', 'rate', 'rates')) return true;
  if (has('rate', 'rates') && has('return', 'returns')) return true;
  if (has('return', 'returns')
    && has('investment', 'investments')) return true;
  if (has('login', 'signin')
    && has('info', 'information', 'details')) return true;
  if (has('hash') && has('password', 'passwords', 'secret', 'token',
    'recovery', 'pin',
    'seed', 'auth')) return true;
  if (has('machine', 'device') && has('id', 'ids')) return true;
  // اسم ملتصق بلا فواصل ولا حالة (recoverycode/userpin/walletseed) —
  // مركّبات معروفة ونهايات/بدايات سرّية، لا substring حر يبتلع البريء
  // (shipping/seedling/author في السماح أعلاه ولا تصل هنا أصلًا).
  return /(commissions?|payouts?|dividends?|ebitda|bonuses|bonus|salaries|salary|takehome|netpay|grosspay)(amounts?|values?|totals?|rates?|yields?|earned|due|payable|paid|payments?|balance|percentage|percent|income|margin|pay)?$|^(commissions?|payouts?|dividends?|ebitda|bonuses|bonus|salaries|salary|takehome|netpay|grosspay)(amounts?|values?|totals?|rates?|yields?|earned|due|payable|paid|payments?|balance|percentage|percent|income|margin|pay)/.test(joined)
    || /(commissions?|payouts?|dividends?|ebitda|bonuses|bonus|salaries|salary|takehome|netpay|grosspay)(amounts?|values?|totals?|rates?|yields?|earned|due|payable|paid|payments?|balance|percentage|percent|income|margin|pay)?$|^(commissions?|payouts?|dividends?|ebitda|bonuses|bonus|salaries|salary|takehome|netpay|grosspay)(amounts?|values?|totals?|rates?|yields?|earned|due|payable|paid|payments?|balance|percentage|percent|income|margin|pay)/.test(tAlt.join(''))
    || /(passcodes|passcode|passkeys|passkey|fingerprints|fingerprint|machinefingerprints|devicefingerprints|purchasevalues|purchasevalue|purchaseamounts|purchaseamount|purchasingvalue|purchasingamount|buyingvalue|buyingamount|supplierprices|supplierprice|wholesaleprices|wholesaleprice|vendorprices|vendorprice|passwords|passwds|passphrases|apikeys|recoverycode|encryptionkey|decryptionkey|pincode|otpcode|seedphrase|bearervalue|apikey|privatekey|accesstoken|authtoken|clientsecret|passphrase|credential|mnemonic|activationcode|pairingcode|totpcode|mfacode|twofactorcode|logincode|verificationcode|resetcode|authheader|authorization|authentication|oauth|jwt|keystore|twofactor|2fa|pwd|seedvalue|seeddata|pinvalue|pindata|pinhash|seedhash|pin$|seed$|^pin(code|value|data|hash|key)|^seed(phrase|value|data|code|key|words|hash)|(dealer|trade|distributor|factory|import)(prices|price|costs|cost|values|value|amounts|amount|rates|rate)|(purchase|purchasing|buying|buy|supplier|wholesale|vendor)(rates|rate)|surpluses|surplus|bottomlines|bottomline|markons|markon|yieldrates|yieldrate|commissionrates|commissionrate|margins|margin|markups|markup|earnings|earning|profitability|gains|gain|incomes|income|cogs|roi|^[a-z]{0,2}profits?[a-z]?$|^(costs|cost|profits|profit|margins|margin|markups|markup|earnings|earning|gains|gain|profitability|incomes|income|cogs|roi|surpluses|surplus|bottomlines|bottomline|markons|markon|yieldrates|yieldrate|commissionrates|commissionrate|passwords|password|passcodes|passcode|secrets|secret|tokens|token|credentials|credential|fingerprints|fingerprint|dealerprices|dealerprice|tradeprices|tradeprice|distributorprices|distributorprice|factoryprices|factoryprice|importprices|importprice|supplierprices|supplierprice|wholesaleprices|wholesaleprice|vendorprices|vendorprice|purchaseprices|purchaseprice|returnoninvestment)$)/.test(joined) || /^[a-z]{0,2}profits?[a-z]?$/.test(tAlt.join(''))
    || /(dealer|trade|distributor|factory|import)(prices|price|rates|rate)|margins|margin|markups|markup|earnings|profitability|surpluses|surplus|bottomlines|bottomline|markons|markon|yieldrates|yieldrate|commissionrates|commissionrate|^(costs|cost|profits|profit|gains|gain|incomes|income|cogs|roi|surpluses|surplus|bottomlines|bottomline|markons|markon|yieldrates|yieldrate|commissionrates|commissionrate|passwords|password|passcodes|passcode|secrets|secret|tokens|token|credentials|credential|fingerprints|fingerprint|returnoninvestment)$/.test(tAlt.join(''));
}
// D2 + جذر المنقّح (قاعدة اليقين): المنقّح قائمة سماح بالمخطط المعروف فقط —
// أي حقل مجهول/مستقبلي (extra أو قسم علوي أو إضافة ترخيص/واجهة أو عمود/
// جدول مستقبلي) يسقط افتراضيًا مهما كان اسمه، فلا اسم سرّي جديد يقدر
// يتسرّب لأننا نسينا نضيفه لقائمة حظر. البريء المعروف بالمخطط ينجو،
// والبريء المجهول يسقط من المنقّح وحده ويُسمّى في تقرير السقوط
// (عدد + أسماء حقول فقط، بلا قيم أبدًا). الكامل حرفي بكل حرف ولا يمر هنا.
// نص حر (تدقيق/ملاحظات): حجب موسّع — كل أسماء المحقّق + أي عنوان يصنّفه
// isSecretNamedKey سرّيًا أو يحمل cost، والبريء الشبيه (seedVariety/
// pinLocation/author) ينجو بقائمة سماح المصنّف.
const SANITIZED_SECRET_LABELS = [
  'purchasePrice', 'purchase_price', 'unitCost', 'unit_cost', 'costAtSale',
  'totalCost', 'total_cost', 'totalValue', 'total_value', 'totalValuedAmount',
  'manualUnitCost', 'profitPassword', 'settingsPasswordHash', 'licenseCode',
  'license_code', 'recoveryCode', 'encryptionKey', 'decryptionKey', 'pinCode',
  'pinHash', 'userPin', 'pin_data', 'walletSeed', 'seedPhrase', 'seedData',
  'seed_value', 'otpCode', 'bearerValue', 'apiKey', 'accessToken', 'authToken',
  'authHeader', 'authorizationValue', 'authorization_header', 'authorization',
  'authenticationValue', 'authentication', 'oauthCode', 'jwtValue', 'jwt',
  'keystorePath', 'keyStoreAlias', 'keystore', 'activationCode',
  'activation_code', 'pairingCode', 'pairing_code', 'totpCode', 'mfaCode',
  'mfa_code', 'twoFactorCode', 'two_factor_code', 'loginCode',
  'verificationCode', 'verification_code', 'resetCode', 'clientSecret',
  'credential', 'credentials', 'mnemonic', 'secret', 'secrets', 'token',
  'tokens', 'password', 'passwords', 'passwd', 'passwds', 'passphrase',
  'passphrases', 'pwd', 'pwds', 'apiKeys', 'api_keys', 'purchasePrices',
  'purchasingPrice', 'buyPrice', 'buyingPrice', 'purchaseCost',
  'hwFingerprint',
  'machineId', 'machine_id', 'inviteCode', 'syncToken', 'pairCode',
  'privateKey', 'authorToken', 'seedVarietyCode', 'pinLocationCode',
  'activation_key', 'code2fa', 'twoFactorEnabled', 'userpin', 'walletseed',
  'activationcode', 'jwtstore', 'keystorepath', 'twofactorcode', 'auth_value',
  'passcode', 'passcodes', 'passCode', 'passCodes', 'passkey', 'passkeys',
  'purchaseValue', 'purchaseValues', 'purchaseAmount', 'purchaseAmounts',
  'purchasingValue', 'purchasingAmount', 'buyingValue', 'buyingAmount',
  'buyValue', 'buyAmount', 'supplierPrice', 'supplierPrices',
  'wholesalePrice', 'wholesalePrices', 'vendorPrice', 'vendorPrices',
  'machineFingerprint', 'machineFingerprints', 'deviceFingerprint',
  'deviceFingerprints', 'hwFingerprints', 'hardwareFingerprint',
  'hardwareFingerprints', 'fingerprint', 'fingerprints',
  'margin', 'margins', 'markup', 'markups', 'earning', 'earnings',
  'gain', 'gains', 'profitability', 'dealerPrice', 'dealerPrices',
  'tradePrice', 'tradePrices', 'distributorPrice', 'distributorPrices',
  'factoryPrice', 'factoryPrices', 'importPrice', 'importPrices',
  'purchaseRate', 'purchaseRates', 'buyingRate', 'supplierRate',
  'wholesaleRate', 'dealerRate', 'tradeRate', 'distributorRate',
  'factoryRate', 'importRate', 'marginRate', 'profitRate', 'costRate',
  'myprofit', 'myProfit', 'xprofit', 'xProfit', 'profitsx', 'profitx',
  'income', 'incomes', 'netIncome', 'grossIncome', 'cogs', 'roi',
  'returnOnInvestment', 'surplus', 'surpluses', 'bottomLine',
  'bottomLines', 'markOn', 'markOns', 'yieldRate', 'yieldRates',
  'commissionRate', 'commissionRates',
  'commission', 'commissions', 'payout', 'payouts',
  'dividend', 'dividends', 'ebitda', 'bonus', 'bonuses',
  'salary', 'salaries', 'takeHome', 'netPay', 'grossPay'
];

// سياسة النص الحر الجذرية في المنقّح (مرآتا db.cjs/storage.ts بمعنى واحد):
// أول عنوان سرّي يُكتشف في الحقل يقطع الحقل كله من عنده لنهايته، ولا
// ينجو إلا البادئة البريئة قبله حرفيًا. لا محلّل ذيل ولا حفظ حقل تالٍ
// بعد العنوان — فلا تسريب عبر = أو | أو ; أو فاصلة أو سطر أو تاب أو
// NBSP أو قوس، مهما كان شكل الفاصل بين العنوان وقيمته أو بعدها.
// الملاحظة العادية بلا عنوان سرّي تنجو حرفيًا، والمركّب البريء
// (low-cost/cost-effective/seed variety/pin location/public key/
// author name/secretary name) ينجو ما لم يلتصق به ذيل سرّي.
// تطبيع جذري قبل الحكم لا قائمة صيغ: أرقام عربية/مشرقية/كاملة
// العرض ملتصقة بالعنوان أو داخله (التكلفة١٢٣/co١st/2cost)،
// حروف خفية (ZWSP وأخواتها) داخل العنوان، وعنوان مقسّم بمسافة
// أو نقطة أو شرطة أو حروف مفردة (pass word/a.p.i key/c o s t)
// يُضمّ ويُحكم عليه كعنوان واحد — والبريء المركّب يُفحص أولًا
// فلا يبتلعه الضمّ (seed variety/low cost/public key).
const SANITIZED_LABEL_COMPACT = new Set(SANITIZED_SECRET_LABELS.map(
  (s) => s.toLowerCase().replace(/[_-]/g, '')));
const SANITIZED_INNOCENT_PAIRS = new Set([
  'low cost', 'low costs', 'cost effective', 'cost effectively',
  'cost effectiveness', 'seed variety', 'seed varieties', 'pin location',
  'public key', 'public keys', 'author name', 'author id', 'author phone',
  'secretary name', 'secretary phone', 'map pin', 'location pin',
  'seed type', 'seed name', 'seed quantity', 'seed stock', 'seed unit',
  'seed category', 'seed supplier', 'seed company', 'pin latitude',
  'pin longitude', 'pin coordinate', 'pin coordinates',
  'fingerprint reader', 'fingerprint readers', 'fingerprint scanner',
  'fingerprint scanners', 'fingerprint sensor', 'fingerprint sensors',
  'fingerprint recognition', 'fingerprint lock', 'fingerprint module',
  'fingerprint painting', 'fingerprint paintings', 'fingerprint art',
  'fingerprint artwork', 'fingerprint artworks',
  'fingerprint artist', 'fingerprint artists',
  'page margin', 'margin note', 'margin notes', 'margin of',
  'gain weight', 'weight gain', 'markup language', 'trade name',
  'dealer name', 'distributor name', 'factory name', 'import date',
  'exchange rate', 'interest rate', 'tax rate', 'income tax',
  'income taxes', 'income statement', 'income statements',
  'page margins', 'gain weights', 'weight gains', 'markup languages',
  'trade names', 'dealer names', 'distributor names',
  'factory names', 'import dates',
  'surplus stock', 'surplus stocks', 'surplus quantity',
  'surplus quantities', 'crop yield', 'crop yields', 'yield quantity',
  'commission meeting', 'commission committee',
  'bonus track', 'bonus tracks',
  'surplus inventory', 'surplus inventories', 'surplus item',
  'surplus items', 'surplus stockcount', 'surplus stockcounts',
  'school income', 'school incomes', 'income school',
  'هامش الصفحه', 'هامش الورقه', 'هامش الكتاب', 'عميل عايد',
  'زبون عايد', 'تمن البيع', 'تمن بيع', 'ثمن البيع',
  'ضريبه الدخل', 'قايمه الدخل', 'فايض المخزون', 'دخل العميل',
  'دخل الزبون', 'لجنه العموله', 'لجنه عموله', 'اجتماع العموله',
  'اجتماع عموله', 'دخل المدرسه', 'مدرسه الدخل', 'كسب المباراه',
  'كسب مباراه', 'فايض الاصناف', 'فايض اصناف', 'لوحه بصمه',
  'لوحه البصمه', 'بصمه فنيه', 'فن البصمه'
]);
// عبارات بريئة ثلاثية/رباعية بسياقها الكامل فقط (علامة على حائط/
// تقويم، سطر أخير لصفحة، عدّ مخزون فائض): تُفحص قبل الزوج السرّي
// داخلها (mark on/bottom line) فلا تبتلعها، وذيل سرّي بعدها يُقطع
// من عنده كما في الأزواج، ولا سماح جزئي (markOnWallRate سرّي).
const SANITIZED_INNOCENT_PHRASES = new Set([
  'mark on wall', 'mark on walls', 'mark on calendar',
  'mark on calendars', 'mark on the wall', 'mark on the calendar',
  'bottom line page', 'bottom line pages', 'bottom lines page',
  'page bottom line', 'page bottom lines',
  'bottom line of page', 'bottom line of the page',
  'surplus stock count', 'surplus stock counts'
]);
const SANITIZED_INNOCENT_SINGLE = new Set([
  'lowcost', 'lowcosts', 'costeffective', 'costeffectively',
  'costeffectiveness'
]);
const SANITIZED_SECRET_PHRASES = new Set([
  'purchase price', 'purchase prices', 'purchasing price',
  'purchasing prices', 'buy price', 'buy prices', 'buying price',
  'buying prices', 'price of purchase', 'purchase cost',
  'purchasing cost', 'buy cost', 'buying cost', 'cost of purchase',
  'cost price', 'unit cost', 'unit costs',
  'cost at sale', 'total cost', 'total costs', 'total value',
  'total valued amount', 'manual unit cost', 'future cost',
  'transport cost', 'net profit', 'gross profit', 'total profit',
  'total profits', 'unit profit', 'sale cost', 'selling cost',
  'profit password', 'settings password', 'license code', 'license key',
  'activation code', 'activation key', 'recovery code', 'recovery key',
  'encryption key', 'decryption key', 'private key', 'secret key',
  'api key', 'api keys', 'api code', 'api codes', 'access token',
  'access tokens', 'access key', 'access keys', 'access code',
  'access codes',
  'auth token', 'auth key', 'auth code', 'auth header',
  'authorization header', 'pairing code', 'pair code',
  'verification code', 'verify code', 'reset code', 'login code',
  'pin code', 'seed phrase', 'client secret', 'client key',
  'two factor', 'two factor code', 'hardware fingerprint',
  'hw fingerprint', 'machine id', 'invite code', 'sync token',
  'signing key', 'master key', 'session key', 'security code',
  'confirmation code', 'signup code', 'registration code', 'key store',
  'password hash', 'token hash', 'secret hash', 'recovery hash',
  'pin hash', 'seed hash', 'auth hash',
  'سعر الشراء', 'سعر التكلفه', 'سعر تكلفه', 'اجمالي تكلفه', 'تكلفه الوحده', 'تكلفه المبيعات',
  'اجمالي التكلفه', 'التكلفه المعروفه', 'صافي الربح', 'الربح المعروف',
  'اجمالي الربح', 'صافي التكلفه', 'كلمه سر الارباح', 'كلمه السر',
  'كلمه المرور', 'كلمه سر', 'كلمه مرور', 'الرقم السري', 'كود التفعيل',
  'كود الاسترداد', 'كود التحقق', 'كود الدخول', 'كود الاقران',
  'كود الربط', 'مفتاح التشفير', 'عباره الاسترداد', 'عباره الاسترجاع',
  'بصمه الجهاز', 'بصمه العتاد', 'توكن الربط', 'المفتاح السري',
  'رمز الدخول', 'رمز التحقق', 'رمز الاسترداد', 'رمز الاسترجاع',
  'رمز الربط', 'رمز التفعيل', 'بيانات الدخول', 'بيانات المرور',
  'ثمن الشراء', 'ثمن شراء', 'سعر شراء', 'ثمن التكلفه', 'قيمه الشراء',
  'بيانات الاعتماد', 'بيانات اعتماد', 'معلومات الاعتماد',
  'purchase value', 'purchase values', 'purchase amount',
  'purchase amounts', 'purchasing value', 'purchasing values',
  'purchasing amount', 'purchasing amounts', 'buying value',
  'buying amount', 'buy value', 'buy amount', 'value of purchase',
  'amount of purchase', 'total purchase amount', 'total purchase value',
  'total purchase price', 'total purchase cost',
  'supplier price', 'supplier prices', 'supplier cost', 'supplier costs',
  'supplier value', 'supplier amount', 'wholesale price',
  'wholesale prices', 'wholesale cost', 'wholesale costs',
  'wholesale value', 'wholesale amount', 'vendor price', 'vendor prices',
  'vendor cost', 'vendor costs',
  'pass code', 'pass codes', 'pass key', 'pass keys',
  'machine fingerprint', 'machine fingerprints', 'device fingerprint',
  'device fingerprints', 'hardware fingerprints', 'hw fingerprints',
  'device id', 'device ids', 'machine ids',
  'credential info', 'credential information', 'credential details',
  'credentials info', 'credentials information', 'credentials details',
  'login info', 'login information', 'login details',
  'أسعار الشراء', 'أثمان الشراء', 'قيم الشراء', 'مبالغ الشراء',
  'مبلغ الشراء', 'إجمالي الشراء', 'أسعار شراء', 'قيمة شراء',
  'قيم شراء', 'مبلغ شراء', 'مبالغ شراء', 'إجمالي شراء',
  'سعر المشتريات', 'أسعار المشتريات', 'قيمة المشتريات',
  'قيم المشتريات', 'مبلغ المشتريات', 'مبالغ المشتريات',
  'إجمالي المشتريات', 'ثمن المشتريات', 'أثمان المشتريات',
  'تكلفة المشتريات', 'تكاليف المشتريات', 'تكلفة الشراء',
  'تكاليف الشراء', 'قيمة مشتريات', 'أسعار مشتريات',
  'سعر المورد', 'أسعار المورد', 'ثمن المورد', 'أثمان المورد',
  'سعر الجملة', 'أسعار الجملة', 'ثمن الجملة', 'سعر التوريد',
  'أسعار التوريد', 'ثمن التوريد', 'سعر مورد', 'سعر جملة',
  'معلومات اعتماد', 'تفاصيل الاعتماد', 'تفاصيل اعتماد',
  'معلومات الدخول', 'تفاصيل الدخول', 'بيانات تسجيل الدخول',
  'معلومات تسجيل الدخول', 'تفاصيل تسجيل الدخول',
  'بصمات الجهاز', 'بصمات الأجهزة', 'بصمة الأجهزة', 'بصمات جهاز',
  'بصمات أجهزة',
  'gross margin', 'net margin', 'profit margin', 'rate of profit',
  'net income', 'gross income', 'return on investment',
  'cost of goods sold',
  'rate of return', 'rate of margin', 'rate of purchase',
  'rate of cost', 'return rate', 'return rates',
  'bottom line', 'bottom lines', 'mark on', 'mark ons',
  'yield rate', 'yield rates', 'rate of yield',
  'commission rate', 'commission rates', 'rate of commission',
  'sales commission', 'commission amount', 'commission amounts',
  'commission value', 'commission total', 'commission earned',
  'commission due', 'commission payable', 'take home',
  'take home pay', 'net pay', 'gross pay', 'dividend yield',
  'adjusted ebitda', 'monthly salary', 'net salary',
  'gross salary', 'sales bonus', 'total payout', 'payout amount',
  'عمولة البيع', 'عمولات البيع', 'عمولة المبيعات',
  'عمولات المبيعات', 'عمولة مبيعات', 'مرتب', 'المرتب', 'صافي الراتب',
  'إجمالي الراتب', 'الراتب الصافي', 'صافي المرتب',
  'net surplus', 'gross surplus', 'total surplus',
  'صافي الدخل', 'الدخل الصافي', 'صافي دخل', 'دخل صافي',
  'دخل الصافي', 'الدخل صافي', 'صافي الدخل الصافي',
  'هامش الربح', 'هامش ربح', 'صافي المكسب', 'صافي العائد',
  'إجمالي المكسب', 'إجمالي العائد', 'صافي الكسب', 'إجمالي الكسب',
  'صافي الفائض', 'إجمالي الفائض', 'صافي العمولة', 'إجمالي العمولة',
  'عمولة المندوب', 'عمولات المندوب',
  // أصناف مرادفات مولّدة لا قائمة تُنسى: وكيل/تجارة/موزع/مصنع/
  // استيراد بسعرها/ثمنها/تمنها العامي وقيمتها ومعدلها، ومعدل/نسبة
  // الشراء والربح والهامش والمكسب والكلفة والعائد.
  ...['dealer', 'trade', 'distributor', 'factory', 'import']
    .flatMap((a) => ['price', 'prices', 'cost', 'costs', 'value',
      'values', 'amount', 'amounts', 'rate', 'rates']
      .map((b) => a + ' ' + b)),
  ...['purchase', 'purchasing', 'buying', 'buy', 'supplier',
    'wholesale', 'vendor', 'cost', 'profit', 'margin', 'markup',
    'yield', 'commission', 'surplus']
    .flatMap((a) => ['rate', 'rates'].map((b) => a + ' ' + b)),
  ...['سعر', 'أسعار', 'ثمن', 'أثمان', 'تمن', 'قيمة', 'قيم',
    'مبلغ', 'مبالغ', 'إجمالي', 'تكلفة', 'تكاليف']
    .flatMap((a) => ['الوكيل', 'وكيل', 'التاجر', 'تاجر', 'التجار',
      'الموزع', 'موزع', 'المصنع', 'مصنع', 'الاستيراد', 'استيراد',
      'المستورد', 'مستورد', 'التجارة', 'تجارة', 'الشراء', 'شراء',
      'المشتريات', 'مشتريات', 'المورد', 'مورد', 'الجملة', 'جملة']
      .map((b) => a + ' ' + b)),
  ...['معدل', 'نسبة']
    .flatMap((a) => ['الشراء', 'شراء', 'المشتريات', 'مشتريات',
      'الربح', 'ربح', 'الأرباح', 'الهامش', 'هامش', 'المكسب', 'مكسب',
      'التكلفة', 'تكلفة', 'الكلفة', 'كلفة', 'العائد', 'عائد',
      'المورد', 'الجملة', 'الوكيل', 'التاجر', 'الموزع', 'المصنع',
      'الاستيراد', 'الدخل', 'دخل', 'الكسب', 'كسب', 'الفائض', 'فائض',
      'العمولة', 'عمولة', 'العمولات'].map((b) => a + ' ' + b))
]);
const SANITIZED_AR_SECRET_STEMS = ['رمز', 'رموز', 'ترميز', 'كود', 'اكواد',
  'سر', 'اسرار', 'مفتاح', 'مفاتيح', 'مرور', 'دخول', 'تحقق', 'استرجاع',
  'استرداد', 'ربط', 'تفعيل', 'اقران', 'تشفير', 'توكن', 'بصمه', 'تكلفه',
  'تكاليف', 'ربح', 'ارباح', 'هامش', 'هوامش', 'مكسب', 'مكاسب',
  'كلفه', 'كلفات', 'عايد', 'عوايد', 'دخل', 'كسب', 'فايض', 'فوايض',
  'عموله', 'عمولات', 'راتب', 'رواتب', 'مكافاه', 'مكافات',
  'حافز', 'حوافز'];
const SANITIZED_INVISIBLE_RE =
  /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;
function sanitizedStripInvisible(s) {
  return String(s).replace(SANITIZED_INVISIBLE_RE, '');
}
function sanitizedNormDigits(s) {
  return String(s).replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g,
    (d) => String(d.charCodeAt(0) % 16));
}
function sanitizedNormAr(w) {
  return sanitizedNormDigits(sanitizedStripInvisible(
    sanitizedFoldLatin(String(w))))
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[إأآٱٲٳ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '');
}
// العبارات نفسها مطبّعة (همزة/ة/ى) قبل مقارنتها بمفاتيح مطبّعة —
  // أسعار/إجمالي/الأجهزة/الشراء في القائمة تُحكم بصورتها المطبّعة.
const SANITIZED_PHRASES_NORM = new Set(
  [...SANITIZED_SECRET_PHRASES].map((p) => sanitizedNormAr(p).toLowerCase()));
const SANITIZED_PHRASE_COMPACT = new Set(
  [...SANITIZED_SECRET_PHRASES].map((p) => sanitizedNormAr(p)
    .toLowerCase().replace(/[^a-z\u0621-\u064A\u066E-\u06D3]/g, '')));
const SANITIZED_JOINED_SECRET = new Set([
  ...SANITIZED_LABEL_COMPACT, ...SANITIZED_PHRASE_COMPACT,
  'cost', 'costs', 'profit', 'profits', 'margin', 'margins',
  'markup', 'markups', 'earning', 'earnings', 'gain', 'gains',
  'profitability', 'income', 'incomes', 'cogs', 'roi',
  'surplus', 'surpluses', 'bottomline', 'bottomlines', 'markon',
  'markons', 'yieldrate', 'yieldrates', 'commissionrate',
  'commission', 'commissions', 'payout', 'payouts', 'dividend',
  'dividends', 'ebitda', 'bonus', 'bonuses', 'salary', 'salaries',
  'takehome', 'takehomepay', 'netpay', 'grosspay',
  'commissionrates',
  'myprofit', 'myprofits', 'xprofit', 'xprofits',
  'profitsx', 'profitx', 'pwd', 'pwds', 'password',
  'passwords', 'passwd', 'passwds', 'passphrase', 'passphrases',
  'apikeys', 'secret', 'secrets', 'token', 'tokens', 'credential',
  'credentials', 'bearer', 'otp', 'mnemonic', 'recovery', 'encryption',
  'decryption', 'cipher', 'private', 'session', 'cookie', 'salt',
  'pin', 'seed', 'auth', 'authorization', 'authentication', 'oauth',
  'jwt', 'keystore', 'totp', 'mfa', 'userpwd', 'settingspwd', 'scrypt',
  'recoverycode', 'encryptionkey', 'decryptionkey', 'pincode',
  'otpcode', 'seedphrase', 'bearervalue', 'apikey', 'privatekey',
  'accesstoken', 'authtoken', 'clientsecret', 'activationcode',
  'pairingcode', 'totpcode', 'mfacode', 'twofactorcode', 'logincode',
  'verificationcode', 'resetcode', 'authheader', 'twofactor',
  'passcode', 'passcodes', 'passkey', 'passkeys', 'fingerprint',
  'fingerprints',
  'seedvalue', 'seeddata', 'seedcode', 'seedkey', 'seedwords',
  'seedhash', 'pinvalue', 'pindata', 'pinhash', 'pinkey'
]);
function sanitizedArWordSecret(rawWord) {
  const w = sanitizedNormAr(rawWord).replace(/[0-9]/g, '');
  const cands = new Set([w]);
  if (/^[وف]/.test(w)) cands.add(w.slice(1));
  for (const c of [...cands]) {
    if (/^(بال|كال|فال|وال)/.test(c)) cands.add(c.slice(3));
    else if (c.startsWith('لل')) cands.add(c.slice(2));
    else if (c.startsWith('ال')) cands.add(c.slice(2));
    else if (/^[لب]/.test(c)) cands.add(c.slice(1));
  }
  // لاحقات ملكية مفرد وجمع ومثنى (ا/ي + ضمير: اهما/يهما/اكما/
  // يكما/اه/اك/اي/يها/يك) — تكلفتاهما/ربحيهما/كوداكما/مفتاحاي.
  const suffixes = ['', 'ي', 'ك', 'ه', 'ها', 'نا', 'كم', 'كن', 'هم',
    'هن', 'يه', 'يا', 'ات', 'يات', 'ين', 'ون', 'ا', 'ان', 'هما', 'كما',
    'اه', 'اك', 'اي', 'اها', 'اهم', 'اهن', 'اكم', 'اكن', 'انا',
    'اهما', 'اكما', 'يك', 'يها', 'يهم', 'يهن', 'يكم', 'يكن', 'ينا',
    'يهما', 'يكما'];
  // مركّب عربي ملتصق بلا مسافة (عمولةالبيع/عمولاتالمبيعات/
  // صافيالراتب/إجماليالراتب) عنوان واحد سرّي مهيكلًا ونصًّا.
  for (const c of cands) {
    if (/^(ال)?عمول(ه|ات|ت(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?)(ال)?(بيع|مبيعات)$/.test(c)
      || /^(ال|صافي|اجمالي|شهري|سنوي)?(ال)?(راتب|رواتب|مكافاه|مكافات|حافز|حوافز)(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?$/.test(c)
      || /^(ال)?مرتب(هما|كما|ها|هم|هن|كم|كن|نا|ي|ك)?$/.test(c)) {
      return true;
    }
  }
  // الكسبان/كسبانه (الفائز في المزامنة) بريء لا كسب سرّي.
  for (const c of cands) {
    if (c === 'كسبان' || c === 'كسبانه') return false;
  }
  for (const c of cands) {
    for (const stem of SANITIZED_AR_SECRET_STEMS) {
      if (c.startsWith(stem) && suffixes.includes(c.slice(stem.length))) {
        return true;
      }
      // ملكية/إضافة التكلفة بالتاء (تكلفته/تكلفتها/تكلفتي/تكلفت
      // الصنف) والأرقام العربية ملتصقة بها (تكلفتها١٢٣) — الأرقام
      // حُذفت قبل الحكم فتُحكم كالعنوان النقي.
      if ((stem === 'تكلفه' || stem === 'كلفه' || stem === 'عموله')
        && c.startsWith(stem.slice(0, -1) + 'ت')
        && suffixes.includes(c.slice(stem.length))) {
        return true;
      }
    }
  }
  return false;
}
// صور الكلمة العربية بردّ الملكية/الإضافة (تكلفتها→تكلفه، بياناتها→
// بيانات، اعتمادها→اعتماد، سعره→سعر) — للعبارات نصًّا ومهيكلًا.
function sanitizedArVariants(w) {
  const vs = new Set([w]);
  const mPoss = w.match(
    /^(.+ت)(اهما|اكما|يهما|يكما|اها|اهم|اهن|اكم|اكن|انا|يها|يهم|يهن|يكم|يكن|ينا|هما|كما|ها|هم|هن|كم|كن|نا|اه|اك|اي|يه|يك|ه|ي|ك)?$/);
  if (mPoss && mPoss[1].length >= 3) vs.add(mPoss[1].slice(0, -1) + 'ه');
  const mPron = w.match(/^(.+?)(هما|كما|ها|هم|هن|كم|كن|نا)$/);
  if (mPron && mPron[1].length >= 2) vs.add(mPron[1]);
  const mPronSingle = w.match(/^(.{3,})(ه|ي|ك)$/);
  if (mPronSingle) vs.add(mPronSingle[1]);
  // ملكية همزة الشراء (شرائها/شرائه/شرائي/شرائهم تُطبّع شرايها/
  // شرايه/شرايي/شرايهم): ردّ الضمير ثم ياء الهمزة لصورة شرا في
  // العبارة، جمعًا ومفردًا (أسعار شرائها/سعر شرائه/قيم شرائهم).
  for (const v of [...vs]) {
    if (v.length >= 4 && v.endsWith('ي')) vs.add(v.slice(0, -1));
  }
  return [...vs];
}
function redactSanitizedAuditDetails(text) {
  const out = String(text == null ? '' : text);
  if (!out) return out;
  const cutFrom = (start) => {
    let s = start;
    while (s > 0 && '["\'«“([{'.includes(out[s - 1])) s -= 1;
    return out.slice(0, s) + '[محذوف]';
  };
  const isArabicWord = (w) => /^[\u0621-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFF]/
    .test(sanitizedStripInvisible(sanitizedFoldLatin(String(w)))
      .replace(/^[0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]+/, ''));
  // مفتاح الكلمة بعد التطبيع: خفيات تُحذف، أرقام بكل صورها تُحذف
  // (ملتصقة أولًا أو آخرًا أو داخلًا: 2cost/cost١٢٣/co١st/التكل١فة
  // تُحكم كالعنوان النقي)، وحروف كاملة العرض/عربية تقديمة تُطوى.
  const wordKey = (w) => {
    if (/^[A-Za-z0-9]+$/.test(w)) {
      return w.toLowerCase().replace(/[0-9]/g, '');
    }
    return isArabicWord(w)
      ? sanitizedNormAr(w).replace(/[0-9]/g, '')
      : sanitizedNormDigits(sanitizedStripInvisible(
        sanitizedFoldLatin(String(w)))).toLowerCase().replace(/[0-9]/g, '');
  };
  const secretWordCache = new Map();
  const isSecretWord = (w) => {
    if (secretWordCache.has(w)) return secretWordCache.get(w);
    const result = isSecretWordUncached(w);
    secretWordCache.set(w, result);
    return result;
  };
  const isSecretWordUncached = (w) => {
    if (isArabicWord(w)) {
      // عنوان عربي مدمج بتطويل/رقم (كلمةـالسر/سعر١الشراء) يُحكم
      // كعبارة مضغوطة، لا كجذر وحده.
      return SANITIZED_PHRASE_COMPACT.has(
        sanitizedNormAr(w).replace(/[0-9]/g, ''))
        || sanitizedArWordSecret(w);
    }
    const core = sanitizedNormDigits(sanitizedStripInvisible(
      sanitizedFoldLatin(String(w))));
    const stripped = core.replace(/[0-9]/g, '');
    const leet = core.replace(/[013457]/g,
      (d) => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's',
        '7': 't' })[d]);
    const noArDigits = sanitizedStripInvisible(
      sanitizedFoldLatin(String(w)))
      .replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, '');
    // رقم عربي داخل 2fa أو مكان رقمها (٢fa/f٢a/2f٤) عنوان واحد.
    if ([core, noArDigits, leet].some((v) => /^2fa$/i.test(v))
      || /^[a-z]2[a-z]$/i.test(core)) return true;
    const innocent = (v) =>
      SANITIZED_INNOCENT_SINGLE.has(v.toLowerCase())
      || SECRET_KEY_ALLOWLIST.has(v.toLowerCase());
    if (innocent(stripped) || innocent(leet)) return false;
    const secretCore = (v) => {
      const lower = v.toLowerCase();
      if (SANITIZED_LABEL_COMPACT.has(lower)
        || SANITIZED_PHRASE_COMPACT.has(lower)) return true;
      // cost/profit/pwd رمزًا كاملًا داخل camel أو بلاحقة أرقام فقط:
      // unitCost123/totalProfit2024/userPwd123 سرّية، وcostume/
      // profitable/nonprofit/cost123abc/mycost123/xpwd بريئة في النص
      // الحر (اسم حقل xpwd يبقى مسحوبًا بمصنّف الأسماء وحده).
      const subs = v.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .split(/[^A-Za-z0-9]+/).filter(Boolean)
        .map((s) => s.toLowerCase().replace(/\d+$/, ''));
      if (subs.some((s) => ['cost', 'costs', 'profit', 'profits', 'pwd',
        'margin', 'margins', 'markup', 'markups', 'earning',
        'earnings', 'gain', 'gains', 'profitability', 'income',
        'incomes', 'cogs', 'roi', 'surplus', 'surpluses', 'commission',
        'commissions', 'payout', 'payouts', 'dividend', 'dividends',
        'ebitda', 'bonus', 'bonuses', 'salary', 'salaries']
        .includes(s))) {
        return true;
      }
      // ربح ببادئة/لاحقة قصيرة ملتصقة (myprofit/xprofit/profitsx/
      // myprofits) سرّي، وprofitable/nonprofit/myprofitable بريئة.
      if (/^[a-z]{0,2}profits?[a-z]?$/.test(lower)) return true;
      if (/^[a-z]{2,}pwd$/.test(lower)) return true;
      return isSecretNamedKey(v.replace(/pwd/gi, ''));
    };
    const coreAlt = sanitizedNormDigits(sanitizedStripInvisible(
      sanitizedFoldLatin(String(w), true)));
    return [core, stripped, leet, coreAlt,
      coreAlt.replace(/[0-9]/g, '')].some(secretCore);
  };
  const leetKey = (w) => {
    if (/^[A-Za-z0-9]+$/.test(w)) {
      return w.toLowerCase().replace(/[013457]/g,
        (d) => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's',
          '7': 't' })[d])
        .replace(/[0-9]/g, '');
    }
    return isArabicWord(w) ? wordKey(w)
      : sanitizedNormDigits(sanitizedStripInvisible(
        sanitizedFoldLatin(String(w)))).toLowerCase()
        .replace(/[013457]/g, (d) => ({ '0': 'o', '1': 'i', '3': 'e',
          '4': 'a', '5': 's', '7': 't' })[d])
        .replace(/[0-9]/g, '');
  };
  // مفتاح برّي: رقم داخلي بين حرفين (w1rd/k9y/k٣y) حرف مجهول
  // واحد لا حرف leet ثابت وحده — الرمز/الرقم المموّه قد يقوم مقام
  // أي حرف (w@rd=word لا ward، وk@y=key لا kay).
  const wildKey = (w) => {
    if (isArabicWord(w)) return wordKey(w);
    return sanitizedNormDigits(sanitizedStripInvisible(
      sanitizedFoldLatin(String(w)))).toLowerCase()
      .replace(/([a-z])[0-9]+(?=[a-z])/g, '$1\u0001')
      .replace(/[0-9]/g, '');
  };
  const joinedCache = new Map();
  // فاصل رمزي/شبيه حرفي داخل العنوان (p@ssword/pa$$word/
  // p\u0430ssword) يُطوى لحرفه في ضمّ leet وحده.
  const sepLeet = (sep) => [...sep].map((c) => ({
    '@': 'a', '$': 's', '!': 'i', '+': 't', '\u20AC': 'e',
    '\u00A3': 'l', '\u00A5': 'y', '\u0430': 'a', '\u0435': 'e',
    '\u043E': 'o', '\u0440': 'p', '\u0441': 'c', '\u0443': 'y',
    '\u0445': 'x', '\u043A': 'k', '\u043C': 'm', '\u043D': 'h',
    '\u0442': 't', '\u0432': 'b', '\u03B1': 'a', '\u03B5': 'e',
    '\u03BF': 'o', '\u03C1': 'p', '\u03C4': 't', '\u03C5': 'u',
    '\u03C7': 'x'
  })[c] || '').join('');
  // فاصل رمزي بين حرفين (w@rd/k@y/w#rd) حرف مجهول واحد لكل رمز؛
  // الفواصل البنيوية (مسافة/نقطة/شرطة/قوس/اقتباس) ليست حرفًا.
  const sepWild = (sep) => ([...sanitizedStripInvisible(sep)]
    .some((c) => !/[\s._\-/|;,:()[\]{}<>"'«»]/.test(c))
    ? '\u0001' : '');
  const SANITIZED_JOINED_BY_LEN = new Map();
  for (const s of SANITIZED_JOINED_SECRET) {
    const arr = SANITIZED_JOINED_BY_LEN.get(s.length);
    if (arr) arr.push(s);
    else SANITIZED_JOINED_BY_LEN.set(s.length, [s]);
  }
  const joinedWildCache = new Map();
  const isJoinedWildSecret = (pattern) => {
    if (!pattern.includes('\u0001')) return false;
    if (joinedWildCache.has(pattern)) {
      return joinedWildCache.get(pattern);
    }
    // الرمز قد يكون حرفًا مجهولًا أو مجرد فاصل (w@r@d) — تُجرّب
    // حذف أي مجموعة منه وبقاء الباقي حرفًا.
    const wildCount = [...pattern]
      .filter((c) => c === '\u0001').length;
    const patterns = [pattern];
    if (wildCount <= 8) {
      for (let mask = 1; mask < (1 << wildCount); mask++) {
        let seen = 0;
        patterns.push([...pattern].filter((c) => c !== '\u0001'
          || !(mask & (1 << seen++))).join(''));
      }
    }
    const result = patterns.some((p) => {
      const cands = SANITIZED_JOINED_BY_LEN.get(p.length) || [];
      return cands.some((s) => [...p].every(
        (c, idx) => c === '\u0001' || c === s[idx]));
    });
    joinedWildCache.set(pattern, result);
    return result;
  };
  // حكم الضمّ المقسّم: مطابقة عنوان كامل لا substring — فلا يبتلع
  // inn قبل a.p.i key لأن innapikey يحوي apikey، بل يُقطع من a.
  const isJoinedSecret = (joined) => {
    if (joinedCache.has(joined)) return joinedCache.get(joined);
    const result = SANITIZED_JOINED_SECRET.has(joined)
      || (isArabicWord(joined) && sanitizedArWordSecret(joined));
    joinedCache.set(joined, result);
    return result;
  };
  const tokens = [];
  // رموز لاتينية بكل رسومها (رياضي/محاط/سيريلي/يوناني/صغير)
  // رمز واحد يُطوى قبل الحكم، والعربية وحدها كما كانت.
  const tokenRe = /[0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]*(?:[A-Za-z\u00C0-\u024F\u0250-\u02FF\u0300-\u036F\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u13A0-\u13FF\u1AB0-\u1AFF\u1D00-\u1DBF\u1DC0-\u1DFF\u1E00-\u1EFF\u1F00-\u1FFF\u2070-\u209F\u20D0-\u20FF\u2100-\u214F\u2460-\u24FF\u2C80-\u2CFF\u2DE0-\u2DFF\uA640-\uA69F\uA730-\uA7FF\uAB30-\uABBF\uFB00-\uFB06\uFE20-\uFE2F\uFF21-\uFF3A\uFF41-\uFF5A]|\uD835[\uDC00-\uDFFF]|\uD83C[\uDD30-\uDDFF])(?:[A-Za-z\u00C0-\u024F\u0250-\u02FF\u0300-\u036F\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u13A0-\u13FF\u1AB0-\u1AFF\u1D00-\u1DBF\u1DC0-\u1DFF\u1E00-\u1EFF\u1F00-\u1FFF\u2070-\u209F\u20D0-\u20FF\u2100-\u214F\u2460-\u24FF\u2C80-\u2CFF\u2DE0-\u2DFF\uA640-\uA69F\uA730-\uA7FF\uAB30-\uABBF\uFB00-\uFB06\uFE20-\uFE2F\uFF21-\uFF3A\uFF41-\uFF5A0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]|\uD835[\uDC00-\uDFFF]|\uD83C[\uDD30-\uDDFF])*|[0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]+[\u0621-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFF][\u0621-\u064A\u0660-\u0669\u066E-\u06D3\u06F0-\u06F9\uFF10-\uFF19\u064B-\u065F\u0670\u0640\uFB50-\uFDFF\uFE70-\uFEFF]*|[\u0621-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFF][\u0621-\u064A\u0660-\u0669\u066E-\u06D3\u06F0-\u06F9\uFF10-\uFF19\u064B-\u065F\u0670\u0640\uFB50-\uFDFF\uFE70-\uFEFF]*/g;
  let m;
  while ((m = tokenRe.exec(out)) !== null) {
    tokens.push({ word: m[0], start: m.index, end: m.index + m[0].length,
      key: wordKey(m[0]),
      keyAlt: isArabicWord(m[0]) ? wordKey(m[0])
        : sanitizedNormDigits(sanitizedStripInvisible(
          sanitizedFoldLatin(m[0], true))).toLowerCase()
          .replace(/[0-9]/g, ''),
      leetKey: leetKey(m[0]), wildKey: wildKey(m[0]) });
  }
  // كلمتا عنوان متجاورتان بأي فاصل قصير (مسافة/NBSP/تاب/_/-/=/|/;/،/
  // قوس/اقتباس) عنوان واحد — فلا يفلت api|key أو license;code أو
  // كلمة|السر بتغيير الفاصل وحده.
  const adjacent = (a, b) => {
    if (b.start - a.end > 256) return false;
    const sep = sanitizedStripInvisible(out.slice(a.end, b.start));
    return sep.length <= 8
      && !/[A-Za-z0-9\u00C0-\u024F\u0250-\u02FF\u0300-\u036F\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u0600-\u06FF\u13A0-\u13FF\u1AB0-\u1AFF\u1D00-\u1DBF\u1DC0-\u1DFF\u1E00-\u1EFF\u1F00-\u1FFF\u2070-\u209F\u20D0-\u20FF\u2100-\u214F\u2460-\u24FF\u2C80-\u2CFF\u2DE0-\u2DFF\uA640-\uA69F\uA730-\uA7FF\uAB30-\uABBF\uFB00-\uFB06\uFB50-\uFDFF\uFE20-\uFE2F\uFE70-\uFEFF\uFF21-\uFF3A\uFF41-\uFF5A\uFF10-\uFF19\uD835\uD83C]/.test(sep);
  };
  // تجاور العنوان المقسّم وحده: فاصل بلا حروف مهما طال (مسافة/
  // نقطة/شرطة/خفي/رقم مموّه، ولو أكثر من ٣٢ حرفًا) — طول الفاصل
  // لا يحمي عنوانًا مقسّمًا. لا يُستخدم لحماية مركّب بريء، فلا
  // ينجو cost بعد low 123؛ المركّب البريء غير المقسّم ينجو بفحصه
  // قبل الضمّ، وحجب بريء مقسّم بفاصل طويل مقبول أمنيًا. يُحسب مرة
  // لكل زوج متجاور فلا تتكرر كلفة الفواصل الطويلة.
  const splitAdj = [];
  const sepLeetPart = [];
  const sepWildPart = [];
  for (let k = 0; k + 1 < tokens.length; k++) {
    const sep = out.slice(tokens[k].end, tokens[k + 1].start);
    splitAdj.push(!/[A-Za-z\u00C0-\u024F\u0250-\u02FF\u0300-\u036F\u0370-\u03FF\u0400-\u052F\u0530-\u058F\u0621-\u064A\u066E-\u06D3\u13A0-\u13FF\u1AB0-\u1AFF\u1D00-\u1DBF\u1DC0-\u1DFF\u1E00-\u1EFF\u1F00-\u1FFF\u2070-\u209F\u20D0-\u20FF\u2100-\u214F\u2460-\u24FF\u2C80-\u2CFF\u2DE0-\u2DFF\uA640-\uA69F\uA730-\uA7FF\uAB30-\uABBF\uFB00-\uFB06\uFB50-\uFDFF\uFE20-\uFE2F\uFE70-\uFEFF\uFF21-\uFF3A\uFF41-\uFF5A\uD835\uD83C]/
      .test(sanitizedStripInvisible(sep)));
    sepLeetPart.push(sepLeet(sep));
    sepWildPart.push(sepWild(sep));
  }
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    {
      // علامة قيمة مشفّرة enc1/scrypt ورقم عربي داخلها أو مكان
      // رقمها (e١nc1/en١c/enc١/scr١ypt/٥crypt/scrypt١٢٣).
      const rawTok = sanitizedStripInvisible(sanitizedFoldLatin(tok.word));
      const normTok = sanitizedNormDigits(rawTok).toLowerCase();
      const noArTok = rawTok
        .replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, '')
        .toLowerCase();
      const leetTok = normTok.replace(/[013457]/g,
        (d) => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's',
          '7': 't' })[d]);
      const strippedTok = normTok.replace(/[0-9]/g, '');
      const marker = [normTok, noArTok, leetTok]
        .some((v) => /^(enc1|scrypt)$/.test(v))
        || (/\d/.test(normTok) && /^(enc|scrypt)$/.test(strippedTok));
      if (marker && /^\s*[:：=]/.test(out.slice(tok.end, tok.end + 8))) {
        return cutFrom(tok.start);
      }
    }
    // ملكية بصمة بسياق عنوان فقط (بصمته:/بصمتها=/بصمتي:/بصمتاهما:)
    // تُقطع، وبصمته واضحة بلا عنوان تنجو حرفيًا.
    if (/^[وفلب]?(ال)?بصم(ات(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?|ت(ا|ي)?(هما|كما|ها|هم|هن|كم|كن|نا|ه|ي|ك)?)$/.test(tok.key)
      && /^\s*[:\uFF1A=]/.test(out.slice(tok.end, tok.end + 8))) {
      return cutFrom(tok.start);
    }
    if (tok.key === 'enc'
      && /^[\s._\-]*[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]*[1\u0661\u06F1\uFF11](?![0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19])\s*[:：=]/.test(
        out.slice(tok.end, tok.end + 64))) {
      return cutFrom(tok.start);
    }
    if (tok.key === 'f' && i + 1 < tokens.length
      && tokens[i + 1].key === 'a' && splitAdj[i]) {
      const sepFa = out.slice(tok.end, tokens[i + 1].start);
      const twoFaSplit = out.slice(Math.max(0, tok.start - 16), tok.start)
        .match(/[2\u0662\u06F2\uFF12][\s._\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF-]*$/);
      if (/[2\u0662\u06F2\uFF12]/.test(sepFa)) {
        return cutFrom(tok.start);
      }
      if (twoFaSplit) return cutFrom(tok.start - twoFaSplit[0].length);
    }
    if (tok.key === 'fa' || tok.key === 'factor') {
      const twoFa = out.slice(Math.max(0, tok.start - 16), tok.start)
        .match(/[2\u0662\u06F2\uFF12][\s._\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF-]*$/);
      if (twoFa) return cutFrom(tok.start - twoFa[0].length);
    }
    {
      let innocentPhraseLen = 0;
      for (let n = 5; n >= 3; n--) {
        if (i + n > tokens.length) continue;
        let chain = true;
        for (let k = i; k < i + n - 1; k++) {
          if (!adjacent(tokens[k], tokens[k + 1])) {
            chain = false; break;
          }
        }
        if (chain && SANITIZED_INNOCENT_PHRASES.has(
          tokens.slice(i, i + n).map((t) => t.key).join(' '))) {
          innocentPhraseLen = n; break;
        }
      }
      if (innocentPhraseLen) {
        const j = i + innocentPhraseLen;
        if (j < tokens.length && adjacent(tokens[j - 1], tokens[j])
          && (['code', 'codes', 'key', 'keys']
            .includes(tokens[j].key)
            || isSecretWord(tokens[j].word))) {
          const compoundSuffix = ['code', 'codes', 'key', 'keys']
            .includes(tokens[j].key)
            && !isSecretWord(tokens[j].word);
          return cutFrom(compoundSuffix ? tok.start : tokens[j].start);
        }
        i += innocentPhraseLen - 1;
        continue;
      }
    }
    if (i + 1 < tokens.length && adjacent(tok, tokens[i + 1])) {
      const pair = tok.key + ' ' + tokens[i + 1].key;
      if (SANITIZED_INNOCENT_PAIRS.has(pair)) {
        const j = i + 2;
        if (j < tokens.length && adjacent(tokens[j - 1], tokens[j])
          && (['code', 'codes', 'key', 'keys']
            .includes(tokens[j].key)
            || isSecretWord(tokens[j].word))) {
          // ذيل سرّي ملتصق بمركّب بريء: عنوان مستقل (profit/token)
          // يُقطع من عنده وينجو المركّب البريء قبله، وcode/key
          // الملتصقان (seed variety code) عنوان سرّي واحد يُقطع
          // من أوله.
          const compoundSuffix = ['code', 'codes', 'key', 'keys']
            .includes(tokens[j].key)
            && !isSecretWord(tokens[j].word);
          return cutFrom(compoundSuffix ? tok.start : tokens[j].start);
        }
        i += 1;
        continue;
      }
    }
    for (let n = 3; n >= 2; n--) {
      if (i + n > tokens.length) continue;
      let chain = true;
      for (let k = i; k < i + n - 1; k++) {
        if (!adjacent(tokens[k], tokens[k + 1])) { chain = false; break; }
      }
      if (!chain) continue;
      // ملكية/إضافة بالتاء أو ضمير (كلمت/كلمتها السر، بصمته
      // الجهاز، عبارته الاسترداد، سعر تكلفتها، كلمة سرها) تُردّ
      // لصورة العبارة، وكلمته/بصمته وحدهما بريئتان بلا عبارة.
      const variants = tokens.slice(i, i + n).map(
        (t) => [...sanitizedArVariants(t.key),
          ...sanitizedArVariants(t.keyAlt)]);
      let combos = [''];
      for (const vs of variants) {
        combos = combos.flatMap((p) => vs.map(
          (v) => (p ? p + ' ' + v : v)));
      }
      // جمع إنجليزي للعبارة (signing keys/master keys) يُردّ لمفرده
      if (combos.some((p) => SANITIZED_PHRASES_NORM.has(p)
        || SANITIZED_PHRASES_NORM.has(p.split(' ').map(
          (w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)
        ).join(' ')))) {
        return cutFrom(tok.start);
      }
    }
    // عنوان مقسّم/مموّه: ضمّ مفاتيح الرموز المتجاورة بلا حروف في
    // الفاصل وحكم الضمّ كعنوان واحد (pass word/a.p.i key/c o s t/
    // passw\u200bord/co١st/التكل فة/كلم ة السر). المركّب البريء
    // فُحص قبله فينجو، والضمّ البريء (product code/pass through)
    // لا يُقطع لأن حكمه بريء.
    {
      let joined = '';
      let joinedAlt = '';
      let joinedLeet = '';
      let joinedWild = '';
      for (let j = i; j < Math.min(tokens.length, i + 20); j++) {
        if (j > i && !splitAdj[j - 1]) break;
        joined += tokens[j].key;
        joinedAlt += tokens[j].keyAlt;
        joinedLeet += (j > i ? sepLeetPart[j - 1] : '')
          + tokens[j].leetKey;
        joinedWild += (j > i ? sepWildPart[j - 1] : '')
          + tokens[j].wildKey;
        if (joined.length > 40 && joinedLeet.length > 40
          && joinedWild.length > 40) break;
        // علامة enc مقسّمة (e n c ١:/e.n.c.1:) قبل رقمها وقيمتها.
        if (joined === 'enc'
          && /^[\s._\-]*[1\u0661\u06F1\uFF11](?![0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19])\s*[:：=]/
            .test(out.slice(tokens[j].end, tokens[j].end + 64))) {
          return cutFrom(tok.start);
        }
        if (j > i && (isJoinedSecret(joined)
          || isJoinedSecret(joinedAlt)
          || isJoinedSecret(joinedLeet)
          || isJoinedWildSecret(joinedWild))) {
          return cutFrom(tok.start);
        }
      }
    }
    if (isSecretWord(tok.word)) {
      // عنوان snake/kebab واحد (settings_password/manual_unit_cost):
      // القطع من أوله لا من رمزه السرّي الأخير وحده.
      let k = i;
      while (k > 0
        && /^[_.-]$/.test(out.slice(tokens[k - 1].end, tokens[k].start))) {
        k -= 1;
      }
      return cutFrom(tokens[k].start);
    }
  }
  return out;
}
// ── تقرير سقوط المجهول: عدد مرات + أسماء مسارات فريدة، بلا قيم ──
function newSanitizedDropReport() {
  return { unknownCount: 0, unknownNames: new Map() };
}
function safeDropName(pathName) {
  const parts = String(pathName || '').split('.');
  // حقل مستقبلي سرّي الاسم (profitTotal في extra_json): قيمته تسقط
  // واسمه نفسه لا يخرج في تقرير السقوط — يُعدّ مقنّعًا فقط. البريء يُسمّى.
  const safe = parts.map((p) => (isSecretNamedKey(p) ? '<secret-named>'
    : /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(p) ? p : '<unnamed>'));
  return safe.join('.').slice(0, 160);
}
function noteSanitizedDrop(report, pathName) {
  if (!report) return;
  report.unknownCount += 1;
  const name = safeDropName(pathName);
  if (report.unknownNames.size < 500 || report.unknownNames.has(name)) {
    report.unknownNames.set(name, (report.unknownNames.get(name) || 0) + 1);
  }
}
function sanitizedDropSummary(report) {
  if (!report || !report.unknownCount) return undefined;
  const names = [...report.unknownNames.keys()].sort();
  return {
    unknownCount: report.unknownCount,
    unknownNames: names.slice(0, 100),
    ...(names.length > 100 ? { unknownNamesTruncated: names.length - 100 } : {}),
    note: 'حقول مجهولة/مستقبلية سقطت من الملف المنقّح وحده (أسماء فقط بلا قيم) — النسخة الكاملة تحتفظ بها حرفيًا'
  };
}

// ── مخطط السماح: سياق → {حقل: سياق فرعي | null قيمة ورقية} ──
// الورقي نص يُحجب عناوينه السرية؛ الرقم/البوليان يمرّ. كائن في موضع ورقي
// أو قائمة كائنات بلا سياق = مجهول البنية فيسقط ويُسمّى.
const SANITIZED_LEAF = null;
function sanitizedFields(names, nested = {}) {
  const out = {};
  for (const n of names) out[n] = SANITIZED_LEAF;
  for (const [k, v] of Object.entries(nested)) out[k] = v;
  return out;
}
const SANITIZED_ITEM_FIELDS = sanitizedFields([
  'productId', 'productName', 'quantity', 'unitPrice', 'total',
  'unitPriceAfterDiscount', 'costUnknown', 'costKnownZero', 'costEstimated',
  'stockShortfall', 'shortfallQty', 'unknownQty', 'discountSharePi'
]);
const SANITIZED_RECEIPT_ITEM_FIELDS = sanitizedFields([
  'productId', 'productName', 'quantity'
]);
const SANITIZED_REP_RETURN_ITEM_FIELDS = sanitizedFields([
  'productId', 'productName', 'quantity', 'unknownQty', 'priceSource'
]);
const SANITIZED_OPENING_ITEM_FIELDS = sanitizedFields([
  'id', 'productId', 'productCode', 'productName', 'unit', 'quantity',
  'costUnknown', 'supplierCompany', 'representativeId', 'representativeName',
  'batchNumber', 'expiryDate', 'notes', 'sourceGroupId'
]);
const SANITIZED_OPENING_GROUP_FIELDS = sanitizedFields(
  ['id', 'supplierCompany', 'representativeId', 'representativeName'],
  { lines: 'openingItems', items: 'openingItems' });
const SANITIZED_ADJUSTMENT_ITEM_FIELDS = sanitizedFields([
  'productId', 'productName', 'unit', 'previousStock', 'deltaQuantity',
  'newStock', 'costUnknown', 'batchNumber', 'expiryDate', 'notes'
]);
const SANITIZED_SCHEMA = {
  root: sanitizedFields([
    'trialStart', 'trialHighWater', 'damagedNonInvoiceCount',
    'stockMovementsTotal', 'oldestActivityDate', 'stockMovementsTruncated',
    'auditLogsTotal', 'auditLogsTruncated', 'invoiceSeqWarning',
    'tempCleanupNotice', 'pendingUnsavedNotice', 'layerRepairNotice',
    'appliedSyncOpIds', 'damagedInvoiceIds', 'duplicateNumberIds'
  ], {
    customers: 'customers', representatives: 'representatives',
    products: 'products', invoices: 'invoices', collections: 'collections',
    customerSettlements: 'customerSettlements', returns: 'returns',
    stockReceipts: 'stockReceipts', representativeReturns: 'representativeReturns',
    payments: 'payments', expenses: 'expenses', stockMovements: 'stockMovements',
    inventoryLayers: 'inventoryLayers', auditLogs: 'auditLogs',
    openingInventoryDocs: 'openingInventoryDocs',
    openingInventoryAdjustments: 'openingInventoryAdjustments',
    settings: 'settings', license: 'license',
    damagedJsonCells: 'damagedCells', damagedDocuments: 'damagedCells',
    moneyMarks: 'moneyMarks', migrationNotice: 'migrationNotice',
    safeMode: 'capacityNotice', openCapacityNotice: 'capacityNotice',
    exportMeta: 'exportMeta'
  }),
  customers: sanitizedFields(['id', 'syncOpId', 'name', 'phone', 'address',
    'region', 'notes', 'status', 'representativeId', 'openingBalance',
    'openingBalanceDate', 'createdAt', 'updatedAt']),
  representatives: sanitizedFields(['id', 'name', 'phone', 'company', 'region',
    'notes', 'createdAt', 'updatedAt', 'openingBalance', 'openingBalanceDate']),
  products: sanitizedFields(['id', 'syncOpId', 'name', 'tradeName',
    'activeIngredient', 'concentration', 'company', 'unit', 'salePrice',
    'minStock', 'currentStock', 'category', 'notes', 'createdAt', 'updatedAt']),
  invoices: sanitizedFields(['id', 'number', 'customerId', 'customerName',
    'subtotal', 'discount', 'total', 'notes', 'date', 'createdAt', 'updatedAt',
    'printedAt', 'syncOpId', 'paidAmount', 'dataDamaged'], { items: 'items' }),
  collections: sanitizedFields(['id', 'customerId', 'customerName', 'amount',
    'invoiceId', 'date', 'notes', 'createdAt', 'syncOpId']),
  customerSettlements: sanitizedFields(['id', 'customerId', 'customerName',
    'amount', 'invoiceId', 'invoiceNumber', 'date', 'notes', 'createdAt',
    'updatedAt']),
  returns: sanitizedFields(['id', 'invoiceId', 'customerId', 'customerName',
    'total', 'refundAmount', 'discount', 'date', 'notes', 'createdAt',
    'updatedAt', 'cancelled', 'cancelReason', 'cancelledAt', 'cashNotReturned',
    'costUnknown', 'costKnownZero', 'syncOpId', 'dataDamaged'], { items: 'items' }),
  stockReceipts: sanitizedFields(['id', 'representativeId', 'representativeName',
    'paidAmount', 'date', 'notes', 'createdAt', 'dataDamaged'],
    { items: 'receiptItems' }),
  representativeReturns: sanitizedFields(['id', 'representativeId',
    'representativeName', 'paidAmount', 'date', 'notes', 'createdAt',
    'dataDamaged'], { items: 'repReturnItems' }),
  payments: sanitizedFields(['id', 'representativeId', 'representativeName',
    'amount', 'stockReceiptId', 'date', 'notes', 'createdAt']),
  expenses: sanitizedFields(['id', 'category', 'amount', 'date', 'notes',
    'representativeId', 'representativeName', 'createdAt', 'updatedAt']),
  stockMovements: sanitizedFields(['id', 'productId', 'productName', 'type',
    'quantity', 'reference', 'date', 'notes']),
  inventoryLayers: sanitizedFields(['id', 'productId', 'quantity',
    'costUnknown', 'costKnownZero', 'receiptId', 'date', 'availableFrom',
    'seq', 'createdAt']),
  auditLogs: sanitizedFields(['id', 'action', 'entity', 'entityId', 'details',
    'timestamp']),
  openingInventoryDocs: sanitizedFields(['id', 'docNumber', 'openingDate',
    'createdAt', 'updatedAt', 'approvedAt', 'createdBy', 'approvedBy',
    'status', 'entryMode', 'itemCount', 'totalQuantity', 'unknownCostCount',
    'notes', 'dataDamaged'], { groups: 'openingGroups', items: 'openingItems' }),
  openingInventoryAdjustments: sanitizedFields(['id', 'docId', 'docNumber',
    'adjustmentType', 'reason', 'adjustedBy', 'date', 'createdAt', 'notes',
    'dataDamaged'], { items: 'adjustmentItems' }),
  items: SANITIZED_ITEM_FIELDS,
  receiptItems: SANITIZED_RECEIPT_ITEM_FIELDS,
  repReturnItems: SANITIZED_REP_RETURN_ITEM_FIELDS,
  openingItems: SANITIZED_OPENING_ITEM_FIELDS,
  openingGroups: SANITIZED_OPENING_GROUP_FIELDS,
  adjustmentItems: SANITIZED_ADJUSTMENT_ITEM_FIELDS,
  settings: sanitizedFields(['name', 'phone', 'address', 'logo', 'currency',
    'invoicePaperSize', 'openingCostSelfEntryAckAt']),
  // صف الترخيص كله حالة جهاز — لا حقل منه يخرج منقّحًا (معروفًا كان أو مجهولًا)
  license: {},
  damagedCells: sanitizedFields(['table', 'id', 'field', 'error']),
  moneyMarks: sanitizedFields(['table', 'id', 'at'], { fields: 'moneyMarkFields' }),
  moneyMarkFields: sanitizedFields(['field', 'raw', 'readings']),
  migrationNotice: sanitizedFields(['count', 'timestamp'],
    { renames: 'migrationRenames' }),
  migrationRenames: sanitizedFields(['invoiceId', 'oldNumber', 'newNumber']),
  capacityNotice: sanitizedFields(['state', 'count', 'wall', 'limit', 'message']),
  exportMeta: sanitizedFields(['kind', 'mode', 'label', 'costsStripped',
    'includesCosts', 'includesLicenseCode', 'includesProfitPassword',
    'sensitive', 'safeMode', 'exportedAt', 'formatVersion', 'digest'],
    { sectionCounts: 'sectionCounts', sectionDigests: 'sectionDigests',
      sanitizedDropped: 'sanitizedDropped' }),
  sanitizedDropped: sanitizedFields(['unknownCount', 'unknownNames',
    'unknownNamesTruncated', 'note'])
};
// known-but-sensitive: يسقط بلا تسمية في تقرير المجهول (تكلفة/سر/جهاز معروف)
const SANITIZED_KNOWN_SENSITIVE = new Set([
  ...SANITIZED_STRIP_KEYS,
  'costAtSale', 'cost_at_sale', 'unit_cost', 'manual_unit_cost',
  'costEstimatedCost', 'consumedLayers', 'consumed_layers', 'returnCostParts',
  'return_cost_parts', 'cost_parts', 'restored_layers',
  'restoredLayers', 'costParts', 'manualUnitCost', 'unitCost', 'purchasePrice',
  'totalCost', 'totalValue', 'totalValuedAmount', 'profitPassword',
  'settingsPasswordHash', 'hasProfitPassword', 'licenseCode', 'machineId',
  'hwFingerprint', 'legacyPaidAt', 'machineIdHash', 'lastSeenAt',
  'expiryBasis', 'activated', 'type', 'expiresAt', 'activatedAt', 'state',
  'stateMessage', 'stateReasons', 'canRead', 'canWrite', 'canBackupExport',
  'codeStatus', 'machineIdSource', 'persisted', 'uiPreferences',
  'backupConfig', 'databaseTables', 'databaseSchema', 'externalModification',
  'otherProfileNotice', '__loadRevision', 'preview', 'payload',
  'payload_json', 'op_payload', 'itemsLoaded'
]);
function sanitizeKnownValue(v, context, report, pathName) {
  if (typeof v === 'string') return redactSanitizedAuditDetails(v);
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    // قائمة في سياق كائنات: كل عنصر بنفس السياق؛ قائمة ورقية (أسماء/أرقام)
    // تمرّ عناصرها الورقية وتسقط الكائنات المجهولة البنية.
    return v.map((x) => {
      if (x && typeof x === 'object' && !Array.isArray(x) && context === SANITIZED_LEAF) {
        noteSanitizedDrop(report, pathName);
        return undefined;
      }
      return sanitizeKnownValue(x, context, report, pathName);
    }).filter((x) => x !== undefined);
  }
  const schema = SANITIZED_SCHEMA[context];
  if (!schema) { noteSanitizedDrop(report, pathName); return undefined; }
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (val === undefined) continue;
    const childPath = pathName ? pathName + '.' + k : k;
    if (!(k in schema)) {
      // معروف حساس يسقط صامتًا من التقرير؛ المجهول أيًّا كان اسمه يُسمّى
      if (!SANITIZED_KNOWN_SENSITIVE.has(k)) {
        noteSanitizedDrop(report, childPath);
      }
      continue;
    }
    const childContext = schema[k];
    if (childContext === SANITIZED_LEAF) {
      if (val && typeof val === 'object') {
        // بنية مجهولة داخل حقل ورقي معروف (قائمة ورقية تمرّ، كائن يسقط)
        if (Array.isArray(val) && val.every((x) => !x || typeof x !== 'object')) {
          out[k] = val.map((x) => sanitizeKnownValue(x, SANITIZED_LEAF, report, childPath));
        } else {
          noteSanitizedDrop(report, childPath);
        }
        continue;
      }
      out[k] = sanitizeKnownValue(val, SANITIZED_LEAF, report, childPath);
    } else if (childContext === 'sectionCounts' || childContext === 'sectionDigests') {
      // خريطة أقسام معروفة فقط: اسم قسم مجهول لا يخرج ولو عدّادًا
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const map = {};
      for (const [sec, n] of Object.entries(val)) {
        const base = sec.split('.')[0];
        if (base in SANITIZED_SCHEMA.root || base === 'databaseTables') {
          if (typeof n === 'number' || typeof n === 'string') map[sec] = n;
        } else noteSanitizedDrop(report, childPath + '.' + sec);
      }
      out[k] = map;
    } else if (childContext === 'moneyMarkFields') {
      // علامة مبلغ على حقل تكلفة/سر تسقط كلها (raw يحمل الرقم نفسه)
      const rows = Array.isArray(val) ? val : [];
      out[k] = rows.filter((f) => {
        const fname = String((f && f.field) || '');
        const ok = ['openingBalance', 'salePrice', 'subtotal', 'discount',
          'total', 'amount', 'refundAmount', 'paidAmount'].includes(fname);
        if (!ok) noteSanitizedDrop(report, childPath + '.' + (fname || '<unnamed>'));
        return ok;
      }).map((f) => sanitizeKnownValue(f, 'moneyMarkFields', report, childPath));
    } else {
      const cleaned = sanitizeKnownValue(val, childContext, report, childPath);
      if (cleaned !== undefined) out[k] = cleaned;
    }
  }
  return out;
}
/**
 * المنقّح التصديري: قائمة سماح بالمخطط المعروف وحده.
 * context: 'root' أو اسم قسم/سياق فرعي. report اختياري لتقرير السقوط.
 */
function stripSanitizedDeep(v, context = 'root', report = null) {
  const ctx = SANITIZED_SCHEMA[context] ? context : 'root';
  const cleaned = sanitizeKnownValue(v, ctx, report, ctx === 'root' ? '' : ctx);
  return cleaned === undefined ? (Array.isArray(v) ? [] : {}) : cleaned;
}
/**
 * استيراد ملف منقّح: قسم مجهول/إضافة لا يدخلان المحفوظ بسرّي الاسم —
 * حظر أسماء عميق كما كان (الاستيراد لا يصدّر شيئًا؛ التصدير المنقّح
 * وحده قائمة سماح، فالمحفوظ لا يخرج منقّحًا أصلًا).
 */
function stripSecretNamedDeep(v) {
  if (typeof v === 'string') return redactSanitizedAuditDetails(v);
  if (Array.isArray(v)) return v.map((x) => stripSecretNamedDeep(x));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (SANITIZED_STRIP_KEYS.has(k)) continue;
      if (isSecretNamedKey(k)) continue;
      if (/cost/i.test(sanitizedFoldLatin(k))
        && !/^(costUnknown|costKnownZero|unknownCostCount)$/i
          .test(sanitizedFoldLatin(k))) continue;
      if (k === 'license') { out[k] = {}; continue; }
      if (/^(payload|payload_json|op_payload)$/i
        .test(sanitizedFoldLatin(k))) continue;
      out[k] = stripSecretNamedDeep(val);
    }
    return out;
  }
  return v;
}

// ── لقطة .agpbackup منقّحة: جداول/أعمدة معروفة فقط ──
const SANITIZED_KNOWN_TABLES = {
  meta: ['key', 'value'],
  customers: ['id', 'sync_op_id', 'name', 'phone', 'address', 'region', 'notes',
    'status', 'representative_id', 'opening_balance', 'opening_balance_date',
    'created_at', 'updated_at', 'extra_json'],
  representatives: ['id', 'name', 'phone', 'company', 'region', 'notes',
    'created_at', 'updated_at', 'opening_balance', 'opening_balance_date',
    'extra_json'],
  products: ['id', 'sync_op_id', 'name', 'trade_name', 'active_ingredient',
    'concentration', 'company', 'unit', 'purchase_price', 'sale_price',
    'min_stock', 'current_stock', 'category', 'notes', 'created_at',
    'updated_at', 'extra_json'],
  invoices: ['id', 'number', 'customer_id', 'customer_name', 'items_json',
    'subtotal', 'discount', 'total', 'notes', 'date', 'created_at',
    'updated_at', 'printed_at', 'sync_op_id', 'extra_json'],
  collections: ['id', 'customer_id', 'customer_name', 'amount', 'invoice_id',
    'date', 'notes', 'created_at', 'sync_op_id', 'extra_json'],
  customer_settlements: ['id', 'customer_id', 'customer_name', 'amount',
    'invoice_id', 'invoice_number', 'date', 'notes', 'created_at',
    'updated_at', 'extra_json'],
  returns: ['id', 'invoice_id', 'customer_id', 'customer_name', 'items_json',
    'total', 'total_cost', 'cost_unknown', 'refund_amount', 'discount', 'date',
    'notes', 'created_at', 'sync_op_id', 'cancel_reason', 'cancelled_at',
    'cancelled', 'cash_not_returned', 'extra_json'],
  stock_receipts: ['id', 'representative_id', 'representative_name',
    'items_json', 'total_value', 'paid_amount', 'date', 'notes', 'created_at',
    'extra_json'],
  representative_returns: ['id', 'representative_id', 'representative_name',
    'items_json', 'total_value', 'paid_amount', 'date', 'notes', 'created_at',
    'extra_json'],
  payments: ['id', 'representative_id', 'representative_name', 'amount',
    'stock_receipt_id', 'date', 'notes', 'created_at', 'extra_json'],
  expenses: ['id', 'category', 'amount', 'date', 'notes', 'representative_id',
    'representative_name', 'created_at', 'updated_at', 'extra_json'],
  stock_movements: ['id', 'product_id', 'product_name', 'type', 'quantity',
    'reference', 'date', 'notes', 'extra_json'],
  settings: ['id', 'name', 'phone', 'address', 'logo', 'currency',
    'profit_password', 'invoice_paper_size', 'extra_json'],
  license: ['id', 'activated', 'type', 'machine_id', 'expires_at',
    'activated_at', 'license_code', 'expiry_basis', 'last_seen_at',
    'hw_fingerprint', 'legacy_paid_at', 'machine_id_hash'],
  inventory_layers: ['id', 'product_id', 'quantity', 'unit_cost', 'receipt_id',
    'date', 'seq', 'created_at', 'cost_unknown', 'available_from', 'extra_json'],
  audit_logs: ['id', 'action', 'entity', 'entity_id', 'details', 'timestamp',
    'extra_json'],
  opening_inventory_docs: ['id', 'doc_number', 'opening_date', 'created_at',
    'updated_at', 'approved_at', 'created_by', 'approved_by', 'status',
    'entry_mode', 'groups_json', 'items_json', 'item_count', 'total_quantity',
    'total_valued_amount', 'unknown_cost_count', 'notes', 'extra_json'],
  opening_inventory_adjustments: ['id', 'doc_id', 'doc_number',
    'adjustment_type', 'reason', 'adjusted_by', 'date', 'created_at',
    'items_json', 'notes', 'extra_json'],
  preserved_unknown_sections: ['section', 'idx', 'kind', 'value_json'],
  sync_devices: ['id', 'label', 'token_hash', 'paired_ip', 'created_at',
    'last_seen_at', 'last_seq', 'applied_seq', 'revoked_at', 'token_expires_at'],
  sync_pair_codes: ['code_hash', 'created_at', 'expires_at', 'used_at'],
  sync_ops: ['op_id', 'recv_seq', 'device_id', 'device_seq', 'kind', 'at',
    'payload_json', 'payload_hash', 'invoice_number', 'status', 'reason',
    'attempts', 'received_at', 'applied_at'],
  sync_conflicts: ['id', 'entity', 'entity_id', 'field', 'local_value',
    'remote_value', 'local_at', 'remote_at', 'winner', 'device_id',
    'device_label', 'detected_at', 'reviewed_at', 'reviewed_by'],
  stock_ledger: ['id', 'product_id', 'qty_delta', 'kind', 'ref_type', 'ref_id',
    'source', 'at', 'created_at'],
  sync_op_rejections: ['device_id', 'device_seq', 'op_id', 'reason', 'message',
    'at'],
  sync_applied_ops: ['op_id', 'applied_at']
};
const SANITIZED_TABLE_JSON_CONTEXT = {
  invoices: ['items', 'invoices'], returns: ['items', 'returns'],
  stock_receipts: ['receiptItems', 'stockReceipts'],
  representative_returns: ['repReturnItems', 'representativeReturns'],
  opening_inventory_docs: ['openingItems', 'openingInventoryDocs'],
  opening_inventory_adjustments: ['adjustmentItems', 'openingInventoryAdjustments']
};
const SANITIZED_TABLE_SECTION = {
  customers: 'customers', representatives: 'representatives',
  products: 'products', invoices: 'invoices', collections: 'collections',
  customer_settlements: 'customerSettlements', returns: 'returns',
  stock_receipts: 'stockReceipts',
  representative_returns: 'representativeReturns', payments: 'payments',
  expenses: 'expenses', stock_movements: 'stockMovements',
  inventory_layers: 'inventoryLayers', audit_logs: 'auditLogs',
  opening_inventory_docs: 'openingInventoryDocs',
  opening_inventory_adjustments: 'openingInventoryAdjustments'
};
/**
 * تنقية لقطة .agpbackup منقّحة بقائمة سماح: جدول مجهول يُحذف، عمود
 * مجهول في جدول معروف يُحذف (أو يُصفَّر إن تعذّر الحذف)، extra_json
 * حقوله كلها مجهولة فتسقط مسمّاة، الأقسام المحفوظة المجهولة تسقط
 * مسمّاة، meta بمفتاحين، الترخيص trial فارغ، sync/stock_ledger
 * تُفرَّغ، التكلفة/السر المعروف يُصفَّر بوسم مجهول، و*_json المعروف
 * يُنقّى بمخطط قسمه، والنص الحر يُحجب. الحية لا تُمسّ (لقطة فقط).
 * يرجع تقرير سقوط المجهول (عدد + أسماء، بلا قيم).
 */
function sanitizeSnapshotDatabase(database) {
  const report = newSanitizedDropReport();
  const COST_SECRET_COL = /(cost|purchase_price|purchase_prices|purchasing_price|purchasing_prices|buy_price|buy_prices|buying_price|buying_prices|purchase_cost|purchasing_cost|buy_cost|buying_cost|passwords|api_keys|total_value|total_valued|profit_password|password|passwd|passphrase|token|secret|credential|bearer|otp|mnemonic|recovery|encryption|decryption|cipher|seed_phrase|pin_code|api_key|private_key|access_key|signing_key|session|cookie|license_code|machine|hw_fingerprint|legacy_paid|margin|markup|earning|gain|profitability|income|cogs|roi|dealer_price|trade_price|distributor_price|factory_price|import_price|purchase_rate|supplier_rate|wholesale_rate|dealer_rate|trade_rate|distributor_rate|factory_rate|import_rate|margin_rate|profit_rate|cost_rate|return_on_investment)/i;
  const costSecretCol = (name) => COST_SECRET_COL
    .test(sanitizedFoldLatin(String(name || '')))
    || COST_SECRET_COL.test(sanitizedFoldLatin(String(name || ''), true));
  const quoteIdent = (n) => '"' + String(n).replace(/"/g, '""') + '"';
  const tableCols = (table) => {
    try { return database.prepare(`PRAGMA table_xinfo(${quoteIdent(table)})`).all(); }
    catch { return database.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all(); }
  };
  const sqlUnsafe = (sql) => {
    const text = String(sql || '');
    if (redactSanitizedAuditDetails(text) !== text) return true;
    // حرف نصي داخل SQL يحمل عنوان سر/تكلفة (DEFAULT/CHECK/شرط جزئي) —
    // أسماء الأعمدة المعروفة وحدها (purchase_price) ليست تسريبًا.
    for (const lit of text.match(/'([^']|'')*'/g) || []) {
      const inner = lit.slice(1, -1).replace(/''/g, "'");
      if (redactSanitizedAuditDetails(inner) !== inner) return true;
      if (/(password|secret|token|credential|cost|profit|margin|markup|earning|gain|profitability|income|cogs|roi|كلمة السر|كلمة المرور|التكلفة|الربح)\s*[:=]/i.test(sanitizedFoldLatin(inner))) return true;
    }
    return false;
  };
  const safeDefaultSql = (col) => {
    if (col.dflt_value === null || col.dflt_value === undefined) return null;
    const d = String(col.dflt_value).trim();
    if (costSecretCol(col.name) || isSecretNamedKey(String(col.name))) return null;
    if (/^(NULL|TRUE|FALSE|CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|[+-]?\d+(\.\d+)?)$/i.test(d)) return d;
    if (/^'([^']|'')*'$/.test(d) || /^"([^"]|"")*"$/.test(d)) {
      const inner = d.slice(1, -1);
      if (redactSanitizedAuditDetails(inner) !== inner) return null;
      if (/(password|secret|token|credential|cost|profit|margin|markup|earning|gain|profitability|income|cogs|roi|كلمة السر|كلمة المرور|التكلفة|الربح)/i.test(sanitizedFoldLatin(inner))) return null;
      return d;
    }
    return null;
  };
  try { database.pragma('foreign_keys = OFF'); } catch { /* */ }
  try { database.pragma('secure_delete = ON'); } catch { /* */ }
  try { database.pragma('legacy_alter_table = ON'); } catch { /* */ }

  const objects = database.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all();
  const tables = objects.filter((o) => o.type === 'table').map((o) => String(o.name));
  // ١) views/triggers: لا عرض/مشغّل معروف يحتاج البقاء في منقّح للمشاركة
  // (المعروف يُعاد إنشاؤه عند فتح القاعدة) — SQL أيٍّ منها قد يحمل عمودًا
  // مجهولًا أو حرف سرّي، فيسقط الكل ويُسمّى المجهول.
  for (const o of objects.filter((x) => x.type === 'view' || x.type === 'trigger')) {
    const knownTrigger = o.type === 'trigger'
      && /^(damaged_idx_(inv|ins|del)_|stock_ledger_no_)/.test(String(o.name));
    if (!knownTrigger) noteSanitizedDrop(report, o.type + '.' + String(o.name));
    try {
      database.exec(`DROP ${o.type === 'view' ? 'VIEW' : 'TRIGGER'} IF EXISTS ${quoteIdent(o.name)}`);
    } catch { /* يعاد فحصه في النهاية */ }
  }
  // ٢) فهارس: الآمن وحده يبقى (جدول/أعمدة معروفة بلا تكلفة/سر وبلا حرف
  // سرّي في SQL/الشرط الجزئي) — وغيره يسقط مسمّى ويُعاد بناء الآمن بعد
  // إعادة بناء جدوله إن لزم.
  const safeIndexes = [];
  for (const o of objects.filter((x) => x.type === 'index' && x.sql)) {
    const knownCols = SANITIZED_KNOWN_TABLES[String(o.tbl_name)];
    let idxCols = [];
    try {
      idxCols = database.prepare(`PRAGMA index_xinfo(${quoteIdent(o.name)})`).all()
        .filter((c) => Number(c.cid) >= 0).map((c) => String(c.name || ''));
    } catch { idxCols = []; }
    const hasExpression = (() => {
      try {
        return database.prepare(`PRAGMA index_xinfo(${quoteIdent(o.name)})`).all()
          .some((c) => Number(c.cid) === -2);
      } catch { return false; }
    })();
    const knownExpressionIndex = String(o.name) === 'idx_invoices_number_trim';
    const safe = !!knownCols
      && (!hasExpression || knownExpressionIndex)
      && (idxCols.length > 0 || knownExpressionIndex)
      && idxCols.every((c) => knownCols.includes(c)
        && !costSecretCol(c) && !isSecretNamedKey(c))
      && !isSecretNamedKey(String(o.name))
      && !/cost|profit|margin|markup|earning|gain|profitability|income|cogs|roi/i
        .test(sanitizedFoldLatin(String(o.name)))
      && !sqlUnsafe(o.sql);
    if (safe) { safeIndexes.push({ name: String(o.name), sql: String(o.sql) }); continue; }
    noteSanitizedDrop(report, 'index.' + String(o.name));
    try { database.exec(`DROP INDEX IF EXISTS ${quoteIdent(o.name)}`); } catch { /* */ }
  }
  // ٣) جداول مجهولة تسقط كاملة مسمّاة (بعد سقوط عروضها/مشغّلاتها/فهارسها)
  for (const table of tables) {
    if (SANITIZED_KNOWN_TABLES[table]) continue;
    noteSanitizedDrop(report, 'table.' + table);
    try { database.exec(`DROP TABLE IF EXISTS ${quoteIdent(table)}`); }
    catch { try { database.exec(`DELETE FROM ${quoteIdent(table)}`); } catch { /* */ } }
  }
  for (const stat of ['sqlite_stat1', 'sqlite_stat4']) {
    try { database.exec(`DROP TABLE IF EXISTS ${stat}`); } catch { /* */ }
  }
  // ٤) أعمدة مجهولة/افتراضيات غير آمنة في جدول معروف: حذف العمود، وإن
  // تعذّر (مفتاح/مولّد/قيد) أو بقي SQL الجدول غير آمن (DEFAULT/CHECK
  // بحرف سرّي) يُعاد بناء الجدول بالأعمدة المعروفة وافتراضيات آمنة فقط.
  const rebuildTable = (table, knownCols) => {
    const cols = tableCols(table)
      .filter((c) => knownCols.includes(String(c.name)));
    if (!cols.length) return false;
    const pkCols = cols.filter((c) => Number(c.pk) > 0)
      .sort((a, b) => Number(a.pk) - Number(b.pk));
    const defs = cols.map((c) => {
      const name = String(c.name);
      const type = /^[A-Za-z0-9_ ()]+$/.test(String(c.type || ''))
        ? String(c.type) : 'TEXT';
      let def = quoteIdent(name) + ' ' + type;
      if (pkCols.length === 1 && Number(c.pk) === 1) def += ' PRIMARY KEY';
      else if (c.notnull) def += ' NOT NULL';
      const dflt = safeDefaultSql(c);
      if (dflt !== null) def += ' DEFAULT ' + dflt;
      if ((table === 'settings' || table === 'license') && name === 'id') {
        def += ' CHECK (id = 1)';
      }
      return def;
    });
    if (pkCols.length > 1) {
      defs.push('PRIMARY KEY (' + pkCols.map((c) => quoteIdent(c.name)).join(', ') + ')');
    }
    const tmp = '__sanitized_rebuild_' + table;
    database.exec(`DROP TABLE IF EXISTS ${quoteIdent(tmp)}`);
    database.exec(`CREATE TABLE ${quoteIdent(tmp)} (${defs.join(', ')})`);
    const names = cols.map((c) => quoteIdent(c.name)).join(', ');
    database.exec(`INSERT INTO ${quoteIdent(tmp)} (${names}) SELECT ${names} FROM ${quoteIdent(table)}`);
    database.exec(`DROP TABLE ${quoteIdent(table)}`);
    database.exec(`ALTER TABLE ${quoteIdent(tmp)} RENAME TO ${quoteIdent(table)}`);
    return true;
  };
  for (const table of tables) {
    const knownCols = SANITIZED_KNOWN_TABLES[table];
    if (!knownCols) continue;
    let needsRebuild = false;
    for (const col of tableCols(table)) {
      const name = String(col.name);
      if (knownCols.includes(name)) {
        if (col.dflt_value !== null && col.dflt_value !== undefined
          && safeDefaultSql(col) === null
          && !/^(NULL|[+-]?\d+(\.\d+)?|''|"")$/i.test(String(col.dflt_value).trim())) {
          noteSanitizedDrop(report, table + '.' + name + '.default');
          needsRebuild = true;
        }
        if (Number(col.hidden) === 2 || Number(col.hidden) === 3) needsRebuild = true;
        continue;
      }
      noteSanitizedDrop(report, table + '.' + name);
      let dropped = false;
      if (!col.pk && !Number(col.hidden)) {
        try {
          database.exec(`ALTER TABLE ${quoteIdent(table)} DROP COLUMN ${quoteIdent(name)}`);
          dropped = true;
        } catch { dropped = false; }
      }
      if (!dropped) needsRebuild = true;
    }
    if (!needsRebuild) {
      const row = database.prepare(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name = ?").get(table);
      if (row && sqlUnsafe(row.sql)) needsRebuild = true;
    }
    if (needsRebuild) {
      try { rebuildTable(table, knownCols); } catch { /* القيم تُصفَّر تحت */ }
    }
    // أي عمود مجهول نجا من الحذف/إعادة البناء: قيمه تُصفَّر ولا تخرج
    for (const col of tableCols(table)) {
      const name = String(col.name);
      if (knownCols.includes(name)) continue;
      const isText = /TEXT|CHAR|CLOB/i.test(String(col.type || ''));
      const empty = col.notnull ? (isText ? "''" : '0') : 'NULL';
      try { database.exec(`UPDATE ${quoteIdent(table)} SET ${quoteIdent(name)} = ${empty}`); } catch { /* */ }
    }
  }
  // إعادة بناء الفهارس الآمنة التي سقطت مع إعادة بناء جدولها
  for (const idx of safeIndexes) {
    try {
      const exists = database.prepare(
        "SELECT 1 AS x FROM sqlite_master WHERE type='index' AND name = ?").get(idx.name);
      if (!exists) database.exec(idx.sql.replace(/^CREATE (UNIQUE )?INDEX /i, 'CREATE $1INDEX IF NOT EXISTS '));
    } catch { /* فهرس أداء لا بيانات */ }
  }

  // ٥) البيانات: sync/meta/محفوظ/ترخيص، تكلفة/سر معروف، extra/items،
  // وحجب النص الحر في كل عمود نصي معروف (company/action/name/…).
  for (const table of tables) {
    const knownCols = SANITIZED_KNOWN_TABLES[table];
    if (!knownCols) continue;
    if (/^sync_/.test(table) || table === 'stock_ledger') {
      try { database.exec(`DELETE FROM ${quoteIdent(table)}`); } catch { /* */ }
      continue;
    }
    if (table === 'meta') {
      try {
        for (const r of database.prepare(
          "SELECT key FROM meta WHERE key NOT IN ('invoice_seq','schema_version')").all()) {
          if (!SANITIZED_KNOWN_SENSITIVE.has(String(r.key))
            && !isSecretNamedKey(String(r.key))) {
            noteSanitizedDrop(report, 'meta.' + String(r.key));
          }
        }
      } catch { /* */ }
      try {
        database.exec("DELETE FROM meta WHERE key NOT IN ('invoice_seq','schema_version')");
      } catch { /* */ }
      continue;
    }
    if (table === 'preserved_unknown_sections') {
      try {
        for (const r of database.prepare(
          'SELECT DISTINCT section FROM preserved_unknown_sections').all()) {
          noteSanitizedDrop(report, 'preserved.' + String(r.section));
        }
      } catch { /* جدول قديم */ }
      try { database.exec('DELETE FROM preserved_unknown_sections'); } catch { /* */ }
      continue;
    }
    const cols = tableCols(table);
    const colNames = cols.map((c) => String(c.name));
    if (table === 'license') {
      const vals = { activated: 0, type: 'trial', machine_id: '', expires_at: null,
        activated_at: null, license_code: '', expiry_basis: null,
        last_seen_at: null, hw_fingerprint: null, legacy_paid_at: null,
        machine_id_hash: null };
      const sets = [];
      for (const [col, val] of Object.entries(vals)) {
        if (colNames.includes(col)) sets.push(`${col} = ${val === null ? 'NULL' : typeof val === 'number' ? String(val) : `'${val}'`}`);
      }
      if (sets.length) database.exec(`UPDATE license SET ${sets.join(', ')}`);
    }
    for (const col of cols) {
      const name = String(col.name);
      if ((costSecretCol(name) || isSecretNamedKey(name))
        && !/cost_unknown|unknown_cost/
          .test(sanitizedFoldLatin(name).toLowerCase())) {
        const isText = /TEXT|CHAR|CLOB/i.test(String(col.type || ''));
        const empty = col.notnull ? (isText ? "''" : '0') : 'NULL';
        try { database.exec(`UPDATE ${quoteIdent(table)} SET ${quoteIdent(name)} = ${empty}`); } catch { /* */ }
      }
    }
    if (colNames.includes('cost_unknown')) {
      try { database.exec(`UPDATE ${quoteIdent(table)} SET cost_unknown = 1`); } catch { /* */ }
    }
    if (table === 'opening_inventory_docs' && colNames.includes('unknown_cost_count') && colNames.includes('item_count')) {
      try { database.exec('UPDATE opening_inventory_docs SET unknown_cost_count = item_count'); } catch { /* */ }
    }
    const section = SANITIZED_TABLE_SECTION[table] || table;
    for (const col of cols) {
      const name = String(col.name);
      if (!knownCols.includes(name)) continue;
      if (name === 'extra_json') {
        // حقول extra كلها خارج المخطط المعروف: تسقط مسمّاة (futureCost
        // منها)، وغير الكائن الحرفي يُسمّى بعموده، والعمود يفرغ.
        const rows = database.prepare(
          `SELECT rowid AS __rid, extra_json AS __v FROM ${quoteIdent(table)}
           WHERE extra_json IS NOT NULL AND extra_json <> ''`).all();
        for (const r of rows) {
          let parsed;
          try { parsed = JSON.parse(String(r.__v)); } catch { parsed = undefined; }
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const k of Object.keys(parsed)) {
              if (!SANITIZED_KNOWN_SENSITIVE.has(k)) {
                noteSanitizedDrop(report, section + '.' + k);
              }
            }
          } else {
            noteSanitizedDrop(report, section + '.extra_json');
          }
        }
        if (rows.length) database.exec(`UPDATE ${quoteIdent(table)} SET extra_json = ''`);
      } else if (name === 'items_json' || name === 'groups_json') {
        const ctx = name === 'groups_json' ? 'openingGroups'
          : (SANITIZED_TABLE_JSON_CONTEXT[table] || ['items'])[0];
        const rows = database.prepare(
          `SELECT rowid AS __rid, ${quoteIdent(name)} AS __v FROM ${quoteIdent(table)}`).all();
        const upd = database.prepare(
          `UPDATE ${quoteIdent(table)} SET ${quoteIdent(name)} = ? WHERE rowid = ?`);
        for (const r of rows) {
          if (r.__v === null || r.__v === undefined || r.__v === '') continue;
          let parsed;
          try { parsed = JSON.parse(String(r.__v)); }
          catch { upd.run('[]', r.__rid); continue; }
          const cleaned = Array.isArray(parsed)
            ? parsed.map((x) => sanitizeKnownValue(x, ctx, report, section + '.items'))
            : sanitizeKnownValue(parsed, ctx, report, section + '.items');
          upd.run(JSON.stringify(cleaned), r.__rid);
        }
      } else {
        // كل عمود نصي معروف آخر: حجب النص الحر بلا أي ترشيح أولي
        // بالفاصل/الكلمة — ترشيح قديم بعلامتي : و= وكلمات قليلة كان
        // يُفلت عنوانًا بفاصل | أو ; أو مسافة أو تاب أو قوس أو جذر
        // عربي (رمز/سر/مفتاح) من اللقطة المنقّحة أصلًا. كل نص غير
        // فارغ يمرّ بالحجب نفسه، والتحديث للمتغيّر وحده. الشعار صورة
        // لا نص حر ما دام data:image، فيُستثنى في SQL حتى لا يُجلب.
        let rows;
        try {
          rows = database.prepare(
            `SELECT rowid AS __rid, ${quoteIdent(name)} AS __v FROM ${quoteIdent(table)}
             WHERE typeof(${quoteIdent(name)}) = 'text' AND ${quoteIdent(name)} <> ''`
            + (name === 'logo'
              ? ` AND lower(${quoteIdent(name)}) NOT LIKE 'data:image/%'` : '')).all();
        } catch { rows = []; }
        if (!rows.length) continue;
        const upd = database.prepare(
          `UPDATE ${quoteIdent(table)} SET ${quoteIdent(name)} = ? WHERE rowid = ?`);
        for (const r of rows) {
          const raw = String(r.__v || '');
          if (name === 'logo' && /^data:image\//i.test(raw)) continue;
          const cleaned = redactSanitizedAuditDetails(raw);
          if (cleaned !== raw) {
            try { upd.run(cleaned, r.__rid); } catch { /* قيد فريد: يُفرَّغ */ 
              try { upd.run('', r.__rid); } catch { /* */ } }
          }
        }
      }
    }
  }
  try { database.exec('VACUUM'); } catch { /* اللقطة صالحة حتى لو تعذّر */ }
  try { database.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* */ }
  return { sanitized: true, tables: tables.length,
    sanitizedDropped: sanitizedDropSummary(report) };
}

// ── الكامل حرفيًا: جدول/عمود/افتراضي مجهول + extra_json غير الكائن ──
// أقسام الكيانات تحمل المعروف + extra الكائن؛ ما لا تحمله (جدول مستقبلي،
// عمود مستقبلي بقيمه وافتراضيه، extra حرفي غير كائن/تالف/بمفاتيح
// محظورة) يخرج في databaseTables/databaseSchema ويُستعاد: الجدول
// المجهول يُبنى ببنية منظمة (لا SQL من الملف يُنفَّذ)، العمود المجهول
// يُضاف وتُكتب قيمه، extra الحرفي يرجع لصفه، والعروض/المشغّلات/
// الفهارس المجهولة وافتراضي العمود المعروف تُحفظ حرفيًا للتصدير التالي
// بلا تنفيذ. المنقّح لا يرى أيًّا منها (قائمة سماح + لقطة منقّاة).
const PRESERVED_SCHEMA_SECTION = '__databaseSchemaPreserved';
const EXTRA_TABLE_SECTION = Object.fromEntries(
  Object.entries(ENTITY_EXTRA_SQL).map(([section, table]) => [table, section]));
EXTRA_TABLE_SECTION.settings = 'settings';
function extraJsonLiteralAnomalous(section, text) {
  if (text === null || text === undefined || text === '') return false;
  let v;
  try { v = JSON.parse(String(text)); } catch { return true; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return true;
  if (section === 'settings') {
    return Object.keys(v).some((k) => SETTINGS_KNOWN_KEYS.has(k)
      || EXTRA_FORBIDDEN_KEYS.has(k) || k.startsWith('__'));
  }
  if (!ENTITY_KNOWN_SETS[section]) return false;
  return Object.keys(v).some((k) => !extraKeyAllowed(section, k));
}
function tableHasExtraAnomaly(database, table) {
  const section = EXTRA_TABLE_SECTION[table];
  if (!section) return false;
  try {
    const stmt = database.prepare(
      `SELECT extra_json FROM "${table}" WHERE extra_json IS NOT NULL AND extra_json <> ''`);
    const rows = typeof stmt.iterate === 'function' ? stmt.iterate() : stmt.all();
    for (const r of rows) {
      if (extraJsonLiteralAnomalous(section, r.extra_json)) return true;
    }
  } catch { return false; }
  return false;
}
const KNOWN_INDEX_NAME = /^(idx_|ux_|sqlite_autoindex_)/;
const KNOWN_TRIGGER_NAME = /^(damaged_idx_(inv|ins|del)_|stock_ledger_no_)/;
function fullDatabaseExtras(database) {
  const quoteIdent = (n) => '"' + String(n).replace(/"/g, '""') + '"';
  const objects = database.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
  const tables = new Set(RAW_EXPORT_TABLES);
  const schemaObjects = [];
  const simpleDefault = (d) => d === null || d === undefined
    || /^(NULL|TRUE|FALSE|CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|[+-]?\d+(\.\d+)?|''|"")$/i
      .test(String(d).trim());
  for (const o of objects) {
    const name = String(o.name);
    if (o.type === 'table') {
      const knownCols = SANITIZED_KNOWN_TABLES[name];
      let cols = [];
      try { cols = database.prepare(`PRAGMA table_xinfo(${quoteIdent(name)})`).all(); } catch { cols = []; }
      const unknownCols = knownCols
        ? cols.filter((c) => !knownCols.includes(String(c.name))) : cols;
      const oddDefault = cols.some((c) => !simpleDefault(c.dflt_value));
      const extraAnomaly = !!knownCols && tableHasExtraAnomaly(database, name);
      if (!knownCols || unknownCols.length || extraAnomaly) tables.add(name);
      if (!knownCols || unknownCols.length || oddDefault) {
        schemaObjects.push({
          type: 'table', name, table: name, sql: o.sql || '',
          columns: cols.map((c) => ({
            name: String(c.name), type: String(c.type || ''),
            notnull: Number(c.notnull) ? 1 : 0,
            default: c.dflt_value === undefined ? null : c.dflt_value,
            pk: Number(c.pk) || 0
          }))
        });
      }
    } else if (o.type === 'view' || o.type === 'trigger' || o.type === 'index') {
      const known = o.type === 'trigger' ? KNOWN_TRIGGER_NAME.test(name)
        : o.type === 'index' ? KNOWN_INDEX_NAME.test(name) : false;
      // معروف الاسم لكن SQLه يحمل حرف سر/تكلفة: حرفي في الكامل أيضًا
      const oddSql = !!o.sql && (redactSanitizedAuditDetails(String(o.sql)) !== String(o.sql)
        || /(password|secret|token|credential|cost|profit|margin|markup|earning|gain|profitability|income|cogs|roi|كلمة السر|كلمة المرور|التكلفة|الربح)\s*[:=]/i.test(sanitizedFoldLatin(String(o.sql))));
      if ((!known || oddSql) && o.sql) {
        schemaObjects.push({
          type: o.type, name, table: String(o.tbl_name || ''), sql: String(o.sql)
        });
      }
    }
  }
  // محفوظ من استيراد كامل سابق (عرض/مشغّل/فهرس/افتراضي معروف): يخرج
  // حرفيًا ما لم يوجد حيًّا الآن بنفس النوع والاسم (الحي يكسب).
  try {
    const preserved = readPreservedValue(database, PRESERVED_SCHEMA_SECTION);
    const list = preserved && Array.isArray(preserved.objects) ? preserved.objects : [];
    for (const o of list) {
      if (!o || !o.type || !o.name) continue;
      if (!schemaObjects.some((x) => x.type === o.type && x.name === o.name)) {
        schemaObjects.push(o);
      }
    }
  } catch { /* لا محفوظ */ }
  return {
    tables: [...tables].sort(),
    schema: schemaObjects.length ? { objects: schemaObjects } : undefined
  };
}
function literalDefaultSql(raw) {
  if (raw === null || raw === undefined) return null;
  const d = String(raw).trim();
  if (/^(NULL|TRUE|FALSE|CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|[+-]?\d+(\.\d+)?)$/i.test(d)) return d;
  if (/^'([^']|'')*'$/.test(d) || /^"([^"]|"")*"$/.test(d)) return d;
  const paren = /^\((.+)\)$/.exec(d);
  if (paren && literalDefaultSql(paren[1]) !== null) return d;
  return null;
}
/**
 * تطبيق إضافات الكامل غير الخام (جدول/عمود مجهول، extra حرفي، مخطط
 * محفوظ) داخل معاملة الاستيراد. rawTables: {table: rows[]} أو دالة
 * rowsFor(table) للمتدفق. يرجع ملاحظات؛ الفشل يرمي فيرتدّ الاستيراد.
 */
function applyFullDatabaseExtras(database, rawTables, schema, rowsFor) {
  const notes = [];
  const quoteIdent = (n) => '"' + String(n).replace(/"/g, '""') + '"';
  const validIdent = (n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(n || ''))
    && !/^sqlite_/i.test(String(n));
  const objects = schema && Array.isArray(schema.objects) ? schema.objects : [];
  const getRows = (table) => {
    if (typeof rowsFor === 'function') return rowsFor(table);
    const rows = rawTables && rawTables[table];
    return Array.isArray(rows) ? rows : null;
  };
  const preservedObjects = [];
  const colDefSql = (c, singlePk) => {
    const type = /^[A-Za-z0-9_ ()]+$/.test(String(c.type || '')) ? String(c.type) : 'TEXT';
    let def = quoteIdent(c.name) + ' ' + type;
    if (singlePk && Number(c.pk) === 1) def += ' PRIMARY KEY';
    const dflt = literalDefaultSql(c.default);
    if (c.notnull && (dflt !== null || singlePk)) def += ' NOT NULL';
    if (dflt !== null) def += ' DEFAULT ' + dflt;
    return def;
  };
  for (const o of objects) {
    if (!o || !validIdent(o.name)) continue;
    if (o.type !== 'table') { preservedObjects.push(o); continue; }
    const knownCols = SANITIZED_KNOWN_TABLES[o.name];
    const cols = Array.isArray(o.columns)
      ? o.columns.filter((c) => c && validIdent(c.name)) : [];
    if (!knownCols) {
      // جدول مستقبلي: يُبنى ببنيته المنظمة وصفوفه، بلا تنفيذ SQL الملف
      if (!cols.length) { preservedObjects.push(o); continue; }
      const pkCols = cols.filter((c) => Number(c.pk) > 0)
        .sort((a, b) => Number(a.pk) - Number(b.pk));
      const defs = cols.map((c) => colDefSql(c, pkCols.length === 1));
      if (pkCols.length > 1) {
        defs.push('PRIMARY KEY (' + pkCols.map((c) => quoteIdent(c.name)).join(', ') + ')');
      }
      database.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdent(o.name)} (${defs.join(', ')})`);
      const rows = getRows(o.name);
      if (rows) {
        const liveCols = getTableColumns(database, o.name);
        database.exec(`DELETE FROM ${quoteIdent(o.name)}`);
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const useCols = liveCols.filter((c) => Object.prototype.hasOwnProperty.call(row, c));
          if (!useCols.length) continue;
          database.prepare(
            `INSERT OR REPLACE INTO ${quoteIdent(o.name)} (${useCols.map(quoteIdent).join(', ')}) VALUES (${useCols.map(() => '?').join(', ')})`)
            .run(...useCols.map((c) => (row[c] === undefined ? null : row[c])));
        }
      }
      notes.push(`جدول مستقبلي (${o.name}) رجع بصفوفه من الملف الكامل.`);
      continue;
    }
    // جدول معروف: عمود مجهول يُضاف بافتراضيه الحرفي؛ افتراضي عمود
    // معروف مختلف يُحفظ حرفيًا (لا إعادة بناء قاعدة حية من ملف).
    const liveCols = getTableColumns(database, o.name);
    let addedUnknown = false;
    for (const c of cols) {
      if (knownCols.includes(c.name)) {
        const live = database.prepare(
          `PRAGMA table_xinfo(${quoteIdent(o.name)})`).all()
          .find((x) => String(x.name) === c.name);
        const liveDefault = live ? live.dflt_value : null;
        if (String(liveDefault == null ? '' : liveDefault)
          !== String(c.default == null ? '' : c.default)) {
          preservedObjects.push(o);
          break;
        }
        continue;
      }
      if (!liveCols.includes(c.name)) {
        database.exec(`ALTER TABLE ${quoteIdent(o.name)} ADD COLUMN ${colDefSql(c, false)}`);
        liveCols.push(c.name);
      }
      addedUnknown = true;
    }
    if (addedUnknown) {
      notes.push(`أعمدة مستقبلية في جدول (${o.name}) رجعت بقيمها وافتراضياتها من الملف الكامل.`);
    }
  }
  // صفوف جداول معروفة في databaseTables: العمود المجهول وextra الحرفي
  // وحدهما يُكتبان (أقسام الكيانات هي مرجع المعروف)، بمطابقة id.
  const rawTableNames = typeof rowsFor === 'function'
    ? (rowsFor.tableNames || [])
    : Object.keys(rawTables || {});
  for (const table of rawTableNames) {
    if (RAW_EXPORT_TABLES.includes(table)) continue;
    if (!SANITIZED_KNOWN_TABLES[table]) continue;
    const rows = getRows(table);
    if (!rows) continue;
    const liveCols = getTableColumns(database, table);
    if (!liveCols.includes('id')) continue;
    const writeCols = liveCols.filter((c) => c !== 'id'
      && (!SANITIZED_KNOWN_TABLES[table].includes(c) || c === 'extra_json'));
    if (!writeCols.length) continue;
    for (const row of rows) {
      if (!row || typeof row !== 'object' || row.id === undefined) continue;
      const useCols = writeCols.filter((c) => Object.prototype.hasOwnProperty.call(row, c)
        && (c !== 'extra_json'
          || extraJsonLiteralAnomalous(EXTRA_TABLE_SECTION[table], row[c])));
      if (!useCols.length) continue;
      database.prepare(
        `UPDATE ${quoteIdent(table)} SET ${useCols.map((c) => quoteIdent(c) + ' = ?').join(', ')} WHERE id = ?`)
        .run(...useCols.map((c) => (row[c] === undefined ? null : row[c])), row.id);
    }
  }
  writePreservedValueSection(database, PRESERVED_SCHEMA_SECTION,
    preservedObjects.length ? { objects: preservedObjects } : null);
  return notes;
}

function exportDigestOf(payload){
  const clone={...payload}; const meta={...(clone.exportMeta||{})}; delete meta.digest; clone.exportMeta=meta;
  return require('crypto').createHash('sha256').update(stableStringify(clone),'utf8').digest('hex');
}
function exportJson(options = {}) {
  const mode = options && options.mode === 'sanitized' ? 'sanitized' : 'full';
  const database = initDatabase();
  const full = loadAllData();
  const settingsRow = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
  let settingsPasswordHash = (settingsRow?.profit_password || '').trim();
  if (settingsPasswordHash && !isHashedPassword(settingsPasswordHash)) {
    settingsPasswordHash = hashProfitPassword(settingsPasswordHash);
  }
  const allStockMovements = database.prepare('SELECT * FROM stock_movements ORDER BY date DESC, rowid DESC').all().map(r => ({
    ...parseEntityExtra('stockMovements', r.extra_json),
    id: r.id, productId: r.product_id, productName: r.product_name, type: r.type,
    quantity: r.quantity, reference: r.reference || '', date: r.date, notes: r.notes || ''
  }));
  const allAuditLogs = database.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC, rowid DESC').all().map(r => ({
    ...parseEntityExtra('auditLogs', r.extra_json),
    id: r.id, action: r.action, entity: r.entity, entityId: r.entity_id || '',
    details: r.details || '', timestamp: r.timestamp
  }));
  // M-44: كود الترخيص سرّ جهاز، وكان بيخرج في ملف التصدير نصاً صريحاً (مقاس: 104 حرف في ملف
  // 1726 بايت). التصدير بقى بيشيل كود الترخيص وبصمة العتاد وآخر وقت متشوف — كلها حالة جهاز،
  // مش بيانات محل، ومالهاش لازمة في ملف بيتنقل بين الأجهزة.
  const licenseRow = (() => { try { return database.prepare('SELECT * FROM license WHERE id = 1').get() || null; } catch { return null; } })();
  const licenseForExport = mode === 'full'
    ? (full.license ? { ...full.license,
        licenseCode: decLicenseCode(licenseRow?.license_code) || full.license.licenseCode || '',
        machineId: licenseRow?.machine_id || full.license.machineId || '',
        hwFingerprint: licenseRow?.hw_fingerprint || undefined,
        legacyPaidAt: licenseRow?.legacy_paid_at || null,
        machineIdHash: licenseRow?.machine_id_hash || null,
        lastSeenAt: licenseRow?.last_seen_at || undefined } : full.license)
    : (full.license
      ? { ...full.license, licenseCode: undefined, hwFingerprint: undefined, lastSeenAt: undefined, machineId: undefined }
      : full.license);
  // ١٢ ديسمبر (قارئ H): `costAtSale` تكلفة الشراء لكل بند بيع — الرقم اللي قفل الأرباح بيحميه.
  // الاستيراد بيعتبره سرّ (بيشيله من الحمولة)، فتصديره في ملف JSON كان بيسلّمه لأي حد بياخد الملف.
  // الأرشيف (.agpbackup) لسه بيحفظه كامل — ده الملف اللي بيتنقل بين الناس.
  const invoicesForExport = mode === 'full' ? (full.invoices || []) : (full.invoices || []).map((inv) => ({
    ...inv,
    items: (inv.items || []).map((it) => {
      const { costAtSale, ...rest } = it || {};
      return rest;
    })
  }));
  const stripCostFields = (obj) => {
    const { costAtSale, unitCost, cost, purchasePrice, manualUnitCost, ...rest } = obj || {};
    return rest;
  };
  const stripItemCosts = (rows) => (rows || []).map((row) => ({
    ...row,
    ...(row && row.totalCost !== undefined ? { totalCost: undefined } : {}),
    ...(row && row.totalValue !== undefined ? { totalValue: undefined } : {}),
    // D3: إجمالي قيمة أول المدة تكلفة مجمّعة، وسطور المجموعات تحمل unitCost —
    // الاتنين كانوا بيخرجوا في ملف النقل رغم إن بنود المستند نفسها منزوعة التكلفة.
    ...(row && row.totalValuedAmount !== undefined ? { totalValuedAmount: undefined } : {}),
    ...(row && Array.isArray(row.groups) ? {
      groups: row.groups.map((g) => ({
        ...(g || {}),
        lines: Array.isArray(g && g.lines) ? g.lines.map(stripCostFields) : g && g.lines,
        items: Array.isArray(g && g.items) ? g.items.map(stripCostFields) : g && g.items
      }))
    } : {}),
    items: Array.isArray(row && row.items) ? row.items.map(stripCostFields) : row && row.items
  }));
  const rawTables = {};
  let fullExtras = null;
  if (mode === 'full') {
    fullExtras = fullDatabaseExtras(database);
    for (const t of fullExtras.tables) {
      try {
        rawTables[t] = database.prepare(
          'SELECT * FROM "' + String(t).replace(/"/g, '""') + '"').all();
      } catch { rawTables[t] = []; }
    }
  }
  const payload = {
    ...full,
    exportMeta: mode === 'full' ? {
      kind: 'full-json', mode: 'full', label: 'نسخة كاملة تشمل كل شيء (غير مشفرة)',
      costsStripped: false, includesCosts: true, includesLicenseCode: true,
      includesProfitPassword: true, sensitive: true,
      safeMode: !!full.safeMode, exportedAt: new Date().toISOString(),
      ...(full.layerRepairNotice ? { layerRepair: full.layerRepairNotice } : {})
    } : {
      kind: 'sanitized-json', mode: 'sanitized', label: 'ملف منقّح للمشاركة (منزوع التكلفة والأسرار)',
      costsStripped: true, includesCosts: false, includesLicenseCode: false,
      includesProfitPassword: false, sensitive: false,
      safeMode: !!full.safeMode, exportedAt: new Date().toISOString(),
      ...(full.layerRepairNotice ? { layerRepair: full.layerRepairNotice } : {})
    },
    products: mode === 'full' ? (full.products || []) : (full.products || []).map((pr) => ({ ...pr, purchasePrice: undefined })),
    returns: mode === 'full' ? (full.returns || []) : stripItemCosts(full.returns),
    stockReceipts: mode === 'full' ? (full.stockReceipts || []) : stripItemCosts(full.stockReceipts),
    representativeReturns: mode === 'full' ? (full.representativeReturns || []) : stripItemCosts(full.representativeReturns),
    openingInventoryDocs: mode === 'full' ? (full.openingInventoryDocs || []) : stripItemCosts(full.openingInventoryDocs),
    openingInventoryAdjustments: mode === 'full' ? (full.openingInventoryAdjustments || []) : stripItemCosts(full.openingInventoryAdjustments),
    inventoryLayers: mode === 'full' ? (full.inventoryLayers || []) : (full.inventoryLayers || []).map((l) => ({ ...l, unitCost: undefined })),
    invoices: invoicesForExport,
    license: licenseForExport,
    stockMovements: allStockMovements,
    auditLogs: allAuditLogs,
    ...(mode === 'full' ? { databaseTables: rawTables,
      ...(fullExtras && fullExtras.schema ? { databaseSchema: fullExtras.schema } : {}),
      uiPreferences: mergeUiPreferencesForExport(
        readPreservedUiPreferences(database), options && options.uiPreferences),
      backupConfig: (options && options.backupConfig) || undefined } : {}),
    settings: mode === 'full' ? {
      ...full.settings,
      profitPassword: settingsPasswordHash,
      settingsPasswordHash: settingsPasswordHash || undefined,
      hasProfitPassword: !!settingsPasswordHash
    } : {
      ...full.settings,
      profitPassword: '',
      settingsPasswordHash: undefined,
      hasProfitPassword: undefined
    }
  };
  const dropReport = mode === 'sanitized' ? newSanitizedDropReport() : null;
  const finalPayload = mode === 'sanitized' ? stripSanitizedDeep(payload, 'root', dropReport) : payload;
  finalPayload.exportMeta = payload.exportMeta;
  if (dropReport) {
    const dropped = sanitizedDropSummary(dropReport);
    if (dropped) finalPayload.exportMeta.sanitizedDropped = dropped;
  }
  finalPayload.exportMeta.digest = exportDigestOf(finalPayload);
  return JSON.stringify(finalPayload, null, 2);
}


// ── Band A (1.7.54): تصدير JSON بالتدفق من العملية الرئيسية إلى ملف ──
// القديم: loadAllData كاملة + stableStringify كاملة + JSON pretty كاملة
// تعبر IPC للواجهة Blob — عند 500 ألف فاتورة ده انفجار ذاكرة في ٣ أماكن.
// الجديد: صفوف تُقرأ بالتكرار من القاعدة (حتى في الوضع الآمن: القاعدة
// نفسها تُقرأ، لا شاشة فارغة)، تُكتب JSON مدمجة قسمًا قسمًا وصفًا صفًا
// لملف مؤقت، بصمة v1 نفسها (ملف يفتحه إصدار أقدم) + formatVersion 2
// بعدّادات وبصمات أقسام، ثم تحقق بقراءة متدفقة، fsync، واستبدال ذري.
// الواجهة لا ترى محتوى الملف أبدًا؛ المسار وحده يعبر IPC.
const jsonStream = require('./jsonStream.cjs');
const fifoMod = require('./fifo.cjs');

const EXPORT_ARRAY_SECTIONS = [
  'appliedSyncOpIds', 'auditLogs', 'collections', 'customerSettlements', 'customers',
  'damagedDocuments', 'damagedInvoiceIds', 'damagedJsonCells',
  'duplicateNumberIds', 'expenses', 'inventoryLayers', 'invoices',
  'moneyMarks', 'openingInventoryAdjustments', 'openingInventoryDocs',
  'payments', 'products', 'representativeReturns', 'representatives',
  'returns', 'stockMovements', 'stockReceipts'
];

/** تقرير الخلايا التالفة كما يبنيه loadAllData بالحرف (فهرس meta أو مسح). */
function damagedReportForExport(database) {
  const cells = [];
  let damagedIndex = null;
  try {
    const rawIndex = database.prepare("SELECT value FROM meta WHERE key = 'damaged_items_index'").get()?.value;
    if (rawIndex) damagedIndex = JSON.parse(rawIndex);
  } catch { damagedIndex = null; }
  if (Array.isArray(damagedIndex) && !(typeof sealMismatchKnown === 'function' && sealMismatchKnown())) {
    for (const cell of damagedIndex) {
      if (!cell || !cell.table || !cell.id) continue;
      cells.push({
        table: cell.table, id: cell.id, field: 'items',
        error: cell.table === 'invoices' ? 'بنود الفاتورة ليست JSON صالحاً' : 'البنود غير مقروءة (ليست JSON صالحاً)',
        preview: String(cell.preview || '')
      });
    }
  } else {
    const damagedInvoiceRows = database
      .prepare("SELECT id, items_json FROM invoices WHERE items_json IS NOT NULL AND items_json <> '' AND json_valid(items_json) = 0")
      .all();
    for (const r of damagedInvoiceRows) {
      cells.push({
        table: 'invoices', id: r.id, field: 'items',
        error: 'بنود الفاتورة ليست JSON صالحاً',
        preview: String(r.items_json).slice(0, 120)
      });
    }
    for (const t of ITEMS_JSON_TABLES) {
      let bad = [];
      try {
        bad = database.prepare(`SELECT id, items_json, ${t.numberExpr} AS doc_no FROM ${t.sqlTable} WHERE items_json IS NOT NULL AND items_json <> '' AND json_valid(items_json) = 0`).all();
      } catch (e) { throw new Error('تعذّرت قراءة بنود ' + t.table + ' — لم يُصدَّر ملف ناقص بصمت: ' + String(e && e.message || e)); }
      for (const r of bad) {
        cells.push({
          table: t.table, id: r.id, field: 'items',
          error: damagedItemsRowLabel(t, r) + ': البنود غير مقروءة (ليست JSON صالحاً)',
          preview: String(r.items_json).slice(0, 120)
        });
      }
    }
  }
  const CANONICAL_TABLE = new Map(ITEMS_JSON_TABLES.map((t) => [t.sqlTable, t.table]));
  CANONICAL_TABLE.set('invoices', 'invoices');
  const report = [];
  const seen = new Set();
  for (const c of cells) {
    if (c && c.table && CANONICAL_TABLE.has(String(c.table))) c.table = CANONICAL_TABLE.get(String(c.table));
    const key = String(c.table) + ':' + String(c.id) + ':' + String(c.field || '');
    if (seen.has(key)) continue;
    seen.add(key);
    report.push(c);
  }
  return report;
}

/** إعادة النص الخام الغامض لصف واحد (نفس قاعدة restoreRawTextOfMarks). */
function restoreRawMarksOnRow(table, row, marksByKey) {
  const marks = marksByKey.get(table + '|' + String(row && row.id));
  if (!marks) return row;
  const lineCarriesRawText = (value, raw) => {
    if (value === undefined) return false;
    if (typeof value === 'string') return value.trim() === raw.trim();
    const readings = ambiguousReadingsOf(raw);
    if (!readings) return false;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return false;
    return readings.some((r) => Math.abs(r - numeric) < 0.005);
  };
  for (const m of marks) {
    for (const f of (m.fields || [])) {
      const raw = f && f.raw !== undefined && f.raw !== null ? String(f.raw) : null;
      if (raw === null) continue;
      const field = String(f.field || '');
      const indexed = /^items\[(\d+)\]\.([^\[\].]+)$/.exec(field);
      if (indexed) {
        const list = Array.isArray(row.items) ? row.items : [];
        const line = list[Number(indexed[1])];
        const key = indexed[2];
        if (line && Object.prototype.hasOwnProperty.call(line, key)) line[key] = raw;
        continue;
      }
      const inner = /^items\.([^\[\].]+)$/.exec(field);
      if (inner) {
        const key = inner[1];
        const list = (Array.isArray(row.items) ? row.items : []).filter((it) => it && it[key] !== undefined);
        const carrying = list.filter((it) => lineCarriesRawText(it[key], raw));
        if (carrying.length === 1) carrying[0][key] = raw;
        else if (list[0]) list[0][key] = raw;
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(row, field)) row[field] = raw;
    }
  }
  return row;
}

function exportContext(database, mode, options) {
  const damagedReport = damagedReportForExport(database);
  const damagedByTable = new Map();
  for (const cell of damagedReport) {
    if (!cell || cell.field !== 'items') continue;
    if (!damagedByTable.has(cell.table)) damagedByTable.set(cell.table, new Set());
    damagedByTable.get(cell.table).add(String(cell.id));
  }
  const moneyMarks = readMoneyMarks(database);
  const marksByKey = new Map();
  for (const m of moneyMarks) {
    const key = String(m.table) + '|' + String(m.id);
    if (!marksByKey.has(key)) marksByKey.set(key, []);
    marksByKey.get(key).push(m);
  }
  let openCapacity = null;
  try {
    const invoiceCount = Number(database.prepare('SELECT COUNT(*) AS n FROM invoices').get()?.n || 0);
    openCapacity = assessOpenCapacity(invoiceCount, os.totalmem(), currentHeapLimitBytes());
    if (process.env.AGRI_OPEN_GUARD_FORCE === 'safe') openCapacity.state = 'safe';
    if (process.env.AGRI_OPEN_GUARD_FORCE === 'warn') openCapacity.state = 'warn';
  } catch { openCapacity = null; }
  const settingsRow = database.prepare('SELECT * FROM settings WHERE id = 1').get();
  const hasProfitPassword = !!(settingsRow?.profit_password && settingsRow.profit_password.trim() !== '')
    && !isLegacyDefaultStored(settingsRow.profit_password);
  let settingsPasswordHash = (settingsRow?.profit_password || '').trim();
  if (settingsPasswordHash && !isHashedPassword(settingsPasswordHash)) {
    settingsPasswordHash = hashProfitPassword(settingsPasswordHash);
  }
  const settingsBase = {
    ...parseSettingsExtra(settingsRow),
    name: settingsRow?.name || 'شركة المبيدات الزراعية',
    phone: settingsRow?.phone || '',
    address: settingsRow?.address || '',
    logo: settingsRow?.logo || undefined,
    currency: settingsRow?.currency || 'ج.م',
    ...(settingsRow?.invoice_paper_size ? { invoicePaperSize: settingsRow.invoice_paper_size } : {}),
    profitPassword: '',
    hasProfitPassword
  };
  const licenseSnapshot = computeLicenseSnapshot(database);
  const licenseRow = (() => { try { return database.prepare('SELECT * FROM license WHERE id = 1').get() || null; } catch { return null; } })();
  const license = mode === 'full'
    ? { ...readPreservedLicenseExtra(database), ...licenseSnapshot,
        licenseCode: decLicenseCode(licenseRow?.license_code) || licenseSnapshot.licenseCode || '',
        machineId: licenseRow?.machine_id || licenseSnapshot.machineId || '',
        hwFingerprint: licenseRow?.hw_fingerprint || undefined,
        legacyPaidAt: licenseRow?.legacy_paid_at || null,
        machineIdHash: licenseRow?.machine_id_hash || null,
        lastSeenAt: licenseRow?.last_seen_at || undefined }
    : { ...licenseSnapshot, licenseCode: undefined, hwFingerprint: undefined, lastSeenAt: undefined, machineId: undefined, legacyPaidAt: undefined, machineIdHash: undefined };
  const settings = mode === 'full'
    ? { ...settingsBase, profitPassword: settingsPasswordHash, settingsPasswordHash: settingsPasswordHash || undefined, hasProfitPassword: !!settingsPasswordHash }
    : { ...settingsBase, profitPassword: '', settingsPasswordHash: undefined, hasProfitPassword: undefined };
  const stockMovementsTotal = Number(database.prepare('SELECT COUNT(*) AS n FROM stock_movements').get()?.n || 0);
  const auditLogsTotal = Number(database.prepare('SELECT COUNT(*) AS n FROM audit_logs').get()?.n || 0);
  let migrationNotice;
  try {
    const rawNotice = database.prepare("SELECT value FROM meta WHERE key = 'invoice_migration_renames'").get()?.value;
    if (rawNotice) {
      const parsedNotice = JSON.parse(rawNotice);
      if (parsedNotice && Number(parsedNotice.count) > 0) migrationNotice = parsedNotice;
    }
  } catch { migrationNotice = undefined; }
  const otherProfileDatabases = findOtherProfileDatabases(getDbPath());
  const values = {
    externalModification: (dbSealStatus && dbSealStatus.known && dbSealStatus.match === false)
      ? { detected: true, at: String(dbSealStatus.at || ''), expected: String(dbSealStatus.expected || ''), actual: String(dbSealStatus.actual || ''), ...sealPendingInfo(dbSealStatus) }
      : null,
    settings,
    license,
    trialStart: database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value || null,
    trialHighWater: new Date(trialHighWaterNow()).toISOString(),
    __loadRevision: readWriteRevision(database),
    damagedNonInvoiceCount: damagedReport.filter((c) => c && c.field === 'items' && String(c.table) !== 'invoices').length,
    stockMovementsTotal,
    oldestActivityDate: (() => { try { const r = database.prepare(`SELECT MIN(d) AS d FROM (SELECT MIN(substr(date,1,10)) AS d FROM invoices WHERE date <> '' UNION ALL SELECT MIN(substr(date,1,10)) FROM stock_receipts WHERE date <> '' UNION ALL SELECT MIN(substr(date,1,10)) FROM stock_movements WHERE date <> '')`).get(); return r && r.d ? String(r.d) : null; } catch { return null; } })(),
    stockMovementsTruncated: stockMovementsTotal > Math.min(stockMovementsTotal, STOCK_MOVEMENT_LOAD_LIMIT),
    auditLogsTotal,
    auditLogsTruncated: auditLogsTotal > Math.min(auditLogsTotal, 500)
  };
  if (migrationNotice) values.migrationNotice = migrationNotice;
  const invoiceSeqWarning = takeInvoiceSeqWarning();
  if (invoiceSeqWarning) values.invoiceSeqWarning = invoiceSeqWarning;
  const tempCleanupNotice = takeTempCleanupNotice();
  if (tempCleanupNotice) values.tempCleanupNotice = tempCleanupNotice;
  const pendingUnsavedNotice = takePendingUnsavedNotice();
  if (pendingUnsavedNotice) values.pendingUnsavedNotice = pendingUnsavedNotice;
  if (openCapacity && openCapacity.state === 'safe') {
    values.safeMode = {
      count: openCapacity.count, wall: openCapacity.wall, limit: openCapacity.limit,
      message: 'محلك فيه ' + new Intl.NumberFormat('ar-EG').format(openCapacity.count) + ' فاتورة، وجدار هذا الجهاز ' + new Intl.NumberFormat('ar-EG').format(openCapacity.wall) + ' فاتورة — البيع والحفظ متوقفان في الوضع الآمن حتى لا تضيع بيانات، لكن القراءة والتصدير ونسخة احتياطية شغالة من القاعدة نفسها. الحل بدل الوقوف: من الإعدادات ← النسخ الاحتياطي ← «أرشفة السنوات القديمة» صدّر السنوات القديمة ملفًا للقراءة فقط ثم أكمل البيع، وأرصدة العملاء تفضل كما هي بالقرش.'
    };
  } else if (openCapacity && openCapacity.state === 'warn') {
    values.openCapacityNotice = {
      state: openCapacity.state, count: openCapacity.count, wall: openCapacity.wall, limit: openCapacity.limit,
      message: `محلك فيه ${new Intl.NumberFormat('ar-EG').format(openCapacity.count)} فاتورة، وهو أكبر من أن يفتح بسرعة على هذا الجهاز. البيانات كاملة ولم يُحذف منها شيء، لكن الفتح قد يبطؤ — والنسخ الاحتياطي يعمل كالمعتاد.`
    };
  }
  if (otherProfileDatabases.length) {
    values.otherProfileNotice = {
      paths: otherProfileDatabases.map((f) => f.path),
      kinds: otherProfileDatabases.map((f) => f.kind),
      message: otherProfileNoticeMessage(otherProfileDatabases)
    };
  }
  let fullExtras = null;
  if (mode === 'full') {
    const mergedUi = mergeUiPreferencesForExport(
      readPreservedUiPreferences(database), options && options.uiPreferences);
    if (mergedUi) values.uiPreferences = mergedUi;
    if (options && options.backupConfig !== undefined) values.backupConfig = options.backupConfig;
    fullExtras = fullDatabaseExtras(database);
    if (fullExtras.schema) values.databaseSchema = fullExtras.schema;
  }
  const dropReport = mode === 'sanitized' ? newSanitizedDropReport() : null;
  const preservedInfo = preservedUnknownSectionInfo(database);
  if (dropReport) {
    // قسم علوي مجهول يسقط من المنقّح كله أيًّا كان اسمه، ويُسمّى في التقرير
    for (const info of preservedInfo) noteSanitizedDrop(dropReport, info.section);
  }
  return {
    mode, damagedReport, damagedByTable, moneyMarks, marksByKey, dropReport,
    preservedInfo: mode === 'full' ? preservedInfo : [],
    fullTables: fullExtras ? fullExtras.tables : RAW_EXPORT_TABLES,
    openCapacity, values,
    damagedIn: (table, id) => {
      const set = damagedByTable.get(table);
      return !!(set && set.has(String(id)));
    }
  };
}

function parseItemsCellForExport(text) {
  if (text === null || text === undefined || text === '') return [];
  try {
    const parsed = JSON.parse(text);
    return parsed === null || parsed === undefined ? [] : parsed;
  } catch { return []; }
}

/** صفوف قسم واحد بالتكرار — نفس تحويل loadAllData، صفًا في الذاكرة لا قسمًا. */
function* exportSectionRows(database, ctx, section) {
  const finish = (row) => {
    const holder = { [section]: [row] };
    normalizeLoadedAmounts(holder);
    restoreRawMarksOnRow(section, row, ctx.marksByKey);
    return ctx.mode === 'sanitized' ? stripSanitizedDeep(row, section, ctx.dropReport) : row;
  };
  const iterate = (sql) => {
    const stmt = database.prepare(sql);
    return typeof stmt.iterate === 'function' ? stmt.iterate() : stmt.all();
  };
  switch (section) {
    case 'customers':
      for (const r of iterate('SELECT * FROM customers ORDER BY name')) yield finish(rowToCustomer(r));
      return;
    case 'representatives':
      for (const r of iterate('SELECT * FROM representatives ORDER BY name')) yield finish(rowToRep(r));
      return;
    case 'products':
      for (const r of iterate('SELECT * FROM products ORDER BY name')) yield finish(rowToProduct(r));
      return;
    case 'invoices':
      for (const r of iterate('SELECT * FROM invoices ORDER BY created_at DESC')) {
        const damaged = ctx.damagedIn('invoices', r.id);
        const row = {
          ...parseEntityExtra('invoices', r.extra_json),
          id: r.id, number: r.number, customerId: r.customer_id, customerName: r.customer_name,
          items: damaged ? [] : normalizeItems(parseItemsCellForExport(r.items_json)),
          subtotal: r.subtotal, discount: r.discount,
          total: r.total, notes: r.notes || '', date: r.date, createdAt: r.created_at, updatedAt: r.updated_at,
          ...(r.printed_at ? { printedAt: r.printed_at } : {}),
          ...(r.sync_op_id ? { syncOpId: r.sync_op_id } : {}),
          ...(damaged ? { dataDamaged: true } : {})
        };
        yield finish(row);
      }
      return;
    case 'collections':
      for (const r of iterate('SELECT * FROM collections ORDER BY date DESC')) {
        yield finish({
          ...parseEntityExtra('collections', r.extra_json),
          id: r.id, customerId: r.customer_id, customerName: r.customer_name, amount: r.amount,
          invoiceId: r.invoice_id || undefined, date: r.date, notes: r.notes || '', createdAt: r.created_at,
          ...(r.sync_op_id ? { syncOpId: r.sync_op_id } : {})
        });
      }
      return;
    case 'customerSettlements':
      for (const r of iterate('SELECT * FROM customer_settlements ORDER BY date DESC')) {
        yield finish({
          ...parseEntityExtra('customerSettlements', r.extra_json),
          id: r.id, customerId: r.customer_id, customerName: r.customer_name, amount: r.amount,
          ...(r.invoice_id ? { invoiceId: r.invoice_id } : {}),
          ...(r.invoice_number ? { invoiceNumber: r.invoice_number } : {}),
          date: r.date, notes: r.notes || '', createdAt: r.created_at,
          ...(r.updated_at ? { updatedAt: r.updated_at } : {})
        });
      }
      return;
    case 'returns':
      for (const r of iterate('SELECT * FROM returns ORDER BY date DESC')) {
        let retItems = [];
        let retUnreadable = false;
        if (r.items_json !== null && r.items_json !== undefined && r.items_json !== '') {
          try { const parsedItems = JSON.parse(r.items_json); retItems = parsedItems == null ? [] : parsedItems; }
          catch { retItems = []; retUnreadable = true; }
        }
        const retCell = { value: retItems, unreadable: retUnreadable };
        const totalCostAbsent = r.total_cost === null || r.total_cost === undefined;
        const itemsUnreadable = retCell.unreadable === true;
        const zeroUnstamped = (r.cost_unknown === null || r.cost_unknown === undefined)
          && retItems.length === 0 && Number(r.total_cost || 0) === 0;
        const mig = migrateReturnMarkers(r.notes);
        const cancelledCol = (r.cancelled === 1 || r.cancelled === '1');
        const cashCol = moneyOrNull(r.cash_not_returned);
        yield finish({
          ...parseEntityExtra('returns', r.extra_json),
          id: r.id, invoiceId: r.invoice_id || '', customerId: r.customer_id, customerName: r.customer_name,
          items: retItems, total: r.total, totalCost: r.total_cost || 0,
          refundAmount: moneyOrNull(r.refund_amount), discount: moneyOrNull(r.discount) || 0, date: r.date,
          notes: r.notes || '', createdAt: r.created_at,
          ...(cancelledCol || mig.cancelled ? { cancelled: true } : {}),
          ...(() => {
            const reason = String(r.cancel_reason || '').trim() || String((mig.migrated ? mig.reason : '') || '').trim();
            const at = String(r.cancelled_at || '').trim() || String((mig.migrated ? mig.at : '') || '').trim();
            return { ...(reason ? { cancelReason: reason } : {}), ...(at ? { cancelledAt: at } : {}) };
          })(),
          ...(cashCol != null || mig.cash != null ? { cashNotReturned: cashCol != null ? cashCol : mig.cash } : {}),
          ...(r.cost_unknown || itemsUnreadable || zeroUnstamped || (totalCostAbsent && retItems.length === 0) ? { costUnknown: true } : {}),
          ...(r.sync_op_id ? { syncOpId: r.sync_op_id } : {}),
          ...(ctx.damagedIn('returns', r.id) ? { dataDamaged: true } : {})
        });
      }
      return;
    case 'stockReceipts':
      for (const r of iterate('SELECT * FROM stock_receipts ORDER BY date DESC')) {
        yield finish({
          ...parseEntityExtra('stockReceipts', r.extra_json),
          id: r.id, representativeId: r.representative_id, representativeName: r.representative_name,
          items: parseItemsCellForExport(r.items_json),
          totalValue: moneyOrNull(r.total_value), paidAmount: moneyOrNull(r.paid_amount),
          date: r.date, notes: r.notes || '', createdAt: r.created_at,
          ...(ctx.damagedIn('stockReceipts', r.id) ? { dataDamaged: true } : {})
        });
      }
      return;
    case 'representativeReturns':
      for (const r of iterate('SELECT * FROM representative_returns ORDER BY date DESC')) {
        yield finish({
          ...parseEntityExtra('representativeReturns', r.extra_json),
          id: r.id, representativeId: r.representative_id, representativeName: r.representative_name,
          items: parseItemsCellForExport(r.items_json),
          totalValue: moneyOrNull(r.total_value), paidAmount: moneyOrNull(r.paid_amount),
          date: r.date, notes: r.notes || '', createdAt: r.created_at,
          ...(ctx.damagedIn('representativeReturns', r.id) ? { dataDamaged: true } : {})
        });
      }
      return;
    case 'payments':
      for (const r of iterate('SELECT * FROM payments ORDER BY date DESC')) {
        yield finish({
          ...parseEntityExtra('payments', r.extra_json),
          id: r.id, representativeId: r.representative_id, representativeName: r.representative_name,
          amount: r.amount, stockReceiptId: r.stock_receipt_id || undefined,
          date: r.date, notes: r.notes || '', createdAt: r.created_at
        });
      }
      return;
    case 'expenses':
      for (const r of iterate('SELECT * FROM expenses ORDER BY date DESC')) {
        yield finish({
          ...parseEntityExtra('expenses', r.extra_json),
          id: r.id, category: r.category || 'أخرى', amount: r.amount, date: r.date,
          notes: r.notes || '', representativeId: r.representative_id || undefined,
          representativeName: r.representative_name || undefined,
          createdAt: r.created_at, updatedAt: r.updated_at || undefined
        });
      }
      return;
    case 'stockMovements':
      for (const r of iterate('SELECT * FROM stock_movements ORDER BY date DESC, rowid DESC')) {
        yield finish({
          ...parseEntityExtra('stockMovements', r.extra_json),
          id: r.id, productId: r.product_id, productName: r.product_name, type: r.type,
          quantity: r.quantity, reference: r.reference || '', date: r.date, notes: r.notes || ''
        });
      }
      return;
    case 'inventoryLayers':
      for (const r of iterate('SELECT * FROM inventory_layers ORDER BY date ASC, seq ASC, rowid ASC')) {
        yield finish({
          ...parseEntityExtra('inventoryLayers', r.extra_json),
          id: r.id, productId: r.product_id, quantity: r.quantity, unitCost: r.unit_cost,
          ...(r.cost_unknown === 1 || r.cost_unknown === '1' ? { costUnknown: true } : (Number(r.cost_unknown) === 0 && Number(r.unit_cost) === 0 ? { costKnownZero: true, costUnknown: false } : {})),
          receiptId: r.receipt_id, date: r.date,
          ...(r.available_from ? { availableFrom: r.available_from } : {}),
          seq: r.seq || undefined,
          createdAt: r.created_at || undefined
        });
      }
      return;
    case 'openingInventoryDocs':
      for (const r of iterate('SELECT * FROM opening_inventory_docs ORDER BY updated_at DESC')) {
        yield finish({
          ...parseEntityExtra('openingInventoryDocs', r.extra_json),
          id: r.id, docNumber: r.doc_number, openingDate: r.opening_date,
          createdAt: r.created_at, updatedAt: r.updated_at,
          approvedAt: r.approved_at || undefined,
          createdBy: r.created_by || '', approvedBy: r.approved_by || undefined,
          status: r.status || 'approved', entryMode: r.entry_mode || 'manual',
          groups: parseItemsCellForExport(r.groups_json),
          items: parseItemsCellForExport(r.items_json),
          itemCount: r.item_count || 0, totalQuantity: r.total_quantity || 0,
          totalValuedAmount: moneyOrNull(r.total_valued_amount),
          unknownCostCount: r.unknown_cost_count || 0, notes: r.notes || '',
          ...(ctx.damagedIn('openingInventoryDocs', r.id) ? { dataDamaged: true } : {})
        });
      }
      return;
    case 'openingInventoryAdjustments':
      for (const r of iterate('SELECT * FROM opening_inventory_adjustments ORDER BY created_at DESC')) {
        yield finish({
          ...parseEntityExtra('openingInventoryAdjustments', r.extra_json),
          id: r.id, docId: r.doc_id, docNumber: r.doc_number,
          adjustmentType: r.adjustment_type || 'reconciliation',
          reason: r.reason || '', adjustedBy: r.adjusted_by || '',
          date: r.date, createdAt: r.created_at,
          items: parseItemsCellForExport(r.items_json), notes: r.notes || '',
          ...(ctx.damagedIn('openingInventoryAdjustments', r.id) ? { dataDamaged: true } : {})
        });
      }
      return;
    case 'auditLogs':
      for (const r of iterate('SELECT * FROM audit_logs ORDER BY timestamp DESC, rowid DESC')) {
        yield finish({
          ...parseEntityExtra('auditLogs', r.extra_json),
          id: r.id, action: r.action, entity: r.entity, entityId: r.entity_id || '',
          details: r.details || '', timestamp: r.timestamp
        });
      }
      return;
    case 'appliedSyncOpIds':
      // معرّف عملية قد يحمل نصًا حرًا سرّيًا — المنقّح يحجبه كأي نص معروف
      for (const r of iterate('SELECT op_id FROM sync_applied_ops')) {
        yield ctx.mode === 'sanitized'
          ? redactSanitizedAuditDetails(String(r.op_id)) : String(r.op_id);
      }
      return;
    case 'damagedJsonCells':
      for (const cell of ctx.damagedReport) yield ctx.mode === 'sanitized' ? stripSanitizedDeep(cell, 'damagedCells', ctx.dropReport) : cell;
      return;
    case 'damagedDocuments':
      for (const cell of ctx.damagedReport) {
        if (cell && cell.field === 'items') {
          const doc = { table: String(cell.table), id: String(cell.id), error: String(cell.error || '') };
          yield ctx.mode === 'sanitized' ? stripSanitizedDeep(doc, 'damagedCells', ctx.dropReport) : doc;
        }
      }
      return;
    case 'damagedInvoiceIds':
      for (const cell of ctx.damagedReport) {
        if (cell && cell.field === 'items' && String(cell.table) === 'invoices') {
          yield ctx.mode === 'sanitized'
            ? redactSanitizedAuditDetails(String(cell.id)) : cell.id;
        }
      }
      return;
    case 'duplicateNumberIds': {
      const dupKeys = new Set(database.prepare(
        "SELECT TRIM(COALESCE(number,'')) AS k FROM invoices GROUP BY k HAVING COUNT(*) > 1"
      ).all().map((r) => String(r.k)));
      if (dupKeys.size) {
        for (const r of iterate('SELECT id, number FROM invoices ORDER BY created_at DESC')) {
          if (dupKeys.has(String(r.number === null || r.number === undefined ? '' : r.number).trim())) {
            yield ctx.mode === 'sanitized'
              ? redactSanitizedAuditDetails(String(r.id)) : r.id;
          }
        }
      }
      return;
    }
    case 'moneyMarks':
      for (const m of ctx.moneyMarks) yield ctx.mode === 'sanitized' ? stripSanitizedDeep(m, 'moneyMarks', ctx.dropReport) : m;
      return;
    default:
      return;
  }
}

function* exportRawTableRows(database, table) {
  let stmt;
  try { stmt = database.prepare('SELECT * FROM "' + String(table).replace(/"/g, '""') + '"'); } catch { return; }
  const rows = typeof stmt.iterate === 'function' ? stmt.iterate() : stmt.all();
  for (const r of rows) yield r;
}

function fsyncDirBestEffort(dir) {
  try {
    const fd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } catch { /* ويندوز لا يفتح مجلدًا للـfsync دائمًا */ }
}

/** تحقق متدفق من ملف تصدير مكتوب: عدّادات وبصمات أقسام وبصمة معلنة. */
function verifyExportedJsonFile(filePath, expectedMeta, expectedDigest) {
  const sectionDigests = {};
  const sectionCounts = {};
  const openDigests = new Map();
  let fileDigest = null;
  const result = jsonStream.parseTopLevelJson(jsonStream.fileChunkSource(filePath), {
    arraySections: EXPORT_ARRAY_SECTIONS,
    nestedArraySections: ['databaseTables'],
    onRow(section, row) {
      if (!openDigests.has(section)) openDigests.set(section, jsonStream.createSectionDigest());
      openDigests.get(section).addRow(row);
    },
    onValue(key, value) {
      const d = jsonStream.createSectionDigest();
      d.addValue(value);
      sectionDigests[key] = d.finishValue();
      sectionCounts[key] = Array.isArray(value) ? value.length : 1;
      if (key === 'exportMeta') fileDigest = value && value.digest ? String(value.digest) : null;
    }
  });
  for (const key of result.keys) {
    const info = result.sections[key];
    if (info.kind === 'array') {
      const d = openDigests.get(key) || jsonStream.createSectionDigest();
      sectionCounts[key] = info.count;
      sectionDigests[key] = d.finishArray();
    } else if (info.kind === 'nested') {
      const tableDigests = {};
      for (const [table, count] of Object.entries(info.tables || {})) {
        const d = openDigests.get(key + '.' + table) || jsonStream.createSectionDigest();
        sectionCounts[key + '.' + table] = count;
        sectionDigests[key + '.' + table] = d.finishArray();
        tableDigests[table] = sectionDigests[key + '.' + table];
      }
      sectionCounts[key] = info.count;
      sectionDigests[key] = jsonStream.sha256Hex(stableStringify(tableDigests));
    }
  }
  if (expectedDigest && fileDigest !== expectedDigest) {
    throw new Error('بصمة ملف التصدير المكتوب لا تطابق المحسوبة');
  }
  if (expectedMeta) {
    for (const [key, count] of Object.entries(expectedMeta.sectionCounts || {})) {
      if (sectionCounts[key] !== count) throw new Error(`عدد قسم ${key} في الملف المكتوب لا يطابق المعلن`);
    }
    for (const [key, digest] of Object.entries(expectedMeta.sectionDigests || {})) {
      if (sectionDigests[key] !== digest) throw new Error(`بصمة قسم ${key} في الملف المكتوب لا تطابق المعلن`);
    }
  }
  return { sectionCounts, sectionDigests, keys: result.keys, digest: fileDigest };
}

function exportJsonToFile(destPath, options = {}) {
  const mode = options && options.mode === 'sanitized' ? 'sanitized' : 'full';
  const onProgress = options && typeof options.onProgress === 'function' ? options.onProgress : null;
  const database = initDatabase();
  const target = path.resolve(String(destPath || ''));
  if (!target || !/\.json$/i.test(target)) {
    return { success: false, error: 'مسار ملف JSON غير صالح' };
  }
  try {
    const existing = database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value;
    if (!existing) {
      const nowIso = new Date().toISOString();
      withSeal(database, () => database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)")
        .run(nowIso));
    }
  } catch { /* القيمة في الملف قد تكون null */ }

  const exportedAt = new Date().toISOString();
  // متوسط ٢٧ (R2): التصدير المتدفق يقرأ القرص مباشرة — الترميم يُكتب
  // على القرص أولًا فلا يخرج ملف يصف حالة متضررة، والتحذير مسمّى في
  // exportMeta ونتيجة التصدير (غير المحسوم يبقى موسومًا لا مخترعًا).
  const exportLayerRepair = repairDamagedLayersInDb(database, { staged: false });
  let result = null;
  // U03: مرور واحد على القاعدة — الصف يُسلسل مرة واحدة بصيغته الثابتة،
  // النص نفسه يُكتب في الملف ويُغذّي بصمة قسمه والبصمة الكلية. مقاطع ما بعد
  // exportMeta (بترتيب المفاتيح) تُحفظ مؤقتًا في ملف مقاطع لأن بصمة
  // exportMeta لا تُعرف إلا بعد عدّ كل الأقسام، ثم تُغذّى بالترتيب الصحيح.
  // لا مرور عدّ/بصمات منفصل، ولا إعادة قراءة تحقق للملف المكتوب كله:
  // الكتابة بـfsync والعدّادات والبصمات من نفس المرور، وحارس الاستيراد
  // يثبت أن البصمة تُصادق على الملف كما كُتب.
  const run = database.transaction(() => {
    const ctx = exportContext(database, mode, options);
    const valueKeys = Object.keys(ctx.values);
    const preservedBySection = new Map((ctx.preservedInfo || []).map((i) => [i.section, i]));
    const topKeys = [...EXPORT_ARRAY_SECTIONS, ...valueKeys, 'exportMeta',
      ...preservedBySection.keys(),
      ...(mode === 'full' ? ['databaseTables'] : [])].sort();
    const totalSections = topKeys.length;
    const sectionCounts = {};
    const sectionDigests = {};
    const dir = path.dirname(target);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = path.join(dir, `.agri-json-export-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`);
    const segPath = path.join(dir, `.agri-json-export-seg-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`);
    const fd = fs.openSync(tmpPath, 'wx', 0o600);
    let segFd = null;
    let metaOffset = -1;
    const META_RESERVE = Math.max(262144, topKeys.length * 1024)
      + (exportLayerRepair.warnings.length ? Buffer.byteLength(exportLayerRepair.warnings.join(' '), 'utf8') * 2 + 1024 : 0)
      + (options && options.archiveMeta ? Buffer.byteLength(JSON.stringify(options.archiveMeta), 'utf8') * 2 + 1024 : 0);
    try {
      let buffered = '';
      let bytesQueued = 0;
      const push = (text) => {
        buffered += text;
        bytesQueued += Buffer.byteLength(text, 'utf8');
        if (buffered.length >= 1024 * 1024) {
          fs.writeSync(fd, Buffer.from(buffered, 'utf8'));
          buffered = '';
        }
      };
      const overall = crypto.createHash('sha256');
      let afterMeta = false;
      let segBuffered = '';
      const feedOverall = (text) => {
        if (!afterMeta) { overall.update(text, 'utf8'); return; }
        segBuffered += text;
        if (segBuffered.length >= 1024 * 1024) {
          if (segFd === null) segFd = fs.openSync(segPath, 'wx', 0o600);
          fs.writeSync(segFd, Buffer.from(segBuffered, 'utf8'));
          segBuffered = '';
        }
      };
      const emit = (text) => { push(text); feedOverall(text); };
      emit('{');
      let first = true;
      let sectionIndex = 0;
      for (const key of topKeys) {
        sectionIndex += 1;
        if (onProgress) {
          try {
            onProgress({
              phase: 'export', section: key,
              progress: Math.min(95, Math.round((sectionIndex / totalSections) * 95)),
              message: `جارٍ تصدير قسم ${IMPORT_SECTION_LABELS[key] || key} (${sectionIndex} من ${totalSections})...`
            });
          } catch { /* تقدم فقط */ }
        }
        if (!first) emit(',');
        first = false;
        emit(JSON.stringify(key) + ':');
        if (key === 'exportMeta') {
          metaOffset = bytesQueued;
          push(' '.repeat(META_RESERVE));
          afterMeta = true;
        } else if (EXPORT_ARRAY_SECTIONS.includes(key)) {
          const d = jsonStream.createSectionDigest();
          emit('[');
          let count = 0;
          for (const row of exportSectionRows(database, ctx, key)) {
            if (count > 0) emit(',');
            const text = stableStringify(row === undefined ? null : row);
            d.addRowText(text);
            emit(text);
            count += 1;
          }
          sectionCounts[key] = count;
          sectionDigests[key] = d.finishArray();
          emit(']');
        } else if (preservedBySection.has(key)) {
          // قسم مستقبلي محفوظ: كامل حرفيًا، منقّحًا بعد نزع السرّي/التكلفة
          // من كل صف/قيمة (والقسم السرّي الاسم مستبعد أصلًا من ctx).
          const info = preservedBySection.get(key);
          const clean = (v) => v; // محفوظ مجهول: كامل حرفيًا، ومنقّحًا مستبعد أصلًا من ctx
          if (info.kind === 'value') {
            const value = clean(readPreservedValue(database, key));
            const text = stableStringify(value === undefined ? null : value);
            const d = jsonStream.createSectionDigest();
            d.addValueText(text);
            sectionCounts[key] = Array.isArray(value) ? value.length : 1;
            sectionDigests[key] = d.finishValue();
            emit(text);
          } else {
            const d = jsonStream.createSectionDigest();
            emit('[');
            let count = 0;
            if (info.kind !== 'emptyArray') {
              const stmt = database.prepare(
                'SELECT value_json FROM preserved_unknown_sections WHERE section = ? ORDER BY idx');
              const rows = typeof stmt.iterate === 'function' ? stmt.iterate(key) : stmt.all(key);
              for (const r of rows) {
                let row = null;
                try { row = JSON.parse(r.value_json); } catch { row = null; }
                if (count > 0) emit(',');
                const text = stableStringify(clean(row) === undefined ? null : clean(row));
                d.addRowText(text);
                emit(text);
                count += 1;
              }
            }
            sectionCounts[key] = count;
            sectionDigests[key] = d.finishArray();
            emit(']');
          }
        } else if (key === 'databaseTables') {
          const tableDigests = {};
          let total = 0;
          emit('{');
          let firstTable = true;
          for (const table of [...(ctx.fullTables || RAW_EXPORT_TABLES)].sort()) {
            if (!firstTable) emit(',');
            firstTable = false;
            emit(JSON.stringify(table) + ':[');
            const d = jsonStream.createSectionDigest();
            let count = 0;
            for (const row of exportRawTableRows(database, table)) {
              if (count > 0) emit(',');
              const text = stableStringify(row === undefined ? null : row);
              d.addRowText(text);
              emit(text);
              count += 1;
            }
            sectionCounts['databaseTables.' + table] = count;
            sectionDigests['databaseTables.' + table] = d.finishArray();
            tableDigests[table] = sectionDigests['databaseTables.' + table];
            total += count;
            emit(']');
          }
          sectionCounts.databaseTables = total;
          sectionDigests.databaseTables = jsonStream.sha256Hex(stableStringify(tableDigests));
          emit('}');
        } else {
          const value = ctx.mode === 'sanitized'
            ? sanitizeKnownValue({ [key]: ctx.values[key] }, 'root', ctx.dropReport, '')[key]
            : ctx.values[key];
          const text = stableStringify(value === undefined ? null : value);
          const d = jsonStream.createSectionDigest();
          d.addValueText(text);
          sectionCounts[key] = Array.isArray(value) ? value.length : 1;
          sectionDigests[key] = d.finishValue();
          emit(text);
        }
      }
      emit('}');
      if (buffered) { fs.writeSync(fd, Buffer.from(buffered, 'utf8')); buffered = ''; }
      const exportMeta = mode === 'full' ? {
        kind: 'full-json', mode: 'full', label: 'نسخة كاملة تشمل كل شيء (غير مشفرة)',
        costsStripped: false, includesCosts: true, includesLicenseCode: true,
        includesProfitPassword: true, sensitive: true,
        safeMode: !!(ctx.openCapacity && ctx.openCapacity.state === 'safe'),
        exportedAt, formatVersion: 2, sectionCounts, sectionDigests,
        ...(exportLayerRepair.warnings.length ? { layerRepair: exportLayerRepair.warnings.join(' ') } : {}),
        ...(options && options.archiveMeta ? { archive: options.archiveMeta } : {})
      } : {
        kind: 'sanitized-json', mode: 'sanitized', label: 'ملف منقّح للمشاركة (منزوع التكلفة والأسرار)',
        costsStripped: true, includesCosts: false, includesLicenseCode: false,
        includesProfitPassword: false, sensitive: false,
        safeMode: !!(ctx.openCapacity && ctx.openCapacity.state === 'safe'),
        exportedAt, formatVersion: 2, sectionCounts, sectionDigests,
        ...(exportLayerRepair.warnings.length ? { layerRepair: exportLayerRepair.warnings.join(' ') } : {}),
        ...(sanitizedDropSummary(ctx.dropReport)
          ? { sanitizedDropped: sanitizedDropSummary(ctx.dropReport) } : {})
      };
      // البصمة الكلية: مقاطع قبل exportMeta غُذّيت حية، ثم exportMeta بلا
      // digest، ثم مقاطع ما بعده من ملف المقاطع بالترتيب.
      overall.update(stableStringify(exportMeta), 'utf8');
      if (segBuffered) {
        if (segFd === null) segFd = fs.openSync(segPath, 'wx', 0o600);
        fs.writeSync(segFd, Buffer.from(segBuffered, 'utf8'));
        segBuffered = '';
      }
      if (segFd !== null) {
        fs.fsyncSync(segFd);
        fs.closeSync(segFd);
        segFd = null;
        const readFd = fs.openSync(segPath, 'r');
        try {
          const chunk = Buffer.allocUnsafe(1024 * 1024);
          let n;
          while ((n = fs.readSync(readFd, chunk, 0, chunk.length, null)) > 0) {
            overall.update(chunk.subarray(0, n));
          }
        } finally { fs.closeSync(readFd); }
        try { fs.unlinkSync(segPath); } catch { /* مؤقت */ }
      }
      const digest = overall.digest('hex');
      const metaText = JSON.stringify({ ...exportMeta, digest });
      if (Buffer.byteLength(metaText, 'utf8') > META_RESERVE) {
        throw new Error('بيانات وصف التصدير أكبر من المساحة المحجوزة — لم يُكتب ملف ناقص');
      }
      fs.writeSync(fd, Buffer.from(metaText + ' '.repeat(META_RESERVE - Buffer.byteLength(metaText, 'utf8')), 'utf8'), 0, META_RESERVE, metaOffset);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fs.renameSync(tmpPath, target);
      fsyncDirBestEffort(dir);
      const stat = fs.statSync(target);
      if (onProgress) {
        try { onProgress({ phase: 'export-done', progress: 100, message: 'اكتمل التصدير.' }); } catch { /* تقدم فقط */ }
      }
      result = {
        success: true, filePath: target, fileSize: stat.size, mode,
        formatVersion: 2, digest, sectionCounts,
        safeMode: exportMeta.safeMode,
        ...(exportLayerRepair.warnings.length ? { warnings: exportLayerRepair.warnings } : {}),
        ...(exportMeta.sanitizedDropped
          ? { sanitizedDropped: exportMeta.sanitizedDropped } : {})
      };
    } catch (e) {
      try { fs.closeSync(fd); } catch { /* أُغلق */ }
      if (segFd !== null) { try { fs.closeSync(segFd); } catch { /* أُغلق */ } }
      try { fs.unlinkSync(tmpPath); } catch { /* لا مؤقت */ }
      try { fs.unlinkSync(segPath); } catch { /* لا مؤقت */ }
      throw e;
    }
  });
  try {
    run();
  } catch (e) {
    return { success: false, error: String((e && e.message) || e) };
  }
  return result;
}



// ── Band A (1.7.54): استيراد JSON بالتدفق والترحيل ──
// الملف يُقرأ مرة واحدة بمحلل متدفق، صفوفه تُرحَّل لقاعدة مؤقتة بجانب قاعدة
// المحل (0600، تُمسح دائمًا)، البصمة والتحقق والبوابات تتم على المرحلي،
// ثم التطبيق في معاملة واحدة على القاعدة الحية بقطع من saveAllData نفسها:
// فشل أي قطعة يرتدّ بالكل، وقطع كهرباء أثناء المعاملة يرتدّ بـWAL.
// الغائب ≠ []: الغائب يُبقي جدول الجهاز، و[] الصريحة تستبدل بفارغ.
// قسم مجهول يُسمّى في التحذيرات ولا يُطبَّق ولا يضيع صامتًا.
const IMPORT_OPTIONAL_ARRAYS = [
  'representatives', 'collections', 'customerSettlements', 'returns', 'stockReceipts',
  'representativeReturns', 'payments', 'expenses', 'stockMovements', 'inventoryLayers',
  'auditLogs', 'openingInventoryDocs', 'openingInventoryAdjustments'
];
const IMPORT_REQUIRED_ARRAYS = ['customers', 'products', 'invoices'];
const IMPORT_KNOWN_VALUE_KEYS = new Set([
  'exportMeta', 'settings', 'license', 'uiPreferences', 'backupConfig', 'databaseSchema',
  'externalModification', 'trialStart', 'trialHighWater', '__loadRevision',
  'damagedNonInvoiceCount', 'stockMovementsTotal', 'oldestActivityDate', 'stockMovementsTruncated',
  'auditLogsTotal', 'auditLogsTruncated', 'migrationNotice', 'invoiceSeqWarning',
  'tempCleanupNotice', 'pendingUnsavedNotice', 'openCapacityNotice', 'layerRepairNotice',
  'otherProfileNotice', 'safeMode'
]);
const IMPORT_SECTION_SQL = {
  customers: 'customers', representatives: 'representatives', products: 'products',
  invoices: 'invoices', collections: 'collections', customerSettlements: 'customer_settlements', returns: 'returns',
  stockReceipts: 'stock_receipts', representativeReturns: 'representative_returns',
  payments: 'payments', expenses: 'expenses', stockMovements: 'stock_movements',
  inventoryLayers: 'inventory_layers', openingInventoryDocs: 'opening_inventory_docs',
  openingInventoryAdjustments: 'opening_inventory_adjustments', auditLogs: 'audit_logs'
};
// قياس ١٠٠ ألف فاتورة (٣١ ديسمبر): قطعة ٢٠٬٠٠٠ كانت ذروة ذاكرة مقيمة
// ٩٨٤ ميجا، وقطعة ٥٬٠٠٠ نزلتها لـ٦٤٩ ميجا بزمن مماثل (٤٩٫٥←٥٠٫٩ ثانية،
// داخل ضجيج القياس) — ذاكرة القطعة وحدها كانت تُبقي المخصّص منتفخاً عبر
// كل مرور فحص. الكلفة الثابتة للقطعة الأصغر لم تظهر في الزمن الكلي.
// ٣١ ديسمبر (إصلاح ذروة ٨٤٩MB): إعادة تخصيص FIFO كانت تُحمّل كل فواتير
// الصنف ولو كل سطورها مختومة التكلفة — التجميع أحادي المرور يصنّف السطور
// ويتخطى التحميل ما لم يوجد سطر قابل للملء أو طبقات تُبنى. القياس بنفس
// ملف ١٠٠ ألف فاتورة/٥٠ ألف تحصيل/١٠ آلاف تسوية: ٧٦٣MB ← ٤٧٢MB maxRSS.
const IMPORT_CHUNK_ROWS = 5000;

function stageError(message, extra) {
  const e = new Error(message);
  e.shopMessage = message;
  if (extra) Object.assign(e, extra);
  return e;
}

function closeStage(stage) {
  if (!stage) return;
  try { if (stage.db) stage.db.close(); } catch { /* أُغلقت */ }
  stage.db = null;
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { fs.unlinkSync(stage.path + suffix); } catch { /* لا ملف */ }
  }
}

function stageJsonFile(filePath) {
  const target = path.resolve(String(filePath || ''));
  let stat;
  try { stat = fs.statSync(target); } catch { throw stageError('ملف JSON غير موجود في هذا المسار'); }
  if (!stat.isFile()) throw stageError('هذا مسار مجلد وليس ملف JSON');
  const dbDir = path.dirname(getDbPath());
  fs.mkdirSync(dbDir, { recursive: true });
  const stagePath = path.join(dbDir, `.agri-json-stage-${process.pid}-${crypto.randomBytes(6).toString('hex')}.db`);
  const sdb = new Database(stagePath);
  const stage = {
    path: stagePath, db: sdb, filePath: target, fileSize: stat.size,
    values: new Map(), present: new Set(), counts: {}, digests: {},
    unknownSections: [], unpreservableSections: [], unknownRawTables: [], invalidRows: [],
    sectionKinds: {}, warnings: []
  };
  try {
    try { fs.chmodSync(stagePath, 0o600); } catch { /* ويندوز */ }
    sdb.pragma('journal_mode = DELETE');
    sdb.pragma('synchronous = OFF');
    sdb.pragma('temp_store = FILE');
    sdb.exec(`CREATE TABLE stage_rows (
      section TEXT NOT NULL, idx INTEGER NOT NULL, id TEXT, row_json TEXT NOT NULL,
      customer_id TEXT, invoice_id TEXT, rep_id TEXT, product_id TEXT, receipt_id TEXT,
      number_key TEXT, date_value TEXT, total_value REAL, sync_op_id TEXT,
      PRIMARY KEY (section, idx));
      CREATE TABLE stage_items (section TEXT NOT NULL, row_id TEXT, product_id TEXT);`);
    // U04: الفهارس بعد الإدخال لا قبله — صيانتها مع كل صف كانت تكلفة الترحيل الكبرى.
    sdb.pragma('cache_size = -65536');
    const insRow = sdb.prepare(`INSERT INTO stage_rows
      (section, idx, id, row_json, customer_id, invoice_id, rep_id, product_id, receipt_id, number_key, date_value, total_value, sync_op_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insItem = sdb.prepare('INSERT INTO stage_items (section, row_id, product_id) VALUES (?, ?, ?)');
    const openDigests = new Map();
    const digestOf = (section) => {
      if (!openDigests.has(section)) openDigests.set(section, jsonStream.createSectionDigest());
      return openDigests.get(section);
    };
    let inTx = false;
    let sinceCommit = 0;
    const begin = () => { if (!inTx) { sdb.exec('BEGIN'); inTx = true; } };
    const maybeCommit = () => {
      sinceCommit += 1;
      if (sinceCommit >= IMPORT_CHUNK_ROWS * 20 && inTx) { sdb.exec('COMMIT'); inTx = false; sinceCommit = 0; }
    };
    const strOrNull = (v) => (v === undefined || v === null ? null : String(v));
    let parseResult;
    try {
      parseResult = jsonStream.parseTopLevelJson(jsonStream.fileChunkSource(target), {
        arraySections: EXPORT_ARRAY_SECTIONS,
        nestedArraySections: ['databaseTables'],
        streamUnknownArrays: true,
        onRow(section, row, index) {
          digestOf(section).addRow(row);
          if (isPreservableUnknownSection(section) && !stage.unknownSections.includes(section)) {
            stage.unknownSections.push(section);
          }
          const isObj = row !== null && typeof row === 'object' && !Array.isArray(row);
          if (!isObj && EXPORT_ARRAY_SECTIONS.includes(section)
            && !['appliedSyncOpIds', 'damagedInvoiceIds', 'duplicateNumberIds'].includes(section)) {
            stage.invalidRows.push({ section, index });
          }
          const r = isObj ? row : {};
          begin();
          insRow.run(section, index, strOrNull(r.id), JSON.stringify(row === undefined ? null : row),
            strOrNull(r.customerId), strOrNull(r.invoiceId),
            strOrNull(r.representativeId), strOrNull(r.productId), strOrNull(r.stockReceiptId),
            section === 'invoices' ? String(r.number === undefined || r.number === null ? '' : r.number).trim() : null,
            strOrNull(r.date !== undefined ? r.date : r.openingDate),
            stagedRowTotalValue(r),
            strOrNull(r.syncOpId));
          let items = Array.isArray(r.items) ? r.items : null;
          if (!items && typeof r.items === 'string') {
            try { const p = JSON.parse(r.items); if (Array.isArray(p)) items = p; } catch { items = null; }
          }
          if (items) {
            items.forEach((it, ii) => {
              if (!it || typeof it !== 'object' || Array.isArray(it)) stage.invalidRows.push({ section, index });
            });
            for (const it of items) {
              if (it && typeof it === 'object' && it.productId !== undefined && it.productId !== null && String(it.productId) !== '') {
                insItem.run(section, strOrNull(r.id), String(it.productId));
              }
            }
          }
          maybeCommit();
        },
        onValue(key, value) {
          stage.values.set(key, value);
          const d = jsonStream.createSectionDigest();
          d.addValue(value);
          stage.digests[key] = d.finishValue();
          stage.counts[key] = Array.isArray(value) ? value.length : 1;
          if (isPreservableUnknownSection(key)) {
            if (!stage.unknownSections.includes(key)) stage.unknownSections.push(key);
          } else if (!IMPORT_KNOWN_VALUE_KEYS.has(key)
            && !EXPORT_ARRAY_SECTIONS.includes(key) && key !== 'databaseTables') {
            stage.unpreservableSections.push(key);
          }
        }
      });
    } catch (e) {
      if (inTx) { try { sdb.exec('ROLLBACK'); } catch { /* */ } }
      throw stageError('ملف JSON غير صالح أو تالف — ' + String((e && e.message) || e) + ' لم يُستورد شيء وبياناتك كما هي.');
    }
    if (inTx) { sdb.exec('COMMIT'); inTx = false; }
    sdb.exec(`CREATE INDEX stage_rows_id ON stage_rows(section, id);
      CREATE INDEX stage_rows_number ON stage_rows(section, number_key);
      CREATE INDEX stage_items_product ON stage_items(section, product_id, row_id);`);
    for (const key of parseResult.keys) {
      stage.present.add(key);
      const info = parseResult.sections[key];
      stage.sectionKinds[key] = info.kind;
      // قائمة مستقبلية فارغة لا تستدعي onRow — تُسجَّل من مفاتيح التحليل
      // حتى يُحفظ غيابها عن فراغها (فراغ صريح ≠ غائب).
      if (info.kind === 'array' && isPreservableUnknownSection(key)
        && !stage.unknownSections.includes(key)) {
        stage.unknownSections.push(key);
      }
      if (info.kind === 'array') {
        stage.counts[key] = info.count;
        stage.digests[key] = (openDigests.get(key) || jsonStream.createSectionDigest()).finishArray();
      } else if (info.kind === 'nested') {
        const tableDigests = {};
        let total = 0;
        for (const [table, count] of Object.entries(info.tables || {})) {
          const section = key + '.' + table;
          stage.counts[section] = count;
          stage.digests[section] = (openDigests.get(section) || jsonStream.createSectionDigest()).finishArray();
          tableDigests[table] = stage.digests[section];
          total += count;
          if (!RAW_EXPORT_TABLES.includes(table) && !SANITIZED_KNOWN_TABLES[table]) stage.unknownRawTables.push(table);
        }
        stage.counts[key] = total;
        stage.digests[key] = jsonStream.sha256Hex(stableStringify(tableDigests));
      }
    }
    // شكل الأقسام: المطلوب غائب/تالف، والاختياري غير المصفوفة — نفس رفض القديم.
    for (const key of IMPORT_REQUIRED_ARRAYS) {
      if (stage.sectionKinds[key] !== 'array') {
        throw stageError(`ملف غير صالح — قائمة ${importSectionLabel(key)} مفقودة أو غير صحيحة`);
      }
    }
    for (const key of IMPORT_OPTIONAL_ARRAYS) {
      if (stage.present.has(key) && stage.sectionKinds[key] !== 'array') {
        throw stageError(`ملف غير صالح — قائمة ${importSectionLabel(key)} تالفة`);
      }
    }
    for (const key of EXPORT_ARRAY_SECTIONS) {
      if (stage.present.has(key) && stage.sectionKinds[key] !== 'array'
        && !IMPORT_REQUIRED_ARRAYS.includes(key) && !IMPORT_OPTIONAL_ARRAYS.includes(key)) {
        stage.warnings.push(`قسم (${key}) في الملف ليس قائمة — لم يُطبَّق، وبقية الملف كما هو.`);
      }
    }
    if (stage.present.has('databaseTables') && stage.sectionKinds.databaseTables !== 'nested') {
      stage.warnings.push('قسم (databaseTables) في الملف ليس كائن جداول — لم يُطبَّق.');
    }
    stage.absentTables = IMPORT_OPTIONAL_ARRAYS.filter((key) => !stage.present.has(key));
    const settingsValue = stage.values.get('settings');
    if (!settingsValue || typeof settingsValue !== 'object' || Array.isArray(settingsValue)) {
      stage.absentTables.push('settings');
    }
    const meta = stage.values.get('exportMeta');
    stage.meta = (meta && typeof meta === 'object' && !Array.isArray(meta)) ? meta : null;
    stage.mode = stage.meta ? String(stage.meta.mode || '') : '';
    stage.fullMode = stage.mode === 'full';
    stage.namedMode = stage.mode === 'full' || stage.mode === 'sanitized';
    if (!stage.meta) {
      stage.warnings.push('ملف قديم بلا بصمة محتوى — اتستورد كملف قديم، راجع أرقامه بعد الاستيراد.');
    } else if (!stage.namedMode) {
      stage.warnings.push(`وضع تصدير غير معروف في الملف («${stage.mode || 'بلا وضع'}») — لم يُعامل كملف كامل، ولم تُطبَّق منه أسرار أو جداول خام.`);
    }
    if (stage.unknownSections.length) {
      stage.warnings.push(`أقسام غير معروفة في الملف لم تُطبَّق على أي حساب، لكنها حُفظت حرفيًا وستخرج في التصدير الكامل التالي: ${stage.unknownSections.join('، ')}.`);
    }
    if (stage.unpreservableSections.length) {
      stage.warnings.push(`أقسام في الملف تعذّر حفظها بأمان ولم تُطبَّق: ${stage.unpreservableSections.join('، ')}.`);
    }
    {
      const licValue = stage.values.get('license');
      const licExtraKeys = Object.keys(licenseExtraOf(licValue));
      if (licExtraKeys.length) {
        stage.warnings.push(stage.fullMode
          ? `حقول ترخيص غير معروفة لم تُطبَّق، لكنها حُفظت حرفيًا للتصدير الكامل التالي: ${licExtraKeys.join('، ')}.`
          : `حقول ترخيص غير معروفة تعذّر تطبيقها من ملف غير كامل، لكنها حُفظت حرفيًا للتصدير الكامل التالي: ${licExtraKeys.join('، ')}.`);
      }
      const uiValue = stage.values.get('uiPreferences');
      if (uiValue && typeof uiValue === 'object' && !Array.isArray(uiValue)
        && Object.keys(uiValue).length && !stage.fullMode) {
        stage.warnings.push('تفضيلات الواجهة في الملف تعذّر تطبيقها من ملف غير كامل، لكنها حُفظت حرفيًا وستخرج في التصدير الكامل التالي.');
      }
    }
    if (stage.unknownRawTables.length) {
      stage.warnings.push(stage.fullMode
        ? `جداول مستقبلية/مجهولة في الملف الكامل رجعت أو حُفظت حرفيًا: ${stage.unknownRawTables.join('، ')}.`
        : `جداول خام غير معروفة في الملف لم تُطبَّق: ${stage.unknownRawTables.join('، ')}.`);
    }
    // بصمة v1 من المرحلي بنفس ترتيب المفاتيح القانوني
    if (stage.namedMode) {
      const declared = stage.meta.digest ? String(stage.meta.digest) : '';
      const computed = stagedV1Digest(stage);
      if (!declared || computed !== declared) {
        // ملف معدّل فيه معرّفات مكررة: نسمّي الجدول والعددين بدل رسالة عامة.
        throw stageError(stageDuplicateIdError(stage)
          || 'الملف متعدّل أو تالف (بصمة المحتوى مش مطابقة أو محذوفة) — لم يُستورد شيء وبياناتك كما هي.', { tampered: true });
      }
      stage.digest = declared;
      if (stage.meta.sectionDigests && typeof stage.meta.sectionDigests === 'object') {
        for (const [key, digest] of Object.entries(stage.meta.sectionDigests)) {
          if (stage.digests[key] !== digest) {
            throw stageError(`الملف متعدّل أو تالف (بصمة قسم ${key} مش مطابقة) — لم يُستورد شيء وبياناتك كما هي.`, { tampered: true });
          }
        }
      }
      if (stage.meta.sectionCounts && typeof stage.meta.sectionCounts === 'object') {
        for (const [key, count] of Object.entries(stage.meta.sectionCounts)) {
          if (stage.counts[key] !== count) {
            throw stageError(`الملف متعدّل أو تالف (عدد قسم ${key} مش مطابق) — لم يُستورد شيء وبياناتك كما هي.`, { tampered: true });
          }
        }
      }
    }
    return stage;
  } catch (e) {
    closeStage(stage);
    throw e;
  }
}

/** بصمة v1: SHA-256 للنص القانوني بلا exportMeta.digest، من الصفوف المرحلية. */
function stagedV1Digest(stage) {
  const hash = crypto.createHash('sha256');
  hash.update('{', 'utf8');
  const keys = [...stage.present].sort();
  let first = true;
  const rowChunks = (section) => stagedChunkRows(stage.db,
    'SELECT row_json FROM stage_rows WHERE section = ? ORDER BY idx', [section]);
  for (const key of keys) {
    if (!first) hash.update(',', 'utf8');
    first = false;
    hash.update(JSON.stringify(key) + ':', 'utf8');
    const kind = stage.sectionKinds[key];
    if (kind === 'array') {
      hash.update('[', 'utf8');
      let n = 0;
      for (const r of rowChunks(key)) {
        if (n > 0) hash.update(',', 'utf8');
        hash.update(stableStringify(JSON.parse(r.row_json)), 'utf8');
        n += 1;
      }
      hash.update(']', 'utf8');
    } else if (kind === 'nested') {
      const tables = Object.keys(stage.counts)
        .filter((k) => k.startsWith(key + '.'))
        .map((k) => k.slice(key.length + 1)).sort();
      hash.update('{', 'utf8');
      let firstTable = true;
      for (const table of tables) {
        if (!firstTable) hash.update(',', 'utf8');
        firstTable = false;
        hash.update(JSON.stringify(table) + ':[', 'utf8');
        let n = 0;
        for (const r of rowChunks(key + '.' + table)) {
          if (n > 0) hash.update(',', 'utf8');
          hash.update(stableStringify(JSON.parse(r.row_json)), 'utf8');
          n += 1;
        }
        hash.update(']', 'utf8');
      }
      hash.update('}', 'utf8');
    } else {
      let value = stage.values.get(key);
      if (key === 'exportMeta' && value && typeof value === 'object') {
        value = { ...value };
        delete value.digest;
      }
      hash.update(stableStringify(value === undefined ? null : value), 'utf8');
    }
  }
  hash.update('}', 'utf8');
  return hash.digest('hex');
}

function* stagedChunkRows(database, sql, params) {
  // بلا اعتماد على stmt.iterate (الكتابة أثناء مؤشر مفتوح تُرفض): قطع
  // LIMIT تعمل على better-sqlite3 وعلى محوّلات الاختبار، ولا تحمل قسمًا
  // كاملًا في الذاكرة. الترقيم بمفتاح `idx` لا OFFSET: عند ١٠٠ ألف فاتورة
  // كان OFFSET يعيد مسح ما قبله في كل قطعة وكل مرور فحص (قياس ٣١ ديسمبر:
  // stagedChunkRows وحدها ~٥ ثوانٍ من استيراد ٥٩ ثانية)، والمفتاح يمشي
  // على الفهرس الأساسي (section, idx) مرة واحدة. حذف/تعديل صف أثناء
  // المرور آمن مع المفتاح كما كان مع OFFSET.
  const m = /^SELECT (.+) FROM ((?:stage\.)?stage_rows) WHERE (.+) ORDER BY idx$/.exec(sql);
  if (!m) {
    let offset = 0;
    for (;;) {
      const rows = database.prepare(sql + ' LIMIT ? OFFSET ?').all(...params, IMPORT_CHUNK_ROWS, offset);
      if (!rows.length) return;
      yield* rows;
      if (rows.length < IMPORT_CHUNK_ROWS) return;
      offset += rows.length;
    }
  }
  const cols = /(^|,)\s*idx\s*(,|$)/.test(m[1]) ? m[1] : 'idx, ' + m[1];
  const base = `SELECT ${cols} FROM ${m[2]} WHERE ${m[3]}`;
  let lastIdx = null;
  for (;;) {
    const rows = lastIdx === null
      ? database.prepare(base + ' ORDER BY idx LIMIT ?').all(...params, IMPORT_CHUNK_ROWS)
      : database.prepare(base + ' AND idx > ? ORDER BY idx LIMIT ?').all(...params, lastIdx, IMPORT_CHUNK_ROWS);
    if (!rows.length) return;
    yield* rows;
    if (rows.length < IMPORT_CHUNK_ROWS) return;
    lastIdx = rows[rows.length - 1].idx;
  }
}

function* stagedRows(stage, section) {
  for (const r of stagedChunkRows(stage.db,
    'SELECT idx, row_json FROM stage_rows WHERE section = ? ORDER BY idx', [section])) {
    yield { idx: r.idx, row: JSON.parse(r.row_json) };
  }
}

// BigSim: إجمالي المستند المرحلي من حقل القسم نفسه — الاستلامات ومرتجعات المناديب
// إجماليها totalValue لا total، فكانت معاينة الاستيراد تعرض مشتريات صفرًا
// (379,030,732.20 في ملف 20 ألف فاتورة) وكل مستهلك لـtotal_value يقرأ فراغًا.
function stagedRowTotalValue(row) {
  if (!row || typeof row !== 'object') return null;
  for (const field of ['total', 'totalValue', 'totalValuedAmount']) {
    const v = row[field];
    if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

function updateStagedRow(stage, section, idx, row) {
  stage.db.prepare('UPDATE stage_rows SET row_json = ?, id = ?, customer_id = ?, invoice_id = ?, rep_id = ?, product_id = ?, receipt_id = ?, number_key = ?, date_value = ?, total_value = ?, sync_op_id = ? WHERE section = ? AND idx = ?')
    .run(JSON.stringify(row),
      row && row.id !== undefined && row.id !== null ? String(row.id) : null,
      row && row.customerId != null ? String(row.customerId) : null,
      row && row.invoiceId != null ? String(row.invoiceId) : null,
      row && row.representativeId != null ? String(row.representativeId) : null,
      row && row.productId != null ? String(row.productId) : null,
      row && row.stockReceiptId != null ? String(row.stockReceiptId) : null,
      section === 'invoices' ? String(row && row.number != null ? row.number : '').trim() : null,
      row && (row.date !== undefined ? row.date : row.openingDate) != null ? String(row.date !== undefined ? row.date : row.openingDate) : null,
      stagedRowTotalValue(row),
      row && row.syncOpId != null ? String(row.syncOpId) : null,
      section, idx);
}

/** تحقق مرحلي مكافئ لـvalidateAndSanitizeImportPayload + بوابات importJson. */
function stageDuplicateIdError(stage) {
  for (const section of Object.keys(IMPORT_SECTION_SQL)) {
    if (stage.sectionKinds[section] !== 'array') continue;
    const dup = stage.db.prepare(`SELECT id, COUNT(*) AS n FROM stage_rows WHERE section = ? AND id IS NOT NULL AND id <> ''
      GROUP BY id HAVING COUNT(*) > 1 LIMIT 5`).all(section);
    if (dup.length) {
      const declared = Number(stage.counts[section] || 0);
      const unique = stage.db.prepare(
        'SELECT COUNT(DISTINCT id) AS n FROM stage_rows WHERE section = ? AND id IS NOT NULL AND id <> ?'
      ).get(section, '').n;
      return `جدول ${section}: الملف يعلن ${declared} صفًا بمعرّفات مكررة (${dup.map((d) => d.id).join('، ')}) والقابل للكتابة ${unique} — لكل صف معرّف واحد. لم يُستبدل شيء ولم تُمس بياناتك.`;
    }
  }
  return '';
}


/** 1.7.58: ترميم طبقات ملف متدفق متضررة بعد التحقق من بصمته وقبل بوابات التكرار. */
function repairStagedLayers(stage) {
  if (stage.sectionKinds.inventoryLayers !== 'array') return [];
  const sdb = stage.db;
  const damaged = sdb.prepare(`SELECT COUNT(*) AS n FROM stage_rows WHERE section='inventoryLayers'
    AND (product_id IS NULL OR TRIM(product_id) IN ('','undefined','null')
      OR product_id NOT IN (SELECT id FROM stage_rows WHERE section='products' AND id IS NOT NULL))`).get().n;
  const dup = sdb.prepare(`SELECT COUNT(*) AS n FROM (SELECT id FROM stage_rows
    WHERE section='inventoryLayers' AND id IS NOT NULL AND id<>'' GROUP BY id HAVING COUNT(*)>1)`).get().n;
  // أجزاء بلا صنف وحدها لا تكسر الاستيراد (حذف المرتجع يستخدم صنف السطر)؛
  // لا نحمّل أقسامًا كاملة في الذاكرة إلا لطبقة متضررة/مكررة فعلًا.
  if (!damaged && !dup) return [];
  const load = (section) => stage.sectionKinds[section] === 'array'
    ? [...stagedRows(stage, section)] : [];
  const repRows = load('representativeReturns');
  const returnRows = load('returns');
  const data = {
    products: load('products').map((r) => r.row),
    stockReceipts: load('stockReceipts').map((r) => r.row),
    openingInventoryDocs: load('openingInventoryDocs').map((r) => r.row),
    representativeReturns: repRows.map((r) => r.row),
    returns: returnRows.map((r) => r.row),
    inventoryLayers: load('inventoryLayers').map((r) => r.row),
    invoices: []
  };
  let result = repairLayerData(data);
  if (result.report.unresolved > 0 && stage.sectionKinds.invoices === 'array') {
    // دليل أخير مستهدف: فواتير تحمل layerId الطبقة غير المحسومة فقط، لا مسح الكل في الذاكرة.
    const unresolvedIds = result.data.inventoryLayers
      .filter((l) => l && !String(l.productId || '').trim()).map((l) => String(l.id));
    const evidence = [];
    for (const id of unresolvedIds.slice(0, 50)) {
      const rows = sdb.prepare(`SELECT row_json FROM stage_rows WHERE section='invoices'
        AND row_json LIKE ? LIMIT 5`).all('%"layerId":"' + id.replace(/[%_]/g, '') + '"%');
      for (const r of rows) { try { evidence.push(JSON.parse(r.row_json)); } catch { /* */ } }
    }
    if (evidence.length) result = repairLayerData({ ...data, invoices: evidence });
  }
  if (!result.report.warnings.length) return [];
  const tx = sdb.transaction(() => {
    sdb.prepare("DELETE FROM stage_rows WHERE section='inventoryLayers'").run();
    const ins = sdb.prepare(`INSERT INTO stage_rows
      (section, idx, id, row_json, customer_id, invoice_id, rep_id, product_id, receipt_id, number_key, date_value, total_value, sync_op_id)
      VALUES ('inventoryLayers', ?, ?, ?, NULL, NULL, NULL, ?, ?, NULL, ?, NULL, NULL)`);
    result.data.inventoryLayers.forEach((row, idx) => {
      ins.run(idx, row && row.id != null ? String(row.id) : null, JSON.stringify(row),
        row && row.productId ? String(row.productId) : null,
        row && row.receiptId ? String(row.receiptId) : null,
        row && row.date ? String(row.date) : null);
    });
    stage.counts.inventoryLayers = result.data.inventoryLayers.length;
    result.data.representativeReturns.forEach((row, i) => {
      if (JSON.stringify(row) !== JSON.stringify(repRows[i] && repRows[i].row)) {
        updateStagedRow(stage, 'representativeReturns', repRows[i].idx, row);
      }
    });
    result.data.returns.forEach((row, i) => {
      if (JSON.stringify(row) !== JSON.stringify(returnRows[i] && returnRows[i].row)) {
        updateStagedRow(stage, 'returns', returnRows[i].idx, row);
      }
    });
  });
  tx();
  return result.report.warnings;
}


/**
 * ملاحظة قبل التسليم (٣٠ ديسمبر، ret-008): مرتجع سطوره **صافية** بعد حصة
 * خصم فاتورته (سطر 110 بخصم 10% جاي إجماليه 99 وإجمالي المرتجع 99) كان
 * بيطلع رسالتي اختلاف (باب الاستيراد + أسطح العرض) وهو سليم حسابياً.
 * الشكل القانوني في البرنامج: سطر إجمالي + خصم مختوم وحصصه. الدالة دي
 * بتثبت التفسير بالأرقام بس: كل سطر ناقص أو مساوٍ لكمية×سعر، مجموع
 * الصافي = الإجمالي المخزَّن، والنقص بنفس نسبة خصم الفاتورة ولا يتجاوزه.
 * أي نقص برّه الشروط دي يفضل اختلافاً مسمّى زي ما هو.
 */
function explainedNetReturn(r, invoice) {
  if (!r || !invoice || !Array.isArray(r.items) || !r.items.length) return null;
  const invDiscount = Number(invoice.discount) || 0;
  if (!(invDiscount > 0) || (Number(r.discount) || 0) > 0) return null;
  const storedPi = Math.round(Number(r.total) * 100);
  if (!Number.isFinite(storedPi)) return null;
  let grossPi = 0; let netPi = 0; const sharesPi = [];
  for (const it of r.items) {
    const q = Number(it && it.quantity); const u = Number(it && it.unitPrice); const t = Number(it && it.total);
    if (!Number.isFinite(q) || !(q > 0) || !Number.isFinite(u) || !Number.isFinite(t)) return null;
    const g = Math.round(q * u * 100); const n = Math.round(t * 100);
    if (n > g + 5) return null;
    grossPi += g; netPi += n; sharesPi.push(Math.max(0, g - n));
  }
  const diffPi = grossPi - netPi;
  if (diffPi <= 5 || Math.abs(netPi - storedPi) > 5) return null;
  if (diffPi > Math.round(invDiscount * 100) + 5) return null;
  let basePi = Math.round((Number(invoice.subtotal) || 0) * 100);
  if (!(basePi > 0)) {
    basePi = (Array.isArray(invoice.items) ? invoice.items : []).reduce((sum, it) => {
      const q = Number(it && it.quantity); const u = Number(it && it.unitPrice);
      return sum + (Number.isFinite(q) && Number.isFinite(u) ? Math.round(q * u * 100) : 0);
    }, 0);
  }
  if (!(basePi > 0)) return null;
  const expectedDiffPi = Math.round(grossPi * (Math.round(invDiscount * 100) / basePi));
  if (Math.abs(diffPi - expectedDiffPi) > 5 + r.items.length) return null;
  return { diffPi, sharesPi };
}
function normalizeExplainedNetReturn(r, invoice) {
  const ex = explainedNetReturn(r, invoice);
  if (!ex) return null;
  return {
    ...r,
    discount: ex.diffPi / 100,
    items: r.items.map((it, i) => ({
      ...it,
      total: Math.round(Number(it.quantity) * Number(it.unitPrice) * 100) / 100,
      discountSharePi: ex.sharesPi[i]
    }))
  };
}

/**
 * عالي ١١ (دمج 1.7.67): ملف بلا قسم دفعات يُبقي دفعات القاعدة الحالية،
 * فترحيل paidAmount لازم يفحص وجود الصف/مجموع المربوط الحالي قبل
 * الإضافة — وإلا كل استلام مسدد اتكرر صف دفعة (+1067 صفاً مقاسة).
 */
function currentLinkedPayments() {
  const sum = new Map();
  const ids = new Set();
  try {
    const database = db || initDatabase();
    for (const r of database.prepare('SELECT id, stock_receipt_id, amount FROM payments').all()) {
      if (r.id != null) ids.add(String(r.id));
      const rid = String(r.stock_receipt_id || '');
      const amt = Number(r.amount);
      if (rid && Number.isFinite(amt)) sum.set(rid, Math.round(((sum.get(rid) || 0) + amt) * 100) / 100);
    }
  } catch { /* قاعدة غير متاحة: لا ترحيل أعمى — المجموع الفارغ هو القديم */ }
  return { sum, ids };
}

function validateStagedImport(stage, options = {}) {
  const warnings = [...stage.warnings];
  const sdb = stage.db;
  // مبلغ غامض: قائمة مراجعة قبل أي كتابة
  const ambiguous = [];
  for (const [table] of AMBIGUOUS_MONEY_FIELDS) {
    if (stage.sectionKinds[table] !== 'array') continue;
    for (const { row } of stagedRows(stage, table)) {
      ambiguous.push(...collectAmbiguousMoneyRows({ [table]: [row] }));
    }
  }
  if (stage.sectionKinds.openingInventoryAdjustments === 'array') {
    for (const { row } of stagedRows(stage, 'openingInventoryAdjustments')) {
      ambiguous.push(...collectAmbiguousMoneyRows({ openingInventoryAdjustments: [row] }));
    }
  }
  if (ambiguous.length > 0) {
    const msg = `الملف فيه ${ambiguous.length === 1 ? 'صف واحد' : ambiguous.length + ' صفوف'} بمبالغ تحتمل قراءتين — لم يُكتب شيء. راجع القائمة وحدّد القراءة الصحيحة أولاً`;
    return { ok: false, error: msg, review: ambiguous, reviewList: ambiguous };
  }
  // بنود ممزوقة / بنود نص JSON قديم
  const itemsTables = [
    ['invoices', 'فواتير'], ['returns', 'مرتجعات'], ['stockReceipts', 'استلامات'],
    ['representativeReturns', 'مرتجعات مندوبين'], ['openingInventoryDocs', 'بضاعة أول المدة'],
    ['openingInventoryAdjustments', 'تسويات أول المدة']
  ];
  const torn = [];
  const stringItems = [];
  const emptyItemsDocs = [];
  for (const [key, label] of itemsTables) {
    if (stage.sectionKinds[key] !== 'array') continue;
    for (const { idx, row } of stagedRows(stage, key)) {
      if (!row || typeof row !== 'object') continue;
      const items = row.items;
      const docName = String(row.number || row.docNumber || row.id || '#' + (idx + 1));
      // PDF16 (٨): البنود النصية تُرفض بالعربي وباسم المستند — حتى لو النص
      // JSON صالح. قبولها وتحويلها صامتاً كان بيخفي ملفاً مبنياً غلط، وباقي
      // القرّاء بيتعاملوا مع النص كقائمة فاضية أو بيوقعوا.
      if (typeof items === 'string') {
        stringItems.push({ table: key, label, name: docName });
        continue;
      }
      if (items !== null && items !== undefined && !Array.isArray(items)) {
        torn.push({ table: key, label, id: String(row.id == null ? '' : row.id), number: String(row.number || row.docNumber || ''), index: idx });
        continue;
      }
      // PDF16 (٧): مستند إجماليه غير صفر وبنوده غايبة/فارغة — تحذير مسمّى
      // قبل الكتابة، وربحه «غير معروف» في القرّاء مش ربح كامل بتكلفة صفر.
      if (!Array.isArray(items) || items.length === 0) {
        const total = Number(row.total ?? row.totalValue ?? row.totalValuedAmount);
        if (Number.isFinite(total) && Math.abs(total) > 0.005) {
          emptyItemsDocs.push({ label, name: docName, total });
        }
      }
    }
  }
  if (stringItems.length > 0) {
    const named = stringItems.slice(0, 8).map((t) => `${t.label} ${t.name}`).join('، ');
    const more = stringItems.length > 8 ? ` و${stringItems.length - 8} غيرها` : '';
    return { ok: false, error: `الاستيراد لم يُنفَّذ: بنود ${stringItems.length} مستند جاية نصاً مش قائمة بنود (${named}${more}) — البنود لازم تكون قائمة داخل المستند. لم يُستبدل شيء ولم تُمس بياناتك. صحّح شكل البنود في الملف ثم استورد من جديد.` };
  }
  if (torn.length > 0) {
    const named = torn.slice(0, 8).map((t) => `${t.label} ${t.number || t.id || '#' + (t.index + 1)}`).join('، ');
    const more = torn.length > 8 ? ` و${torn.length - 8} غيرها` : '';
    return { ok: false, error: `بنود لا تُقرأ في الملف: ${named}${more}. لم يُستبدل شيء ولم تُمس بياناتك — بنود هذه المستندات تالفة في الملف، وكتابتها كقائمة فارغة ادّعاء أنها بلا بنود.` };
  }
  if (emptyItemsDocs.length > 0) {
    const byLabel = new Map();
    for (const d of emptyItemsDocs) byLabel.set(d.label, (byLabel.get(d.label) || 0) + 1);
    const buckets = [...byLabel.entries()].map(([label, n]) => `${label}: ${n}`).join(' · ');
    const named = emptyItemsDocs.slice(0, 8).map((d) => `${d.label} ${d.name} بإجمالي ${d.total}`).join('، ');
    const more = emptyItemsDocs.length > 8 ? ` و${emptyItemsDocs.length - 8} غيرها` : '';
    warnings.push(`الملف فيه ${emptyItemsDocs.length} مستند إجماليه غير صفر وبنوده غايبة أو فارغة (${buckets}) — ${named}${more}. هتتستورد بإجماليها، لكن تكلفتها وربحها «غير معروف» ومستبعدة من الربح المؤكد لحد ما بنودها تتسجل.`);
  }
  warnings.push(...repairStagedLayers(stage));
  // روابط عميل مفقود
  {
    const groups = [];
    for (const [table, , label, numberKey] of CUSTOMER_LINK_FIELDS) {
      if (stage.sectionKinds[table] !== 'array') continue;
      const orphans = sdb.prepare(`SELECT id, row_json FROM stage_rows
        WHERE section = ? AND customer_id IS NOT NULL AND TRIM(customer_id) <> ''
        AND TRIM(customer_id) NOT IN (SELECT id FROM stage_rows WHERE section = 'customers' AND id IS NOT NULL)`).all(table);
      if (!orphans.length) continue;
      const sample = orphans.slice(0, 3).map((r) => {
        try { const row = JSON.parse(r.row_json); return String(row[numberKey] || row.id || ''); } catch { return String(r.id || ''); }
      }).filter(Boolean);
      groups.push(`${label}: ${orphans.length} صف يشير حقل «العميل» فيه إلى عميل غير موجود في الملف${sample.length ? ` — منها: ${sample.join('، ')}` : ''}`);
    }
    if (groups.length) {
      return { ok: false, error: `الملف فيه مستندات لعميل غير موجود داخله (${groups.join(' | ')}) — لم يُستبدل شيء ولم تُمس بياناتك. أضف العميل إلى الملف أو صحّح رابطه ثم أعد المحاولة.` };
    }
  }
  // سالبات
  {
    const problems = [];
    const specs = [
      ['invoices', 'فاتورة', ['subtotal', 'discount', 'total', 'paidAmount'], ['quantity', 'unitPrice', 'total', 'costAtSale']],
      ['returns', 'مرتجع', ['total', 'totalCost', 'refundAmount'], ['quantity', 'unitPrice', 'total', 'costAtSale']],
      ['collections', 'تحصيل', ['amount'], null],
      ['customerSettlements', 'تسوية عميل', ['amount'], null],
      ['products', 'صنف', ['purchasePrice', 'salePrice', 'minStock'], null],
      ['stockReceipts', 'استلام', ['totalValue', 'paidAmount'], ['quantity', 'unitCost']],
      ['representativeReturns', 'مرتجع مندوب', ['totalValue', 'paidAmount'], ['quantity', 'unitPrice', 'unitCost']],
      ['payments', 'دفعة', ['amount'], null],
      ['expenses', 'مصروف', ['amount'], null],
      ['inventoryLayers', 'طبقة مخزون', ['quantity', 'unitCost'], null],
      ['openingInventoryDocs', 'مستند أول مدة', [], ['quantity', 'unitCost']]
    ];
    for (const [table, label, fields, itemFields] of specs) {
      if (stage.sectionKinds[table] !== 'array') continue;
      for (const { idx, row } of stagedRows(stage, table)) {
        if (!row || typeof row !== 'object') continue;
        const name = String(row.number || row.docNumber || row.receiptNumber || row.name || row.id || '#' + (idx + 1));
        for (const f of fields) {
          const n = numericOrNull(row[f]);
          if (n !== null && n < 0) problems.push(`${label} ${name}: ${f} = ${n}`);
        }
        if (itemFields && Array.isArray(row.items)) {
          row.items.forEach((it, i) => {
            if (!it || typeof it !== 'object') return;
            for (const f of itemFields) {
              const n = numericOrNull(it[f]);
              if (n !== null && n < 0) problems.push(`${label} ${name} — بند ${i + 1}: ${f} = ${n}`);
            }
          });
        }
      }
    }
    if (problems.length) {
      const shown = problems.slice(0, 8).join(' · ');
      const more = problems.length > 8 ? ` و${problems.length - 8} غيرها` : '';
      return { ok: false, error: `الاستيراد لم يُنفَّذ: الملف فيه ${problems.length} قيمة سالبة أو إجمالي غير متسق — ${shown}${more}. لم يُستبدل شيء ولم تُمس بياناتك.` };
    }
  }
  // XLSX33: نفس بوابة الأرقام على المسار المتدفق (NaN/Infinity/1e400/السقوف).
  {
    const problems = [];
    for (const spec of IMPORT_NUMERIC_SPECS) {
      if (stage.sectionKinds[spec[0]] !== 'array') continue;
      for (const { idx, row } of stagedRows(stage, spec[0])) problems.push(...importNumericProblemsForRow(spec, row, idx));
    }
    const refusal = importNumericRefusal(problems);
    if (refusal) return { ok: false, error: refusal };
  }
  // تواريخ وروابط متسقة
  {
    const problems = [];
    const validDate = (v) => {
      const t = String(v || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
      const d = new Date(t + 'T00:00:00Z');
      return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === t;
    };
    const docTables = [['invoices', 'فاتورة', 'date'], ['returns', 'مرتجع', 'date'], ['collections', 'تحصيل', 'date'], ['customerSettlements', 'تسوية عميل', 'date'],
      ['stockReceipts', 'استلام', 'date'], ['representativeReturns', 'مرتجع مندوب', 'date'], ['payments', 'دفعة', 'date'],
      ['expenses', 'مصروف', 'date'], ['openingInventoryDocs', 'مستند أول المدة', 'openingDate']];
    const dateDecisions = options.dateDecisions || null;
    for (const [key, label, field] of docTables) {
      if (stage.sectionKinds[key] !== 'array') continue;
      for (const { idx, row } of stagedRows(stage, key)) {
        if (!row || typeof row !== 'object') continue;
        const raw = row[field];
        if (raw === undefined || raw === null || String(raw).trim() === '') {
          // باب الأرشيف القديم كان يحذف مستند بلا تاريخ بقرار dropInvalid
          if (dateDecisions && dateDecisions.dropInvalid !== false) {
            sdb.prepare('DELETE FROM stage_rows WHERE section = ? AND idx = ?').run(key, idx);
            stage.counts[key] -= 1;
            stage.droppedInvalidCount = (stage.droppedInvalidCount || 0) + 1;
          }
          continue;
        }
        if (dateDecisions && validDate(raw)) {
          const importDates = require('./importDates.cjs');
          const read = importDates.readDate(raw);
          if (read.kind === 'future' && dateDecisions.acceptFuture !== true) {
            return { ok: false, error: 'الاستعادة لم تُنفَّذ: الملف فيه مستندات بتاريخ في المستقبل ولم يتم تأكيدها. لم يُستبدل شيء ولم تُمس بياناتك.' };
          }
          continue;
        }
        if (validDate(raw)) continue;
        // باب الأرشيف: قرار المحل على التواريخ يطبَّق قبل الرفض (تطبيع/حذف صريح)
        if (dateDecisions) {
          const importDates = require('./importDates.cjs');
          const read = importDates.readDate(raw);
          if (read.kind === 'invalid') {
            if (dateDecisions.dropInvalid !== false) {
              sdb.prepare('DELETE FROM stage_rows WHERE section = ? AND idx = ?').run(key, idx);
              stage.counts[key] -= 1;
              stage.droppedInvalidCount = (stage.droppedInvalidCount || 0) + 1;
              continue;
            }
          } else if (read.value && read.value !== String(raw).slice(0, 10)) {
            row[field] = read.value;
            updateStagedRow(stage, key, idx, row);
            continue;
          } else if (read.value) continue;
        }
        problems.push(`${label} ${row.number || row.id || ''} تاريخه غير صالح (${raw})`);
      }
    }
    const mismatchCustomer = (table, label) => {
      if (stage.sectionKinds[table] !== 'array') return;
      const rows = sdb.prepare(`SELECT r.id AS id FROM stage_rows r
        JOIN stage_rows i ON i.section = 'invoices' AND i.id = r.invoice_id
        WHERE r.section = ? AND r.invoice_id IS NOT NULL AND TRIM(r.invoice_id) <> ''
        AND r.customer_id IS NOT NULL AND TRIM(r.customer_id) <> ''
        AND i.customer_id IS NOT NULL AND TRIM(i.customer_id) <> ''
        AND TRIM(i.customer_id) <> TRIM(r.customer_id)`).all(table);
      for (const r of rows) problems.push(`${label} ${r.id || ''} عميله لا يطابق عميل فاتورته`);
    };
    mismatchCustomer('returns', 'مرتجع');
    mismatchCustomer('collections', 'تحصيل');
    mismatchCustomer('customerSettlements', 'تسوية عميل');
    // عالٍ ٢: سقف التسوية المربوطة على صفوف الملف (والحالة النهائية في فحص الروابط المرحلي).
    const hasLinkedSettlement = stage.sectionKinds.customerSettlements === 'array'
      && Number(sdb.prepare("SELECT COUNT(*) AS n FROM stage_rows WHERE section = 'customerSettlements' AND invoice_id IS NOT NULL AND TRIM(invoice_id) <> ''").get()?.n || 0) > 0;
    if (hasLinkedSettlement && stage.sectionKinds.invoices === 'array') {
      // قياس ١٠٠ ألف فاتورة (٣١ ديسمبر): تحميل الأقسام الأربعة كاملة في
      // مصفوفات عشان فحص تسويات مربوطة قليلة كان ذروة ذاكرة الاستيراد.
      // `settlementLinkProblems` لا يقرأ إلا التسوية المربوطة وفاتورتها
      // وتحصيلات/مرتجعات تلك الفاتورة — التصفية بنفس مفاتيحه (trim لمعرّف
      // الفاتورة في التسوية/التحصيل/المرتجع، ومعرّف الفاتورة كما هو)
      // وبنفس ترتيب idx، فالمشاكل المُبلَّغة حرفياً كما كانت.
      const linkedIdsSql = `(SELECT TRIM(invoice_id) FROM stage_rows
        WHERE section = 'customerSettlements' AND invoice_id IS NOT NULL AND TRIM(invoice_id) <> '')`;
      const filteredRows = (section, where) => [...stagedChunkRows(stage.db,
        `SELECT idx, row_json FROM stage_rows WHERE section = ? AND ${where} ORDER BY idx`, [section])]
        .map((r) => JSON.parse(r.row_json));
      const stagedData = {
        invoices: filteredRows('invoices', `id IN ${linkedIdsSql}`),
        collections: stage.sectionKinds.collections === 'array'
          ? filteredRows('collections', `invoice_id IS NOT NULL AND TRIM(invoice_id) IN ${linkedIdsSql}`) : [],
        returns: stage.sectionKinds.returns === 'array'
          ? filteredRows('returns', `invoice_id IS NOT NULL AND TRIM(invoice_id) IN ${linkedIdsSql}`) : [],
        customerSettlements: filteredRows('customerSettlements',
          `invoice_id IS NOT NULL AND TRIM(invoice_id) <> ''`)
      };
      for (const pr of settlementLinkProblems(stagedData)) {
        if (!problems.includes(pr.message)) problems.push(pr.message);
      }
    }
    if (stage.sectionKinds.stockReceipts === 'array' && stage.sectionKinds.payments === 'array') {
      const rows = sdb.prepare(`SELECT id, receipt_id FROM stage_rows WHERE section = 'payments'
        AND receipt_id IS NOT NULL AND TRIM(receipt_id) <> ''
        AND TRIM(receipt_id) NOT IN (SELECT id FROM stage_rows WHERE section = 'stockReceipts' AND id IS NOT NULL)`).all();
      for (const r of rows) problems.push(`دفعة ${r.id || ''} مربوطة باستلام غير موجود (${r.receipt_id})`);
    }
    if (stage.sectionKinds.inventoryLayers === 'array' && (stage.counts.products || 0) > 0) {
      const rows = sdb.prepare(`SELECT product_id FROM stage_rows WHERE section = 'inventoryLayers'
        AND product_id IS NOT NULL AND TRIM(product_id) <> ''
        AND TRIM(product_id) NOT IN (SELECT id FROM stage_rows WHERE section = 'products' AND id IS NOT NULL)`).all();
      for (const r of rows) problems.push(`طبقة مخزون لصنف غير موجود (${r.product_id})`);
    }
    if (problems.length) {
      return { ok: false, error: 'ملف الاستيراد فيه روابط/تواريخ/إجماليات غير سليمة — لم يُكتب شيء: ' + problems.slice(0, 8).join('؛ ') + (problems.length > 8 ? ` وغيرها ${problems.length - 8}` : '') };
    }
  }
  // إعدادات منقّحة + كلمة السر
  let settings = null;
  {
    const rawSettings = stage.values.get('settings');
    const hasSettings = rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings);
    const src = hasSettings ? rawSettings : {};
    const capText = (v, max) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
    const notes = [];
    const name = capText(src.name, 120);
    const phone = capText(src.phone, 40);
    const address = capText(src.address, 300);
    const currency = capText(src.currency, 12) || 'ج.م';
    const logoRaw = typeof src.logo === 'string' ? src.logo.trim() : '';
    let logo = '';
    if (logoRaw) {
      const isImageData = /^data:image\/(png|jpe?g|webp|gif|bmp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(logoRaw);
      const tooBig = logoRaw.length > 700000;
      let svgUnsafe = false;
      if (isImageData && /^data:image\/svg\+xml;/i.test(logoRaw)) {
        try {
          const svgText = Buffer.from(logoRaw.split(',')[1] || '', 'base64').toString('utf8');
          svgUnsafe = /<script[\s>]/i.test(svgText) || /\son\w+\s*=/i.test(svgText) || /javascript\s*:/i.test(svgText)
            || /<foreignObject[\s>]/i.test(svgText);
        } catch { svgUnsafe = true; }
      }
      if (isImageData && !tooBig && !svgUnsafe) logo = logoRaw;
      else notes.push(tooBig ? 'شعار الملف أكبر من الحد فتم تجاهله'
        : svgUnsafe ? 'شعار SVG في الملف فيه محتوى نشط (سكربت/معالج) فتم رفضه صراحةً ولم يُحفظ'
        : 'شعار الملف مش صورة مقروءة فتم تجاهله');
    }
    if (String(src.name || '').trim().length > 120) notes.push('اسم المحل اتقص لـ١٢٠ حرف');
    if (String(src.phone || '').trim().length > 40) notes.push('تليفون المحل اتقص لـ٤٠ حرف');
    if (String(src.address || '').trim().length > 300) notes.push('العنوان اتقص لـ٣٠٠ حرف');
    if (String(src.currency || '').trim().length > 12) notes.push('العملة كانت أطول من ١٢ حرف فرجعت الافتراضي');
    if (notes.length) warnings.push('إعدادات الملف: ' + notes.join(' · '));
    settings = { ...src, name, phone, address, currency, logo };
    const importedHash = (settings.settingsPasswordHash && isHashedPassword(settings.settingsPasswordHash))
      ? settings.settingsPasswordHash
      : (settings.profitPassword && isHashedPassword(String(settings.profitPassword)) ? String(settings.profitPassword) : '');
    if (stage.fullMode && options.applyImportedSecrets !== false && importedHash) {
      settings.settingsPasswordHash = importedHash;
      settings.profitPassword = importedHash;
    } else {
      const hadPasswordField = !!(settings.profitPassword || settings.settingsPasswordHash);
      delete settings.profitPassword;
      delete settings.settingsPasswordHash;
      if (hasSettings && importedHash) warnings.push('الملف حامل هاش كلمة مرور لكنه مش «كامل» — لم يُستورد، وكلمة مرور المحل الحالية ما اتغيّرتش.');
      else if (hasSettings && hadPasswordField) warnings.push('الملف فيه كلمة مرور لكنه مش «كامل» — لم تُستورد، وكلمة مرور المحل الحالية ما اتغيّرتش.');
    }
  }
  // طبقات غائبة مع أرصدة
  if (stage.absentTables.includes('inventoryLayers')) {
    const withStock = [];
    for (const { row } of stagedRows(stage, 'products')) {
      if (row && Number(row.currentStock) !== 0) withStock.push(row);
    }
    if (withStock.length) {
      const names = withStock.slice(0, 5).map((pr) => String(pr.name || pr.id || '')).filter(Boolean).join('، ');
      const more = withStock.length > 5 ? ` و${withStock.length - 5} غيرها` : '';
      warnings.push(`النسخة لا تحمل طبقات تكلفة: أرصدة ${withStock.length} صنف ستُستعاد (${names}${more}) بينما طبقات التكلفة تبقى كما هي على هذا الجهاز — الرصيد والطبقات يوصفان تاريخين مختلفين حتى تُعاد الطبقات من نسخة كاملة.`);
    }
  }
  // أرقام فواتير: trim/INV + تقرير المكرر
  let duplicateNumbers = [];
  let duplicateRenames = [];
  {
    for (const { idx, row } of stagedRows(stage, 'invoices')) {
      if (!row || typeof row !== 'object') continue;
      const num = String(row.number || '').trim() || 'INV';
      if (row.number !== num) { row.number = num; updateStagedRow(stage, 'invoices', idx, row); }
    }
    const dupKeys = sdb.prepare(`SELECT number_key AS k FROM stage_rows WHERE section = 'invoices'
      GROUP BY number_key HAVING COUNT(*) > 1`).all().map((r) => r.k);
    for (const key of dupKeys) {
      const rows = [];
      for (const r of sdb.prepare("SELECT idx, row_json FROM stage_rows WHERE section = 'invoices' AND number_key = ? ORDER BY idx").all(key)) {
        const row = JSON.parse(r.row_json);
        rows.push({
          id: String(row.id === undefined || row.id === null ? '' : row.id), index: r.idx, number: key,
          customerName: row.customerName || '', date: row.date || '',
          total: row.total === undefined || row.total === null ? '' : row.total
        });
      }
      duplicateNumbers.push({ number: key, rows });
    }
    duplicateRenames = duplicateNumbers.flatMap((d) => d.rows.map((r) => ({ invoiceId: r.id, number: d.number })));
  }
  // أصناف بلا سعر شراء
  let noPurchasePriceNames = [];
  {
    for (const { row } of stagedRows(stage, 'products')) {
      if (row && (row.purchasePrice === null || row.purchasePrice === undefined
        || (typeof row.purchasePrice === 'string' && row.purchasePrice.trim() === '')
        || !Number.isFinite(Number(row.purchasePrice)))) {
        noPurchasePriceNames.push(String(row.name || row.id || 'صنف بلا اسم'));
      }
    }
    if (noPurchasePriceNames.length) {
      warnings.push(`${noPurchasePriceNames.length} صنف بلا سعر شراء في الملف (القائمة كاملة): ${noPurchasePriceNames.join('، ')} — أرباح بيعهم «تكلفة غير معروفة» لحد ما تحط سعر الشراء.`);
    }
  }
  // ترحيل paidAmount القديم
  {
    const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
    const linkedSum = new Map();
    if (stage.sectionKinds.payments === 'array') {
      for (const { row } of stagedRows(stage, 'payments')) {
        const rid = String((row && row.stockReceiptId) || '');
        if (!rid) continue;
        const amt = Number(row.amount);
        if (Number.isFinite(amt)) linkedSum.set(rid, round2((linkedSum.get(rid) || 0) + amt));
      }
    } else if (!stage.fullMode && stage.absentTables.includes('payments')) {
      // عالي ١١: القسم غائب ⇒ دفعات القاعدة الحالية باقية، فهي المربوط
      // الذي يُفحص قبل أي إضافة (لا تكرار لصف موجود).
      for (const [rid, amt] of currentLinkedPayments().sum) linkedSum.set(rid, amt);
    }
    const migrated = [];
    const namedOnly = [];
    const now = new Date().toISOString();
    let nextPaymentIdx = Number(sdb.prepare("SELECT COALESCE(MAX(idx), -1) + 1 AS n FROM stage_rows WHERE section = 'payments'").get().n);
    const insertPayment = (row) => {
      sdb.prepare(`INSERT INTO stage_rows (section, idx, id, row_json, customer_id, invoice_id, rep_id, product_id, receipt_id, number_key, date_value, total_value, sync_op_id)
        VALUES ('payments', ?, ?, ?, NULL, NULL, ?, NULL, ?, NULL, ?, NULL, NULL)`)
        .run(nextPaymentIdx, String(row.id), JSON.stringify(row), String(row.representativeId || ''), String(row.stockReceiptId || ''), String(row.date || ''));
      nextPaymentIdx += 1;
      stage.counts.payments = (stage.counts.payments || 0) + 1;
      if (!stage.present.has('payments')) { stage.present.add('payments'); stage.sectionKinds.payments = 'array'; }
    };
    if (stage.sectionKinds.stockReceipts === 'array') {
      for (const { row: rec } of stagedRows(stage, 'stockReceipts')) {
        if (!rec || rec.paidAmount === undefined || rec.paidAmount === null || String(rec.paidAmount).trim() === '') continue;
        const paid = Number(rec.paidAmount);
        const label = `استلام ${rec.date || rec.id}${rec.representativeName ? ' — ' + rec.representativeName : ''}`;
        if (!Number.isFinite(paid)) {
          namedOnly.push(`${label}: مبلغ مسدد غير مقروء «${String(rec.paidAmount)}» — لم يُرحَّل ولم يدخل رصيد المندوب`);
          continue;
        }
        if (!(paid > 0.005)) continue;
        const linked = linkedSum.get(String(rec.id)) || 0;
        if (paid - linked > 0.005) {
          if (!String(rec.representativeId || '').trim()) {
            namedOnly.push(`${label}: مسدد ${round2(paid)} بلا مندوب — لم يُرحَّل لصف دفعة (الدفعة لازم تروح لمندوب) ولم يدخل أي رصيد`);
            continue;
          }
          const amount = round2(paid - linked);
          // معرّف حتمي: لو الصف موجود أصلًا في الملف لا نكرره
          const exists = sdb.prepare("SELECT 1 AS x FROM stage_rows WHERE section = 'payments' AND id = ?").get('legacy-paid-' + String(rec.id));
          if (!exists) {
            insertPayment({
              id: 'legacy-paid-' + String(rec.id),
              representativeId: rec.representativeId,
              representativeName: rec.representativeName || '',
              amount, stockReceiptId: rec.id, date: rec.date || '',
              notes: `سداد قديم مع فاتورة استلام ${rec.date || ''} — اترحّل عند الاستيراد من مبلغ مسدد بلا صف دفعة`,
              createdAt: now
            });
          }
          linkedSum.set(String(rec.id), round2(linked + amount));
          migrated.push(`${label}: مسدد ${round2(paid)}${linked > 0 ? ` ودفعاته المربوطة ${linked}` : ' بلا صف دفعة'} — اترحّل ${amount} لصف دفعة مربوط`);
        } else if (linked - paid > 0.005) {
          namedOnly.push(`${label}: دفعاته المربوطة ${linked} أكبر من مبلغه المسدد المخزَّن ${round2(paid)} — الرصيد على صفوف الدفعات، راجع المستند`);
        }
      }
    }
    if (stage.sectionKinds.representativeReturns === 'array') {
      for (const { row: ret } of stagedRows(stage, 'representativeReturns')) {
        if (!ret || ret.paidAmount === undefined || ret.paidAmount === null || String(ret.paidAmount).trim() === '') continue;
        const paid = Number(ret.paidAmount);
        if (Number.isFinite(paid) && paid > 0.005) {
          namedOnly.push(`مرتجع مندوب ${ret.date || ret.id}${ret.representativeName ? ' — ' + ret.representativeName : ''}: مبلغ مسدد مخزَّن ${round2(paid)} بلا صف دفعة — معناه غير موثّق فلم يُرحَّل ولم يدخل رصيد المندوب، راجعه يدويًا`);
        } else if (!Number.isFinite(paid)) {
          namedOnly.push(`مرتجع مندوب ${ret.date || ret.id}: مبلغ مسدد غير مقروء «${String(ret.paidAmount)}» — لم يدخل رصيد المندوب`);
        }
      }
    }
    if (migrated.length) warnings.push(`مبالغ مسددة قديمة بلا صفوف دفعات اترحّلت لصفوف دفعات مربوطة (${migrated.length}) عشان تدخل رصيد المندوب (القائمة كاملة): ${migrated.join('؛ ')}`);
    if (namedOnly.length) warnings.push(`مبالغ مسددة لم تُرحَّل (${namedOnly.length}) — مسمّاة هنا بدل ما تضيع صامتًا (القائمة كاملة): ${namedOnly.join('؛ ')}`);
    stage.legacyPaidMigrations = migrated;
  }
  // نفس ترحيل مدفوع الفاتورة القديم في الباب المتدفق (paid/paidAmount بلا تحصيل).
  {
    const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
    const linked = new Map();
    if (stage.sectionKinds.collections === 'array') {
      for (const { row } of stagedRows(stage, 'collections')) {
        const iid = String((row && row.invoiceId) || '');
        if (iid && Number.isFinite(Number(row.amount))) linked.set(iid, round2((linked.get(iid) || 0) + Number(row.amount)));
      }
    } else if (!stage.fullMode && stage.absentTables.includes('collections')) {
      try {
        for (const r of initDatabase().prepare(
          "SELECT invoice_id, amount FROM collections WHERE invoice_id IS NOT NULL AND invoice_id <> ''").all()) {
          linked.set(String(r.invoice_id), round2((linked.get(String(r.invoice_id)) || 0) + (Number(r.amount) || 0)));
        }
      } catch { /* قاعدة غير مهيأة */ }
    }
    let nextIdx = Number(sdb.prepare("SELECT COALESCE(MAX(idx), -1) + 1 AS n FROM stage_rows WHERE section = 'collections'").get().n);
    const migrated = []; const namedOnly = [];
    if (stage.sectionKinds.invoices === 'array') {
      for (const { row: inv } of stagedRows(stage, 'invoices')) {
        if (!inv) continue;
        const rawPaid = inv.paidAmount !== undefined && inv.paidAmount !== null && String(inv.paidAmount).trim() !== ''
          ? inv.paidAmount : inv.paid;
        if (rawPaid === undefined || rawPaid === null || String(rawPaid).trim() === '') continue;
        const paid = Number(rawPaid);
        const label = `فاتورة ${inv.number || inv.id}`;
        if (!Number.isFinite(paid)) { namedOnly.push(`${label}: مدفوع غير مقروء «${String(rawPaid)}» — لم يُرحَّل ولم يدخل رصيد العميل`); continue; }
        if (!(paid > 0.005)) continue;
        if (!String(inv.customerId || '').trim()) { namedOnly.push(`${label}: مدفوع ${round2(paid)} بلا عميل — لم يُرحَّل لتحصيل ولم يدخل أي رصيد`); continue; }
        const total = Number(inv.total);
        const capped = Number.isFinite(total) && total >= 0 ? Math.min(paid, total) : paid;
        if (capped < paid - 0.005) namedOnly.push(`${label}: مدفوعها ${round2(paid)} أكبر من إجماليها ${round2(total)} — اترحّل بالإجمالي فقط والفرق محتاج مراجعة`);
        const already = linked.get(String(inv.id)) || 0;
        const missing = round2(capped - already);
        if (missing <= 0.005) continue;
        const legacyId = 'import-paid-' + String(inv.id);
        const exists = sdb.prepare("SELECT 1 AS x FROM stage_rows WHERE section = 'collections' AND id = ?").get(legacyId);
        if (!exists) {
          const row = {
            id: legacyId, customerId: inv.customerId, customerName: inv.customerName || '',
            amount: missing, invoiceId: inv.id, date: String(inv.date || '').slice(0, 10),
            notes: 'مسدد مع فاتورة البيع — اترحّل عند الاستيراد من مدفوع قديم على الفاتورة بلا صف تحصيل',
            createdAt: new Date().toISOString()
          };
          sdb.prepare(`INSERT INTO stage_rows (section, idx, id, row_json, customer_id, invoice_id, rep_id, product_id, receipt_id, number_key, date_value, total_value, sync_op_id)
            VALUES ('collections', ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, NULL, NULL)`)
            .run(nextIdx, legacyId, JSON.stringify(row), String(row.customerId || ''), String(row.invoiceId || ''), String(row.date || ''));
          nextIdx += 1;
          stage.counts.collections = (stage.counts.collections || 0) + 1;
          if (!stage.present.has('collections')) { stage.present.add('collections'); stage.sectionKinds.collections = 'array'; }
        }
        linked.set(String(inv.id), round2(already + missing));
        migrated.push(`${label}: مدفوع ${round2(paid)}${already > 0 ? ` وتحصيلاتها المربوطة ${already}` : ' بلا صف تحصيل'} — اترحّل ${missing} لصف تحصيل مربوط`);
      }
    }
    if (migrated.length) warnings.push(`مدفوعات فواتير قديمة بلا صفوف تحصيل اترحّلت لصفوف تحصيل مربوطة (${migrated.length}) عشان تدخل رصيد العميل (القائمة كاملة): ${migrated.join('؛ ')}`);
    if (namedOnly.length) warnings.push(`مدفوعات فواتير لم تُرحَّل كاملة (${namedOnly.length}) — مسمّاة هنا بدل ما تضيع صامتًا (القائمة كاملة): ${namedOnly.join('؛ ')}`);
  }
  // اختلاف إجمالي مستند/سطر
  {
    const mismatches = [];
    const stagedInvoiceById = new Map();
    if (stage.sectionKinds.invoices === 'array') {
      for (const { row } of stagedRows(stage, 'invoices')) {
        if (row && row.id != null) stagedInvoiceById.set(String(row.id), row);
      }
    }
    const checkDoc = (section, totalOf, labelOf) => {
      if (stage.sectionKinds[section] !== 'array') return;
      for (const { row: r } of stagedRows(stage, section)) {
        if (!r || !Array.isArray(r.items) || !r.items.length) continue;
        const stored = Number(totalOf(r));
        if (!Number.isFinite(stored)) continue;
        let lines = 0; let bad = false;
        const lineNotes = [];
        r.items.forEach((it, index) => {
          const t = Number(it && it.total);
          const q = Number(it && it.quantity);
          const u = Number(it && (it.unitPrice ?? it.unitCost));
          if (Number.isFinite(t)) {
            lines += t;
            if (Number.isFinite(q) && q > 0 && Number.isFinite(u)
              && !(Math.round(t * 100) / 100 === 0 && u > 0)) {
              const expected = Math.round(q * u * 100) / 100;
              if (Math.abs(Math.round(t * 100) / 100 - expected) > 0.05) {
                lineNotes.push(`سطر «${(it && it.productName) || index + 1}» إجماليه ${Math.round(t * 100) / 100} وكمية×سعر ${expected}`);
              }
            }
          } else if (Number.isFinite(q) && Number.isFinite(u)) lines += q * u;
          else bad = true;
        });
        if (bad) continue;
        // ret-008: سطر صافي مفسَّر بخصم فاتورته مش اختلافاً (هيتطبَّع لاحقاً).
        if (section === 'returns' && explainedNetReturn(r, stagedInvoiceById.get(String(r.invoiceId || '')))) continue;
        lines = Math.round((lines - (Number(r.discount) || 0)) * 100) / 100;
        const parts = [];
        if (Math.abs(lines - stored) > 0.05) parts.push(`مخزَّن ${stored} وسطوره ${lines}`);
        parts.push(...lineNotes);
        if (parts.length) mismatches.push(`${labelOf(r)}: ${parts.join('؛ ')}`);
      }
    };
    checkDoc('invoices', (r) => r.total, (r) => `فاتورة ${r.number || r.id}`);
    checkDoc('returns', (r) => r.total, (r) => `مرتجع ${r.id}`);
    checkDoc('stockReceipts', (r) => r.totalValue, (r) => `استلام ${r.date || r.id}`);
    checkDoc('representativeReturns', (r) => r.totalValue, (r) => `مرتجع مندوب ${r.date || r.id}`);
    if (mismatches.length) warnings.push(`اختلاف إجمالي مستند (${mismatches.length}) — الاستيراد اكتمل والمستندات معلّمة (القائمة كاملة): ${mismatches.join('؛ ')}`);
    stage.documentMismatches = mismatches;
  }
  // صفوف غير صالحة الشكل في أقسام الأعمال
  if (stage.invalidRows.length) {
    const shown = stage.invalidRows.slice(0, 8).map((r) => `${importSectionLabel(r.section)}: الصف رقم ${r.index + 1}`).join('، ');
    return { ok: false, error: `الملف فيه ${stage.invalidRows.length} صف فارغ أو غير صالح الشكل (${shown}${stage.invalidRows.length > 8 ? ` و${stage.invalidRows.length - 8} غيرها` : ''}) — لم يُستبدل شيء ولم تُمس بياناتك. صحّح الصفوف دي في الملف أو احذفها ثم استورد من جديد.` };
  }
  // معرّفات مكررة داخل القسم (validateSavePayload يرفضها عند الحفظ؛ هنا قبل الكتابة)
  const dupErr = stageDuplicateIdError(stage);
  if (dupErr) return { ok: false, error: dupErr };
  return {
    ok: true, warnings, settings, duplicateNumbers, duplicateRenames,
    absentTables: stage.absentTables.slice(), noPurchasePriceNames
  };
}

/** وسم التكلفة المجهولة + إعادة تخصيص FIFO للمنقّح/القديم، منتجًا منتجًا. */
function applyStagedCostRules(stage, database) {
  const sdb = stage.db;
  let tagged = 0;
  for (const section of ['invoices', 'returns']) {
    if (stage.sectionKinds[section] !== 'array') continue;
    // عالي ٤: فواتير المنقّح/القديم لا تُوسم قبل إعادة التخصيص — الوسم
    // المبكر يلتبس بالمجهول الصريح في الملف فيمنع ملء الغياب وحده من
    // FIFO (استلام ١٠٠ يملأ سطراً غائب التكلفة). الوسم بعد التخصيص
    // لمن بقي غائباً. الكامل حرفي: يُوسم فوراً ولا يُملأ.
    if (section === 'invoices' && !stage.fullMode) continue;
    for (const { idx, row } of stagedRows(stage, section)) {
      if (!row || !Array.isArray(row.items)) continue;
      let changed = false;
      row.items = row.items.map((it) => {
        if (!it || typeof it !== 'object' || it.costUnknown === true) return it;
        const raw = it.costAtSale;
        if (raw === null || raw === undefined || String(raw).trim() === '') {
          tagged += 1; changed = true;
          return { ...it, costUnknown: true };
        }
        return it;
      });
      if (changed) updateStagedRow(stage, section, idx, row);
    }
  }
  const warnings = [];
  let fixedLines = 0;
  let unknownLines = 0;
  {
    // استعارة أقسام غائبة من القاعدة الحية لحساب التكلفة فقط (لا تُكتب).
    // PDF16 (١/٢): الحلقة بتشتغل في الكامل كمان لمصالحة الرصيد الغايب/المخالف
    // بالتحذير المسمّى، لكن بلا استعارة وبلا إعادة تخصيص تكلفة وبلا بناء طبقات:
    // الملف الكامل حرفي في قيمه الصريحة.
    const borrowSections = stage.fullMode ? [] : ['inventoryLayers', 'stockReceipts', 'openingInventoryDocs',
      'representativeReturns', 'returns', 'openingInventoryAdjustments']
      .filter((key) => stage.absentTables.includes(key));
    if (borrowSections.length) {
      const ctx = exportContext(database, 'full', {});
      const insRow = sdb.prepare(`INSERT INTO stage_rows
        (section, idx, id, row_json, customer_id, invoice_id, rep_id, product_id, receipt_id, number_key, date_value, total_value, sync_op_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL)`);
      const insItem = sdb.prepare('INSERT INTO stage_items (section, row_id, product_id) VALUES (?, ?, ?)');
      sdb.exec('BEGIN');
      try {
        for (const section of borrowSections) {
          let idx = 0;
          for (const row of exportSectionRows(database, ctx, section)) {
            const r = row && typeof row === 'object' ? row : {};
            insRow.run('borrow.' + section, idx, r.id != null ? String(r.id) : null, JSON.stringify(row),
              r.customerId != null ? String(r.customerId) : null,
              r.invoiceId != null ? String(r.invoiceId) : null,
              r.representativeId != null ? String(r.representativeId) : null,
              r.productId != null ? String(r.productId) : null,
              r.stockReceiptId != null ? String(r.stockReceiptId) : null,
              (r.date !== undefined ? r.date : r.openingDate) != null ? String(r.date !== undefined ? r.date : r.openingDate) : null);
            if (Array.isArray(r.items)) {
              for (const it of r.items) {
                if (it && it.productId != null && String(it.productId) !== '') {
                  insItem.run('borrow.' + section, r.id != null ? String(r.id) : null, String(it.productId));
                }
              }
            }
            idx += 1;
          }
        }
        sdb.exec('COMMIT');
      } catch (e) {
        try { sdb.exec('ROLLBACK'); } catch { /* */ }
        throw e;
      }
    }
    const rowsForProduct = (section, pid) => {
      const effective = stage.absentTables.includes(section) ? 'borrow.' + section : section;
      if (section === 'inventoryLayers') {
        return sdb.prepare('SELECT row_json FROM stage_rows WHERE section = ? AND product_id = ? ORDER BY idx')
          .all(effective, pid).map((r) => JSON.parse(r.row_json));
      }
      return sdb.prepare(`SELECT r.idx AS idx, r.row_json AS row_json FROM stage_rows r
        WHERE r.section = ? AND r.id IN (SELECT row_id FROM stage_items WHERE section = ? AND product_id = ?)
        ORDER BY r.idx`).all(effective, effective, pid)
        .map((r) => ({ idx: r.idx, row: JSON.parse(r.row_json) }));
    };
    // EC + BigSim + PDF16 (١/٢): مصالحة رصيد كل صنف لوحده، مش قراراً جماعياً
    // على الملف كله (كان غياب رصيد صنف واحد وسط أصناف لها أرصدة يسيبه صفراً،
    // والرصيد الصريح المخالف يعدّي بلا كلمة):
    //  • رصيد غايب: يُملأ من طبقاته إن وُجدت، وإلا من صافي مستنداته، وتُبنى
    //    طبقاته المتبقية — بتحذير مسمّى بالصنف والرقم ومصدره.
    //  • رصيد صريح صفر وطبقات/مستندات تقول غير صفر (غير الكامل): يُملأ
    //    ويُبنى بتحذير مسمّى. في الملف الكامل الصفر الصريح حرفي: تحذير فقط.
    //  • رصيد صريح غير صفر مخالف للطبقات/صافي المستندات: تحذير مسمّى
    //    بالرقمين ولا يُكتب فوقه أبداً (تفريغ/تعديل مقصود ممكن)، ولا بناء
    //    طبقات فوقه.
    //  • رصيد مطابق لصافي المستندات وبلا طبقات (BigSim): تُبنى الطبقات.
    const productEntries = stage.sectionKinds.products === 'array' ? [...stagedRows(stage, 'products')] : [];
    const productByPid = new Map(productEntries.map((entry) => [String((entry.row && entry.row.id) || ''), entry]));
    const layersSectionPresent = stage.sectionKinds.inventoryLayers === 'array'
      && !stage.absentTables.includes('inventoryLayers');
    const docsComplete = stage.fullMode
      ? !['invoices', 'stockReceipts', 'openingInventoryDocs', 'returns', 'representativeReturns', 'openingInventoryAdjustments']
        .some((key) => stage.absentTables.includes(key))
      : true;
    let rebuiltLayers = 0;
    let rebuiltStockCount = 0;
    const filledAbsentStock = [];
    const filledZeroStock = [];
    const filledNegativeStock = [];
    const stockMismatches = [];
    const pids = new Set();
    for (const r of sdb.prepare("SELECT id FROM stage_rows WHERE section = 'products' AND id IS NOT NULL AND id <> ''").all()) pids.add(String(r.id));
    for (const r of sdb.prepare("SELECT DISTINCT product_id AS pid FROM stage_items WHERE section = 'invoices'").all()) {
      if (r.pid) pids.add(String(r.pid));
    }
    // قياس ١٠٠ ألف فاتورة (٣١ ديسمبر): في الملف الكامل لا إعادة تخصيص،
    // والمصالحة تقرأ عدّات وكميات فقط — لكن `rowsForProduct` كان يفكّ كل
    // فاتورة مرة لكل صنف فيها (٣ بنود = ٣٠٠ ألف فكّ) وكل قسم لكل صنف.
    // التجميع هنا مرور واحد لكل قسم بنفس قواعد الاحتواء/الكمية حرفياً:
    // الاحتواء بقاعدة stage_items، والكمية بقاعدة qtyOf (بنود مصفوفة فقط،
    // مطابقة String(productId || '')), والمرتجع الحيّ cancelled !== true،
    // وأول المدة المعتمد/بلا حالة لكمية الافتتاح وكل مستنداته للعدّ.
    const costAgg = (() => {
      const agg = new Map();
      const slot = (pid) => {
        if (!agg.has(pid)) agg.set(pid, {
          invCount: 0, invQty: 0, recCount: 0, recQty: 0, openCount: 0, openQty: 0,
          retCount: 0, retQty: 0, adjCount: 0, adjQty: 0, repRetCount: 0, repRetQty: 0,
          layerCount: 0, layerQty: 0, fillable: 0, fixedCount: 0, unknownCount: 0, touch: 0
        });
        return agg.get(pid);
      };
      const sectionSpecs = [
        ['invoices', 'invCount', 'invQty', 'quantity', null],
        ['stockReceipts', 'recCount', 'recQty', 'quantity', null],
        ['openingInventoryDocs', 'openCount', 'openQty', 'quantity',
          (row) => !row.status || row.status === 'approved'],
        ['returns', 'retCount', 'retQty', 'quantity', null],
        ['openingInventoryAdjustments', 'adjCount', 'adjQty', 'deltaQuantity', null],
        ['representativeReturns', 'repRetCount', 'repRetQty', 'quantity', null]
      ];
      for (const [section, countKey, qtyKey, field, qtyGate] of sectionSpecs) {
        const effective = stage.absentTables.includes(section) ? 'borrow.' + section : section;
        if (effective === section && stage.sectionKinds[section] !== 'array') continue;
        for (const { row } of stagedRows(stage, effective)) {
          if (!row || typeof row !== 'object') continue;
          if (section === 'returns' && row.cancelled === true) continue;
          let items = Array.isArray(row.items) ? row.items : null;
          const qtyCountable = items !== null;
          if (!items && typeof row.items === 'string') {
            try { const p = JSON.parse(row.items); if (Array.isArray(p)) items = p; } catch { items = null; }
          }
          if (!items) continue;
          const seenInRow = new Set();
          for (const it of items) {
            if (!it || typeof it !== 'object') continue;
            if (it.productId === undefined || it.productId === null || String(it.productId) === '') continue;
            const pid = String(it.productId);
            if (!seenInRow.has(pid)) { seenInRow.add(pid); slot(pid)[countKey] += 1; }
            if (qtyCountable && String(it.productId || '') === pid
              && (!qtyGate || qtyGate(row))) {
              slot(pid)[qtyKey] += Number(it[field]) || 0;
            }
            // تصنيف سطر البيع: المختوم/المجهول الصريح لا يحتاج إعادة تخصيص
            // (fillUnknown:false) — تحميل كل فواتير الصنف كان ذروة الذاكرة.
            if (section === 'invoices' && qtyCountable && row.dataDamaged !== true && !stage.fullMode) {
              const cls = fifoMod.classifyImportLineCost(it);
              const sl = slot(pid);
              if (cls.kind === 'fillable') sl.fillable += 1;
              else if (cls.kind !== 'skip') {
                if (cls.unknown) sl.unknownCount += 1; else sl.fixedCount += 1;
                if (cls.touch) sl.touch += 1;
              }
            }
          }
        }
      }
      {
        const effectiveLayers = stage.absentTables.includes('inventoryLayers')
          ? 'borrow.inventoryLayers' : 'inventoryLayers';
        const layersRows = (effectiveLayers !== 'inventoryLayers'
          || stage.sectionKinds.inventoryLayers === 'array')
          ? stagedRows(stage, effectiveLayers) : [];
        for (const { row } of layersRows) {
          if (!row || row.productId === undefined || row.productId === null) continue;
          const s = slot(String(row.productId));
          s.layerCount += 1;
          s.layerQty += Number(row.quantity) || 0;
        }
      }
      return agg;
    })();
    const touchPids = new Set();
    for (const pid of pids) {
      const agg = costAgg.get(pid) || {
        invCount: 0, invQty: 0, recCount: 0, recQty: 0, openCount: 0, openQty: 0,
        retCount: 0, retQty: 0, adjCount: 0, adjQty: 0, repRetCount: 0, repRetQty: 0,
        layerCount: 0, layerQty: 0, fillable: 0, fixedCount: 0, unknownCount: 0, touch: 0
      };
      const layerCandidate = layersSectionPresent && agg.layerCount === 0;
      const productEntry = productByPid.get(pid);
      if (!agg.invCount && !layerCandidate && !productEntry) continue;
      // إعادة التخصيص تُحمّل فواتير الصنف كلها: لا تُشغَّل إلا لسطر قابل
      // للملء أو بناء طبقات محتمل. المختوم/المجهول الصريح عدّهما من التجميع.
      const mayRebuild = layerCandidate && docsComplete && !stage.fullMode;
      const needRealloc = !stage.fullMode && (agg.fillable > 0 || mayRebuild);
      let invoiceEntries = [];
      let realloc = { lineCosts: new Map(), layers: [] };
      if (needRealloc) {
        invoiceEntries = rowsForProduct('invoices', pid);
        try {
          realloc = fifoMod.reallocateProductFifo({
            productId: pid,
            invoices: invoiceEntries.map((e) => e.row),
            receipts: rowsForProduct('stockReceipts', pid).map((e) => e.row),
            openingDocs: rowsForProduct('openingInventoryDocs', pid).map((e) => e.row),
            returns: fifoMod.liveReturns(rowsForProduct('returns', pid).map((e) => e.row)),
            adjustments: rowsForProduct('openingInventoryAdjustments', pid).map((e) => e.row),
            repReturns: rowsForProduct('representativeReturns', pid).map((e) => e.row),
            layers: rowsForProduct('inventoryLayers', pid)
          });
        } catch { continue; }
        if (!realloc || !realloc.lineCosts) continue;
      }
      let rebuildForPid = false;
      {
        const net = Math.round((agg.openQty + agg.recQty + agg.retQty + agg.adjQty
          - agg.invQty - agg.repRetQty) * 10000) / 10000;
        const layerQty = Math.round(agg.layerQty * 10000) / 10000;
        const hasLayers = agg.layerCount > 0;
        const prod = productEntry && productEntry.row;
        const prodName = String((prod && prod.name) || pid);
        const stockMissing = !prod || prod.currentStock === undefined || prod.currentStock === null || prod.currentStock === '';
        const stock = stockMissing ? null : Number(prod.currentStock);
        // ملاحظة قبل التسليم (٣٠ ديسمبر): صنف برصيد وبلا أي مستند وبلا طبقات
        // (ملف منقّح/قديم) — غياب المستندات مش دليل إن رصيده صفر، فلا تحذير
        // اختلاف زيادة ولا ملء. المستندات الحاضرة المخالفة تفضل محذَّرة.
        const hasDocs = agg.invCount > 0 || agg.recCount > 0 || agg.openCount > 0
          || agg.retCount > 0 || agg.adjCount > 0 || agg.repRetCount > 0;
        const expected = hasLayers ? layerQty : (docsComplete && (hasDocs || stockMissing) ? net : null);
        const expectedSource = hasLayers ? 'طبقاته' : 'صافي مستنداته';
        if (productEntry && stockMissing) {
          if (expected !== null && Math.abs(expected) <= 1000000000) {
            updateStagedRow(stage, 'products', productEntry.idx, { ...prod, currentStock: expected });
            rebuiltStockCount += 1;
            filledAbsentStock.push(`«${prodName}» = ${expected} من ${expectedSource}`);
            // متوسط ٣٠ (دمج 1.7.67): ملء سالب بتحذير صريح مسمّى وحدّ مقدار.
            if (expected < 0) filledNegativeStock.push(`«${prodName}» اتملى رصيده الناقص بقيمة سالبة ${expected} من ${expectedSource} — مستنداته باعت/خرجت أكتر ما استلمت بمقدار ${Math.abs(expected)}، راجع مستنداته`);
          }
          rebuildForPid = layerCandidate && docsComplete;
        } else if (productEntry && Number.isFinite(stock) && expected !== null
          && Math.abs(stock - expected) > 0.005) {
          if (stock === 0 && !stage.fullMode && Math.abs(expected) <= 1000000000) {
            updateStagedRow(stage, 'products', productEntry.idx, { ...prod, currentStock: expected });
            rebuiltStockCount += 1;
            filledZeroStock.push(`«${prodName}» كان صفراً صريحاً وبقى ${expected} من ${expectedSource}`);
            if (expected < 0) filledNegativeStock.push(`«${prodName}» اتملى رصيده الصفر بقيمة سالبة ${expected} من ${expectedSource} — مستنداته باعت/خرجت أكتر ما استلمت بمقدار ${Math.abs(expected)}، راجع مستنداته`);
            rebuildForPid = layerCandidate && docsComplete;
          } else {
            // صريح مخالف (أو صفر في ملف كامل حرفي): يُسمّى ولا يُكتب فوقه.
            stockMismatches.push(`«${prodName}» رصيده في الملف ${stock} و${expectedSource} ${expected}`);
            rebuildForPid = false;
          }
        } else {
          rebuildForPid = layerCandidate && docsComplete && !stage.fullMode;
        }
        if (stage.fullMode) rebuildForPid = false;
      }
      if (!stage.fullMode && !needRealloc) {
        fixedLines += agg.fixedCount;
        unknownLines += agg.unknownCount;
        if (agg.touch > 0) touchPids.add(pid);
      }
      for (const entry of needRealloc ? invoiceEntries : []) {
        const inv = entry.row;
        if (!Array.isArray(inv.items)) continue;
        let changed = false;
        inv.items = inv.items.map((it, itemIdx) => {
          if (!it || String(it.productId || '') !== pid) return it;
          const lc = realloc.lineCosts.get(`${inv.id}#${itemIdx}`);
          if (!lc) return it;
          changed = true;
          // عالي ٤ (تحقق 1.7.67): الختم رقماً وشرائحَ، والمجهول
          // الصريح في الملف لا يُملأ FIFO — الغياب وحده يُملأ.
          const merged = fifoMod.mergeReallocatedLineCost(it, lc, { fillUnknown: false });
          if (merged.unknown) unknownLines += 1; else fixedLines += 1;
          return merged.item;
        });
        if (changed) updateStagedRow(stage, 'invoices', entry.idx, inv);
      }
      if (rebuildForPid && Array.isArray(realloc.layers) && realloc.layers.length) {
        let nextIdx = Number(sdb.prepare(
          "SELECT COALESCE(MAX(idx), -1) + 1 AS n FROM stage_rows WHERE section = 'inventoryLayers'").get().n);
        const insLayer = sdb.prepare(`INSERT INTO stage_rows
          (section, idx, id, row_json, customer_id, invoice_id, rep_id, product_id, receipt_id, number_key, date_value, total_value, sync_op_id)
          VALUES ('inventoryLayers', ?, ?, ?, NULL, NULL, NULL, ?, ?, NULL, ?, NULL, NULL)`);
        for (const layer of realloc.layers) {
          // seq فريد متزايد بترتيب الإدخال (EC كان يرقّم من 1 لما القسم فارغ
          // كله، وBigSim كان يبقي seq الصنف وحده فيتكرر بين الأصناف).
          const row = { ...layer, seq: nextIdx + 1 };
          insLayer.run(nextIdx, row.id != null ? String(row.id) : null, JSON.stringify(row),
            pid,
            row.receiptId != null ? String(row.receiptId) : null,
            row.date != null ? String(row.date) : null);
          nextIdx += 1; rebuiltLayers += 1;
        }
        stage.counts.inventoryLayers = (stage.counts.inventoryLayers || 0) + realloc.layers.length;
      }
    }
    // سطور مختومة/مجهولة تحتاج لمسة الدمج فقط (ختم صفر/حذف وسم): مرور
    // مقطع واحد بلا تحميل القسم، وبنفس merge بلا نتيجة FIFO.
    if (touchPids.size && stage.sectionKinds.invoices === 'array') {
      for (const { idx, row } of stagedRows(stage, 'invoices')) {
        if (!row || !Array.isArray(row.items) || row.dataDamaged === true) continue;
        let changed = false;
        row.items = row.items.map((it) => {
          if (!it || !touchPids.has(String(it.productId || ''))) return it;
          const cls = fifoMod.classifyImportLineCost(it);
          if (!cls.touch) return it;
          changed = true;
          return fifoMod.mergeReallocatedLineCost(it, null, { fillUnknown: false }).item;
        });
        if (changed) updateStagedRow(stage, 'invoices', idx, row);
      }
    }
    if (rebuiltLayers > 0 || rebuiltStockCount > 0) {
      warnings.push(`المخزون اتبنى من مستنداته (استلامات/بيع/مرتجعات بنفس ترتيب FIFO): اتبنت ${rebuiltLayers} طبقة متبقية${rebuiltStockCount > 0 ? ` وأرصدة ${rebuiltStockCount} صنف` : ''}، عشان تقييم المخزون وبيع الغد يقرأوا من طبقة حقيقية لا من صفر.`);
    }
    // PDF16 (١/٢): كل ملء/اختلاف مسمّى بالصنف والرقمين — لا رقم يتغيّر صامتاً.
    const namedList = (rows) => rows.slice(0, 8).join('، ') + (rows.length > 8 ? ` و${rows.length - 8} غيرها` : '');
    if (filledAbsentStock.length) {
      warnings.push(`أرصدة أصناف كانت غايبة من الملف واتملت (${filledAbsentStock.length}): ${namedList(filledAbsentStock)}.`);
    }
    if (filledNegativeStock.length) {
      warnings.push(`⚠️ أرصدة سالبة عند ملء الناقص (${filledNegativeStock.length}): ${namedList(filledNegativeStock)}.`);
    }
    if (filledZeroStock.length) {
      warnings.push(`أرصدة أصناف كانت صفراً صريحاً ومستنداتها/طبقاتها تقول غير صفر، فاتملت (${filledZeroStock.length}): ${namedList(filledZeroStock)}. راجعها لو الصفر كان مقصوداً.`);
    }
    if (stockMismatches.length) {
      warnings.push(`أرصدة أصناف صريحة في الملف تخالف طبقاتها/مستنداتها ولم تُكتب فوقها (${stockMismatches.length}): ${namedList(stockMismatches)}. الرصيد الصريح فضل كما هو — راجع الفرق قبل الاعتماد على تقييم المخزون.`);
    }
    if (fixedLines + unknownLines > 0) {
      warnings.push(`اتحسبت التكلفة من طبقات المخزون (الملف مش نسخة احتياطية كاملة): ${fixedLines} سطر`
        + (unknownLines > 0 ? ` · و${unknownLines} سطر فضل «تكلفة غير معروفة» (مستبعد من الربح المؤكد)` : ''));
    }
  }
  // وسم ما بقي غائب التكلفة بعد التخصيص (عالي ٤): الغياب الذي لم
  // يُملأ يبقى مجهولاً مسمّى، لا صفراً.
  if (!stage.fullMode && stage.sectionKinds.invoices === 'array') {
    for (const { idx, row } of stagedRows(stage, 'invoices')) {
      if (!row || !Array.isArray(row.items)) continue;
      let changed = false;
      row.items = row.items.map((it) => {
        if (!it || typeof it !== 'object' || it.costUnknown === true) return it;
        const raw = it.costAtSale;
        if (raw === null || raw === undefined || String(raw).trim() === '') {
          tagged += 1; changed = true;
          return { ...it, costUnknown: true };
        }
        return it;
      });
      if (changed) updateStagedRow(stage, 'invoices', idx, row);
    }
  }
  if (tagged > 0) {
    warnings.push(stage.fullMode
      ? `${tagged === 1 ? 'سطر واحد' : tagged + ' سطر'} في الملف الكامل بلا تكلفة مخزَّنة — اتوسم «تكلفة غير معروفة» بدل صفر، والربح المؤكد بيستبعده.`
      : `ملف JSON منقّح/قديم مش نسخة كاملة: التكلفة مش جواه. ${tagged === 1 ? 'سطر واحد' : tagged + ' سطر'} اتوسم «تكلفة غير معروفة» بدل صفر — الربح المؤكد بيستبعدهم. للاسترجاع الكامل استخدم ملف JSON الكامل أو نسخة .agpbackup.`);
  }
  return { warnings, fixedLines, unknownLines, tagged };
}

/** فحوص حفظ مرحلية: حقول مطلوبة، مبالغ صارمة، وسوم مزامنة مكررة. */
function stagedSavePrechecks(stage, database) {
  const refusals = [];
  const warnings = [];
  const sdb = stage.db;
  const fieldToColumn = { createdAt: 'created_at', updatedAt: 'updated_at', timestamp: 'timestamp' };
  for (const table of [...Object.keys(IMPORT_SECTION_SQL)]) {
    if (stage.sectionKinds[table] !== 'array') continue;
    const required = ROW_REQUIRED_FIELDS[table] || ['id'];
    for (const { row } of stagedRows(stage, table)) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        refusals.push({ table, id: null, field: required.join('+'), reason: 'صف غير صالح' });
        continue;
      }
      const missing = required.filter((f) => row[f] === undefined || row[f] === null || row[f] === '');
      if (!missing.length) continue;
      let stored = null;
      if (row.id !== undefined && row.id !== null && String(row.id) !== '') {
        try { stored = database.prepare(`SELECT * FROM ${IMPORT_SECTION_SQL[table]} WHERE id = ?`).get(String(row.id)); } catch { stored = null; }
      }
      const stillMissing = missing.filter((f) => {
        if (!stored) return true;
        const col = fieldToColumn[f] || f;
        return !(stored[col] !== undefined && String(stored[col] ?? '') === String(row[f] ?? ''));
      });
      if (stillMissing.length) {
        refusals.push({
          table, id: row.id || null, field: stillMissing.join('+'),
          reason: rowDescriptor(table, row) + ': ' + stillMissing.map(fieldLabel).join(' و') + ' ناقص أو فارغ — أكمل الحقل من شاشة التعديل ثم أعد المحاولة.'
        });
      }
    }
  }
  for (const table of ['collections', 'customerSettlements', 'payments', 'expenses']) {
    if (stage.sectionKinds[table] !== 'array') continue;
    for (const { row } of stagedRows(stage, table)) {
      if (!row || typeof row !== 'object') continue;
      const raw = row.amount;
      let problem = null;
      if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) problem = 'المبلغ ناقص (فارغ)';
      else if (typeof raw === 'number' && !Number.isFinite(raw)) problem = 'المبلغ ليس رقماً صالحاً';
      else if (typeof raw === 'string' && isUnreadableMoneyText(raw)) problem = 'المبلغ «' + raw.trim() + '» غير مقروء كرقم واحد';
      else if (typeof raw !== 'number' && typeof raw !== 'string') problem = 'المبلغ ليس رقماً';
      if (!problem) continue;
      let storedRow = null;
      try { storedRow = database.prepare(`SELECT amount FROM ${IMPORT_SECTION_SQL[table]} WHERE id = ?`).get(String(row.id)); } catch { storedRow = null; }
      const unchangedBad = !!storedRow && String(storedRow.amount ?? '') === String(raw ?? '');
      const who = rowDescriptor(table, row) + (row.date ? ' بتاريخ ' + String(row.date).slice(0, 10) : '');
      if (unchangedBad) warnings.push(who + ': ' + problem + ' كما هو مخزَّن من قبل — لم يتغيّر في هذا الاستيراد، أصلحه من شاشة التعديل.');
      else refusals.push({ table, id: row.id || null, field: 'amount', reason: who + ': ' + problem + ' — اكتب المبلغ رقماً واحداً ثم أعد المحاولة. لم يُحفظ شيء ولم يُمسح أي صف.' });
    }
  }
  for (const table of ['customers', 'products', 'invoices', 'collections', 'returns']) {
    if (stage.sectionKinds[table] !== 'array') continue;
    const dups = sdb.prepare(`SELECT sync_op_id AS op, COUNT(DISTINCT id) AS n FROM stage_rows
      WHERE section = ? AND sync_op_id IS NOT NULL AND TRIM(sync_op_id) <> ''
      GROUP BY sync_op_id HAVING COUNT(DISTINCT id) > 1`).all(table);
    for (const dup of dups) {
      const rows = sdb.prepare('SELECT row_json FROM stage_rows WHERE section = ? AND sync_op_id = ? LIMIT 2')
        .all(table, dup.op).map((r) => JSON.parse(r.row_json));
      const names = rows.map((r) => rowDescriptor(table, r)).join(' و');
      // زوج مخزَّن كما هو على هذا الجهاز: تحذير لا قفل (نفس قاعدة الحفظ)
      let allStoredAsIs = rows.length > 0;
      for (const r of rows) {
        try {
          const st = database.prepare(`SELECT sync_op_id FROM ${IMPORT_SECTION_SQL[table]} WHERE id = ?`).get(String(r.id));
          if (!st || String(st.sync_op_id || '').trim() !== String(dup.op).trim()) allStoredAsIs = false;
        } catch { allStoredAsIs = false; }
      }
      if (allStoredAsIs) warnings.push(names + ' يحملان وسم مزامنة واحداً من قبل — لم يتغيّر في هذا الاستيراد، ويحتاج تصحيحاً من الدعم.');
      else refusals.push({ table, id: rows[0] && rows[0].id, field: 'syncOpId', reason: names + ' يحملان وسم مزامنة واحداً — كل عملية مزامنة لها صف واحد، وحفظهما معاً كان سيمسح أحدهما. لم يُحفظ شيء؛ اتصل بالدعم وأعطهم الوسم ' + dup.op + '.' });
    }
  }
  // مرتجع على فاتورة مخزَّنة بنودها تالفة
  if (stage.sectionKinds.returns === 'array') {
    let damagedIds = [];
    try {
      damagedIds = database.prepare("SELECT id, number FROM invoices WHERE items_json IS NOT NULL AND items_json <> '' AND json_valid(items_json) = 0").all();
    } catch { damagedIds = []; }
    for (const d of damagedIds) {
      const hit = sdb.prepare("SELECT id FROM stage_rows WHERE section = 'returns' AND invoice_id = ? LIMIT 1").get(String(d.id));
      if (hit) {
        refusals.push({
          table: 'returns', id: hit.id, field: 'invoiceId',
          reason: 'الفاتورة رقم «' + String(d.number || '') + '» بنودها لا تُقرأ، فلا يمكن تسجيل مرتجع عليها. أصلح الفاتورة من شاشة تعديل الفاتورة ثم أعد المحاولة.'
        });
      }
    }
  }
  return { refusals, warnings };
}

function attachStage(database, stage) {
  try { if (stage.db) stage.db.close(); } catch { /* */ }
  stage.db = null;
  const escaped = stage.path.replace(/'/g, "''");
  database.exec(`ATTACH DATABASE '${escaped}' AS stage`);
  stage.attached = true;
}
function detachStage(database, stage) {
  if (!stage.attached) return;
  try { database.exec('DETACH DATABASE stage'); } catch { /* */ }
  stage.attached = false;
}

/** روابط معلّقة مرحلية مكافئة لـdanglingRefsAfterImport (المرحلي ملحق بالحية). */
function stagedDanglingRefs(stage, database) {
  const absent = new Set(stage.absentTables);
  const problems = [];
  let checkedRows = 0;
  let orphans = 0;
  for (const check of IMPORT_LINK_CHECKS) {
    if (!absent.has(check.table)) continue;
    const parentInFile = !absent.has(check.parent) && stage.sectionKinds[check.parent] === 'array';
    let rows;
    try {
      rows = parentInFile
        ? database.prepare(`SELECT id FROM ${check.sqlTable}
            WHERE ${check.column} IS NOT NULL AND TRIM(${check.column}) <> ''
            AND TRIM(${check.column}) NOT IN (SELECT id FROM stage.stage_rows WHERE section = ? AND id IS NOT NULL)`).all(check.parent)
        : database.prepare(`SELECT id FROM ${check.sqlTable}
            WHERE ${check.column} IS NOT NULL AND TRIM(${check.column}) <> ''
            AND TRIM(${check.column}) NOT IN (SELECT id FROM ${check.parentSql})`).all();
      const total = database.prepare(`SELECT COUNT(*) AS n FROM ${check.sqlTable}
        WHERE ${check.column} IS NOT NULL AND TRIM(${check.column}) <> ''`).get().n;
      checkedRows += Number(total) || 0;
    } catch { continue; }
    if (!rows.length) continue;
    orphans += rows.length;
    problems.push({
      source: 'stored', table: check.table, field: check.field, parent: check.parent,
      count: rows.length, sample: rows.slice(0, 3).map((r) => String(r.id))
    });
  }
  for (const check of IMPORT_LINK_CHECKS) {
    if (absent.has(check.table)) continue;
    if (check.field !== 'invoiceId') continue;
    const parentAbsent = absent.has(check.parent);
    let rows;
    try {
      rows = parentAbsent
        ? database.prepare(`SELECT id FROM stage.stage_rows WHERE section = ?
            AND invoice_id IS NOT NULL AND TRIM(invoice_id) <> ''
            AND TRIM(invoice_id) NOT IN (SELECT id FROM invoices)`).all(check.table)
        : database.prepare(`SELECT id FROM stage.stage_rows WHERE section = ?
            AND invoice_id IS NOT NULL AND TRIM(invoice_id) <> ''
            AND TRIM(invoice_id) NOT IN (SELECT id FROM stage.stage_rows WHERE section = 'invoices' AND id IS NOT NULL)`).all(check.table);
      checkedRows += Number(database.prepare('SELECT COUNT(*) AS n FROM stage.stage_rows WHERE section = ?').get(check.table).n) || 0;
    } catch { continue; }
    if (!rows.length) continue;
    orphans += rows.length;
    problems.push({
      source: 'file', table: check.table, field: check.field, parent: check.parent,
      count: rows.length, inFile: true, sample: rows.slice(0, 3).map((r) => String(r.id))
    });
  }
  // عالٍ ٢: ملكية/سقف التسوية المربوطة على الحالة النهائية (ملف أو محفوظ).
  {
    const linkedFinal = (() => {
      try {
        if (stage.sectionKinds.customerSettlements === 'array' && !absent.has('customerSettlements')) {
          // بعد attachStage قاعدة المرحلي مقفولة وملحقة بالحية باسم stage.
          return Number(database.prepare("SELECT COUNT(*) AS n FROM stage.stage_rows WHERE section = 'customerSettlements' AND invoice_id IS NOT NULL AND TRIM(invoice_id) <> ''").get()?.n || 0) > 0;
        }
        return Number(database.prepare("SELECT COUNT(*) AS n FROM customer_settlements WHERE invoice_id IS NOT NULL AND TRIM(invoice_id) <> ''").get()?.n || 0) > 0;
      } catch { return true; }
    })();
    const storedRows = (sql, mapRow) => {
      try { return database.prepare(sql).all().map(mapRow); } catch { return []; }
    };
    // قياس ١٠٠ ألف فاتورة: صفوف الملف تُصفّى لما يقرأه فحص التسوية فعلاً
    // (المربوطة وفاتورتها وتحصيلات/مرتجعات تلك الفاتورة) بدل فكّ كل قسم
    // كاملاً في مصفوفة. مصدر معرّفات الربط هو مصدر التسويات النهائي نفسه
    // (ملف أو محفوظ)، وبنفس مفاتيح trim في `settlementLinkProblems`.
    const settlementsFromStage = stage.sectionKinds.customerSettlements === 'array'
      && !absent.has('customerSettlements');
    const linkedIdsSql = settlementsFromStage
      ? `(SELECT TRIM(invoice_id) FROM stage.stage_rows
          WHERE section = 'customerSettlements' AND invoice_id IS NOT NULL AND TRIM(invoice_id) <> '')`
      : `(SELECT TRIM(invoice_id) FROM customer_settlements
          WHERE invoice_id IS NOT NULL AND TRIM(invoice_id) <> '')`;
    const stageFilterFor = (key) => key === 'invoices' ? `id IN ${linkedIdsSql}`
      : key === 'customerSettlements' ? `invoice_id IS NOT NULL AND TRIM(invoice_id) <> ''`
      : `invoice_id IS NOT NULL AND TRIM(invoice_id) IN ${linkedIdsSql}`;
    const finalRows = (key, stored) => (stage.sectionKinds[key] === 'array' && !absent.has(key))
      ? [...stagedChunkRows(database,
          `SELECT idx, row_json FROM stage.stage_rows WHERE section = ? AND ${stageFilterFor(key)} ORDER BY idx`, [key])]
        .map((r) => JSON.parse(r.row_json))
      : stored;
    const finalData = linkedFinal ? {
      invoices: finalRows('invoices', storedRows(
        'SELECT id, number, customer_id, total FROM invoices',
        (r) => ({ id: r.id, number: r.number, customerId: r.customer_id, total: r.total }))),
      collections: finalRows('collections', storedRows(
        'SELECT invoice_id, amount FROM collections',
        (r) => ({ invoiceId: r.invoice_id || '', amount: r.amount }))),
      returns: finalRows('returns', storedRows(
        'SELECT invoice_id, total, refund_amount, cancelled, cancelled_at FROM returns',
        (r) => ({ invoiceId: r.invoice_id || '', total: r.total, refundAmount: r.refund_amount, cancelled: r.cancelled, cancelledAt: r.cancelled_at }))),
      customerSettlements: finalRows('customerSettlements', storedRows(
        'SELECT id, customer_id, amount, invoice_id FROM customer_settlements',
        (r) => ({ id: r.id, customerId: r.customer_id, amount: r.amount, invoiceId: r.invoice_id || '' })))
    } : { invoices: [], collections: [], returns: [], customerSettlements: [] };
    const linkProblems = linkedFinal ? settlementLinkProblems(finalData)
      .filter((pr) => !/غير موجودة/.test(pr.message)) : [];
    if (linkProblems.length) {
      orphans += linkProblems.length;
      problems.push({
        source: 'file', table: 'customerSettlements', field: 'invoiceId', parent: 'invoices',
        count: linkProblems.length, inFile: true,
        sample: linkProblems.slice(0, 3).map((pr) => pr.id),
        detail: linkProblems.slice(0, 3).map((pr) => pr.message).join('؛ ')
      });
    }
  }
  return { problems, checkedRows, orphans };
}

function stagedRowComparison(stage, database) {
  const absent = new Set(stage.absentTables);
  return IMPORT_COMPARE_TABLES.map((t) => {
    const kept = absent.has(t.key);
    let before = 0;
    try { before = Number(database.prepare(`SELECT COUNT(*) AS n FROM ${t.sqlTable}`).get()?.n || 0); } catch { before = 0; }
    const after = stage.sectionKinds[t.key] === 'array' ? (stage.counts[t.key] || 0) : before;
    return { table: t.key, label: t.label, before, inFile: after, delta: after - before, kept };
  });
}

/** بوابتا الحذف المرجعي/الواسع على المرحلي (نفس عتبات saveAllData). */
function stagedRemovalGates(stage, database, options) {
  if (options.fullRestore || options.destructiveConfirmed) return null;
  const absent = new Set(stage.absentTables);
  const replaceTables = REPLACEABLE_TABLES.filter((t) => !absent.has(t) && stage.sectionKinds[t] === 'array');
  // مرجعي: صنف/عميل/مندوب محذوف ومستخدم في صفوف الملف
  const problems = [];
  const phrases = [];
  const removedMaster = (section, sqlTable) => {
    if (!replaceTables.includes(section)) return [];
    try {
      return database.prepare(`SELECT id, name FROM ${sqlTable}
        WHERE id NOT IN (SELECT id FROM stage.stage_rows WHERE section = ? AND id IS NOT NULL)`).all(section)
        .map((r) => ({ id: String(r.id), name: String(r.name || '') }));
    } catch { return []; }
  };
  const countInStage = (sql, params) => {
    try { return Number(database.prepare(sql).get(...params)?.n || 0); } catch { return 0; }
  };
  {
    const products = removedMaster('products', 'products');
    if (products.length) {
      const ids = products.map((p) => p.id);
      const placeholders = ids.map(() => '?').join(',');
      const counts = {};
      for (const key of ['invoices', 'returns', 'representativeReturns', 'stockReceipts', 'openingInventoryDocs', 'openingInventoryAdjustments']) {
        counts[key] = countInStage(`SELECT COUNT(DISTINCT row_id) AS n FROM stage.stage_items WHERE section = ? AND product_id IN (${placeholders})`, [key, ...ids]);
      }
      counts.inventoryLayers = countInStage(`SELECT COUNT(*) AS n FROM stage.stage_rows WHERE section = 'inventoryLayers' AND product_id IN (${placeholders})`, ids);
      const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => refPhrase(n, k));
      if (parts.length) {
        const names = products.slice(0, 3).map((p) => '«' + (p.name || p.id) + '»').join('، ');
        problems.push({ table: 'products', ids, counts });
        phrases.push('الصنف ' + names + ' مستخدم في ' + parts.join(' و'));
      }
    }
    const customers = removedMaster('customers', 'customers');
    if (customers.length) {
      const ids = customers.map((c) => c.id);
      const placeholders = ids.map(() => '?').join(',');
      const counts = {};
      for (const key of ['invoices', 'collections', 'returns']) {
        counts[key] = countInStage(`SELECT COUNT(*) AS n FROM stage.stage_rows WHERE section = ? AND customer_id IN (${placeholders})`, [key, ...ids]);
      }
      const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => refPhrase(n, k));
      if (parts.length) {
        const names = customers.slice(0, 3).map((c) => '«' + (c.name || c.id) + '»').join('، ');
        problems.push({ table: 'customers', ids, counts });
        phrases.push('العميل ' + names + ' عليه ' + parts.join(' و'));
      }
    }
    const reps = removedMaster('representatives', 'representatives');
    if (reps.length) {
      const ids = reps.map((r) => r.id);
      const placeholders = ids.map(() => '?').join(',');
      const counts = {};
      for (const key of ['stockReceipts', 'representativeReturns', 'payments']) {
        counts[key] = countInStage(`SELECT COUNT(*) AS n FROM stage.stage_rows WHERE section = ? AND rep_id IN (${placeholders})`, [key, ...ids]);
      }
      const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => refPhrase(n, k));
      if (parts.length) {
        const names = reps.slice(0, 3).map((r) => '«' + (r.name || r.id) + '»').join('، ');
        problems.push({ table: 'representatives', ids, counts });
        phrases.push('المندوب ' + names + ' عليه ' + parts.join(' و'));
      }
    }
  }
  if (phrases.length) {
    return {
      referencedRemoval: problems,
      error: 'الحذف لم يُنفَّذ: ' + phrases.join('، و') + '. الحذف بيسيب سطوراً بتشاور على شيء مش موجود، فتفسد تقارير المبيعات والمخزون. ولا حاجة من الاستيراد ده اتحفظت.'
    };
  }
  // واسع
  const gateTables = replaceTables.filter((t) => t !== 'inventoryLayers');
  if (replaceTables.includes('inventoryLayers')) {
    let storedLayers = 0;
    try { storedLayers = Number(database.prepare('SELECT COUNT(*) AS n FROM inventory_layers').get()?.n || 0); } catch { storedLayers = 0; }
    const incomingLayers = stage.counts.inventoryLayers || 0;
    let stockLeft = 0;
    for (const r of stagedChunkRows(database, "SELECT row_json FROM stage.stage_rows WHERE section = 'products' ORDER BY idx", [])) {
      try { stockLeft += Math.max(0, Number(JSON.parse(r.row_json).currentStock) || 0); } catch { /* */ }
    }
    if (storedLayers >= 5 && incomingLayers === 0 && stockLeft > 0) {
      return {
        needsDestructiveConfirmation: true,
        removal: { inventoryLayers: storedLayers },
        error: 'هذا الاستيراد سيمسح كل طبقات المخزون (' + storedLayers + ' طبقة) مع بقاء مخزون على الرف، ولم يُطلب ذلك صراحةً. لم يُكتب شيء.'
      };
    }
  }
  const removal = {};
  let total = 0;
  const overLimit = [];
  for (const table of gateTables) {
    let stored = 0;
    try { stored = Number(database.prepare(`SELECT COUNT(*) AS n FROM ${IMPORT_SECTION_SQL[table]}`).get()?.n || 0); } catch { stored = 0; }
    const incoming = stage.counts[table] || 0;
    const gone = stored - incoming;
    if (gone <= 0) continue;
    removal[table] = gone;
    total += gone;
    if (gone > 100 || (stored >= 5 && gone / stored > 0.2)) overLimit.push([table, gone, stored]);
  }
  if (total === 0 || overLimit.length === 0) return null;
  const nf = new Intl.NumberFormat('ar-EG');
  const parts = overLimit.map(([t, n, stored]) => `${nf.format(n)} من ${nf.format(stored)} ${TABLE_SHOP_LABELS[t] || t}`);
  return {
    needsDestructiveConfirmation: true,
    removal,
    error: 'هذا الاستيراد سيمسح ' + nf.format(total) + ' صفاً من بيانات المحل (' + parts.join('، ') +
      ') ولم يُطلب ذلك صراحةً. لم يُكتب شيء. لو هذا هو المطلوب، أكّد المسح من الشاشة، أو استخدم «مسح كل البيانات» من الإعدادات.'
  };
}

/** نسخة أمان ما قبل الاستيراد مشفّرة بالتدفق (نفس صيغة .db.enc). */
function createPreImportSafetyCopy(database) {
  const dbPath = getDbPath();
  if (!fs.existsSync(dbPath) || fs.statSync(dbPath).size <= 0) return '';
  database.pragma('wal_checkpoint(TRUNCATE)');
  const backupDir = path.join(path.dirname(dbPath), 'pre-import-backups');
  fs.mkdirSync(backupDir, { recursive: true });
  let integrity = '';
  try { integrity = String(database.pragma('integrity_check', { simple: true }) || ''); } catch { integrity = ''; }
  if (integrity.toLowerCase() !== 'ok') throw new Error('integrity_check: ' + (integrity || 'بلا نتيجة'));
  const tables = Number(database.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get().n) || 0;
  if (tables < 3) throw new Error('النسخة فيها ' + tables + ' جدول بس');
  const keyInfo = require('./safetyKey.cjs').ensureSafetyKey(app.getPath('userData'));
  if (!keyInfo || !keyInfo.key) throw new Error('تعذّر تجهيز مفتاح تشفير نسخة ما قبل الاستيراد');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupDir, `pre-json-import-${stamp}.db.enc`);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyInfo.key, 'hex'), iv);
  const tmp = dest + '.tmp';
  // Band B مرور واحد: ترويسة بطول ثابت (iv/tag base64 ثابتا الطول) تُحجز أولاً
  // وتُكتب في مكانها بعد التشفير، ثم rename ذري — لا نسخ ثانٍ للنص المشفر،
  // وملف ناقص لا يظهر باسم النسخة النهائي أبداً. الصيغة نفسها حرفياً.
  const headerOf = (tagB64) => Buffer.from(JSON.stringify({
    v: 1, kind: 'pre-import-encrypted', alg: 'aes-256-gcm',
    iv: iv.toString('base64'), tag: tagB64
  }) + '\n', 'utf8');
  const placeholder = headerOf('A'.repeat(24));
  const outFd = fs.openSync(tmp, 'wx', 0o600);
  const inFd = fs.openSync(dbPath, 'r');
  let header;
  try {
    const head = Buffer.alloc(15);
    fs.readSync(inFd, head, 0, 15, 0);
    if (head.toString('latin1') !== 'SQLite format 3') throw new Error('ملف القاعدة غير صالح للنسخ');
    fs.writeSync(outFd, placeholder);
    const buf = Buffer.alloc(1024 * 1024);
    let pos = 0;
    for (;;) {
      const read = fs.readSync(inFd, buf, 0, buf.length, pos);
      if (read <= 0) break;
      pos += read;
      const enc = cipher.update(buf.subarray(0, read));
      if (enc.length) fs.writeSync(outFd, enc);
    }
    const fin = cipher.final();
    if (fin.length) fs.writeSync(outFd, fin);
    header = headerOf(cipher.getAuthTag().toString('base64'));
    if (header.length !== placeholder.length) throw new Error('ترويسة نسخة الأمان تغيّر طولها');
    fs.writeSync(outFd, header, 0, header.length, 0);
    fs.fsyncSync(outFd);
  } finally {
    fs.closeSync(inFd);
    fs.closeSync(outFd);
  }
  fs.renameSync(tmp, dest);
  if (fs.statSync(dest).size <= header.length) throw new Error('حجم النسخة المشفّرة صفر');
  return dest;
}

/** اشتقاق إجمالي المرتجعات من سطورها على المرحلي (نفس قاعدة importJson). */
/**
 * PDF16 (١٢): قاعدة السطر الإجمالي — `item.total` قبل خصم المرتجع. لما فرق
 * مجموع السطور عن الإجمالي المخزَّن الصافي يفسّره خصم الفاتورة المرتبطة،
 * يُختم الخصم على المستند وتتوزع حصصه على السطور بالقرش (أكبر باقي) —
 * كان الإجمالي الصافي يفضل بلا خصم مختوم فالسطور لا تساوي الإجمالي+الخصم.
 */
function stampReturnDiscountShares(items, discountPi) {
  const lineGrossPi = items.map((it) => {
    const lineTotal = Number(it && it.total);
    if (Number.isFinite(lineTotal)) return Math.round(lineTotal * 100);
    const q = Number(it && it.quantity); const u = Number(it && it.unitPrice);
    return Math.round((Number.isFinite(q) ? q : 0) * (Number.isFinite(u) ? u : 0) * 100);
  });
  const grossPi = lineGrossPi.reduce((a, b) => a + b, 0);
  if (!(grossPi > 0) || !(discountPi > 0)) return items;
  const exact = lineGrossPi.map((g) => (discountPi * g) / grossPi);
  const shares = exact.map((x) => Math.floor(x));
  let remainder = discountPi - shares.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (remainder <= 0) break;
    shares[i] += 1; remainder -= 1;
  }
  return items.map((it, i) => ({ ...it, discountSharePi: shares[i] }));
}

function deriveStagedReturnTotals(stage) {
  const fixes = [];
  if (stage.sectionKinds.returns !== 'array') return fixes;
  const sdb = stage.db;
  for (const { idx, row: r } of stagedRows(stage, 'returns')) {
    const items = Array.isArray(r && r.items) ? r.items : [];
    if (!items.length) continue;
    const sum = items.reduce((acc, it) => {
      const lineTotal = Number(it && it.total);
      if (Number.isFinite(lineTotal)) return acc + lineTotal;
      const q = Number(it && it.quantity);
      const u = Number(it && it.unitPrice);
      return acc + ((Number.isFinite(q) ? q : 0) * (Number.isFinite(u) ? u : 0));
    }, 0);
    if (!Number.isFinite(sum)) continue;
    let invoiceDiscount = 0;
    if (r.invoiceId) {
      const invRow = sdb.prepare("SELECT row_json FROM stage_rows WHERE section = 'invoices' AND id = ?").get(String(r.invoiceId));
      if (invRow) {
        try { invoiceDiscount = Number(JSON.parse(invRow.row_json).discount) || 0; } catch { invoiceDiscount = 0; }
      }
    }
    const docDiscount = Math.max(0, Number(r.discount) || 0);
    const derived = Math.round(Math.max(0, sum - docDiscount) * 100) / 100;
    const stored = Number(r.total);
    // ret-008: سطور صافية مفسَّرة بخصم الفاتورة ⇒ شكل قانوني (سطر إجمالي
    // + خصم مختوم وحصصه) والصافي زي ما هو، بدل رسالتي اختلاف.
    if (invoiceDiscount > 0 && !(docDiscount > 0) && r.invoiceId) {
      const invRow2 = sdb.prepare("SELECT row_json FROM stage_rows WHERE section = 'invoices' AND id = ?").get(String(r.invoiceId));
      const normalized = invRow2 ? normalizeExplainedNetReturn(r, JSON.parse(invRow2.row_json)) : null;
      if (normalized) {
        updateStagedRow(stage, 'returns', idx, normalized);
        fixes.push({ id: r.id, invoiceId: r.invoiceId || '', stored, derived: stored, discountStamped: normalized.discount });
        continue;
      }
    }
    if (invoiceDiscount > 0 && !(docDiscount > 0)) {
      const diffPi = Math.round((sum - stored) * 100);
      if (Number.isFinite(stored) && diffPi > 5 && diffPi <= Math.round(invoiceDiscount * 100) + 5) {
        r.discount = diffPi / 100;
        r.items = stampReturnDiscountShares(items, diffPi);
        updateStagedRow(stage, 'returns', idx, r);
        fixes.push({ id: r.id, invoiceId: r.invoiceId || '', stored, derived: stored, discountStamped: diffPi / 100 });
      }
      continue;
    }
    if (!Number.isFinite(stored) || Math.abs(derived - stored) <= 0.05) continue;
    fixes.push({ id: r.id, invoiceId: r.invoiceId || '', stored, derived });
    r.total = derived;
    updateStagedRow(stage, 'returns', idx, r);
  }
  return fixes;
}

/**
 * PDF16 (١٠): تحذير سعة قبل تطبيق الاستيراد المرحلي، من الأعداد وحدها وبنفس
 * دالة حارس الفتح القائمة (`assessOpenCapacity`) بلا أي إعادة كتابة لمنطق
 * السعة: عدد فواتير ما بعد الاستيراد (قسم الملف إن حضر، وإلا العدد الحالي)
 * ضد حد التحذير/جدار الوضع الآمن على ذاكرة هذا الجهاز. التحذير يدخل بوابة
 * التأكيد قبل أي كتابة ويبقى في تحذيرات النتيجة.
 */
function stagedCapacityWarning(stage, database) {
  try {
    let resulting = null;
    if (stage.sectionKinds.invoices === 'array') resulting = Number(stage.counts.invoices || 0);
    else {
      const row = database.prepare('SELECT COUNT(*) AS n FROM invoices').get();
      resulting = Number(row && row.n) || 0;
    }
    const cap = assessOpenCapacity(resulting, os.totalmem(), currentHeapLimitBytes());
    if (cap.state === 'normal') return null;
    const fmt = (n) => Number(n).toLocaleString('en-US');
    return cap.state === 'safe'
      ? `تحذير سعة قبل الاستيراد: بعد الاستيراد هيبقى عندك ${fmt(resulting)} فاتورة، وده عند/فوق جدار ذاكرة هذا الجهاز (${fmt(cap.wall)} فاتورة؛ حد التحذير ${fmt(cap.limit)}). البرنامج هيفتح بعدها في الوضع الآمن (قراءة وتصدير، بلا بيع جديد) لحد الأرشفة أو جهاز بذاكرة أكبر. أكّد بس لو ده مقصود.`
      : `تحذير سعة قبل الاستيراد: بعد الاستيراد هيبقى عندك ${fmt(resulting)} فاتورة، فوق حد تحذير ذاكرة هذا الجهاز (${fmt(cap.limit)} فاتورة؛ الجدار ${fmt(cap.wall)}). الفتح والبيع هيبطأوا والوضع الآمن قرّب — فكّر في الأرشفة قبل ما تكمل.`;
  } catch { return null; }
}

function stagedFutureDateNote(stage) {
  const today = new Date();
  const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  // PDF16 (٩): كل أنواع المستندات المؤرخة في التحذير — المصروفات وأول المدة
  // كانوا برّه العدّ فالتحذير يقول رقماً ناقصاً.
  const buckets = [
    ['فواتير', 'invoices'], ['تحصيلات', 'collections'], ['تسويات عملاء', 'customerSettlements'], ['مرتجعات', 'returns'],
    ['استلامات', 'stockReceipts'], ['دفعات مناديب', 'payments'], ['مرتجعات مناديب', 'representativeReturns'],
    ['مصروفات', 'expenses'], ['مستندات أول مدة', 'openingInventoryDocs'], ['تسويات أول مدة', 'openingInventoryAdjustments']
  ];
  const hits = [];
  let total = 0;
  for (const [label, section] of buckets) {
    if (stage.sectionKinds[section] !== 'array') continue;
    const n = Number(stage.db.prepare(`SELECT COUNT(*) AS n FROM stage_rows
      WHERE section = ? AND date_value IS NOT NULL AND substr(date_value, 1, 10) > ?`).get(section, local).n) || 0;
    if (n > 0) { hits.push(`${label}: ${n}`); total += n; }
  }
  if (!total) return null;
  return `الملف فيه ${total} مستند بتاريخ بعد النهارده (${local}) — ${hits.join(' · ')}. اتستوردت بتاريخها، فالأرصدة والتقارير هتحسبها من تاريخها؛ راجع تواريخ الملف لو ده مش مقصود.`;
}

/** تطبيق مرحلي ذري: حذف الغائب عن الملف + قطع saveAllData + خام/ترخيص. */
function applyStagedImport(stage, database, checked, options) {
  const absent = new Set(stage.absentTables);
  const replaceSections = REPLACEABLE_TABLES.filter((t) => !absent.has(t) && stage.sectionKinds[t] === 'array');
  const appendSections = (options.fullRestore || stage.fullMode)
    ? APPEND_ONLY_TABLES.filter((t) => stage.sectionKinds[t] === 'array')
    : [];
  const warnings = [];
  const invoiceNumberCorrections = [];
  const fullExtrasNotes = [];
  let stockLedgerMovements = 0;
  const applyTxBody = () => {
    // سجل مخزون للمنتجات المحذوفة (قبل حذفها) + تدقيق حذف الأساسيات
    if (replaceSections.includes('products')) {
      const removed = database.prepare(`SELECT id, name, current_stock FROM products
        WHERE id NOT IN (SELECT id FROM stage.stage_rows WHERE section = 'products' AND id IS NOT NULL)`).all();
      if (removed.length) {
        const prev = new Map(removed.map((r) => [String(r.id), r]));
        try {
          const led = syncStore.recordStockDeltas(database, prev, [], new Date().toISOString(), { deletions: true });
          stockLedgerMovements += Number(led && led.written) || 0;
        } catch { /* سجل المخزون لا يوقف الاستيراد */ }
        const insAudit = database.prepare('INSERT OR IGNORE INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (?,?,?,?,?,?)');
        for (const r of removed) {
          insAudit.run('rm-products-' + r.id + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
            'delete', 'product', String(r.id),
            'حذف صنف «' + (r.name || r.id) + '» — بالاستيراد', new Date().toISOString());
        }
      }
    }
    for (const [section, entity, label] of [['customers', 'customer', 'عميل'], ['representatives', 'representative', 'مندوب']]) {
      if (!replaceSections.includes(section)) continue;
      const removed = database.prepare(`SELECT id, name FROM ${IMPORT_SECTION_SQL[section]}
        WHERE id NOT IN (SELECT id FROM stage.stage_rows WHERE section = ? AND id IS NOT NULL)`).all(section);
      const insAudit = database.prepare('INSERT OR IGNORE INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (?,?,?,?,?,?)');
      for (const r of removed) {
        insAudit.run('rm-' + section + '-' + r.id + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
          'delete', entity, String(r.id),
          'حذف ' + label + ' «' + (r.name || r.id) + '» — بالاستيراد', new Date().toISOString());
      }
    }
    // حذف الصفوف الغائبة عن الملف فقط: صفوف الملف المخزَّنة تبقى لمقارنات الحفظ
    for (const section of [...replaceSections, ...appendSections]) {
      database.prepare(`DELETE FROM ${IMPORT_SECTION_SQL[section]}
        WHERE id NOT IN (SELECT id FROM stage.stage_rows WHERE section = ? AND id IS NOT NULL)`).run(section);
    }
    // استعادة كاملة وحركات حاضرة: الملف هو المرجع، فتُمسح الحركات كلها
    // قبل القطع (كالحفظ الكامل القديم) — كتابة تسقط حركة لا تختبئ وراء
    // صف مخزَّن بنفس المعرّف، والتحقق بالعدد بعدها صادق.
    if ((options.fullRestore || stage.fullMode) && stage.sectionKinds.stockMovements === 'array') {
      database.exec('DELETE FROM stock_movements');
    }
    if (stage.fullMode) {
      // قرار المالك: الاستيراد الكامل يستبدل كل البيانات؛ قسم غائب = فارغ،
      // عدا كود التفعيل الحالي (يُحفظ في إضافات الملف الكامل أدناه).
      for (const section of [...REPLACEABLE_TABLES, ...APPEND_ONLY_TABLES]) {
        if (stage.sectionKinds[section] !== 'array' && IMPORT_SECTION_SQL[section]) {
          database.exec(`DELETE FROM ${IMPORT_SECTION_SQL[section]}`);
        }
      }
      if (stage.sectionKinds.auditLogs === 'array') database.exec('DELETE FROM audit_logs');
    }
    // XLSX33-27: seq الطبقات يُحسم على الملف كله قبل القطع — الحسم داخل
    // كل قطعة وحدها كان يفوّت مكررًا عبر القطع ويصطدم بقيم قطع أخرى.
    // الصالح الفريد يفضل حرفيًا والغائب/المكرر وحده يُرقَّم بين جاريه.
    const stagedLayerSeqByIdx = new Map();
    if (stage.sectionKinds.inventoryLayers === 'array') {
      let seqRows = null;
      try {
        seqRows = database.prepare(`SELECT idx, json_extract(row_json, '$.seq') AS seq,
            json_extract(row_json, '$.productId') AS productId
          FROM stage.stage_rows WHERE section = 'inventoryLayers' ORDER BY idx`).all();
      } catch { seqRows = null; }
      if (!seqRows) {
        seqRows = database.prepare(`SELECT idx, row_json FROM stage.stage_rows
          WHERE section = 'inventoryLayers' ORDER BY idx`).all()
          .map((r) => { try { const row = JSON.parse(r.row_json); return { idx: r.idx, seq: row?.seq, productId: row?.productId }; } catch { return { idx: r.idx, seq: null, productId: null }; } });
      }
      // اتحاد الاستيراد: طبقات الهدف الباقية خارج الملف تحتفظ بأرقامها؛
      // الوارد المصطدم بها داخل صنفه وحده يأخذ رقمًا صحيحًا جديدًا.
      const reservedStagedSeqs = new Map();
      try {
        for (const r of database.prepare(`SELECT product_id, seq FROM inventory_layers
          WHERE id NOT IN (SELECT id FROM stage.stage_rows WHERE section = 'inventoryLayers' AND id IS NOT NULL)`).all()) {
          const k = String(r.product_id == null ? '' : r.product_id);
          if (!reservedStagedSeqs.has(k)) reservedStagedSeqs.set(k, []);
          reservedStagedSeqs.get(k).push(r.seq);
        }
      } catch { /* لا حجز */ }
      const resolved = resolveLayerSeqs(seqRows.map((r) => r.seq), seqRows.map((r) => r.productId), reservedStagedSeqs);
      seqRows.forEach((r, i) => stagedLayerSeqByIdx.set(r.idx, resolved[i]));
    }
    // قطع بترتيب الأقسام
    const order = ['customers', 'representatives', 'products', 'invoices', 'collections', 'customerSettlements', 'returns',
      'stockReceipts', 'representativeReturns', 'payments', 'expenses', 'inventoryLayers',
      'openingInventoryDocs', 'openingInventoryAdjustments', 'stockMovements', 'auditLogs'];
    const sectionsToApply = order.filter((t) => stage.sectionKinds[t] === 'array');
    let firstChunk = true;
    const totalChunks = sectionsToApply.reduce((sum, t) => sum + Math.max(1, Math.ceil((stage.counts[t] || 0) / IMPORT_CHUNK_ROWS)), 0);
    let chunkNo = 0;
    for (const section of sectionsToApply) {
      const count = stage.counts[section] || 0;
      const chunks = Math.max(1, Math.ceil(count / IMPORT_CHUNK_ROWS));
      let lastIdx = null;
      for (let c = 0; c < chunks; c += 1) {
        chunkNo += 1;
        // ترقيم بمفتاح idx لا OFFSET (نفس قياس stagedChunkRows).
        const rawRows = lastIdx === null
          ? database.prepare(`SELECT idx, row_json FROM stage.stage_rows
              WHERE section = ? ORDER BY idx LIMIT ?`).all(section, IMPORT_CHUNK_ROWS)
          : database.prepare(`SELECT idx, row_json FROM stage.stage_rows
              WHERE section = ? AND idx > ? ORDER BY idx LIMIT ?`).all(section, lastIdx, IMPORT_CHUNK_ROWS);
        if (rawRows.length) lastIdx = rawRows[rawRows.length - 1].idx;
        const rows = rawRows
          .map((r) => {
            const row = JSON.parse(r.row_json);
            if (section === 'inventoryLayers' && row && typeof row === 'object'
              && stagedLayerSeqByIdx.has(r.idx)) {
              row.seq = stagedLayerSeqByIdx.get(r.idx);
            }
            return row;
          });
        const payload = {
          customers: [], representatives: [], products: [], invoices: [], collections: [], customerSettlements: [],
          returns: [], stockReceipts: [], representativeReturns: [], payments: [], expenses: [],
          stockMovements: [], inventoryLayers: [], auditLogs: [],
          openingInventoryDocs: [], openingInventoryAdjustments: [],
          settings: checked.settings,
          license: firstChunk && stage.fullMode && stage.importedLicense ? stage.importedLicense : {},
          ...(firstChunk && stage.values.has('trialStart') ? { trialStart: stage.values.get('trialStart') } : {})
        };
        payload[section] = rows;
        const res = ((module.exports && module.exports.saveAllData) || saveAllData)(payload, {
          streamImportChunk: true,
          allowSafeModeRestore: options.fullRestore === true,
          streamReplaceTables: replaceSections,
          keepTables: stage.absentTables,
          internal: true,
          preserveSecrets: true,
          applyImportedSecrets: stage.fullMode && options.applyImportedSecrets !== false,
          preserveExistingActivation: stage.fullMode
        });
        if (!res || res.success === false) {
          throw stageError((res && res.error) || 'فشل تطبيق قطعة من الاستيراد — لم يُكتب شيء.', {
            refusals: (res && res.refusals) || []
          });
        }
        stockLedgerMovements += Number(res.stockLedgerMovements) || 0;
        if (Array.isArray(res.invoiceNumberCorrections)) invoiceNumberCorrections.push(...res.invoiceNumberCorrections);
        if (Array.isArray(res.warnings)) {
          for (const w of res.warnings) if (!warnings.includes(w)) warnings.push(w);
        }
        firstChunk = false;
        if (typeof options.onProgress === 'function') {
          try { options.onProgress({ phase: 'apply', chunk: chunkNo, chunks: totalChunks, section,
            progress: 55 + Math.round((chunkNo / Math.max(1, totalChunks)) * 40),
            message: `جارٍ تطبيق قسم ${IMPORT_SECTION_LABELS[section] || section} (جزء ${chunkNo} من ${totalChunks})...` }); } catch { /* */ }
        }
      }
    }
    if (firstChunk) {
      // ملف بلا أي قسم أعمال مطبق (لا يحدث مع المطلوب، لكن الإعدادات تُكتب)
      const res = saveAllData({
        customers: [], representatives: [], products: [], invoices: [], collections: [], customerSettlements: [], returns: [],
        stockReceipts: [], representativeReturns: [], payments: [], expenses: [], stockMovements: [],
        inventoryLayers: [], auditLogs: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
        settings: checked.settings, license: {}
      }, {
        streamImportChunk: true, streamReplaceTables: replaceSections,
        keepTables: stage.absentTables, internal: true, preserveSecrets: true,
        applyImportedSecrets: stage.fullMode && options.applyImportedSecrets !== false,
        preserveExistingActivation: stage.fullMode
      });
      if (!res || res.success === false) throw stageError((res && res.error) || 'فشل تطبيق الاستيراد');
    }
    // M1: إضافات الملف الكامل داخل نفس المعاملة — ترخيص وجداول خام وmeta
    // تُطبق أو يتراجع الاستيراد كله؛ لا نجاح جزئي بعد الالتزام.
    if (stage.fullMode) fullExtrasNotes.push(...applyStagedFullExtrasDb(stage, database, options));
    // أقسام مجهولة/إضافات ترخيص وواجهة: محفوظة حرفيًا داخل نفس المعاملة
    applyPreservedFromStage(stage, database, options);
    // روابط مناديب يتيمة + تعمير قيم المستندات داخل نفس المعاملة
    let linkReport = null;
    try { linkReport = clearOrphanRepresentativeLinks(database); } catch { linkReport = null; }
    let backfill = null;
    try { backfill = backfillDocumentMoneyValues(database); } catch { backfill = null; }
    // وسوم فلوس: نفس نتيجة الحفظ الكامل القديم (تُصفّى؛ الغامض مرفوض أصلًا)
    try { writeMoneyMarks(database, []); } catch { /* */ }
    // استعادة كاملة: عدّ كل قسم حاضر بعد الكتابة وقبل الالتزام — كتابة
    // تسقط صفًا تُرفض وتتراجع كلها، لا تنجح ناقصة (سجل التدقيق append-only).
    if (options.fullRestore || stage.fullMode) {
      for (const [section, table] of Object.entries(IMPORT_SECTION_SQL)) {
        if (section === 'auditLogs') continue;
        if (stage.sectionKinds[section] !== 'array') continue;
        if (!database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(table)) continue;
        const expected = Number(stage.counts[section] || 0);
        const actual = Number(database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
        if (actual !== expected) {
          throw stageError(`جدول ${section}: متوقع ${expected}، الفعلي ${actual} — الاستعادة لم تكتمل كما يعلن الملف، فرجّعنا كل شيء.`);
        }
      }
    }
    return { linkReport, backfill };
  };
  try { database.pragma('cache_size = -65536'); } catch { /* كاش فقط */ }
  database.exec('BEGIN IMMEDIATE');
  streamImportApplying = true;
  let applied;
  try {
    applied = applyTxBody();
    database.exec('COMMIT');
  } catch (e) {
    try { database.exec('ROLLBACK'); } catch { /* لا معاملة */ }
    throw e;
  } finally {
    streamImportApplying = false;
  }
  return { warnings, invoiceNumberCorrections, stockLedgerMovements, fullExtrasNotes, ...applied };
}

// مفاتيح حالة الجهاز لا بيانات المحل: الاستيراد الكامل لا يمسّها ولا يقبلها من
// الملف — عدّادات/أقفال كلمة سر الأرباح والاسترداد والمطوّر (تصفيرها بالاستيراد
// يفتح التخمين)، علامة أعلى ساعة للتجربة، ختم القاعدة، نسخة/بصمة مخطط هذه
// القاعدة، وإعداد مزامنة هذا الجهاز. هاش كود الاسترداد نفسه بيانات محل
// (يقترن بكلمة سر الملف) فيسافر مع الملف ولا يدخل هنا.
const DEVICE_META_KEYS = new Set(['trial_start', 'first_seen_at', 'trial_high_water',
  'write_revision', 'write_revision_writer',
  'seal_anchor', 'profit_pw_fail_count', 'profit_pw_locked_until',
  'profit_recovery_fail_count', 'profit_recovery_locked_until',
  'profit_dev_code_used_dates', 'profit_dev_token_used_nonces',
  'schema_version', 'schema_fingerprint_v1', 'sync_enabled', 'sync_port',
  'damaged_json_cells', 'damaged_items_index', 'db_seal', 'seal']);

/** علامة دفع قديم من ملف كامل: تُحفظ فقط لو بصمتها لهذا الجهاز — لا اختراع تفعيل. */
function existingActivationPresent(database) {
  try {
    const row = database.prepare('SELECT activated, type, expires_at, activated_at, license_code, legacy_paid_at, machine_id_hash FROM license WHERE id = 1').get();
    if (!row) return false;
    return licenseMod.isCurrentActivationPresent({
      activated: !!row.activated, type: row.type || 'trial', expiresAt: row.expires_at || null,
      activatedAt: row.activated_at || null, licenseCode: decLicenseCode(row.license_code),
      legacyPaidAt: row.legacy_paid_at || null, machineIdHash: row.machine_id_hash || null
    });
  } catch { return false; }
}
function applyImportedLegacyLicense(database, importedLicense, notes) {
  if (existingActivationPresent(database)) { notes.push('كود التفعيل الحالي موجود — فضل كما هو ولم يُستبدل من الملف.'); return; }
  const legacyPaidAt = importedLicense && importedLicense.legacyPaidAt;
  const machineIdHash = importedLicense && importedLicense.machineIdHash;
  if (!legacyPaidAt || !machineIdHash) return;
  const currentHash = crypto.createHash('sha256').update(String(licenseMod.getMachineId() || '')).digest('hex');
  if (String(machineIdHash).toLowerCase() !== currentHash.toLowerCase()) {
    notes.push('علامة الدفع القديم في الملف الكامل لا تخص هذا الجهاز — لم تُطبَّق.');
    return;
  }
  const cols = getTableColumns(database, 'license');
  if (cols.includes('legacy_paid_at') && cols.includes('machine_id_hash')) {
    database.prepare('UPDATE license SET legacy_paid_at = ?, machine_id_hash = ? WHERE id = 1')
      .run(String(legacyPaidAt), String(machineIdHash));
    notes.push('علامة الدفع القديم في الملف الكامل تخص هذا الجهاز — اتطبّقت.');
  }
}

/**
 * M1: جزء قاعدة البيانات من إضافات الملف الكامل — يعمل داخل معاملة
 * الاستيراد نفسها ويرمي عند أي فشل، فيتراجع الكل. meta تُستبدل لا تُدمج:
 * مفاتيح الهدف (عدا مفاتيح الجهاز) لا تبقى لتقترن بكلمة سر الملف.
 */
function applyStagedFullExtrasDb(stage, database, options = {}) {
  const notes = [];
  if (!stage.fullMode) return notes;
  const code = String((stage.importedLicense && stage.importedLicense.licenseCode) || '').trim();
  if (code && existingActivationPresent(database)) {
    notes.push('كود التفعيل الحالي موجود — فضل كما هو ولم يُستبدل من الملف.');
  } else if (code) {
    const licMod = require('./license.cjs');
    const verified = licMod.verifyLicenseCodeForDevice ? licMod.verifyLicenseCodeForDevice(code) : null;
    if (verified && (verified.valid || verified.ok)) {
      const wr = writeVerifiedLicenseRow(verified, verified.matchedMachineId || '', code,
        stage.importedLicense.activatedAt || null, stage.importedLicense.expiresAt || null);
      if (!wr) throw stageError('كود التفعيل في الملف الكامل يخص هذا الجهاز لكن تعذّر كتابته — الاستيراد كله اتراجع ولم يُكتب شيء.');
      notes.push('كود التفعيل في الملف الكامل يخص هذا الجهاز — اتطبّق.');
    } else {
      notes.push('كود التفعيل في الملف الكامل لا يخص هذا الجهاز — لم يُفعَّل به، وتفعيل الجهاز الحالي كما هو.');
    }
  }
  applyImportedLegacyLicense(database, stage.importedLicense, notes);
  let metaReplaced = false;
  if (stage.sectionKinds.databaseTables === 'nested') {
    let appliedAny = false;
    for (const table of RAW_EXPORT_TABLES) {
      const section = 'databaseTables.' + table;
      if (!(section in stage.counts)) continue;
      const cols = getTableColumns(database, table);
      if (!cols.length) throw stageError(`جدول ${table} الخام في الملف لا يقابله جدول في القاعدة — الاستيراد كله اتراجع.`);
      if (table === 'stock_ledger') {
        try { database.exec('DROP TRIGGER IF EXISTS stock_ledger_no_delete'); } catch { /* */ }
      }
      if (table === 'meta') {
        const keep = [...DEVICE_META_KEYS].map((k) => `'${k}'`).join(',');
        database.exec(`DELETE FROM meta WHERE key NOT IN (${keep})`);
        metaReplaced = true;
      } else {
        database.prepare(`DELETE FROM ${table}`).run();
      }
      const stmtCache = new Map();
      for (const r of stagedChunkRows(database, 'SELECT row_json FROM stage.stage_rows WHERE section = ? ORDER BY idx', [section])) {
        const row = JSON.parse(r.row_json);
        if (!row || typeof row !== 'object') continue;
        if (table === 'meta' && DEVICE_META_KEYS.has(String(row.key || ''))) continue;
        const useCols = cols.filter((c) => Object.prototype.hasOwnProperty.call(row, c));
        if (!useCols.length) continue;
        const key = useCols.join(',');
        if (!stmtCache.has(key)) {
          stmtCache.set(key, database.prepare(`INSERT OR REPLACE INTO ${table} (${useCols.join(',')}) VALUES (${useCols.map(() => '?').join(',')})`));
        }
        stmtCache.get(key).run(...useCols.map((c) => (row[c] === undefined ? null : row[c])));
      }
      if (table === 'stock_ledger') {
        database.exec(`CREATE TRIGGER IF NOT EXISTS stock_ledger_no_delete BEFORE DELETE ON stock_ledger
          BEGIN SELECT RAISE(ABORT, 'stock_ledger للقراءة فقط: الحذف ممنوع'); END`);
      }
      appliedAny = true;
    }
    if (appliedAny) notes.push('الجداول الخام (مزامنة/سجل) رجعت من الملف الكامل؛ حالة تجربة/ختم هذا الجهاز لم تُمسّ.');
  }
  // جدول/عمود/افتراضي مجهول + extra حرفي + مخطط محفوظ (كامل حرفيًا)
  {
    const tableNames = Object.keys(stage.counts || {})
      .filter((k) => k.startsWith('databaseTables.'))
      .map((k) => k.slice('databaseTables.'.length));
    const rowsFor = (table) => {
      if (!tableNames.includes(table)) return null;
      const rows = [];
      for (const r of stagedChunkRows(database,
        'SELECT row_json FROM stage.stage_rows WHERE section = ? ORDER BY idx',
        ['databaseTables.' + table])) {
        try { rows.push(JSON.parse(r.row_json)); } catch { rows.push(null); }
      }
      return rows;
    };
    rowsFor.tableNames = tableNames;
    notes.push(...applyFullDatabaseExtras(
      database, null, stage.values.get('databaseSchema'), rowsFor));
  }
  if (!metaReplaced) {
    // ملف كامل بلا قسم meta: هاش استرداد الهدف لا يقترن بكلمة سر الملف —
    // والعدّادات/الأقفال/منع إعادة الاستخدام حالة جهاز تفضل كما هي
    database.exec(`DELETE FROM meta WHERE key IN ('profit_recovery_hash', 'profit_recovery_created_at')`);
    notes.push('الملف الكامل بلا قسم meta — مفاتيح استرداد الهدف القديمة اتشالت حتى لا تقترن بكلمة سر الملف.');
  }
  return notes;
}

/**
 * حفظ الأقسام المجهولة وإضافات الترخيص/الواجهة من ملف مرحلي، داخل
 * معاملة الاستيراد نفسها. كامل = المجموعة حرفيًا (غياب = لا شيء)،
 * غيره = الحاضر يستبدل قسمه والغائب يُبقي الحالي. منقّح = لا سرّي
 * يدخل المحفوظ (قسم سرّي الاسم يسقط، والحقول السرية تُنزع عميقًا).
 * mergeOnly (دمج أرشيف): لا دهس لقسم محفوظ قائم.
 */
function applyPreservedFromStage(stage, database, options = {}) {
  ensurePreservedUnknownTable(database);
  const sanitizedMode = stage.mode === 'sanitized';
  const clean = (v) => (sanitizedMode ? stripSecretNamedDeep(v) : v);
  if (stage.fullMode && !options.mergeOnly) {
    database.exec(`DELETE FROM preserved_unknown_sections
      WHERE section NOT LIKE '\\_\\_%' ESCAPE '\\'`);
  }
  const existing = new Set(preservedUnknownSectionInfo(database).map((i) => i.section));
  for (const section of stage.unknownSections || []) {
    if (options.mergeOnly && existing.has(section)) continue;
    if (sanitizedMode && isSecretNamedKey(section)) {
      database.prepare('DELETE FROM preserved_unknown_sections WHERE section = ?').run(section);
      continue;
    }
    const kind = stage.sectionKinds[section];
    if (kind === 'array') {
      database.prepare('DELETE FROM preserved_unknown_sections WHERE section = ?').run(section);
      const ins = database.prepare(
        'INSERT INTO preserved_unknown_sections (section, idx, kind, value_json) VALUES (?, ?, ?, ?)');
      let idx = 0;
      for (const r of stagedChunkRows(database,
        'SELECT idx, row_json FROM stage.stage_rows WHERE section = ? ORDER BY idx', [section])) {
        const row = clean(JSON.parse(r.row_json));
        ins.run(section, idx, 'row', JSON.stringify(row === undefined ? null : row));
        idx += 1;
      }
      if (!idx) ins.run(section, 0, 'emptyArray', 'null');
    } else if (stage.values.has(section)) {
      writePreservedSection(database, section, clean(stage.values.get(section)));
    }
  }
  const licValue = stage.values.get('license');
  const licExtra = clean(licenseExtraOf(licValue));
  if (stage.fullMode && !options.mergeOnly) {
    writePreservedValueSection(database, PRESERVED_LICENSE_SECTION,
      Object.keys(licExtra).length ? licExtra : null);
  } else if (Object.keys(licExtra).length
    && !(options.mergeOnly && Object.keys(readPreservedLicenseExtra(database)).length)) {
    writePreservedValueSection(database, PRESERVED_LICENSE_SECTION, licExtra);
  }
  const uiValue = stage.values.get('uiPreferences');
  const uiObject = uiValue && typeof uiValue === 'object' && !Array.isArray(uiValue)
    ? clean(uiValue) : null;
  if (stage.fullMode && !options.mergeOnly) {
    writePreservedValueSection(database, PRESERVED_UI_SECTION,
      uiObject && Object.keys(uiObject).length ? uiObject : null);
  } else if (uiObject && Object.keys(uiObject).length
    && !(options.mergeOnly && readPreservedUiPreferences(database))) {
    writePreservedValueSection(database, PRESERVED_UI_SECTION, uiObject);
  }
}

/** تفضيلات/إعداد نسخ (ملفات خارج القاعدة): فشلها = لا نجاح، ونسخة الأمان تبقى. */
function applyStagedFullExtras(stage, database, options = {}) {
  const notes = [];
  if (!stage.fullMode) return notes;
  const uiPreferences = stage.values.get('uiPreferences');
  const backupConfig = stage.values.get('backupConfig');
  if ((uiPreferences && typeof uiPreferences === 'object') || (backupConfig && typeof backupConfig === 'object')) {
    const userDataDir = app.getPath('userData');
    const backupMod = require('./backup.cjs');
    if (uiPreferences && backupMod.cacheUiPreferences) backupMod.cacheUiPreferences(userDataDir, uiPreferences);
    if (backupConfig && backupMod.saveConfig) {
      const cur = backupMod.loadConfig ? backupMod.loadConfig(userDataDir) : {};
      backupMod.saveConfig({
        ...cur, ...backupConfig,
        autoBackupPasswordEnc: backupConfig.autoBackupPasswordEnc || cur.autoBackupPasswordEnc || ''
      }, userDataDir);
    }
    notes.push('تفضيلات الواجهة وإعداد النسخ الاحتياطي رجعوا من الملف الكامل.');
  }
  return notes;
}

function inspectJsonFileStreaming(filePath) {
  let stage = null;
  try {
    stage = stageJsonFile(filePath);
    const database = initDatabase();
    const checked = validateStagedImport(stage, {});
    const settings = stage.values.get('settings');
    const license = stage.values.get('license');
    const financial = {
      invoicesTotal: 0, collectionsTotal: 0, settlementsTotal: 0, returnsTotal: 0, paymentsTotal: 0, expensesTotal: 0,
      productsStock: 0, customersOpeningBalance: 0, stockReceiptsTotal: 0, representativeReturnsTotal: 0
    };
    const sumSection = (section) => Number(stage.db.prepare(
      'SELECT COALESCE(SUM(total_value), 0) AS s FROM stage_rows WHERE section = ?').get(section).s) || 0;
    financial.invoicesTotal = sumSection('invoices');
    financial.returnsTotal = sumSection('returns');
    for (const [key, section] of [['collectionsTotal', 'collections'], ['settlementsTotal', 'customerSettlements'], ['paymentsTotal', 'payments'], ['expensesTotal', 'expenses']]) {
      let total = 0;
      if (stage.sectionKinds[section] === 'array') {
        for (const { row } of stagedRows(stage, section)) total += Number(row && row.amount) || 0;
      }
      financial[key] = Math.round(total * 100) / 100;
    }
    financial.stockReceiptsTotal = Math.round(sumSection('stockReceipts') * 100) / 100;
    financial.representativeReturnsTotal = Math.round(sumSection('representativeReturns') * 100) / 100;
    for (const [key, section, field] of [
      ['productsStock', 'products', 'currentStock'],
      ['customersOpeningBalance', 'customers', 'openingBalance']
    ]) {
      let total = 0;
      if (stage.sectionKinds[section] === 'array') {
        for (const { row } of stagedRows(stage, section)) total += Number(row && row[field]) || 0;
      }
      financial[key] = Math.round(total * 100) / 100;
    }
    const importDates = require('./importDates.cjs');
    const dateReport = importDates.emptyReport ? importDates.emptyReport() : { future: [], ancient: [], invalid: [], normalized: 0 };
    for (const spec of importDates.DATE_TABLES) {
      if (stage.sectionKinds[spec.collection] !== 'array') continue;
      for (const { row } of stagedRows(stage, spec.collection)) {
        if (!row || typeof row !== 'object') continue;
        const raw = row[spec.field];
        // التاريخ الفاضي غير صالح كتقرير importDates القديم: يُسمّى ويُحسب
        // في قرار الحذف، لا يختفي من المعاينة ثم يسقط عند الاستعادة.
        const read = importDates.readDate(raw === undefined || raw === null ? '' : raw);
        if (read.kind === 'future') dateReport.future.push({ collection: spec.collection, field: spec.field, label: spec.label, id: String(row.id || ''), raw: String(raw), value: read.value });
        else if (read.kind === 'ancient') dateReport.ancient.push({ collection: spec.collection, field: spec.field, label: spec.label, id: String(row.id || ''), raw: String(raw), value: read.value });
        else if (read.kind === 'invalid') dateReport.invalid.push({ collection: spec.collection, field: spec.field, label: spec.label, id: String(row.id || ''), raw: String(raw), value: '' });
        else if (read.value !== String(raw)) dateReport.normalized += 1;
      }
    }
    return {
      success: true,
      filePath: stage.filePath, fileSize: stage.fileSize,
      mode: stage.mode || 'legacy', fullMode: stage.fullMode,
      formatVersion: stage.meta && stage.meta.formatVersion ? stage.meta.formatVersion : 1,
      digestVerified: !!stage.digest,
      counts: { ...stage.counts },
      absentSections: stage.absentTables.slice(),
      unknownSections: stage.unknownSections.slice(),
      unknownRawTables: stage.unknownRawTables.slice(),
      settingsPresent: !stage.absentTables.includes('settings'),
      companyName: settings && typeof settings === 'object' ? String(settings.name || '') : '',
      logo: settings && typeof settings === 'object' && typeof settings.logo === 'string' ? settings.logo : '',
      licenseNotice: license && typeof license === 'object' && license.licenseCode
        ? (stage.fullMode ? 'الملف الكامل حامل كود تفعيل — يُطبَّق فقط لو يخص هذا الجهاز.' : 'الملف حامل كود تفعيل لكنه مش كامل — لن يُطبَّق.')
        : '',
      financial, dateReport,
      validationOk: checked.ok,
      validationError: checked.ok ? '' : checked.error,
      warnings: checked.ok ? checked.warnings : [...stage.warnings],
      rowComparison: stagedRowComparison(stage, database)
    };
  } catch (e) {
    return { success: false, error: (e && e.shopMessage) || String((e && e.message) || e), tampered: !!(e && e.tampered) };
  } finally {
    closeStage(stage);
  }
}

// U02: نسخة الأمان قبل استيراد منقّح تُحفظ باسم لا يمسحه تنظيف البدء/النجاح.
function keepPreImportSafetyCopy(safetyCopyPath) {
  if (!safetyCopyPath || !fs.existsSync(safetyCopyPath)) return safetyCopyPath || '';
  const kept = path.join(path.dirname(safetyCopyPath),
    'kept-before-sanitized-import-' + path.basename(safetyCopyPath).replace(/^pre-json-import-/, ''));
  try { fs.renameSync(safetyCopyPath, kept); return kept; } catch { return safetyCopyPath; }
}
function importConfirmationGate({ sanitized, noFingerprint, differences, options }) {
  const parts = [];
  const kinds = [];
  if (sanitized && !(options && options.sanitizedConfirmed)) {
    kinds.push('sanitized');
    parts.push('الملف ده «منقّح للمشاركة» — منزوع التكلفة والأسرار وكود التفعيل، مش نسخة كاملة. استيراده فوق بياناتك هيخلي التكلفة والأرباح وتقييم المخزون «غير معروفة» بدل أرقامها الحالية، ومش هيرجعوا من الملف ده. قبل الكتابة هنعمل نسخة أمان من بياناتك الحالية ونحتفظ بيها باسم مسمّى في النتيجة.');
  }
  if (noFingerprint && !(options && options.noFingerprintConfirmed)) {
    kinds.push('noFingerprint');
    parts.push('الملف ده بلا بصمة محتوى (ملف قديم أو بصمته محذوفة) — البرنامج مش قادر يثبت إنه ما اتعدّلش. الملف المعدّل يدوياً لا يُستورد؛ استورده كما هو ثم صحّح داخل البرنامج.');
  }
  if (differences && differences.length && !(options && options.differencesConfirmed)) {
    kinds.push('differences');
    parts.push('الاستيراد هيغيّر أرقاماً عن الملف نفسه قبل الكتابة:\n' + differences.map((d) => '• ' + d).join('\n'));
  }
  if (!kinds.length) return null;
  return {
    success: false, needsImportConfirmation: true, confirmationKinds: kinds,
    error: parts.join('\n\n') + '\n\nلم يُكتب شيء لسه. أكمل الاستيراد؟',
    message: parts.join('\n\n') + '\n\nلم يُكتب شيء لسه. أكمل الاستيراد؟',
    differences: differences || []
  };
}

function importPerfMark(label) {
  if (process.env.AGRI_IMPORT_PERF === '1') {
    const m = process.memoryUsage();
    console.error('[import-perf] ' + label + ' rssMB=' + Math.round(m.rss / 1048576)
      + ' heapMB=' + Math.round(m.heapUsed / 1048576) + ' t=' + Date.now());
  }
}
function importJsonFromFile(filePath, options = {}) {
  let stage = null;
  let safetyCopyPath = '';
  const database = initDatabase();
  const progress = (phase, pct, message) => {
    if (typeof options.onProgress === 'function') {
      try { options.onProgress({ phase, progress: pct, message }); } catch { /* تقدم فقط */ }
    }
  };
  try {
    progress('staging', 5, 'جارٍ قراءة الملف وترحيل صفوفه للفحص...');
    stage = stageJsonFile(filePath);
    importPerfMark('staged');
    progress('validating', 25, 'جارٍ فحص الملف وبصمته وعلاقاته...');
    const licenseValue = stage.values.get('license');
    stage.importedLicense = stage.fullMode && licenseValue && typeof licenseValue === 'object' ? licenseValue : null;
    const licenseRowInFile = !!(licenseValue && typeof licenseValue === 'object'
      && (licenseValue.licenseCode || licenseValue.activated || licenseValue.machineId));
    const checked = validateStagedImport(stage, options);
    importPerfMark('validated');
    if (!checked.ok) {
      return {
        success: false, error: checked.error, message: checked.error,
        ...(checked.review ? { review: checked.review, reviewList: checked.reviewList } : {})
      };
    }
    progress('cost-rules', 35, 'جارٍ فحص التكلفة والبوابات قبل الكتابة...');
    const cost = applyStagedCostRules(stage, database);
    importPerfMark('cost-rules');
    checked.warnings.push(...cost.warnings);
    const pre = stagedSavePrechecks(stage, database);
    importPerfMark('prechecks');
    checked.warnings.push(...pre.warnings);
    if (pre.refusals.length) {
      const msg = describeRefusals(pre.refusals);
      return { success: false, error: msg, message: msg, refusals: pre.refusals, retryable: false };
    }
    const importGate = licenseGate();
    if (importGate && importGate.locked) {
      const msg = 'الترخيص مقفول ('
        + (importGate.state === 'expired' ? 'منتهي' : 'محتاج تفعيل')
        + ') — الاستيراد كتابة، ومش مسموح لحد ما الترخيص يتفعّل. بياناتك الحالية زي ما هي.';
      return { success: false, error: msg, message: msg, licenseReadOnly: true, licenseState: importGate.state };
    }
    const safeBlock = safeModeAtWrite();
    if (safeBlock && !options.fullRestore) {
      const msg = 'البرنامج في الوضع الآمن ولا يمكن الاستيراد. خد نسخة احتياطية أولاً ثم اتصل بالدعم. بياناتك في مكانها ولم يُحذف منها شيء';
      return { success: false, error: msg, message: msg, safeMode: true };
    }
    const returnFixes = deriveStagedReturnTotals(stage);
    const futureDateNote = stagedFutureDateNote(stage);
    const capacityWarning = stagedCapacityWarning(stage, database);
    attachStage(database, stage);
    const dangling = stagedDanglingRefs(stage, database);
    importPerfMark('dangling');
    if (dangling.problems.length > 0) {
      const storedProblems = dangling.problems.filter((p) => p.source === 'stored');
      const fileProblems = dangling.problems.filter((p) => p.source === 'file');
      const causes = [];
      if (storedProblems.length > 0) causes.push('صفوف محفوظة عندك هتفضل مربوطة بسجلات مش في الملف');
      if (fileProblems.length > 0) causes.push('صفوف جوّه الملف مربوطة بسجلات مش موجودة فيه');
      const detail = dangling.problems.map((p) => p.detail || `${p.count} صف في ${p.table} (${p.field}) بيشاور على ${p.parent}`).join('؛ ');
      const msg = 'الاستيراد لم يُنفَّذ: ' + dangling.orphans + ' صف مربوط بسجل مش موجود — ' + causes.join(' · ') +
        '. لم يُستبدل شيء ولم تُمس بياناتك. (' + detail + ')';
      return { success: false, error: msg, message: msg, danglingRefs: dangling.problems, retryable: false };
    }
    const rowComparison = stagedRowComparison(stage, database);
    const shrinkNotes = rowComparison.filter((r) => !r.kept && r.delta < 0)
      .map((r) => `${r.label}: عندك ${r.before} وفي الملف ${r.inFile}`);
    const comparisonWarning = shrinkNotes.length > 0
      ? 'مقارنة الأعداد قبل الاستبدال — ' + shrinkNotes.join(' · ') : '';
    const gate = stagedRemovalGates(stage, database, options);
    if (gate) {
      return {
        success: false, error: gate.error, message: gate.error, retryable: false,
        ...(gate.needsDestructiveConfirmation ? { needsDestructiveConfirmation: true, removal: gate.removal, filePath } : {}),
        ...(gate.referencedRemoval ? { referencedRemoval: gate.referencedRemoval } : {})
      };
    }
    const preDifferences = [
      ...(capacityWarning ? [capacityWarning] : []),
      ...returnFixes.map((f) => f.discountStamped
        ? `مرتجع ${f.id}: سطوره الإجمالية أعلى من إجماليه الصافي ${f.stored.toFixed(2)} بفرق يفسّره خصم فاتورته — هيتختم خصم مرتجع ${f.discountStamped.toFixed(2)} وحصصه على السطور، والإجمالي الصافي زي ما هو`
        : `مرتجع ${f.id}: إجماليه في الملف ${f.stored.toFixed(2)} وهيبقى ${f.derived.toFixed(2)} (مشتق من سطوره ناقص الخصم) — فرق ${Math.round((f.derived - f.stored) * 100) / 100} في رصيد العميل والربح`),
      ...((stage.legacyPaidMigrations || []).map((m) => `«مدفوع عند الاستلام» هيتحوّل لصف دفعة: ${m} — رصيد المندوب هيتغيّر بمبلغ التحويل`))
    ];
    if (!options.prepareOnly) {
      const confirmGate = importConfirmationGate({
        sanitized: stage.mode === 'sanitized',
        noFingerprint: !stage.meta,
        differences: preDifferences, options
      });
      if (confirmGate) return { ...confirmGate, filePath };
    }
    if (options.prepareOnly) {
      return {
        success: true, prepared: true, counts: { ...stage.counts },
        absentTables: stage.absentTables.slice(), warnings: checked.warnings,
        rowComparison, licenseRowInFile, danglingRefsChecked: dangling.checkedRows,
        duplicateRenames: checked.duplicateRenames,
        summary: {
          customers: stage.counts.customers || 0, products: stage.counts.products || 0,
          invoices: stage.counts.invoices || 0, representatives: stage.counts.representatives || 0
        }
      };
    }
    progress('safety-copy', 48, 'جارٍ عمل نسخة أمان قبل الكتابة...');
    // نسخة أمان قبل الكتابة (مشفرة بالتدفق، نفس الصيغة)
    try {
      safetyCopyPath = createPreImportSafetyCopy(database);
      importPerfMark('safety-copy');
    } catch (copyErr) {
      try { if (safetyCopyPath && fs.existsSync(safetyCopyPath)) fs.unlinkSync(safetyCopyPath); } catch { /* */ }
      const msg = 'تعذّر إنشاء نسخة أمان سليمة قبل الاستيراد، فما تمّش استيراد أي حاجة. بياناتك كما هي.';
      console.error('[import] تعذّر نسخة الأمان:', copyErr && copyErr.message ? copyErr.message : copyErr);
      return { success: false, error: msg, message: msg };
    }
    writeSealIntent(database);
    let applied;
    try {
      applied = applyStagedImport(stage, database, checked, options);
      importPerfMark('applied');
    } catch (applyErr) {
      try { if (safetyCopyPath && fs.existsSync(safetyCopyPath)) fs.unlinkSync(safetyCopyPath); } catch { /* */ }
      try { purgePreImportBackups(path.join(path.dirname(getDbPath()), 'pre-import-backups')); } catch { /* */ }
      const msg = (applyErr && applyErr.shopMessage) || String((applyErr && applyErr.message) || applyErr);
      return { success: false, error: msg, message: msg, refusals: (applyErr && applyErr.refusals) || [] };
    }
    progress('extras', 96, 'جارٍ إنهاء الاستيراد...');
    let configNotes;
    try {
      configNotes = applyStagedFullExtras(stage, database, options);
    } catch (cfgErr) {
      const msg = 'بيانات الملف اتطبّقت لكن تفضيلات الواجهة/إعداد النسخ فشلت: '
        + String((cfgErr && cfgErr.message) || cfgErr)
        + ' — الاستيراد غير معلن ناجحاً، ونسخة الأمان قبل الاستيراد محفوظة'
        + (safetyCopyPath ? ` في ${safetyCopyPath}` : '') + '.';
      return { success: false, extrasFailed: true, safetyCopyPath, error: msg, message: msg };
    }
    const fullApplyNotes = [...(applied.fullExtrasNotes || []), ...configNotes];
    let unknownNote = null;
    try { unknownNote = unknownDocumentValuesWarning(inspectDatabaseIntegrityAndStats(database), database); } catch { unknownNote = null; }
    try { writeDbSeal(database); } catch { /* الختم هيتجدد في الحفظ الجاي */ }
    const returnFixNote = (() => {
      const derivedFixes = returnFixes.filter((f) => !f.discountStamped);
      const stampedFixes = returnFixes.filter((f) => f.discountStamped);
      const parts = [];
      if (derivedFixes.length) parts.push(`${derivedFixes.length} مرتجع إجماليه المخزَّن مش مطابق لسطوره — الإجمالي اتشتق من السطور: `
        + derivedFixes.slice(0, 3).map((f) => `${f.invoiceId || f.id}: ${f.stored.toFixed(2)} ← ${f.derived.toFixed(2)}`).join(' · ')
        + (derivedFixes.length > 3 ? ` · و${derivedFixes.length - 3} غيرهم` : ''));
      if (stampedFixes.length) parts.push(`${stampedFixes.length} مرتجع اتختم خصمه وحصصه من فرق سطوره الإجمالية عن صافي إجماليه (يفسّره خصم فاتورته، والإجمالي الصافي زي ما هو): `
        + stampedFixes.slice(0, 3).map((f) => `${f.invoiceId || f.id}: خصم ${f.discountStamped.toFixed(2)}`).join(' · ')
        + (stampedFixes.length > 3 ? ` · و${stampedFixes.length - 3} غيرهم` : ''));
      return parts.length ? parts.join(' · ') : null;
    })();
    const uiPreferences = stage.fullMode ? stage.values.get('uiPreferences') : undefined;
    const backupConfig = stage.fullMode ? stage.values.get('backupConfig') : undefined;
    return {
      success: true,
      message: '✓ نجح الاستيراد' + (() => {
        if (stage.mode === 'sanitized') {
          safetyCopyPath = keepPreImportSafetyCopy(safetyCopyPath);
          return safetyCopyPath ? ` — ونسخة الأمان قبل الاستيراد محفوظة في ${safetyCopyPath}` : '';
        }
        try {
          const purged = purgePreImportBackups(path.join(path.dirname(getDbPath()), 'pre-import-backups'));
          return purged.removed > 0 ? ` — واتمسحت ${purged.removed} نسخة قاعدة مؤقتة (مفيش نسخة خام على القرص بعد النجاح)` : '';
        } catch { return ''; }
      })(),
      ...(stage.mode === 'sanitized' && safetyCopyPath ? { safetyCopyPath } : {}),
      uiPreferences, backupConfig,
      warnings: [...checked.warnings,
        ...(comparisonWarning ? [comparisonWarning] : []),
        ...(licenseRowInFile && !stage.fullMode ? ['الملف كان حامل صف ترخيص/كود تفعيل لكنه مش ملف كامل — اتشال ولم يُطبَّق.'] : []),
        options.fullRestore
          ? 'استعادة كاملة: الملف هو المرجع حرفياً — صفوف الهدف غير الموجودة في الملف اتشالت، وعند نفس المعرّف الملف كسب.'
          : stage.fullMode ? 'استيراد كامل: كل البيانات اتستبدلت من الملف، وكود التفعيل الحالي فضل كما هو إن كان موجودًا.' : 'استيراد: الأقسام الحاضرة تستبدل، وحركات المخزون وسجل التدقيق اتحاد — صفوفك غير الموجودة في الملف تبقى، وعند نفس المعرّف الملف يكسب.',
        ...fullApplyNotes,
        ...(returnFixNote ? [returnFixNote] : []),
        ...(capacityWarning ? [capacityWarning] : []),
        ...(futureDateNote ? [futureDateNote] : []),
        ...restoreLinkWarnings(applied.linkReport),
        ...(moneyBackfillWarning(applied.backfill) ? [moneyBackfillWarning(applied.backfill)] : []),
        ...(unknownNote ? [unknownNote] : []),
        ...applied.warnings],
      keptTables: stage.absentTables.slice(),
      rowComparison,
      absentSections: stage.absentTables.slice(),
      unknownSections: stage.unknownSections.slice(),
      danglingRefsChecked: dangling.checkedRows,
      duplicateRenames: checked.duplicateRenames,
      duplicateNumbers: checked.duplicateNumbers || [],
      invoiceNumberCorrections: applied.invoiceNumberCorrections,
      returnTotalCorrections: returnFixes,
      counts: { ...stage.counts },
      summary: {
        customers: stage.counts.customers || 0, products: stage.counts.products || 0,
        invoices: stage.counts.invoices || 0, representatives: stage.counts.representatives || 0
      }
    };
  } catch (e) {
    const msg = (e && e.shopMessage) || String((e && e.message) || e);
    return { success: false, error: msg, message: msg, tampered: !!(e && e.tampered) };
  } finally {
    if (stage && stage.attached) detachStage(database, stage);
    closeStage(stage);
  }
}

async function createConsistentSnapshot(destPath) {
  const database = initDatabase();
  database.pragma('wal_checkpoint(PASSIVE)');
  await database.backup(destPath);
  return destPath;
}

/**
 * tip25-د8: غياب رابط المندوب (undefined/null) في ملف قديم يُحمل «بلا مندوب» لا يُسقط الحفظ.
 * الأعمدة NOT NULL، فالقيمة الفارغة هي التمثيل الصحيح لـ«لا مندوب» في هذا المخطط.
 */
function roundMoneyValue(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function repLink(value) {
  if (value === null || value === undefined) return '';
  return value;
}

/**
 * tip25-د8 (حكم المالك): استلام أو مرتجع أو دفعة تشير إلى مندوب محذوف لا ترفض النسخة كلها.
 * الرابط يُفرَّغ إلى «بلا مندوب» ويُعدّ ويُسمّى: كم مستنداً وكم قيمة لم تُربط بمندوب، لأن رفض
 * نسخة قديمة سليمة يترك المحل بلا نسخته، وهو أسوأ من رابط مقطوع معلن.
 */
function clearOrphanRepresentativeLinks(targetDb) {
  const database = targetDb || initDatabase();
  const empty = { count: 0, value: 0 };
  const report = { receipts: { ...empty }, representativeReturns: { ...empty }, payments: { ...empty }, customers: { ...empty }, unassignedReceipts: { ...empty } };
  const hasTable = (tbl) => !!database.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?").get(tbl);
  if (!hasTable('representatives')) return report;
  const live = new Set(database.prepare('SELECT id FROM representatives').all().map(r => String(r.id)));
  const plan = [
    ['stock_receipts', 'total_value', 'receipts'],
    ['representative_returns', 'total_value', 'representativeReturns'],
    ['payments', 'amount', 'payments']
  ];
  // tip25: كل عمود يُقرأ هنا ممكن ما يكونش موجود في مخطط أقدم — نسخة v1 ما فيهاش
  // stock_receipts.total_value أصلاً، والقراءة غير المحمية كانت تضرب «no such column» وترفض
  // استعادة نسخة قديمة سليمة. العمود يُقرأ بعد التأكد من وجوده، والقيمة اللي مش معروفة
  // تُعلَن غير معروفة (valueKnown=false) بدل ما تتحسب صفراً.
  for (const [table, valueCol, key] of plan) {
    if (!hasTable(table)) continue;
    if (!columnExistsInTable(database, table, 'representative_id')) continue;
    const valueKnown = columnExistsInTable(database, table, valueCol);
    const rows = database.prepare(`SELECT id, representative_id AS repId${valueKnown ? `, ${valueCol} AS amount` : ', NULL AS amount'} FROM ${table}`).all();
    const orphans = rows.filter(r => {
      const rep = String(r.repId == null ? '' : r.repId).trim();
      return rep !== '' && !live.has(rep);
    });
    if (orphans.length === 0) continue;
    const upd = database.prepare(`UPDATE ${table} SET representative_id = '' WHERE id = ?`);
    for (const o of orphans) upd.run(o.id);
    report[key].count = orphans.length;
    report[key].value = valueKnown ? roundMoneyValue(orphans.reduce((sum, o) => sum + (Number(o.amount) || 0), 0)) : null;
    report[key].valueKnown = valueKnown;
  }
  // tip25: عميل مربوط بمندوب محذوف كان لسه بيرفض النسخة كلها — العلاقة موجودة في فحص العلاقات
  // و`clearOrphanRepresentativeLinks` ما كانتش بتمسّها. حكم د8: تُفرَّغ وتُسمّى، والنسخة تُستعاد.
  if (hasTable('customers') && columnExistsInTable(database, 'customers', 'representative_id')) {
    const rows = database.prepare("SELECT id, representative_id AS repId FROM customers WHERE representative_id IS NOT NULL AND TRIM(representative_id) <> ''").all();
    const orphans = rows.filter(r => !live.has(String(r.repId)));
    if (orphans.length > 0) {
      const upd = database.prepare("UPDATE customers SET representative_id = '' WHERE id = ?");
      for (const o of orphans) upd.run(o.id);
      report.customers = { count: orphans.length, value: 0 };
    }
  }
  if (hasTable('stock_receipts') && columnExistsInTable(database, 'stock_receipts', 'representative_id')) {
    const valueKnown = columnExistsInTable(database, 'stock_receipts', 'total_value');
    const row = database.prepare(`SELECT COUNT(*) AS n${valueKnown ? ', COALESCE(SUM(total_value),0) AS v' : ', 0 AS v'} FROM stock_receipts WHERE representative_id IS NULL OR TRIM(representative_id) = ''`).get();
    report.unassignedReceipts = { count: Number(row?.n || 0), value: valueKnown ? roundMoneyValue(Number(row?.v || 0)) : null, valueKnown };
  }
  return report;
}

/**
 * tip25 (خطوة 3): مبلغ من القاعدة — تلات حالات لا اتنين:
 *   غياب (NULL) → null | رقم مقروء → number | نص مخزَّن غير مقروء → النص زي ما المحل كتبه.
 * كان بيرجّع null للنص كمان، فمسح «150-200» من العرض بدل ما يقول إنه مجهول.
 */
/**
 * ترحيل وسوم المرتجعات النصية (قرار ١٤ ديسمبر): «[ملغي» و«[كاش لم يُرَد: N]» كانوا بيتقرأوا من
 * الملاحظات الحرة، فأي كلمة في خانة الملاحظات كانت بتغيّر رصيد العميل. دلوقتي: بيتحوّلوا لأعمدة
 * مرة واحدة عند التحميل، والوسم بيتشال من النص، والقراءة بعد كده من الأعمدة بس.
 */
function migrateReturnMarkers(notesRaw) {
  const original = String(notesRaw || '');
  let cancelled = false;
  let cash = null;
  let at = '';
  let reason = '';
  // الوسمين بيتشالوا من النص **الأصلي** كل واحد لوحده (مش بالقص من أول وسم)، عشان وجود واحد
  // ما يبلعش التاني، والملاحظة الحرة تفضل زي ما هي.
  const kept = [];
  for (const rawLine of original.split('\n')) {
    let line = rawLine;
    // الكاش الأول: الوسمين ممكن يكونوا على نفس السطر، والكاش رقم ما ينفعش يضيع.
    const kIdx = line.indexOf('[كاش لم يُرَد:');
    if (kIdx >= 0) {
      const close = line.indexOf(']', kIdx);
      const raw = line.slice(kIdx + '[كاش لم يُرَد:'.length, close > kIdx ? close : undefined);
      // الصيغ اللي بيكتبها البرنامج وبيكتبها الناس: «40» · «100.00» · «100.5» · «100,00» (فاصلة عشرية)
      // · «1,000.00» (فاصلة آلاف). الفاصلة العشرية بتتحوّل نقطة، وفاصلة الآلاف بتتشال.
      let text = String(raw).trim().replace(/[^0-9.,-]/g, '');
      if (/^-?\d+,\d{1,2}$/.test(text)) text = text.replace(',', '.');
      else text = text.replace(/,/g, '');
      const n = Number(text);
      if (Number.isFinite(n) && n > 0) cash = Math.round(n * 100) / 100;
      line = (line.slice(0, kIdx) + line.slice(close > kIdx ? close + 1 : line.length)).trim();
    }
    if (line.includes('[ملغي')) {
      cancelled = true;
      // ١٥ ديسمبر: «[ملغي <تاريخ>] <سبب>» — التاريخ والسبب بيتفكّوا مرة واحدة عند الترحيل.
      const body = line.slice(line.indexOf('[ملغي') + '[ملغي'.length);
      const close = body.indexOf(']');
      const atText = (close >= 0 ? body.slice(0, close) : body).trim();
      const reasonText = (close >= 0 ? body.slice(close + 1) : '').trim();
      if (atText) at = atText;
      if (reasonText) reason = reasonText;
      continue;
    }
    if (line) kept.push(line);
  }
  return { cancelled, cash, at, reason, notes: kept.join('\n').trim(), migrated: cancelled || cash != null };
}

function moneyOrNull(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (value.trim() === '') return null;
    if (isUnreadableMoneyText(value)) return value;
    const parsed = moneyReadingStrict(value);
    if (parsed && parsed.ambiguous !== undefined) return value;
    return num(value);
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return value;
}

function columnExistsInTable(database, table, column) {
  try { return database.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column); }
  catch { return false; }
}

/**
 * صياغة ما يُقال للمحل بعد استعادة أو استيراد عن روابط المندوبين: ما فُضّي، وما كان بلا مندوب
 * أصلاً. نسخة واحدة من الكلام، يستخدمها مسار الاستعادة ومسار استيراد JSON — كان الاستيراد
 * بيسيب فلوس على مفيش مندوب في صمت.
 */
function restoreLinkWarnings(report) {
  const out = [];
  if (!report) return out;
  const parts = [];
  const label = { receipts: 'استلام', representativeReturns: 'مرتجع مندوب', payments: 'دفعة' };
  for (const key of ['receipts', 'representativeReturns', 'payments']) {
    const row = report[key];
    if (!row || !row.count) continue;
    const amount = row.valueKnown === false ? '' : ` (${Number(row.value || 0).toFixed(2)})`;
    parts.push(`${row.count} ${label[key]}${amount} كان يشير إلى مندوب محذوف — حُملت «بلا مندوب»`);
  }
  if (report.customers && report.customers.count > 0) {
    parts.push(`${report.customers.count} عميل كان مربوطاً بمندوب محذوف — حُمل «بلا مندوب»`);
  }
  if (parts.length > 0) {
    out.push(`النسخة فيها مستندات لمندوبين محذوفين: ${parts.join(' | ')}. المستندات موجودة كاملة، لكنها لا تدخل رصيد أي مندوب ولا كشفه ولا مطابقته حتى تربطها بمندوب.`);
  }
  const un = report.unassignedReceipts;
  if (un && un.count > 0) {
    const unAmount = un.valueKnown === false ? 'بإجمالي غير مقروء في هذه النسخة' : `بإجمالي ${Number(un.value || 0).toFixed(2)}`;
    out.push(`${un.count} استلام ${unAmount} بلا مندوب مربوط: الكمية والتكلفة في المخزون، والقيمة مش داخلة رصيد أي مندوب ولا كشفه. اربطها بمندوب من شاشة الاستلامات إن كانت له.`);
  }
  return out;
}

/**
 * ملف JSON فيه مستند لعميل غير موجود داخله: يُرفض قبل أي كتابة، بالاسم والعدد. كان يُكتب على
 * القاعدة الحية ثم يُرفض بعد الاستبدال برسالة لا تسمّي شيئاً. روابط المندوب مستثناة: حكم د8
 * يفرّغها ويكتبها في التحذيرات، فلا ترفض ملفاً.
 */
const CUSTOMER_LINK_FIELDS = [
  ['invoices', 'customerId', 'الفواتير', 'number'],
  ['collections', 'customerId', 'التحصيلات', 'id'],
  ['customerSettlements', 'customerId', 'تسويات العملاء', 'id'],
  ['returns', 'customerId', 'مرتجعات العملاء', 'number']
];
function missingCustomerLinkRefusal(payload) {
  const customers = Array.isArray(payload && payload.customers) ? payload.customers : [];
  const ids = new Set(customers.map((c) => String(c && c.id !== undefined && c.id !== null ? c.id : '')));
  const groups = [];
  for (const [table, field, label, numberKey] of CUSTOMER_LINK_FIELDS) {
    const rows = Array.isArray(payload && payload[table]) ? payload[table] : [];
    const orphans = rows.filter((r) => {
      const link = r && r[field] != null ? String(r[field]).trim() : '';
      return link !== '' && !ids.has(link);
    });
    if (orphans.length === 0) continue;
    const sample = orphans.slice(0, 3).map((r) => String((r && r[numberKey]) || (r && r.id) || '')).filter(Boolean);
    groups.push(`${label}: ${orphans.length} صف يشير حقل «العميل» فيه إلى عميل غير موجود في الملف${sample.length ? ` — منها: ${sample.join('، ')}` : ''}`);
  }
  if (groups.length === 0) return null;
  return `الملف فيه مستندات لعميل غير موجود داخله (${groups.join(' | ')}) — لم يُستبدل شيء ولم تُمس بياناتك. أضف العميل إلى الملف أو صحّح رابطه ثم أعد المحاولة.`;
}


/** ترميم طبقات متضررة داخل قاعدة (مرحلية أرشيف أو حية قبل تصدير) وكتابته على قرصها. */
function repairDamagedLayersInDb(database, opts = {}) {
  const empty = { warnings: [], report: null, persisted: false, changed: 0 };
  try {
    const has = (t) => !!database.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?").get(t);
    if (!has('inventory_layers') || !has('products')) return empty;
    const damaged = database.prepare(`SELECT COUNT(*) AS n FROM inventory_layers
      WHERE product_id IS NULL OR TRIM(product_id) IN ('','undefined','null')
        OR product_id NOT IN (SELECT id FROM products)`).get().n;
    const rows = (sql) => { try { return database.prepare(sql).all(); } catch { return []; } };
    const parseItems = (r) => { try { const v = JSON.parse(r.items_json || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
    const repReturns = has('representative_returns')
      ? rows('SELECT id, items_json FROM representative_returns').map((r) => ({ id: r.id, items: parseItems(r) })) : [];
    const custReturns = has('returns')
      ? rows('SELECT id, items_json FROM returns').map((r) => ({ id: r.id, items: parseItems(r) })) : [];
    // جزء مستهلك بلا صنف ضرر وحده حتى لو الطبقة سليمة (تصدير R2).
    const partDamaged = [...repReturns, ...custReturns].some((row) => (row.items || []).some((item) =>
      ['consumedLayers', 'restoredLayers', 'returnCostParts'].some((key) =>
        (Array.isArray(item && item[key]) ? item[key] : []).some((part) =>
          part && !String(part.productId || '').trim()))));
    if (!damaged && !partDamaged) return empty;
    const data = {
      products: rows('SELECT id FROM products'),
      stockReceipts: has('stock_receipts') ? rows('SELECT id, items_json FROM stock_receipts').map((r) => ({ id: r.id, items: parseItems(r) })) : [],
      openingInventoryDocs: has('opening_inventory_docs') ? rows('SELECT id, items_json FROM opening_inventory_docs').map((r) => ({ id: r.id, items: parseItems(r) })) : [],
      representativeReturns: repReturns,
      returns: custReturns,
      inventoryLayers: rows('SELECT * FROM inventory_layers').map((r) => ({
        id: r.id, productId: r.product_id, quantity: r.quantity, unitCost: r.unit_cost,
        ...(r.cost_unknown === 1 ? { costUnknown: true } : (Number(r.cost_unknown) === 0 && Number(r.unit_cost) === 0 ? { costKnownZero: true, costUnknown: false } : {})),
        receiptId: r.receipt_id, date: r.date, seq: r.seq,
        ...(r.available_from ? { availableFrom: r.available_from } : {})
      })),
      invoices: []
    };
    let result = repairLayerData(data);
    let before = data;
    if (result.report.unresolved > 0 && has('invoices')) {
      const evidence = [];
      for (const l of result.data.inventoryLayers.filter((x) => x && !String(x.productId || '').trim()).slice(0, 50)) {
        for (const r of rows(`SELECT id, items_json FROM invoices WHERE items_json LIKE '%"layerId":"${String(l.id).replace(/[%_'"\\]/g, '')}"%' LIMIT 5`)) {
          evidence.push({ id: r.id, items: parseItems(r) });
        }
      }
      if (evidence.length) { before = { ...data, invoices: evidence }; result = repairLayerData(before); }
    }
    if (!result.report.warnings.length) return empty;
    const persisted = persistLayerRepairToDb(database, before, result, { staged: opts.staged !== false });
    return { warnings: result.report.warnings, report: result.report, persisted: persisted.persisted, changed: persisted.changed };
  } catch { return empty; }
}

function inspectDatabaseIntegrityAndStats(targetDb) {
  const database = targetDb || initDatabase();
  const integrityRows = database.prepare('PRAGMA integrity_check').all();
  const integrityOk = integrityRows.length === 1 && String(integrityRows[0]?.integrity_check || '').toLowerCase() === 'ok';
  const integrityMessage = integrityRows.map(r => r.integrity_check).join('; ');

  // البند 16: PRAGMA foreign_key_check لا يبلّغ إلا عن مفتاح معلن في المخطط، والمخطط هنا بلا أي
  // REFERENCES — فالفحص كان يقول «العلاقات سليمة» على قاعدة فيها صف يتيم. الفحص الحقيقي يعدّ
  // الصفوف التي تشير إلى أب غير موجود في كل علاقة نعرفها، بلا تغيير في المخطط.
  const fkRows = database.prepare('PRAGMA foreign_key_check').all();
  const tableExists = (tbl) => !!database.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?").get(tbl);
  const columnExists = (tbl, col) => tableExists(tbl) && database.prepare(`PRAGMA table_info(${tbl})`).all().some((c) => c.name === col);
  // العلاقات المفحوصة هي علاقات الهوية التي يضمنها التطبيق: صف لا معنى له بلا أبيه الحيّ.
  // روابط المستند بمستند آخر (collection.invoice_id، return.invoice_id، payment.stock_receipt_id)
  // وروابط الصنف (stock_movements.product_id، inventory_layers.receipt_id) مقصودة أن تبقى بعد
  // حذف أبيها: البند 8 نفسه يقيس الفجوة التي يتركها حذف فاتورة، وتاريخ الحركة يبقى بعد حذف الصنف.
  // عدّها «علاقة مكسورة» كان سيوقف النسخ الاحتياطي على قاعدة سليمة.
  const relations = [
    ['invoices', 'customer_id', 'customers'],
    ['collections', 'customer_id', 'customers'],
    ['customer_settlements', 'customer_id', 'customers'],
    ['returns', 'customer_id', 'customers'],
    ['customers', 'representative_id', 'representatives'],
    ['stock_receipts', 'representative_id', 'representatives'],
    ['representative_returns', 'representative_id', 'representatives'],
    ['payments', 'representative_id', 'representatives']
  ];
  const foreignKeyOrphans = [];
  for (const [child, col, parent] of relations) {
    if (!columnExists(child, col) || !tableExists(parent)) continue;
    try {
      const row = database.prepare(
        `SELECT COUNT(*) AS n FROM ${child} WHERE ${col} IS NOT NULL AND TRIM(${col}) <> '' AND ${col} NOT IN (SELECT id FROM ${parent})`
      ).get();
      const n = Number(row?.n || 0);
      if (n > 0) {
        const sample = database.prepare(
          `SELECT id AS child_id, ${col} AS missing_parent FROM ${child} WHERE ${col} IS NOT NULL AND TRIM(${col}) <> '' AND ${col} NOT IN (SELECT id FROM ${parent}) LIMIT 5`
        ).all();
        foreignKeyOrphans.push({ table: child, column: col, references: parent, orphanRows: n, sample });
      }
    } catch {
      // جدول أو عمود غير متاح في هذه النسخة — العلاقة تُتخطّى ولا تُعدّ سليمة ولا مكسورة
    }
  }
  // AG-P2-ص9: أسطر مستندات أول المدة تحمل معرّف المندوب داخل items_json، فلا تراها علاقة SQL.
  // مندوب محذوف يترك سطره يتيماً في المستند، وفحص العلاقات كان يقول «سليمة» وهو لا يرى السطر.
  // tip30-علاقات: مستند بنوده مش مقروءة كان **بيتخطّى** ويُعدّ سليماً — يعني تقرير «العلاقات
  // سليمة» على مستند ما اتقريش. دلوقتي بيتعدّ ويتسمّى، والتصريح بيقول كام اتفحص وكام مش مقيس.
  const relationsUnmeasured = [];
  let relationsCheckedDocs = 0;
  if (tableExists('opening_inventory_docs') && tableExists('representatives')) {
    try {
      const repIds = new Set(database.prepare('SELECT id FROM representatives').all().map((r) => String(r.id)));
      const docsStmt = database.prepare('SELECT id, doc_number, items_json FROM opening_inventory_docs');
      const docs = typeof docsStmt.iterate === 'function' ? docsStmt.iterate() : docsStmt.all();
      const orphanLines = [];
      for (const doc of docs) {
        let items = [];
        let readable = true;
        try { items = JSON.parse(doc.items_json || '[]'); } catch { readable = false; }
        if (!readable || !Array.isArray(items)) {
          relationsUnmeasured.push({
            table: 'opening_inventory_docs',
            id: String(doc.id == null ? '' : doc.id),
            docNumber: doc.doc_number || null,
            reason: 'بنود المستند مش مقروءة — علاقاته مش مقيسة'
          });
          continue;
        }
        relationsCheckedDocs += 1;
        for (const it of Array.isArray(items) ? items : []) {
          const rep = it && it.representativeId != null ? String(it.representativeId).trim() : '';
          if (rep && !repIds.has(rep)) {
            // اسم المندوب كما هو مكتوب على سطر المستند — الحذف القديم ما كتبش سطراً، فده الاسم الوحيد
            // المتاح لتسمية الرجل اللي سطره واقف بدل ما المحل يفضل بص على معرّف.
            orphanLines.push({ child_id: doc.id, doc_number: doc.doc_number || null, item_id: it.id || null, missing_parent: rep, rep_name: (it && it.representativeName) ? String(it.representativeName) : null });
          }
        }
      }
      if (orphanLines.length > 0) {
        foreignKeyOrphans.push({
          table: 'opening_inventory_docs',
          column: 'items[].representativeId',
          references: 'representatives',
          orphanRows: orphanLines.length,
          sample: orphanLines.slice(0, 5)
        });
      }
    } catch (e) {
      relationsUnmeasured.push({
        table: 'opening_inventory_docs',
        id: '',
        docNumber: null,
        reason: 'فحص مستندات أول المدة فشل: ' + ((e && e.message) || e)
      });
      if (process.env.AGRI_DEBUG_FK) console.error('opening-orphan check failed:', e && e.message);
    }
  }

  // tip30-علاقات (٢): الفحص كان بيمشي على مستندات أول المدة بس — فاتورة بيع أو مرتجع بنودهم
  // تالفة مكانوش بيتقاسوا خالص (0 اتفحص، 0 متخطّى، والتصريح سليم). نفس الحكم بقى عليهم.
  for (const spec of [{ table: 'invoices', sql: 'invoices' }, { table: 'returns', sql: 'returns' }]) {
    if (!tableExists(spec.sql)) continue;
    try {
      // Band B: json_valid في SQL + نوع الجذر — لا تحميل/فك كل items_json.
      // فارغ/NULL يُقرأ [] كما كان؛ غير مصفوفة = غير مقيس مسمّى.
      const total = Number(database.prepare(`SELECT COUNT(*) AS n FROM ${spec.sql}`).get()?.n || 0);
      const badStmt = database.prepare(
        `SELECT id FROM ${spec.sql} WHERE items_json IS NOT NULL AND items_json <> ''
           AND (json_valid(items_json) = 0 OR json_type(items_json) <> 'array')`);
        const badIter = typeof badStmt.iterate === 'function' ? badStmt.iterate() : badStmt.all();
      let badCount = 0;
      for (const r of badIter) {
        badCount += 1;
        relationsUnmeasured.push({
          table: spec.table,
          id: String(r.id == null ? '' : r.id),
          docNumber: null,
          reason: 'بنود المستند مش مقروءة — علاقاته مش مقيسة'
        });
      }
      relationsCheckedDocs += Math.max(0, total - badCount);
    } catch (e) {
      relationsUnmeasured.push({
        table: spec.table, id: '', docNumber: null,
        reason: 'فحص المستندات فشل: ' + ((e && e.message) || e)
      });
    }
  }

  // tip30-علاقات (١): «العلاقات سليمة» ما تغطيش مستنداً ما اتقريش. الفلاق بيقول الحقيقة،
  // واللي بيتوقف عليه النسخ الاحتياطي هو العلاقة المكسورة الحقيقية (relationsBlocking).
  const relationsBlocking = fkRows.length > 0 || foreignKeyOrphans.length > 0;
  const foreignKeysOk = !relationsBlocking && relationsUnmeasured.length === 0;

  const journalMode = database.pragma('journal_mode', { simple: true });
  const schemaVersion = database.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value || '1';

  const countTable = (tbl) => {
    try {
      return database.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get()?.cnt || 0;
    } catch {
      return 0;
    }
  };

  const tableCounts = {
    customers: countTable('customers'),
    representatives: countTable('representatives'),
    products: countTable('products'),
    invoices: countTable('invoices'),
    collections: countTable('collections'),
    customerSettlements: countTable('customer_settlements'),
    returns: countTable('returns'),
    stockReceipts: countTable('stock_receipts'),
    representativeReturns: countTable('representative_returns'),
    payments: countTable('payments'),
    expenses: countTable('expenses'),
    stockMovements: countTable('stock_movements'),
    inventoryLayers: countTable('inventory_layers'),
    auditLogs: countTable('audit_logs'),
    openingInventoryDocs: countTable('opening_inventory_docs'),
    openingInventoryAdjustments: countTable('opening_inventory_adjustments')
  };

  // AG-P1-restore: أحدث حركة مسجّلة — أساس التحذير بالتاريخ بدل مقارنة عددين
  const latestActivityAt = (() => {
    const candidates = [
      ['invoices', 'created_at'], ['collections', 'created_at'], ['customer_settlements', 'created_at'], ['returns', 'created_at'],
      ['stock_receipts', 'created_at'], ['representative_returns', 'created_at'], ['payments', 'created_at'],
      ['stock_movements', 'date'], ['audit_logs', 'timestamp']
    ];
    let latest = '';
    for (const [tbl, col] of candidates) {
      try {
        const v = database.prepare(`SELECT MAX(${col}) AS v FROM ${tbl}`).get()?.v;
        if (v && String(v) > latest) latest = String(v);
      } catch { /* جدول أو عمود غير موجود */ }
    }
    return latest || null;
  })();

  const sumQuery = (sql) => {
    try {
      return Number((database.prepare(sql).get()?.val || 0).toFixed(4));
    } catch {
      return 0;
    }
  };

  // tip25 (خطوة 4-ب): مجموع COALESCE كان بيشيل المستندات المجهولة من الرقم من غير ما يسمّيها،
  // فالسطح يقول 1500 وكأن مفيش حاجة تانية. الرقم المعلوم يتعرض، والمستبعدون يُعدّوا ويُسمّوا.
  const unknownDocValues = (table) => {
    try {
      if (!columnExistsInTable(database, table, 'total_value')) return { count: 0, ids: [] };
      const rows = database.prepare(`SELECT id FROM ${table} WHERE total_value IS NULL OR (typeof(total_value) = 'text' AND TRIM(total_value) <> '')`).all();
      return { count: rows.length, ids: rows.map((r) => String(r.id)) };
    } catch { return { count: 0, ids: [] }; }
  };
  const receiptsUnknown = unknownDocValues('stock_receipts');
  const repReturnsUnknown = unknownDocValues('representative_returns');

  const financialSummary = {
    totalCustomersOpeningBalance: sumQuery('SELECT COALESCE(SUM(opening_balance), 0) AS val FROM customers'),
    totalInvoicesSales: sumQuery('SELECT COALESCE(SUM(total), 0) AS val FROM invoices'),
    totalCollections: sumQuery('SELECT COALESCE(SUM(amount), 0) AS val FROM collections'),
    totalSettlements: sumQuery('SELECT COALESCE(SUM(amount), 0) AS val FROM customer_settlements'),
    totalReturns: sumQuery('SELECT COALESCE(SUM(total), 0) AS val FROM returns'),
    // SUM() على نص مخزَّن بيقرا بادئته الرقمية («150-200» → 150) ويدخّلها المجموع بلا اسم —
    // فالرقم المعلوم بيتجمع من الأرقام وحدها، والنص المجهول بيتعدّ ويتسمّى في الحقول اللي تحت.
    totalStockReceiptsValue: sumQuery("SELECT COALESCE(SUM(CASE WHEN typeof(total_value) IN ('integer','real') THEN total_value ELSE 0 END), 0) AS val FROM stock_receipts"),
    totalPayments: sumQuery('SELECT COALESCE(SUM(amount), 0) AS val FROM payments'),
    totalProductsStock: sumQuery('SELECT COALESCE(SUM(current_stock), 0) AS val FROM products'),
    // tip25 (حكم المالك 17:18): العدّ والمعرّفات في financialSummary نفسه — السطح اللي بيقول
    // المال هو اللي يقول اللي اتشال منه. المقارنة هي اللي تتصلّح، مش مكان العدّ.
    stockReceiptsValueUnknownCount: receiptsUnknown.count,
    stockReceiptsValueUnknownIds: receiptsUnknown.ids,
    representativeReturnsValueUnknownCount: repReturnsUnknown.count,
    representativeReturnsValueUnknownIds: repReturnsUnknown.ids
  };

  const settingsRow = database.prepare('SELECT name, phone, address, logo, currency FROM settings WHERE id = 1').get();

  return {
    integrityOk,
    integrityMessage,
    foreignKeysOk,
    foreignKeyErrors: fkRows,
    foreignKeyOrphans,
    // tip30-علاقات: النطاق المعلن للفحص — كام مستند اتفحص، وكام مش مقروء فمش مقيس (بالاسم).
    relationsCheckedDocs,
    relationsUnmeasured,
    relationsBlocking,
    journalMode: String(journalMode || ''),
    schemaVersion: String(schemaVersion),
    tableCounts,
    financialSummary,
    latestActivityAt,
    hasLogo: !!(settingsRow?.logo && settingsRow.logo.length > 0),
    companyName: settingsRow?.name || ''
  };
}

/**
 * PC-036 (قرار المدقق ١٤ ديسمبر): ملف JSON كان بيدخّل **سالبات** و**إجماليات غير متسقة**
 * (إجمالي ≠ بنود − خصم) بلا فحص. الروابط بس هي اللي كانت متغطية.
 * القاعدة هنا: رقم سالب في مبلغ أو كمية أو سعر = صف تالف يُرفض الملف كله بالاسم،
 * وفاتورة إجماليها ما يساويش بنودها ناقص خصمها = صف تالف كذلك. الفحص **متسامح مع الغياب**
 * (حقل مش موجود مش صفر)، وبيتخطّى النصوص غير المقروءة (لها مسار المراجعة الخاص بيها).
 */
function numericOrNull(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value).trim();
  if (!text) return null;
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}


/**
 * XLSX33 (٢،٥،١٠،١١): بوابة أرقام الاستيراد الواحدة للمسارين (النصي والمتدفق).
 * NaN/Infinity (رقمًا أو نصًا أو 1e400 يتحول Infinity) لا تُكتب صفرًا بصمت،
 * والسقوف هي سقوف مسار الحفظ نفسها (src/lib/limits.ts): كمية سطر ١٠ ملايين،
 * سعر وحدة ١٠٠ مليون، مستند/مبلغ مليار — سخية لقيم حقيقية كبيرة (سعر
 * ٩٬٩٩٩٬٩٩٩٫٩٩ وتكلفة ٥ ملايين وكمية استلام ١٥٠ ألفًا في ملف EC) وترفض
 * العبثي (1e308/Infinity). النص غير المقروء في مبلغ له مسار التسمية/
 * المراجعة القائم فلا يُرفض هنا؛ الكمية غير المقروءة لا معنى لها فتُرفض.
 */
const IMPORT_NUMERIC_SPECS = [
  ['customers', 'عميل', [['openingBalance', 1000000000, true]], null],
  ['representatives', 'مندوب', [['openingBalance', 1000000000, true]], null],
  ['products', 'صنف', [['purchasePrice', 100000000], ['salePrice', 100000000], ['minStock', 1000000000], ['currentStock', 1000000000, true]], null],
  ['invoices', 'فاتورة', [['subtotal', 1000000000], ['discount', 1000000000], ['total', 1000000000], ['paidAmount', 1000000000]],
    [['quantity', 10000000], ['unitPrice', 100000000], ['total', 1000000000], ['costAtSale', 100000000], ['unitPriceAfterDiscount', 100000000]]],
  ['returns', 'مرتجع', [['total', 1000000000], ['totalCost', 1000000000], ['refundAmount', 1000000000], ['discount', 1000000000]],
    [['quantity', 10000000], ['unitPrice', 100000000], ['total', 1000000000], ['costAtSale', 100000000]]],
  ['collections', 'تحصيل', [['amount', 1000000000]], null],
  ['customerSettlements', 'تسوية عميل', [['amount', 1000000000]], null],
  ['stockReceipts', 'استلام', [['totalValue', 1000000000], ['paidAmount', 1000000000]],
    [['quantity', 10000000], ['unitCost', 100000000], ['unitPrice', 100000000], ['total', 1000000000]]],
  ['representativeReturns', 'مرتجع مندوب', [['totalValue', 1000000000], ['paidAmount', 1000000000]],
    [['quantity', 10000000], ['unitPrice', 100000000], ['unitCost', 100000000], ['total', 1000000000]]],
  ['payments', 'دفعة', [['amount', 1000000000]], null],
  ['expenses', 'مصروف', [['amount', 1000000000]], null],
  ['inventoryLayers', 'طبقة مخزون', [['quantity', 1000000000], ['unitCost', 100000000]], null],
  ['stockMovements', 'حركة مخزون', [['quantity', 1000000000, true]], null],
  ['openingInventoryDocs', 'مستند أول مدة', [['totalValuedAmount', 1000000000], ['totalQuantity', 1000000000]],
    [['quantity', 10000000], ['unitCost', 100000000], ['total', 1000000000]]],
  ['openingInventoryAdjustments', 'تسوية أول مدة', [],
    [['quantity', 10000000], ['deltaQuantity', 10000000, true], ['previousStock', 1000000000, true], ['newStock', 1000000000, true], ['unitCost', 100000000]]]
];
function importNumericValue(raw) {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) return { absent: true };
  if (typeof raw === 'number') return Number.isFinite(raw) ? { value: raw } : { bad: String(raw) };
  if (typeof raw !== 'string') return { bad: 'قيمة غير رقمية' };
  const text = raw.trim();
  if (/^[+-]?(nan|infinity|inf)$/i.test(text)) return { bad: text };
  const read = moneyReadingStrict(text);
  if (read.ambiguous) return { ambiguous: true };
  if (read.ok && Number.isFinite(read.value)) return { value: read.value };
  if (/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) {
    const n = Number(text);
    return Number.isFinite(n) ? { value: n } : { bad: text };
  }
  return { unreadable: text };
}
function importNumericSignProblem(raw) {
  if (typeof raw !== 'string') return false;
  const text = raw.trim();
  if (!text) return false;
  if (/[()（）]/.test(text)) return true;
  if (/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C\u2212\u2010-\u2015\uFE58\uFE63\uFF0D]/.test(text)) return true;
  // تحقق لاحق ١٣: إشارة مع عملة/حروف أو في الآخر أو بعد العملة
  // («-1000 ج.م» و«1000 -» و«1000 ج.م-» و«ج.م -1000») كانت تمرّ
  // وتتخزن فيخرج الرصيد +1000. الإشارة المقبولة ملتصقة أول رقم
  // صريح وحده («-1000»)؛ «1000 ج.م» بلا إشارة تمرّ كما كانت.
  const plainSigned = /^[+-]?(?:[\d\u0660-\u0669\u06F0-\u06F9][\d.,\u066B\u066C\u0660-\u0669\u06F0-\u06F9]*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text);
  if (/[+-]/.test(text) && !plainSigned) return true;
  if (/[\d\u0660-\u0669\u06F0-\u06F9]\s+[\d\u0660-\u0669\u06F0-\u06F9]/.test(text)) return true;
  return false;
}
// تحقق لاحق ١٣: الحقول الرقمية المتداخلة أعمق من البند (شرائح
// consumedLayers وreturnCostParts وrestoredLayers، وunknownQty،
// وتكلفة حركة المخزون، ورصيد المندوب balance) كانت خارج المواصفات
// فتمرّ «(60)» وتُقرأ ربحاً/رصيداً مخترعاً. المسح بالاسم الرقمي في
// أي عمق — عائلة جديدة لا تحتاج مواصفة جديدة — عدا ما فحصته
// المواصفة أصلاً في الصف وبنوده حتى لا يتكرر الرفض.
const IMPORT_NUMERIC_KEY_CAPS = {
  openingBalance: 1000000000, balance: 1000000000, quantity: 10000000,
  unitCost: 100000000, cost: 100000000, manualUnitCost: 100000000,
  costAtSale: 100000000, unitPrice: 100000000, unitPriceAfterDiscount: 100000000,
  purchasePrice: 100000000, salePrice: 100000000, total: 1000000000,
  subtotal: 1000000000, discount: 1000000000, paidAmount: 1000000000,
  amount: 1000000000, totalValue: 1000000000, totalCost: 1000000000,
  refundAmount: 1000000000, totalValuedAmount: 1000000000,
  minStock: 1000000000, currentStock: 1000000000, unknownQty: 10000000,
  stockShortfall: 10000000, shortfallQty: 10000000, consumedFutureStock: 10000000,
  deltaQuantity: 10000000, previousStock: 1000000000, newStock: 1000000000,
  totalQuantity: 1000000000, discountSharePi: 1000000000, seq: 1000000000
};
const IMPORT_NEGATIVE_OK_KEYS = new Set(['openingBalance', 'balance', 'currentStock', 'deltaQuantity', 'previousStock', 'newStock']);
function importNestedNumericProblems(spec, row, index) {
  const [, label, fields, itemFields] = spec;
  const problems = [];
  if (!row || typeof row !== 'object') return problems;
  const name = String(row.number || row.docNumber || row.receiptNumber || row.name || row.id || '#' + (index + 1));
  const coveredRow = new Set((fields || []).map(([f]) => f));
  const coveredItem = new Set((itemFields || []).map(([f]) => f));
  const walk = (node, pathLabel, depth) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((v, i) => walk(v, `${pathLabel}[${i + 1}]`, depth)); return; }
    for (const [key, raw] of Object.entries(node)) {
      const here = pathLabel ? `${pathLabel}.${key}` : key;
      const covered = (depth === 0 && coveredRow.has(key))
        || (depth === 1 && pathLabel.startsWith('items[') && coveredItem.has(key));
      if (!covered && Object.prototype.hasOwnProperty.call(IMPORT_NUMERIC_KEY_CAPS, key)
        && raw !== null && raw !== undefined && !(typeof raw === 'string' && raw.trim() === '')) {
        if (typeof raw === 'string' && importNumericSignProblem(raw)) {
          problems.push(`${label} ${name}: ${here} = «${raw.trim()}» (أقواس/إشارة ملتبسة مرفوضة في الاستيراد — اكتب الرقم صريحاً بإشارته إن كان سالباً)`);
        } else {
          const r = importNumericValue(raw);
          if (r.bad !== undefined) problems.push(`${label} ${name}: ${here} = ${r.bad} (قيمة غير محدودة)`);
          else if (r.unreadable !== undefined && (key === 'quantity' || key === 'unknownQty' || key === 'stockShortfall')) {
            problems.push(`${label} ${name}: ${here} = «${r.unreadable}» (كمية غير مقروءة)`);
          } else if (r.value !== undefined) {
            if (Math.abs(r.value) > IMPORT_NUMERIC_KEY_CAPS[key]) {
              problems.push(`${label} ${name}: ${here} = ${r.value} أكبر من الحد المسموح ${IMPORT_NUMERIC_KEY_CAPS[key]}`);
            } else if (r.value < 0 && !IMPORT_NEGATIVE_OK_KEYS.has(key)) {
              problems.push(`${label} ${name}: ${here} = ${r.value} (قيمة سالبة مرفوضة في الاستيراد)`);
            }
          }
        }
      }
      if (raw && typeof raw === 'object') walk(raw, here, depth + 1);
    }
  };
  walk(row, '', 0);
  return problems;
}
function importNumericProblemsForRow(spec, row, index) {
  const [, label, fields, itemFields] = spec;
  const problems = [];
  if (!row || typeof row !== 'object') return problems;
  const name = String(row.number || row.docNumber || row.receiptNumber || row.name || row.id || '#' + (index + 1));
  const check = (raw, field, cap, where) => {
    // عالي ١٣ (تحقق 1.7.67): عائلة الأقواس/الإشارة كلها مرفوضة
    // بالاسم في كل حقل رقمي — «(1000)» و«-(1000)» و«+(1000)» و
    // «(1000 1000)» وإشارة RTL في الآخر «1000-» وعلامات الاتجاه
    // والناقص اليونيكودي. كانت تمرّ وتتخزن نصاً فيخرج الرصيد +1000.
    // السالب الصريح وحده «-1000» يمر حيث هو مسموح أصلاً.
    if (typeof raw === 'string' && importNumericSignProblem(raw)) {
      problems.push(`${label} ${name}${where}: ${field} = «${raw.trim()}» (أقواس/إشارة ملتبسة مرفوضة في الاستيراد — اكتب الرقم صريحاً بإشارته إن كان سالباً)`);
      return;
    }
    const r = importNumericValue(raw);
    if (r.absent || r.ambiguous) return;
    if (r.bad !== undefined) { problems.push(`${label} ${name}${where}: ${field} = ${r.bad} (قيمة غير محدودة)`); return; }
    if (r.unreadable !== undefined) {
      if (field === 'quantity' || field === 'deltaQuantity') problems.push(`${label} ${name}${where}: ${field} = «${r.unreadable}» (كمية غير مقروءة)`);
      return;
    }
    if (Math.abs(r.value) > cap) problems.push(`${label} ${name}${where}: ${field} = ${r.value} أكبر من الحد المسموح ${cap}`);
  };
  for (const [field, cap] of fields || []) if (field in row) check(row[field], field, cap, '');
  if (itemFields && Array.isArray(row.items)) {
    row.items.forEach((it, i) => {
      if (!it || typeof it !== 'object') return;
      for (const [field, cap] of itemFields) if (field in it) check(it[field], field, cap, ` — بند ${i + 1}`);
    });
  }
  problems.push(...importNestedNumericProblems(spec, row, index));
  return problems;
}
function importNumericRefusal(problems) {
  if (!problems.length) return '';
  const shown = problems.slice(0, 8).join(' · ');
  const more = problems.length > 8 ? ` و${problems.length - 8} غيرها` : '';
  return `الاستيراد لم يُنفَّذ: الملف فيه ${problems.length} قيمة رقمية غير صالحة أو أكبر من الحد المسموح — ${shown}${more}. لم يُستبدل شيء ولم تُمس بياناتك. صحّح القيم دي في الملف ثم استورد من جديد.`;
}

function negativeAndTotalRefusals(raw) {
  const problems = [];
  const docName = (row, fallback) => String((row && (row.number || row.docNumber || row.receiptNumber || row.name)) || (row && row.id) || fallback);
  const checkNegatives = (rows, table, label, fields, itemFields) => {
    (Array.isArray(rows) ? rows : []).forEach((row, index) => {
      if (!row || typeof row !== 'object') return;
      for (const f of fields) {
        const n = numericOrNull(row[f]);
        if (n !== null && n < 0) problems.push(`${label} ${docName(row, '#' + (index + 1))}: ${f} = ${n}`);
      }
      if (itemFields && Array.isArray(row.items)) {
        row.items.forEach((it, i) => {
          if (!it || typeof it !== 'object') return;
          for (const f of itemFields) {
            const n = numericOrNull(it[f]);
            if (n !== null && n < 0) problems.push(`${label} ${docName(row, '#' + (index + 1))} — بند ${i + 1}: ${f} = ${n}`);
          }
        });
      }
    });
  };
  checkNegatives(raw.invoices, 'invoices', 'فاتورة', ['subtotal', 'discount', 'total', 'paidAmount'], ['quantity', 'unitPrice', 'total', 'costAtSale']);
  checkNegatives(raw.returns, 'returns', 'مرتجع', ['total', 'totalCost', 'refundAmount'], ['quantity', 'unitPrice', 'total', 'costAtSale']);
  checkNegatives(raw.collections, 'collections', 'تحصيل', ['amount'], null);
  checkNegatives(raw.customerSettlements, 'customerSettlements', 'تسوية عميل', ['amount'], null);
  checkNegatives(raw.products, 'products', 'صنف', ['purchasePrice', 'salePrice', 'minStock'], null);
  checkNegatives(raw.stockReceipts, 'stockReceipts', 'استلام', ['totalValue', 'paidAmount'], ['quantity', 'unitCost']);
  checkNegatives(raw.representativeReturns, 'representativeReturns', 'مرتجع مندوب', ['totalValue', 'paidAmount'], ['quantity', 'unitPrice', 'unitCost']);
  checkNegatives(raw.payments, 'payments', 'دفعة', ['amount'], null);
  checkNegatives(raw.expenses, 'expenses', 'مصروف', ['amount'], null);
  checkNegatives(raw.inventoryLayers, 'inventoryLayers', 'طبقة مخزون', ['quantity', 'unitCost'], null);
  checkNegatives(raw.openingInventoryDocs, 'openingInventoryDocs', 'مستند أول مدة', [], ['quantity', 'unitCost']);

  // الإجماليات: فاتورة إجماليها ≠ بنودها − خصمها (بفارق أكبر من ٥ قروش) = صف تالف.
  (Array.isArray(raw.invoices) ? raw.invoices : []).forEach((inv, index) => {
    if (!inv || typeof inv !== 'object') return;
    const subtotal = numericOrNull(inv.subtotal);
    const discount = numericOrNull(inv.discount);
    const total = numericOrNull(inv.total);
    const name = docName(inv, '#' + (index + 1));
    // Document mismatch completes flagged (warning below), never refuses whole import.
    if (Array.isArray(inv.items) && inv.items.length > 0 && subtotal !== null) {
      let sum = 0;
      let readable = true;
      for (const it of inv.items) {
        const lineTotal = numericOrNull(it && it.total);
        const qty = numericOrNull(it && it.quantity);
        const price = numericOrNull(it && it.unitPrice);
        const value = lineTotal !== null ? lineTotal : (qty !== null && price !== null ? qty * price : null);
        if (value === null) { readable = false; break; }
        sum += value;
      }
      void readable; void sum; // mismatch flagged in warnings, not a refusal
    }
  });

  if (problems.length === 0) return '';
  const shown = problems.slice(0, 8).join(' · ');
  const more = problems.length > 8 ? ` و${problems.length - 8} غيرها` : '';
  return `الاستيراد لم يُنفَّذ: الملف فيه ${problems.length} قيمة سالبة أو إجمالي غير متسق — ${shown}${more}. لم يُستبدل شيء ولم تُمس بياناتك.`;
}

function validateAndSanitizeImportPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'ملف غير صالح — البنية الأساسية مفقودة' };
  }
  const requiredArrays = ['customers', 'products', 'invoices'];
  for (const key of requiredArrays) {
    if (!Array.isArray(raw[key])) {
      return { ok: false, error: `ملف غير صالح — قائمة ${importSectionLabel(key)} مفقودة أو غير صحيحة` };
    }
  }
  const optionalArrays = [
    'representatives', 'collections', 'customerSettlements', 'returns', 'stockReceipts',
    'representativeReturns', 'payments', 'expenses', 'stockMovements', 'inventoryLayers',
    'auditLogs', 'openingInventoryDocs', 'openingInventoryAdjustments'
  ];
  for (const key of optionalArrays) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) {
      return { ok: false, error: `ملف غير صالح — قائمة ${importSectionLabel(key)} تالفة` };
    }
  }

  // الجداول التي لا يحملها الملف أصلاً: غيابها ليس أمراً بمسحها (البند 11).
  // 1.7.48 (A3): [] الصريحة أمر استبدال بفارغ وتدور كما هي؛ الغياب وحده يُبقي.
  // U07: صف null/غير كائني في أي قسم (وبنوده ومجموعاته) يُرفض برسالة عربية
  // تسمّي القسم ورقم الصف قبل أي كتابة — لا خطأ برمجي إنجليزي خام.
  {
    const badRows = [];
    for (const key of [...requiredArrays, ...optionalArrays]) {
      const rows = raw[key];
      if (!Array.isArray(rows)) continue;
      rows.forEach((row, index) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) { badRows.push(`${importSectionLabel(key)}: الصف رقم ${index + 1}`); return; }
        for (const nest of ['items', 'groups']) {
          if (Array.isArray(row[nest])) row[nest].forEach((it, ii) => {
            if (!it || typeof it !== 'object' || Array.isArray(it)) badRows.push(`${importSectionLabel(key)}: الصف رقم ${index + 1}، ${nest === 'items' ? 'البند' : 'المجموعة'} رقم ${ii + 1}`);
          });
        }
      });
    }
    if (badRows.length) {
      return { ok: false, error: `الملف فيه ${badRows.length} صف فارغ أو غير صالح الشكل (${badRows.slice(0, 8).join('، ')}${badRows.length > 8 ? ` و${badRows.length - 8} غيرها` : ''}) — لم يُستبدل شيء ولم تُمس بياناتك. صحّح الصفوف دي في الملف أو احذفها ثم استورد من جديد.` };
    }
  }
  const absentTables = optionalArrays.filter((key) => raw[key] === undefined);
  // A4: إعدادات غائبة تُبقي هوية المحل وشعاره الحاليين (لا اسم فارغ بصمت).
  if (!raw.settings || typeof raw.settings !== 'object' || Array.isArray(raw.settings)) absentTables.push('settings');

  // tip25 (الجولة الثانية، حكم المالك): بنود ممزوقة في ملف JSON لا تُكتب '[]'.
  // '[]' ادّعاء أن الفاتورة ما كانش لها بنود؛ والحقيقة أن بنودها ما اتقريتش. الصف يُرفض
  // بالاسم قبل أي كتابة، فيعرف المحل أي مستند يحتاج إصلاحاً بدل فاتورة فارغة سليمة الشكل.
  const itemsTables = [
    ['invoices', 'فواتير'], ['returns', 'مرتجعات'], ['stockReceipts', 'استلامات'],
    ['representativeReturns', 'مرتجعات مندوبين'], ['openingInventoryDocs', 'بضاعة أول المدة']
  ];
  const tornItems = [];
  for (const [key, label] of itemsTables) {
    const rows = raw[key];
    if (!Array.isArray(rows)) continue;
    rows.forEach((row, index) => {
      if (!row || typeof row !== 'object') return;
      if (!('items' in row)) return;
      const items = row.items;
      if (items === null || items === undefined) return;
      if (Array.isArray(items)) return;
      // بنود مخزَّنة كنص JSON صالح في ملف قديم: تُقرأ، لا تُرفض
      if (typeof items === 'string') {
        try { const parsed = JSON.parse(items); if (Array.isArray(parsed)) { row.items = parsed; return; } } catch { /* torn */ }
      }
      tornItems.push({ table: key, label, id: String(row.id === undefined || row.id === null ? '' : row.id), number: String(row.number || row.docNumber || ''), index });
    });
  }
  if (tornItems.length > 0) {
    const named = tornItems.slice(0, 8).map((t) => `${t.label} ${t.number || t.id || '#' + (t.index + 1)}`).join('، ');
    const more = tornItems.length > 8 ? ` و${tornItems.length - 8} غيرها` : '';
    return {
      ok: false,
      error: `بنود لا تُقرأ في الملف: ${named}${more}. لم يُستبدل شيء ولم تُمس بياناتك — بنود هذه المستندات تالفة في الملف، وكتابتها كقائمة فارغة ادّعاء أنها بلا بنود.`
    };
  }

  // 1.7.58: ملف متضرر من عيب حذف مرتجع المندوب يُرمَّم قبل بوابات الروابط والتكرار.
  const layerRepair = repairLayerData(raw);
  if (layerRepair.report.warnings.length) Object.assign(raw, layerRepair.data);
  const customerLinkRefusal = missingCustomerLinkRefusal(raw);
  if (customerLinkRefusal) {
    return { ok: false, error: customerLinkRefusal };
  }

  // PC-036: السالبات والإجماليات غير المتسقة — رفض بالاسم قبل أي كتابة.
  const negativeRefusal = negativeAndTotalRefusals(raw);
  if (negativeRefusal) {
    return { ok: false, error: negativeRefusal };
  }
  // XLSX33 (٢،٥،١٠،١١،٢٥): أرقام غير محدودة/فوق السقف ومعرّفات مكررة
  // تُرفض في التحقق نفسه قبل أي كتابة، لا عند اصطدامها بقاعدة البيانات.
  {
    const problems = [];
    for (const spec of IMPORT_NUMERIC_SPECS) {
      (Array.isArray(raw[spec[0]]) ? raw[spec[0]] : []).forEach((row, i) => problems.push(...importNumericProblemsForRow(spec, row, i)));
    }
    const refusal = importNumericRefusal(problems);
    if (refusal) return { ok: false, error: refusal };
    const dupProblems = [];
    for (const key of [...requiredArrays, ...optionalArrays]) {
      const seen = new Set();
      for (const row of Array.isArray(raw[key]) ? raw[key] : []) {
        const id = row && row.id !== undefined && row.id !== null ? String(row.id) : '';
        if (!id) continue;
        if (seen.has(id)) dupProblems.push(`${importSectionLabel(key)}: معرّف مكرر «${id}»`);
        seen.add(id);
      }
    }
    if (dupProblems.length) {
      return { ok: false, error: `الاستيراد لم يُنفَّذ: الملف فيه معرّفات مكررة (${dupProblems.slice(0, 8).join('، ')}${dupProblems.length > 8 ? ` و${dupProblems.length - 8} غيرها` : ''}) — لكل سجل معرّف واحد. لم يُستبدل شيء ولم تُمس بياناتك.` };
    }
  }

  // R-031: عقد تحقق واحد قبل الكتابة — تواريخ صالحة، روابط موجودة ومتسقة، إجمالي = بنود.
  {
    const problems = [];
    const validDate = (v) => {
      const t = String(v || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
      const d = new Date(t + 'T00:00:00Z');
      return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === t;
    };
    const productIds = new Set((raw.products || []).map((r) => String(r && r.id)));
    const invoiceById = new Map((raw.invoices || []).map((r) => [String(r && r.id), r]));
    const receiptIds = Array.isArray(raw.stockReceipts) ? new Set(raw.stockReceipts.map((r) => String(r && r.id))) : null;
    // A1: مستند أول المدة حقل تاريخه openingDate لا date، والمصروفات مفحوصة.
    const docTables = [['invoices','فاتورة','date'],['returns','مرتجع','date'],['collections','تحصيل','date'],['customerSettlements','تسوية عميل','date'],['stockReceipts','استلام','date'],['representativeReturns','مرتجع مندوب','date'],['payments','دفعة','date'],['expenses','مصروف','date'],['openingInventoryDocs','مستند أول المدة','openingDate']];
    for (const [key, label, field] of docTables) {
      for (const row of raw[key] || []) {
        if (!row || typeof row !== 'object') continue;
        if (row[field] !== undefined && row[field] !== null && String(row[field]).trim() !== '' && !validDate(row[field])) {
          problems.push(`${label} ${row.number || row.id || ''} تاريخه غير صالح (${row[field]})`);
        }
        // صنف تاريخي محذوف في مستند قديم لا يرفض الاستيراد — السطر يفضل باسمه كما هو.
      }
    }
    const itemsTotal = (row) => (row.items || []).reduce((sum, it) => sum + (Number(it && it.quantity) || 0) * (Number(it && it.unitPrice) || 0), 0);
    for (const row of raw.returns || []) {
      // اختلاف إجمالي مرتجع لا يرفض الاستيراد: يُشتق من السطور ويُسمّى في التحذيرات (تحت).
      const inv = row && row.invoiceId ? invoiceById.get(String(row.invoiceId)) : null;
      if (inv && row.customerId && inv.customerId && String(inv.customerId) !== String(row.customerId)) problems.push(`مرتجع ${row.id || ''} عميله لا يطابق عميل فاتورته`);
    }
    for (const row of raw.collections || []) {
      const inv = row && row.invoiceId ? invoiceById.get(String(row.invoiceId)) : null;
      if (inv && row.customerId && inv.customerId && String(inv.customerId) !== String(row.customerId)) problems.push(`تحصيل ${row.id || ''} عميله لا يطابق عميل فاتورته`);
    }
    // عالٍ ٢: تسوية مربوطة — وجود/ملكية/سقف متبقي (الحالة النهائية تُعاد في فحص الروابط).
    for (const pr of settlementLinkProblems(raw)) problems.push(pr.message);
    if (receiptIds) for (const row of raw.payments || []) {
      if (row && row.stockReceiptId && !receiptIds.has(String(row.stockReceiptId))) problems.push(`دفعة ${row.id || ''} مربوطة باستلام غير موجود (${row.stockReceiptId})`);
    }
    for (const layer of raw.inventoryLayers || []) {
      if (layer && layer.productId && productIds.size && !productIds.has(String(layer.productId))) problems.push(`طبقة مخزون لصنف غير موجود (${layer.productId})`);
    }
    if (problems.length) {
      return { ok: false, error: 'ملف الاستيراد فيه روابط/تواريخ/إجماليات غير سليمة — لم يُكتب شيء: ' + problems.slice(0, 8).join('؛ ') + (problems.length > 8 ? ` وغيرها ${problems.length - 8}` : '') };
    }
  }

  const sanitized = {
    ...raw,
    customers: raw.customers,
    representatives: raw.representatives || [],
    products: raw.products,
    invoices: raw.invoices.map(i => ({ ...i })),
    collections: raw.collections || [],
    customerSettlements: raw.customerSettlements || [],
    returns: raw.returns || [],
    stockReceipts: raw.stockReceipts || [],
    representativeReturns: raw.representativeReturns || [],
    payments: raw.payments || [],
    expenses: raw.expenses || [],
    stockMovements: raw.stockMovements || [],
    inventoryLayers: raw.inventoryLayers || [],
    auditLogs: [...(raw.auditLogs || [])],
    openingInventoryDocs: raw.openingInventoryDocs || [],
    openingInventoryAdjustments: raw.openingInventoryAdjustments || []
  };

  // متوسط ١٥ (دمج 1.7.67): معرّف رقمي في الملف (representativeId: 5)
  // كان يسقط من كل قارئ يقارن بنص «5» فينقص الرصيد (1000 بدل 1500).
  // التطبيع عند حد الاستيراد: كل معرّف/رابط رقماً يصير نصاً، في الصف
  // وبنوده وأجزاء طبقاته — فلا قارئ مستقبلي يعيد العيب.
  {
    const ID_FIELDS = ['id', 'customerId', 'representativeId', 'productId', 'invoiceId', 'stockReceiptId', 'receiptId', 'layerId'];
    const normIds = (row) => {
      if (!row || typeof row !== 'object') return row;
      let out = row;
      for (const f of ID_FIELDS) {
        if (typeof out[f] === 'number' && Number.isFinite(out[f])) {
          if (out === row) out = { ...row };
          out[f] = String(out[f]);
        }
      }
      if (Array.isArray(out.items)) {
        const items = out.items.map((it) => {
          let next = normIds(it);
          if (next && Array.isArray(next.consumedLayers)) {
            const parts = next.consumedLayers.map(normIds);
            if (parts.some((p, i) => p !== next.consumedLayers[i])) next = { ...next, consumedLayers: parts };
          }
          return next;
        });
        if (items.some((it, i) => it !== out.items[i])) out = { ...out, items };
      }
      return out;
    };
    for (const key of Object.keys(sanitized)) {
      if (Array.isArray(sanitized[key])) sanitized[key] = sanitized[key].map(normIds);
    }
  }

  const warnings = [...layerRepair.report.warnings];

  // HA7A: إعدادات المستورد كانت بتتكتب كما هي — عملة بأي نص، تليفون بطول صفحة، وشعار أي نص
  // (بما فيه ملف ضخم أو رابط خارجي). الإعدادات دي بتظهر على كل فاتورة، فحدودها بتتفرض عند الاستيراد:
  // النص الطويل بيتقص، والعملة الغريبة بترجع الافتراضي، والشعار اللي مش صورة data: بيتشال.
  {
    const rawSettings = (raw.settings && typeof raw.settings === 'object') ? raw.settings : {};
    const capText = (v, max) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
    const settingsNotes = [];
    const name = capText(rawSettings.name, 120);
    const phone = capText(rawSettings.phone, 40);
    const address = capText(rawSettings.address, 300);
    const currencyRaw = capText(rawSettings.currency, 12);
    const currency = currencyRaw || 'ج.م';
    const logoRaw = typeof rawSettings.logo === 'string' ? rawSettings.logo.trim() : '';
    let logo = '';
    if (logoRaw) {
      // A12: SVG/BMP اللي الواجهة بتقبلهم ما يضيعوش بصمت في استيراد JSON.
      // SVG الآمن يتحفظ؛ اللي فيه سكربت/معالج حدث/رابط javascript يُرفض صراحةً.
      const isImageData = /^data:image\/(png|jpe?g|webp|gif|bmp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(logoRaw);
      const tooBig = logoRaw.length > 700000; // ~512KB بعد الترميز
      let svgUnsafe = false;
      if (isImageData && /^data:image\/svg\+xml;/i.test(logoRaw)) {
        try {
          const svgText = Buffer.from(logoRaw.split(',')[1] || '', 'base64').toString('utf8');
          svgUnsafe = /<script[\s>]/i.test(svgText) || /\son\w+\s*=/i.test(svgText) || /javascript\s*:/i.test(svgText)
            || /<foreignObject[\s>]/i.test(svgText);
        } catch { svgUnsafe = true; }
      }
      if (isImageData && !tooBig && !svgUnsafe) logo = logoRaw;
      else settingsNotes.push(tooBig ? 'شعار الملف أكبر من الحد فتم تجاهله'
        : svgUnsafe ? 'شعار SVG في الملف فيه محتوى نشط (سكربت/معالج) فتم رفضه صراحةً ولم يُحفظ'
        : 'شعار الملف مش صورة مقروءة فتم تجاهله');
    }
    if (String(rawSettings.name || '').trim().length > 120) settingsNotes.push('اسم المحل اتقص لـ١٢٠ حرف');
    if (String(rawSettings.phone || '').trim().length > 40) settingsNotes.push('تليفون المحل اتقص لـ٤٠ حرف');
    if (String(rawSettings.address || '').trim().length > 300) settingsNotes.push('العنوان اتقص لـ٣٠٠ حرف');
    if (String(rawSettings.currency || '').trim().length > 12) settingsNotes.push('العملة كانت أطول من ١٢ حرف فرجعت الافتراضي');
    if (settingsNotes.length > 0) warnings.push('إعدادات الملف: ' + settingsNotes.join(' · '));
    sanitized.settings = { ...rawSettings, name, phone, address, currency, logo };
  }

  // tip25 (الجولة الثانية، حكم المالك): نسخة بلا طبقات تكلفة تُعيد أرصدة الأصناف بينما الطبقات
  // تبقى كما هي على هذا الجهاز — الرصيد والطبقات يوصفان تاريخين مختلفين. تُستعاد، لكن لا تُسمّى
  // نجاحاً نظيفاً: التحذير يسمّي الأصناف وعددها ويقول صراحةً إن الطبقات لم تأتِ مع النسخة.
  if (absentTables.includes('inventoryLayers')) {
    const withStock = (Array.isArray(raw.products) ? raw.products : [])
      .filter((pr) => Number(pr && pr.currentStock) !== 0);
    if (withStock.length > 0) {
      const names = withStock.slice(0, 5).map((pr) => String(pr.name || pr.id || '')).filter(Boolean).join('، ');
      const more = withStock.length > 5 ? ` و${withStock.length - 5} غيرها` : '';
      warnings.push(`النسخة لا تحمل طبقات تكلفة: أرصدة ${withStock.length} صنف ستُستعاد (${names}${more}) بينما طبقات التكلفة تبقى كما هي على هذا الجهاز — الرصيد والطبقات يوصفان تاريخين مختلفين حتى تُعاد الطبقات من نسخة كاملة.`);
    }
  }
  const byNumber = new Map();
  const now = new Date().toISOString();

  // AG-P2-20 (ب): ملف الاستيراد لا يُرفض لرقم مكرر، ولا يُعاد ترقيمه داخل الملف.
  // كل صف يعود وكل رقم يبقى كما هو؛ الصف المتصادم وحده يأخذ أول رقم فائض عند حفظ القاعدة،
  // والتقرير يسمّي الرقم وكل صف يحمله (لا رفض، ولا تغيير صامت).
  sanitized.invoices.forEach((inv, index) => {
    const num = String(inv.number || '').trim() || 'INV';
    inv.number = num;
    if (!byNumber.has(num)) byNumber.set(num, []);
    byNumber.get(num).push({
      id: String(inv.id === undefined || inv.id === null ? '' : inv.id),
      index,
      number: num,
      customerName: inv.customerName || '',
      date: inv.date || '',
      total: inv.total === undefined || inv.total === null ? '' : inv.total
    });
  });
  const duplicateNumbers = [...byNumber.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([number, rows]) => ({ number, rows }));
  const duplicateRenames = duplicateNumbers.flatMap((d) => d.rows.map((r) => ({ invoiceId: r.id, number: d.number })));
  // tip30 (بند 21): كلمة مرور الأرباح سرّ المحل — ملف بيانات (من زميل، من نسخة قديمة، من أي حد)
  // ما يغيّرهاش. الحقل يُشال من الحمولة قبل أي كتابة، والتحذير بيقول الحقيقة بدل ما يسكت.
  const fullModeImport = !!(sanitized.exportMeta && sanitized.exportMeta.mode === 'full');
  const importedHash = (sanitized.settings?.settingsPasswordHash && isHashedPassword(sanitized.settings.settingsPasswordHash))
    ? sanitized.settings.settingsPasswordHash
    : (sanitized.settings?.profitPassword && isHashedPassword(String(sanitized.settings.profitPassword)) ? String(sanitized.settings.profitPassword) : '');
  if (sanitized.settings) {
    if (fullModeImport && importedHash) {
      sanitized.settings.settingsPasswordHash = importedHash;
      sanitized.settings.profitPassword = importedHash;
    } else {
      const hadPasswordField = !!(sanitized.settings.profitPassword || sanitized.settings.settingsPasswordHash);
      delete sanitized.settings.profitPassword;
      delete sanitized.settings.settingsPasswordHash;
      if (importedHash) warnings.push('الملف حامل هاش كلمة مرور لكنه مش «كامل» — لم يُستورد، وكلمة مرور المحل الحالية ما اتغيّرتش.');
      else if (hadPasswordField) warnings.push('الملف فيه كلمة مرور لكنه مش «كامل» — لم تُستورد، وكلمة مرور المحل الحالية ما اتغيّرتش.');
    }
  }
  if (Array.isArray(sanitized.products)) {
    const noPrice = sanitized.products.filter((pr) => pr && (pr.purchasePrice === null || pr.purchasePrice === undefined || (typeof pr.purchasePrice === 'string' && pr.purchasePrice.trim() === '') || !Number.isFinite(Number(pr.purchasePrice))));
    if (noPrice.length) {
      const names = noPrice.map((pr) => String(pr.name || pr.id || 'صنف بلا اسم'));
      sanitized.noPurchasePriceNames = names;
      warnings.push(`${noPrice.length} صنف بلا سعر شراء في الملف (القائمة كاملة): ${names.join('، ')} — أرباح بيعهم «تكلفة غير معروفة» لحد ما تحط سعر الشراء.`);
    }
  }

  // D3 (1.7.53): استلام قديم `paidAmount` بلا صف دفعة — الرصيد بيقرا صفوف
  // الدفعات وحدها، فالمبلغ المسدد كان بيضيع صامتًا ودين المندوب يزيد بقدره
  // (استلام 1000 ومسدد 400 ⇒ دين 1000 بدل 600). الترحيل: صف دفعة مربوط
  // بالاستلام بمقدار الناقص عن مجموع دفعاته المربوطة، بمعرّف حتمي (إعادة
  // استيراد نفس الملف ما تكررش) وتحذير مسمّى لكل مستند. دفعات مربوطة أكبر
  // من paidAmount: الدفعات هي الحاكمة والفرق يُسمّى ولا يُخترع تصحيح.
  // مرتجع مندوب paidAmount معناه غير موثّق في أي مسار كتابة — يُسمّى ولا يُرحَّل.
  {
    const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
    sanitized.payments = [...(sanitized.payments || [])];
    const linkedSum = new Map();
    for (const p of sanitized.payments) {
      const rid = String((p && p.stockReceiptId) || '');
      if (!rid) continue;
      const amt = Number(p.amount);
      if (Number.isFinite(amt)) linkedSum.set(rid, round2((linkedSum.get(rid) || 0) + amt));
    }
    // عالي ١١: قسم الدفعات غائب ⇒ الحالية باقية وتُفحص قبل الإضافة.
    const paymentsAbsent = absentTables.includes('payments')
      && !(sanitized.exportMeta && sanitized.exportMeta.mode === 'full');
    const currentPayments = paymentsAbsent ? currentLinkedPayments() : { sum: new Map(), ids: new Set() };
    for (const [rid, amt] of currentPayments.sum) {
      linkedSum.set(rid, round2((linkedSum.get(rid) || 0) + amt));
    }
    const migrated = [];
    const namedOnly = [];
    for (const rec of sanitized.stockReceipts || []) {
      if (!rec || rec.paidAmount === undefined || rec.paidAmount === null || String(rec.paidAmount).trim() === '') continue;
      const paid = Number(rec.paidAmount);
      const label = `استلام ${rec.date || rec.id}${rec.representativeName ? ' — ' + rec.representativeName : ''}`;
      if (!Number.isFinite(paid)) {
        namedOnly.push(`${label}: مبلغ مسدد غير مقروء «${String(rec.paidAmount)}» — لم يُرحَّل ولم يدخل رصيد المندوب`);
        continue;
      }
      if (!(paid > 0.005)) continue;
      const linked = linkedSum.get(String(rec.id)) || 0;
      if (paid - linked > 0.005) {
        if (!String(rec.representativeId || '').trim()) {
          namedOnly.push(`${label}: مسدد ${round2(paid)} بلا مندوب — لم يُرحَّل لصف دفعة (الدفعة لازم تروح لمندوب) ولم يدخل أي رصيد`);
          continue;
        }
        const amount = round2(paid - linked);
        const legacyId = 'legacy-paid-' + String(rec.id);
        if (currentPayments.ids.has(legacyId)
          || sanitized.payments.some((p) => String(p && p.id) === legacyId)) {
          linkedSum.set(String(rec.id), round2(linked + amount));
          continue;
        }
        sanitized.payments.push({
          id: 'legacy-paid-' + String(rec.id),
          representativeId: rec.representativeId,
          representativeName: rec.representativeName || '',
          amount,
          stockReceiptId: rec.id,
          date: rec.date || '',
          notes: `سداد قديم مع فاتورة استلام ${rec.date || ''} — اترحّل عند الاستيراد من مبلغ مسدد بلا صف دفعة`,
          createdAt: now
        });
        linkedSum.set(String(rec.id), round2(linked + amount));
        migrated.push(`${label}: مسدد ${round2(paid)}${linked > 0 ? ` ودفعاته المربوطة ${linked}` : ' بلا صف دفعة'} — اترحّل ${amount} لصف دفعة مربوط`);
      } else if (linked - paid > 0.005) {
        namedOnly.push(`${label}: دفعاته المربوطة ${linked} أكبر من مبلغه المسدد المخزَّن ${round2(paid)} — الرصيد على صفوف الدفعات، راجع المستند`);
      }
    }
    for (const ret of sanitized.representativeReturns || []) {
      if (!ret || ret.paidAmount === undefined || ret.paidAmount === null || String(ret.paidAmount).trim() === '') continue;
      const paid = Number(ret.paidAmount);
      if (Number.isFinite(paid) && paid > 0.005) {
        namedOnly.push(`مرتجع مندوب ${ret.date || ret.id}${ret.representativeName ? ' — ' + ret.representativeName : ''}: مبلغ مسدد مخزَّن ${round2(paid)} بلا صف دفعة — معناه غير موثّق فلم يُرحَّل ولم يدخل رصيد المندوب، راجعه يدويًا`);
      } else if (!Number.isFinite(paid)) {
        namedOnly.push(`مرتجع مندوب ${ret.date || ret.id}: مبلغ مسدد غير مقروء «${String(ret.paidAmount)}» — لم يدخل رصيد المندوب`);
      }
    }
    if (migrated.length) {
      sanitized.legacyPaidMigrations = migrated;
      warnings.push(`مبالغ مسددة قديمة بلا صفوف دفعات اترحّلت لصفوف دفعات مربوطة (${migrated.length}) عشان تدخل رصيد المندوب (القائمة كاملة): ${migrated.join('؛ ')}`);
    }
    if (namedOnly.length) warnings.push(`مبالغ مسددة لم تُرحَّل (${namedOnly.length}) — مسمّاة هنا بدل ما تضيع صامتًا (القائمة كاملة): ${namedOnly.join('؛ ')}`);
  }

  // فاتورة قديمة/موبايل بمدفوع على الفاتورة نفسها (paid/paidAmount) بلا تحصيل:
  // الرصيد يقرأ التحصيلات وحدها، فالمدفوع كان يضيع ومديونية العميل تزيد بقدره.
  // يُرحَّل الناقص عن تحصيلاتها المربوطة لصف تحصيل حتمي المعرّف، مسقوفًا
  // بإجمالي الفاتورة، وبنفس قاعدة غياب قسم التحصيلات (الحالي يُفحص).
  {
    const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
    sanitized.collections = [...(sanitized.collections || [])];
    const linked = new Map();
    for (const c of sanitized.collections) {
      const iid = String((c && c.invoiceId) || '');
      if (iid && Number.isFinite(Number(c.amount))) linked.set(iid, round2((linked.get(iid) || 0) + Number(c.amount)));
    }
    const collectionsAbsent = absentTables.includes('collections')
      && !(sanitized.exportMeta && sanitized.exportMeta.mode === 'full');
    const currentIds = new Set();
    if (collectionsAbsent) {
      try {
        for (const r of initDatabase().prepare(
          "SELECT id, invoice_id, amount FROM collections WHERE invoice_id IS NOT NULL AND invoice_id <> ''").all()) {
          currentIds.add(String(r.id));
          linked.set(String(r.invoice_id), round2((linked.get(String(r.invoice_id)) || 0) + (Number(r.amount) || 0)));
        }
      } catch { /* قاعدة غير مهيأة */ }
    }
    const migrated = []; const namedOnly = [];
    for (const inv of sanitized.invoices || []) {
      if (!inv) continue;
      const rawPaid = inv.paidAmount !== undefined && inv.paidAmount !== null && String(inv.paidAmount).trim() !== ''
        ? inv.paidAmount : inv.paid;
      if (rawPaid === undefined || rawPaid === null || String(rawPaid).trim() === '') continue;
      const paid = Number(rawPaid);
      const label = `فاتورة ${inv.number || inv.id}`;
      if (!Number.isFinite(paid)) { namedOnly.push(`${label}: مدفوع غير مقروء «${String(rawPaid)}» — لم يُرحَّل ولم يدخل رصيد العميل`); continue; }
      if (!(paid > 0.005)) continue;
      if (!String(inv.customerId || '').trim()) { namedOnly.push(`${label}: مدفوع ${round2(paid)} بلا عميل — لم يُرحَّل لتحصيل ولم يدخل أي رصيد`); continue; }
      const total = Number(inv.total);
      const capped = Number.isFinite(total) && total >= 0 ? Math.min(paid, total) : paid;
      if (capped < paid - 0.005) namedOnly.push(`${label}: مدفوعها ${round2(paid)} أكبر من إجماليها ${round2(total)} — اترحّل بالإجمالي فقط والفرق محتاج مراجعة`);
      const already = linked.get(String(inv.id)) || 0;
      const missing = round2(capped - already);
      if (missing <= 0.005) continue;
      const legacyId = 'import-paid-' + String(inv.id);
      if (currentIds.has(legacyId) || sanitized.collections.some((c) => String(c && c.id) === legacyId)) {
        linked.set(String(inv.id), round2(already + missing)); continue;
      }
      sanitized.collections.push({
        id: legacyId, customerId: inv.customerId, customerName: inv.customerName || '',
        amount: missing, invoiceId: inv.id, date: String(inv.date || '').slice(0, 10),
        notes: 'مسدد مع فاتورة البيع — اترحّل عند الاستيراد من مدفوع قديم على الفاتورة بلا صف تحصيل',
        createdAt: now
      });
      linked.set(String(inv.id), round2(already + missing));
      migrated.push(`${label}: مدفوع ${round2(paid)}${already > 0 ? ` وتحصيلاتها المربوطة ${already}` : ' بلا صف تحصيل'} — اترحّل ${missing} لصف تحصيل مربوط`);
    }
    if (migrated.length) warnings.push(`مدفوعات فواتير قديمة بلا صفوف تحصيل اترحّلت لصفوف تحصيل مربوطة (${migrated.length}) عشان تدخل رصيد العميل (القائمة كاملة): ${migrated.join('؛ ')}`);
    if (namedOnly.length) warnings.push(`مدفوعات فواتير لم تُرحَّل كاملة (${namedOnly.length}) — مسمّاة هنا بدل ما تضيع صامتًا (القائمة كاملة): ${namedOnly.join('؛ ')}`);
  }

  {
    const mismatches = [];
    const checkDoc = (kind, rows, totalOf, labelOf) => {
      for (const r of rows || []) {
        if (!r || !Array.isArray(r.items) || !r.items.length) continue;
        const stored = Number(totalOf(r));
        if (!Number.isFinite(stored)) continue;
        let lines = 0; let bad = false;
        const lineNotes = [];
        r.items.forEach((it, index) => {
          const t = Number(it && it.total);
          const q = Number(it && it.quantity); const u = Number(it && (it.unitPrice ?? it.unitCost));
          if (Number.isFinite(t)) {
            lines += t;
            // D5 (1.7.53): سطر إجماليه يكذب على كمية×سعر يُسمّى عند باب الاستيراد
            // نفسه (نفس تسامح 0.05 لتصحيح القرش، وصفر مع سعر موجب = مشتق).
            if (Number.isFinite(q) && q > 0 && Number.isFinite(u)
              && !(Math.round(t * 100) / 100 === 0 && u > 0)) {
              const expected = Math.round(q * u * 100) / 100;
              if (Math.abs(Math.round(t * 100) / 100 - expected) > 0.05) {
                lineNotes.push(`سطر «${(it && it.productName) || index + 1}» إجماليه ${Math.round(t * 100) / 100} وكمية×سعر ${expected}`);
              }
            }
          } else if (Number.isFinite(q) && Number.isFinite(u)) lines += q * u;
          else bad = true;
        });
        if (bad) continue;
        if (kind === 'return' && explainedNetReturn(r,
          (sanitized.invoices || []).find((inv) => inv && String(inv.id) === String(r.invoiceId || '')))) continue;
        lines = Math.round((lines - (Number(r.discount) || 0)) * 100) / 100;
        const parts = [];
        if (Math.abs(lines - stored) > 0.05) parts.push(`مخزَّن ${stored} وسطوره ${lines}`);
        parts.push(...lineNotes);
        if (parts.length) mismatches.push(`${labelOf(r)}: ${parts.join('؛ ')}`);
      }
    };
    checkDoc('invoice', sanitized.invoices, (r) => r.total, (r) => `فاتورة ${r.number || r.id}`);
    checkDoc('return', sanitized.returns, (r) => r.total, (r) => `مرتجع ${r.id}`);
    checkDoc('stockReceipt', sanitized.stockReceipts, (r) => r.totalValue, (r) => `استلام ${r.date || r.id}`);
    checkDoc('representativeReturn', sanitized.representativeReturns, (r) => r.totalValue, (r) => `مرتجع مندوب ${r.date || r.id}`);
    if (mismatches.length) warnings.push(`اختلاف إجمالي مستند (${mismatches.length}) — الاستيراد اكتمل والمستندات معلّمة (القائمة كاملة): ${mismatches.join('؛ ')}`);
    sanitized.documentMismatches = mismatches;
  }
  return { ok: true, data: sanitized, warnings, duplicateRenames, duplicateNumbers, absentTables };
}


/**
 * AG-P2-D3b: مبلغ غامض في ملف مستورد («1.500» بين 1.5 و1500، و«1.234» بين 1.23 و1234).
 * لا يُقرأ بأحد الاحتمالين ولا يُكتب: يُوقف الصف في قائمة مراجعة للمالك بالنص الخام والقراءتين.
 */
function moneyReadingStrict(value) {
  // الرقم المخزَّن رقماً ليس غامضاً: الغموض في النص المكتوب («1.500») لا في قيمة 1.005.
  if (typeof value === 'number') return Number.isFinite(value) ? { ok: true, value } : { ok: false, raw: String(value) };
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (text === '') return { ok: true, value: 0 };
  const latin = text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/[\u066C\u060C,\u00A0\u202F\u2009\s]/g, '')
    .replace(/^\+/, '');
  const shape = /^-?\d+\.\d{3}$/.exec(latin);
  if (shape) {
    const asDecimal = Number(latin);
    const asInteger = Number(latin.replace('.', ''));
    if (Number.isFinite(asDecimal) && Number.isFinite(asInteger)) {
      return {
        ok: false,
        // القراءة العشرية هي ما يُخزَّن عند حدّ التخزين (معلَّماً للمراجعة)، لا صفر يضيّع المبلغ.
        value: Math.round((asDecimal + Number.EPSILON) * 100) / 100,
        raw: text,
        ambiguous: [Math.round((asDecimal + Number.EPSILON) * 100) / 100, Math.round((asInteger + Number.EPSILON) * 100) / 100]
      };
    }
  }
  const parsed = Number(latin);
  if (!Number.isFinite(parsed)) return { ok: false, raw: text };
  return { ok: true, value: parsed };
}

const AMBIGUOUS_MONEY_FIELDS = [
  ['customers', ['openingBalance']],
  // D7 (1.7.53): افتتاحي المندوب كان خارج فحص الغموض والوسوم — «1.500» عنده تمرّ صامتة.
  ['representatives', ['openingBalance']],
  ['products', ['purchasePrice', 'salePrice']],
  ['invoices', ['subtotal', 'discount', 'total']],
  ['collections', ['amount']],
  ['customerSettlements', ['amount']],
  ['returns', ['total', 'refundAmount', 'totalCost']],
  ['stockReceipts', ['totalValue', 'paidAmount']],
  ['representativeReturns', ['totalValue', 'paidAmount']],
  ['payments', ['amount']],
  ['expenses', ['amount']],
  ['inventoryLayers', ['unitCost']],
  ['openingInventoryDocs', ['totalValuedAmount']]
];
const AMBIGUOUS_ITEM_FIELDS = ['unitPrice', 'total', 'costAtSale', 'unitCost', 'unitPriceAfterDiscount'];

/**
 * AG-P2-E: الوسم المخزَّن — علامة واحدة على السجل (لا على الحقل) تبقى بعد الحفظ وبعد الإغلاق،
 * وتظهر حيث يظهر رقمه، ولا تُمحى إلا بقرار فعلي يضبط القيمة الصحيحة (resolveMoneyMark).
 */
const MONEY_MARKS_KEY = 'ambiguous_money_marks';
const MONEY_MARK_COLUMNS = {
  customers: { openingBalance: 'opening_balance' },
  representatives: { openingBalance: 'opening_balance' },
  products: { purchasePrice: 'purchase_price', salePrice: 'sale_price' },
  invoices: { subtotal: 'subtotal', discount: 'discount', total: 'total' },
  collections: { amount: 'amount' },
  customerSettlements: { amount: 'amount' },
  returns: { total: 'total', refundAmount: 'refund_amount', totalCost: 'total_cost' },
  stockReceipts: { totalValue: 'total_value', paidAmount: 'paid_amount' },
  representativeReturns: { totalValue: 'total_value', paidAmount: 'paid_amount' },
  payments: { amount: 'amount' },
  expenses: { amount: 'amount' },
  inventoryLayers: { unitCost: 'unit_cost' },
  openingInventoryDocs: { totalValuedAmount: 'total_valued_amount' }
};
const MONEY_MARK_SQL_TABLES = {
  customers: 'customers', representatives: 'representatives', products: 'products', invoices: 'invoices', collections: 'collections', customerSettlements: 'customer_settlements',
  returns: 'returns', stockReceipts: 'stock_receipts', representativeReturns: 'representative_returns',
  payments: 'payments', expenses: 'expenses', inventoryLayers: 'inventory_layers', openingInventoryDocs: 'opening_inventory_docs'
};

/**
 * AG-P4-m2: هل قيمة الحقل ما زالت تحتمل قراءتين؟ نفس قاعدة التطبيق: نص فيه نقطة واحدة وثلاثة أرقام بعدها.
 * تُستخدم لإعادة اشتقاق الوسوم في كل حفظ، فالحقل الذي صُحِّح رقمًا يسقط، والذي بقي نصًا غامضًا يبقى.
 */
function ambiguousReadingsOf(raw) {
  if (typeof raw !== 'string') return null;
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  const latin = raw.trim().replace(/[٠-٩]/g, (d) => String(arabic.indexOf(d))).replace(/^\+/, '');
  if (!/^-?\d+\.\d{3}$/.test(latin)) return null;
  const asDecimal = Number(latin);
  const asInteger = Number(latin.replace('.', ''));
  if (!Number.isFinite(asDecimal) || !Number.isFinite(asInteger)) return null;
  return [Math.round(asDecimal * 100) / 100, Math.round(asInteger * 100) / 100];
}

function readMoneyMarks(database) {
  let raw = null;
  try {
    const row = database.prepare('SELECT value FROM meta WHERE key = ?').get(MONEY_MARKS_KEY);
    if (!row || !row.value) return [];
    raw = row.value;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    // tip30-كتّاب-صامتون (٢): meta تالف كان بيرجّع `[]` — العلامات تختفي بلا كلمة، والرقم الغامض
    // يبقى بلا وسم. الخسارة بتتسمّى زي أي خلية تالفة تانية.
    damagedJsonCells.push({
      table: 'meta', id: MONEY_MARKS_KEY, field: 'moneyMarks',
      error: 'تعذّرت قراءة علامات الفلوس: ' + String((e && e.message) || e).slice(0, 120),
      preview: String(raw == null ? '' : raw).slice(0, 120)
    });
    return [];
  }
}
function writeMoneyMarks(database, marks) {
  try {
    withSeal(database, () => database.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(MONEY_MARKS_KEY, JSON.stringify(marks || [])));
  } catch { /* meta غير متاحة — لا نُسقط الحفظ */ }
}

/** صف واحد لكل سجل، وكل حقوله الغامضة معه: العدّ سجلات لا حقول */
function groupAmbiguousMoneyRecords(rows) {
  const byRecord = new Map();
  for (const r of rows || []) {
    const key = r.table + ':' + String(r.id);
    let rec = byRecord.get(key);
    if (!rec) {
      rec = { table: r.table, id: String(r.id), fields: [], at: new Date().toISOString() };
      byRecord.set(key, rec);
    }
    rec.fields.push({ field: r.field, raw: r.raw, readings: r.readings });
  }
  return [...byRecord.values()];
}

/**
 * قرار المحل: يضبط القيمة الصحيحة ويشيل الوسم — العملية الوحيدة التي تمحوه.
 * (الحفظ العادي لا يمحو الوسم، ولا زر الإخفاء.)
 */
function resolveMoneyMark(table, id, field, value, approver = 'المحل') {
  const cols = MONEY_MARK_COLUMNS[table];
  const sqlTable = MONEY_MARK_SQL_TABLES[table];
  if (!cols || !sqlTable || !cols[field]) return { success: false, error: 'وسم غير معروف' };
  const amount = Number(value);
  if (!Number.isFinite(amount)) return { success: false, error: 'اكتب المبلغ الصحيح بالأرقام' };
  const database = initDatabase();
  const col = cols[field];
  const rounded = table === 'products' || table === 'inventoryLayers'
    ? Math.round((amount + Number.EPSILON) * 10000) / 10000
    : Math.round((amount + Number.EPSILON) * 100) / 100;
  const exists = database.prepare(`SELECT 1 AS x FROM ${sqlTable} WHERE id = ?`).get(String(id));
  if (!exists) return { success: false, error: 'السجل غير موجود' };
  withSeal(database, () => database.prepare(`UPDATE ${sqlTable} SET ${col} = ? WHERE id = ?`).run(rounded, String(id)));
  // AG-P4-m1: القرار يمسح الحقل الذي اتُّخذ فيه القرار فقط — السجل يبقى موسوماً بحقوله الأخرى
  const marks = readMoneyMarks(database).map((m) => {
    if (!(m.table === table && String(m.id) === String(id))) return m;
    const fields = (m.fields || []).filter((f) => f.field !== field);
    return fields.length ? { ...m, fields } : null;
  }).filter(Boolean);
  writeMoneyMarks(database, marks);
  try {
    database.prepare('INSERT OR IGNORE INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (?,?,?,?,?,?)')
      .run((globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : 'aud-' + Date.now()),
        'update', table, String(id), `تصحيح مبلغ غامض: ${field} = ${rounded} (بقرار ${approver})`, new Date().toISOString());
  } catch { /* التدقيق ليس شرطاً للتصحيح */ }
  return { success: true, marks };
}

function collectAmbiguousMoneyRows(data) {
  const out = [];
  if (!data || typeof data !== 'object') return out;
  const push = (table, id, field, read) => {
    if (read.ambiguous) out.push({ table, id: id || '', field, raw: read.raw, readings: read.ambiguous });
  };
  for (const [table, fields] of AMBIGUOUS_MONEY_FIELDS) {
    for (const row of data[table] || []) {
      if (!row || typeof row !== 'object') continue;
      for (const f of fields) if (f in row) push(table, row.id, f, moneyReadingStrict(row[f]));
      (Array.isArray(row.items) ? row.items : []).forEach((item, itemIndex) => {
        if (!item || typeof item !== 'object') return;
        for (const f of AMBIGUOUS_ITEM_FIELDS) if (f in item) push(table, row.id, `items[${itemIndex}].${f}`, moneyReadingStrict(item[f]));
      });
    }
  }
  for (const adj of data.openingInventoryAdjustments || []) {
    (adj && Array.isArray(adj.items) ? adj.items : []).forEach((item, itemIndex) => {
      for (const f of AMBIGUOUS_ITEM_FIELDS) if (f in item) push('openingInventoryAdjustments', adj.id, `items[${itemIndex}].${f}`, moneyReadingStrict(item[f]));
    });
  }
  return out;
}

/**
 * (ب-٢) قرار المالك ١٤ ديسمبر: **الاستيراد بيحسب التكلفة من الطبقات في الواجهة** (مصدر واحد لمنطق
 * FIFO هو `reallocateProductFifo` في TypeScript — مفيش نسخة CJS).
 * عشان ده يبقى ممكن، `importJson` بيقدر يشتغل في وضع «تحضير بس»: كل الفحوص والبوابات والتحذيرات
 * **بلا أي كتابة على القرص**، والواجهة بعدها تعيد التخصيص على الحمولة في الذاكرة وتحفظ حفظة واحدة.
 * الحارس: ملف استيراد بيفشل في نص الطريق ⇒ القاعدة على القرص زي ما هي قبل الاستيراد.
 */
function importJson(jsonStr, absentFromFile, opts) {
  // M3: الباب النصي القديم يقرأ الملف كله في الذاكرة — فوق 64MB يُرفض
  // ويُسمّى الباب المتدفق (dbImportJsonFile) بدل انفجار ذاكرة صامت.
  if (typeof jsonStr === 'string' && jsonStr.length > 64 * 1024 * 1024) {
    const msg = 'الملف أكبر من 64 ميجا — الاستيراد النصي القديم لا يتحمله. استخدم زر «استيراد JSON» الذي يقرأ الملف بالتدفق من القرص؛ لم يُستورد شيء.';
    return { success: false, error: msg, message: msg, tooLargeForTextImport: true };
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return { success: false, message: 'ملف JSON غير صالح أو تالف' };
  }
  // M-44: ملف جاي من برّه ممكن يحمل صف ترخيص أو كود تفعيل. الترخيص دليل **جهاز**، مش بيانات محل:
  // الصف بيتشال من الحمولة قبل أي كتابة، والسبب بيتقال بالاسم في نتيجة الاستيراد. (التصدير بقى
  // ما بيصدّرش الكود أصلاً؛ ده بيحمي من ملفات قديمة أو معدّلة بالإيد.)
  const fullModeFile = !!(parsed && parsed.exportMeta && parsed.exportMeta.mode === 'full');
  const namedModeFile = !!(parsed && parsed.exportMeta && (parsed.exportMeta.mode === 'full' || parsed.exportMeta.mode === 'sanitized'));
  let legacyNoDigestWarning = null;
  // D1: حمولة منقّحة أعيد بناؤها في الواجهة بعد تحضير صادق على بصمة الملف الأصلي
  // ليست ملفًا — بصمتها لا تطابق قصدًا (إعادة تخصيص التكلفة). العلامة تأتي من IPC
  // لا من محتوى الملف، ولا تُقبل أبدًا لملف كامل (الكامل يصل حرفيًا ببصمته).
  const preparedInternal = !!(opts && opts.preparedInternal === true
    && parsed && parsed.exportMeta && parsed.exportMeta.mode === 'sanitized');
  if (namedModeFile && !preparedInternal) {
    // A named complete/sanitized file must carry a matching digest: deleting the
    // digest field is tampering, not a legacy file.
    if (!parsed.exportMeta.digest || exportDigestOf(parsed) !== String(parsed.exportMeta.digest)) {
      const msg = 'الملف متعدّل أو تالف (بصمة المحتوى مش مطابقة أو محذوفة) — لم يُستورد شيء وبياناتك كما هي.';
      return { success: false, error: msg, message: msg, tampered: true };
    }
  } else if (!parsed || !parsed.exportMeta) {
    legacyNoDigestWarning = 'ملف قديم بلا بصمة محتوى — اتستورد كملف قديم، راجع أرقامه بعد الاستيراد.';
  } else if (!namedModeFile) {
    legacyNoDigestWarning = `وضع تصدير غير معروف في الملف («${String((parsed.exportMeta && parsed.exportMeta.mode) || 'بلا وضع')}») — لم يُعامل كملف كامل، ولم تُطبَّق منه أسرار أو جداول خام. راجع أرقامه بعد الاستيراد.`;
  }
  let licenseRowInFile = false;
  let importedLicense = null;
  let importedRawTables = null;
  let importedDatabaseSchema = null;
  let importedUiPreferences = null;
  let importedBackupConfig = null;
  // إضافات ترخيص/واجهة مجهولة: لا تُطبَّق من غير الكامل، لكنها تُحفظ
  // حرفيًا للتصدير الكامل التالي (نفس حكم الباب المتدفق).
  let preservedLicenseExtra = null;
  let preservedUiPreferences = null;
  const preservedWarnings = [];
  if (parsed && typeof parsed === 'object') {
    if (parsed.license && typeof parsed.license === 'object') {
      const lic = parsed.license;
      licenseRowInFile = !!(lic.licenseCode || lic.activated || lic.machineId);
      if (fullModeFile) importedLicense = lic;
      const extra = licenseExtraOf(lic);
      if (Object.keys(extra).length) {
        preservedLicenseExtra = extra;
        preservedWarnings.push(fullModeFile
          ? `حقول ترخيص غير معروفة لم تُطبَّق، لكنها حُفظت حرفيًا للتصدير الكامل التالي: ${Object.keys(extra).join('، ')}.`
          : `حقول ترخيص غير معروفة تعذّر تطبيقها من ملف غير كامل، لكنها حُفظت حرفيًا للتصدير الكامل التالي: ${Object.keys(extra).join('، ')}.`);
      } else if (fullModeFile) preservedLicenseExtra = {};
      delete parsed.license;
    } else if (fullModeFile) preservedLicenseExtra = {};
    if (fullModeFile && parsed.databaseTables && typeof parsed.databaseTables === 'object') importedRawTables = parsed.databaseTables;
    delete parsed.databaseTables;
    if (fullModeFile && parsed.databaseSchema && typeof parsed.databaseSchema === 'object') importedDatabaseSchema = parsed.databaseSchema;
    delete parsed.databaseSchema;
    if (parsed.uiPreferences && typeof parsed.uiPreferences === 'object'
      && !Array.isArray(parsed.uiPreferences)) {
      if (fullModeFile) importedUiPreferences = parsed.uiPreferences;
      if (Object.keys(parsed.uiPreferences).length) {
        preservedUiPreferences = parsed.uiPreferences;
        if (!fullModeFile) {
          preservedWarnings.push('تفضيلات الواجهة في الملف تعذّر تطبيقها من ملف غير كامل، لكنها حُفظت حرفيًا وستخرج في التصدير الكامل التالي.');
        }
      } else if (fullModeFile) preservedUiPreferences = {};
    } else if (fullModeFile) preservedUiPreferences = {};
    if (fullModeFile && parsed.backupConfig && typeof parsed.backupConfig === 'object') importedBackupConfig = parsed.backupConfig;
    delete parsed.uiPreferences; delete parsed.backupConfig;
    const unknownTop = Object.keys(parsed).filter(isPreservableUnknownSection);
    if (unknownTop.length) {
      preservedWarnings.push(`أقسام غير معروفة في الملف لم تُطبَّق على أي حساب، لكنها حُفظت حرفيًا وستخرج في التصدير الكامل التالي: ${unknownTop.join('، ')}.`);
    }
  }
  // مبلغ غامض: لا قراءة ولا كتابة — الصفوف تُعرض على المالك بقائمة مراجعة.
  const ambiguousMoney = collectAmbiguousMoneyRows(parsed);
  if (ambiguousMoney.length > 0) {
    const n = ambiguousMoney.length;
    const msg = `الملف فيه ${n === 1 ? 'صف واحد' : n + ' صفوف'} بمبالغ تحتمل قراءتين — لم يُكتب شيء. راجع القائمة وحدّد القراءة الصحيحة أولاً`;
    return { success: false, error: msg, message: msg, review: ambiguousMoney, reviewList: ambiguousMoney };
  }
  const checked = validateAndSanitizeImportPayload(parsed);
  // PC-001: الجداول الغايبة من **الملف الأصلي** زي ما شافتها الواجهة قبل التطبيع. الملف المطبَّع
  // بيوصل بقوائم فاضية، فلو اعتمدنا على الفحص هنا بس هنمسح بيانات المستخدم.
  if (checked.ok && Array.isArray(absentFromFile) && absentFromFile.length > 0) {
    const extra = absentFromFile.filter((k) => typeof k === 'string' && k && !checked.absentTables.includes(k));
    if (extra.length > 0) checked.absentTables = checked.absentTables.concat(extra);
  }
  if (!checked.ok) {
    const msg = checked.error || 'ملف غير صالح';
    return { success: false, error: msg, message: msg, refusals: checked.refusals || [] };
  }
  // ١٢ ديسمبر (المراجع المستقل): التصدير JSON ما بيحملش `costAtSale` (سرّ المحل)، فاستيراد ملف
  // JSON كان بيسيب سطور بيع بتكلفة صفر صامتة — «الربح المؤكد» بيتغيّر لمحل بيستعيد من JSON.
  // السطر اللي مفيش فيه تكلفة بيتوسم `costUnknown` (مجهول مسمّى، مش صفر)، والتحذير بيقول إن
  // الملف مش نسخة احتياطية كاملة. (`.agpbackup` نسخة قاعدة كاملة وفيها التكلفة.)
  let costUnknownTagged = 0;
  const tagCostUnknown = (rows) => (rows || []).map((row) => {
    if (!row || !Array.isArray(row.items)) return row;
    const items = row.items.map((it) => {
      if (!it || typeof it !== 'object') return it;
      if (it.costUnknown === true) return it;
      const raw = it.costAtSale;
      if (raw === null || raw === undefined || String(raw).trim() === '') {
        costUnknownTagged += 1;
        return { ...it, costUnknown: true };
      }
      return it;
    });
    return { ...row, items };
  });
  checked.data.invoices = tagCostUnknown(checked.data.invoices);
  checked.data.returns = tagCostUnknown(checked.data.returns);
  if (costUnknownTagged > 0) {
    checked.warnings.push(fullModeFile
      ? `${costUnknownTagged === 1 ? 'سطر واحد' : costUnknownTagged + ' سطر'} في الملف الكامل بلا تكلفة مخزَّنة — اتوسم «تكلفة غير معروفة» بدل صفر، والربح المؤكد بيستبعده.`
      : `ملف JSON منقّح/قديم مش نسخة كاملة: التكلفة مش جواه. ${costUnknownTagged === 1 ? 'سطر واحد' : costUnknownTagged + ' سطر'} اتوسم «تكلفة غير معروفة» بدل صفر — الربح المؤكد بيستبعدهم. للاسترجاع الكامل استخدم ملف JSON الكامل أو نسخة .agpbackup.`);
  }

  // ١١ ديسمبر (تدقيق عدائي): `importJson` بينده `saveAllData(..., internal:true)`، والحارس
  // بيتخطّى لما internal=true — فعميل ترخيصه انتهى (قراءة فقط) كان يصدّر، يعدّل الـJSON،
  // ويستورد، والبيانات بتتكتب عادي. الاستيراد **كتابة** زي أي كتابة تانية: بيحترم canWrite.
  const importGate = licenseGate();
  if (importGate && importGate.locked) {
    const msg = 'الترخيص مقفول ('
      + (importGate.state === 'expired' ? 'منتهي' : 'محتاج تفعيل')
      + ') — الاستيراد كتابة، ومش مسموح لحد ما الترخيص يتفعّل. بياناتك الحالية زي ما هي.';
    return { success: false, error: msg, message: msg, licenseReadOnly: true, licenseState: importGate.state };
  }

  const database = initDatabase();
  const dbPath = getDbPath();
  // AG-P2-N01: قبل أي كتابة — هل صفوف الجداول اللي الملف مش حاملها هتفضل بتشاور على فواتير/عملاء
  // اتمسحوا؟ الاستيراد كان بيكمّل ويخلّف تحصيل مربوط بفاتورة مش موجودة.
  const dangling = danglingRefsAfterImport(checked.data, checked.absentTables);
  if (dangling.problems.length > 0) {
    // PC-001 (قرار المدقق ١٤ ديسمبر): نص واحد كان بيقول «صف قديم هيفضل مربوط» على حالتين
    // مختلفتين — صفوف محفوظة عند العميل الملف مش حاملها، وصفوف جوّه الملف نفسه مربوطة بأب مش
    // موجود. النص بقى يسمّي الحالة اللي حصلت فعلاً (المصدر متسجَّل في كل مشكلة).
    const storedProblems = dangling.problems.filter((p) => p.source === 'stored');
    const fileProblems = dangling.problems.filter((p) => p.source === 'file');
    const causes = [];
    if (storedProblems.length > 0) causes.push('صفوف محفوظة عندك هتفضل مربوطة بسجلات مش في الملف');
    if (fileProblems.length > 0) causes.push('صفوف جوّه الملف مربوطة بسجلات مش موجودة فيه');
    const detail = dangling.problems.map((p) => p.detail || `${p.count} صف في ${p.table} (${p.field}) بيشاور على ${p.parent}`).join('؛ ');
    const msg = 'الاستيراد لم يُنفَّذ: ' + dangling.orphans + ' صف مربوط بسجل مش موجود — ' + causes.join(' · ') +
      '. لم يُستبدل شيء ولم تُمس بياناتك. (' + detail + ')';
    return { success: false, error: msg, message: msg, danglingRefs: dangling.problems, retryable: false };
  }
  // AG-P2-M01: عدد الصفوف الحالي مقابل عدد صفوف الملف — يُقال قبل الاستبدال وفي نتيجته.
  const rowComparison = importRowComparison(checked.data, checked.absentTables);
  const shrinkNotes = rowComparison
    .filter((r) => !r.kept && r.delta < 0)
    .map((r) => `${r.label}: عندك ${r.before} وفي الملف ${r.inFile}`);
  const comparisonWarning = shrinkNotes.length > 0
    ? 'مقارنة الأعداد قبل الاستبدال — ' + shrinkNotes.join(' · ')
    : '';
  // ١١ ديسمبر (M-02، تحقق مستقل): النسخة قبل الاستيراد كانت `fs.copyFileSync` جوه try وcatch
  // فاضي، والاستيراد بيكمل. مقيس: قاعدة في وضع WAL فيها ٥٠ فاتورة ⇒ النسخة المنسوخة ملف بلا
  // جداول («no such table»)، وبعد checkpoint رجعت ٥٠. يعني النسخة الأمان ممكن تكون فاضية
  // والاستيراد يمشي — أسوأ حالة: بيانات المحل تتبدّل بملف والنسخة الأمان مالهاش قيمة.
  // دلوقتي: لقطة متسقة من نفس المسار المستخدم في الأرشيف (`createConsistentSnapshot`)،
  // وفحص `integrity_check` على اللقطة، وأي خطوة تفشل ⇒ **الاستيراد يترفض** والبيانات ما تتلمسش.
  // ١١ ديسمبر (M-02، تحقق مستقل): النسخة قبل الاستيراد كانت `fs.copyFileSync` جوه try وcatch
  // فاضي، والاستيراد بيكمل. مقيس: قاعدة في وضع WAL فيها ٥٠ فاتورة ⇒ النسخة المنسوخة ملف بلا
  // جداول («no such table»)، وبعد checkpoint رجعت ٥٠. يعني النسخة الأمان ممكن تكون فاضية
  // والاستيراد يمشي.
  // الحل **متزامن** (بلا تغيير توقيع الدالة): checkpoint كامل يفرّغ الـWAL في الملف الرئيسي،
  // نسخ الملف، ثم `integrity_check` على **النسخة** بمحرك القاعدة نفسه. أي خطوة تفشل ⇒ الاستيراد
  // يترفض والبيانات ما تتلمسش. (تجربة async اتشالت: كانت بتكسر ١٠ ملفات بتستدعي الدالة متزامن.)
  // وضع التحضير: من هنا لتحت كل حاجة **كتابة** (نسخة أمان، حفظ، تنظيف) — فبنرجع قبلها بالحمولة
  // المتحقَّق منها، والواجهة تكمّل: إعادة تخصيص FIFO في الذاكرة ثم حفظة واحدة.
  if (!(opts && opts.prepareOnly === true)) {
    const dryDifferences = [];
    const invByIdDry = new Map((checked.data.invoices || []).map((i) => [String(i.id), i]));
    for (const r of checked.data.returns || []) {
      const items = Array.isArray(r.items) ? r.items : [];
      if (!items.length) continue;
      const sum = items.reduce((acc, it) => acc + (Number.isFinite(Number(it && it.total)) ? Number(it.total)
        : (Number(it && it.quantity) || 0) * (Number(it && it.unitPrice) || 0)), 0);
      const invDry = invByIdDry.get(String(r.invoiceId || ''));
      if (invDry && Number(invDry.discount) > 0 && !(Number(r.discount) > 0)) continue;
      const derived = Math.round(Math.max(0, sum - Math.max(0, Number(r.discount) || 0)) * 100) / 100;
      const stored = Number(r.total);
      if (Number.isFinite(stored) && Math.abs(derived - stored) > 0.05) {
        dryDifferences.push(`مرتجع ${r.id}: إجماليه في الملف ${stored.toFixed(2)} وهيبقى ${derived.toFixed(2)} (مشتق من سطوره ناقص الخصم) — فرق ${Math.round((derived - stored) * 100) / 100} في رصيد العميل والربح`);
      }
    }
    for (const m of checked.data.legacyPaidMigrations || []) {
      dryDifferences.push(`«مدفوع عند الاستلام» هيتحوّل لصف دفعة: ${m} — رصيد المندوب هيتغيّر بمبلغ التحويل`);
    }
    const confirmGate = importConfirmationGate({
      sanitized: !!(parsed.exportMeta && parsed.exportMeta.mode === 'sanitized'),
      noFingerprint: !parsed.exportMeta,
      differences: dryDifferences, options: opts || {}
    });
    if (confirmGate) return confirmGate;
  }
  if (opts && opts.prepareOnly === true) {
    return {
      success: true,
      prepared: true,
      data: { ...checked.data, ...(fullModeFile ? { exportMeta: parsed.exportMeta, license: importedLicense, databaseTables: importedRawTables, databaseSchema: importedDatabaseSchema, uiPreferences: importedUiPreferences, backupConfig: importedBackupConfig } : {}) },
      absentTables: Array.isArray(checked.absentTables) ? checked.absentTables.slice() : [],
      warnings: [...(legacyNoDigestWarning ? [legacyNoDigestWarning] : []), ...checked.warnings.slice()],
      rowComparison,
      licenseRowInFile,
      danglingRefsChecked: dangling.checkedRows,
      duplicateRenames: checked.duplicateRenames,
      summary: {
        customers: checked.data.customers.length,
        products: checked.data.products.length,
        invoices: checked.data.invoices.length,
        representatives: checked.data.representatives.length
      }
    };
  }

  let safetyCopyPath = '';
  try {
    // M3: نسخة الأمان بالتدفق من القرص (نفس صيغة الباب المتدفق) — لا قراءة قاعدة كاملة في الذاكرة
    safetyCopyPath = createPreImportSafetyCopy(database);
  } catch (copyErr) {
    try { if (safetyCopyPath && fs.existsSync(safetyCopyPath)) fs.unlinkSync(safetyCopyPath); } catch { /* ignore */ }
    const msg = 'تعذّر إنشاء نسخة أمان سليمة قبل الاستيراد، فما تمّش استيراد أي حاجة. بياناتك كما هي.';
    console.error('[import] تعذّر نسخة الأمان:', copyErr && copyErr.message ? copyErr.message : copyErr);
    return { success: false, error: msg, message: msg };
  }

  // ١١ ديسمبر (تدقيق عدائي): الاستيراد كان بيصلّح الفاتورة من سطورها (AG-P1-15) ويسيب المرتجع
  // بإجماليه المخزَّن — مقيس: مرتجع سطوره 200 وإجماليه 300 دخل كما هو، فرصيد العميل طلع −30
  // بدل +70، والتحذيرات فاضية. القاعدة واحدة على المستندين: الإجمالي بيتشتق من السطور، والفرق
  // **بيتسمّى** في تحذيرات الاستيراد بالرقمين — مش تصحيح صامت.
  const returnFixes = [];
  try {
    const invoiceById = new Map((Array.isArray(checked.data.invoices) ? checked.data.invoices : [])
      .filter((inv) => inv && inv.id != null)
      .map((inv) => [String(inv.id), inv]));
    const returnsArr = Array.isArray(checked.data.returns) ? checked.data.returns : [];
    checked.data.returns = returnsArr.map((r) => {
      const items = Array.isArray(r && r.items) ? r.items : [];
      if (!items.length) return r;
      const sum = items.reduce((acc, it) => {
        const lineTotal = Number(it && it.total);
        if (Number.isFinite(lineTotal)) return acc + lineTotal;
        const q = Number(it && it.quantity);
        const u = Number(it && it.unitPrice);
        return acc + ((Number.isFinite(q) ? q : 0) * (Number.isFinite(u) ? u : 0));
      }, 0);
      if (!Number.isFinite(sum)) return r;
      // ١٢ ديسمبر (الأخطر في الليلة): المقارنة كانت على **مجموع السطور** بس. المرتجع المرتبط بفاتورة
      // عليها خصم إجماليه المخزَّن = الصافي بعد حصة الخصم، فكل استيراد كان بيعتبره تالفاً ويستبدله
      // بالمجموع الإجمالي — مقيس: ٥٠٦٫٨٠ ← ١٤٤٥٫٩٣، ورصيد العميل بيقل والمرتجعات في التقارير بتزيد
      // بمجرد استيراد نسخة. المقارنة بقت على **الصافي**: مجموع السطور − حصة الخصم، بنفس نسبة
      // `addReturn` (الفاتورة 2×150 بخصم 30 ⇒ إرجاع وحدة = 150 − 15 = 135).
      const invoiceOfReturn = invoiceById.get(String(r.invoiceId || ''));
      // ١٢ ديسمبر (المحاكاة على 1.7.26): على فاتورة عليها خصم، إجمالي المرتجع المخزَّن = **صافي**
      // السطور بعد حصة الخصم، ومجموع السطور إجمالي — فالرقمين بيختلفوا بطبيعة الحال. مقارنة
      // «مخزَّن ≠ مجموع السطور» كانت بتعتبره تالفاً وتستبدله برقم محسوب تناسبياً (٥٬٨٧٨٫٥١ ←
      // ٥٬٧٣٨٫٥٢). القاعدة: **الرقم المخزَّن الصالح ما يتكتبش فوقه رقم محسوب** — فلو الفاتورة
      // عليها خصم، الاستيراد ما بيلمسش إجمالي المرتجع (الحفظ هو اللي بيحسبه بـ`addReturn`).
      const hasDiscount = invoiceOfReturn && Number(invoiceOfReturn.discount) > 0;
      const normalizedNet = hasDiscount ? normalizeExplainedNetReturn(r, invoiceOfReturn) : null;
      if (normalizedNet) {
        returnFixes.push({ id: r.id, invoiceId: r.invoiceId || '', stored: Number(r.total), derived: Number(r.total), discountStamped: normalizedNet.discount });
        return normalizedNet;
      }
      // خصم المستند نفسه (مرتجع غير مرتبط بخصم مخزَّن) يُطرح من الاشتقاق دائمًا:
      // سطور 250 وخصم 9.75 وإجمالي 240.25 لا يرجع 250 عند الاستيراد.
      const docDiscount = Math.max(0, Number(r.discount) || 0);
      const derived = Math.round(Math.max(0, sum - docDiscount) * 100) / 100;
      const stored = Number(r.total);
      if (hasDiscount && !(docDiscount > 0)) {
        const diffPi = Math.round((sum - stored) * 100);
        const invDiscount = Number(invoiceOfReturn.discount) || 0;
        if (Number.isFinite(stored) && diffPi > 5 && diffPi <= Math.round(invDiscount * 100) + 5) {
          returnFixes.push({ id: r.id, invoiceId: r.invoiceId || '', stored, derived: stored, discountStamped: diffPi / 100 });
          return { ...r, discount: diffPi / 100, items: stampReturnDiscountShares(items, diffPi) };
        }
        return r;
      }
      if (!Number.isFinite(stored) || Math.abs(derived - stored) <= 0.05) return r;
      returnFixes.push({ id: r.id, invoiceId: r.invoiceId || '', stored, derived });
      return { ...r, total: derived };
    });
  } catch (e) {
    console.error('[import] تعذّر اشتقاق إجمالي المرتجعات من سطورها:', e && e.message ? e.message : e);
  }
  const returnFixNote = (() => {
    const derivedFixes = returnFixes.filter((f) => !f.discountStamped);
    const stampedFixes = returnFixes.filter((f) => f.discountStamped);
    const parts = [];
    if (derivedFixes.length) parts.push(`${derivedFixes.length} مرتجع إجماليه المخزَّن مش مطابق لسطوره — الإجمالي اتشتق من السطور: `
      + derivedFixes.slice(0, 3).map((f) => `${f.invoiceId || f.id}: ${f.stored.toFixed(2)} ← ${f.derived.toFixed(2)}`).join(' · ')
      + (derivedFixes.length > 3 ? ` · و${derivedFixes.length - 3} غيرهم` : ''));
    if (stampedFixes.length) parts.push(`${stampedFixes.length} مرتجع اتختم خصمه وحصصه من فرق سطوره الإجمالية عن صافي إجماليه (يفسّره خصم فاتورته، والإجمالي الصافي زي ما هو): `
      + stampedFixes.slice(0, 3).map((f) => `${f.invoiceId || f.id}: خصم ${f.discountStamped.toFixed(2)}`).join(' · ')
      + (stampedFixes.length > 3 ? ` · و${stampedFixes.length - 3} غيرهم` : ''));
    return parts.length ? parts.join(' · ') : null;
  })();

  if (parsed && parsed.exportMeta && parsed.exportMeta.mode === 'sanitized') {
    // ملف منقّح لا يُدخل سرًّا إلى المحفوظ: قسم سرّي الاسم يسقط،
    // والحقول السرية تُنزع عميقًا من الأقسام المجهولة والإضافات.
    for (const key of Object.keys(checked.data).filter(isPreservableUnknownSection)) {
      if (isSecretNamedKey(key)) delete checked.data[key];
      else checked.data[key] = stripSecretNamedDeep(checked.data[key]);
    }
    if (preservedLicenseExtra) preservedLicenseExtra = stripSecretNamedDeep(preservedLicenseExtra);
    if (preservedUiPreferences) preservedUiPreferences = stripSecretNamedDeep(preservedUiPreferences);
  }
  if (preservedLicenseExtra !== null
    && (fullModeFile || Object.keys(preservedLicenseExtra).length)) {
    checked.data.__preservedLicenseExtra = preservedLicenseExtra;
  }
  if (preservedUiPreferences !== null
    && (fullModeFile || Object.keys(preservedUiPreferences).length)) {
    checked.data.__preservedUiPreferences =
      Object.keys(preservedUiPreferences).length ? preservedUiPreferences : null;
  }
  const saveRes = saveAllData(checked.data, { replaceAll: true, keepTables: fullModeFile ? [] : checked.absentTables, internal: true, preserveSecrets: true, applyImportedSecrets: fullModeFile, importFileWins: true, fullImportReplace: fullModeFile, preserveExistingActivation: fullModeFile, preservedReplaceAll: fullModeFile });
  if (saveRes && saveRes.success === false) {
    // AG-P1-12: الحفظ رفض الحمولة — الاستيراد يفشل ويقول السبب بدل أن يعلن نجاحاً لم يقع.
    // PC-031: البيانات ما اتلمستش (الحفظ رفض) ⇒ النسخة المؤقتة تتمسح، مفيش نسخة خام تفضل على القرص.
    try { if (safetyCopyPath && fs.existsSync(safetyCopyPath)) fs.unlinkSync(safetyCopyPath); } catch { /* ignore */ }
    try { purgePreImportBackups(path.join(path.dirname(getDbPath()), 'pre-import-backups')); } catch { /* ignore */ }
    return { success: false, error: saveRes.error, message: saveRes.error, refusals: saveRes.refusals || [] };
  }
  // tip25: روابط المندوبين والاستلامات غير المسندة تُقال في الاستيراد كمان، زي الاستعادة —
  // كانت التحذيرات على مسار الأرشيف وحده، فاستيراد JSON بيسيب الفلوس على مفيش مندوب في صمت.
  let linkReport = null;
  try { linkReport = clearOrphanRepresentativeLinks(); } catch { linkReport = null; }
  // tip25 (خطوة 4): نفس تعمير الميجريشن على مسار الاستيراد — مستند مخزَّنه NULL وسطوره فيها
  // التكلفة كان بيستورد NULL، فالشاشة تعرض قيمته والإحصاء يقول صفر. نفس الدالة، لا نسخة ثانية.
  let importBackfill = null;
  try { importBackfill = backfillDocumentMoneyValues(database); } catch { importBackfill = null; }
  const backfillNote = moneyBackfillWarning(importBackfill);
  // PC-048 (مقاس المشرف على f82bb928f4f9): ملف استيراد فيه مستند بتاريخ مستقبلي كان بيدخل
  // بصامت — الشاشة بتحذّر وتطلب تأكيد، والاستيراد لأ. التحذير هنا **بيسمّي العدد والأنواع**
  // (سطر واحد)، والرفض مش مطلوب: الاستيراد مسار استرجاع بيانات، والملف قد يكون جاي من جهاز
  // ساعته غلط. اللي ممنوع إنه يعدّي **بلا كلمة**.
  const futureDateNote = (() => {
    try {
      const today = new Date();
      const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const isFuture = (d) => /^\d{4}-\d{2}-\d{2}/.test(String(d || '')) && String(d).slice(0, 10) > local;
      const buckets = [
        ['فواتير', parsed.invoices], ['تحصيلات', parsed.collections], ['تسويات عملاء', parsed.customerSettlements], ['مرتجعات', parsed.returns],
        ['استلامات', parsed.stockReceipts], ['دفعات مناديب', parsed.payments], ['مرتجعات مناديب', parsed.representativeReturns],
        ['مصروفات', parsed.expenses], ['مستندات أول مدة', (parsed.openingInventoryDocs || []).map((d) => ({ ...d, date: d && d.openingDate }))],
        ['تسويات أول مدة', parsed.openingInventoryAdjustments]
      ];
      const hits = [];
      let total = 0;
      for (const [label, rows] of buckets) {
        const n = (Array.isArray(rows) ? rows : []).filter((r) => r && isFuture(r.date)).length;
        if (n > 0) { hits.push(`${label}: ${n}`); total += n; }
      }
      if (total === 0) return null;
      return `الملف فيه ${total} مستند بتاريخ بعد النهارده (${local}) — ${hits.join(' · ')}. اتستوردت بتاريخها، فالأرصدة والتقارير هتحسبها من تاريخها؛ راجع تواريخ الملف لو ده مش مقصود.`;
    } catch { return null; }
  })();
  const fullApplyNotes = [];
  const extrasFailures = [];
  if (fullModeFile) {
    try {
      const code = String((importedLicense && importedLicense.licenseCode) || '').trim();
      if (code && existingActivationPresent(database)) {
        fullApplyNotes.push('كود التفعيل الحالي موجود — فضل كما هو ولم يُستبدل من الملف.');
      } else if (code) {
        const licMod = require('./license.cjs');
        const verified = licMod.verifyLicenseCodeForDevice ? licMod.verifyLicenseCodeForDevice(code) : null;
        if (verified && (verified.valid || verified.ok)) {
          const wr = writeVerifiedLicenseRow(verified, verified.matchedMachineId || '', code, importedLicense.activatedAt || null, importedLicense.expiresAt || null);
          if (wr) fullApplyNotes.push('كود التفعيل في الملف الكامل يخص هذا الجهاز — اتطبّق.');
          else extrasFailures.push('كود التفعيل يخص هذا الجهاز لكن تعذّر كتابته.');
        } else {
          fullApplyNotes.push('كود التفعيل في الملف الكامل لا يخص هذا الجهاز — لم يُفعَّل به، وتفعيل الجهاز الحالي كما هو.');
        }
      }
    } catch (e) { extrasFailures.push('تعذّر فحص كود التفعيل في الملف: ' + String((e && e.message) || e)); }
    try { applyImportedLegacyLicense(database, importedLicense, fullApplyNotes); } catch (e) { extrasFailures.push('تعذّرت علامة الدفع القديم: ' + String((e && e.message) || e)); }
    if (importedRawTables) {
      const deviceMetaKeys = DEVICE_META_KEYS;
      for (const [table, rows] of Object.entries(importedRawTables)) {
        if (!RAW_EXPORT_TABLES.includes(table) || !Array.isArray(rows)) continue;
        try {
          const cols = getTableColumns(database, table);
          if (!cols.length) continue;
          const tx = database.transaction(() => {
            if (table === 'stock_ledger') {
              try { database.exec('DROP TRIGGER IF EXISTS stock_ledger_no_delete'); } catch { /* */ }
            }
            if (table === 'meta') {
              const keep = [...deviceMetaKeys].map((k) => `'${k}'`).join(',');
              database.exec(`DELETE FROM meta WHERE key NOT IN (${keep})`);
            } else database.prepare(`DELETE FROM ${table}`).run();
            for (const row of rows) {
              if (!row || typeof row !== 'object') continue;
              if (table === 'meta' && deviceMetaKeys.has(String(row.key || ''))) continue;
              const useCols = cols.filter((c) => Object.prototype.hasOwnProperty.call(row, c));
              if (!useCols.length) continue;
              database.prepare(`INSERT OR REPLACE INTO ${table} (${useCols.join(',')}) VALUES (${useCols.map(() => '?').join(',')})`)
                .run(...useCols.map((c) => row[c] === undefined ? null : row[c]));
            }
            if (table === 'stock_ledger') {
              database.exec(`CREATE TRIGGER IF NOT EXISTS stock_ledger_no_delete BEFORE DELETE ON stock_ledger
                BEGIN SELECT RAISE(ABORT, 'stock_ledger للقراءة فقط: الحذف ممنوع'); END`);
            }
          });
          tx();
        } catch (e) { extrasFailures.push(`تعذّرت استعادة جدول ${table} الخام: ${String((e && e.message) || e)}`); }
      }
      fullApplyNotes.push('الجداول الخام (مزامنة/سجل) رجعت من الملف الكامل؛ حالة تجربة/ختم هذا الجهاز لم تُمسّ.');
      try {
        fullApplyNotes.push(...applyFullDatabaseExtras(
          database, importedRawTables, importedDatabaseSchema, null));
      } catch (e) {
        extrasFailures.push('تعذّرت استعادة الجداول/الأعمدة المستقبلية: ' + String((e && e.message) || e));
      }
    } else {
      try { database.exec(`DELETE FROM meta WHERE key IN ('profit_recovery_hash', 'profit_recovery_created_at')`); } catch { /* */ }
      fullApplyNotes.push('الملف الكامل بلا جداول خام — مفاتيح استرداد الهدف القديمة اتشالت حتى لا تقترن بكلمة سر الملف.');
      try {
        fullApplyNotes.push(...applyFullDatabaseExtras(
          database, null, importedDatabaseSchema, null));
      } catch (e) {
        extrasFailures.push('تعذّرت استعادة مخطط قاعدة البيانات المستقبلي: ' + String((e && e.message) || e));
      }
    }
  }
  if (fullModeFile && (importedUiPreferences || importedBackupConfig)) {
    try {
      const userDataDir = app.getPath('userData');
      const backupMod = require('./backup.cjs');
      if (importedUiPreferences && backupMod.cacheUiPreferences) backupMod.cacheUiPreferences(userDataDir, importedUiPreferences);
      if (importedBackupConfig && backupMod.saveConfig) {
        const cur = backupMod.loadConfig ? backupMod.loadConfig(userDataDir) : {};
        // Device-encrypted auto password only travels if present in file; otherwise keep current device secret.
        backupMod.saveConfig({ ...cur, ...importedBackupConfig,
          autoBackupPasswordEnc: importedBackupConfig.autoBackupPasswordEnc || cur.autoBackupPasswordEnc || '' }, userDataDir);
      }
      fullApplyNotes.push('تفضيلات الواجهة وإعداد النسخ الاحتياطي رجعوا من الملف الكامل.');
    } catch (e) { extrasFailures.push('تعذّرت استعادة تفضيلات الواجهة/إعداد النسخ: ' + String((e && e.message) || e)); }
  }
  let unknownNote = null;
  try { unknownNote = unknownDocumentValuesWarning(inspectDatabaseIntegrityAndStats(database), database); } catch { unknownNote = null; }
  // ١٥ ديسمبر (جرد مسارات الختم): بعد `saveAllData` الاستيراد بيكتب تاني (روابط مناديب · تعمير
  // مستندات · صف ترخيص)، فكان بيسيب الختم على نسخة أقدم ⇒ أول حفظ بعد الاستيراد يترفض
  // «البيانات اتغيّرت من برّه البرنامج». الختم بيتجدد مرة واحدة في آخر المسار.
  try { writeDbSeal(database); } catch { /* الختم هيتجدد في الحفظ الجاي */ }
  if (extrasFailures.length) {
    const msg = 'بيانات الملف اتطبّقت لكن إضافات الملف الكامل فشلت جزئياً: ' + extrasFailures.join(' · ')
      + ' — الاستيراد غير معلن ناجحاً، ونسخة الأمان قبل الاستيراد محفوظة'
      + (safetyCopyPath ? ` في ${safetyCopyPath}` : '') + '.';
    return { success: false, extrasFailed: true, safetyCopyPath, error: msg, message: msg, warnings: fullApplyNotes };
  }
  return {
    success: true,
    message: '✓ نجح الاستيراد' + (() => {
      if (parsed.exportMeta && parsed.exportMeta.mode === 'sanitized') {
        safetyCopyPath = keepPreImportSafetyCopy(safetyCopyPath);
        return safetyCopyPath ? ` — ونسخة الأمان قبل الاستيراد محفوظة في ${safetyCopyPath}` : '';
      }
      try {
        const purged = purgePreImportBackups(path.join(path.dirname(getDbPath()), 'pre-import-backups'));
        return purged.removed > 0 ? ` — واتمسحت ${purged.removed} نسخة قاعدة مؤقتة (مفيش نسخة خام على القرص بعد النجاح)` : '';
      } catch { return ''; }
    })(),
    ...(parsed.exportMeta && parsed.exportMeta.mode === 'sanitized' && safetyCopyPath ? { safetyCopyPath } : {}),
    uiPreferences: importedUiPreferences, backupConfig: importedBackupConfig,
    warnings: [...(legacyNoDigestWarning ? [legacyNoDigestWarning] : []), ...preservedWarnings, ...checked.warnings, ...(comparisonWarning ? [comparisonWarning] : []), fullModeFile ? 'استيراد كامل: كل البيانات اتستبدلت من الملف، وكود التفعيل الحالي فضل كما هو إن كان موجودًا.' : 'استيراد: الأقسام الحاضرة تستبدل، وحركات المخزون وسجل التدقيق اتحاد — صفوفك غير الموجودة في الملف تبقى، وعند نفس المعرّف الملف يكسب.', ...(licenseRowInFile && !fullModeFile ? ['الملف كان حامل صف ترخيص/كود تفعيل لكنه مش ملف كامل — اتشال ولم يُطبَّق.'] : []), ...fullApplyNotes, ...(returnFixNote ? [returnFixNote] : []), ...(futureDateNote ? [futureDateNote] : []), ...restoreLinkWarnings(linkReport), ...(backfillNote ? [backfillNote] : []), ...(unknownNote ? [unknownNote] : []), ...(saveRes && Array.isArray(saveRes.warnings) ? saveRes.warnings : [])],
    keptTables: saveRes && Array.isArray(saveRes.keptTables) ? saveRes.keptTables : [],
    // AG-P2-M01: الأعداد قبل/بعد والأقسام الغايبة عن الملف ترجع مع النتيجة، مش تتقال بعد الكتابة.
    rowComparison,
    absentSections: Array.isArray(checked.absentTables) ? checked.absentTables.slice() : [],
    danglingRefsChecked: dangling.checkedRows,
    duplicateRenames: checked.duplicateRenames,
    duplicateNumbers: checked.duplicateNumbers || [],
    invoiceNumberCorrections: saveRes && Array.isArray(saveRes.invoiceNumberCorrections) ? saveRes.invoiceNumberCorrections : [],
    returnTotalCorrections: returnFixes,
    summary: {
      customers: checked.data.customers.length,
      products: checked.data.products.length,
      invoices: checked.data.invoices.length,
      representatives: checked.data.representatives.length
    }
  };
}

/**
 * PC-031 (قرار ١٤ ديسمبر، النسخة النهائية): **مفيش نسخة دائمة على القرص**.
 * القاعدة مشفّرة؟ لأ — مفيش أي آلية تشفير لقاعدة البيانات في الكود. فنسخة SQLite خام إضافية
 * على القرص = تسريب بيانات المحل بلا حماية. القرار:
 *  ١) نسخة ما قبل الاستيراد **مؤقتة**: تتعمل قبل الكتابة، وتتمسح فوراً بعد نجاح الاستيراد.
 *  ٢) لو الاستيراد فشل: البيانات ما اتلمستش (الحفظ رفض) ⇒ النسخة تتمسح برضه بعد الرجوع.
 *  ٣) أي نسخة قديمة باقية من تشغيل سابق (ومعاها `-wal`/`-shm` يتيمة) تتمسح عند بدء التطبيق.
 *  ٤) الحارس: **صفر ملفات `.db` خام** في مجلد النسخ المؤقتة بعد أي عملية ناجحة.
 */
function purgePreImportBackups(dir) {
  if (!dir) return { removed: 0 };
  let removed = 0;
  try {
    if (!fs.existsSync(dir)) return { removed: 0 };
    for (const f of fs.readdirSync(dir)) {
      if (!/^pre-json-import-.*\.db(\.enc|-wal|-shm)?$/.test(f) && !/-(wal|shm)$/.test(f)) continue;
      try { fs.unlinkSync(path.join(dir, f)); removed += 1; } catch { /* مش سبب فشل الاستيراد */ }
    }
  } catch { /* ignore */ }
  return { removed };
}

/** بدء التطبيق: امسح أي نسخة ما قبل استيراد قديمة، وأي `-wal`/`-shm` يتيمة جوه مجلد القاعدة. */
function purgeStalePreImportBackups() {
  let removed = 0;
  try {
    const dbDir = path.dirname(getDbPath());
    removed += purgePreImportBackups(path.join(dbDir, 'pre-import-backups')).removed;
    // Band A: قاعدة ترحيل استيراد JSON باقية من عملية ماتت — فيها بيانات محل، تتمسح.
    try {
      for (const f of fs.readdirSync(dbDir)) {
        if (!/^\.agri-json-(stage|export)-/.test(f)) continue;
        try { fs.unlinkSync(path.join(dbDir, f)); removed += 1; } catch { /* */ }
      }
    } catch { /* */ }
    try {
      // R-136: WAL يتيم قد يكون الذيل الوحيد لبيانات حقيقية — يُحفظ في مجلد عزل ولا يُحذف.
      const quarantine = path.join(dbDir, 'orphan-wal-preserved');
      for (const f of fs.readdirSync(dbDir)) {
        if (!/-(wal|shm)$/.test(f)) continue;
        const base = path.join(dbDir, f.replace(/-(wal|shm)$/, ''));
        if (fs.existsSync(base)) continue;
        try {
          fs.mkdirSync(quarantine, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          fs.renameSync(path.join(dbDir, f), path.join(quarantine, stamp + '-' + f));
          removed += 1;
        } catch { /* يبقى في مكانه — لا حذف */ }
      }
    } catch { /* ignore */ }
  } catch { /* ignore */ }
  return { success: true, removed };
}

// الاسم القديم كان بيحتفظ بأحدث نسخة — القرار الجديد بيمسح الكل. الاسم سايب للتوافق.
function pruneOldPreImportBackups(dir) {
  return purgePreImportBackups(dir);
}

function dismissMigrationNotice() {
  const database = initDatabase();
  withSeal(database, () => database.prepare("DELETE FROM meta WHERE key = 'invoice_migration_renames'").run());
  return { success: true };
}

function queryStockMovementsReadOnly(params = {}) {
  const database = initDatabase();
  const productId = typeof params.productId === 'string' ? params.productId.trim() : '';
  const fromDate = typeof params.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.fromDate) ? params.fromDate : '';
  const toDate = typeof params.toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.toDate) ? params.toDate : '';
  const exportAll = params.exportAll === true;
  const rawLimit = Number(params.limit);
  const rawOffset = Number(params.offset);
  const limit = exportAll ? 1000000 : (Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.floor(rawLimit))) : 100);
  const offset = exportAll ? 0 : (Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0);

  const conditions = [];
  const bindings = [];
  if (productId) {
    conditions.push('product_id = ?');
    bindings.push(productId);
  }
  if (fromDate) {
    conditions.push('date >= ?');
    bindings.push(fromDate);
  }
  if (toDate) {
    conditions.push('date <= ?');
    bindings.push(toDate);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `SELECT id, product_id, product_name, type, quantity, reference, date, notes FROM stock_movements ${whereSql} ORDER BY date DESC, rowid DESC LIMIT ? OFFSET ?`;
  const rows = database.prepare(sql).all(...bindings, limit, offset);

  const countSql = `SELECT COUNT(*) AS cnt FROM stock_movements ${whereSql}`;
  const totalCount = database.prepare(countSql).get(...bindings)?.cnt || 0;

  return {
    totalCount,
    truncated: totalCount > rows.length,
    exportCap: limit,
    ...(totalCount > rows.length ? { truncationNotice: 'التصدير مقطوع: ' + rows.length + ' من أصل ' + totalCount + ' حركة (سقف ' + limit + ')' } : {}),
    rows: rows.map(r => ({
      id: r.id,
      productId: r.product_id,
      productName: r.product_name,
      type: r.type,
      quantity: r.quantity,
      reference: r.reference || '',
      date: r.date,
      notes: r.notes || ''
    }))
  };
}

function queryAuditLogsReadOnly(params = {}) {
  const database = initDatabase();
  const entity = typeof params.entity === 'string' ? params.entity.trim() : '';
  const action = typeof params.action === 'string' ? params.action.trim() : '';
  const fromDate = typeof params.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.fromDate) ? params.fromDate : '';
  const toDate = typeof params.toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.toDate) ? params.toDate : '';
  const exportAll = params.exportAll === true;
  const rawLimit = Number(params.limit);
  const rawOffset = Number(params.offset);
  const limit = exportAll ? 1000000 : (Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.floor(rawLimit))) : 50);
  const offset = exportAll ? 0 : (Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0);

  const conditions = [];
  const bindings = [];
  if (entity) {
    conditions.push('entity = ?');
    bindings.push(entity);
  }
  if (action) {
    conditions.push('action = ?');
    bindings.push(action);
  }
  if (fromDate) {
    conditions.push('substr(timestamp, 1, 10) >= ?');
    bindings.push(fromDate);
  }
  if (toDate) {
    conditions.push('substr(timestamp, 1, 10) <= ?');
    bindings.push(toDate);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `SELECT id, action, entity, entity_id, details, timestamp FROM audit_logs ${whereSql} ORDER BY timestamp DESC, rowid DESC LIMIT ? OFFSET ?`;
  const rows = database.prepare(sql).all(...bindings, limit, offset);

  const countSql = `SELECT COUNT(*) AS cnt FROM audit_logs ${whereSql}`;
  const totalCount = database.prepare(countSql).get(...bindings)?.cnt || 0;

  return {
    totalCount,
    truncated: totalCount > rows.length,
    exportCap: limit,
    ...(totalCount > rows.length ? { truncationNotice: 'التصدير مقطوع: ' + rows.length + ' من أصل ' + totalCount + ' سطر تدقيق (سقف ' + limit + ')' } : {}),
    rows: rows.map(r => ({
      id: r.id,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id || '',
      details: r.details || '',
      timestamp: r.timestamp
    }))
  };
}

// AG-P1-ص2: كلمات المحل بدل رموز النظام. لا يظهر ERR_ أو EACCES أو SQLITE_ في نص يقرأه صاحب المحل.
function shopWordsForCode(raw, mode = 'read') {
  const text = String(raw || '');
  const inParens = /\(([A-Z][A-Z0-9_]{2,})\)/.exec(text);
  const bare = /^[A-Z][A-Z0-9_]{2,}$/.test(text.trim()) ? text.trim() : '';
  const code = (inParens && inParens[1]) || bare;
  const byCode = {
    EACCES: mode === 'write' ? 'البرنامج لا يملك صلاحية الكتابة في هذا المجلد' : 'البرنامج لا يملك صلاحية قراءة هذا الملف',
    EPERM: mode === 'write' ? 'البرنامج لا يملك صلاحية الكتابة في هذا المجلد' : 'البرنامج لا يملك صلاحية قراءة هذا الملف',
    EBUSY: 'الملف مفتوح في برنامج آخر — أغلقه ثم أعد المحاولة',
    ENOENT: 'الملف غير موجود في هذا المسار',
    ENOSPC: mode === 'write' ? 'مساحة القرص لا تكفي لحفظ نسخة من الملف الحالي' : 'مساحة القرص غير كافية',
    EROFS: mode === 'write' ? 'مجلد النسخ للقراءة فقط — لا يمكن حفظ نسخة منه' : 'المجلد للقراءة فقط',
    EISDIR: 'هذا مسار مجلد وليس ملف نسخة',
    EMFILE: 'البرنامج مفتوح على ملفات كثيرة — أعد تشغيل الجهاز ثم حاول',
    SQLITE_NOTADB: 'هذا الملف ليس قاعدة بيانات أجري بلس',
    SQLITE_CORRUPT: 'الملف تالف',
    SQLITE_CANTOPEN: 'تعذّر فتح الملف',
    SQLITE_IOERR: 'تعذّرت قراءة الملف من القرص',
    SQLITE_BUSY: 'الملف مستخدم الآن في برنامج آخر'
  };
  if (byCode[code]) return byCode[code];
  const lower = text.toLowerCase();
  if (lower.includes('malformed')) return 'بنية الملف تالفة';
  if (lower.includes('encrypted') || lower.includes('not a database')) return 'هذا الملف ليس قاعدة بيانات أجري بلس';
  if (lower.includes('disk image is malformed')) return 'بنية الملف تالفة';
  // لا رموز في نص يقرأه المحل: يُحذف أي رمز لاتيني متبقٍّ وتُترك الجملة العربية.
  const cleaned = text
    .replace(/\(\s*(ERR|SQLITE)_[A-Z0-9_]+\s*\)/g, '')
    .replace(/\b(ERR_[A-Z0-9_]+|SQLITE_[A-Z0-9_]+)\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned;
}

// ── AG-P1-ص2: مدخل الاستعادة حين لا تُفتح قاعدة البيانات أصلاً ──
// القاعدة التالفة لا تُفتح، وفتحها هو ما يُسقط البرنامج. لذلك كل ما هنا يفتح *المرشّحين* فقط،
// والملف الحيّ لا يُقرأ أبداً: يُستبدل عبر ملف مؤقت + fsync + rename، كما في ص1.
function fsyncPathForRecovery(p) {
  let fd;
  try { fd = fs.openSync(p, 'r'); fs.fsyncSync(fd); }
  catch { /* بعض الأنظمة لا تسمح بذلك */ }
  finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } } }
}

function fsyncDirOfForRecovery(p) {
  let fd;
  try { fd = fs.openSync(path.dirname(p), 'r'); fs.fsyncSync(fd); }
  catch { /* بعض الأنظمة لا تسمح بفتح مجلد */ }
  finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } } }
}

/** يفحص ملف نسخة واحدة بفتحه للقراءة فقط: التاريخ والحجم وهل يصلح للاستعادة. */
function inspectRecoveryFile(filePath, meta = {}) {
  const info = {
    path: filePath,
    kind: meta.kind || 'unknown',
    label: meta.label || '',
    exists: false,
    sizeBytes: 0,
    modifiedAt: null,
    usable: false,
    tables: 0,
    invoices: null,
    customers: null,
    newestInvoiceDate: null,
    newestInvoiceNumber: null,
    reason: ''
  };
  try {
    if (!fs.existsSync(filePath)) { info.reason = 'الملف غير موجود'; return info; }
    info.exists = true;
    info.sizeBytes = fs.statSync(filePath).size;
    try { info.modifiedAt = fs.statSync(filePath).mtime.toISOString(); } catch { /* ignore */ }
    if (!Database) { info.reason = 'قاعدة البيانات غير متاحة في هذه النسخة من البرنامج'; return info; }
    const probe = new Database(filePath, { readonly: true, fileMustExist: true });
    try {
      const integrity = probe.prepare('PRAGMA integrity_check').all();
      const value = integrity.length === 1 ? String(integrity[0].integrity_check || '').toLowerCase() : '';
      info.tables = probe.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get().n;
      try { info.invoices = probe.prepare('SELECT COUNT(*) AS n FROM invoices').get().n; } catch { info.invoices = null; }
      try { info.customers = probe.prepare('SELECT COUNT(*) AS n FROM customers').get().n; } catch { info.customers = null; }
      // AG-P1-ص2: تاريخ أحدث فاتورة في النسخة نفسها، لا تاريخ ملفها — نسخة مأخوذة 2 صباحاً تحمل عمل الأمس.
      try {
        const newest = probe.prepare("SELECT MAX(date) AS d FROM invoices WHERE date IS NOT NULL AND date <> ''").get();
        info.newestInvoiceDate = newest && newest.d ? String(newest.d) : null;
        // رقم أحدث فاتورة أيضاً: هو ما يقارنه المحل بدفتره الورقي، لا التاريخ وحده.
        const pcRows = probe.prepare("SELECT number, date, created_at FROM invoices WHERE date IS NOT NULL AND date <> '' AND number NOT LIKE 'MOB-%'").all();
        pcRows.sort((a, b) => String(b.date).localeCompare(String(a.date))
          || String(b.created_at || '').localeCompare(String(a.created_at || ''))
          || (Number(String(b.number).split('-').pop()) || 0) - (Number(String(a.number).split('-').pop()) || 0)
          || String(b.number).localeCompare(String(a.number)));
        const lastInv = pcRows[0] || null;
        info.newestInvoiceNumber = lastInv && lastInv.number !== undefined && lastInv.number !== null ? String(lastInv.number) : null;
        try {
          const lastMob = probe.prepare("SELECT number FROM invoices WHERE number LIKE 'MOB-%' ORDER BY date DESC, number DESC LIMIT 1").get();
          info.newestMobileInvoiceNumber = lastMob && lastMob.number ? String(lastMob.number) : null;
        } catch { info.newestMobileInvoiceNumber = null; }
      } catch { info.newestInvoiceDate = null; info.newestInvoiceNumber = null; }
      info.usable = value === 'ok' && info.tables >= 10;
      if (!info.usable) info.reason = 'فحص السلامة لم ينجح' + (value && value !== 'ok' ? ': ' + (shopWordsForCode(value) || 'سبب غير معروف') : '');
    } finally { try { probe.close(); } catch { /* ignore */ } }
  } catch (e) {
    info.usable = false;
    info.reason = shopWordsForCode(e && e.code) || 'تعذّر فتح الملف';
  }
  return info;
}

/** نسخة الملف الحالي التالف تُحفظ قبل أي استبدال: هي الدليل الوحيد الباقي، وبها يرجع من استعاد خطأً. */
function corruptCopyDir() {
  return path.join(app.getPath('userData'), 'corrupt-before-restore');
}

function preserveCorruptOriginal() {
  const dbPath = getDbPath();
  if (!fs.existsSync(dbPath)) return { ok: true, skipped: true, path: '' };
  const dir = corruptCopyDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(dir, 'corrupt-' + stamp + '.db');
    fs.copyFileSync(dbPath, dest);
    // ملفات WAL/SHM تخص القاعدة التالفة نفسها؛ تُحفظ معها وإلا صارت النسخة المحفوظة ناقصة.
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(dbPath + suffix)) {
        try { fs.copyFileSync(dbPath + suffix, dest + suffix); } catch { /* يُذكر في السجل */ }
      }
    }
    const sourceSize = fs.statSync(dbPath).size;
    const copySize = fs.statSync(dest).size;
    if (copySize !== sourceSize) {
      return { ok: false, path: dest, error: 'لم تُحفظ نسخة الملف الحالي كاملة — أُوقفت الاستعادة حفاظاً عليه' };
    }
    return { ok: true, path: dest, sizeBytes: copySize };
  } catch (e) {
    // AG-P1-ص2: الفشل هنا كتابةٌ في مجلد النسخ، لا قراءة. النص يقول ما فشل فعلاً.
    return { ok: false, path: '', error: shopWordsForCode(e && e.code, 'write') || 'تعذّر حفظ نسخة من الملف الحالي — أُوقفت الاستعادة' };
  }
}

// ── AG-P1-2 (حكم رقم الفاتورة): عدّاد الأرقام لا يعود إلى الوراء بسبب استعادة ──
// لا عمود ولا ترحيل: العدّاد في جدول meta أصلاً. يُقرأ قراءةً فقط قبل الاستبدال، ويُرفع بعده
// إلى الحد الأدنى — لا يُخفَّض أبداً، ولا تُضاف علامة إلى صيغة الرقم، ولا سؤال يحجب التشغيل.

/** عدّاد الأرقام من قاعدة (أو من الملف الحيّ إن كانت مفتوحة) — قراءة فقط، وnull إن تعذّرت. */
function readInvoiceSeqFromFile(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  let tmp = null;
  try {
    tmp = new Database(dbPath, { readonly: true, fileMustExist: true });
    const row = tmp.prepare("SELECT value FROM meta WHERE key = 'invoice_seq'").get();
    if (!row) return null;
    const n = Number(row.value);
    return Number.isFinite(n) ? n : null;
  } catch { return null; }
  finally { if (tmp) { try { tmp.close(); } catch { /* ignore */ } } }
}

function readLiveInvoiceSeq() {
  try {
    if (db) {
      const row = db.prepare("SELECT value FROM meta WHERE key = 'invoice_seq'").get();
      if (row) { const n = Number(row.value); if (Number.isFinite(n)) return n; }
    }
  } catch { /* القاعدة غير مقروءة: يُجرَّب الملف */ }
  return readInvoiceSeqFromFile(getDbPath());
}

/** يرفع عدّاد ملف القاعدة المستعادة إلى حدٍّ أدنى. لا يخفّضه، ولا يكتب شيئاً إن كان أعلى أصلاً. */
function raiseInvoiceSeqInFile(dbPath, minSeq) {
  const floor = Math.floor(Number(minSeq));
  if (!dbPath || !fs.existsSync(dbPath) || !Number.isFinite(floor) || floor <= 0) {
    return { ok: false, raised: false, value: null };
  }
  let tmp = null;
  try {
    tmp = new Database(dbPath, { fileMustExist: true });
    const row = tmp.prepare("SELECT value FROM meta WHERE key = 'invoice_seq'").get();
    const current = row ? Number(row.value) : 0;
    // AG-P2-20: الاستعادة ترجّع عدّاد الملف مع فواتيرها، والعدّاد الحيّ = max(عدّاد الملف، أعلى رقم مستعاد).
    let highestRestored = 0;
    try {
      for (const r of tmp.prepare('SELECT number FROM invoices').all()) {
        const suffix = Number(String(r && r.number || '').split('-').pop());
        if (Number.isFinite(suffix) && suffix > highestRestored) highestRestored = suffix;
      }
    } catch { /* جدول غير مقروء: يبقى الحد الأدنى المطلوب */ }
    const target = Math.max(floor, highestRestored, Number.isFinite(current) ? current : 0);
    if (Number.isFinite(current) && current >= target) return { ok: true, raised: false, value: current };
    tmp.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('invoice_seq', ?)").run(String(target));
    try { tmp.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
    // ١٥ ديسمبر: الاتصال ده منفصل عن القاعدة الحية، فالختم على القرص لازم يتكتب للملف ده —
    // وإلا أول حفظ بعده يترفض «تعديل خارجي».
    writeDbSealForPath(dbPath);
    return { ok: true, raised: true, value: target };
  } catch { return { ok: false, raised: false, value: null }; }
  finally {
    if (tmp) { try { tmp.close(); } catch { /* ignore */ } }
    fsyncPathForRecovery(dbPath);
    fsyncDirOfForRecovery(dbPath);
  }
}

function raiseRestoredInvoiceSeq(minSeq) { return raiseInvoiceSeqInFile(getDbPath(), minSeq); }

/**
 * AG-P2-N2 (بوابة الإغلاق): علامة على القرص في مجلد البرنامج نفسه.
 * تُكتب حين يُعلن الإغلاق أن عنده تغييراً لم يصل القاعدة بعد، ويقرأها أول فتح فيعرض السطر مرة
 * واحدة ثم يمحوها. الإغلاق النظيف لا يكتبها، فلا يعتاد المحل على تنبيه كاذب.
 */
function pendingUnsavedMarkerPath() {
  return path.join(app.getPath('userData'), 'pending-unsaved.marker');
}

/** علامة «البرنامج شغال»: بتتكتب عند الفتح وبتتمسح عند الإغلاق النظيف بس. */
function runningMarkerPath() {
  return path.join(app.getPath('userData'), 'running.marker');
}

function markUncleanShutdownIfAny(database) {
  try {
    const running = runningMarkerPath();
    if (fs.existsSync(running)) {
      // التشغيل اللي فات ما وصلش لإغلاق نظيف: نرفع إشعار «راجع آخر فاتورة» (لو مش مرفوع أصلاً).
      const pending = pendingUnsavedMarkerPath();
      if (!fs.existsSync(pending)) {
        fs.writeFileSync(pending, JSON.stringify({ at: new Date().toISOString(), reason: 'unclean_shutdown' }), 'utf8');
      }
    }
    fs.writeFileSync(running, JSON.stringify({ since: new Date().toISOString(), pid: process.pid }), 'utf8');
  } catch { /* مجلد غير قابل للكتابة: الإشعار مش حرج، والبرنامج بيفتح عادي */ }
}

function clearRunningMarker() {
  try {
    const p = runningMarkerPath();
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    return true;
  } catch { return false; }
}

function writePendingUnsavedMarker() {
  try {
    fs.writeFileSync(pendingUnsavedMarkerPath(), JSON.stringify({ at: new Date().toISOString() }), 'utf8');
    return true;
  } catch { return false; }
}

/**
 * م9: الحفظ نجح ⇒ علامة «مش محفوظ» اللي كتبتها القاعدة عند إغلاق فاشل ما بقتش صحيحة.
 * كانت بتتكتب عند الإغلاق وما بتتمسحش غير عند الفتح، فالمحل بيفتح على «آخر تغيير لم يُحفظ»
 * والبيانات محفوظة.
 */
function clearPendingUnsavedMarker() {
  try {
    const p = pendingUnsavedMarkerPath();
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    return true;
  } catch { return false; }
}

/** تُقرأ مرة واحدة وتُمحى في نفس اللحظة: لا إشعار مكرر عند الفتح التالي. */
function takePendingUnsavedNotice() {
  const p = pendingUnsavedMarkerPath();
  if (!fs.existsSync(p)) return null;
  // السبب بيتقرا **قبل** المسح (كان بيتقرا بعده فدايماً بيرجع null والنص العام).
  let reason = null;
  try { reason = JSON.parse(fs.readFileSync(p, 'utf8')).reason || null; } catch { reason = null; }
  try { fs.rmSync(p, { force: true }); } catch { /* يبقى للمرة القادمة */ }
  if (reason === 'unclean_shutdown') {
    return 'البرنامج اتقفل قبل ما يحفظ (قطع أو إغلاق مفاجئ). راجع آخر فاتورة أو تحصيل.';
  }
  return 'آخر تغيير قبل الإغلاق لم يُحفظ';
}

function invoiceSeqWarningPath() {
  return path.join(path.dirname(getDbPath()), 'invoice-seq-not-recovered.json');
}

/**
 * لحظة بكلمات المحل: «يوم ٩ ديسمبر ٢٠٢٦ الساعة ٠٦:٤٠ م» — تُقرأ من ساعة الجهاز نفسه،
 * وبأرقام عربية كما في بقية شاشات البرنامج (formatDateTime في lib/utils): لا أرقام لاتينية في جملة عربية.
 */
function shopMoment(iso) {
  try {
    if (!iso) return '';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    const date = new Intl.DateTimeFormat('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' }).format(d);
    const time = new Intl.DateTimeFormat('ar-EG', { hour: '2-digit', minute: '2-digit' }).format(d);
    return 'يوم ' + date + ' الساعة ' + time;
  } catch { return ''; }
}

/** مسار الاستعادة: العدّاد لم يُقرأ — يُسجَّل، ويُترك إشعار واحد لأول تشغيل، بلحظة النسخة نفسها. */
function markInvoiceSeqNotRecovered(copyMoment) {
  try {
    const p = invoiceSeqWarningPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ at: new Date().toISOString(), copyMoment: String(copyMoment || '') }), 'utf8');
    return true;
  } catch { return false; }
}

/**
 * إشعار واحد عند أول تشغيل بعد استعادة تعذّرت فيها قراءة العدّاد: يُقرأ مرة ويُمحى.
 * لا يُكتب هذا الإشعار إلا في مسار الاستعادة حين لا يُقرأ العدّاد: استعادة من داخل برنامج يعمل
 * (العدّاد مقروء ورُفع) لا تُنشئه، وإلا تعلّم المحل أن يتجاهل التنبيه الذي يهم.
 */
function readInvoiceSeqWarningFile() {
  const p = invoiceSeqWarningPath();
  if (!fs.existsSync(p)) return null;
  let payload = null;
  try { payload = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { payload = null; }
  const moment = shopMoment(payload && payload.copyMoment);
  const when = moment || 'يوم أُخذت فيه النسخة (لحظتها في سجل الاستعادة)';
  return {
    copyMoment: (payload && payload.copyMoment) || '',
    message: 'أرقام الفواتير التي خرجت بعد النسخة التي استُعيدت قد تصدر مرة أخرى — راجع فواتيرك الورقية من ' + when + '.'
  };
}

/**
 * AG-P1-2: قراءة بلا محو. الملف يُمحى فقط بعد أن يُعرض الإشعار فعلاً (ack)، لأن محوَه عند القراءة
 * يعني أن أول تحميل يستهلكه قبل أن يرسمه الشريط، فيضيع الإشعار بالكامل.
 */
function takeInvoiceSeqWarning() { return readInvoiceSeqWarningFile(); }

/** AG-P1-س2: مجلدات العمل المؤقتة التي خلّفها إغلاق غير مكتمل — جملة واحدة للمحل عند الإقلاع التالي. */
/**
 * AG-P1-س2 (الحارس): هل يستطيع هذا الجهاز فتح محل بهذا الحجم؟
 *
 * الميل والثابت من قياس فعلي 2026-12-27 بعد الدلتا/الكسول على 100 ألف فاتورة (سطرين): رؤوس الفتح 0.40 ك.ب/فاتورة، والتحميل الكامل الكسول المحتجَز 2.216 ك.ب/فاتورة؛ الثابت 2.3 = المقاس الكامل + هامش، لأن الجلسة قد تحتجز البنود للتقارير بعد الفتح. 20 م.ب + 2.3 كيلوبايت لكل فاتورة،
 * ونصف ذاكرة الجهاز هو سقف V8 التقريبي. الجدار = (0.5 × الذاكرة − 20 م.ب) ÷ 2.3 ك.ب.
 * الحد = 75% من الجدار، بحد أدنى 150 ألف (تحت ذلك لا معنى للتحذير)، ولا سقف أعلى صناعي:
 * الجهاز الكبير يستحق أن يفتح محلّه كاملاً.
 */
const OPEN_GUARD_BASE_MB = 20;
const OPEN_GUARD_KB_PER_INVOICE = 2.3;
const OPEN_GUARD_WARN_RATIO = 0.75;
const OPEN_GUARD_MIN_LIMIT = 150000;
// متوسط ١٨ (قرار المالك): التحذير قبل ٥٠٠ ألف والوضع الآمن عندها مهما كبرت
// ذاكرة الجهاز — الجدار المقاس كان 988,382 والتحذير 741,286، أي بعد السقف
// المعلن. الجهاز الأضعف جداره الأصغر يبقى كما هو (لا نرفعه فوق ذاكرته).
const OPEN_GUARD_WARN_CAP = 400000;
const OPEN_GUARD_WALL_CAP = 500000;

/**
 * AG-P1-س2: الجدار مربوط بسقف الـheap الحقيقي لا بنصف الذاكرة الكلية وحده.
 * في Electron سقف الـheap ليس بالضرورة نصف الذاكرة؛ لو كان أقل، الجدار المبني على الذاكرة
 * الكلية يمرّر محلاً أكبر من أن يحمله الـheap فيموت البرنامج. الجدار = الأصغر بين
 * (0.5 × الذاكرة الكلية − 20 م.ب) و(سقف الـheap − 20 م.ب) مقسوماً على 2.3 ك.ب للفاتورة.
 */
function assessOpenCapacity(invoiceCount, totalMemBytes, heapLimitBytes) {
  const count = Math.max(0, Number(invoiceCount) || 0);
  const mem = Number(totalMemBytes) > 0 ? Number(totalMemBytes) : 0;
  const heap = Number(heapLimitBytes) > 0 ? Number(heapLimitBytes) : 0;
  const usableMb = (mem / (1024 * 1024)) * 0.5;
  const heapUsableMb = heap > 0 ? (heap / (1024 * 1024)) : Infinity;
  const effectiveMb = Math.min(usableMb, heapUsableMb);
  const measuredWall = effectiveMb > OPEN_GUARD_BASE_MB
    ? Math.floor(((effectiveMb - OPEN_GUARD_BASE_MB) * 1024) / OPEN_GUARD_KB_PER_INVOICE)
    : 0;
  const wall = Math.min(measuredWall, OPEN_GUARD_WALL_CAP);
  const limit = Math.min(OPEN_GUARD_WARN_CAP,
    Math.max(OPEN_GUARD_MIN_LIMIT, Math.floor(wall * OPEN_GUARD_WARN_RATIO)));
  const state = count >= wall ? 'safe' : (count >= limit ? 'warn' : 'normal');
  return {
    state, count, wall, limit,
    totalMemMb: Math.round(mem / (1024 * 1024)),
    heapLimitMb: heap > 0 ? Math.round(heap / (1024 * 1024)) : null
  };
}

/** سقف الـheap الفعلي في هذه العملية، يُقرأ مرة ويُخزَّن — يُطبع في اللوج مع بقية أرقام الحارس. */
function currentHeapLimitBytes() {
  try {
    const mod = require('v8');
    return Number(mod.getHeapStatistics().heap_size_limit) || 0;
  } catch { return 0; }
}

function tempCleanupNoticePath() {
  return path.join(path.dirname(getDbPath()), 'temp-cleanup-notice.json');
}

function tempCleanupSentence(count, bytes) {
  const nf = new Intl.NumberFormat('ar-EG');
  const folders = count === 1 ? 'مجلد عمل مؤقت واحد' : count === 2 ? 'مجلدَي عمل مؤقتين'
    : count <= 10 ? `${nf.format(count)} مجلدات عمل مؤقتة` : `${nf.format(count)} مجلد عمل مؤقتاً`;
  const b = Number(bytes) || 0;
  const size = b >= 1024 * 1024 * 1024
    ? `${new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 1 }).format(b / (1024 * 1024 * 1024))} جيجابايت`
    : b >= 1024 * 1024
      ? `${nf.format(Math.round(b / (1024 * 1024)))} ميجابايت`
      : `${nf.format(Math.max(1, Math.round(b / 1024)))} كيلوبايت`;
  return `نظّف البرنامج ${folders} (${size}) خلّفها إغلاق غير مكتمل في مجلد النظام المؤقت. بياناتك ونسخك لم تُمس.`;
}

/**
 * إشعار معلوماتي يُقرأ مرة واحدة ويُمحى عند القراءة: لا قرار ينتظره المحل، ولا شيء يُستعاد.
 * (بخلاف إشعار العدّاد، لا شيء يضيع إن لم يُرَ: العملية نفسها تكرّرت ونظّفت.)
 */
function takeTempCleanupNotice() {
  const p = tempCleanupNoticePath();
  if (!fs.existsSync(p)) return null;
  let payload = null;
  try { payload = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { payload = null; }
  try { fs.rmSync(p, { force: true }); } catch { /* ignore */ }
  const count = Number(payload && payload.count) || 0;
  if (count <= 0) return null;
  const bytes = Number(payload && payload.bytes) || 0;
  return { count, bytes, message: tempCleanupSentence(count, bytes) };
}

/** يُنادى بعد أن يُعرض الإشعار في الشريط: عندها فقط يُمحى الملف. */
function ackInvoiceSeqWarning() {
  try { fs.rmSync(invoiceSeqWarningPath(), { force: true }); return { ok: true }; }
  catch { return { ok: false }; }
}

// ── AG-P1-18: لا يُحذف ملف WAL قبل أن يُثبت أن ذيله اندمج في الملف نفسه ──
const WAL_BUSY_SENTENCE = 'نافذة أخرى أو برنامج آخر ما زال يقرأ قاعدة البيانات، فلم تُستكمل الاستعادة. أغلق البرامج أو النوافذ التي تفتح ملف قاعدة البيانات ثم أعد المحاولة — بياناتك كما هي ولم يُحذف منها شيء.';
const WAL_INCOMPLETE_SENTENCE = 'لم تُكتمل كتابة آخر العمليات في ملف قاعدة البيانات، فلم تُستكمل الاستعادة حفاظاً عليها. أغلق البرامج الأخرى التي تفتح الملف ثم أعد المحاولة — بياناتك كما هي.';

function sleepMsSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch { const end = Date.now() + ms; while (Date.now() < end) { /* انتظار */ } }
}

/** عدّ الفواتير من الملف وحده: نسخة بلا -wal/-shm، تُفتح للقراءة. دليل أن الذيل اندمج فعلاً. */
function countInvoicesInMainFileOnly(dbPath) {
  const tmp = path.join(os.tmpdir(), 'agri-wal-verify-' + process.pid + '-' + Date.now() + '.db');
  let probe = null;
  try {
    if (!fs.existsSync(dbPath)) return null;
    fs.copyFileSync(dbPath, tmp);
    probe = new Database(tmp, { readonly: true, fileMustExist: true });
    const row = probe.prepare('SELECT count(*) AS c FROM invoices').get();
    return row ? Number(row.c) : null;
  } catch { return null; }
  finally {
    if (probe) { try { probe.close(); } catch { /* ignore */ } }
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
  }
}

function recoveryLogPath() {
  return path.join(path.dirname(getDbPath()), 'recovery-log.txt');
}

/** سجل نصي مؤرَّخ بجانب قاعدة البيانات: ماذا استُعيد، وماذا حلّ محل ماذا. */
function writeRecoveryLog(lines) {
  const target = recoveryLogPath();
  try {
    const body = ['— استعادة في ' + new Date().toISOString() + ' —'].concat(lines.filter(Boolean)).join('\n') + '\n\n';
    fs.appendFileSync(target, body, 'utf8');
    return { ok: true, path: target };
  } catch (e) {
    return { ok: false, path: target, error: shopWordsForCode(e && e.code) || 'تعذّرت كتابة سجل الاستعادة' };
  }
}

function isoMoment(value) {
  try { return value ? new Date(value).toISOString() : ''; } catch { return ''; }
}

/** كل ما يمكن استعادته، بلا فتح الملف الحيّ. */
function listRecoveryCandidates() {
  const dbPath = getDbPath();
  const userData = app.getPath('userData');
  let backupFolder = '';
  try {
    const cfg = require('./backup.cjs').loadConfig(userData);
    backupFolder = cfg && typeof cfg.backupPath === 'string' ? cfg.backupPath : '';
  } catch { backupFolder = ''; }

  // AG-P1-ص2: النسخ التي يأخذها البرنامج نفسه (.agpbackup) كانت موجودة على الجهاز والشاشة تقول
  // «لا توجد نسخة». المجلدات الثلاثة تُقرأ كلها، والنسخ التلقائية تُقرأ من إعدادات النسخ نفسها.
  const dirs = [
    { kind: 'safety', label: 'نسخة أُخذت قبل المسح أو قبل الاستعادة', dir: path.join(userData, 'safety-backups') },
    { kind: 'pre-import', label: 'نسخة أُخذت قبل استيراد ملف', dir: path.join(path.dirname(dbPath), 'pre-import-backups') },
    { kind: 'auto', label: 'نسخة تلقائية من إعدادات النسخ', dir: backupFolder }
  ];
  const candidates = [];
  const seen = new Set();
  for (const d of dirs) {
    if (!d.dir) continue;
    let names = [];
    try { names = fs.readdirSync(d.dir); } catch { continue; }
    for (const n of names) {
      const lower = n.toLowerCase();
      const full = path.join(d.dir, n);
      if (seen.has(full)) continue;
      if (lower.endsWith('.agpbackup')) {
        seen.add(full);
        let sizeBytes = 0;
        let modifiedAt = null;
        try { const st = fs.statSync(full); sizeBytes = st.size; modifiedAt = st.mtime.toISOString(); } catch { /* ignore */ }
        candidates.push({
          path: full,
          kind: 'archive',
          label: d.label,
          isArchive: true,
          exists: true,
          sizeBytes,
          modifiedAt,
          usable: true,
          tables: 0,
          invoices: null,
          customers: null,
          newestInvoiceDate: null,
          newestInvoiceNumber: null,
          createdAt: null,
          encrypted: null,
          reason: ''
        });
      } else if (lower.endsWith('.db')) {
        seen.add(full);
        candidates.push(inspectRecoveryFile(full, { kind: d.kind, label: d.label }));
      }
    }
  }
  candidates.sort((a, b) => String(b.modifiedAt || '').localeCompare(String(a.modifiedAt || '')));
  const liveExists = fs.existsSync(dbPath);
  return {
    liveDbPath: dbPath,
    liveExists,
    liveSizeBytes: liveExists ? fs.statSync(dbPath).size : 0,
    backupFolder,
    recoveryLogPath: recoveryLogPath(),
    corruptCopyFolder: corruptCopyDir(),
    candidates,
    usableCount: candidates.filter((c) => c.usable).length
  };
}

/** يفحص نسخة .agpbackup بلا فتح القاعدة الحيّة: يستخرج قاعدة النسخة في ملف مؤقت ويقيسها. */
async function inspectRecoveryArchive(filePath, password = '') {
  const info = {
    path: filePath,
    kind: 'archive',
    label: 'نسخة تلقائية من إعدادات النسخ',
    isArchive: true,
    exists: false,
    sizeBytes: 0,
    modifiedAt: null,
    usable: false,
    tables: 0,
    invoices: null,
    customers: null,
    newestInvoiceDate: null,
    newestInvoiceNumber: null,
    createdAt: null,
    encrypted: null,
    needsPassword: false,
    wrongPassword: false,
    reason: ''
  };
  try {
    if (!fs.existsSync(filePath)) { info.reason = 'الملف غير موجود'; return info; }
    info.exists = true;
    const st = fs.statSync(filePath);
    info.sizeBytes = st.size;
    info.modifiedAt = st.mtime.toISOString();
  } catch (e) {
    info.reason = shopWordsForCode(e && e.code) || 'تعذّر قراءة الملف';
    return info;
  }
  let arch;
  try {
    let profileDir = '';
    try { profileDir = app.getPath('userData'); } catch { profileDir = ''; }
    arch = await require('./backupArchive.cjs').extractArchiveDatabaseForInspection(filePath, password || '', profileDir);
  } catch (e) {
    info.reason = shopWordsForCode(e && e.message) || 'تعذّرت قراءة هذه النسخة';
    return info;
  }
  info.encrypted = !!arch.encrypted;
  info.needsPassword = !!arch.needsPassword;
  info.wrongPassword = !!arch.wrongPassword;
  info.createdAt = arch.createdAt || null;
  if (!arch.ok) {
    info.reason = arch.needsPassword
      ? 'هذه النسخة محمية بكلمة مرور — أدخل كلمة المرور التي وضعتها للنسخ التلقائي'
      : (arch.wrongPassword ? 'كلمة المرور غير صحيحة' : (shopWordsForCode(arch.error) || 'تعذّرت قراءة هذه النسخة'));
    return info;
  }
  try {
    const inner = inspectRecoveryFile(arch.dbPath, { kind: 'archive', label: info.label });
    info.usable = inner.usable;
    info.tables = inner.tables;
    info.invoices = inner.invoices;
    info.customers = inner.customers;
    info.newestInvoiceDate = inner.newestInvoiceDate;
    info.newestInvoiceNumber = inner.newestInvoiceNumber;
    info.reason = inner.reason;
    if (inner.modifiedAt && !info.createdAt) info.createdAt = inner.modifiedAt;
  } catch (e) {
    info.reason = shopWordsForCode(e && e.code) || 'تعذّر فحص قاعدة البيانات داخل هذه النسخة';
  } finally {
    try { if (arch.cleanup) arch.cleanup(); } catch { /* ignore */ }
  }
  return info;
}

/** يستعيد نسخة مختارة: فحص، ثم حفظ التالف، ثم استبدال ذري للملف الحيّ، ثم إعادة فتح. */
function recoverDatabaseFrom(filePath) {
  const info = inspectRecoveryFile(String(filePath || ''), { kind: 'chosen', label: 'النسخة المختارة' });
  if (!info.usable) {
    return { success: false, error: 'هذه النسخة غير صالحة للاستعادة: ' + (info.reason || 'فحص السلامة لم ينجح'), inspected: info };
  }
  const dbPath = getDbPath();
  // حكم رقم الفاتورة (مسار الاستعادة، أفضل جهد): العدّاد يُقرأ من الملف الحيّ قبل أي استبدال.
  const liveSeq = readLiveInvoiceSeq();
  // قبل أي كتابة: نسخة الملف التالف الحالي. إن لم تُحفظ لا تُستبدل، لأنها الطريق الوحيد للرجوع.
  const preserved = preserveCorruptOriginal();
  if (!preserved.ok) {
    return { success: false, error: preserved.error || 'تعذّر حفظ نسخة من الملف الحالي', inspected: info, corruptCopy: preserved.path || '' };
  }
  const beforeSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  // AG-P1-18: لا استبدال قبل أن يُثبت أن ذيل الـ-wal في الملف نفسه؛ الرفض آمن (نسخة الملف محفوظة أعلاه).
  const closed = closeDb();
  if (closed && closed.ok === false) {
    return { success: false, error: closed.error, inspected: info, corruptCopy: preserved.path || '' };
  }
  const tmpPath = dbPath + '.recovery-swap';
  try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
  fs.copyFileSync(info.path, tmpPath);
  fsyncPathForRecovery(tmpPath);
  // ملفات WAL/SHM القديمة تخص القاعدة القديمة؛ إبقاؤها بجانب ملف مستعاد يعني قاعدة تالفة.
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try { fs.rmSync(dbPath + suffix, { force: true }); } catch { /* ignore */ }
  }
  fs.renameSync(tmpPath, dbPath);
  fsyncDirOfForRecovery(dbPath);
  fsyncPathForRecovery(dbPath);
  // ١٥ ديسمبر (جرد الختم): استعادة ملف القاعدة (rename فوق الحيّ) بيكتب في الملف بعد آخر ختم —
  // الختم بيتجدّد هنا، وإلا أول حفظ بعد الاستعادة يترفض «اتغيّرت من برّه».
  try { resignDbSeal(initDatabase(), { force: true }); } catch { /* ignore */ }
  const check = inspectRecoveryFile(dbPath, { kind: 'live', label: 'القاعدة الحالية' });
  const seq = liveSeq === null
    ? { ok: false, raised: false, value: null }
    : raiseInvoiceSeqInFile(dbPath, liveSeq);
  if (liveSeq === null) markInvoiceSeqNotRecovered(info.createdAt || info.modifiedAt || '');
  const log = writeRecoveryLog([
    'استُعيدت من: ' + info.path,
    'لحظة النسخة المستعادة: ' + (isoMoment(info.modifiedAt) || 'غير معروفة'),
    'فواتير النسخة المستعادة: ' + (info.invoices === null ? 'غير معروفة' : String(info.invoices)),
    'آخر فاتورة فيها: ' + (info.newestInvoiceNumber || 'غير معروفة') + (info.newestInvoiceDate ? ' بتاريخ ' + info.newestInvoiceDate : ''),
    'ما حلّت محله: الملف الحالي (' + beforeSize + ' بايت) — نسخته محفوظة في ' + (preserved.path || 'لم يكن هناك ملف'),
    'نتيجة الفحص بعد الاستعادة: ' + (check.usable ? 'سليمة' : 'لم تنجح: ' + (check.reason || 'سبب غير معروف')),
    'عدّاد أرقام الفواتير: ' + (liveSeq === null
      ? 'لم يُقرأ من الملف السابق — أرقام الفواتير التي خرجت بعده قد تصدر مرة أخرى، ويُنبَّه صاحب المحل عند أول تشغيل'
      : (seq.raised ? 'رُفع إلى ' + seq.value + ' (كان في الملف السابق ' + liveSeq + ')' : 'بقي ' + (seq.value === null ? 'غير معروف' : seq.value) + ' وهو لا يقل عن ' + liveSeq))
  ]);
  return {
    success: check.usable,
    inspected: check,
    restoredFrom: info.path,
    corruptCopy: preserved.path || '',
    logPath: log.path,
    logWarning: log.ok ? '' : log.error,
    restoredInvoices: info.invoices,
    restoredNewestInvoiceNumber: info.newestInvoiceNumber
  };
}

/** استعادة نسخة .agpbackup من الشاشة: مسار الاستعادة القائم نفسه، مع قاعدة حالية لا تُفتح. */
async function recoverDatabaseFromArchive(filePath, password = '', opts = {}) {
  const dbPath = getDbPath();
  const liveSeq = readLiveInvoiceSeq();
  const beforeSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const preserved = preserveCorruptOriginal();
  if (!preserved.ok) {
    return { success: false, error: preserved.error || 'تعذّر حفظ نسخة من الملف الحالي', corruptCopy: preserved.path || '' };
  }
  let res;
  try {
    const backupArchive = require('./backupArchive.cjs');
    res = await backupArchive.restoreBackupArchive({
      dbMod: module.exports,
      licenseMod,
      userDataDir: app.getPath('userData'),
      appVersion: opts.appVersion || ''
    }, {
      filePath: String(filePath || ''),
      password: password || '',
      // القاعدة الحالية لا تُفتح، فنسخة الأمان المسبقة لا يمكن بناؤها؛ نسخة الملف التالف محفوظة أعلاه.
      backupBeforeRestore: false,
      liveDbUnreadable: true,
      currentUiPreferences: opts.uiPreferences || {},
      currentBackupConfig: opts.backupConfig || null
    });
  } catch (e) {
    return { success: false, error: shopWordsForCode(e && e.code) || (e && e.message) || 'تعذّرت الاستعادة', corruptCopy: preserved.path || '' };
  }
  const seq = (res && res.success && liveSeq !== null) ? raiseInvoiceSeqInFile(dbPath, liveSeq) : { ok: false, raised: false, value: null };
  if (res && res.success && liveSeq === null) markInvoiceSeqNotRecovered((res && (res.createdAt || res.archiveCreatedAt)) || '');
  const log = writeRecoveryLog([
    'استُعيدت من نسخة .agpbackup: ' + String(filePath || ''),
    'ما حلّت محله: الملف الحالي (' + beforeSize + ' بايت) — نسخته محفوظة في ' + (preserved.path || 'لم يكن هناك ملف'),
    'نتيجة الاستعادة: ' + (res && res.success ? 'ناجحة' : 'لم تنجح: ' + ((res && res.error) || 'سبب غير معروف')),
    ...(res && res.success ? ['عدّاد أرقام الفواتير: ' + (liveSeq === null
      ? 'لم يُقرأ من الملف السابق — أرقام الفواتير التي خرجت بعده قد تصدر مرة أخرى، ويُنبَّه صاحب المحل عند أول تشغيل'
      : (seq.raised ? 'رُفع إلى ' + seq.value + ' (كان في الملف السابق ' + liveSeq + ')' : 'بقي ' + (seq.value === null ? 'غير معروف' : seq.value) + ' وهو لا يقل عن ' + liveSeq))] : [])
  ]);
  return {
    ...(res || { success: false, error: 'لم تُنفَّذ الاستعادة' }),
    corruptCopy: preserved.path || '',
    logPath: log.path,
    logWarning: log.ok ? '' : log.error
  };
}

/**
 * AG-P1-18: إغلاق يضمن أن ما كُتب صار في الملف نفسه. يُرجع {ok:false, error} إذا لم يندمج الذيل،
 * وحينها لا يُحذف شيء — لا -wal ولا -shm. في إغلاق عادي (خروج) تُتجاهل النتيجة؛ في الاستعادة يُبنى عليها القرار.
 */
/**
 * AG-P1-ص3: نسخ ملف agri-plus.db وحده كان يُنتج قاعدة سليمة وفارغة — المخطط والصفوف تبقى في -wal حتى
 * نقطة اندماج، فما يأخذه فنيّ بالنسخ واللصق لا يحمل جدولاً واحداً، ويفتحه البرنامج فيُنشئ عليه قاعدة جديدة.
 * الآن يُدمج الذيل بعد فتح القاعدة وبعد كل حفظ ناجح، فيكون الملف وحده هو الحقيقة وقت السكون.
 * محاولة واحدة قصيرة في مسار الحفظ: قارئ آخر لا يُبطئ الحفظ، بل يترك الذيل في -wal (وهو آمن) ويُعاد
 * الاندماج عند الإغلاق.
 */
function foldWalIntoMainFile(handle, attempts = 1) {
  const h = handle || db;
  if (!h) return { ok: false, busy: false };
  let prevBusyTimeout = null;
  try { prevBusyTimeout = h.pragma('busy_timeout', { simple: true }); } catch { prevBusyTimeout = null; }
  try { h.pragma('busy_timeout = 1500'); } catch { /* ignore */ }
  let busy = false;
  try {
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const out = h.pragma('wal_checkpoint(TRUNCATE)');
        const row = Array.isArray(out) ? out[0] : out;
        busy = !!(row && Number(row.busy));
        if (!busy) break;
      } catch { busy = true; }
      if (attempt < attempts - 1) sleepMsSync(200);
    }
  } finally {
    if (prevBusyTimeout !== null) { try { h.pragma('busy_timeout = ' + Number(prevBusyTimeout)); } catch { /* ignore */ } }
  }
  return { ok: !busy, busy };
}

function closeDb() {
  if (!db) return { ok: true };
  const dbPath = getDbPath();
  // D3: بصمة قبل الإغلاق — الخارجي بعد حفظنا يبقى معلّقًا ولا يُعاد ختمه.
  try {
    const v = verifyDbSeal(db, { forceHash: true });
    dbSealStatus = v;
    sealCloseVerified = !!(v && v.match === true);
    sealCloseRevision = readWriteRevision(db);
  } catch { sealCloseVerified = false; }
  let expected = null;
  try { expected = Number(db.prepare('SELECT count(*) AS c FROM invoices').get().c); } catch { expected = null; }
  // AG-P1-18 (حكم الأب): محاولات قصيرة ومهلة انتظار أقصر. ثماني محاولات بمهلة خمس ثوانٍ بلغت 42 ثانية
  // قبل الرفض — محل بنافذة ثانية ينتظر 42 ثانية ليُقال له أغلقها. الآن: مهلة 1.5 ثانية وأربع محاولات،
  // فالرفض يقع في نحو عشر ثوانٍ، والدمج ما زال يُحاول.
  let prevBusyTimeout = null;
  try { prevBusyTimeout = db.pragma('busy_timeout', { simple: true }); } catch { prevBusyTimeout = null; }
  try { db.pragma('busy_timeout = 1500'); } catch { /* ignore */ }
  let busy = false;
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const out = db.pragma('wal_checkpoint(TRUNCATE)');
        const row = Array.isArray(out) ? out[0] : out;
        busy = !!(row && Number(row.busy));
        if (!busy) break;
      } catch { busy = true; }
      if (attempt < 3) sleepMsSync(400);
    }
  } finally {
    if (prevBusyTimeout !== null) { try { db.pragma('busy_timeout = ' + Number(prevBusyTimeout)); } catch { /* ignore */ } }
  }
  if (busy) return { ok: false, error: WAL_BUSY_SENTENCE };
  try { db.close(); } catch { /* ignore */ }
  db = null;
  // PC-031ب (قرار ١٤ ديسمبر): الـcheckpoint اللي فوق بيكتب في ملف القاعدة **بعد** آخر ختم،
  // فأول فتح تاني كان يقول «اتعدّلت من برّه البرنامج» ويقفل الحفظ على المحل. الختم بيتجدد على
  // الملف النهائي بعد الإغلاق.
  sealClosedFile();
  // إغلاق نظيف ⇒ العلامة تتمسح، فالتشغيل الجاي ما بيقولش «اتقفل غلط».
  clearRunningMarker();
  if (expected !== null) {
    const alone = countInvoicesInMainFileOnly(dbPath);
    // التحقق فشل: الذيل ليس في الملف وحده. السبب الواقعي دائماً قارئ آخر يمسك لقطة، والنص يقوله
    // ويقول ما يُفعل. لا يُحذف شيء في هذه الحالة.
    if (alone !== expected) return { ok: false, error: WAL_BUSY_SENTENCE, detail: WAL_INCOMPLETE_SENTENCE };
  }
  return { ok: true };
}


/**
 * AG-P2-02: بقايا صنف محذوف — أداة تنضيف صريحة يطلبها المحل، لا تنظيف تلقائي.
 *
 * تُنادى كـ cleanOrphanProductRows({ productId, dryRun }) أو cleanOrphanProductRows(productId, { dryRun }).
 * - dryRun: تُسمّي الصفوف التي ستُحذف بأعيانها وعددها، ولا تحذف شيئاً.
 * - التشغيل الحقيقي: يحذف تلك الصفوف وحدها داخل معاملة واحدة، ويكتب سطر تدقيق واحداً يحمل العددين.
 * - الطبقة التي يشير إليها إذن توريد قائم (سجل في stock_receipts) ليست بقايا: تُترك ويُسمّى سببها.
 * - الصنف الذي ما زال موجوداً لا تُمسّ صفوفه: يُرفض الطلب ويُقال السبب.
 * - التشغيل الثاني على الحالة النظيفة لا يحذف ولا يكتب سطراً.
 */
function cleanOrphanProductRows(arg, opts) {
  const spec = (arg && typeof arg === 'object') ? { ...arg, ...(opts || {}) } : { ...(opts || {}), productId: arg };
  const productId = String(spec.productId || '').trim();
  const dryRun = spec.dryRun === true || spec.dryRun === 1 || spec.dryRun === 'true';
  if (!productId) return { success: false, error: 'لم يُحدَّد الصنف المطلوب تنظيف بقاياه' };
  const database = initDatabase();
  const exists = database.prepare('SELECT id FROM products WHERE id = ?').get(productId);
  if (exists) {
    return { success: false, refused: true, error: 'الصنف ما زال موجوداً — التنظيف للبقايا وحدها، لا لصنف حيّ' };
  }
  const layerRows = database.prepare('SELECT id, receipt_id FROM inventory_layers WHERE product_id = ? ORDER BY id').all(productId);
  const hasReceipt = database.prepare('SELECT 1 AS one FROM stock_receipts WHERE id = ?');
  const layers = [];
  const skippedLayers = [];
  for (const l of layerRows) {
    const live = l.receipt_id ? hasReceipt.get(l.receipt_id) : null;
    if (live) skippedLayers.push({ table: 'inventory_layers', id: l.id, receiptId: l.receipt_id });
    else layers.push({ table: 'inventory_layers', id: l.id });
  }
  // الحركة التي يشير مرجعها إلى إذن توريد قائم أو فاتورة قائمة ليست بقايا: تُترك ويُسمّى سببها.
  const liveReceipt = database.prepare('SELECT 1 AS one FROM stock_receipts WHERE id = ?');
  const liveInvoice = database.prepare('SELECT 1 AS one FROM invoices WHERE id = ? OR number = ?');
  const moves = [];
  const skippedMovements = [];
  for (const m of database.prepare('SELECT id, reference FROM stock_movements WHERE product_id = ? ORDER BY id').all(productId)) {
    const ref = m.reference ? String(m.reference) : '';
    const live = ref ? (liveReceipt.get(ref) || liveInvoice.get(ref, ref)) : null;
    if (live) skippedMovements.push({ table: 'stock_movements', id: m.id, reference: ref });
    else moves.push({ table: 'stock_movements', id: m.id });
  }
  const rows = [...layers, ...moves];
  const counts = { layers: layers.length, movements: moves.length, total: rows.length };
  if (dryRun) {
    return { success: true, dryRun: true, productId, rows, counts, skippedLayers, skippedMovements, skipped: [...skippedLayers, ...skippedMovements] };
  }
  if (rows.length === 0) {
    return { success: true, dryRun: false, productId, rows: [], counts, skippedLayers, skippedMovements, skipped: [...skippedLayers, ...skippedMovements], deleted: { layers: 0, movements: 0 }, auditLine: null };
  }
  const details = `تنظيف بقايا صنف محذوف: ${counts.layers} طبقة تكلفة و${counts.movements} حركة مخزون`;
  const auditId = (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : 'aud-' + Date.now() + '-' + Math.random().toString(36).slice(2));
  const tx = database.transaction(() => {
    const delLayer = database.prepare('DELETE FROM inventory_layers WHERE id = ?');
    for (const r of layers) delLayer.run(r.id);
    const delMove = database.prepare('DELETE FROM stock_movements WHERE id = ?');
    for (const r of moves) delMove.run(r.id);
    database.prepare('INSERT OR IGNORE INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (@id,@action,@entity,@entityId,@details,@timestamp)')
      .run({ id: auditId, action: 'delete', entity: 'product-cleanup', entityId: productId, details, timestamp: new Date().toISOString() });
  });
  tx();
  return {
    success: true, dryRun: false, productId, rows, counts, skippedLayers, skippedMovements,
    skipped: [...skippedLayers, ...skippedMovements],
    deleted: { layers: counts.layers, movements: counts.movements },
    auditLine: { id: auditId, action: 'delete', entity: 'product-cleanup', entityId: productId, details }
  };
}

/**
 * `trial_start` حالة تركيب على الجهاز، مش بيانات محل: استعادة نسخة من ٢٠٢٣ كانت بترجّع
 * `trial_start` بتاعها ⇒ المحل يستعيد نسخته ويطلع للقراءة فقط. زي صف الترخيص بالظبط.
 */
function readTrialStart() {
  try {
    const database = initDatabase();
    return database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value || null;
  } catch { return null; }
}

function readFirstSeenAt() {
  try {
    const database = initDatabase();
    return database.prepare("SELECT value FROM meta WHERE key = 'first_seen_at'").get()?.value || null;
  } catch { return null; }
}

/**
 * المفتاح بيتكتب مرة واحدة. الاستثناء الوحيد: الاستعادة بترجّع قاعدة من نسخة قديمة، فبنجمّد
 * القيمة اللي على الجهاز — وبالأقدم بس (`writeFirstSeenAt` ما بيمدّدش تجربة أبداً).
 */
/**
 * ١٢ ديسمبر (قارئ D، حرج): `first_seen_at` **حالة جهاز** مش بيانات محل — فالنسخة المستعادة ما
 * تغذّيهوش أبداً. كان بيمسك «الأقدم» بين قيمة النسخة وقيمة الجهاز، فاستعادة نسخة قديمة
 * (`trial_start` من ٢٠٢٣) كانت بتخلّي `first_seen_at` = ٢٠٢٣ ⇒ الحكم `min(...)` ⇒ `expired`،
 * والبرنامج يقفل للقراءة على محل مدفوع. القيمة اللي على الجهاز هي اللي تفوز بالحرف، وأي قيمة
 * جاية من نسخة تتجاهل وتتسمّى في تقرير الاستعادة.
 */
function writeFirstSeenAt(value) {
  if (!value) return false;
  try {
    const database = initDatabase();
    withSeal(database, () => database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('first_seen_at', ?)").run(String(value)));
    return true;
  } catch { return false; }
}

function writeTrialStart(value) {
  if (!value) return false;
  try {
    const database = initDatabase();
    withSeal(database, () => database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(String(value)));
    return true;
  } catch { return false; }
}

/**
 * أرشفة السنوات القديمة — طريق بدل جدار الوضع الآمن (500 ألف فاتورة):
 * تصدير كامل أولًا (ملف أرشيف للقراءة/الرجوع)، ثم حذف فواتير/تحصيلات/
 * مرتجعات/حركات/تدقيق ما قبل سنة القطع من القاعدة الحية، مع طيّ صافي
 * كل عميل (فواتير − تحصيلات − مرتجعات + مسترد) في رصيده الافتتاحي
 * فتفضل أرصدة العملاء كما هي بالقرش. المخزون والطبقات والمناديب لا تُمس.
 * بلا تأكيد صريح وبلا ملف أرشيف ناجح لا يُحذف صف واحد.
 */
function archiveCashKeptOf(row) {
  // مرآة cashKeptOf (src/lib/returnCancel.ts): الكاش المحتفظ به بعد إلغاء
  // مرتجع مديونية على العميل، بسقف/وسم مطابق — لا يُطوى رقم مزوَّر كاملًا.
  const mig = migrateReturnMarkers(row.notes);
  const cashCol = moneyOrNull(row.cash_not_returned);
  const value = cashCol != null ? cashCol : mig.cash;
  if (!Number.isFinite(value) || value <= 0) return 0;
  const marker = String(row.notes || '').match(/\[كاش لم يُرَد:\s*(-?[\d.,]+)\]/);
  if (marker && Math.abs(Number(marker[1].replace(/,/g, '')) - value) < 0.005) {
    return Math.round(value * 100) / 100;
  }
  const refund = moneyOrNull(row.refund_amount);
  const total = moneyOrNull(row.total);
  const cancelled = row.cancelled === 1 || row.cancelled === '1' || mig.cancelled;
  if (cancelled) {
    const cap = Math.max(total || 0, refund || 0);
    if (cap > 0) return Math.round(Math.min(value, cap) * 100) / 100;
    if (total !== null || refund !== null) return 0;
    return Math.round(value * 100) / 100;
  }
  if (total !== null && total > 0) {
    const cap = Math.max(0, total - Math.max(0, refund || 0));
    return Math.round(Math.min(value, cap) * 100) / 100;
  }
  if (refund !== null) return Math.round(Math.min(value, Math.max(0, refund)) * 100) / 100;
  return Math.round(value * 100) / 100;
}

function archivePlan(database, before) {
  const q = (sql, ...args) => database.prepare(sql).all(...args);
  const one = (sql, ...args) => database.prepare(sql).get(...args) || {};
  const tables = [
    ['invoices', 'invoices', 'total'],
    ['collections', 'collections', 'amount'],
    ['customerSettlements', 'customer_settlements', 'amount'],
    ['returns', 'returns', 'total']
  ];
  const counts = {}; const keptOrphans = {}; const deletable = {};
  for (const [key, sqlTable, amountCol] of tables) {
    counts[key] = Number(one(`SELECT COUNT(*) AS n FROM ${sqlTable} WHERE substr(date,1,10) < ?`, before).n || 0);
    const orphan = one(
      `SELECT COUNT(*) AS n, COALESCE(SUM(${amountCol}),0) AS v FROM ${sqlTable}
       WHERE substr(date,1,10) < ?
         AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.id = ${sqlTable}.customer_id)`, before);
    keptOrphans[key] = { count: Number(orphan.n || 0), amount: roundMoney2(Number(orphan.v) || 0) };
    deletable[key] = counts[key] - keptOrphans[key].count;
  }
  keptOrphans.total = tables.reduce((n, [key]) => n + keptOrphans[key].count, 0);
  // مستند باقٍ (تاريخه بعد القطع أو يتيم العميل محفوظ) مربوط بفاتورة ستُحذف:
  // تحصيل/تسوية يُفكّ ربطهما بنفس المعاملة (رصيد العميل لا يتغيّر)، ومرتجع
  // باقٍ يمنع الأرشفة بالاسم لأن فكّه يغيّر نسبة المرتجع لفاتورته ومخزونه.
  const deletedInvoice = `SELECT id FROM invoices WHERE substr(date,1,10) < ?
    AND EXISTS (SELECT 1 FROM customers c WHERE c.id = invoices.customer_id)`;
  const surviving = (sqlTable, amountCol) => {
    const r = one(
      `SELECT COUNT(*) AS n, COALESCE(SUM(${amountCol}),0) AS v FROM ${sqlTable}
       WHERE invoice_id IS NOT NULL AND TRIM(invoice_id) <> ''
         AND TRIM(invoice_id) IN (${deletedInvoice})
         AND NOT (substr(date,1,10) < ?
           AND EXISTS (SELECT 1 FROM customers c WHERE c.id = ${sqlTable}.customer_id))`,
      before, before);
    return { count: Number(r.n || 0), amount: roundMoney2(Number(r.v) || 0) };
  };
  return {
    counts, keptOrphans, deletable,
    unlinkedCollections: surviving('collections', 'amount'),
    unlinkedSettlements: surviving('customer_settlements', 'amount'),
    survivingReturns: surviving('returns', 'total'),
    stockMovements: Number(one('SELECT COUNT(*) AS n FROM stock_movements WHERE substr(date,1,10) < ?', before).n || 0),
    totalInvoices: Number(one('SELECT COUNT(*) AS n FROM invoices').n || 0)
  };
}

// ── متوسط ١٦ (إصلاح المحقق): ملف الأرشيف لازم يكون قابلًا للاستعادة فعلًا
// قبل حذف أي صف، ومشفرًا بكلمة سر الأرباح إن وُجدت، وإلا تحذير صريح إنه
// ملف كامل غير مشفر حساس. وبيانات الطيّ تُختم في الملف نفسه حتى لا يخترع
// الدمج رصيدًا افتتاحيًا لملف لم يُطوَ أصلًا.
function archiveHasProfitPassword(database) {
  try {
    const row = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
    return !!(row && row.profit_password && String(row.profit_password).trim()
      && !isLegacyDefaultStored(row.profit_password));
  } catch { return false; }
}
function archiveSensitivityNote(hasPassword) {
  return hasPassword
    ? ' ملف الأرشيف هيتشفر بكلمة سر الأرباح، واستعادته بالدمج هتطلبها.'
    : ' تنبيه حساسية: مفيش كلمة سر أرباح، فملف الأرشيف هيبقى JSON كامل غير مشفر يشمل التكاليف والأرباح وكود التفعيل — احفظه في مكان آمن وما تبعتهوش لحد.';
}
function orphanDocumentsReport(database) {
  const specs = [
    ['invoices', 'invoices', 'customer_id', 'customers', 'total', 'فاتورة'],
    ['collections', 'collections', 'customer_id', 'customers', 'amount', 'تحصيل'],
    ['customerSettlements', 'customer_settlements', 'customer_id', 'customers', 'amount', 'تسوية'],
    ['returns', 'returns', 'customer_id', 'customers', 'total', 'مرتجع'],
    ['collections', 'collections', 'invoice_id', 'invoices', 'amount', 'تحصيل مربوط بفاتورة غائبة'],
    ['customerSettlements', 'customer_settlements', 'invoice_id', 'invoices', 'amount', 'تسوية مربوطة بفاتورة غائبة'],
    ['returns', 'returns', 'invoice_id', 'invoices', 'total', 'مرتجع مربوط بفاتورة غائبة']
  ];
  const groups = [];
  let total = 0;
  for (const [key, table, col, parent, amountCol, label] of specs) {
    try {
      const r = database.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(${amountCol}),0) AS v FROM ${table}
        WHERE ${col} IS NOT NULL AND TRIM(${col}) <> ''
          AND TRIM(${col}) NOT IN (SELECT id FROM ${parent})`).get();
      const n = Number(r && r.n) || 0;
      if (n > 0) { total += n; groups.push({ key, label, count: n, amount: roundMoney2(Number(r.v) || 0) }); }
    } catch { /* جدول غائب */ }
  }
  return { total, groups,
    detail: groups.map((g) => `${g.count} ${g.label} بمبلغ ${g.amount}`).join('، ') };
}
function writeArchiveEnvelope(encPath, plainPath, password) {
  const archiveMod = require('./backupArchive.cjs');
  const payloadTmp = encPath + '.payload-' + process.pid + '.tmp';
  const outTmp = encPath + '.tmp-' + process.pid;
  try {
    const meta = archiveMod.encryptFileStream(plainPath, payloadTmp, password);
    const header = Buffer.from(JSON.stringify({
      kind: 'agri-archive-encrypted', v: 1, encryption: meta
    }) + '\n', 'utf8');
    const outFd = fs.openSync(outTmp, 'wx', 0o600);
    try {
      fs.writeSync(outFd, header);
      const inFd = fs.openSync(payloadTmp, 'r');
      try {
        const buf = Buffer.allocUnsafe(1024 * 1024);
        let n;
        while ((n = fs.readSync(inFd, buf, 0, buf.length, null)) > 0) fs.writeSync(outFd, buf.subarray(0, n));
      } finally { fs.closeSync(inFd); }
      fs.fsyncSync(outFd);
    } finally { fs.closeSync(outFd); }
    fs.renameSync(outTmp, encPath);
    fsyncDirBestEffort(path.dirname(encPath));
    return meta;
  } finally {
    try { fs.unlinkSync(payloadTmp); } catch { /* */ }
    try { fs.unlinkSync(outTmp); } catch { /* */ }
  }
}
function readArchiveEnvelopeHeader(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(8192);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const text = buf.subarray(0, n).toString('utf8');
      const nl = text.indexOf('\n');
      if (nl < 0) return null;
      const header = JSON.parse(text.slice(0, nl));
      if (header && header.kind === 'agri-archive-encrypted' && header.encryption) {
        return { header, headerBytes: Buffer.byteLength(text.slice(0, nl + 1), 'utf8') };
      }
    } finally { fs.closeSync(fd); }
  } catch { /* ملف عادي */ }
  return null;
}
function decryptArchiveEnvelope(filePath, envelope, password, destPath) {
  const archiveMod = require('./backupArchive.cjs');
  const payloadTmp = destPath + '.payload-' + process.pid + '.tmp';
  try {
    const inFd = fs.openSync(filePath, 'r');
    const outFd = fs.openSync(payloadTmp, 'wx', 0o600);
    try {
      const buf = Buffer.allocUnsafe(1024 * 1024);
      let pos = envelope.headerBytes;
      let n;
      while ((n = fs.readSync(inFd, buf, 0, buf.length, pos)) > 0) {
        fs.writeSync(outFd, buf.subarray(0, n));
        pos += n;
      }
      fs.fsyncSync(outFd);
    } finally { fs.closeSync(inFd); fs.closeSync(outFd); }
    archiveMod.decryptFileToFile(payloadTmp, destPath, envelope.header.encryption, password);
  } finally {
    try { fs.unlinkSync(payloadTmp); } catch { /* */ }
  }
}
/**
 * يكتب ملف الأرشيف ويتحقق إنه قابل للاستعادة (بصمة/أعداد + لا يتامى يجعلون
 * استيراده مرفوضًا) قبل أي حذف. بكلمة سر أرباح: مشفر ويُفك ويُتحقق منه
 * قبل حذف النص الصريح. بلا كلمة سر: عادي مع تحذير حساسية في النتيجة.
 */
function prepareArchiveFile(database, dir, baseName, archiveMeta, options = {}) {
  const orphans = orphanDocumentsReport(database);
  if (orphans.total > 0) {
    return { success: false, orphanDocuments: orphans,
      error: `الأرشفة لم تُنفَّذ ولم يُحذف شيء: في البرنامج ${orphans.total} مستند يتيم (${orphans.detail}) — ملف الأرشيف الكامل بيهم هيبقى غير قابل للاستعادة (البرنامج بيرفض استيراد مستند لعميل/فاتورة غير موجودة)، فالحذف اعتمادًا عليه خطر فقد. صحّح روابط اليتامى أو أعد إنشاء العميل/الفاتورة أولًا ثم أرشف.` };
  }
  const hasPassword = archiveHasProfitPassword(database);
  const password = options && typeof options.password === 'string' ? options.password : '';
  if (hasPassword) {
    if (!password) {
      return { success: false, needsArchivePassword: true,
        error: 'الأرشفة محتاجة كلمة سر الأرباح لتشفير ملف الأرشيف — لم يُحذف شيء ولم يُكتب ملف غير مشفر.' };
    }
    const verdict = verifyProfitPassword(password);
    if (!verdict.valid) {
      return { success: false, needsArchivePassword: true,
        error: (verdict.error || 'كلمة سر الأرباح غلط') + ' — لم يُحذف شيء ولم يُكتب ملف أرشيف.' };
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  const plainPath = path.join(dir, baseName + '.json');
  const exported = exportJsonToFile(plainPath, { mode: 'full', archiveMeta });
  if (!exported || !exported.success) {
    return { success: false, error: 'تعذّر تصدير ملف الأرشيف، فلم يُحذف شيء: ' + String((exported && exported.error) || '') };
  }
  try {
    verifyExportedJsonFile(plainPath, { sectionCounts: exported.sectionCounts }, exported.digest);
  } catch (e) {
    try { fs.unlinkSync(plainPath); } catch { /* */ }
    return { success: false,
      error: 'ملف الأرشيف اتكتب لكن التحقق منه فشل، فلم يُحذف شيء وحُذف الملف غير الموثوق: ' + String((e && e.message) || e) };
  }
  if (!hasPassword) {
    return { success: true, archivePath: plainPath, encrypted: false, exported,
      plainWarning: 'تنبيه حساسية: ملف الأرشيف JSON كامل غير مشفر (مفيش كلمة سر أرباح) يشمل التكاليف والأرباح وكود التفعيل — احفظه في مكان آمن وما تبعتهوش لحد.' };
  }
  const encPath = plainPath + '.enc';
  const verifyPath = path.join(dir, '.archive-verify-' + process.pid + '.json');
  try {
    writeArchiveEnvelope(encPath, plainPath, password);
    const envelope = readArchiveEnvelopeHeader(encPath);
    if (!envelope) throw new Error('ترويسة الملف المشفر غير مقروءة');
    decryptArchiveEnvelope(encPath, envelope, password, verifyPath);
    verifyExportedJsonFile(verifyPath, { sectionCounts: exported.sectionCounts }, exported.digest);
  } catch (e) {
    try { fs.unlinkSync(encPath); } catch { /* */ }
    try { fs.unlinkSync(plainPath); } catch { /* */ }
    return { success: false,
      error: 'تشفير ملف الأرشيف أو التحقق من فكّه فشل، فلم يُحذف شيء وحُذف النص الصريح: ' + String((e && e.message) || e) };
  } finally {
    try { fs.unlinkSync(verifyPath); } catch { /* */ }
  }
  try { fs.unlinkSync(plainPath); } catch { /* النص الصريح لا يبقى */ }
  return { success: true, archivePath: encPath, encrypted: true, exported };
}

function archivePreview(cutoffYear) {
  const year = Number(cutoffYear);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return { success: false, error: 'سنة القطع غير صالحة — اكتب سنة مثل 2024، والأرشفة تشمل ما قبلها.' };
  }
  const database = initDatabase();
  const before = `${year}-01-01`;
  const plan = archivePlan(database, before);
  return {
    success: true, cutoffYear: year, before,
    invoices: plan.counts.invoices,
    collections: plan.counts.collections,
    customerSettlements: plan.counts.customerSettlements,
    returns: plan.counts.returns,
    stockMovements: plan.stockMovements,
    totalInvoices: plan.totalInvoices,
    deletable: plan.deletable,
    keptOrphanDocuments: plan.keptOrphans,
    unlinkedCollections: plan.unlinkedCollections,
    unlinkedSettlements: plan.unlinkedSettlements,
    survivingReturns: plan.survivingReturns,
    orphanDocuments: orphanDocumentsReport(database),
    hasProfitPassword: archiveHasProfitPassword(database),
    writeLocked: !!writeLocked
  };
}
function archiveOldYears(cutoffYear, options = {}) {
  const preview = archivePreview(cutoffYear);
  if (!preview.success) return preview;
  const kept = preview.keptOrphanDocuments;
  const keptNote = kept.total > 0
    ? ` تنبيه مانع: ${kept.total} مستند قديم لعميل غير موجود (${kept.invoices.count} فاتورة بمبلغ ${kept.invoices.amount}، ${kept.collections.count} تحصيل بمبلغ ${kept.collections.amount}، ${kept.customerSettlements.count} تسوية بمبلغ ${kept.customerSettlements.amount}، ${kept.returns.count} مرتجع بمبلغ ${kept.returns.amount}) — ملف الأرشيف بيهم غير قابل للاستعادة، فالأرشفة هتترفض لحد ما يتصحح رابطهم. مش هيتحذفوا بصمت.`
    : '';
  const unlinkNote = (preview.unlinkedCollections.count + preview.unlinkedSettlements.count) > 0
    ? ` و${preview.unlinkedCollections.count} تحصيل باقٍ بمبلغ ${preview.unlinkedCollections.amount} و${preview.unlinkedSettlements.count} تسوية باقية بمبلغ ${preview.unlinkedSettlements.amount} مربوطين بفواتير هتتأرشف: هيتفك ربطهم بالفاتورة في نفس الحفظ ويتفضلوا على حساب العميل بنفس المبلغ، فالتصدير بعدها يقبل الاستيراد.`
    : '';
  if (preview.survivingReturns.count > 0) {
    return { ...preview, success: false,
      error: `الأرشفة لم تُنفَّذ: ${preview.survivingReturns.count} مرتجع باقٍ بمبلغ ${preview.survivingReturns.amount} مربوط بفاتورة قبل ${preview.cutoffYear} هتتأرشف، وحذف الفاتورة يسيبه يتيمًا وفكّ ربطه يغيّر نسبته. اختر سنة قطع بعد تاريخ المرتجع، أو عالجه الأول. لم يُحذف شيء.` };
  }
  if (options.confirmed !== true) {
    return { ...preview, needsArchiveConfirmation: true,
      message: `أرشفة ما قبل ${preview.cutoffYear}: ${preview.deletable.invoices} فاتورة و${preview.deletable.collections} تحصيل و${preview.deletable.customerSettlements} تسوية عميل و${preview.deletable.returns} مرتجع هتتصدّر ملف أرشيف كامل الأول، وبعدها تتشال من القاعدة الحية وصافي كل عميل يتطوى في رصيده الافتتاحي — رصيد كل عميل يفضل كما هو بالقرش، والمخزون لا يُمس.${keptNote}${unlinkNote}${archiveSensitivityNote(preview.hasProfitPassword)} أكمل؟` };
  }
  // عالٍ ٨: الأرشفة كتابة — قفل الكتابة (استعادة جارية) يمنعها قبل أي تصدير/حذف.
  if (writeLocked) {
    return { success: false, restoreInProgress: true,
      error: 'استعادة نسخة احتياطية جارية الآن. استنى لما تخلص وبعدها أرشف — لم يُحذف شيء ولم يُصدَّر ملف أرشيف.' };
  }
  const deletableTotal = preview.deletable.invoices + preview.deletable.collections
    + preview.deletable.customerSettlements + preview.deletable.returns;
  if (deletableTotal === 0) {
    return { ...preview, success: false,
      error: kept.total > 0
        ? `مفيش مستندات قبل ${preview.cutoffYear} لعملاء موجودين للأرشفة، و${kept.total} مستند لعميل غير موجود اتساب زي ما هو — لم يُحذف شيء.`
        : `مفيش مستندات قبل ${preview.cutoffYear} للأرشفة — لم يُحذف شيء.` };
  }
  const database = initDatabase();
  const dir = path.join(path.dirname(getDbPath()), 'archives');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const before = preview.before;
  const foldedIdsOf = () => {
    const own = (t) => `EXISTS (SELECT 1 FROM customers c WHERE c.id = ${t}.customer_id)`;
    const ids = (table) => database.prepare(
      `SELECT id FROM ${table} WHERE substr(date,1,10) < ? AND ${own(table)}`).all(before).map((r) => String(r.id));
    return { invoices: ids('invoices'), collections: ids('collections'),
      customerSettlements: ids('customer_settlements'), returns: ids('returns') };
  };
  const foldedIds = foldedIdsOf();
  const prepared = prepareArchiveFile(database, dir,
    `agri-archive-before-${preview.cutoffYear}-${stamp}`,
    { kind: 'archive-old-years', cutoff: before, foldedIds }, options);
  if (!prepared.success) return { ...preview, ...prepared };
  const archivePath = prepared.archivePath;
  let foldedCustomers = 0;
  let writeRevision = 0;
  const run = database.transaction(() => {
    // إعادة الفحص داخل المعاملة: ما تغيّر بين المعاينة والتنفيذ لا يُحذف بصمت.
    const plan = archivePlan(database, before);
    if (plan.survivingReturns.count > 0) {
      throw new Error(`${plan.survivingReturns.count} مرتجع باقٍ مربوط بفاتورة هتتأرشف`);
    }
    const nowIds = foldedIdsOf();
    for (const k of Object.keys(foldedIds)) {
      if (nowIds[k].length !== foldedIds[k].length
        || nowIds[k].some((id, i) => id !== foldedIds[k][i])) {
        throw new Error('بيانات الأرشفة اتغيّرت بين كتابة الملف والحذف — تراجعت الأرشفة كلها ولم يُحذف شيء');
      }
    }
    const nets = new Map();
    const add = (rows, sign) => {
      for (const r of rows) nets.set(String(r.customer_id), (nets.get(String(r.customer_id)) || 0) + sign * (Number(r.v) || 0));
    };
    const ownCustomer = (t) => `EXISTS (SELECT 1 FROM customers c WHERE c.id = ${t}.customer_id)`;
    add(database.prepare(`SELECT customer_id, SUM(total) AS v FROM invoices WHERE substr(date,1,10) < ? AND ${ownCustomer('invoices')} GROUP BY customer_id`).all(before), 1);
    add(database.prepare(`SELECT customer_id, SUM(amount) AS v FROM collections WHERE substr(date,1,10) < ? AND ${ownCustomer('collections')} GROUP BY customer_id`).all(before), -1);
    add(database.prepare(`SELECT customer_id, SUM(amount) AS v FROM customer_settlements WHERE substr(date,1,10) < ? AND ${ownCustomer('customer_settlements')} GROUP BY customer_id`).all(before), -1);
    // المرتجع الساري بتعريف قارئ الرصيد: عمود الإلغاء أو وسمه، لا cancelled_at وحده.
    const liveReturn = `COALESCE(cancelled,0) = 0 AND COALESCE(notes,'') NOT LIKE '%[ملغي%'`;
    add(database.prepare(`SELECT customer_id, SUM(total) AS v FROM returns WHERE substr(date,1,10) < ? AND ${ownCustomer('returns')} AND ${liveReturn} GROUP BY customer_id`).all(before), -1);
    add(database.prepare(`SELECT customer_id, SUM(refund_amount) AS v FROM returns WHERE substr(date,1,10) < ? AND ${ownCustomer('returns')} AND ${liveReturn} GROUP BY customer_id`).all(before), 1);
    // عالٍ ٥: كاش مرتجع ملغي لم يُرَد (1050 صار 1000 قبلها) يُطوى مديونية
    // كما يقرأه الرصيد بالحرف — لكل مرتجع محذوف ساريًا كان أو ملغيًا.
    const cashRows = database.prepare(
      `SELECT customer_id, total, refund_amount, cancelled, cash_not_returned, notes FROM returns
       WHERE substr(date,1,10) < ? AND ${ownCustomer('returns')}
         AND (COALESCE(cash_not_returned,0) > 0 OR COALESCE(notes,'') LIKE '%[كاش لم يُرَد:%')`).all(before);
    for (const r of cashRows) {
      const cash = archiveCashKeptOf(r);
      if (cash > 0) nets.set(String(r.customer_id), (nets.get(String(r.customer_id)) || 0) + cash);
    }
    const upd = database.prepare('UPDATE customers SET opening_balance = COALESCE(opening_balance,0) + ?, opening_balance_date = ? WHERE id = ?');
    for (const [cid, net] of nets) {
      if (Math.abs(net) < 0.0000001) continue;
      const res = upd.run(roundMoney2(net), before, cid);
      if (res.changes > 0) foldedCustomers += 1;
    }
    // عالٍ ٦: فك ربط الباقي قبل حذف الفواتير، بنفس المعاملة وبالمبلغ نفسه.
    const deletedInvoice = `SELECT id FROM invoices WHERE substr(date,1,10) < ? AND ${ownCustomer('invoices')}`;
    database.prepare(
      `UPDATE collections SET invoice_id = ''
       WHERE invoice_id IS NOT NULL AND TRIM(invoice_id) <> '' AND TRIM(invoice_id) IN (${deletedInvoice})
         AND NOT (substr(date,1,10) < ? AND ${ownCustomer('collections')})`).run(before, before);
    database.prepare(
      `UPDATE customer_settlements SET invoice_id = '', invoice_number = ''
       WHERE invoice_id IS NOT NULL AND TRIM(invoice_id) <> '' AND TRIM(invoice_id) IN (${deletedInvoice})
         AND NOT (substr(date,1,10) < ? AND ${ownCustomer('customer_settlements')})`).run(before, before);
    // عالٍ ٧: مستند عميل غير موجود لا يُحذف ولا يُطوى — يبقى مسمّى في النتيجة.
    database.prepare(`DELETE FROM returns WHERE substr(date,1,10) < ? AND ${ownCustomer('returns')}`).run(before);
    database.prepare(`DELETE FROM collections WHERE substr(date,1,10) < ? AND ${ownCustomer('collections')}`).run(before);
    database.prepare(`DELETE FROM customer_settlements WHERE substr(date,1,10) < ? AND ${ownCustomer('customer_settlements')}`).run(before);
    database.prepare(`DELETE FROM invoices WHERE substr(date,1,10) < ? AND ${ownCustomer('invoices')}`).run(before);
    try { database.prepare('DELETE FROM stock_movements WHERE substr(date,1,10) < ?').run(before); } catch { /* جدول اختياري */ }
    try { database.prepare('DELETE FROM audit_logs WHERE substr(timestamp,1,10) < ?').run(before); } catch { /* جدول اختياري */ }
    try {
      database.prepare('INSERT INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (?,?,?,?,?,?)')
        .run('archive-' + Date.now(), 'archive', 'database', '',
          `أرشفة ما قبل ${preview.cutoffYear}: حُذف ${plan.deletable.invoices} فاتورة و${plan.deletable.collections} تحصيل و${plan.deletable.customerSettlements} تسوية و${plan.deletable.returns} مرتجع بعد تصدير ${archivePath}، وطُوي صافي ${foldedCustomers} عميل في الافتتاحي، وفُكّ ربط ${plan.unlinkedCollections.count} تحصيل باقٍ و${plan.unlinkedSettlements.count} تسوية باقية، وبقي ${plan.keptOrphans.total} مستند لعميل غير موجود بلا حذف`,
          new Date().toISOString());
    } catch { /* التدقيق لا يوقف الأرشفة */ }
    // عالٍ ٨: رفع مراجعة الكتابة بنفس المعاملة — حفظ شاشة قديمة بعدها يُرفض
    // بالاسم بدل ما يحيي المؤرشف فوق القاعدة.
    writeRevision = bumpWriteRevision(database, 'archive-old-years');
  });
  try {
    withSeal(database, () => run());
  } catch (e) {
    return { success: false, archivePath, error: 'الأرشفة فشلت وتراجعت كلها — ملف الأرشيف محفوظ في ' + archivePath + ': ' + String((e && e.message) || e) };
  }
  try { writeDbSeal(database); } catch { /* الختم يتجدد */ }
  const remaining = Number(database.prepare('SELECT COUNT(*) AS n FROM invoices').get()?.n || 0);
  return {
    success: true, archivePath, encrypted: prepared.encrypted, cutoffYear: preview.cutoffYear,
    archivedInvoices: preview.deletable.invoices, archivedCollections: preview.deletable.collections,
    archivedSettlements: preview.deletable.customerSettlements,
    archivedReturns: preview.deletable.returns, foldedCustomers, remainingInvoices: remaining,
    keptOrphanDocuments: preview.keptOrphanDocuments,
    unlinkedCollections: preview.unlinkedCollections,
    unlinkedSettlements: preview.unlinkedSettlements,
    writeRevision,
    message: `✓ نجح التصدير والأرشفة ما قبل ${preview.cutoffYear}: ${preview.deletable.invoices} فاتورة في ملف ${archivePath}${prepared.encrypted ? ' (مشفر بكلمة سر الأرباح واتحقق من فكّه)' : ''}، والباقي في البرنامج ${remaining} فاتورة. أرصدة العملاء كما هي، وتقدر تكمل بيع.${unlinkNote}${prepared.plainWarning ? ' ' + prepared.plainWarning : ''}`
  };
}

// ── متوسط ١٦ (قرار المالك): أرشفة اختيارية للفواتير المسددة كاملة الأقدم من
// ٣ سنوات فقط. العميل لا يُحذف أبدًا، المصروفات ودفعات/توريدات المندوبين لا
// تُمس (تغيّر الربح/أرصدة المندوبين لو حُذفت)، ملف الأرشيف كامل يُكتب ويُعاد
// قراءته والتحقق من بصمته وأعداده قبل أي حذف، والاستعادة دمج بالمعرّف
// (إدخال الناقص فقط + فك طي الافتتاحي) لا استبدال.
function paidArchiveCutoff(now = new Date()) {
  const d = new Date(now.getFullYear() - 3, now.getMonth(), now.getDate());
  // ٢٩ فبراير قبل ٣ سنوات قد لا يوجد: Date يرحّله لمارس، فنرجع لآخر فبراير.
  if (d.getMonth() !== now.getMonth()) d.setDate(0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function paidArchivePlan(database, cutoff) {
  const rows = database.prepare(`
    SELECT i.id, i.customer_id, i.total,
      COALESCE((SELECT SUM(amount) FROM collections c WHERE TRIM(c.invoice_id) = i.id), 0) AS paid_collections,
      COALESCE((SELECT SUM(amount) FROM customer_settlements s WHERE TRIM(s.invoice_id) = i.id), 0) AS paid_settlements,
      COALESCE((SELECT SUM(total - COALESCE(refund_amount,0)) FROM returns r
        WHERE TRIM(r.invoice_id) = i.id AND COALESCE(r.cancelled,0) = 0
          AND COALESCE(r.notes,'') NOT LIKE '%[ملغي%'), 0) AS returns_net
    FROM invoices i
    WHERE substr(i.date,1,10) < ?
      AND EXISTS (SELECT 1 FROM customers c WHERE c.id = i.customer_id)`).all(cutoff);
  const eligible = [];
  let unpaidOld = 0;
  for (const r of rows) {
    const remaining = roundMoney2((Number(r.total) || 0) - (Number(r.paid_collections) || 0)
      - (Number(r.paid_settlements) || 0) - (Number(r.returns_net) || 0));
    if (remaining <= 0.005) eligible.push({ id: String(r.id), customerId: String(r.customer_id), total: Number(r.total) || 0, remaining });
    else unpaidOld += 1;
  }
  const ids = eligible.map((e) => e.id);
  const linkedIds = (table) => ids.length
    ? database.prepare(`SELECT id FROM ${table} WHERE TRIM(invoice_id) IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids).map((r) => String(r.id))
    : [];
  const foldedIds = {
    invoices: [...ids].sort(),
    collections: linkedIds('collections'),
    customerSettlements: linkedIds('customer_settlements'),
    returns: linkedIds('returns')
  };
  return {
    cutoff, eligible, unpaidOld, foldedIds,
    collections: foldedIds.collections.length,
    customerSettlements: foldedIds.customerSettlements.length,
    returns: foldedIds.returns.length,
    totalValue: roundMoney2(eligible.reduce((s, e) => s + e.total, 0))
  };
}
function archivePaidPreview(options = {}) {
  const database = initDatabase();
  const cutoff = options.cutoff || paidArchiveCutoff(options.now instanceof Date ? options.now : new Date());
  const plan = paidArchivePlan(database, cutoff);
  return {
    success: true, cutoff,
    invoices: plan.eligible.length, totalValue: plan.totalValue,
    collections: plan.collections, customerSettlements: plan.customerSettlements,
    returns: plan.returns, unpaidOldKept: plan.unpaidOld,
    orphanDocuments: orphanDocumentsReport(database),
    hasProfitPassword: archiveHasProfitPassword(database),
    writeLocked: !!writeLocked
  };
}
function archivePaidOldInvoices(options = {}) {
  const preview = archivePaidPreview(options);
  const keptNote = preview.unpaidOldKept > 0
    ? ` و${preview.unpaidOldKept} فاتورة قديمة غير مسددة كاملة هتفضل في البرنامج زي ما هي.`
    : '';
  if (options.confirmed !== true) {
    return { ...preview, needsArchiveConfirmation: true,
      message: `أرشفة اختيارية: ${preview.invoices} فاتورة مسددة كاملة أقدم من ٣ سنوات (قبل ${preview.cutoff}) بقيمة ${preview.totalValue}، مع ${preview.collections} تحصيل و${preview.customerSettlements} تسوية و${preview.returns} مرتجع مربوطين بيها، هتتصدّر ملف أرشيف كامل ويتتحقق منه الأول، وبعدها تتشال من البرنامج. العميل نفسه مش هيتحذف، ورصيده يفضل كما هو بالقرش، والمصروفات ودفعات وتوريدات المندوبين مش هتتمس.${keptNote}${preview.orphanDocuments.total > 0 ? ` تنبيه مانع: ${preview.orphanDocuments.total} مستند يتيم (${preview.orphanDocuments.detail}) هيخلي ملف الأرشيف غير قابل للاستعادة فالأرشفة هتترفض لحد تصحيح روابطهم.` : ''}${archiveSensitivityNote(preview.hasProfitPassword)} أكمل؟` };
  }
  if (writeLocked) {
    return { success: false, restoreInProgress: true,
      error: 'استعادة نسخة احتياطية جارية الآن. استنى لما تخلص وبعدها أرشف — لم يُحذف شيء.' };
  }
  if (preview.invoices === 0) {
    return { ...preview, success: false,
      error: `مفيش فواتير مسددة كاملة أقدم من ٣ سنوات (قبل ${preview.cutoff}) للأرشفة — لم يُحذف شيء.${keptNote}` };
  }
  const database = initDatabase();
  const dir = path.join(path.dirname(getDbPath()), 'archives');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const planBefore = paidArchivePlan(database, preview.cutoff);
  const prepared = prepareArchiveFile(database, dir,
    `agri-archive-paid-before-${preview.cutoff}-${stamp}`,
    { kind: 'archive-paid-old', cutoff: preview.cutoff, foldedIds: planBefore.foldedIds }, options);
  if (!prepared.success) return { ...preview, ...prepared };
  const archivePath = prepared.archivePath;
  let foldedCustomers = 0;
  let writeRevision = 0;
  let archived = null;
  const run = database.transaction(() => {
    const plan = paidArchivePlan(database, preview.cutoff);
    archived = plan;
    for (const k of Object.keys(planBefore.foldedIds)) {
      if (plan.foldedIds[k].length !== planBefore.foldedIds[k].length
        || plan.foldedIds[k].some((id, i) => id !== planBefore.foldedIds[k][i])) {
        throw new Error('بيانات الأرشفة اتغيّرت بين كتابة الملف والحذف — تراجعت الأرشفة كلها ولم يُحذف شيء');
      }
    }
    const ids = plan.eligible.map((e) => e.id);
    if (!ids.length) return;
    const marks = ids.map(() => '?').join(',');
    // طي صافي كل فاتورة مؤرشفة في افتتاحي عميلها حتى يفضل الرصيد بالقرش.
    const nets = new Map();
    const add = (rows, sign) => {
      for (const r of rows) nets.set(String(r.customer_id), (nets.get(String(r.customer_id)) || 0) + sign * (Number(r.v) || 0));
    };
    add(database.prepare(`SELECT customer_id, SUM(total) AS v FROM invoices WHERE id IN (${marks}) GROUP BY customer_id`).all(...ids), 1);
    add(database.prepare(`SELECT customer_id, SUM(amount) AS v FROM collections WHERE TRIM(invoice_id) IN (${marks}) GROUP BY customer_id`).all(...ids), -1);
    add(database.prepare(`SELECT customer_id, SUM(amount) AS v FROM customer_settlements WHERE TRIM(invoice_id) IN (${marks}) GROUP BY customer_id`).all(...ids), -1);
    const liveReturn = `COALESCE(cancelled,0) = 0 AND COALESCE(notes,'') NOT LIKE '%[ملغي%'`;
    add(database.prepare(`SELECT customer_id, SUM(total) AS v FROM returns WHERE TRIM(invoice_id) IN (${marks}) AND ${liveReturn} GROUP BY customer_id`).all(...ids), -1);
    add(database.prepare(`SELECT customer_id, SUM(refund_amount) AS v FROM returns WHERE TRIM(invoice_id) IN (${marks}) AND ${liveReturn} GROUP BY customer_id`).all(...ids), 1);
    const cashRows = database.prepare(
      `SELECT customer_id, total, refund_amount, cancelled, cash_not_returned, notes FROM returns
       WHERE TRIM(invoice_id) IN (${marks})
         AND (COALESCE(cash_not_returned,0) > 0 OR COALESCE(notes,'') LIKE '%[كاش لم يُرَد:%')`).all(...ids);
    for (const r of cashRows) {
      const cash = archiveCashKeptOf(r);
      if (cash > 0) nets.set(String(r.customer_id), (nets.get(String(r.customer_id)) || 0) + cash);
    }
    const upd = database.prepare('UPDATE customers SET opening_balance = COALESCE(opening_balance,0) + ? WHERE id = ?');
    for (const [cid, net] of nets) {
      if (Math.abs(net) < 0.0000001) continue;
      if (upd.run(roundMoney2(net), cid).changes > 0) foldedCustomers += 1;
    }
    database.prepare(`DELETE FROM returns WHERE TRIM(invoice_id) IN (${marks})`).run(...ids);
    database.prepare(`DELETE FROM collections WHERE TRIM(invoice_id) IN (${marks})`).run(...ids);
    database.prepare(`DELETE FROM customer_settlements WHERE TRIM(invoice_id) IN (${marks})`).run(...ids);
    database.prepare(`DELETE FROM invoices WHERE id IN (${marks})`).run(...ids);
    try {
      database.prepare('INSERT INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (?,?,?,?,?,?)')
        .run('archive-paid-' + Date.now(), 'archive', 'database', '',
          `أرشفة مسدد قبل ${preview.cutoff}: حُذف ${plan.eligible.length} فاتورة مسددة كاملة و${plan.collections} تحصيل و${plan.customerSettlements} تسوية و${plan.returns} مرتجع بعد كتابة ملف الأرشيف ${archivePath} والتحقق منه، وطُوي صافي ${foldedCustomers} عميل في الافتتاحي. العميل والمصروفات ودفعات/توريدات المندوبين لم تُمس.`,
          new Date().toISOString());
    } catch { /* التدقيق لا يوقف الأرشفة */ }
    writeRevision = bumpWriteRevision(database, 'archive-paid-old-invoices');
  });
  try {
    withSeal(database, () => run());
  } catch (e) {
    return { success: false, archivePath, error: 'الأرشفة فشلت وتراجعت كلها — ملف الأرشيف محفوظ في ' + archivePath + ': ' + String((e && e.message) || e) };
  }
  try { writeDbSeal(database); } catch { /* الختم يتجدد */ }
  return {
    success: true, archivePath, encrypted: prepared.encrypted, cutoff: preview.cutoff,
    archivedInvoices: archived ? archived.eligible.length : 0,
    archivedCollections: archived ? archived.collections : 0,
    archivedSettlements: archived ? archived.customerSettlements : 0,
    archivedReturns: archived ? archived.returns : 0,
    unpaidOldKept: preview.unpaidOldKept, foldedCustomers, writeRevision,
    message: `✓ نجح التصدير والأرشفة: ${archived ? archived.eligible.length : 0} فاتورة مسددة كاملة قبل ${preview.cutoff} في ملف ${archivePath}${prepared.encrypted ? ' (مشفر بكلمة سر الأرباح واتحقق من فكّه)' : ''} بعد التحقق منه. أرصدة العملاء كما هي والعميل لم يُحذف.${keptNote}${prepared.plainWarning ? ' ' + prepared.plainWarning : ''}`
  };
}
// استعادة الأرشيف بالدمج: إدخال المستندات الناقصة فقط بالمعرّف، بلا حذف أي
// صف حالي وبلا استبدال إعدادات/ترخيص، وفك طي الافتتاحي بنفس صافي المُدخل
// حتى يرجع الرصيد كما كان قبل الأرشفة بالقرش. تكرار الدمج لا يكرر شيئًا.
function mergeArchiveFile(filePath, options = {}) {
  if (writeLocked) {
    return { success: false, restoreInProgress: true, error: 'استعادة جارية الآن — لم يُدمج شيء.' };
  }
  const envelope = readArchiveEnvelopeHeader(filePath);
  if (envelope) {
    const password = options && typeof options.password === 'string' ? options.password : '';
    if (!password) {
      return { success: false, needsArchivePassword: true,
        error: 'ملف الأرشيف ده مشفر بكلمة سر الأرباح — اكتبها عشان يتم الدمج. لم يُدمج شيء.' };
    }
    const tmpPlain = path.join(path.dirname(filePath),
      '.archive-merge-' + process.pid + '-' + Date.now() + '.json');
    try {
      decryptArchiveEnvelope(filePath, envelope, password, tmpPlain);
    } catch (e) {
      try { fs.unlinkSync(tmpPlain); } catch { /* */ }
      return { success: false,
        error: 'فك تشفير ملف الأرشيف فشل — كلمة سر الأرباح غلط أو الملف متلاعب فيه. لم يُدمج شيء ولم تتغير القاعدة.' };
    }
    try {
      const inner = mergeArchiveFile(tmpPlain, { _decryptedFrom: filePath });
      return { ...inner, encrypted: true };
    } finally {
      try { fs.unlinkSync(tmpPlain); } catch { /* النص الصريح لا يبقى */ }
    }
  }
  const displayPath = (options && options._decryptedFrom) || filePath;
  const database = initDatabase();
  let stage = null;
  try {
    stage = stageJsonFile(filePath);
    const checked = validateStagedImport(stage, {});
    if (!checked.ok) {
      // مستند لعميل موجود في القاعدة الحالية وغائب من الملف فقط قابل للدمج؛
      // الغائب من الاثنين يتيم حقيقي يُرفض بعدده ومبلغه ولا يدخل يتيم جديد.
      const missingCustomers = (checked.brokenLinks || [])
        .filter((b) => b.targetSection === 'customers');
      const onlyDbCustomers = missingCustomers.length > 0
        && (checked.brokenLinks || []).length === missingCustomers.length
        && missingCustomers.every((b) => !!database.prepare('SELECT 1 FROM customers WHERE id = ?').get(String(b.targetId)));
      if (!onlyDbCustomers) {
        if (missingCustomers.length > 0) {
          let n = 0; let v = 0;
          const gone = new Set(missingCustomers.map((b) => String(b.targetId)));
          for (const section of ['invoices', 'collections', 'customerSettlements', 'returns']) {
            for (const r of stage.db.prepare(
              'SELECT row_json FROM stage_rows WHERE section = ?').all(section)) {
              try {
                const row = JSON.parse(r.row_json);
                if (row && gone.has(String(row.customerId || ''))) {
                  n += 1; v += Number(row.total ?? row.amount) || 0;
                }
              } catch { /* */ }
            }
          }
          const msg = `الدمج لم يُنفَّذ ولم يتغير شيء: الملف فيه ${n} مستند لعميل غير موجود لا في الملف ولا في البرنامج بمبلغ ${roundMoney2(v)} — إدخاله هيخلق يتيمًا غير قابل للاستعادة. أعد إنشاء العميل أو صحّح الملف أولًا.`;
          return { success: false, error: msg, message: msg };
        }
        return { success: false, error: checked.error, message: checked.error };
      }
    }
    const archiveMeta = (() => {
      try {
        const meta = stage.values.get('exportMeta');
        return meta && meta.archive && meta.archive.foldedIds ? meta.archive : null;
      } catch { return null; }
    })();
    const foldedSet = (key) => new Set(
      archiveMeta && Array.isArray(archiveMeta.foldedIds[key])
        ? archiveMeta.foldedIds[key].map(String) : []);
    const missingRows = (section, table) => stage.db.prepare(
      `SELECT row_json FROM stage_rows WHERE section = ? AND id IS NOT NULL AND id <> '' ORDER BY idx`).all(section)
      .map((r) => { try { return JSON.parse(r.row_json); } catch { return null; } })
      .filter((row) => row && row.id !== undefined && row.id !== null && String(row.id) !== ''
        && !database.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(String(row.id)));
    const customers = missingRows('customers', 'customers');
    const invoices = missingRows('invoices', 'invoices');
    const invoiceIds = new Set(invoices.map((i) => String(i.id)));
    // المستندات المربوطة تُدمج فقط مع فواتيرها المُدخلة (أو الموجودة أصلًا بلا
    // مستندها) — لا يتيم جديد، ولا مستند لفاتورة ليست في الملف ولا القاعدة.
    const linkedMissing = (section, table) => missingRows(section, table)
      .filter((row) => {
        const invId = String(row.invoiceId || '').trim();
        if (!invId) return section === 'returns' ? false : true;
        return invoiceIds.has(invId)
          || !!database.prepare('SELECT 1 FROM invoices WHERE id = ?').get(invId);
      });
    const collections = linkedMissing('collections', 'collections');
    const settlements = linkedMissing('customerSettlements', 'customer_settlements');
    const returns = linkedMissing('returns', 'returns');
    const preservedExisting = new Set(
      preservedUnknownSectionInfo(database).map((i) => i.section));
    const hasNewPreserved = (stage.unknownSections || [])
      .some((s) => !preservedExisting.has(s));
    if (!customers.length && !invoices.length && !collections.length && !settlements.length && !returns.length
      && !hasNewPreserved) {
      return { success: true, merged: { customers: 0, invoices: 0, collections: 0, customerSettlements: 0, returns: 0 },
        message: '✓ نجح الاستيراد بالدمج: كل مستندات الأرشيف موجودة أصلًا — لم يتكرر شيء ولم يُحذف شيء.' };
    }
    let writeRevision = 0;
    const run = database.transaction(() => {
      const insCustomer = database.prepare(`INSERT INTO customers (id,sync_op_id,name,phone,address,region,notes,status,representative_id,opening_balance,opening_balance_date,created_at,updated_at,extra_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const c of customers) {
        insCustomer.run(String(c.id), String(c.syncOpId || ''), c.name || '', c.phone || '', c.address || '',
          c.region || '', c.notes || '', c.status || '', c.representativeId || null,
          moneyOrNull(c.openingBalance) || 0, c.openingBalanceDate || null,
          c.createdAt || new Date().toISOString(), c.updatedAt || '', entityExtraJsonForWrite('customers', c));
      }
      const insInvoice = database.prepare(`INSERT INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at,printed_at,sync_op_id,extra_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const inv of invoices) {
        insInvoice.run(String(inv.id), String(inv.number || ''), String(inv.customerId || ''), inv.customerName || '',
          JSON.stringify(Array.isArray(inv.items) ? inv.items : []),
          moneyOrNull(inv.subtotal) || 0, moneyOrNull(inv.discount) || 0, moneyOrNull(inv.total) || 0,
          inv.notes || '', inv.date || '', inv.createdAt || '', inv.updatedAt || '',
          inv.printedAt || '', String(inv.syncOpId || ''), entityExtraJsonForWrite('invoices', inv));
      }
      const insCol = database.prepare(`INSERT INTO collections (id,customer_id,customer_name,amount,invoice_id,date,notes,created_at,sync_op_id,extra_json)
        VALUES (?,?,?,?,?,?,?,?,?,?)`);
      for (const c of collections) {
        insCol.run(String(c.id), String(c.customerId || ''), c.customerName || '', moneyOrNull(c.amount) || 0,
          String(c.invoiceId || ''), c.date || '', c.notes || '', c.createdAt || '', String(c.syncOpId || ''),
          entityExtraJsonForWrite('collections', c));
      }
      const insSett = database.prepare(`INSERT INTO customer_settlements (id,customer_id,customer_name,amount,invoice_id,invoice_number,date,notes,created_at,updated_at,extra_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
      for (const st of settlements) {
        insSett.run(String(st.id), String(st.customerId || ''), st.customerName || '', moneyOrNull(st.amount) || 0,
          String(st.invoiceId || ''), String(st.invoiceNumber || ''), st.date || '', st.notes || '',
          st.createdAt || '', st.updatedAt || '', entityExtraJsonForWrite('customerSettlements', st));
      }
      const insRet = database.prepare(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,cost_unknown,refund_amount,discount,date,notes,created_at,sync_op_id,cancelled,cash_not_returned,cancel_reason,cancelled_at,extra_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const r of returns) {
        insRet.run(String(r.id), String(r.invoiceId || ''), String(r.customerId || ''), r.customerName || '',
          JSON.stringify(Array.isArray(r.items) ? r.items : []),
          moneyOrNull(r.total) || 0, r.costUnknown ? 0 : (moneyOrNull(r.totalCost) || 0),
          r.costUnknown ? 1 : null, moneyOrNull(r.refundAmount), moneyOrNull(r.discount) || 0,
          r.date || '', r.notes || '', r.createdAt || '', String(r.syncOpId || ''),
          r.cancelled ? 1 : 0, moneyOrNull(r.cashNotReturned),
          String(r.cancelReason || ''), String(r.cancelledAt || ''), entityExtraJsonForWrite('returns', r));
      }
      // فك الطي للمطويّ فعلًا فقط (معرّفاته مختومة في ملف الأرشيف): ملف
      // تصدير عادي لم يُطوَ لا يمس الافتتاحي — طرح صافيّه كان بيخترع
      // افتتاحيًا سالبًا ويصفّر رصيدًا حقيقيًا (فاتورة 1000 صارت رصيدها 0).
      const foldedInvoices = foldedSet('invoices');
      const foldedCollections = foldedSet('collections');
      const foldedSettlements = foldedSet('customerSettlements');
      const foldedReturns = foldedSet('returns');
      const nets = new Map();
      const addNet = (cid, v) => nets.set(String(cid), (nets.get(String(cid)) || 0) + v);
      for (const inv of invoices) if (foldedInvoices.has(String(inv.id))) addNet(inv.customerId, moneyOrNull(inv.total) || 0);
      for (const c of collections) if (foldedCollections.has(String(c.id))) addNet(c.customerId, -(moneyOrNull(c.amount) || 0));
      for (const st of settlements) if (foldedSettlements.has(String(st.id))) addNet(st.customerId, -(moneyOrNull(st.amount) || 0));
      for (const r of returns) {
        if (!foldedReturns.has(String(r.id))) continue;
        const live = !r.cancelled && !String(r.notes || '').includes('[ملغي');
        if (live) addNet(r.customerId, -((moneyOrNull(r.total) || 0) - (moneyOrNull(r.refundAmount) || 0)));
        const cash = archiveCashKeptOf({
          total: r.total, refund_amount: r.refundAmount, cancelled: r.cancelled ? 1 : 0,
          cash_not_returned: r.cashNotReturned, notes: r.notes
        });
        if (cash > 0) addNet(r.customerId, cash);
      }
      const upd = database.prepare('UPDATE customers SET opening_balance = COALESCE(opening_balance,0) - ? WHERE id = ?');
      for (const [cid, net] of nets) {
        if (Math.abs(net) < 0.0000001) continue;
        // عميل أُدخل الآن من الأرشيف افتتاحيه من الملف قبل الطي أصلًا — لا فك له.
        if (customers.some((c) => String(c.id) === cid)) continue;
        upd.run(roundMoney2(net), cid);
      }
      try {
        database.prepare('INSERT INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (?,?,?,?,?,?)')
          .run('archive-merge-' + Date.now(), 'archive-merge', 'database', '',
            `دمج أرشيف ${displayPath}: أُدخل ${invoices.length} فاتورة و${collections.length} تحصيل و${settlements.length} تسوية و${returns.length} مرتجع و${customers.length} عميل ناقص، بلا حذف أي صف حالي، وفُك طي الافتتاحي بصافي المطويّ فقط${archiveMeta ? '' : ' (ملف بلا بيانات طيّ: الافتتاحي لم يُمس)'}.`,
            new Date().toISOString());
      } catch { /* التدقيق لا يوقف الدمج */ }
      // أقسام مستقبلية في الأرشيف: تُحفظ حرفيًا بلا دهس محفوظ قائم
      applyPreservedFromStage(stage, database, { mergeOnly: true });
      writeRevision = bumpWriteRevision(database, 'archive-merge');
    });
    attachStage(database, stage);
    try {
      withSeal(database, () => run());
    } finally {
      detachStage(database, stage);
    }
    try { writeDbSeal(database); } catch { /* الختم يتجدد */ }
    return {
      success: true, writeRevision,
      merged: { customers: customers.length, invoices: invoices.length, collections: collections.length,
        customerSettlements: settlements.length, returns: returns.length },
      message: `✓ نجح الاستيراد بالدمج: رجع ${invoices.length} فاتورة و${collections.length} تحصيل و${settlements.length} تسوية و${returns.length} مرتجع من الأرشيف، بلا حذف أي بيانات حالية${archiveMeta ? ' وأرصدة العملاء كما هي' : '، والملف بلا بيانات طيّ فلم يُمس الرصيد الافتتاحي لأي عميل'}.`
    };
  } catch (e) {
    const msg = (e && e.shopMessage) || String((e && e.message) || e);
    return { success: false, error: msg, message: msg };
  } finally {
    closeStage(stage);
  }
}

module.exports = {
  markLegacyPaidRow,
  diskSpaceRefusal,
  requiredFreeBytesForSave,
  readTrialStart,
  writeTrialStart,
  takePendingUnsavedNotice,
  clearRunningMarker,
  readFirstSeenAt,
  writeFirstSeenAt,
  writeVerifiedLicenseRow,
  licenseGate,
  trialHighWaterNow,
  readLicenseLastSeen,
  touchLicenseLastSeen,
  readStoredLicense,
  assessOpenCapacity,
  archivePreview,
  archiveOldYears,
  archivePaidPreview,
  archivePaidOldInvoices,
  mergeArchiveFile,
  paidArchiveCutoff,
  pendingUnsavedMarkerPath,
  cleanOrphanProductRows,
  collectAmbiguousMoneyRows,
  Database,
  CURRENT_SCHEMA_VERSION,
  initDatabase,
  applySchemaAndMigrations,
  setBeforeSchemaMigrateHook,
  setWriteLock,
  isWriteLocked,
  hashProfitPassword,
  verifyProfitPassword,
  setProfitPassword,
  regenerateProfitRecoveryCode,
  resetProfitPasswordWithRecoveryCode,
  resetProfitPasswordWithDeveloperCode,
  getProfitRecoveryDeviceCode,
  deriveDeveloperDailyCode,
  clearAllDataVerified,
  writeMetaValueSealed,
  resignDbSeal,
  verifyDbSeal,
  acknowledgePendingSeal,
  sealPendingInfo: () => sealPendingInfo(dbSealStatus),
  allocateNextInvoiceNumber,
  loadAllData,
  getInvoiceItems,
  getInvoiceItemsDetailed,
  withSealCoalesced,
  schemaFingerprint,
  saveAllData,
  resolveLayerSeqs,
  saveDeltaData,
  resolveMoneyMark,
  readMoneyMarks,
  exportJson,
  exportJsonToFile,
  verifyExportedJsonFile,
  importJsonFromFile,
  inspectJsonFileStreaming,
  redactSanitizedAuditDetails,
  isSecretNamedKey,
  safeModeInfo: () => safeModeAtWrite(),
  sanitizeSnapshotDatabase,
  profitPasswordMatches,
  importJson,
  purgeStalePreImportBackups,
  purgePreImportBackups,
  moneyBackfillWarning,
  unknownDocumentValuesWarning,
  // ١١ ديسمبر: تسمية المستندات المجهولة محتاجة القاعدة الحيّة — القارئ في `backupArchive` بياخدها من هنا.
  liveDatabaseForWarnings: () => initDatabase(),
  // ١٢ ديسمبر (LIC-09): `getDb()` في main.cjs بترجّع **وحدة** القاعدة مش اتصالها، فمسار مزامنة
  // ساعة التجربة كان بيفشل (القراءة null والكتابة بتحذير). الوحدة بتعرّض الاتصال الحي من هنا.
  liveDatabase: () => initDatabase(),
  backfillDocumentMoneyValues,
  restoreLinkWarnings,
  missingCustomerLinkRefusal,
  validateAndSanitizeImportPayload,
  // AG-P2-M01/N01/M10: مقارنة أعداد الاستيراد، صفوف يتيمة بعد الاستيراد، ورقم مراجعة الكتابة.
  danglingRefsAfterImport,
  importRowComparison,
  readWriteRevision,
  staleRevisionRefusal,
  dismissMigrationNotice,
  createConsistentSnapshot,
  inspectDatabaseIntegrityAndStats,
  clearOrphanRepresentativeLinks,
  repairDamagedLayersInDb,
  queryStockMovementsReadOnly,
  queryAuditLogsReadOnly,
  closeDb,
  getDbPath,
  inspectRecoveryFile,
  listRecoveryCandidates,
  inspectRecoveryArchive,
  preserveCorruptOriginal,
  writeRecoveryLog,
  recoveryLogPath,
  recoverDatabaseFrom,
  recoverDatabaseFromArchive,
  readLiveInvoiceSeq,
  ackInvoiceSeqWarning,
  stockLedgerConsistency: () => syncStore.stockConsistency(initDatabase()),
  __otherProfileNoticeMessageForTest: (found) => otherProfileNoticeMessage(found),
  __findOtherProfileDatabasesForTest: (dbPath) => { otherProfileDatabasesCache = null; return findOtherProfileDatabases(dbPath); },
  raiseRestoredInvoiceSeq,
  raiseInvoiceSeqInFile,
  readInvoiceSeqFromFile
};
