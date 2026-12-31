/**
 * 1.7.58 — ترميم طبقات متضررة من عيب حذف مرتجع المندوب (productId مفقود/'undefined'
 * أو معرّف طبقة مكرر). لا اختراع: الصنف يُستنتج من دليل وحيد فقط (جزء مستهلك
 * بنفس layerId، أو استلام/أول مدة بنفس receiptId وربما نفس التكلفة).
 * المكرر المتطابق يُدمج، والمختلف يأخذ معرّفًا جديدًا حتميًا — الكمية والقيمة لا تضيع.
 * غير القابل للاستنتاج يبقى بلا صنف وموسومًا مجهول التكلفة ويُسمّى في التحذير.
 */
export function validLayerPid(v: any): string {
  const t = String(v === undefined || v === null ? '' : v).trim();
  return t && t !== 'undefined' && t !== 'null' ? t : '';
}
function itemsOf(row: any): any[] {
  if (!row || typeof row !== 'object') return [];
  if (Array.isArray(row.items)) return row.items;
  if (typeof row.items === 'string') { try { const p = JSON.parse(row.items); if (Array.isArray(p)) return p; } catch { /* */ } }
  return [];
}
export function repairLayerData(input: any): { data: any; report: any } {
  const data = input && typeof input === 'object' ? input : {};
  const report = { repairedLayers: 0, mergedDuplicates: 0, reidentified: 0, repairedParts: 0, unresolved: 0, warnings: [] as string[] };
  // بوابة رخيصة: بلا طبقة متضررة/مكررة وبلا جزء مرتجع مندوب ناقص، لا مسح أدلة.
  {
    const ls = Array.isArray(data.inventoryLayers) ? data.inventoryLayers : [];
    const ids = new Set(); let damaged = false;
    const gatePids = new Set((Array.isArray(data.products) ? data.products : []).map((pr: any) => (pr && pr.id)).filter(Boolean).map(String));
    for (const l of ls) {
      if (!l || typeof l !== 'object') continue;
      const pid0 = validLayerPid(l.productId); if (!pid0 || (gatePids.size && !gatePids.has(pid0))) damaged = true;
      const id = String(l.id || ''); if (id && ids.has(id)) damaged = true; ids.add(id);
    }
    if (!damaged) {
      for (const row of Array.isArray(data.representativeReturns) ? data.representativeReturns : []) {
        for (const item of itemsOf(row)) {
          for (const part of Array.isArray(item && item.consumedLayers) ? item.consumedLayers : []) {
            if (part && !validLayerPid(part.productId)) damaged = true;
          }
        }
      }
    }
    if (!damaged) return { data: input, report };
  }
  const products = Array.isArray(data.products) ? data.products : [];
  const productIds = new Set(products.map((p: any) => validLayerPid(p && p.id)).filter(Boolean));
  const knownPid = (v: any) => { const t = validLayerPid(v); return t && (productIds.size === 0 || productIds.has(t)) ? t : ''; };

  // أدلة: layerId -> أصناف، receiptId -> بنود (صنف+تكلفة)
  const byLayerId = new Map<string, Set<string>>();
  const addEvidence = (layerId: any, pid: any) => {
    const id = String(layerId || ''); const p = knownPid(pid);
    if (!id || !p) return;
    if (!byLayerId.has(id)) byLayerId.set(id, new Set());
    byLayerId.get(id)!.add(p);
  };
  const docSections = ['invoices', 'representativeReturns', 'returns'];
  for (const section of docSections) {
    for (const row of Array.isArray(data[section]) ? data[section] : []) {
      for (const item of itemsOf(row)) {
        if (!item || typeof item !== 'object') continue;
        for (const key of ['consumedLayers', 'restoredLayers', 'returnCostParts']) {
          for (const part of Array.isArray(item[key]) ? item[key] : []) {
            if (part && part.layerId) addEvidence(part.layerId, item.productId);
          }
        }
      }
    }
  }
  const byReceipt = new Map<string, any[]>();
  const addReceipt = (receiptId: any, item: any) => {
    const rid = String(receiptId || ''); const p = knownPid(item && item.productId);
    if (!rid || !p) return;
    if (!byReceipt.has(rid)) byReceipt.set(rid, []);
    byReceipt.get(rid)!.push({ productId: p, unitCost: Number(item.unitCost) });
  };
  for (const rec of Array.isArray(data.stockReceipts) ? data.stockReceipts : []) {
    for (const item of itemsOf(rec)) addReceipt(rec && rec.id, item);
  }
  for (const doc of Array.isArray(data.openingInventoryDocs) ? data.openingInventoryDocs : []) {
    for (const item of itemsOf(doc)) { addReceipt(doc && doc.id, item); addReceipt('opening:' + String(doc && doc.id), item); }
  }

  for (const l of Array.isArray(data.inventoryLayers) ? data.inventoryLayers : []) {
    if (l && l.id) addEvidence(l.id, l.productId);
  }
  const layersIn = Array.isArray(data.inventoryLayers) ? data.inventoryLayers : [];
  const layers = layersIn.map((l: any) => (l && typeof l === 'object' ? { ...l } : l));
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue;
    if (knownPid(layer.productId)) { layer.productId = validLayerPid(layer.productId); continue; }
    if (validLayerPid(layer.productId) && productIds.size && !productIds.has(validLayerPid(layer.productId))) continue;
    if (validLayerPid(layer.productId) && productIds.size && !productIds.has(validLayerPid(layer.productId))) continue;
    let inferred = '';
    const ev = byLayerId.get(String(layer.id || ''));
    if (ev && ev.size === 1) inferred = [...ev][0];
    if (!inferred) {
      const cands = byReceipt.get(String(layer.receiptId || '')) || [];
      const cost = Number(layer.unitCost);
      const sameCost = [...new Set(cands.filter((c) => Number.isFinite(cost) && Math.abs(c.unitCost - cost) < 0.000001).map((c) => c.productId))];
      const all = [...new Set(cands.map((c) => c.productId))];
      if (sameCost.length === 1) { inferred = sameCost[0]; layer.__costCorroborated = true; }
      else if (all.length === 1) inferred = all[0];
    }
    if (inferred) {
      layer.productId = inferred;
      // تكلفة مؤيدة بدليل الاستلام بنفس الرقم ليست مجهولة بعد اليوم؛
      // بلا تأييد يبقى الوسم كما هو ولا يُختلق رقم.
      if (layer.__costCorroborated) { delete layer.costUnknown; delete layer.__costCorroborated; }
      report.repairedLayers += 1;
    } else if (!validLayerPid(layer.productId) || (productIds.size && !productIds.has(validLayerPid(layer.productId)))) {
      // لا دليل وحيد: لا نسبة لصنف بالتخمين. الكمية تبقى، والقيمة مجهولة ومسمّاة.
      if (validLayerPid(layer.productId) && productIds.size && !productIds.has(validLayerPid(layer.productId))) {
        // صنف تاريخي محذوف قد يكون شرعيًا — لا نمسّه هنا؛ بوابات الاستيراد تسمّيه.
        continue;
      }
      delete layer.__costCorroborated;
      layer.productId = '';
      layer.costUnknown = true;
      report.unresolved += 1;
    }
  }

  // معرّفات مكررة: دمج المتطابق، وإعادة ترقيم المختلف حتميًا.
  const seen = new Map<string, any>(); const reidentifiedFrom: any[] = [];
  const outLayers: any[] = [];
  const usedIds = new Set(layers.map((l: any) => String(l && l.id || '')).filter(Boolean));
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object' || !String(layer.id || '')) { outLayers.push(layer); continue; }
    const id = String(layer.id);
    const key = [validLayerPid(layer.productId), Number(layer.unitCost) || 0, String(layer.receiptId || ''),
      String(layer.date || ''), String(layer.availableFrom || ''), layer.costUnknown === true ? 'u' : 'k'].join('|');
    const prior = seen.get(id);
    if (!prior) { seen.set(id, { layer, key }); outLayers.push(layer); continue; }
    if (prior.key === key && Number(prior.layer.quantity) >= 0 && Number(layer.quantity) >= 0) {
      prior.layer.quantity = Math.round(((Number(prior.layer.quantity) || 0) + (Number(layer.quantity) || 0)) * 10000) / 10000;
      report.mergedDuplicates += 1;
      continue;
    }
    let n = 2; let candidate = id + '-repair-' + n;
    while (usedIds.has(candidate)) { n += 1; candidate = id + '-repair-' + n; }
    usedIds.add(candidate);
    reidentifiedFrom.push({ from: id, to: candidate, layer });
    reidentifiedFrom.push({ from: id, to: candidate, layer });
    layer.id = candidate;
    seen.set(candidate, { layer, key });
    outLayers.push(layer);
    report.reidentified += 1;
  }

  // أجزاء مستهلكة ناقصة الهوية في المستندات: صنف السطر هو الدليل.
  const layerById = new Map(outLayers.filter((l) => l && l.id).map((l) => [String(l.id), l]));
  const fixDocs = (section: string) => (Array.isArray(data[section]) ? data[section] : []).map((row: any) => {
    if (!row || typeof row !== 'object' || !Array.isArray(row.items)) return row;
    let rowChanged = false;
    const items = row.items.map((item: any) => {
      if (!item || typeof item !== 'object') return item;
      let next = item;
      for (const key of ['consumedLayers', 'restoredLayers', 'returnCostParts']) {
        if (!Array.isArray(item[key])) continue;
        let changed = false;
        const parts = item[key].map((part: any) => {
          if (!part || typeof part !== 'object') return part;
          let partLayerId = part.layerId;
          for (const r of reidentifiedFrom) {
            if (String(partLayerId || '') === r.from && Math.abs((Number(part.unitCost) || 0) - (Number(r.layer.unitCost) || 0)) < 0.000001
              && String(part.receiptId || '') === String(r.layer.receiptId || '')) partLayerId = r.to;
          }
          const layer = partLayerId ? layerById.get(String(partLayerId)) : null;
          const patch: any = {}; if (partLayerId !== part.layerId) patch.layerId = partLayerId;
          if (!knownPid(part.productId) && knownPid(item.productId)) patch.productId = validLayerPid(item.productId);
          if (typeof part.seq !== 'number' && layer && typeof layer.seq === 'number') patch.seq = layer.seq;
          if (!part.receiptId && layer && layer.receiptId) patch.receiptId = layer.receiptId;
          if (!Object.keys(patch).length) return part;
          changed = true;
          // منخفض ٤٦ (R3): العدّاد للهوية الناقصة فعلًا (صنف/معرّف طبقة)؛
          // استكمال seq/receiptId الاختياري لجزء سليم لا يُحسب «مستهلكًا
          // اكتملت هويته» (كان ١٢ سليمًا + طبقة = تنبيه يقول ١٣).
          if (patch.productId !== undefined || patch.layerId !== undefined) report.repairedParts += 1;
          return { ...part, ...patch };
        });
        if (changed) { next = { ...next, [key]: parts }; rowChanged = true; }
      }
      return next;
    });
    return rowChanged ? { ...row, items } : row;
  });

  const out: any = { ...data, inventoryLayers: outLayers };
  for (const section of docSections) if (Array.isArray(data[section])) out[section] = fixDocs(section);

  if (report.repairedLayers || report.mergedDuplicates || report.reidentified || report.repairedParts) {
    report.warnings.push('ترميم طبقات مخزون متضررة: '
      + [report.repairedLayers ? report.repairedLayers + ' طبقة رجع لها صنفها' : '',
        report.mergedDuplicates ? report.mergedDuplicates + ' طبقة مكررة اتدمجت بنفس الكمية والقيمة' : '',
        report.reidentified ? report.reidentified + ' طبقة مكررة أخدت معرّفًا جديدًا بلا فقد كمية' : '',
        report.repairedParts ? report.repairedParts + ' جزء مستهلك اكتملت هويته' : ''].filter(Boolean).join(' · ') + '.');
  }
  if (report.unresolved) {
    report.warnings.push(report.unresolved + ' طبقة مخزون بلا صنف قابل للاستنتاج بدليل وحيد — كميتها محفوظة وقيمتها غير معروفة وموسومة، راجعها يدويًا قبل الاعتماد على تقييم المخزون.');
  }
  return { data: out, report };
}
