'use strict';
/**
 * فحص تواريخ الاستعادة في العملية الرئيسية (1.7.48، A1/A2).
 * المعاينة تحسب التقرير من القاعدة المرحلية/ملف JSON **قبل** أي استبدال،
 * والاستعادة تطبّق قرار المحل على النسخة المرحلية قبل التبديل — الرفض
 * يسيب القاعدة الحية زي ما هي بالحرف. نفس قواعد src/lib/importDates.ts:
 * مستحيل لا يُحفظ، مستقبلي بتأكيد صريح بس، قديم جدًا تحذير.
 */
const DATE_TABLES = [
  { collection: 'invoices', table: 'invoices', column: 'date', field: 'date', label: 'فاتورة' },
  { collection: 'returns', table: 'returns', column: 'date', field: 'date', label: 'مرتجع عميل' },
  { collection: 'representativeReturns', table: 'representative_returns', column: 'date', field: 'date', label: 'مرتجع مندوب' },
  { collection: 'collections', table: 'collections', column: 'date', field: 'date', label: 'تحصيل' },
  { collection: 'customerSettlements', table: 'customer_settlements', column: 'date', field: 'date', label: 'تسوية عميل' },
  { collection: 'payments', table: 'payments', column: 'date', field: 'date', label: 'دفعة' },
  { collection: 'stockReceipts', table: 'stock_receipts', column: 'date', field: 'date', label: 'استلام بضاعة' },
  { collection: 'openingInventoryDocs', table: 'opening_inventory_docs', column: 'opening_date', field: 'openingDate', label: 'مستند أول المدة' },
  { collection: 'expenses', table: 'expenses', column: 'date', field: 'date', label: 'مصروف' }
];

const pad = (n) => String(n).padStart(2, '0');
function todayLocalKey(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
function ymd(y, m, d) {
  if (!(y >= 1900 && y <= 2200) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** يقرا تاريخًا واحدًا: {kind:'ok'|'future'|'ancient'|'invalid', value} */
function readDate(raw, today = todayLocalKey()) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return { kind: 'invalid', value: '' };
  let value = null;
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (m) value = ymd(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!value) {
    m = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) value = ymd(Number(m[3]), Number(m[2]), Number(m[1]));
  }
  if (!value) return { kind: 'invalid', value: '' };
  if (value > today) return { kind: 'future', value };
  if (value < '1970-01-01') return { kind: 'ancient', value };
  return { kind: 'ok', value };
}

function emptyReport() {
  return { future: [], ancient: [], invalid: [], normalized: 0 };
}
function addIssue(report, spec, id, raw, read) {
  const issue = { collection: spec.collection, field: spec.field, label: spec.label, id: String(id || ''), raw: String(raw == null ? '' : raw), value: read.value || '' };
  if (read.kind === 'future') report.future.push(issue);
  else if (read.kind === 'ancient') report.ancient.push(issue);
  else if (read.kind === 'invalid') report.invalid.push(issue);
  else if (read.value !== issue.raw) report.normalized += 1;
}

function dateReportFromJson(parsed, today) {
  const report = emptyReport();
  for (const spec of DATE_TABLES) {
    const rows = Array.isArray(parsed && parsed[spec.collection]) ? parsed[spec.collection] : [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      addIssue(report, spec, row.id, row[spec.field], readDate(row[spec.field], today));
    }
  }
  return report;
}

function tableExists(db, table) {
  try {
    return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);
  } catch { return false; }
}
function columnExists(db, table, column) {
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  } catch { return false; }
}

function dateReportFromDb(db, today) {
  const report = emptyReport();
  for (const spec of DATE_TABLES) {
    if (!tableExists(db, spec.table) || !columnExists(db, spec.table, spec.column)) continue;
    const rows = db.prepare(`SELECT id, ${spec.column} AS d FROM ${spec.table}`).all();
    for (const row of rows) addIssue(report, spec, row.id, row.d, readDate(row.d, today));
  }
  return report;
}

/**
 * يطبّق قرار المحل على القاعدة المرحلية قبل التبديل.
 * - مستقبلي بلا acceptFuture ⇒ رمي قبل لمس القاعدة الحية.
 * - مستحيل ⇒ حذف الصف من المرحلية (dropInvalid) وإرجاع عدده لكل جدول.
 * - صالح بصيغة غير موحّدة ⇒ تطبيع YYYY-MM-DD.
 * يرجع { droppedByCollection, report }.
 */
// 1.7.49 (B1): فلوس الصفوف المحذوفة بتاريخ مستحيل — عشان توقّع
// financialSummary يتخصم منه نفس اللي اتحذف، مش العدد بس. من غيرها
// استعادة أرشيف فيه صف مالي بتاريخ تالف كانت بتفشل «مجموع متوقع ≠ فعلي»
// رغم إن المحل أكّد الحذف. الأعمدة نفس أعمدة financialSummary في db.cjs.
const DROPPED_MONEY = {
  invoices: { column: 'total', field: 'totalInvoicesSales' },
  returns: { column: 'total', field: 'totalReturns' },
  collections: { column: 'amount', field: 'totalCollections' },
  customerSettlements: { column: 'amount', field: 'totalSettlements' },
  payments: { column: 'amount', field: 'totalPayments' },
  stockReceipts: { column: 'total_value', field: 'totalStockReceiptsValue', numericOnly: true }
};
function applyDateDecisionsToDb(db, decisions = {}, today) {
  const report = dateReportFromDb(db, today);
  if (report.future.length > 0 && decisions.acceptFuture !== true) {
    throw new Error(`الاستعادة لم تُنفَّذ: النسخة فيها ${report.future.length} مستند بتاريخ في المستقبل ولم يتم تأكيدها. لم يُستبدل شيء ولم تُمس بياناتك.`);
  }
  const droppedByCollection = {};
  const droppedMoney = {};
  const tx = db.transaction(() => {
    for (const spec of DATE_TABLES) {
      if (!tableExists(db, spec.table) || !columnExists(db, spec.table, spec.column)) continue;
      const moneySpec = DROPPED_MONEY[spec.collection];
      const moneyColumn = moneySpec && columnExists(db, spec.table, moneySpec.column) ? moneySpec.column : null;
      const rows = db.prepare(`SELECT id, ${spec.column} AS d${moneyColumn ? `, ${moneyColumn} AS money, typeof(${moneyColumn}) AS moneyType` : ''} FROM ${spec.table}`).all();
      for (const row of rows) {
        const read = readDate(row.d, today);
        if (read.kind === 'invalid') {
          if (decisions.dropInvalid === false) {
            throw new Error(`الاستعادة لم تُنفَّذ: ${spec.label} ${row.id} تاريخه غير صالح (${row.d}). لم يُستبدل شيء ولم تُمس بياناتك.`);
          }
          if (moneySpec && moneyColumn) {
            const numeric = row.moneyType === 'integer' || row.moneyType === 'real';
            const value = moneySpec.numericOnly && !numeric ? 0 : Number(row.money || 0);
            if (Number.isFinite(value)) {
              droppedMoney[moneySpec.field] = Number(((droppedMoney[moneySpec.field] || 0) + value).toFixed(4));
            }
          }
          db.prepare(`DELETE FROM ${spec.table} WHERE id = ?`).run(row.id);
          droppedByCollection[spec.collection] = (droppedByCollection[spec.collection] || 0) + 1;
        } else if (read.value !== String(row.d == null ? '' : row.d).trim()) {
          db.prepare(`UPDATE ${spec.table} SET ${spec.column} = ? WHERE id = ?`).run(read.value, row.id);
        }
      }
    }
  });
  tx();
  return { droppedByCollection, droppedMoney, report };
}

/** نفس القرار على حمولة JSON قبل أي كتابة. يرجع {data, droppedByCollection, report}. */
function applyDateDecisionsToJson(payload, decisions = {}, today) {
  const report = dateReportFromJson(payload, today);
  if (report.future.length > 0 && decisions.acceptFuture !== true) {
    throw new Error(`الاستعادة لم تُنفَّذ: الملف فيه ${report.future.length} مستند بتاريخ في المستقبل ولم يتم تأكيدها. لم يُستبدل شيء ولم تُمس بياناتك.`);
  }
  const droppedByCollection = {};
  const out = { ...(payload || {}) };
  for (const spec of DATE_TABLES) {
    const rows = Array.isArray(out[spec.collection]) ? out[spec.collection] : null;
    if (!rows) continue;
    const kept = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') { kept.push(row); continue; }
      const read = readDate(row[spec.field], today);
      if (read.kind === 'invalid') {
        if (decisions.dropInvalid === false) {
          throw new Error(`الاستعادة لم تُنفَّذ: ${spec.label} ${row.id || ''} تاريخه غير صالح (${row[spec.field]}). لم يُستبدل شيء ولم تُمس بياناتك.`);
        }
        droppedByCollection[spec.collection] = (droppedByCollection[spec.collection] || 0) + 1;
        continue;
      }
      kept.push({ ...row, [spec.field]: read.value });
    }
    out[spec.collection] = kept;
  }
  return { data: out, droppedByCollection, report };
}

module.exports = {
  DATE_TABLES, readDate, todayLocalKey,
  dateReportFromJson, dateReportFromDb,
  applyDateDecisionsToDb, applyDateDecisionsToJson
};
