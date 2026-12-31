'use strict';
/**
 * Band A (1.7.54): نسخة العملية الرئيسية من إعادة تخصيص FIFO عند استيراد
 * JSON منقّح/قديم (التكلفة مش في الملف فتتحسب من الطبقات).
 *
 * المصدر الأصلي `reallocateProductFifo` في src/lib/accounting.ts ومساعداته
 * في src/lib/amounts.ts وsrc/lib/returnCancel.ts. الاستيراد المتدفق بيحصل
 * في العملية الرئيسية بلا واجهة، فالمنطق لازم يعيش هنا كمان — وحارس
 * التكافؤ (tests/guard-1754-json-streaming.test.mjs) بيقارن النتيجتين على
 * نفس المدخلات سطرًا سطرًا، فأي انحراف بين النسختين يقع أحمر قبل التسليم.
 */
function roundTo(value, decimals) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** decimals;
  const scaled = Math.abs(num) * factor;
  const bumped = scaled + scaled * Number.EPSILON * 8;
  const rounded = Math.round(bumped) / factor;
  return num < 0 ? -rounded : rounded;
}
function roundMoney(n) { return roundTo(n, 2); }

function toLatinDigits(raw) {
  return raw
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/[\u066C\u060C,\u00A0\u202F\u2009]/g, '');
}
function largestNumberInText(latin) {
  let max = 0;
  for (const token of latin.split(/[^0-9.]+/)) {
    if (!/\d/.test(token)) continue;
    const normalized = token.split('.').length > 2 ? token.replace(/\./g, '') : token;
    const value = Number(normalized);
    if (Number.isFinite(value)) max = Math.max(max, Math.abs(value));
  }
  return max;
}
function readRate(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw)
    ? { value: raw, raw: String(raw), ok: true, decimals: 0 }
    : { value: null, raw: String(raw), ok: false, reason: 'garbled', decimals: 0 };
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  if (text === '') return { value: 0, raw: text, ok: true, decimals: 0 };
  let s = text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/[\u00A0\u202F\u2009]/g, ' ');
  if (/\s/.test(s)) {
    const allNumericGroups = /^[-+]?\d[\d.,\u066C]*(?:\s+\d[\d.,\u066C]*)*$/.test(s.trim());
    return { value: null, raw: text, ok: false, reason: allNumericGroups ? 'spaced' : 'garbled', decimals: 0 };
  }
  let sign = 1;
  if (s.startsWith('-')) { sign = -1; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  if (s === '' || !/^[0-9.,\u066C]+$/.test(s)) return { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };
  const explicitThousands = s.includes('\u066C');
  s = s.replace(/\u066C/g, ',');
  const sepCount = (s.match(/[.,]/g) || []).length;
  if (sepCount === 0) {
    const n = Number(s);
    return Number.isFinite(n) ? { value: sign * n, raw: text, ok: true, decimals: 0 } : { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };
  }
  const groupsOfThree = (digits) => {
    const groups = digits.split(/[.,]/);
    if (groups.length < 2) return null;
    if (!/^\d{1,3}$/.test(groups[0])) return null;
    for (let i = 1; i < groups.length; i++) if (!/^\d{3}$/.test(groups[i])) return null;
    return groups.join('');
  };
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  const lastSep = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const intPart = s.slice(0, lastSep);
  const decPart = s.slice(lastSep + 1);
  if (hasComma && hasDot) {
    const intDigits = /[.,]/.test(intPart) ? groupsOfThree(intPart) : (/^\d*$/.test(intPart) ? (intPart || '0') : null);
    if (intDigits === null || !/^\d+$/.test(decPart)) return { value: null, raw: text, ok: false, reason: 'grouping', decimals: 0 };
    return { value: sign * Number(`${intDigits}.${decPart}`), raw: text, ok: true, decimals: decPart.length };
  }
  if (sepCount > 1 || explicitThousands) {
    const digits = groupsOfThree(s);
    if (digits === null) return { value: null, raw: text, ok: false, reason: 'grouping', decimals: 0 };
    return { value: sign * Number(digits), raw: text, ok: true, decimals: 0 };
  }
  if (decPart === '') return { value: null, raw: text, ok: false, reason: 'trailing', decimals: 0 };
  if (!/^\d+$/.test(decPart) || (intPart !== '' && !/^\d+$/.test(intPart))) return { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };
  const intDigits = intPart === '' ? '0' : intPart;
  const asDecimal = Number(`${intDigits}.${decPart}`);
  if (!Number.isFinite(asDecimal)) return { value: null, raw: text, ok: false, reason: 'garbled', decimals: 0 };
  if (decPart.length === 3 && intPart !== '') {
    const asInteger = Number(`${intDigits}${decPart}`);
    if (Number.isFinite(asInteger)) return { value: sign * asDecimal, raw: text, ok: true, decimals: decPart.length, ambiguous: [sign * asDecimal, sign * asInteger] };
  }
  return { value: sign * asDecimal, raw: text, ok: true, decimals: decPart.length };
}
function parseAmount(input) {
  const raw = input === null || input === undefined ? '' : String(input);
  if (typeof input === 'number') {
    return { value: Number.isFinite(input) ? input : null, raw };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { value: 0, raw };
  // عالي ١٣: مرآة amounts.ts — عائلة الأقواس/إشارة RTL غير مقروءة،
  // لا تُجرَّد حروفها فتخرج +1000. «(1500)» وحدها سالب مخزَّن قديم.
  const plainSigned = /^[+-]?(?:[\d\u0660-\u0669\u06F0-\u06F9][\d.,\u066B\u066C\u0660-\u0669\u06F0-\u06F9]*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed);
  if (/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C\u2212\u2010-\u2015\uFE58\uFE63\uFF0D]/.test(trimmed)
    || (/[+-]/.test(trimmed) && !plainSigned)
    || (/[()（）]/.test(trimmed) && !/^\([^()（）]*\)$/.test(trimmed))) {
    return { value: null, raw };
  }
  const paren = /^\((.*)\)$/.test(trimmed);
  const body = paren ? trimmed.slice(1, -1).trim() : trimmed;
  if (paren && (/^[+-]/.test(body) || body === '')) return { value: null, raw };
  const pick = (text) => {
    const many = /^-?\d{1,3}(?:\.\d{3}){2,}$/.exec(text);
    if (many) return Number(text.replace(/\./g, ''));
    const r = readRate(text);
    if (r.ok && !r.ambiguous) return r.value;
    if (r.ok && r.ambiguous && /,/.test(text)) return Math.max(...r.ambiguous);
    return null;
  };
  let picked = pick(body);
  if (picked === null) {
    const stripped = body.replace(/[^\d.,\-\u066B\u066C]/g, '').replace(/^[.,\-]+|[.,\-]+$/g, '');
    if (stripped && stripped !== body) picked = pick(stripped);
  }
  if (picked === null) return { value: null, raw };
  const signed = paren ? -picked : picked;
  const largest = largestNumberInText(toLatinDigits(body));
  if (Math.abs(signed) > largest + 1e-9) return { value: null, raw };
  return { value: signed, raw };
}
function toAmount(value) {
  if (typeof value === 'bigint') return Number(value);
  const parsed = parseAmount(value);
  return parsed.value === null ? 0 : parsed.value;
}
function isAmountUnreadable(value) {
  if (value == null) return false;
  return parseAmount(value).value === null;
}
function isCancelledReturn(ret) {
  return !!(ret && ret.cancelled === true);
}
function liveReturns(returns) {
  return (returns || []).filter((r) => !isCancelledReturn(r));
}
function restoreCostOf(item) {
  if (item && item.costUnknown === true) return { cost: 0, unknown: true };
  if (item && item.costEstimated === true) return { cost: 0, unknown: true };
  const raw = item ? item.costAtSale : undefined;
  if (raw === null || raw === undefined) return { cost: 0, unknown: true };
  if (isAmountUnreadable(raw)) return { cost: 0, unknown: true };
  const n = toAmount(raw);
  if (!(n > 0) && !isExplicitZeroCost(item, raw)) return { cost: 0, unknown: true };
  return { cost: n, unknown: false };
}
// متوسط ١٤: صفر صريح بدليله تكلفة معروفة (مرآة accounting.ts).
function isExplicitZeroCost(item, raw) {
  if (!item || item.costUnknown === true) return false;
  const value = raw !== undefined ? raw : (item.costAtSale !== undefined ? item.costAtSale : item.unitCost);
  if (value === null || value === undefined || String(value).trim() === '') return false;
  if (toAmount(value) !== 0) return false;
  return item.costKnownZero === true || item.costUnknown === false;
}
function costValueIsKnown(item, raw) {
  if (!item || item.costUnknown === true) return false;
  const value = raw !== undefined ? raw : (item.costAtSale !== undefined ? item.costAtSale : item.unitCost);
  if (value === null || value === undefined || String(value).trim() === '') return false;
  return toAmount(value) > 0 || isExplicitZeroCost(item, value);
}
function currentReceiptPartCost(receipts, part, productId) {
  const rid = String((part && part.receiptId) || '');
  if (!rid) return null;
  const receipt = (receipts || []).find((r) => String((r && r.id) || '') === rid);
  if (!receipt) return null;
  const costs = new Set();
  for (const it of (receipt.items || [])) {
    if (String((it && it.productId) || '') !== String(productId || '')) continue;
    const c = toAmount(it && it.unitCost);
    if (c > 0 && (!it || it.costUnknown !== true)) costs.add(Math.round(c * 10000) / 10000);
  }
  return costs.size === 1 ? [...costs][0] : null;
}

function reallocateProductFifo(params) {
  const pid = String(params.productId || '');
  const lineCosts = new Map();
  if (!pid) return { layers: [], lineCosts };

  // داخل: أول المدة (قبل استلامات نفس اليوم) ثم الاستلامات ثم مرتجعات العميل — بترتيب (تاريخ، نوع، مصدر)
  // PC-019 (١٥ ديسمبر): صنفين بنفس التكلفة في نفس الاستلام كانوا بياخدوا نفس مفتاح الطبقة
  // (`receipt::date::cost`) ⇒ الطبقتين بيندمجوا، الكمية الكلية بتقل، وحماية «ما نمسحش وحدات»
  // بتوقف التخصيص فيترفض الحفظ كله. `lineKey` بيفرّق السطور من غير ما يلمس `srcId`.
    const ins = [];
  const addIn = (date, order, srcId, qty, cost, unknown, lineKey, createdAt = '', sortDate, availableFrom) => {
    if (!(qty > 0)) return;
    const d = String(date || '').slice(0, 10);
    ins.push({ date: d, sortDate: String(sortDate || d).slice(0, 10), order, srcId, qty, cost, unknown, lineKey, createdAt: String(createdAt || ''), ...(availableFrom ? { availableFrom } : {}) });
  };
  for (const d of params.openingDocs || []) {
    if (!d || (d.status && d.status !== 'approved')) continue;
    const items = (Array.isArray(d.items) ? d.items : []);
    for (let li = 0; li < items.length; li++) {
      const it = items[li];
      if (String(it?.productId || '') !== pid) continue;
      const cost = toAmount(it?.unitCost);
      const openingDocDate = String(d.openingDate || d.date || '').trim();
      // R-016: مفتاح سطر فريد لكل مصدر (أول مدة/مرتجع/تسوية/يتيم) لا للاستلام فقط.
      addIn(openingDocDate, -2, String(d.id || ''), toAmount(it?.quantity), cost, !costValueIsKnown(it, cost), 'o' + li, String(d.createdAt || ''));
    }
  }
  for (const r of params.receipts || []) {
    const rItems = (r?.items || []);
    for (let li = 0; li < rItems.length; li++) {
      const it = rItems[li];
      if (String(it?.productId || '') !== pid) continue;
      const cost = toAmount(it?.unitCost);
      addIn(r.date, -1, String(r.id || ''), toAmount(it?.quantity), cost, !costValueIsKnown(it, cost), 'l' + li, String(r.createdAt || ''));
    }
  }
  // R-014/N2-04: الملغي لا يدخل إعادة التخصيص أبدًا — الفلترة داخل الدالة نفسها.
  for (const ret of liveReturns(params.returns || [])) {
    const items = (Array.isArray(ret?.items) ? ret.items : []);
    for (let li = 0; li < items.length; li++) {
      const it = items[li];
      if (String(it?.productId || '') !== pid) continue;
      // M1/M2: مرتجع بأجزاء مخصصة — الوارد هو الأجزاء اللي رجعت طبقة فعلًا بهويتها
      // وتاريخها الأصلي، وجزء العجز مالوش وارد (هو بيقلل الرصيد السالب بس). بلا ده
      // إعادة التخصيص كانت بتخلق طبقة للعجز وبتعيد تسعير البيع نفسه منها.
      const allocParts = Array.isArray(it?.returnCostParts) ? it.returnCostParts : null;
      if (allocParts) {
        allocParts.forEach((part, pi) => {
          if (!part || part.shortfall === true || !(toAmount(part.quantity) > 0)) return;
          const origDate = String(part.date || '').slice(0, 10);
          addIn(ret.date, 0,
            String(part.receiptId || '') || `ret-${String(ret.id || '')}`,
            toAmount(part.quantity),
            currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost),
            part.layerCostUnknown === true || (!((currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost)) > 0) && !isExplicitZeroCost(part, currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost))),
            `r${li}-${pi}`, String(ret.createdAt || ''),
            origDate || undefined,
            origDate ? String(ret.date || '').slice(0, 10) : undefined);
        });
        continue;
      }
      const rc = restoreCostOf(it);
      // R-058: ترتيب FIFO بتاريخ الطبقة الأصلية، والإتاحة من تاريخ المرتجع.
      const parts = Array.isArray(it?.consumedLayers) ? it.consumedLayers : [];
      const origDate = parts.map((x) => String(x?.date || '')).filter(Boolean).sort()[0] || '';
      addIn(ret.date, 0, `ret-${String(ret.id || '')}`, toAmount(it?.quantity), toAmount(rc.cost), rc.unknown === true, 'r' + li, String(ret.createdAt || ''), origDate || undefined, origDate ? String(ret.date || '').slice(0, 10) : undefined);
    }
  }
  for (const adj of (params.adjustments || [])) {
    const items = (adj?.items || []);
    for (let li = 0; li < items.length; li++) {
      const it = items[li];
      if (String(it?.productId || '') !== pid) continue;
      const qty = toAmount(it?.deltaQuantity);
      if (!(qty > 0)) continue;
      const cost = toAmount(it?.unitCost);
      const unknown = !costValueIsKnown(it, cost);
      addIn(adj.date, -0.5, `adj-${String(adj.id || '')}`, qty, cost, unknown, 'a' + li, String(adj.createdAt || ''));
    }
  }
  {
    const docKeys = new Set(ins.map((i) => i.srcId));
    for (const l of (params.layers || [])) {
      if (String(l?.productId || '') !== pid) continue;
      const rawRid = String(l?.receiptId || '').trim();
      // R-128: طبقة التسوية receiptId=opening-adj:<id> هي نفس adj-<id> — لا تُعدّ مرتين.
      const rid = rawRid.replace(/^opening:/, '').replace(/^opening-adj:/, 'adj-');
      if (rid && (docKeys.has(rid) || docKeys.has(`ret-${rid}`) || docKeys.has(rawRid))) continue;
      const cost = toAmount(l?.unitCost);
      const qty = toAmount(l?.quantity);
      if (!(qty > 0)) continue;
      addIn(String(l?.date || ''), -0.9, rawRid || String(l?.id || ''), qty, cost,
        !costValueIsKnown(l, cost), 'x' + String(l?.id || ''), String(l?.createdAt || ''), undefined,
        l?.availableFrom ? String(l.availableFrom).slice(0, 10) : undefined);
    }
  }
  // R-016: نفس اليوم بترتيب الإنشاء الحقيقي لا أبجديًا بالمعرّف.
  ins.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || a.order - b.order
    || a.createdAt.localeCompare(b.createdAt) || a.srcId.localeCompare(b.srcId) || a.lineKey.localeCompare(b.lineKey));

    const outs = [];
  for (const inv of (params.invoices || [])) {
    if (inv?.dataDamaged === true) continue;
    (inv.items || []).forEach((it, idx) => {
      if (String(it?.productId || '') !== pid) return;
      const qty = toAmount(it?.quantity);
      if (!(qty > 0)) return;
      outs.push({ date: String(inv.date || '').slice(0, 10), order: 0, srcId: String(inv.id || ''), qty, invId: String(inv.id || ''), lineIndex: idx, createdAt: String(inv.createdAt || '') });
    });
  }
  for (const rr of (params.repReturns || [])) {
    for (const it of (rr?.items || [])) {
      if (String(it?.productId || '') !== pid) continue;
      const qty = toAmount(it?.quantity);
      if (!(qty > 0)) continue;
      outs.push({ date: String(rr.date || '').slice(0, 10), order: 1, srcId: String(rr.id || ''), qty, createdAt: String(rr.createdAt || '') });
    }
  }
  for (const adj of (params.adjustments || [])) {
    for (const it of (adj?.items || [])) {
      if (String(it?.productId || '') !== pid) continue;
      const qty = toAmount(it?.deltaQuantity);
      if (!(qty < 0)) continue;
      outs.push({ date: String(adj.date || '').slice(0, 10), order: 2, srcId: `adj-${String(adj.id || '')}`, qty: Math.abs(qty), createdAt: String(adj.createdAt || '') });
    }
  }
  outs.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.srcId.localeCompare(b.srcId));

  const qty0 = ins.map(sl => sl.qty);
  // PC-063 (قرار ١٤ ديسمبر): التخصيص يحترم ترتيب التواريخ. المستند بتاريخ D ما بياخدش تكلفة
  // طبقة وصلت بعد D. الكمية بتتخصم منها (الرف يفضل مطابق) لكن الجزء ده بيتوسم «بضاعة لسه ما
  // وصلتش» وتكبفته مجهولة — فمستند في الماضي ما بيتقيّمش ببضاعة المستقبل.
  for (const out of outs) {
    let left = out.qty;
    let costSum = 0;
    let taken = 0;
    let futureQty = 0;
    let touchedUnknown = false;
    const parts = [];
    const takeFrom = (idx, future) => {
      const sl = ins[idx];
      const avail = qty0[idx];
      if (!(avail > 0.000001) || !(left > 0.000001)) return;
      const take = Math.min(avail, left);
      qty0[idx] = Math.round((avail - take) * 10000) / 10000;
      left = Math.round((left - take) * 10000) / 10000;
      taken = Math.round((taken + take) * 10000) / 10000;
      if (future) { futureQty = Math.round((futureQty + take) * 10000) / 10000; touchedUnknown = true; }
      else if (sl.unknown) touchedUnknown = true; else costSum += take * sl.cost;
      parts.push({
        layerId: `${sl.srcId}::${sl.sortDate}::${sl.cost}#${sl.lineKey}`,
        productId: pid,
        quantity: take,
        unitCost: sl.cost,
        // نفس قاعدة consumeFifoLayers: تكلفة الطبقة الحقيقية على الجزء، والجهالة على السطر.
        costUnknown: sl.unknown,
        date: sl.sortDate,
        receiptId: sl.srcId,
        ...(future ? { futureStock: true } : {})
      });
    };
    const notYet = (sl) => !!(out.date && ((sl.availableFrom && sl.availableFrom > out.date) || (sl.date && sl.date > out.date)));
    for (let i = 0; i < ins.length && left > 0.000001; i++) {
      if (!(qty0[i] > 0.000001)) continue;
      if (notYet(ins[i])) continue;
      takeFrom(i, false);
    }
    for (let i = 0; i < ins.length && left > 0.000001; i++) {
      if (!(qty0[i] > 0.000001)) continue;
      if (!notYet(ins[i])) continue;
      // M2: شريحة مرتجع متاحة من تاريخ الرجوع بس — بيع قبلها ما يستهلكهاش حتى
      // كـ«مستقبل»، وإلا وحدات العجز بتاكل الطبقة الراجعة وبيختفي الرف (رف ٢×٦٠،
      // بيع ٥، مرتجع ٥ ⇒ طبقات صفر بدل ٢×٦٠). طبقة استلام مستقبلية بس هي اللي
      // بتتخصم كميةً وتتوسم futureStock.
      const availFrom = ins[i]?.availableFrom;
      if (availFrom && out.date && availFrom > out.date) continue;
      takeFrom(i, true);
    }
    if (out.invId) {
      const avg = taken > 0 ? Math.round((costSum / taken) * 1e10) / 1e10 : 0; // XLSX33-29: متوسط مشتق — دقة تحفظ الإجمالي بالقرش، لا تقريب قرشين
      lineCosts.set(`${out.invId}#${out.lineIndex}`, {
        costAtSale: avg,
        // R-015: عجز جزئي = تكلفة غير مؤكدة للسطر كله، لا «معروفة» بمتوسط الجزء.
        costUnknown: touchedUnknown || left > 0.000001,
        stockShortfall: Math.round(left * 10000) / 10000,
        futureStockQty: futureQty,
        consumedLayers: parts
      });
    }
  }

  const layers = [];
  ins.forEach((sl, i) => {
    const q = qty0[i];
    if (!(q > 0.000001)) return;
    layers.push({
      id: `${sl.srcId || 'L'}::${sl.sortDate}::${sl.cost}#${sl.lineKey}`,
      productId: pid,
      quantity: Math.round(q * 10000) / 10000,
      unitCost: sl.cost,
      ...(sl.unknown ? { costUnknown: true } : {}),
      receiptId: sl.srcId,
      date: sl.sortDate,
      seq: i + 1,
      ...(sl.createdAt ? { createdAt: sl.createdAt } : {}),
      ...(sl.availableFrom ? { availableFrom: sl.availableFrom } : {})
    });
  });
  return { layers, lineCosts };
}

// عالي ٤/متوسط ١٤ (تحقق 1.7.67): مرآة accounting.ts — الختم رقماً
// وشرائحَ، والمجهول الصريح لا يُملأ FIFO عند الاستيراد.

const SEG_EPS = 0.000001;
const roundSegQty = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

function stampedLineSegments(item) {
  const qty = Math.max(0, toAmount(item && item.quantity));
  if (!item || !(qty > SEG_EPS)) return [];
  const segs = [];
  const parts = (Array.isArray(item.consumedLayers) ? item.consumedLayers : [])
    .filter((p) => p && toAmount(p.quantity) > SEG_EPS);
  let accounted = 0;
  for (const part of parts) {
    if (accounted >= qty - SEG_EPS) break;
    const q = Math.min(toAmount(part.quantity), qty - accounted);
    const future = part.futureStock === true;
    const known = costValueIsKnown(part, part.unitCost);
    segs.push({
      quantity: roundSegQty(q),
      unitCost: known ? toAmount(part.unitCost) : null,
      unknown: future || !known,
      estimated: known && !future && part.estimated === true,
      shortfall: false,
      future,
      part
    });
    accounted = roundSegQty(accounted + q);
  }
  let remainder = roundSegQty(qty - accounted);
  if (!(remainder > SEG_EPS)) return segs;
  const scalarPresent = item.costAtSale !== null && item.costAtSale !== undefined
    && String(item.costAtSale).trim() !== '';
  const scalarUnreadable = scalarPresent && isAmountUnreadable(item.costAtSale);
  const scalar = scalarPresent && !scalarUnreadable ? toAmount(item.costAtSale) : 0;
  const scalarValueKnown = scalarPresent && !scalarUnreadable
    && (scalar > 0 || isExplicitZeroCost(item, item.costAtSale)
      || (scalar === 0 && item.costKnownZero === true));
  const shortfallQty = Math.min(remainder, Math.max(0, toAmount(item.stockShortfall)));
  if (shortfallQty > SEG_EPS) {
    // العجز المقدَّر: وحدته باقي قيمة السطر بعد أجزائه المعروفة (متوسط
    // شامل التقدير وقت البيع) — ولا يُخترع تقدير لسطر موسوم مجهولاً.
    let estUnit = null;
    if (item.costEstimated === true && scalar > 0) {
      const knownValue = segs.filter((s) => !s.unknown)
        .reduce((sum, s) => sum + s.quantity * (s.unitCost || 0), 0);
      const residual = (qty * scalar - knownValue) / shortfallQty;
      estUnit = residual > SEG_EPS ? Math.round(residual * 1e10) / 1e10 : scalar;
    }
    segs.push({
      quantity: roundSegQty(shortfallQty), unitCost: estUnit,
      unknown: estUnit === null, estimated: estUnit !== null,
      shortfall: true, future: false
    });
    remainder = roundSegQty(remainder - shortfallQty);
  }
  if (!(remainder > SEG_EPS)) return segs;
  const futurePartsQty = segs.filter((s) => s.future).reduce((sum, s) => sum + s.quantity, 0);
  const futureQty = Math.min(remainder,
    Math.max(0, toAmount(item.consumedFutureStock) - futurePartsQty));
  if (futureQty > SEG_EPS) {
    segs.push({ quantity: roundSegQty(futureQty), unitCost: null, unknown: true, estimated: false, shortfall: false, future: true });
    remainder = roundSegQty(remainder - futureQty);
  }
  if (!(remainder > SEG_EPS)) return segs;
  const unknownPartsQty = segs.filter((s) => s.unknown).reduce((sum, s) => sum + s.quantity, 0);
  const unknownFieldQty = Math.min(remainder,
    Math.max(0, toAmount(item.unknownQty) - unknownPartsQty));
  if (unknownFieldQty > SEG_EPS) {
    segs.push({ quantity: roundSegQty(unknownFieldQty), unitCost: null, unknown: true, estimated: false, shortfall: false, future: false });
    remainder = roundSegQty(remainder - unknownFieldQty);
  }
  if (!(remainder > SEG_EPS)) return segs;
  // الباقي: بلا شرائح، الرقم المختوم يحكم (والوسم المجهول بلا كمية
  // مجهولة تفسّره يغلّب على السطر كله). مع شرائح ناقصة: مجهول، لا قيمة مخترعة.
  const flagExplained = shortfallQty > SEG_EPS || toAmount(item.unknownQty) > SEG_EPS
    || toAmount(item.consumedFutureStock) > SEG_EPS;
  if (parts.length === 0 && scalarValueKnown && (item.costUnknown !== true || flagExplained)) {
    segs.push({
      quantity: remainder, unitCost: scalar, unknown: false,
      estimated: item.costEstimated === true, shortfall: false, future: false
    });
  } else {
    segs.push({ quantity: remainder, unitCost: null, unknown: true, estimated: false, shortfall: false, future: false });
  }
  return segs;
}

function stampedSegmentToPart(item, seg, index, date = '') {
  if (seg.part) return { ...seg.part, quantity: seg.quantity };
  return {
    layerId: `stamped:${String(item?.productId || '')}:${index}`,
    productId: String(item?.productId || ''),
    quantity: seg.quantity,
    unitCost: seg.unitCost || 0,
    costUnknown: seg.unknown,
    ...(seg.unitCost === 0 && !seg.unknown ? { costKnownZero: true } : {}),
    ...(seg.estimated ? { estimated: true } : {}),
    ...(seg.future ? { futureStock: true } : {}),
    date
  };
}

function scalarFromSegments(segs, qty) {
  const covered = segs.filter((s) => !s.unknown);
  const coveredQty = covered.reduce((sum, s) => sum + s.quantity, 0);
  const value = covered.reduce((sum, s) => sum + s.quantity * (s.unitCost || 0), 0);
  const unknownQty = segs.filter((s) => s.unknown).reduce((sum, s) => sum + s.quantity, 0);
  if (unknownQty > SEG_EPS) return coveredQty > SEG_EPS ? Math.round((value / coveredQty) * 1e10) / 1e10 : 0;
  return qty > SEG_EPS ? Math.round((value / qty) * 1e10) / 1e10 : 0;
}

function lineItemFromStampedSegments(item, segs, parts) {
  const qty = Math.max(0, toAmount(item && item.quantity));
  const unknownQty = roundSegQty(segs.filter((s) => s.unknown).reduce((sum, s) => sum + s.quantity, 0));
  const estimatedQty = roundSegQty(segs.filter((s) => s.estimated).reduce((sum, s) => sum + s.quantity, 0));
  const shortfallQty = roundSegQty(segs.filter((s) => s.shortfall).reduce((sum, s) => sum + s.quantity, 0));
  const futureQty = roundSegQty(segs.filter((s) => s.future).reduce((sum, s) => sum + s.quantity, 0));
  const {
    costUnknown: _u, costEstimated: _e, unknownQty: _uq,
    stockShortfall: _sh, consumedFutureStock: _cf, costKnownZero: _kz, ...rest
  } = item;
  const scalar = scalarFromSegments(segs, qty);
  return {
    ...rest,
    costAtSale: scalar,
    ...(parts.length ? { consumedLayers: parts } : {}),
    ...(unknownQty > SEG_EPS ? { costUnknown: true, unknownQty } : {}),
    ...(estimatedQty > SEG_EPS ? { costEstimated: true } : {}),
    ...(shortfallQty > SEG_EPS ? { stockShortfall: shortfallQty } : {}),
    ...(futureQty > SEG_EPS ? { consumedFutureStock: futureQty } : {}),
    ...(unknownQty <= SEG_EPS && estimatedQty <= SEG_EPS && scalar === 0 && qty > SEG_EPS
      ? { costKnownZero: true, costUnknown: false } : {})
  };
}

/**
 * دمج نتيجة إعادة تخصيص FIFO على سطر بيع بلا كسر الختم.
 * `fillUnknown: true` داخل التطبيق (استلام رجعي/تعديل استلام): الجزء
 * غير المعروف وحده يُملأ. `false` عند الاستيراد: المجهول الصريح يبقى
 * مجهولاً كما في الملف، والغياب وحده (ملف منقّح بلا تكلفة) يُملأ.
 */
function mergeReallocatedLineCost(item, lc, opts) {
  const qty = Math.max(0, toAmount(item && item.quantity));
  const segs = stampedLineSegments(item);
  const knownSegs = segs.filter((s) => !s.unknown && !s.estimated);
  const knownQty = knownSegs.reduce((sum, s) => sum + s.quantity, 0);
  const estimatedQty = segs.filter((s) => s.estimated).reduce((sum, s) => sum + s.quantity, 0);
  const unknownQty = segs.filter((s) => s.unknown).reduce((sum, s) => sum + s.quantity, 0);
  const scalarPresent = item && item.costAtSale !== null && item.costAtSale !== undefined
    && String(item.costAtSale).trim() !== '';
  const scalarUnreadable = scalarPresent && isAmountUnreadable(item.costAtSale);
  const bareZero = scalarPresent && !scalarUnreadable && toAmount(item.costAtSale) === 0
    && !isExplicitZeroCost(item, item.costAtSale);

  // مختوم معروف بالكامل: السطر بحرفه — لا رقم ولا شرائح تُستبدل،
  // ولا شرائح جديدة تُلصق بسطر رقمه وحده هو الختم.
  if (!opts.forceChronology && qty > SEG_EPS && knownQty >= qty - SEG_EPS && unknownQty <= SEG_EPS
    && estimatedQty <= SEG_EPS && item.costUnknown !== true) {
    // A-02: قطع كمية استلام تحت المستهلك (بيع ٨ واستلام بقى ٦) — الوحدتان
    // بلا بضاعة أصلاً، فذيل العجز مجهول تقديري، والمغطى يفضل مختوماً
    // بحرفه (٦×١٠٠). تعديل التكلفة وحده لا يصنع عجزاً فلا يمس الربح.
    const lcShortfall = opts.fillUnknown ? Math.min(qty, toAmount(lc?.stockShortfall)) : 0;
    const lcFuture = opts.fillUnknown ? Math.min(qty - lcShortfall, toAmount(lc?.futureStockQty)) : 0;
    if (lcShortfall > SEG_EPS || lcFuture > SEG_EPS) {
      let coveredLeft = roundSegQty(qty - lcShortfall - lcFuture);
      const coveredSegs = [];
      for (const seg of knownSegs) {
        if (!(coveredLeft > SEG_EPS)) break;
        const take = Math.min(seg.quantity, coveredLeft);
        coveredSegs.push(take >= seg.quantity - SEG_EPS ? seg
          : { ...seg, quantity: take, part: seg.part ? { ...seg.part, quantity: take } : seg.part });
        coveredLeft = roundSegQty(coveredLeft - take);
      }
      const mergedSegs = [...coveredSegs];
      if (lcFuture > SEG_EPS) mergedSegs.push({
        quantity: lcFuture, unitCost: null, unknown: true, estimated: false, shortfall: false, future: true
      });
      if (lcShortfall > SEG_EPS) mergedSegs.push({
        quantity: lcShortfall, unitCost: null, unknown: true, estimated: true, shortfall: true, future: false
      });
      const parts = mergedSegs
        .filter((s) => s.part || !s.unknown)
        .map((s, i) => stampedSegmentToPart(item, s, i));
      return {
        item: lineItemFromStampedSegments(item, mergedSegs, parts),
        unknown: true, filled: true
      };
    }
    const out = { ...item };
    delete out.costUnknown;
    if (!scalarPresent) out.costAtSale = scalarFromSegments(segs, qty);
    if (Number(out.costAtSale) === 0) { out.costKnownZero = true; out.costUnknown = false; }
    return { item: out, unknown: false, filled: false };
  }

  const explicitUnknownEvidence = item.costUnknown === true
    || toAmount(item.unknownQty) > SEG_EPS
    || toAmount(item.stockShortfall) > SEG_EPS
    || toAmount(item.consumedFutureStock) > SEG_EPS
    || estimatedQty > SEG_EPS
    || scalarUnreadable || bareZero
    || segs.some((s) => s.unknown && s.part)
    || (knownQty > SEG_EPS && unknownQty > SEG_EPS);
  if (!opts.forceChronology && !opts.fillUnknown && explicitUnknownEvidence) {
    const out = { ...item };
    if (unknownQty > SEG_EPS || scalarUnreadable || bareZero) out.costUnknown = true;
    return {
      item: out,
      unknown: unknownQty > SEG_EPS || scalarUnreadable || bareZero,
      filled: false
    };
  }

  // جزء معروف مختوم + جزء غير معروف، والملء مسموح: المعروف بحرفه،
  // والملء من شرائح FIFO بعد تخطّي كمية المعروف (وحداته الأقدم).
  if (!opts.forceChronology && opts.fillUnknown && knownQty > SEG_EPS && knownQty < qty - SEG_EPS) {
    let skip = knownQty;
    let fillLeft = qty - knownQty;
    const fillSegs = [];
    for (const part of (Array.isArray(lc?.consumedLayers) ? lc.consumedLayers : [])) {
      if (!(fillLeft > SEG_EPS)) break;
      let q = toAmount(part && part.quantity);
      if (skip >= q - SEG_EPS) { skip = roundSegQty(skip - q); continue; }
      q = roundSegQty(q - skip); skip = 0;
      const take = Math.min(q, fillLeft);
      if (!(take > SEG_EPS)) continue;
      const future = part.futureStock === true;
      const known = costValueIsKnown(part, part.unitCost);
      fillSegs.push({
        quantity: take, unitCost: known ? toAmount(part.unitCost) : null,
        unknown: future || !known, estimated: false, shortfall: false, future,
        part: { ...part, quantity: take }
      });
      fillLeft = roundSegQty(fillLeft - take);
    }
    const mergedSegs = [...knownSegs, ...fillSegs];
    if (fillLeft > SEG_EPS) {
      const priorShortfall = segs.some((s) => s.shortfall);
      mergedSegs.push({
        quantity: fillLeft, unitCost: null, unknown: true, estimated: false,
        shortfall: priorShortfall || toAmount(lc?.stockShortfall) > SEG_EPS, future: false
      });
    }
    const parts = mergedSegs
      .filter((s) => s.part || !s.unknown)
      .map((s, i) => stampedSegmentToPart(item, s, i));
    return {
      item: lineItemFromStampedSegments(item, mergedSegs, parts),
      unknown: mergedSegs.some((s) => s.unknown),
      filled: true
    };
  }

  // لا ختم معروف: نتيجة FIFO كما هي (غياب التكلفة في ملف منقّح،
  // أو مجهول داخل التطبيق وصلت بضاعته).
  const partial = toAmount(lc?.stockShortfall) > SEG_EPS;
  const isUnknown = lc?.costUnknown === true || partial;
  const {
    stockShortfall: _sh, costEstimated: _ce, unknownQty: _uq,
    consumedFutureStock: _cf, costKnownZero: _kz, ...rest
  } = item;
  return {
    item: {
      ...rest,
      costAtSale: toAmount(lc?.costAtSale),
      ...(isUnknown ? { costUnknown: true } : { costUnknown: undefined }),
      ...(!isUnknown && toAmount(lc?.costAtSale) === 0
        ? { costKnownZero: true, costUnknown: false } : {}),
      ...(partial ? { costEstimated: true, unknownQty: lc.stockShortfall, stockShortfall: lc.stockShortfall } : {}),
      ...(toAmount(lc?.futureStockQty) > SEG_EPS
        ? { consumedFutureStock: lc.futureStockQty, costUnknown: true, unknownQty: lc.futureStockQty } : {}),
      consumedLayers: Array.isArray(lc?.consumedLayers) ? lc.consumedLayers : []
    },
    unknown: isUnknown,
    filled: true
  };
}

/**
 * تصنيف سطر بيع عند استيراد غير كامل (fillUnknown:false) بنفس فروع
 * mergeReallocatedLineCost: مختوم معروف/مجهول صريح لا يتغيران بإعادة
 * التخصيص، والغياب وحده قابل للملء FIFO. يسمح بتخطي تحميل كل فواتير
 * الصنف في الذاكرة لما لا سطر قابل للملء ولا طبقات تُبنى.
 */
function classifyImportLineCost(item) {
  const qty = Math.max(0, toAmount(item && item.quantity));
  if (!(qty > SEG_EPS)) return { kind: 'skip', unknown: false, touch: false };
  const segs = stampedLineSegments(item);
  const knownQty = segs.filter((x) => !x.unknown && !x.estimated)
    .reduce((sum, x) => sum + x.quantity, 0);
  const estimatedQty = segs.filter((x) => x.estimated).reduce((sum, x) => sum + x.quantity, 0);
  const unknownQty = segs.filter((x) => x.unknown).reduce((sum, x) => sum + x.quantity, 0);
  const scalarPresent = item && item.costAtSale !== null && item.costAtSale !== undefined
    && String(item.costAtSale).trim() !== '';
  const scalarUnreadable = scalarPresent && isAmountUnreadable(item.costAtSale);
  const bareZero = scalarPresent && !scalarUnreadable && toAmount(item.costAtSale) === 0
    && !isExplicitZeroCost(item, item.costAtSale);
  if (knownQty >= qty - SEG_EPS && unknownQty <= SEG_EPS
    && estimatedQty <= SEG_EPS && item.costUnknown !== true) {
    const touch = !scalarPresent || 'costUnknown' in item
      || (toAmount(item.costAtSale) === 0 && item.costKnownZero !== true);
    return { kind: 'stamped', unknown: false, touch };
  }
  const explicitUnknownEvidence = item.costUnknown === true
    || toAmount(item.unknownQty) > SEG_EPS
    || toAmount(item.stockShortfall) > SEG_EPS
    || toAmount(item.consumedFutureStock) > SEG_EPS
    || estimatedQty > SEG_EPS
    || scalarUnreadable || bareZero
    || segs.some((x) => x.unknown && x.part)
    || (knownQty > SEG_EPS && unknownQty > SEG_EPS);
  if (explicitUnknownEvidence) {
    const unknown = unknownQty > SEG_EPS || scalarUnreadable || bareZero;
    return { kind: 'explicit', unknown, touch: unknown && item.costUnknown !== true };
  }
  return { kind: 'fillable', unknown: false, touch: false };
}

module.exports = { reallocateProductFifo, restoreCostOf, currentReceiptPartCost, toAmount, liveReturns, mergeReallocatedLineCost, stampedLineSegments, classifyImportLineCost };
