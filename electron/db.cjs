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

let db = null;
let writeLocked = false;
let beforeSchemaMigrateHook = null;
const CURRENT_SCHEMA_VERSION = '4';
/** PC-031/PC-027: نتيجة آخر تحقق من ختم القاعدة (يتحسب عند الفتح وعند كل حفظ). */
let dbSealStatus = { known: false, match: true };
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
      invoice_paper_size TEXT DEFAULT ''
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
    const rows = database.prepare(`SELECT * FROM ${table} ORDER BY date`).all();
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
      rows = database.prepare(`SELECT id, items_json, ${spec.valueCol} AS v FROM ${spec.table}`).all();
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
  try { database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('money_backfill_v2_done', ?)").run(new Date().toISOString()); } catch { /* علامة */ }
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

  const returnsExistedBefore = tableExists(database, 'returns');
  const returnsHadTotalCostBefore = returnsExistedBefore && getTableColumns(database, 'returns').includes('total_cost');

  const schemaTx = database.transaction(() => {
    // M-32: إنشاء الجداول الأساسية جوا **نفس** معاملة الترقية. كان قبلها، فانقطاع في نص الترقية
    // كان بيسيب ملفاً نص مرقّى: الجداول موجودة والأعمدة/النسخة لسه ما اتكتبتش.
    ensureBaseTables(database);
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
    // D-01: عمود «آخر طبع» للفواتير في التثبيتات الموجودة. '' = مش متطبوعة (نفس معنى غياب الحقل).
    addColumnIfMissing(database, 'invoices', 'printed_at', 'TEXT DEFAULT ""');
    // PC-073: مقاس ورق الفاتورة في التثبيتات الموجودة. '' = ما اتحددش (الافتراضي في الواجهة A4).
    addColumnIfMissing(database, 'settings', 'invoice_paper_size', 'TEXT DEFAULT ""');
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
    database.exec('UPDATE inventory_layers SET seq = rowid WHERE seq IS NULL OR seq = 0');

    addColumnIfMissing(database, 'payments', 'stock_receipt_id', 'TEXT DEFAULT ""');
    addColumnIfMissing(database, 'collections', 'invoice_id', 'TEXT DEFAULT ""');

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
    `);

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
      try { writeDbSeal(candidateDb); } catch { /* الختم مش سبب فشل الفتح */ }
    } else if (!(dbSealStatus && dbSealStatus.known)) {
      // ١٥ ديسمبر (مقاس على tip33 + مسار أول تشغيل): قاعدة **جديدة** مالهاش ختم، والفتح نفسه
      // بيكتب فيها (`first_seen_at` وعلامة التشغيل) — والكتابة دي بتختم الملف في **نص** الفتح،
      // فأول حفظ بعد كده بيقرا الختم قديماً ويرفض «البيانات اتغيّرت من برّه البرنامج» ومفيش صف
      // بيتكتب. الختم بيتكتب هنا **بعد** آخر كتابة في الفتح. مفيش ختم سابق نحميه في الحالة دي،
      // والتعديل الخارجي على قاعدة موجودة بيتكشف في المقارنة اللي فوق قبل أي كتابة مننا.
      try { writeDbSeal(candidateDb); } catch { /* الختم مش سبب فشل الفتح */ }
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

function roundMoney2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return n;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const MONEY_ROW_FIELDS = {
  customers: ['openingBalance'],
  products: ['purchasePrice', 'salePrice'],
  invoices: ['subtotal', 'discount', 'total'],
  collections: ['amount'],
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
        const rounded = isRate ? roundRate4(numeric) : roundMoney2(numeric);
        row[field] = Number.isFinite(rounded) ? rounded : 0;
      }
      if (Array.isArray(row.items)) {
        for (const item of row.items) {
          if (!item || typeof item !== 'object') continue;
          for (const field of MONEY_ITEM_FIELDS) {
            if (item[field] === null || item[field] === undefined || item[field] === '') continue;
            if (typeof item[field] !== 'number' && (moneyReadingStrict(item[field]).ambiguous || isUnreadableMoneyText(item[field]))) continue;
            const numeric = typeof item[field] === 'number' ? item[field] : moneyReadingStrict(item[field]).value;
            const rounded = RATE_ITEM_FIELDS.includes(field) ? roundRate4(numeric) : roundMoney2(numeric);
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
        const rounded = RATE_ITEM_FIELDS.includes(field) ? roundRate4(numeric) : roundMoney2(numeric);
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
    id: r.id, name: r.name, phone: r.phone || '', company: r.company || '',
    region: r.region || '', notes: r.notes || '', createdAt: r.created_at, updatedAt: r.updated_at,
    openingBalance: moneyOrNull(r.opening_balance) ?? 0,
    ...(r.opening_balance_date ? { openingBalanceDate: String(r.opening_balance_date) } : {})
  };
}

function rowToProduct(r) {
  return {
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
    licenseCode: licenseRow?.license_code || undefined,
    lastSeenAt: licenseRow?.last_seen_at || null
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
      const storedCode = String(licenseRow.license_code || '').trim();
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
    sameCode = !!(prev && prev.license_code && lic.licenseCode && String(prev.license_code) === String(lic.licenseCode));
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
      licenseCode: lic.licenseCode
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
  const BUSINESS_KEYS = ['invoices', 'collections', 'returns', 'stockReceipts', 'representativeReturns', 'customers', 'products', 'inventoryLayers', 'payments', 'stockMovements', 'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses'];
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
  return next;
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
    error: 'البيانات على القرص اتغيّرت بعد ما الشاشة دي حمّلت (رقم المراجعة معاك ' + Math.floor(expected) +
      ' واللي على القرص ' + current + '). لم يُكتب أي شيء. أعد تحميل الشاشة وشوف آخر البيانات قبل الحفظ.'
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
function sealSigner() {
  return createSealSigner({
    getKey: () => {
      // مفتاح السلامة مخزَّن في مجلد بيانات المستخدم (userData)، والقاعدة في `userData/data` —
      // فبنقرا من الاتنين بالترتيب عشان الاختبارات والتركيبات المختلفة تشتغل.
      try {
        const candidates = [path.dirname(getDbPath()), path.dirname(path.dirname(getDbPath()))];
        try { candidates.unshift(app.getPath('userData')); } catch { /* مش متاح */ }
        for (const dir of candidates) {
          const key = safetyKeyModule.readSafetyKey(dir);
          if (key) return key;
        }
        return null;
      } catch { return null; }
    }
  });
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
function withSeal(database, fn) {
  const result = fn();
  try { writeDbSeal(database); } catch { /* الختم هيتجدد في الحفظ الجاي؛ الحفظ نفسه ما يتوقفش */ }
  return result;
}

/** ختم ملف قاعدة بمسار صريح — للاتصالات المنفصلة (رفع العدّاد في ملف مستعاد). */
function writeDbSealForPath(dbFile) {
  try {
    const raw = { sha256: fileSha256(dbFile), size: fs.statSync(dbFile).size, at: new Date().toISOString() };
    const seal = sealSigner().sign(raw);
    fs.writeFileSync(path.join(path.dirname(dbFile), 'db-seal.json'), JSON.stringify(seal));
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
    const seal = writeDbSeal(database || initDatabase());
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
function writeDbSeal(database) {
  // R-138: ختم مزوّر/تعديل خارجي معروف لا يُغسَل بختم جديد عند أي كتابة أو خروج.
  if (sealMismatchKnown()) return null;
  try {
    database.pragma('wal_checkpoint(TRUNCATE)');
    return writeDbSealForPath(getDbPath());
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
    const raw = { sha256: fileSha256(dbFile), size: fs.statSync(dbFile).size, at: new Date().toISOString() };
    const seal = sealSigner().sign(raw); // N1: لا تخفيض للموقّع عند الخروج
    fs.writeFileSync(dbSealPath(), JSON.stringify(seal));
    return seal;
  } catch { return null; }
}

function verifyDbSeal(database) {
  try {
    const sealFile = dbSealPath();
    const dbFile = getDbPath();
    if (!fs.existsSync(sealFile) || !fs.existsSync(dbFile)) return { known: false, match: true };
    const seal = JSON.parse(fs.readFileSync(sealFile, 'utf8'));
    if (!seal || typeof seal.sha256 !== 'string') return { known: false, match: true };
    if (database) { try { database.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* مش مانع */ } }
    const actual = fileSha256(dbFile);
    const hashMatch = actual === seal.sha256;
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

function loadAllData() {
  // PC-031/PC-027: نتيجة التحقق من ختم القاعدة — الشاشة بتحذّر منها (تعديل من برّه البرنامج).
  // (بتحسب عند الفتح وعند كل حفظ، ومش بتعيد قراءة الملف في كل نداء.)
  const database = initDatabase();
  damagedJsonCells = [];
  const otherProfileDatabases = findOtherProfileDatabases(getDbPath());

  const customers = database.prepare('SELECT * FROM customers ORDER BY name').all().map(rowToCustomer);
  const representatives = database.prepare('SELECT * FROM representatives ORDER BY name').all().map(rowToRep);
  const products = database.prepare('SELECT * FROM products ORDER BY name').all().map(rowToProduct);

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
      customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
      stockReceipts: [], representativeReturns: [], payments: [], expenses: [], stockMovements: [],
      inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings: settingsSafe, license: licenseSafe, auditLogs: [], trialStart: trialStartSafe,
      damagedJsonCells: [], damagedInvoiceIds: [], duplicateNumberIds: [],
      stockMovementsTotal: 0, stockMovementsTruncated: false,
      safeMode: {
        count: openCapacity.count, wall: openCapacity.wall, limit: openCapacity.limit,
        message: 'محلك فيه ' + new Intl.NumberFormat('ar-EG').format(openCapacity.count) + ' فاتورة، وهذا أكبر من أن يفتحه هذا الجهاز. بياناتك في مكانها ولم يُحذف منها شيء. خد نسخة احتياطية الآن واحتفظ بها، ثم اتصل بالدعم.'
      }
    };
  }

  const damagedInvoiceIds = [];
  // AG-P1-س2 (الذاكرة): بنود الفاتورة لا تُفكّ عند الفتح. القائمة تحتاج رأس الفاتورة لا بنودها،
  // والبنود تُفكّ عند أول قراءة لها (فتح الفاتورة، أو تقرير يجمع عليها). وكشف التلف لا يحتاج فكّاً:
  // json_valid في SQLite يعطي نفس حكم JSON.parse على النص، فيبقى إشعار الفواتير التالفة كما هو.
  const damagedInvoiceRows = database
    .prepare("SELECT id, items_json FROM invoices WHERE items_json IS NOT NULL AND items_json <> '' AND json_valid(items_json) = 0")
    .all();
  const damagedInvoiceSet = new Set(damagedInvoiceRows.map((r) => String(r.id)));
  for (const r of damagedInvoiceRows) {
    damagedInvoiceIds.push(r.id);
    damagedJsonCells.push({
      table: 'invoices', id: r.id, field: 'items',
      error: 'بنود الفاتورة ليست JSON صالحاً',
      preview: String(r.items_json).slice(0, 120)
    });
  }
  // AG-P2-C: نفس كشف التلف لكل جدول يحمل items_json — كان محصوراً بالفواتير، فمرتجع ببنود تالفة
  // يُكتب فوقها «[]» في الحفظ التالي بلا تحذير ولا أثر، وتبقى إجمالاته وسطوره تضيع.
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
  const invoiceRowsStmt = database.prepare('SELECT id, number, customer_id, customer_name, subtotal, discount, total, notes, date, created_at, updated_at, printed_at, sync_op_id FROM invoices ORDER BY created_at DESC');
  const invoiceRowsIter = typeof invoiceRowsStmt.iterate === 'function' ? invoiceRowsStmt.iterate() : invoiceRowsStmt.all();
  const invoices = [];
  for (const r of invoiceRowsIter) {
    const damaged = damagedInvoiceSet.has(String(r.id));
    let parsedItems = damaged ? [] : null;
    const row = {
      id: r.id, number: r.number, customerId: r.customer_id, customerName: r.customer_name,
      subtotal: r.subtotal, discount: r.discount,
      total: r.total, notes: r.notes || '', date: r.date, createdAt: r.created_at, updatedAt: r.updated_at,
      ...(r.printed_at ? { printedAt: r.printed_at } : {}),
      // PC-003ب: الوسم بيرجع مع الصف — من غيره إعادة التشغيل بتنسى إن العملية اتطبقت
      ...(r.sync_op_id ? { syncOpId: r.sync_op_id } : {}),
      ...(damaged ? { dataDamaged: true } : {})
    };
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
  const numberKeyCounts = new Map();
  for (const inv of invoices) {
    const key = String(inv.number === null || inv.number === undefined ? '' : inv.number).trim();
    numberKeyCounts.set(key, (numberKeyCounts.get(key) || 0) + 1);
  }
  const duplicateNumberIds = invoices
    .filter((inv) => (numberKeyCounts.get(String(inv.number === null || inv.number === undefined ? '' : inv.number).trim()) || 0) > 1)
    .map((inv) => inv.id);

  const collections = database.prepare('SELECT * FROM collections ORDER BY date DESC').all().map(r => ({
    id: r.id, customerId: r.customer_id, customerName: r.customer_name, amount: r.amount,
    invoiceId: r.invoice_id || undefined,
    date: r.date, notes: r.notes || '', createdAt: r.created_at,
    ...(r.sync_op_id ? { syncOpId: r.sync_op_id } : {})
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
      id: r.id, invoiceId: r.invoice_id || '', customerId: r.customer_id, customerName: r.customer_name,
      items: retItems, total: r.total, totalCost: r.total_cost || 0,
      refundAmount: moneyOrNull(r.refund_amount), date: r.date,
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
    id: r.id, representativeId: r.representative_id, representativeName: r.representative_name,
    items: readJsonCell(r.items_json, [], { table: 'representative_returns', id: r.id, field: 'items' }),
    totalValue: moneyOrNull(r.total_value), paidAmount: moneyOrNull(r.paid_amount),
    date: r.date, notes: r.notes || '', createdAt: r.created_at,
    ...(damagedIn('representativeReturns', r.id) ? { dataDamaged: true } : {})
  }));

  const payments = database.prepare('SELECT * FROM payments ORDER BY date DESC').all().map(r => ({
    id: r.id, representativeId: r.representative_id, representativeName: r.representative_name,
    amount: r.amount, stockReceiptId: r.stock_receipt_id || undefined,
    date: r.date, notes: r.notes || '', createdAt: r.created_at
  }));

  let expenses = [];
  try {
    expenses = database.prepare('SELECT * FROM expenses ORDER BY date DESC').all().map(r => ({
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
  const stockMovements = database.prepare(`SELECT * FROM stock_movements ORDER BY date DESC, rowid DESC LIMIT ${STOCK_MOVEMENT_LOAD_LIMIT}`).all().map(r => ({
    id: r.id, productId: r.product_id, productName: r.product_name, type: r.type,
    quantity: r.quantity, reference: r.reference || '', date: r.date, notes: r.notes || ''
  }));

  const settingsRow = database.prepare('SELECT * FROM settings WHERE id = 1').get();
  // قرار ١٤ ديسمبر: المخزَّن الافتراضي القديم (1234) يُقرأ «لسه ما اتعيّنتش» ⇒ الشاشة تطلب تعيين.
  const hasProfitPassword = !!(settingsRow?.profit_password && settingsRow.profit_password.trim() !== '')
    && !isLegacyDefaultStored(settingsRow.profit_password);
  // AG-P1-12: عدم إرسال كلمة المرور (ولا حتى تجزئتها) إلى الواجهة
  const settings = {
    name: settingsRow?.name || 'شركة المبيدات الزراعية',
    phone: settingsRow?.phone || '',
    address: settingsRow?.address || '',
    logo: settingsRow?.logo || undefined,
    currency: settingsRow?.currency || 'ج.م',
    ...(settingsRow?.invoice_paper_size ? { invoicePaperSize: settingsRow.invoice_paper_size } : {}),
    profitPassword: '',
    hasProfitPassword
  };

  const license = computeLicenseSnapshot(database);

  let inventoryLayers = [];
  try {
    inventoryLayers = database.prepare('SELECT * FROM inventory_layers ORDER BY date ASC, seq ASC, rowid ASC').all().map(r => ({
      id: r.id, productId: r.product_id, quantity: r.quantity, unitCost: r.unit_cost,
      ...(r.cost_unknown === 1 || r.cost_unknown === '1' ? { costUnknown: true } : {}),
      receiptId: r.receipt_id, date: r.date,
      seq: r.seq || undefined,
      createdAt: r.created_at || undefined
    }));
  } catch (e) { throw new Error('تعذّرت قراءة طبقات المخزون — لم تُفتح البيانات ناقصة بصمت: ' + String(e && e.message || e)); }

  const auditLogs = database.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC, rowid DESC LIMIT 500').all().map(r => ({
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
      id: r.id,
      docNumber: r.doc_number,
      openingDate: r.opening_date,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      approvedAt: r.approved_at || undefined,
      createdBy: r.created_by || '',
      approvedBy: r.approved_by || undefined,
      status: r.status || 'draft',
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
      database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('damaged_json_cells', ?)")
        .run(JSON.stringify(damagedReport));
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
  return restoreRawTextOfMarks(normalizeLoadedAmounts({
    // PC-031/PC-027: تعديل من برّه البرنامج — الشاشة بتحذّر منه. `match:true` = سليم.
    externalModification: (dbSealStatus && dbSealStatus.known && dbSealStatus.match === false)
      ? { detected: true, at: String(dbSealStatus.at || ''), expected: String(dbSealStatus.expected || ''), actual: String(dbSealStatus.actual || ''), ...sealPendingInfo(dbSealStatus) }
      : null,
    customers, representatives, products, invoices, collections, returns,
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
        ? `محلك فيه ${new Intl.NumberFormat('ar-EG').format(openCapacity.count)} فاتورة، وهو أكبر من أن يفتح بسرعة على هذا الجهاز. البيانات كاملة ولم يُحذف منها شيء، لكن الفتح قد يبطؤ — والنسخ الاحتياطي يعمل كالمعتاد.`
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
  'customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses'
];
const ROW_REQUIRED_FIELDS = {
  customers: ['id', 'createdAt'], representatives: ['id', 'createdAt'], products: ['id', 'createdAt'],
  invoices: ['id', 'createdAt'], collections: ['id', 'createdAt'], returns: ['id', 'createdAt'],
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
    customers: 'العميل', products: 'الصنف', representatives: 'المندوب', collections: 'التحصيل',
    returns: 'المرتجع', stockReceipts: 'استلام البضاعة', representativeReturns: 'مرتجع المندوب',
    payments: 'دفعة المندوب', expenses: 'المصروف', stockMovements: 'حركة المخزون', auditLogs: 'سجل التدقيق',
    inventoryLayers: 'طبقة المخزون', openingInventoryDocs: 'مستند الجرد', openingInventoryAdjustments: 'تسوية الجرد'
  }[table] || 'الصف';
  return name ? kind + ' «' + name + '»' : kind;
}

/** أسماء الجداول كما يقرأها صاحب المحل، لا كما تُسمّى في القاعدة. */
const TABLE_LABELS = {
  customers: 'العملاء', representatives: 'المناديب', products: 'الأصناف', invoices: 'الفواتير',
  collections: 'التحصيلات', returns: 'المرتجعات', stockReceipts: 'استلامات البضاعة',
  representativeReturns: 'مرتجعات المناديب', payments: 'دفعات المناديب', expenses: 'المصروفات', inventoryLayers: 'طبقات المخزون',
  openingInventoryDocs: 'مستندات الجرد الافتتاحي', openingInventoryAdjustments: 'تسويات الجرد الافتتاحي',
  stockMovements: 'حركات المخزون', auditLogs: 'سجل التدقيق'
};
function tableLabel(table) { return TABLE_LABELS[table] || table; }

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
  collections: 'تحصيلات', returns: 'مرتجعات', stockReceipts: 'توريدات مخزون',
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
  for (const key of ['invoices', 'collections', 'returns']) {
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

function loadStoredRows(database) {
  const stored = {};
  for (const [table, cols] of Object.entries(STORED_TABLE_COLUMNS)) {
    const sqlName = table.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
    try {
      const map = new Map();
      for (const r of database.prepare(`SELECT ${cols.join(',')} FROM ${sqlName}`).all()) map.set(String(r.id), r);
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
  for (const table of [...SAVE_PAYLOAD_TABLES, 'expenses']) {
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
  // AG-P1-15: مرتجع على فاتورة بنودها لا تُقرأ مرفوض — لا يمكن معرفة ما يُردّ ولا ما يعود للمخزون،
  // والسماح به يبني حساباً على صفر. الإصلاح من شاشة تعديل الفاتورة أولاً.
  for (const ret of (Array.isArray(data.returns) ? data.returns : [])) {
    if (!ret || !ret.invoiceId) continue;
    const st = storedInvoiceById.get(String(ret.invoiceId));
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
    for (const row of initDatabase().prepare('SELECT id, number, customer_name, date FROM invoices').all()) {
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
  for (const table of ['collections', 'payments', 'expenses']) {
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
function saveAllData(data, options = {}) {
  // PC-027 (قرار ١٤ ديسمبر): رقم المراجعة/الختم يُقرأ من **القرص** وقت الحفظ، مش من الذاكرة.
  // أي تعديل خارجي بين آخر حفظ وده يوقف الحفظ برسالة صريحة بدل ما يدهس التعديل بصمت.
  try {
    const live = verifyDbSeal(initDatabase());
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
  if (safeBlock) {
    return {
      success: false,
      safeMode: true,
      error: 'البرنامج في الوضع الآمن ولا يمكن الحفظ. خد نسخة احتياطية أولاً ثم اتصل بالدعم. بياناتك في مكانها ولم يُحذف منها شيء'
    };
  }
  // AG-P1-ص11: قبل أي كتابة، لا بعد أن تنمو الـWAL ويقع الفشل في المنتصف
  ensureDiskSpaceForWrite();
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
  // AG-P1-س2: حارس مستقل ثانٍ عند نفس نقطة الكتابة — لا يمرّ تحويل «فواتير موجودة» إلى
  // «صفر فواتير» إلا من مسار يعلن نيّته صراحةً (استعادة كاملة أو مسح كل البيانات).
  const explicitClearIntent = options.fullRestore === true || options.intent === 'clear-all';
  if (!explicitClearIntent) {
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
  const allowedReplace = fullRestore ? [...REPLACEABLE_TABLES, ...APPEND_ONLY_TABLES] : REPLACEABLE_TABLES;
  const requestedWithRestore = fullRestore && replaceAll ? [...requestedReplace, ...APPEND_ONLY_TABLES] : requestedReplace;
  const replaceTables = requestedWithRestore.filter((t) => allowedReplace.includes(t) && !keepTables.includes(t));

  const storedRows = loadStoredRows(initDatabase());
  // سجل المخزون: القيم المخزَّنة قبل الحفظ، لقياس الفرق وتسجيله حركة (بدون تغيير أي رقم).
  const previousStockRows = (() => {
    try {
      return new Map(initDatabase().prepare('SELECT id, current_stock FROM products').all().map((r) => [String(r.id), r]));
    } catch { return new Map(); }
  })();
  const destructiveConfirmed = options.destructiveConfirmed === true;
  const removalAudit = planRemovalAudit(initDatabase(), data, replaceTables);
  // م11: الحذف اللي بيسيب سطر بيشاور على صنف أو عميل مش موجود مايعدّيش — والرسالة بتسمّي العدد.
  const referenced = describeReferencedRemoval(initDatabase(), data, replaceTables, { fullRestore, explicitClearIntent });
  if (referenced) {
    return { success: false, referencedRemoval: referenced.problems, retryable: false, error: referenced.message };
  }
  const destructive = describeDestructiveRemoval(data, storedRows, replaceTables, { fullRestore, explicitClearIntent, destructiveConfirmed });
  if (destructive) {
    return { success: false, needsDestructiveConfirmation: true, removal: destructive.removal, error: destructive.message };
  }
  const validation = validateSavePayload(data, { replaceTables, keepTables, storedRows, restoreMode: replaceAll || fullRestore });
  const refusals = validation.refusals;
  const validationWarnings = validation.warnings;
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
  const invoiceRows = rows.invoices;

  // AG-P1-15/J + 12 (ح): الصفوف المخزَّنة تُقرأ قبل المعاملة، قبل أن تمسح جمل الاستبدال جداولها.
  // قراءتها داخل المعاملة بعد الـDELETE تجعل «الصف المخزَّن» غير موجود دائماً: الاشتقاق يعمل على كل
  // فاتورة، والخلية التالفة لا يراها الحارس — وهو ما يفعله التطبيق فعلاً (asReplaceSnapshot يعلن الاستبدال).
  const storedInvoiceRows = new Map(
    database.prepare('SELECT id, number, notes, items_json, subtotal, discount, total FROM invoices').all().map((r) => [String(r.id), r])
  );
  const damagedCellRows = new Map(
    [...storedInvoiceRows.entries()]
      .filter(([, r]) => { try { JSON.parse(r.items_json || '[]'); return false; } catch { return true; } })
      .map(([id, r]) => [id, r.items_json])
  );
  // AG-P2-C: بنود تالفة مخزَّنة في بقية الجداول — تُقرأ قبل المعاملة (قبل أن تمسح جمل الاستبدال جداولها).
  const damagedItemsStored = new Map();
  for (const t of ITEMS_JSON_TABLES) {
    try {
      for (const r of database.prepare(`SELECT id, items_json FROM ${t.sqlTable}`).all()) {
        let okText = true;
        try { JSON.parse(r.items_json || '[]'); } catch { okText = false; }
        if (!okText) damagedItemsStored.set(t.table + ':' + String(r.id), r.items_json);
      }
    } catch { /* الجدول غير موجود بعد — لا شيء يُحمى */ }
  }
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
  const tx = database.transaction(() => {
    if (replaceStatements.length > 0) database.exec(replaceStatements.join('; '));
    // AG-P0-01 + AG-P1-12ب: الحركات والتدقيق للإضافة فقط، ولا تُستبدل إلا في استعادة كاملة صريحة.
    if (replaceTables.includes('stockMovements') && hasTable('stockMovements')) database.exec('DELETE FROM stock_movements;');
    if (replaceTables.includes('auditLogs') && hasTable('auditLogs')) database.exec('DELETE FROM audit_logs;');

    const insCustomer = database.prepare(`INSERT INTO customers (id,sync_op_id,name,phone,address,region,notes,status,representative_id,opening_balance,opening_balance_date,created_at,updated_at) VALUES (@id,@syncOpId,@name,@phone,@address,@region,@notes,@status,@representativeId,@openingBalance,@openingBalanceDate,@createdAt,@updatedAt) ON CONFLICT(id) DO UPDATE SET sync_op_id=excluded.sync_op_id, name=excluded.name, phone=excluded.phone, address=excluded.address, region=excluded.region, notes=excluded.notes, status=excluded.status, representative_id=excluded.representative_id, opening_balance=excluded.opening_balance, opening_balance_date=excluded.opening_balance_date, created_at=excluded.created_at, updated_at=excluded.updated_at`);
    for (const c of rows.customers) {
      insCustomer.run({
        id: c.id, syncOpId: (c && c.syncOpId) ? String(c.syncOpId) : '', name: c.name, phone: c.phone || '', address: c.address || '',
        region: c.region || '', notes: c.notes || '', status: c.status || 'active',
        representativeId: c.representativeId || null, openingBalance: moneyOrNull(c.openingBalance),
        openingBalanceDate: c.openingBalanceDate ? String(c.openingBalanceDate).slice(0, 10) : null,
        createdAt: c.createdAt || saveNow, updatedAt: c.updatedAt || c.createdAt || saveNow
      });
    }

    const insRep = database.prepare(`INSERT OR REPLACE INTO representatives (id,name,phone,company,region,notes,created_at,updated_at,opening_balance,opening_balance_date)
      VALUES (@id,@name,@phone,@company,@region,@notes,@createdAt,@updatedAt,@openingBalance,@openingBalanceDate)`);
    for (const r of rows.representatives) {
      insRep.run({
        id: r.id, name: r.name, phone: r.phone || '', company: r.company || '',
        region: r.region || '', notes: r.notes || '', createdAt: r.createdAt || saveNow, updatedAt: r.updatedAt || r.createdAt || saveNow,
        openingBalance: Number(r.openingBalance) || 0, openingBalanceDate: r.openingBalanceDate || null
      });
    }

    const insProduct = database.prepare(`INSERT INTO products (id,sync_op_id,name,trade_name,active_ingredient,concentration,company,unit,purchase_price,sale_price,min_stock,current_stock,category,notes,created_at,updated_at) VALUES (@id,@syncOpId,@name,@tradeName,@activeIngredient,@concentration,@company,@unit,@purchasePrice,@salePrice,@minStock,@currentStock,@category,@notes,@createdAt,@updatedAt) ON CONFLICT(id) DO UPDATE SET sync_op_id=excluded.sync_op_id, name=excluded.name, trade_name=excluded.trade_name, active_ingredient=excluded.active_ingredient, concentration=excluded.concentration, company=excluded.company, unit=excluded.unit, purchase_price=excluded.purchase_price, sale_price=excluded.sale_price, min_stock=excluded.min_stock, current_stock=excluded.current_stock, category=excluded.category, notes=excluded.notes, created_at=excluded.created_at, updated_at=excluded.updated_at`);
    for (const p of rows.products) {
      insProduct.run({
        id: p.id, syncOpId: (p && p.syncOpId) ? String(p.syncOpId) : '', name: p.name, tradeName: p.tradeName || '', activeIngredient: p.activeIngredient || '',
        concentration: p.concentration || '', company: p.company || '', unit: p.unit || 'عبوة',
        purchasePrice: moneyOrNull(p.purchasePrice), salePrice: moneyOrNull(p.salePrice), minStock: p.minStock || 0,
        currentStock: p.currentStock || 0, category: p.category || 'insecticide', notes: p.notes || '',
        createdAt: p.createdAt || saveNow, updatedAt: p.updatedAt || p.createdAt || saveNow
      });
    }

    // سجل المخزون: كل فرق بين المخزَّن قبل الحفظ وبعده بيتسجّل حركة. الرقم المخزَّن نفسه ما بيتغيّرش
    // هنا؛ إحنا بنسجّل اللي الحفظ عمله، فمجموع الحركات يفضل مساوي للمخزَّن.
    // الصفوف بتتكتب دايماً (ON CONFLICT(id) — D4)؛ الحذف بس هو اللي بيتوقف على استبدال الجدول.
    if (hasTable('products')) {
      stockLedgerWrite = syncStore.recordStockDeltas(database, previousStockRows, rows.products, saveNow, {
        refId: String(options.action || ''),
        deletions: replaceTables.includes('products')
      });
    }

    // AG-P1-2: كل فاتورة تغيّرت فعلاً، وبماذا خُزّنت. الشاشة تبني سطر التدقيق من هذا لا من حسابها.
    // (المصفوفة معرَّفة قبل المعاملة لتُرجَع مع النتيجة)
    const insInvoice = database.prepare(`INSERT INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at,printed_at,sync_op_id) VALUES (@id,@number,@customerId,@customerName,@itemsJson,@subtotal,@discount,@total,@notes,@date,@createdAt,@updatedAt,@printedAt,@syncOpId) ON CONFLICT(id) DO UPDATE SET number=excluded.number, customer_id=excluded.customer_id, customer_name=excluded.customer_name, items_json=excluded.items_json, subtotal=excluded.subtotal, discount=excluded.discount, total=excluded.total, notes=excluded.notes, date=excluded.date, created_at=excluded.created_at, updated_at=excluded.updated_at, printed_at=excluded.printed_at, sync_op_id=excluded.sync_op_id`);
    activeStoredInvoiceItems = storedInvoiceRows;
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
      if (storedInvoice && !itemsChanged) {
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
      } else if (!keepDamagedCell && itemsArr.length > 0) {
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
        const taken = hadNumber ? database.prepare('SELECT id, number, customer_name, date, total FROM invoices WHERE number = ?').get(hadNumber) : null;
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
        syncOpId: String((inv && inv.syncOpId) || '')
      });
      // العدّاد يتبع أعلى رقم مخزَّن فعلاً (ولا ينزل): الحفظ المرفوض لا يحرّكه.
      if (!String(inv.number || '').startsWith('MOB-')) {
        const suffix = Number(String(inv.number || '').split('-').pop());
        if (Number.isFinite(suffix) && suffix > 0) {
          const curSeq = database.prepare("SELECT value FROM meta WHERE key = 'invoice_seq'").get();
          if (Number(curSeq && curSeq.value || 0) < suffix) {
            database.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('invoice_seq', ?)").run(String(suffix));
          }
        }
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
        if (rows.auditLogs.length > 500) rows.auditLogs = rows.auditLogs.slice(0, 500);
      }
      const materiallyChanged = !storedInvoice
        || itemsChanged
        || differsFromPayload
        || String(storedInvoice.number || '') !== String(inv.number || '')
        || !sameMoneyValue(storedInvoice.subtotal, derivedSubtotal)
        || !sameMoneyValue(storedInvoice.discount, storedDiscountValue)
        || !sameMoneyValue(storedInvoice.total, derivedTotal)
        || String(storedInvoice.notes || '') !== String(inv.notes || '');
      if (materiallyChanged) {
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

    const insCol = database.prepare(`INSERT INTO collections (id,customer_id,customer_name,amount,invoice_id,date,notes,created_at,sync_op_id) VALUES (@id,@customerId,@customerName,@amount,@invoiceId,@date,@notes,@createdAt,@syncOpId) ON CONFLICT(id) DO UPDATE SET customer_id=excluded.customer_id, customer_name=excluded.customer_name, amount=excluded.amount, invoice_id=excluded.invoice_id, date=excluded.date, notes=excluded.notes, created_at=excluded.created_at, sync_op_id=excluded.sync_op_id`);
    for (const c of rows.collections) {
      insCol.run({
        id: c.id, customerId: c.customerId || '', customerName: c.customerName || '', amount: c.amount,
        invoiceId: c.invoiceId || '', date: c.date || saveDate, notes: c.notes || '', createdAt: c.createdAt || saveNow,
        syncOpId: String((c && c.syncOpId) || '')
      });
    }

    const insRet = database.prepare(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,cost_unknown,refund_amount,date,notes,created_at,sync_op_id) VALUES (@id,@invoiceId,@customerId,@customerName,@itemsJson,@total,@totalCost,@costUnknown,@refundAmount,@date,@notes,@createdAt,@syncOpId) ON CONFLICT(id) DO UPDATE SET invoice_id=excluded.invoice_id, customer_id=excluded.customer_id, customer_name=excluded.customer_name, items_json=excluded.items_json, total=excluded.total, total_cost=excluded.total_cost, cost_unknown=excluded.cost_unknown, refund_amount=excluded.refund_amount, date=excluded.date, notes=excluded.notes, created_at=excluded.created_at, sync_op_id=excluded.sync_op_id`);
    for (const r of rows.returns) {
      insRet.run({
        id: r.id, invoiceId: r.invoiceId || '', customerId: r.customerId || '', customerName: r.customerName || '',
        // tip30-mب-ب: المجهول ما يتدفنش صفراً معلوم — total_cost بياخد 0 والحقيقة في cost_unknown
        // (1 = مجهولة، NULL = معروفة). كان `r.totalCost || 0` بيكتب الصفر من غير وسم، فيضيع العلم.
        itemsJson: itemsJsonFor('returns', r.id, r.items, `المرتجع — مستند ${r.invoiceId || '—'} — المعرّف ${r.id}`), total: r.total || 0,
        totalCost: returnCostIsUnknown(r) ? 0 : (r.totalCost || 0),
        costUnknown: returnCostIsUnknown(r) ? 1 : null,
        refundAmount: moneyOrNull(r.refundAmount), date: r.date || saveDate, notes: r.notes || '', createdAt: r.createdAt || saveNow,
        syncOpId: String((r && r.syncOpId) || '')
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

    const insRec = database.prepare(`INSERT OR REPLACE INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at)
      VALUES (@id,@representativeId,@representativeName,@itemsJson,@totalValue,@paidAmount,@date,@notes,@createdAt)`);
    for (const s of rows.stockReceipts) {
      insRec.run({
        // tip25-د8: ملف قديم كُتب قبل وجود الحقل: غيابه حقيقة عن الملف لا خطأ — يُحمل «بلا مندوب»
        id: s.id, representativeId: repLink(s.representativeId), representativeName: repLink(s.representativeName),
        itemsJson: itemsJsonFor('stockReceipts', s.id, s.items, `فاتورة الاستلام — ${s.date || ''} — المعرّف ${s.id}`), totalValue: s.totalValue === undefined ? null : s.totalValue, paidAmount: s.paidAmount === undefined ? null : s.paidAmount,
        date: s.date || saveDate, notes: s.notes || '', createdAt: s.createdAt || saveNow
      });
    }

    // AG-P3-02: حفظ paid_amount لمرتجعات المندوبين
    const insRepRet = database.prepare(`INSERT OR REPLACE INTO representative_returns (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at)
      VALUES (@id,@representativeId,@representativeName,@itemsJson,@totalValue,@paidAmount,@date,@notes,@createdAt)`);
    for (const r of rows.representativeReturns) {
      insRepRet.run({
        id: r.id, representativeId: repLink(r.representativeId), representativeName: repLink(r.representativeName),
        itemsJson: itemsJsonFor('representativeReturns', r.id, r.items, `مرتجع المندوب — ${r.date || ''} — المعرّف ${r.id}`), totalValue: r.totalValue === undefined ? null : r.totalValue, paidAmount: r.paidAmount === undefined ? null : r.paidAmount,
        date: r.date || saveDate, notes: r.notes || '', createdAt: r.createdAt || saveNow
      });
    }

    const insPay = database.prepare(`INSERT OR REPLACE INTO payments (id,representative_id,representative_name,amount,stock_receipt_id,date,notes,created_at)
      VALUES (@id,@representativeId,@representativeName,@amount,@stockReceiptId,@date,@notes,@createdAt)`);
    for (const p of rows.payments) {
      insPay.run({
        id: p.id, representativeId: repLink(p.representativeId), representativeName: repLink(p.representativeName),
        amount: p.amount, stockReceiptId: p.stockReceiptId || '', date: p.date || saveDate, notes: p.notes || '', createdAt: p.createdAt || saveNow
      });
    }

    try {
      const insExp = database.prepare(`INSERT INTO expenses (id,category,amount,date,notes,representative_id,representative_name,created_at,updated_at) VALUES (@id,@category,@amount,@date,@notes,@representativeId,@representativeName,@createdAt,@updatedAt) ON CONFLICT(id) DO UPDATE SET category=excluded.category, amount=excluded.amount, date=excluded.date, notes=excluded.notes, representative_id=excluded.representative_id, representative_name=excluded.representative_name, created_at=excluded.created_at, updated_at=excluded.updated_at`);
      for (const e of rows.expenses) {
        insExp.run({
          id: e.id, category: e.category || 'أخرى', amount: e.amount, date: e.date || saveDate,
          notes: e.notes || '', representativeId: e.representativeId || '', representativeName: e.representativeName || '',
          createdAt: e.createdAt || saveNow, updatedAt: e.updatedAt || ''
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
      if (liveRefs.size > 0) {
        const loadedWindowIds = new Set(
          database.prepare(`SELECT id FROM stock_movements ORDER BY date DESC, rowid DESC LIMIT ${STOCK_MOVEMENT_LOAD_LIMIT}`)
            .all().map((r) => String(r.id))
        );
        const delMove = database.prepare('DELETE FROM stock_movements WHERE id = ?');
        for (const row of database.prepare('SELECT id, reference FROM stock_movements').all()) {
          const ref = String(row.reference || '');
          if (!ref || incomingMoveIds.has(String(row.id))) continue;
          if (!liveRefs.has(ref)) continue;
          if (loadedWindowIds.has(String(row.id))) delMove.run(row.id);
          else stockMovementsPreservedBeyondWindow++;
        }
      }
    } catch (e) {
      throw new Error('تعذّر تنظيف حركات المخزون — لم يُحفظ شيء: ' + String(e && e.message || e));
    }
    const insMov = database.prepare(`INSERT OR IGNORE INTO stock_movements (id,product_id,product_name,type,quantity,reference,date,notes)
      VALUES (@id,@productId,@productName,@type,@quantity,@reference,@date,@notes)`);
    for (const m of rows.stockMovements) {
      insMov.run({
        id: m.id, productId: m.productId || '', productName: m.productName || '', type: m.type || '',
        quantity: m.quantity, reference: m.reference || '', date: m.date, notes: m.notes || ''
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
    // إلا بتعيين صريح (`setProfitPassword` بيتحقق من القديمة ويشترط ٨ أحرف ويرفض ١٢٣٤)، أو تعيين
    // أول لما مفيش سر مخزَّن (أو المخزَّن هو الافتراضي القديم — مش سر حقيقي). أي حفظ عادي جاي
    // بسر أو هاش والمخزَّن سر حقيقي ⇒ العمود ما بيتلمسش، والحفظ بيكمّل باقي الإعدادات.
    const storedPwdRow = database.prepare('SELECT profit_password AS v FROM settings WHERE id = 1').get();
    const storedPwdNow = String((storedPwdRow && storedPwdRow.v) || '');
    const firstSetHere = !storedPwdNow.trim() || isLegacyDefaultStored(storedPwdNow);
    const settingsOnly = () => database.prepare(`UPDATE settings SET name=@name, phone=@phone, address=@address, logo=@logo, currency=@currency, invoice_paper_size=@paperSize WHERE id=1`)
      .run({ name: s.name || '', phone: s.phone || '', address: s.address || '', logo: s.logo || '', currency: s.currency || 'ج.م', paperSize: paperSizeForWrite });
    const settingsWithPassword = (hash) => database.prepare(`UPDATE settings SET name=@name, phone=@phone, address=@address, logo=@logo, currency=@currency, profit_password=@profitPassword, invoice_paper_size=@paperSize WHERE id=1`)
      .run({ name: s.name || '', phone: s.phone || '', address: s.address || '', logo: s.logo || '', currency: s.currency || 'ج.م', profitPassword: hash, paperSize: paperSizeForWrite });
    if (keepTables.includes('settings')) {
      // A4: الملف بلا إعدادات — الهوية والشعار وكلمة السر ومقاس الورق الحاليون
      // يفضلون كما هم؛ لا كتابة إعدادات أصلًا في هذا الحفظ.
    } else if (preserveSecrets) {
      // استيراد/استعادة: الملف مش مصدر للسر خالص.
      settingsOnly();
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
      ? licenseMod.isStoredLicenseValid(lic.licenseCode, currentMachineId)
      : { valid: false };
    if (verified.valid) {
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
        sameCode = !!(prev && prev.license_code && lic.licenseCode && String(prev.license_code) === String(lic.licenseCode));
      } catch { prevMs = null; storedActivatedMs = null; sameCode = false; }
      const expiresAt = activationExpiry.expiryForRow(verified, Number.isFinite(activatedMs) ? activatedMs : Date.now(), { floorMs: prevMs, sameCode, storedActivatedMs });
      database.prepare(`UPDATE license SET activated=@activated, type=@type, machine_id=@machineId, expires_at=@expiresAt, activated_at=COALESCE(activated_at, @activatedAt), license_code=@licenseCode, hw_fingerprint=COALESCE(@hwFingerprint, hw_fingerprint) WHERE id=1`)
        .run({
          activated: 1,
          type: verified.type,
          machineId: currentMachineId,
      hwFingerprint: licenseMod.getHardwareFingerprint(),
          expiresAt,
          activatedAt: lic.activatedAt || new Date().toISOString(), // أول تفعيل: لحظة الحفظ. COALESCE بتحفظ الأول
          licenseCode: lic.licenseCode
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

    const insLayer = database.prepare(`INSERT OR REPLACE INTO inventory_layers (id,product_id,quantity,unit_cost,cost_unknown,receipt_id,date,seq,created_at)
      VALUES (@id,@productId,@quantity,@unitCost,@costUnknown,@receiptId,@date,@seq,@createdAt)`);
    let fallbackSeq = 0;
    for (const l of rows.inventoryLayers) {
      fallbackSeq++;
      insLayer.run({
        id: l.id, productId: l.productId, quantity: l.quantity,
        // التكلفة غير المعروفة تُوسم، مش تُقرأ صفراً: الوسم الصريح، أو غياب تكلفة مقروءة
        // (null/undefined/غير رقم) — وهي الشكل اللي بيجي من نسخة قديمة أو استيراد معدّل يدوياً.
        // العمود unit_cost لا يقبل null، فالقيمة تُكتب 0 والحقيقة في cost_unknown.
        unitCost: layerCostIsUnknown(l) ? 0 : l.unitCost,
        // 1 لما التكلفة غير معروفة، وNULL (غائب) لما تكون معروفة
        costUnknown: layerCostIsUnknown(l) ? 1 : null,
        receiptId: l.receiptId, date: l.date,
        seq: Number.isFinite(Number(l.seq)) && Number(l.seq) > 0 ? Number(l.seq) : fallbackSeq,
        createdAt: l.createdAt || saveNow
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
      if (rows.auditLogs.length > 500) rows.auditLogs = rows.auditLogs.slice(0, 500);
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
      if (rows.auditLogs.length > 500) rows.auditLogs = rows.auditLogs.slice(0, 500);
      auditRowForResult = generatedAudit;
    }
    const insAudit = database.prepare(`INSERT OR IGNORE INTO audit_logs (id,action,entity,entity_id,details,timestamp) VALUES (@id,@action,@entity,@entityId,@details,@timestamp)`);
    for (const a of rows.auditLogs) {
      insAudit.run({ id: a.id, action: a.action, entity: a.entity, entityId: a.entityId || '', details: a.details || '', timestamp: a.timestamp });
    }
    // م11 (شرط الرابعة ٢): كل صف بيتشال من الحفظ ليه سطر تدقيق بوصف حقيقي.
    for (const r of removalAudit) {
      insAudit.run({
        id: 'rm-' + r.table + '-' + r.id + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        action: 'delete',
        entity: r.table === 'products' ? 'product' : 'customer',
        entityId: r.id,
        details: r.details,
        timestamp: new Date().toISOString()
      });
    }

    const insOpeningDoc = database.prepare(`INSERT OR REPLACE INTO opening_inventory_docs
      (id,doc_number,opening_date,created_at,updated_at,approved_at,created_by,approved_by,status,entry_mode,groups_json,items_json,item_count,total_quantity,total_valued_amount,unknown_cost_count,notes)
      VALUES (@id,@docNumber,@openingDate,@createdAt,@updatedAt,@approvedAt,@createdBy,@approvedBy,@status,@entryMode,@groupsJson,@itemsJson,@itemCount,@totalQuantity,@totalValuedAmount,@unknownCostCount,@notes)`);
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
        status: d.status || 'draft',
        entryMode: d.entryMode || 'manual',
        groupsJson: JSON.stringify(d.groups || []),
        itemsJson: itemsJsonFor('openingInventoryDocs', d.id, d.items, `مستند أول المدة — ${d.docNumber || '—'} — المعرّف ${d.id}`),
        itemCount: d.itemCount || 0,
        totalQuantity: d.totalQuantity || 0,
        totalValuedAmount: d.totalValuedAmount || 0,
        unknownCostCount: d.unknownCostCount || 0,
        notes: d.notes || ''
      });
    }

    const insOpeningAdj = database.prepare(`INSERT OR REPLACE INTO opening_inventory_adjustments
      (id,doc_id,doc_number,adjustment_type,reason,adjusted_by,date,created_at,items_json,notes)
      VALUES (@id,@docId,@docNumber,@adjustmentType,@reason,@adjustedBy,@date,@createdAt,@itemsJson,@notes)`);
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
        notes: adj.notes || ''
      });
    }
    // R-023: رقم المراجعة وسجل العمليات المطبقة داخل نفس معاملة الحفظ — فشل/قتل في المنتصف
    // لا يترك بيانات بلا مراجعة ولا مراجعة بلا بيانات.
    writeRevisionInTx = bumpWriteRevision(database, data && data.__writerId);
    try {
      const insApplied = database.prepare('INSERT OR IGNORE INTO sync_applied_ops (op_id, applied_at) VALUES (?, ?)');
      for (const key of ['customers', 'products', 'invoices', 'collections', 'returns']) {
        for (const row of rows[key] || []) if (row && row.syncOpId) insApplied.run(String(row.syncOpId), saveNow);
      }
    } catch { /* جدول قديم */ }
  });

  // أي خطأ كتابة يُرمى كما هو: لا إصلاح تلقائي ولا محاولة ثانية بأرقام مختلفة.
  tx();

  // ص3: بعد كل حفظ ناجح، الذيل في الملف وحده — نسخة الملف وحده قاعدة كاملة لا فارغة.
  foldWalIntoMainFile(db, 1);

  const warnings = [...validationWarnings];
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
  {
    // AG-P4-m2: كل حفظ يعيد اشتقاق ما هو غامض فعلاً في السجلات — الوسم يسقط عندما يُصحَّح رقمه،
    // ويبقى على الحقول التي لم تُقرَّر بعد. لا يعتمد على أن الحمولة نفسها تحمل نصاً غامضاً.
    const fresh = groupAmbiguousMoneyRecords(collectAmbiguousMoneyRows(data));
    const kept = [];
    for (const m of readMoneyMarks(database)) {
      const rows = Array.isArray(data[m.table]) ? data[m.table] : [];
      if (!rows.some((r) => String(r && r.id) === String(m.id))) continue; // السجل نفسه اتشال من المحل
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
    const alive = kept.filter((m) => Array.isArray(data[m.table]) && data[m.table].some((r) => String(r && r.id) === String(m.id)));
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
  try {
    foldWalIntoMainFile(database, 1);
    writeDbSeal(initDatabase());
    dbSealStatus = { known: true, match: true };
  } catch { /* الختم مش سبب فشل حفظ */ }
  return { success: true, keptTables, warnings, changedInvoices, writeRevision, ...(stockMovementsPreservedBeyondWindow > 0 ? { stockMovementsPreservedBeyondWindow } : {}), ...(trialStartIgnored ? { trialStartIgnored: true } : {}), stockLedgerMovements: stockLedgerWrite.written, ...(invoiceNumberCorrections.length ? { invoiceNumberCorrections } : {}), ...(ambiguousRecords.length ? { moneyReview: ambiguousRecords } : {}), ...(moneyMarks.length ? { moneyMarks } : {}), ...(auditRowForResult ? { auditRow: auditRowForResult } : {}) };
}

// قرار المالك (١٤ ديسمبر): **مفيش كلمة سر افتراضية**. أول فتح لصفحة الأرباح = تعيين إجباري.
// الرقم القديم موجود هنا **للترحيل فقط**: بنستخدمه عشان نعرف إن المخزَّن هو الافتراضي القديم،
// فنرفضه ونطلب تعيين. ما بيتزرعش في قاعدة جديدة، وما بيفتحش أي صفحة، وما بيتحققش منه كدخول.
const LEGACY_DEFAULT_PASSWORD = '1234';
const MIN_PROFIT_PASSWORD_LENGTH = 8;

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
    return { valid: true, hasPassword: true, needsSetup: false, attemptsLeft: PROFIT_PW_MAX_ATTEMPTS, maxAttempts: PROFIT_PW_MAX_ATTEMPTS };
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
  withSeal(database, () => database.prepare('UPDATE settings SET profit_password = ? WHERE id = 1').run(hashed));
  return { success: true, hasProfitPassword: true };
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
  const live = verifyDbSeal(database);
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
    const seal = writeDbSeal(database);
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

async function clearAllDataVerified(password) {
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
      DELETE FROM invoices; DELETE FROM collections; DELETE FROM returns;
      DELETE FROM stock_receipts; DELETE FROM representative_returns; DELETE FROM payments; DELETE FROM expenses;
      DELETE FROM stock_movements; DELETE FROM inventory_layers;
      DELETE FROM opening_inventory_docs; DELETE FROM opening_inventory_adjustments;
      DELETE FROM audit_logs;
    `);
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
      database.exec("UPDATE settings SET name = '', phone = '', address = '', logo = '', currency = 'ج.م', profit_password = '', invoice_paper_size = '' WHERE id = 1");
    } catch { /* عمود قديم */ }
    try {
      writeMetaValue(database, 'shop_generation', String(Number(readMetaValue(database, 'shop_generation') || 0) + 1));
      writeMetaValue(database, 'stock_ledger_baseline', '');
      writeMetaValue(database, 'ambiguous_money_marks', '[]');
      writeMetaValue(database, 'damaged_json_cells', '[]');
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
  withSeal(database, () => tx());
  return { success: true, data: loadAllData(), safetyCopyPath, ...(safetyKeyWarning ? { safetyCopyWarning: safetyKeyWarning } : {}) };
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
  const rows = database.prepare("SELECT number FROM invoices WHERE number NOT LIKE 'MOB-%'").all();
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
  if (payloadMachine && machineId && payloadMachine !== String(machineId).trim().toUpperCase()) return false;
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
      sameCode = !!(prev && prev.license_code && incomingCode && String(prev.license_code) === incomingCode);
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
        machineId: machineId || '',
        expiresAt,
        activatedAt: activatedAt || null,
        licenseCode: licenseCode || verified.licenseCode || ''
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
    if (String(row.license_code || '').trim()) return { migrated: false, reason: 'code_present' };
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
      licenseCode: row.license_code || '',
      hwFingerprint: row.hw_fingerprint || null,
      legacyPaidAt: row.legacy_paid_at || null,
      machineIdHash: row.machine_id_hash || null
    } : null;
  } catch {
    return null;
  }
}

function exportJson() {
  const database = initDatabase();
  const full = loadAllData();
  const settingsRow = database.prepare('SELECT profit_password FROM settings WHERE id = 1').get();
  let settingsPasswordHash = (settingsRow?.profit_password || '').trim();
  if (settingsPasswordHash && !isHashedPassword(settingsPasswordHash)) {
    settingsPasswordHash = hashProfitPassword(settingsPasswordHash);
  }
  const allStockMovements = database.prepare('SELECT * FROM stock_movements ORDER BY date DESC, rowid DESC').all().map(r => ({
    id: r.id, productId: r.product_id, productName: r.product_name, type: r.type,
    quantity: r.quantity, reference: r.reference || '', date: r.date, notes: r.notes || ''
  }));
  const allAuditLogs = database.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC, rowid DESC').all().map(r => ({
    id: r.id, action: r.action, entity: r.entity, entityId: r.entity_id || '',
    details: r.details || '', timestamp: r.timestamp
  }));
  // M-44: كود الترخيص سرّ جهاز، وكان بيخرج في ملف التصدير نصاً صريحاً (مقاس: 104 حرف في ملف
  // 1726 بايت). التصدير بقى بيشيل كود الترخيص وبصمة العتاد وآخر وقت متشوف — كلها حالة جهاز،
  // مش بيانات محل، ومالهاش لازمة في ملف بيتنقل بين الأجهزة.
  const licenseForExport = full.license
    ? { ...full.license, licenseCode: undefined, hwFingerprint: undefined, lastSeenAt: undefined, machineId: undefined }
    : full.license;
  // ١٢ ديسمبر (قارئ H): `costAtSale` تكلفة الشراء لكل بند بيع — الرقم اللي قفل الأرباح بيحميه.
  // الاستيراد بيعتبره سرّ (بيشيله من الحمولة)، فتصديره في ملف JSON كان بيسلّمه لأي حد بياخد الملف.
  // الأرشيف (.agpbackup) لسه بيحفظه كامل — ده الملف اللي بيتنقل بين الناس.
  const invoicesForExport = (full.invoices || []).map((inv) => ({
    ...inv,
    items: (inv.items || []).map((it) => {
      const { costAtSale, ...rest } = it || {};
      return rest;
    })
  }));
  const stripCostFields = (obj) => {
    const { costAtSale, unitCost, cost, purchasePrice, ...rest } = obj || {};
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
  return JSON.stringify({
    ...full,
    // D3 (قرار مالك): وضعان مسمّيان بس — «نسخة كاملة مشفرة تشمل كل شيء» (.agpbackup
    // اليدوي) و«ملف نقل منزوع التكلفة» (JSON ده). الملف نفسه بيقول هو أي وضع.
    exportMeta: {
      kind: 'transfer-json', mode: 'transfer', label: 'ملف نقل منزوع التكلفة',
      costsStripped: true, includesCosts: false, includesLicenseCode: false,
      includesProfitPassword: false, sensitive: false,
      safeMode: !!full.safeMode, exportedAt: new Date().toISOString()
    },
    products: (full.products || []).map((pr) => ({ ...pr, purchasePrice: undefined })),
    returns: stripItemCosts(full.returns),
    stockReceipts: stripItemCosts(full.stockReceipts),
    representativeReturns: stripItemCosts(full.representativeReturns),
    openingInventoryDocs: stripItemCosts(full.openingInventoryDocs),
    openingInventoryAdjustments: stripItemCosts(full.openingInventoryAdjustments),
    inventoryLayers: (full.inventoryLayers || []).map((l) => ({ ...l, unitCost: undefined })),
    invoices: invoicesForExport,
    license: licenseForExport,
    stockMovements: allStockMovements,
    auditLogs: allAuditLogs,
    settings: {
      ...full.settings,
      // PC-030 (قرار ١٤ ديسمبر): **تجزئة كلمة المرور ما تخرجش في تصدير JSON خالص**. الملف ده
      // بيتنقل بين الناس، والتجزئة اللي جواه بتتفتح offline. القفل سرّ المحل، مش بيانات.
      // الاستيراد بيعرف يشتغل بملف من غير الحقل (بيشيله من الحمولة أصلاً) وبيطلب كلمة سر جديدة.
      profitPassword: '',
      settingsPasswordHash: undefined,
      hasProfitPassword: undefined
    }
  }, null, 2);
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
      const docs = database.prepare('SELECT id, doc_number, items_json FROM opening_inventory_docs').all();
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
      const rows = database.prepare(`SELECT id, items_json FROM ${spec.sql}`).all();
      for (const r of rows) {
        let parsed = null;
        let readable = true;
        try { parsed = JSON.parse(r.items_json == null || r.items_json === '' ? '[]' : r.items_json); } catch { readable = false; }
        if (!readable || !Array.isArray(parsed)) {
          relationsUnmeasured.push({
            table: spec.table,
            id: String(r.id == null ? '' : r.id),
            docNumber: null,
            reason: 'بنود المستند مش مقروءة — علاقاته مش مقيسة'
          });
          continue;
        }
        relationsCheckedDocs += 1;
      }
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
      ['invoices', 'created_at'], ['collections', 'created_at'], ['returns', 'created_at'],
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
    if (subtotal !== null && discount !== null && total !== null
      && Math.abs(Math.round((subtotal - discount - total) * 100)) > 5) {
      problems.push(`فاتورة ${name}: الإجمالي ${total} ≠ البنود ${subtotal} − الخصم ${discount}`);
    }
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
      if (readable && Math.abs(Math.round((sum - subtotal) * 100)) > 5) {
        problems.push(`فاتورة ${name}: مجموع البنود ${Math.round(sum * 100) / 100} ≠ الإجمالي قبل الخصم ${subtotal}`);
      }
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
      return { ok: false, error: `ملف غير صالح — قائمة (${key}) مفقودة أو غير صحيحة` };
    }
  }
  const optionalArrays = [
    'representatives', 'collections', 'returns', 'stockReceipts',
    'representativeReturns', 'payments', 'expenses', 'stockMovements', 'inventoryLayers',
    'auditLogs', 'openingInventoryDocs', 'openingInventoryAdjustments'
  ];
  for (const key of optionalArrays) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) {
      return { ok: false, error: `ملف غير صالح — قائمة (${key}) تالفة` };
    }
  }

  // الجداول التي لا يحملها الملف أصلاً: غيابها ليس أمراً بمسحها (البند 11).
  // 1.7.48 (A3): [] الصريحة أمر استبدال بفارغ وتدور كما هي؛ الغياب وحده يُبقي.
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

  const customerLinkRefusal = missingCustomerLinkRefusal(raw);
  if (customerLinkRefusal) {
    return { ok: false, error: customerLinkRefusal };
  }

  // PC-036: السالبات والإجماليات غير المتسقة — رفض بالاسم قبل أي كتابة.
  const negativeRefusal = negativeAndTotalRefusals(raw);
  if (negativeRefusal) {
    return { ok: false, error: negativeRefusal };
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
    const docTables = [['invoices','فاتورة','date'],['returns','مرتجع','date'],['collections','تحصيل','date'],['stockReceipts','استلام','date'],['representativeReturns','مرتجع مندوب','date'],['payments','دفعة','date'],['expenses','مصروف','date'],['openingInventoryDocs','مستند أول المدة','openingDate']];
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

  const warnings = [];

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
  const importedPasswordPresent = !!(
    (sanitized.settings?.profitPassword && String(sanitized.settings.profitPassword).trim() !== '') ||
    (sanitized.settings?.settingsPasswordHash && isHashedPassword(sanitized.settings.settingsPasswordHash))
  );
  if (sanitized.settings) {
    delete sanitized.settings.profitPassword;
    delete sanitized.settings.settingsPasswordHash;
  }
  if (importedPasswordPresent) {
    warnings.push('تنبيه: ملف JSON المستورد فيه كلمة مرور أرباح — **ما اتغيّرتش**. كلمة مرور المحل زي ما هي؛ غيّرها من صفحة الأرباح لو عايز.');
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
  ['products', ['purchasePrice', 'salePrice']],
  ['invoices', ['subtotal', 'discount', 'total']],
  ['collections', ['amount']],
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
  products: { purchasePrice: 'purchase_price', salePrice: 'sale_price' },
  invoices: { subtotal: 'subtotal', discount: 'discount', total: 'total' },
  collections: { amount: 'amount' },
  returns: { total: 'total', refundAmount: 'refund_amount', totalCost: 'total_cost' },
  stockReceipts: { totalValue: 'total_value', paidAmount: 'paid_amount' },
  representativeReturns: { totalValue: 'total_value', paidAmount: 'paid_amount' },
  payments: { amount: 'amount' },
  expenses: { amount: 'amount' },
  inventoryLayers: { unitCost: 'unit_cost' },
  openingInventoryDocs: { totalValuedAmount: 'total_valued_amount' }
};
const MONEY_MARK_SQL_TABLES = {
  customers: 'customers', products: 'products', invoices: 'invoices', collections: 'collections',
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
      (row.items || []).forEach((item, itemIndex) => {
        if (!item || typeof item !== 'object') return;
        for (const f of AMBIGUOUS_ITEM_FIELDS) if (f in item) push(table, row.id, `items[${itemIndex}].${f}`, moneyReadingStrict(item[f]));
      });
    }
  }
  for (const adj of data.openingInventoryAdjustments || []) {
    ((adj && adj.items) || []).forEach((item, itemIndex) => {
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
  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return { success: false, message: 'ملف JSON غير صالح أو تالف' };
  }
  // M-44: ملف جاي من برّه ممكن يحمل صف ترخيص أو كود تفعيل. الترخيص دليل **جهاز**، مش بيانات محل:
  // الصف بيتشال من الحمولة قبل أي كتابة، والسبب بيتقال بالاسم في نتيجة الاستيراد. (التصدير بقى
  // ما بيصدّرش الكود أصلاً؛ ده بيحمي من ملفات قديمة أو معدّلة بالإيد.)
  let licenseRowInFile = false;
  if (parsed && typeof parsed === 'object' && parsed.license && typeof parsed.license === 'object') {
    const lic = parsed.license;
    licenseRowInFile = !!(lic.licenseCode || lic.activated || lic.machineId);
    delete parsed.license;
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
    checked.warnings.push(`ملف JSON مش نسخة احتياطية كاملة: التكلفة مش جواه. ${costUnknownTagged === 1 ? 'سطر واحد' : costUnknownTagged + ' سطر'} اتوسم «تكلفة غير معروفة» بدل صفر — الربح المؤكد بيستبعدهم. للاستعادة الكاملة استخدم ملف .agpbackup.`);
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
    const detail = dangling.problems.map((p) => `${p.count} صف في ${p.table} (${p.field}) بيشاور على ${p.parent}`).join('؛ ');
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
  if (opts && opts.prepareOnly === true) {
    return {
      success: true,
      prepared: true,
      data: checked.data,
      absentTables: Array.isArray(checked.absentTables) ? checked.absentTables.slice() : [],
      warnings: checked.warnings.slice(),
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
  if (fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0) {
    try {
      database.pragma('wal_checkpoint(TRUNCATE)');
      const backupDir = path.join(path.dirname(dbPath), 'pre-import-backups');
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      // R-027: نسخة ما قبل الاستيراد مشفّرة بمفتاح الأمان (AES-256-GCM) — لا ملف SQLite خام.
      let integrity = '';
      try { integrity = String(database.pragma('integrity_check', { simple: true }) || ''); } catch { integrity = ''; }
      if (integrity.toLowerCase() !== 'ok') throw new Error('integrity_check: ' + (integrity || 'بلا نتيجة'));
      const tables = Number(database.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get().n) || 0;
      if (tables < 3) throw new Error('النسخة فيها ' + tables + ' جدول بس');
      const plain = fs.readFileSync(dbPath);
      if (plain.length <= 0 || plain.subarray(0, 15).toString('latin1') !== 'SQLite format 3') throw new Error('ملف القاعدة غير صالح للنسخ');
      const userDataDir = app.getPath('userData');
      const keyInfo = require('./safetyKey.cjs').ensureSafetyKey(userDataDir);
      if (!keyInfo || !keyInfo.key) throw new Error('تعذّر تجهيز مفتاح تشفير نسخة ما قبل الاستيراد');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyInfo.key, 'hex'), iv);
      const cipherText = Buffer.concat([cipher.update(plain), cipher.final()]);
      const header = Buffer.from(JSON.stringify({ v: 1, kind: 'pre-import-encrypted', alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') }) + '\n', 'utf8');
      safetyCopyPath = path.join(backupDir, `pre-json-import-${stamp}.db.enc`);
      fs.writeFileSync(safetyCopyPath, Buffer.concat([header, cipherText]), { mode: 0o600, flag: 'wx' });
      if (fs.statSync(safetyCopyPath).size <= header.length) throw new Error('حجم النسخة المشفّرة صفر');
    } catch (copyErr) {
      try { if (safetyCopyPath && fs.existsSync(safetyCopyPath)) fs.unlinkSync(safetyCopyPath); } catch { /* ignore */ }
      const msg = 'تعذّر إنشاء نسخة أمان سليمة قبل الاستيراد، فما تمّش استيراد أي حاجة. بياناتك كما هي.';
      console.error('[import] تعذّر نسخة الأمان:', copyErr && copyErr.message ? copyErr.message : copyErr);
      return { success: false, error: msg, message: msg };
    }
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
      const derived = Math.round(sum * 100) / 100;
      const stored = Number(r.total);
      if (hasDiscount) return r;
      if (!Number.isFinite(stored) || Math.abs(derived - stored) <= 0.05) return r;
      returnFixes.push({ id: r.id, invoiceId: r.invoiceId || '', stored, derived });
      return { ...r, total: derived };
    });
  } catch (e) {
    console.error('[import] تعذّر اشتقاق إجمالي المرتجعات من سطورها:', e && e.message ? e.message : e);
  }
  const returnFixNote = returnFixes.length
    ? `${returnFixes.length} مرتجع إجماليه المخزَّن مش مطابق لسطوره — الإجمالي اتشتق من السطور: `
      + returnFixes.slice(0, 3).map((f) => `${f.invoiceId || f.id}: ${f.stored.toFixed(2)} ← ${f.derived.toFixed(2)}`).join(' · ')
      + (returnFixes.length > 3 ? ` · و${returnFixes.length - 3} غيرهم` : '')
    : null;

  const saveRes = saveAllData(checked.data, { replaceAll: true, keepTables: checked.absentTables, internal: true, preserveSecrets: true });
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
        ['فواتير', parsed.invoices], ['تحصيلات', parsed.collections], ['مرتجعات', parsed.returns],
        ['استلامات', parsed.stockReceipts], ['دفعات مناديب', parsed.payments], ['مرتجعات مناديب', parsed.representativeReturns]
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
  let unknownNote = null;
  try { unknownNote = unknownDocumentValuesWarning(inspectDatabaseIntegrityAndStats(database), database); } catch { unknownNote = null; }
  // ١٥ ديسمبر (جرد مسارات الختم): بعد `saveAllData` الاستيراد بيكتب تاني (روابط مناديب · تعمير
  // مستندات · صف ترخيص)، فكان بيسيب الختم على نسخة أقدم ⇒ أول حفظ بعد الاستيراد يترفض
  // «البيانات اتغيّرت من برّه البرنامج». الختم بيتجدد مرة واحدة في آخر المسار.
  try { writeDbSeal(database); } catch { /* الختم هيتجدد في الحفظ الجاي */ }
  return {
    success: true,
    message: 'تم الاستيراد بنجاح' + (() => {
      try {
        const purged = purgePreImportBackups(path.join(path.dirname(getDbPath()), 'pre-import-backups'));
        return purged.removed > 0 ? ` — واتمسحت ${purged.removed} نسخة قاعدة مؤقتة (مفيش نسخة خام على القرص بعد النجاح)` : '';
      } catch { return ''; }
    })(),
    warnings: [...checked.warnings, ...(comparisonWarning ? [comparisonWarning] : []), ...(licenseRowInFile ? ['الملف كان حامل صف ترخيص/كود تفعيل — اتشال ولم يُطبَّق. الترخيص بيتفعّل بكوده على الجهاز نفسه.'] : []), ...(returnFixNote ? [returnFixNote] : []), ...(futureDateNote ? [futureDateNote] : []), ...restoreLinkWarnings(linkReport), ...(backfillNote ? [backfillNote] : []), ...(unknownNote ? [unknownNote] : []), ...(saveRes && Array.isArray(saveRes.warnings) ? saveRes.warnings : [])],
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
 * الميل والثابت من قياس فعلي على 300 ألف فاتورة: 20 م.ب + 1.9 كيلوبايت لكل فاتورة،
 * ونصف ذاكرة الجهاز هو سقف V8 التقريبي. الجدار = (0.5 × الذاكرة − 20 م.ب) ÷ 1.9 ك.ب.
 * الحد = 75% من الجدار، بحد أدنى 150 ألف (تحت ذلك لا معنى للتحذير)، ولا سقف أعلى صناعي:
 * الجهاز الكبير يستحق أن يفتح محلّه كاملاً.
 */
const OPEN_GUARD_BASE_MB = 20;
const OPEN_GUARD_KB_PER_INVOICE = 1.9;
const OPEN_GUARD_WARN_RATIO = 0.75;
const OPEN_GUARD_MIN_LIMIT = 150000;

/**
 * AG-P1-س2: الجدار مربوط بسقف الـheap الحقيقي لا بنصف الذاكرة الكلية وحده.
 * في Electron سقف الـheap ليس بالضرورة نصف الذاكرة؛ لو كان أقل، الجدار المبني على الذاكرة
 * الكلية يمرّر محلاً أكبر من أن يحمله الـheap فيموت البرنامج. الجدار = الأصغر بين
 * (0.5 × الذاكرة الكلية − 20 م.ب) و(سقف الـheap − 20 م.ب) مقسوماً على 1.9 ك.ب للفاتورة.
 */
function assessOpenCapacity(invoiceCount, totalMemBytes, heapLimitBytes) {
  const count = Math.max(0, Number(invoiceCount) || 0);
  const mem = Number(totalMemBytes) > 0 ? Number(totalMemBytes) : 0;
  const heap = Number(heapLimitBytes) > 0 ? Number(heapLimitBytes) : 0;
  const usableMb = (mem / (1024 * 1024)) * 0.5;
  const heapUsableMb = heap > 0 ? (heap / (1024 * 1024)) : Infinity;
  const effectiveMb = Math.min(usableMb, heapUsableMb);
  const wall = effectiveMb > OPEN_GUARD_BASE_MB
    ? Math.floor(((effectiveMb - OPEN_GUARD_BASE_MB) * 1024) / OPEN_GUARD_KB_PER_INVOICE)
    : 0;
  const limit = Math.max(OPEN_GUARD_MIN_LIMIT, Math.floor(wall * OPEN_GUARD_WARN_RATIO));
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
function inspectRecoveryArchive(filePath, password = '') {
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
    arch = require('./backupArchive.cjs').extractArchiveDatabaseForInspection(filePath, password || '', profileDir);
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
  const tmp = path.join(os.tmpdir(), 'agri-recovery-inspect-' + process.pid + '-' + Date.now() + '.db');
  try {
    fs.writeFileSync(tmp, arch.dbBuffer);
    const inner = inspectRecoveryFile(tmp, { kind: 'archive', label: info.label });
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
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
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
  clearAllDataVerified,
  writeMetaValueSealed,
  resignDbSeal,
  verifyDbSeal,
  acknowledgePendingSeal,
  sealPendingInfo: () => sealPendingInfo(dbSealStatus),
  allocateNextInvoiceNumber,
  loadAllData,
  saveAllData,
  resolveMoneyMark,
  readMoneyMarks,
  exportJson,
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
