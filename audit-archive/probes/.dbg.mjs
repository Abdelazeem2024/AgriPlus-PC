// src/lib/utils.ts
var MONEY_FMT = new Intl.NumberFormat("en-US", {
  style: "decimal",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
var DATE_FMT = new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
  year: "numeric",
  month: "short",
  day: "numeric"
});
var DATE_TIME_FMT = new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit"
});
function roundTo(value, decimals) {
  const num = Number(value);
  if (!Number.isFinite(num))
    return 0;
  const factor = 10 ** decimals;
  const scaled = Math.abs(num) * factor;
  const bumped = scaled + scaled * Number.EPSILON * 8;
  const rounded = Math.round(bumped) / factor;
  return num < 0 ? -rounded : rounded;
}
function roundMoney(n) {
  return roundTo(n, 2);
}

// src/lib/amounts.ts
var ARABIC_INDIC = /[\u0660-\u0669]/g;
var EXTENDED_ARABIC_INDIC = /[\u06F0-\u06F9]/g;
function toLatinDigits(raw) {
  return raw.replace(ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 1632)).replace(EXTENDED_ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 1776)).replace(/\u066B/g, ".").replace(/[\u066C\u060C,\u00A0\u202F\u2009]/g, "");
}
function toAmount(value) {
  if (typeof value === "bigint")
    return Number(value);
  const parsed = parseAmount(value);
  return parsed.value === null ? 0 : parsed.value;
}
function isAmountUnreadable(value) {
  if (value == null)
    return false;
  const parsed = parseAmount(value);
  return parsed.value === null;
}
function largestNumberInText(latin) {
  let max = 0;
  for (const token of latin.split(/[^0-9.]+/)) {
    if (!/\d/.test(token))
      continue;
    const normalized = token.split(".").length > 2 ? token.replace(/\./g, "") : token;
    const value = Number(normalized);
    if (Number.isFinite(value))
      max = Math.max(max, Math.abs(value));
  }
  return max;
}
function parseAmount(input) {
  const raw = input === null || input === void 0 ? "" : String(input);
  if (typeof input === "number") {
    return { value: Number.isFinite(input) ? input : null, raw };
  }
  const trimmed = raw.trim();
  if (!trimmed)
    return { value: 0, raw };
  const paren = /^\((.*)\)$/.test(trimmed);
  const body = paren ? trimmed.slice(1, -1).trim() : trimmed;
  const pick = (text) => {
    const many = /^-?\d{1,3}(?:\.\d{3}){2,}$/.exec(text);
    if (many)
      return Number(text.replace(/\./g, ""));
    const r = readRate(text);
    if (r.ok && !r.ambiguous)
      return r.value;
    if (r.ok && r.ambiguous && /,/.test(text))
      return Math.max(...r.ambiguous);
    return null;
  };
  let picked = pick(body);
  if (picked === null) {
    const stripped = body.replace(/[^\d.,\-\u066B\u066C]/g, "").replace(/^[.,\-]+|[.,\-]+$/g, "");
    if (stripped && stripped !== body)
      picked = pick(stripped);
  }
  if (picked === null)
    return { value: null, raw };
  const signed = paren ? -picked : picked;
  const largest = largestNumberInText(toLatinDigits(body));
  if (Math.abs(signed) > largest + 1e-9)
    return { value: null, raw };
  return { value: signed, raw };
}
function readRate(raw) {
  if (typeof raw === "number")
    return Number.isFinite(raw) ? { value: raw, raw: String(raw), ok: true, decimals: 0 } : { value: null, raw: String(raw), ok: false, reason: "garbled", decimals: 0 };
  const text = raw === null || raw === void 0 ? "" : String(raw).trim();
  if (text === "")
    return { value: 0, raw: text, ok: true, decimals: 0 };
  let s = text.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 1632)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 1776)).replace(/\u066B/g, ".").replace(/[\u00A0\u202F\u2009]/g, " ");
  if (/\s/.test(s)) {
    const allNumericGroups = /^[-+]?\d[\d.,\u066C]*(?:\s+\d[\d.,\u066C]*)*$/.test(s.trim());
    return { value: null, raw: text, ok: false, reason: allNumericGroups ? "spaced" : "garbled", decimals: 0 };
  }
  let sign = 1;
  if (s.startsWith("-")) {
    sign = -1;
    s = s.slice(1);
  } else if (s.startsWith("+"))
    s = s.slice(1);
  if (s === "" || !/^[0-9.,\u066C]+$/.test(s))
    return { value: null, raw: text, ok: false, reason: "garbled", decimals: 0 };
  const explicitThousands = s.includes("\u066C");
  s = s.replace(/\u066C/g, ",");
  const sepCount = (s.match(/[.,]/g) || []).length;
  if (sepCount === 0) {
    const n = Number(s);
    return Number.isFinite(n) ? { value: sign * n, raw: text, ok: true, decimals: 0 } : { value: null, raw: text, ok: false, reason: "garbled", decimals: 0 };
  }
  const groupsOfThree = (digits) => {
    const groups = digits.split(/[.,]/);
    if (groups.length < 2)
      return null;
    if (!/^\d{1,3}$/.test(groups[0]))
      return null;
    for (let i = 1; i < groups.length; i++)
      if (!/^\d{3}$/.test(groups[i]))
        return null;
    return groups.join("");
  };
  const hasComma = s.includes(",");
  const hasDot = s.includes(".");
  const lastSep = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
  const intPart = s.slice(0, lastSep);
  const decPart = s.slice(lastSep + 1);
  if (hasComma && hasDot) {
    const intDigits2 = /[.,]/.test(intPart) ? groupsOfThree(intPart) : /^\d*$/.test(intPart) ? intPart || "0" : null;
    if (intDigits2 === null || !/^\d+$/.test(decPart))
      return { value: null, raw: text, ok: false, reason: "grouping", decimals: 0 };
    return { value: sign * Number(`${intDigits2}.${decPart}`), raw: text, ok: true, decimals: decPart.length };
  }
  if (sepCount > 1 || explicitThousands) {
    const digits = groupsOfThree(s);
    if (digits === null)
      return { value: null, raw: text, ok: false, reason: "grouping", decimals: 0 };
    return { value: sign * Number(digits), raw: text, ok: true, decimals: 0 };
  }
  if (decPart === "")
    return { value: null, raw: text, ok: false, reason: "trailing", decimals: 0 };
  if (!/^\d+$/.test(decPart) || intPart !== "" && !/^\d+$/.test(intPart))
    return { value: null, raw: text, ok: false, reason: "garbled", decimals: 0 };
  const intDigits = intPart === "" ? "0" : intPart;
  const asDecimal = Number(`${intDigits}.${decPart}`);
  if (!Number.isFinite(asDecimal))
    return { value: null, raw: text, ok: false, reason: "garbled", decimals: 0 };
  if (decPart.length === 3 && intPart !== "") {
    const asInteger = Number(`${intDigits}${decPart}`);
    if (Number.isFinite(asInteger))
      return { value: sign * asDecimal, raw: text, ok: true, decimals: decPart.length, ambiguous: [sign * asDecimal, sign * asInteger] };
  }
  return { value: sign * asDecimal, raw: text, ok: true, decimals: decPart.length };
}

// src/lib/returnCancel.ts
var MARKER = "[\u0645\u0644\u063A\u064A";
function isCancelledReturn(ret) {
  return String(ret && ret.notes || "").includes(MARKER);
}
function liveReturns(returns) {
  return (returns || []).filter((r) => !isCancelledReturn(r));
}

// src/lib/accounting.ts
function restoreCostOf(item) {
  if (item && item.costUnknown === true)
    return { cost: 0, unknown: true };
  if (item && item.costEstimated === true)
    return { cost: 0, unknown: true };
  const raw = item ? item.costAtSale : void 0;
  if (raw === null || raw === void 0)
    return { cost: 0, unknown: true };
  if (isAmountUnreadable(raw))
    return { cost: 0, unknown: true };
  const n = toAmount(raw);
  if (!(n > 0))
    return { cost: 0, unknown: true };
  return { cost: n, unknown: false };
}
function getInventoryValuationAsOf(params) {
  const day = String(params.date || "").slice(0, 10);
  const boundary = params.boundary === "start" ? "start" : "end";
  const layers = (params.layers || []).filter((l) => l && String(l.productId || ""));
  const inScope = (d) => {
    const dd = String(d || "").slice(0, 10);
    if (!day)
      return true;
    if (!dd)
      return true;
    return boundary === "start" ? dd < day : dd <= day;
  };
  const originQty = /* @__PURE__ */ new Map();
  const addDoc = (docId, doc) => {
    for (const it of doc?.items || []) {
      const pid = String(it?.productId || "");
      if (!pid)
        continue;
      const key = `${docId}|${pid}`;
      originQty.set(key, (originQty.get(key) || 0) + (Number(it?.quantity) || 0));
    }
  };
  for (const r of params.receipts || [])
    if (r && r.id)
      addDoc(String(r.id), r);
  for (const d of params.openingDocs || [])
    if (d && d.id && (!d.status || d.status === "approved"))
      addDoc(String(d.id), d);
  const events = [];
  const originDocKey = (receiptId) => String(receiptId || "").replace(/^opening:/, "");
  const documentedProductIds = /* @__PURE__ */ new Set();
  for (const r of params.receipts || [])
    for (const it of r?.items || []) {
      const pid = String(it?.productId || "");
      if (pid)
        documentedProductIds.add(pid);
    }
  for (const d of params.openingDocs || []) {
    if (!d || d.status && d.status !== "approved")
      continue;
    for (const it of d?.items || []) {
      const pid = String(it?.productId || "");
      if (pid)
        documentedProductIds.add(pid);
    }
  }
  const providedReturnIds = /* @__PURE__ */ new Set();
  for (const r of params.returns || []) {
    const rid = String(r?.id || "");
    if (rid) {
      providedReturnIds.add(rid);
      providedReturnIds.add(`ret-${rid}`);
    }
  }
  const knownDocKeys = /* @__PURE__ */ new Set();
  for (const r of params.receipts || [])
    if (r?.id)
      knownDocKeys.add(String(r.id));
  for (const d of params.openingDocs || [])
    if (d?.id)
      knownDocKeys.add(String(d.id));
  for (const inv of params.invoices || []) {
    if (inv?.id)
      knownDocKeys.add(String(inv.id));
    if (inv?.number)
      knownDocKeys.add(String(inv.number));
  }
  for (const l of layers) {
    const pid = String(l.productId);
    const layerReceiptId = String(l.receiptId || "");
    const isReturnLayer = layerReceiptId.startsWith("ret-");
    const returnDocProvided = isReturnLayer && providedReturnIds.has(layerReceiptId.slice(4));
    const knownDoc = knownDocKeys.has(layerReceiptId) || knownDocKeys.has(originDocKey(layerReceiptId)) || providedReturnIds.has(layerReceiptId);
    if (documentedProductIds.has(pid) && knownDoc)
      continue;
    const cost = Number(l.unitCost) || 0;
    const unknown = l.costUnknown === true || !(cost > 0);
    events.push({ date: String(l.date || "").slice(0, 10), order: Number(l.seq ?? 0), kind: "in", productId: pid, qty: Number(l.quantity) || 0, cost, unknown, layerId: String(l.id || "") });
  }
  const receiptLayerKeys = new Set(layers.map((l) => `${String(l.receiptId || "")}|${String(l.productId || "")}`));
  for (const r of params.receipts || []) {
    if (!r || !r.id)
      continue;
    for (const it of r.items || []) {
      const pid = String(it?.productId || "");
      const qty = Number(it?.quantity) || 0;
      if (!pid || !(qty > 0))
        continue;
      const cost = Number(it?.unitCost) || 0;
      const unknown = it?.costUnknown === true || !(cost > 0);
      events.push({ date: String(r.date || "").slice(0, 10), order: 0, kind: "in", productId: pid, qty, cost, unknown });
    }
  }
  const layerKeys = new Set(layers.map((l) => `${originDocKey(l.receiptId)}|${String(l.productId || "")}`));
  for (const d of params.openingDocs || []) {
    if (!d || !d.id || d.status && d.status !== "approved")
      continue;
    for (const it of d.items || []) {
      const pid = String(it?.productId || "");
      if (!pid)
        continue;
      const qty = Number(it?.quantity) || 0;
      if (!(qty > 0))
        continue;
      const cost = Number(it?.unitCost) || 0;
      const unknown = it?.costUnknown === true || !(cost > 0);
      events.push({ date: String(d.date || "").slice(0, 10), order: -1, kind: "in", productId: pid, qty, cost, unknown });
    }
  }
  for (const rr of params.repReturns || []) {
    for (const it of rr?.items || []) {
      const pid = String(it?.productId || "");
      const qty = Number(it?.quantity) || 0;
      if (!pid || !(qty > 0))
        continue;
      events.push({ date: String(rr.date || "").slice(0, 10), order: 0, kind: "out", productId: pid, qty, cost: 0, unknown: false });
    }
  }
  for (const inv of params.invoices || []) {
    if (inv?.dataDamaged === true)
      continue;
    for (const it of inv?.items || []) {
      const pid = String(it?.productId || "");
      const qty = Number(it?.quantity) || 0;
      if (!pid || !(qty > 0))
        continue;
      events.push({ date: String(inv.date || "").slice(0, 10), order: 0, kind: "out", productId: pid, qty, cost: 0, unknown: false });
    }
  }
  const returnLayerKeys = new Set(layers.map((l) => `${String(l.receiptId || "")}|${String(l.productId || "")}`));
  for (const ret of liveReturns(params.returns)) {
    if (!ret || ret.dataDamaged === true)
      continue;
    const retId = String(ret.id || "");
    for (const it of ret.items || []) {
      const pid = String(it?.productId || "");
      const qty = Number(it?.quantity) || 0;
      if (!pid || !(qty > 0))
        continue;
      const { cost, unknown } = restoreCostOf(it);
      events.push({ date: String(ret.date || "").slice(0, 10), order: 0, kind: "in", productId: pid, qty, cost, unknown });
    }
  }
  events.sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.kind === b.kind ? a.order - b.order : a.kind === "in" ? -1 : 1) || (a.layerId || "").localeCompare(b.layerId || ""));
  const queues = /* @__PURE__ */ new Map();
  let reconstructedUnits = 0;
  let fifoCostOfSales = 0;
  for (const ev of events) {
    if (day && ev.date && (boundary === "start" ? ev.date >= day : ev.date > day))
      continue;
    const q = queues.get(ev.productId) || [];
    if (ev.kind === "in") {
      q.push({ qty: ev.qty, cost: ev.cost, unknown: ev.unknown, productId: ev.productId });
      reconstructedUnits += ev.qty;
    } else {
      let left = ev.qty;
      while (left > 1e-6 && q.length > 0) {
        const head = q[0];
        const take = Math.min(head.qty, left);
        head.qty -= take;
        left -= take;
        if (!head.unknown)
          fifoCostOfSales += take * head.cost;
        if (head.qty <= 1e-6)
          q.shift();
      }
    }
    queues.set(ev.productId, q);
  }
  let value = 0, unknownLayers = 0, counted = 0;
  const unknownLayerProductIds = [];
  for (const [, q] of queues) {
    for (const unit of q) {
      if (!(unit.qty > 1e-6))
        continue;
      counted += 1;
      if (unit.unknown) {
        unknownLayers += 1;
        if (unit.productId && !unknownLayerProductIds.includes(unit.productId))
          unknownLayerProductIds.push(unit.productId);
        continue;
      }
      value += unit.qty * unit.cost;
    }
  }
  const inScopeLayers = layers.filter((l) => inScope(String(l.date || "")));
  let layerQty = 0;
  let layerValue = 0;
  let layerUnknown = 0;
  for (const l of inScopeLayers) {
    const qty = Number(l.quantity) || 0;
    if (!(qty > 1e-6))
      continue;
    const cost = Number(l.unitCost) || 0;
    if (l.costUnknown === true || !(cost > 0)) {
      layerUnknown += 1;
      continue;
    }
    layerQty += qty;
    layerValue += qty * cost;
  }
  let replayQty = 0;
  for (const [, q] of queues) {
    for (const unit of q)
      if (unit.qty > 1e-6)
        replayQty += unit.qty;
  }
  const localToday = (() => {
    const d = /* @__PURE__ */ new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  return {
    value: roundMoney(value),
    unknownLayers,
    layers: inScopeLayers.length,
    unknownLayerProductIds,
    addedBackSales: 0,
    addedBackInvoices: 0,
    reconstructedUnits: roundMoney(reconstructedUnits),
    fifoCostOfSales: roundMoney(fifoCostOfSales)
  };
}
export {
  getInventoryValuationAsOf
};
