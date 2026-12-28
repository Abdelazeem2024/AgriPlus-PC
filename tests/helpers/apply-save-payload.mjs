// M08 delta saves: a stub dbSave must apply the payload the way the real DB does,
// otherwise guards read the delta envelope as if it were the whole shop state.
// Full payloads replace the state; delta payloads upsert/delete rows by id and
// merge settings (absent logo/profitPassword in a delta means "unchanged").
const TABLES = [
  'customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'expenses', 'inventoryLayers',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'stockMovements', 'auditLogs'
];
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export function applySavePayload(state, payload) {
  if (!payload || typeof payload !== 'object') return state;
  if (!payload.__delta) return clone(payload);
  const next = clone(state || {});
  const tables = payload.__delta.tables || {};
  for (const t of TABLES) {
    const spec = tables[t];
    if (!spec) continue;
    const rows = Array.isArray(next[t]) ? next[t] : [];
    const byId = new Map(rows.map((r) => [String(r && r.id), r]));
    for (const row of spec.upsert || []) byId.set(String(row && row.id), clone(row));
    for (const id of spec.deleteIds || []) byId.delete(String(id));
    // Preserve prior order for surviving rows; append new rows in upsert order.
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const id = String(r && r.id);
      if (byId.has(id) && !seen.has(id)) { out.push(byId.get(id)); seen.add(id); }
    }
    for (const row of spec.upsert || []) {
      const id = String(row && row.id);
      if (!seen.has(id)) { out.push(byId.get(id)); seen.add(id); }
    }
    next[t] = out;
  }
  if (payload.__delta.settings) next.settings = { ...(next.settings || {}), ...clone(payload.__delta.settings) };
  if (payload.__delta.license !== undefined) next.license = clone(payload.__delta.license);
  if (payload.__delta.trialStart !== undefined) next.trialStart = payload.__delta.trialStart;
  if (payload.__delta.moneyMarks !== undefined) next.moneyMarks = clone(payload.__delta.moneyMarks);
  // Applied state is shop state, not a payload: envelope markers stay only on
  // the raw payload (rawSaveCalls). Keeping __delta here made a later full
  // saveAllData(appliedState) execute as a delta and skip unchanged tables.
  delete next.__delta; delete next.__writerId; delete next.__audit;
  return next;
}
