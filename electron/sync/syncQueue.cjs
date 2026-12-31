'use strict';
/**
 * طابور عمليات الموبايل: التحقق، حجز رقم MOB، التعارض، الـack، وقراءات الـAPI.
 * ما بيكتبش في جداول الشغل — بيحط العملية في `sync_ops` بحالة pending، والواجهة هي اللي بتطبّقها.
 */
const crypto = require('crypto');
const store = require('./syncStore.cjs');

const MAX_OPS_PER_REQUEST = 200;
const MAX_ITEMS_PER_OP = 200;

function nowIso(now) {
  return (now instanceof Date ? now : new Date(now || Date.now())).toISOString();
}

function isIsoDate(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  return Number.isFinite(Date.parse(value));
}

function timeOf(value) {
  const t = Date.parse(String(value || ''));
  return Number.isFinite(t) ? t : 0;
}

function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function text(value, max = 500) {
  return String(value == null ? '' : value).slice(0, max);
}

// ── ترقيم فواتير الموبايل ─────────────────────────────────────────────
function maxMobileSuffix(database) {
  let max = 0;
  for (const r of database.prepare("SELECT number FROM invoices WHERE number LIKE 'MOB-%'").all()) {
    const s = Number(String(r.number || '').split('-').pop());
    if (Number.isFinite(s) && s > max) max = s;
  }
  for (const r of database.prepare("SELECT invoice_number FROM sync_ops WHERE invoice_number LIKE 'MOB-%'").all()) {
    const s = Number(String(r.invoice_number || '').split('-').pop());
    if (Number.isFinite(s) && s > max) max = s;
  }
  return max;
}

/** رقم MOB ثابت بيتحجز وقت الاستلام — إعادة الإرسال ما بتغيّرش الرقم. */
function allocateMobileInvoiceNumber(database, now) {
  const d = new Date(nowIso(now));
  const y = String(d.getFullYear()).slice(-2);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const prefix = `MOB-${y}${m}${day}-`;
  const counter = Number(store.getMeta(database, 'invoice_seq_mob')) || 0;
  let seq = Math.max(counter, maxMobileSuffix(database)) + 1;
  const exists = database.prepare('SELECT 1 FROM invoices WHERE number = ?');
  let candidate = `${prefix}${String(seq).padStart(4, '0')}`;
  while (exists.get(candidate)) {
    seq++;
    candidate = `${prefix}${String(seq).padStart(4, '0')}`;
  }
  store.setMeta(database, 'invoice_seq_mob', String(seq));
  return candidate;
}

// ── التحقق ────────────────────────────────────────────────────────────
function validateItems(database, items) {
  if (!Array.isArray(items)) return { ok: false, reason: 'bad_items', message: 'الفاتورة بلا بنود مقروءة' };
  if (items.length > MAX_ITEMS_PER_OP) return { ok: false, reason: 'too_many_items', message: 'عدد البنود أكبر من الحد' };
  const productExists = database.prepare('SELECT id, name FROM products WHERE id = ?');
  const clean = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') return { ok: false, reason: 'bad_items', message: 'بند غير مقروء' };
    const productId = text(raw.productId, 128);
    const product = productExists.get(productId);
    if (!product) return { ok: false, reason: 'product_not_found', message: 'الصنف مش موجود على الكمبيوتر: ' + productId };
    const quantity = num(raw.quantity);
    if (quantity === null || quantity <= 0) return { ok: false, reason: 'bad_quantity', message: 'كمية غير صالحة للصنف ' + String(product.name) };
    const unitPrice = num(raw.unitPrice);
    if (unitPrice === null || unitPrice < 0) return { ok: false, reason: 'bad_price', message: 'سعر غير صالح للصنف ' + String(product.name) };
    clean.push({ productId, productName: text(raw.productName, 200) || String(product.name || ''), quantity, unitPrice });
  }
  return { ok: true, items: clean };
}

function validateOp(database, op) {
  if (!op || typeof op !== 'object') return { ok: false, reason: 'bad_op', message: 'عملية غير مقروءة' };
  const id = text(op.id, 128);
  if (!id || id.length < 6) return { ok: false, reason: 'bad_op_id', message: 'كل عملية لازم يكون لها id من الموبايل' };
  const seq = Number(op.seq);
  if (!Number.isInteger(seq) || seq <= 0) return { ok: false, reason: 'bad_seq', message: 'رقم العملية (seq) لازم يكون صحيحاً موجباً' };
  const kind = text(op.kind, 40);
  if (!store.OP_KINDS.includes(kind)) return { ok: false, reason: 'unknown_kind', message: 'نوع عملية غير معروف: ' + kind };
  if (op.at !== undefined && op.at !== null && op.at !== '' && !isIsoDate(op.at)) return { ok: false, reason: 'bad_at', message: 'وقت العملية غير صالح' };
  const at = isIsoDate(op.at) ? String(op.at) : nowIso();
  const docDate = (v) => {
    if (v === undefined || v === null || v === '') return { ok: true, date: null };
    if (!isIsoDate(v)) return { ok: false };
    return { ok: true, date: String(v) }; // R-070: الطابع كاملًا حتى dateOf، لا قص UTC
  };
  const payload = op.payload && typeof op.payload === 'object' ? op.payload : {};

  if (kind === 'invoice.create') {
    const customer = database.prepare('SELECT id, name FROM customers WHERE id = ?').get(text(payload.customerId, 128));
    if (!customer) return { ok: false, reason: 'customer_not_found', message: 'العميل مش موجود على الكمبيوتر' };
    const items = validateItems(database, payload.items);
    if (!items.ok) return items;
    const paid = payload.paidAmount === undefined ? null : num(payload.paidAmount);
    if (paid !== null && paid < 0) return { ok: false, reason: 'bad_paid', message: 'المبلغ المسدد لا يكون سالباً' };
    const discount = payload.discount === undefined ? 0 : num(payload.discount);
    if (discount === null || discount < 0) return { ok: false, reason: 'bad_discount', message: 'الخصم غير صالح' };
    const subtotal = items.items.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0);
    if (discount > subtotal + 0.01) return { ok: false, reason: 'discount_over_total', message: 'الخصم أكبر من إجمالي الفاتورة' };
    const derivedTotal = Math.round((subtotal - discount) * 100) / 100;
    if (paid !== null && paid > derivedTotal + 0.01) return { ok: false, reason: 'paid_over_total', message: 'المسدد أكبر من إجمالي الفاتورة' };
    if (payload.total !== undefined && payload.total !== null && Math.abs((num(payload.total) ?? NaN) - derivedTotal) > 0.01) return { ok: false, reason: 'total_mismatch', message: 'إجمالي الهاتف لا يطابق بنوده — معلقة للمراجعة' };
    const dd = docDate(payload.date); if (!dd.ok) return { ok: false, reason: 'bad_date', message: 'تاريخ الفاتورة غير صالح' };
    return {
      ok: true,
      payload: {
        customerId: String(customer.id), customerName: String(customer.name || ''),
        items: items.items, discount, paidAmount: paid,
        notes: text(payload.notes, 1000), date: dd.date
      }
    };
  }

  if (kind === 'return.create') {
    const customer = database.prepare('SELECT id, name FROM customers WHERE id = ?').get(text(payload.customerId, 128));
    if (!customer) return { ok: false, reason: 'customer_not_found', message: 'العميل مش موجود على الكمبيوتر' };
    const items = validateItems(database, payload.items);
    if (!items.ok) return items;
    const refund = payload.refundAmount === undefined ? 0 : num(payload.refundAmount);
    if (refund === null || refund < 0) return { ok: false, reason: 'bad_refund', message: 'المبلغ المسترد غير صالح' };
    const retTotal = Math.round(items.items.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0) * 100) / 100;
    if (refund > retTotal + 0.01) return { ok: false, reason: 'refund_over_total', message: 'المسترد أكبر من إجمالي المرتجع' };
    if (payload.total !== undefined && payload.total !== null && Math.abs((num(payload.total) ?? NaN) - retTotal) > 0.01) return { ok: false, reason: 'total_mismatch', message: 'إجمالي مرتجع الهاتف لا يطابق بنوده — معلقة للمراجعة' };
    const dd = docDate(payload.date); if (!dd.ok) return { ok: false, reason: 'bad_date', message: 'تاريخ المرتجع غير صالح' };
    return {
      ok: true,
      payload: {
        customerId: String(customer.id), customerName: String(customer.name || ''),
        invoiceId: text(payload.invoiceId, 128), items: items.items, refundAmount: refund,
        notes: text(payload.notes, 1000), date: dd.date
      }
    };
  }

  if (kind === 'collection.create') {
    const customer = database.prepare('SELECT id, name FROM customers WHERE id = ?').get(text(payload.customerId, 128));
    if (!customer) return { ok: false, reason: 'customer_not_found', message: 'العميل مش موجود على الكمبيوتر' };
    const amount = num(payload.amount);
    if (amount === null || amount <= 0) return { ok: false, reason: 'bad_amount', message: 'مبلغ التحصيل لازم يكون أكبر من صفر' };
    const invoiceId = text(payload.invoiceId, 128);
    if (invoiceId) {
      const inv = database.prepare('SELECT id, customer_id, total FROM invoices WHERE id = ?').get(invoiceId);
      if (!inv) return { ok: false, reason: 'invoice_not_found', message: 'فاتورة التحصيل مش موجودة على الكمبيوتر' };
      if (String(inv.customer_id) !== String(customer.id)) return { ok: false, reason: 'invoice_customer_mismatch', message: 'فاتورة التحصيل لعميل آخر' };
      if (typeof inv.total === 'number' && amount > inv.total + 0.01) return { ok: false, reason: 'amount_over_invoice', message: 'التحصيل أكبر من إجمالي فاتورته' };
    }
    const dd = docDate(payload.date); if (!dd.ok) return { ok: false, reason: 'bad_date', message: 'تاريخ التحصيل غير صالح' };
    return {
      ok: true,
      payload: {
        customerId: String(customer.id), customerName: String(customer.name || ''), amount, invoiceId,
        notes: text(payload.notes, 1000), date: dd.date
      }
    };
  }

  if (kind === 'product.update' || kind === 'customer.update') {
    const entity = kind === 'product.update' ? 'product' : 'customer';
    const table = entity === 'product' ? 'products' : 'customers';
    const idField = entity === 'product' ? 'productId' : 'customerId';
    const row = database.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(text(payload[idField], 128));
    if (!row) return { ok: false, reason: entity + '_not_found', message: 'الصف مش موجود على الكمبيوتر' };
    const incoming = payload.fields && typeof payload.fields === 'object' ? payload.fields : {};
    const fields = {};
    // ملاحظة قبل التسليم (٣٠ ديسمبر): الموبايل بيبعت صف الصنف كله أحياناً،
    // فبييجي currentStock مختلف (رصيده هو) مع حقل مشروع (سعر بيع). رفض
    // العملية كلها كان بيعلّقها في الطابور للأبد والسعر ما يوصلش. حقول
    // الصدى المحمية (رصيد/معرّف/تواريخ) تُنزع ولا تُكتب أبداً، والمشروع
    // يتطبق. الحقل المحمي **وحده** يفضل مرفوضاً بالاسم — مفيش تعديل أصلاً.
    const echoFields = entity === 'product'
      ? ['currentStock', 'id', 'createdAt', 'updatedAt']
      : ['id', 'createdAt', 'updatedAt'];
    const hasAllowed = Object.keys(incoming).some((k) => store.UPDATE_FIELDS[entity].includes(k));
    // متوسط ٢٩ (و): نزع currentStock لم يعد صامتًا. رصيد الهاتف المختلف
    // عن رصيد الكمبيوتر يُسجَّل تعارضًا مسمّى (الصنف والرقمان، الكمبيوتر
    // يكسب) يظهر في صفحة المزامنة للمراجعة، والحقل المشروع يمرّ كما هو.
    // الرصيد المطابق صدى سليم لا تعارض.
    const stockEcho = entity === 'product' && hasAllowed
      && incoming.currentStock !== undefined && incoming.currentStock !== null
      && num(incoming.currentStock) !== null
      && Math.abs(num(incoming.currentStock) - (Number(row.current_stock) || 0)) > 0.0001
      ? { localValue: String(Number(row.current_stock) || 0), remoteValue: String(num(incoming.currentStock)) }
      : null;
    for (const [key, value] of Object.entries(incoming)) {
      if (!store.UPDATE_FIELDS[entity].includes(key)) {
        if (hasAllowed && echoFields.includes(key)) continue;
        return { ok: false, reason: 'field_not_allowed', message: 'حقل غير مسموح في التعديل: ' + key };
      }
      if (['salePrice', 'purchasePrice', 'minStock'].includes(key)) {
        const n = num(value);
        if (n === null || n < 0) return { ok: false, reason: 'bad_field', message: 'قيمة غير صالحة للحقل ' + key };
        fields[key] = n;
      } else {
        fields[key] = text(value, 500);
      }
    }
    if (Object.keys(fields).length === 0) return { ok: false, reason: 'empty_update', message: 'التعديل بلا حقول' };
    return {
      ok: true,
      entity,
      row,
      ...(stockEcho ? { stockEcho } : {}),
      payload: { [idField]: String(row.id), fields, baseUpdatedAt: isIsoDate(payload.baseUpdatedAt) ? String(payload.baseUpdatedAt) : null }
    };
  }

  return { ok: false, reason: 'unknown_kind', message: 'نوع عملية غير معروف' };
}

// ── التعارض ───────────────────────────────────────────────────────────
const COLUMN_OF = {
  product: { name: 'name', unit: 'unit', salePrice: 'sale_price', purchasePrice: 'purchase_price', minStock: 'min_stock', notes: 'notes' },
  customer: { name: 'name', phone: 'phone', address: 'address', region: 'region', notes: 'notes' }
};

function sameValue(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined || b === '';
  if (b === null || b === undefined) return a === '';
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '') {
    return Math.abs(na - nb) < 1e-9;
  }
  return String(a) === String(b);
}

/**
 * الأحدث بالوقت يكسب، وكل حقل اتعدّل من الجهتين بيتسجّل — مفيش اختيار صامت.
 * بيرجّع الحقول اللي هتتطبّق فعلاً (بعد الحسم) وقايمة التعارضات.
 */
function resolveUpdates(database, validated, device, opAt, now) {
  const { entity, row, payload } = validated;
  const cols = COLUMN_OF[entity];
  const storedUpdatedAt = String(row.updated_at || '');
  const base = payload.baseUpdatedAt ? timeOf(payload.baseUpdatedAt) : 0;
  const storedTime = timeOf(storedUpdatedAt);
  const remoteTime = timeOf(opAt);
  const conflicts = [];
  const applied = {};
  for (const [field, value] of Object.entries(payload.fields)) {
    const storedValue = row[cols[field]];
    // PC-035 (قرار ١٤ ديسمبر): غياب `baseUpdatedAt` مش دليل إن مفيش تعديل محلي. كان الصفر بيقفل
    // كشف التعارض خالص، فعملية قديمة بلا أساس بتدهس تعديل أحدث بصمت (مقاس: صف اتعدّل ١٢:٠٠
    // وعملية ١٠:٠٠ غيّرت نفس الحقل ⇒ الحقل اتطبّق والتعارضات صفر). القاعدة: أي صف مخزَّن عنده
    // وقت تحديث، والحقل مختلف ⇒ **تعارض مسجَّل**، سواء جه الأساس أو غاب.
    const changedSinceBase = base > 0 ? storedTime > base : storedTime > 0;
    if (changedSinceBase && !sameValue(storedValue, value)) {
      // PC-035 (تصحيح ١٤ ديسمبر): بلا `baseUpdatedAt` **مفيش «الأحدث بالساعة يكسب»**. كان
      // `remoteTime >= storedTime` بيطبّق صامت لما ساعة الموبايل مقدّمة — يعني أي جهاز ساعته
      // غلط بيكسب. القاعدة: بلا أساس ⇒ الحقل **ما بيتغيّرش** والتعارض يتسجّل للمحل يقرر.
      const remoteWins = base > 0 && remoteTime <= Date.now() + 5 * 60 * 1000 ? remoteTime >= storedTime : false; // R-030: ساعة مستقبلية لا تكسب
      conflicts.push({
        id: 'conf-' + crypto.randomUUID(),
        entity, entityId: String(row.id), field,
        localValue: storedValue === null || storedValue === undefined ? '' : String(storedValue),
        remoteValue: String(value),
        localAt: storedUpdatedAt, remoteAt: opAt,
        winner: remoteWins ? 'remote' : 'local',
        deviceId: device.id, deviceLabel: device.label
      });
      if (remoteWins) applied[field] = value;
      // لو المحلي كسب: الحقل ما بيتغيّرش، والقيمة القديمة تفضل — والقرار مسجَّل للمراجعة.
    } else {
      applied[field] = value;
    }
  }
  return { applied, conflicts, storedUpdatedAt };
}

// ── الاستلام (enqueue) ────────────────────────────────────────────────
/**
 * PC-079ب: المرفوضات المخزّنة للجهاز — مسار `GET /v1/ack` بيمر من هنا بلا قائمة، فالقاعدة
 * هي المصدر. القائمة اللي جاية من `enqueueOps` بتتضاف عليها (نفس العملية في نفس الطلب).
 */
function storedRejections(database, deviceId) {
  const rows = database.prepare(
    'SELECT device_seq, op_id, reason FROM sync_op_rejections WHERE device_id = ? ORDER BY device_seq'
  ).all(String(deviceId));
  return rows.map((r) => ({ seq: Number(r.device_seq), id: String(r.op_id || ''), reason: String(r.reason || '') }));
}

function ackFor(database, deviceId, rejectedSeqs) {
  const device = database.prepare('SELECT last_seq, applied_seq FROM sync_devices WHERE id = ?').get(String(deviceId));
  // العملية اللي فشلت تطبيقها (pending أو failed) لسه ما اتطبقتش: الإقرار ما بيعدّيهاش.
  const pending = database.prepare("SELECT MIN(device_seq) AS minSeq FROM sync_ops WHERE device_id = ? AND status IN ('pending', 'failed')").get(String(deviceId));
  const maxSeq = Number(device && device.last_seq) || 0;
  const minPending = pending && pending.minSeq != null ? Number(pending.minSeq) : null;
  let appliedSeq = minPending === null ? maxSeq : Math.max(0, minPending - 1);
  // PC-079 (قرار ١٤ ديسمبر، القياس الواقعي): `appliedSeq` معناه «كل اللي لحد الرقم ده اتطبّق».
  // كان بيتقدّم فوق عملية **مرفوضة** (seq=1 مرفوضة + seq=2 مقبولة ⇒ appliedSeq=1)، فالموبايل
  // يمسح المرفوضة كأنها اتنفذت. القاعدة: الرقم يقف **قبل** أول seq مرفوض.
  const stored = storedRejections(database, deviceId);
  const passed = (Array.isArray(rejectedSeqs) ? rejectedSeqs : [])
    .map((r) => ({ seq: Number(r && r.seq), id: String((r && r.id) || ''), reason: String((r && r.reason) || '') }));
  const merged = [...stored];
  for (const p of passed) if (p.seq > 0 && !merged.some((x) => x.seq === p.seq)) merged.push(p);
  const rejected = merged.map((r) => Number(r.seq)).filter((n) => Number.isFinite(n) && n > 0);
  if (rejected.length > 0) {
    const minRejected = Math.min(...rejected);
    appliedSeq = Math.min(appliedSeq, Math.max(0, minRejected - 1));
  }
  const terminalSeq = minPending === null ? maxSeq : Math.max(0, minPending - 1);
  return { receivedSeq: maxSeq, appliedSeq, terminalSeq, rejectedSeqs: merged.sort((a, b) => a.seq - b.seq) };
}

function enqueueOps(database, device, ops, now) {
  const stamp = nowIso(now);
  const result = { receivedSeq: 0, appliedSeq: 0, accepted: [], duplicates: [], rejected: [], conflicts: [] };
  if (!Array.isArray(ops)) {
    return { ...result, rejected: [{ id: '', reason: 'bad_body', message: 'العمليات لازم تكون قائمة' }], ...ackFor(database, device.id) };
  }
  if (ops.length > MAX_OPS_PER_REQUEST) {
    return { ...result, rejected: [{ id: '', reason: 'too_many_ops', message: 'عدد العمليات في الطلب أكبر من الحد' }], ...ackFor(database, device.id) };
  }
  const existingOp = database.prepare('SELECT * FROM sync_ops WHERE op_id = ?');
  const seqOwner = database.prepare('SELECT op_id FROM sync_ops WHERE device_id = ? AND device_seq = ?');
  const insert = database.prepare(`INSERT INTO sync_ops
    (op_id, recv_seq, device_id, device_seq, kind, at, payload_json, payload_hash, invoice_number, status, received_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`);
  const insertConflict = database.prepare(`INSERT INTO sync_conflicts
    (id, entity, entity_id, field, local_value, remote_value, local_at, remote_at, winner, device_id, device_label, detected_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const nextRecv = () => Number(database.prepare('SELECT COALESCE(MAX(recv_seq),0) AS n FROM sync_ops').get().n) + 1;

  const tx = database.transaction(() => {
    for (const raw of ops) {
      const validated = validateOp(database, raw);
      if (!validated.ok) {
        result.rejected.push({ id: text(raw && raw.id, 128), seq: Number(raw && raw.seq) || null, reason: validated.reason, message: validated.message });
        continue;
      }
      const opId = text(raw.id, 128);
      const kindValue = text(raw.kind, 40);
      const payloadJson = JSON.stringify(validated.payload);
      const payloadHash = store.sha256(kindValue + '|' + payloadJson);
      const prior = existingOp.get(opId);
      if (prior) {
        if (String(prior.payload_hash) === payloadHash) result.duplicates.push(opId);
        else result.rejected.push({ id: opId, seq: Number(raw.seq) || null, reason: 'id_conflict', message: 'نفس الـid بمحتوى مختلف — ارفضه وراجع الموبايل' });
        continue;
      }
      const seq = Number(raw.seq);
      const owner = seqOwner.get(String(device.id), seq);
      if (owner && String(owner.op_id) !== opId) {
        result.rejected.push({ id: opId, seq, reason: 'seq_taken', message: 'رقم التسلسل ' + seq + ' مستخدم لعملية تانية' });
        continue;
      }
      let finalPayload = validated.payload;
      let invoiceNumber = null;
      if (kindValue === 'invoice.create') invoiceNumber = allocateMobileInvoiceNumber(database, stamp);
      if (kindValue === 'product.update' || kindValue === 'customer.update') {
        const resolved = resolveUpdates(database, validated, device, String(raw.at || stamp), stamp);
        // PC-079 (قرار ١٤ ديسمبر): نفس التعارض كان بيتسجل **كل مرة** الموبايل يعيد المحاولة
        // (٣ محاولات ⇒ ٣ سطور لنفس الحقل). القاعدة: تعارض واحد لكل (مستند، حقل، القيمتين).
        const conflictExists = database.prepare(
          'SELECT id FROM sync_conflicts WHERE entity = ? AND entity_id = ? AND field = ? AND local_value = ? AND remote_value = ? AND winner = ? LIMIT 1'
        );
        const allConflicts = [...resolved.conflicts];
        if (validated.stockEcho) {
          allConflicts.push({
            id: 'conf-' + crypto.randomUUID(), entity: 'product', entityId: String(validated.row.id),
            field: 'currentStock', localValue: validated.stockEcho.localValue,
            remoteValue: validated.stockEcho.remoteValue,
            localAt: String(validated.row.updated_at || ''), remoteAt: String(raw.at || stamp),
            winner: 'local', deviceId: device.id, deviceLabel: device.label
          });
        }
        for (const c of allConflicts) {
          const already = conflictExists.get(c.entity, c.entityId, c.field, c.localValue, c.remoteValue, c.winner);
          if (already) continue;
          insertConflict.run(c.id, c.entity, c.entityId, c.field, c.localValue, c.remoteValue, c.localAt, c.remoteAt, c.winner, c.deviceId, c.deviceLabel, stamp);
          result.conflicts.push({ entity: c.entity, entityId: c.entityId, field: c.field, winner: c.winner });
        }
        finalPayload = { ...validated.payload, fields: resolved.applied, resolvedBy: 'sync' };
        if (Object.keys(resolved.applied).length === 0) {
          result.rejected.push({ id: opId, seq, reason: 'local_newer', message: 'الكمبيوتر أحدث — القيم المحلية اتسابت والتعارض مسجّل للمراجعة' });
          continue;
        }
      }
      insert.run(opId, nextRecv(), String(device.id), seq, kindValue, String(raw.at || stamp),
        JSON.stringify(finalPayload), payloadHash, invoiceNumber, stamp);
      // العملية اتقبلت على نفس رقم التسلسل ⇒ الرفض القديم بتاعه بيتشال، وإلا appliedSeq يفضل مقفول.
      store.clearRejection(database, String(device.id), seq);
      result.accepted.push({ id: opId, kind: kindValue, invoiceNumber });
    }
    // PC-079ب: كل رفض له رقم تسلسل بيتخزن — من أي فرع (تحقق · id_conflict · seq_taken · local_newer).
    // قبل كده كان بيتخزن من فرع التحقق بس، فرفض الحسم (local_newer) كان بيتنسي و/v1/ack بيعدّي فوقه.
    for (const rej of result.rejected) {
      const sq = Number(rej && rej.seq);
      if (Number.isFinite(sq) && sq > 0) {
        store.rememberRejection(database, String(device.id), sq, String(rej.id || ''), String(rej.reason || ''), String(rej.message || ''), stamp);
      }
    }
    const maxSeq = result.accepted.length || result.duplicates.length
      ? Number(database.prepare('SELECT MAX(device_seq) AS n FROM sync_ops WHERE device_id = ?').get(String(device.id)).n) || 0
      : Number(database.prepare('SELECT COALESCE(last_seq,0) AS n FROM sync_devices WHERE id = ?').get(String(device.id)).n) || 0;
    database.prepare('UPDATE sync_devices SET last_seq = ? WHERE id = ?').run(Math.max(maxSeq, Number(device.lastSeq) || 0), String(device.id));
  });
  tx();
  // PC-079: الإقرار لازم يقول **بالاسم** العمليات اللي اترفضت، و`appliedSeq` يقف قبلها.
  const rejectedSeqs = result.rejected
    .filter((r) => r && Number.isFinite(Number(r.seq)) && Number(r.seq) > 0)
    .map((r) => ({ seq: Number(r.seq), id: String(r.id || ''), reason: String(r.reason || '') }));
  const ack = ackFor(database, device.id, rejectedSeqs);
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { ...result, ...ack, rejectedSeqs };
}

// ── التطبيق (من الواجهة) ──────────────────────────────────────────────
function pendingOps(database, limit = 100) {
  return database.prepare(`SELECT op_id, recv_seq, device_id, device_seq, kind, at, payload_json, invoice_number
    FROM sync_ops WHERE status = 'pending' ORDER BY recv_seq LIMIT ?`).all(Number(limit) || 100).map((r) => ({
    opId: String(r.op_id), recvSeq: Number(r.recv_seq), deviceId: String(r.device_id),
    deviceSeq: Number(r.device_seq), kind: String(r.kind), at: String(r.at),
    invoiceNumber: r.invoice_number || null,
    payload: (() => { try { return JSON.parse(r.payload_json); } catch { return null; } })()
  }));
}

/** أقصى عدد محاولات لتطبيق عملية واحدة قبل ما تتحوّل `failed` (قرار المسار، ١١ ديسمبر). */
const SYNC_MAX_ATTEMPTS = 5;

/** «أعد المحاولة»: يرجّع العملية pending ويصفّر عدّاد المحاولات — بلا فقدان السبب في السجل. */
function retryFailed(database, ids) {
  const list = Array.isArray(ids) ? ids.map(String) : [];
  const stmt = database.prepare("UPDATE sync_ops SET status = 'pending', attempts = 0 WHERE op_id = ? AND status = 'failed'");
  let n = 0;
  const tx = database.transaction(() => { for (const id of list) n += Number(stmt.run(id).changes) || 0; });
  tx();
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { retried: n };
}

/** العمليات اللي وقفت بعد SYNC_MAX_ATTEMPTS — بتتعرض للمحل باسمها وسببها. */
function failedOps(database, limit = 100) {
  return database.prepare("SELECT * FROM sync_ops WHERE status = 'failed' ORDER BY recv_seq ASC LIMIT ?").all(limit)
    .map((r) => ({
      opId: String(r.op_id), kind: String(r.kind), at: String(r.at), attempts: Number(r.attempts) || 0,
      reason: r.reason ? String(r.reason) : '', invoiceNumber: r.invoice_number ? String(r.invoice_number) : '',
      deviceId: String(r.device_id), recvSeq: Number(r.recv_seq)
    }));
}

function markApplied(database, ids, now, failure) {
  const stamp = nowIso(now);
  const setApplied = database.prepare("UPDATE sync_ops SET status = 'applied', applied_at = ?, reason = NULL WHERE op_id = ? AND status = 'pending'");
  // فشل التطبيق مش «رفض»: العملية تفضل pending عشان الموبايل ما ياخدش إقرار إنها اتطبقت
  // (appliedSeq بيتحسب من أصغر seq لسه pending)، والمحل يشوف السبب. الرفض النهائي قرار تاني
  // بيحتاج عدّاد محاولات وسياسة — مش هنا.
  // سياسة الرفض النهائي (قرار المسار، ١١ ديسمبر — موافَق عليه): ٥ محاولات، إعادة كل ١٥ ثانية
  // (~٧٥ ثانية)؛ بعدها العملية `failed` **بسبب مسمّى** وتفضل في الطابور معروضة للمحل،
  // وزر «أعد المحاولة» يرجّعها `pending` ويصفّر العدّاد. رقم مكتوب مش عشوائي: ٥ محاولات
  // بتغطي إغلاق ملف أو امتلاء مؤقت، وأي فشل مستمر سببه حقيقي ولازم يبان للمحل.
  const setPendingError = database.prepare("UPDATE sync_ops SET reason = ?, attempts = attempts + 1 WHERE op_id = ? AND status = 'pending'");
  const setFailed = database.prepare(
    "UPDATE sync_ops SET status = 'failed', reason = ? WHERE op_id = ? AND status = 'pending' AND attempts >= ?"
  );
  const list = Array.isArray(ids) ? ids.map(String) : [];
  const tx = database.transaction(() => {
    for (const id of list) {
      if (failure) {
        setPendingError.run(String(failure), id);
        setFailed.run(`${SYNC_MAX_ATTEMPTS} محاولات فشلت — راجع المساحة والصلاحيات ثم «أعد المحاولة».`, id, SYNC_MAX_ATTEMPTS);
      } else {
        setApplied.run(stamp, id);
        try { database.prepare('INSERT OR IGNORE INTO sync_applied_ops (op_id, applied_at) VALUES (?, ?)').run(id, stamp); } catch { /* جدول قديم */ }
      }
    }
  });
  tx();
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { marked: list.length };
}

// ── التعارضات للمراجعة ────────────────────────────────────────────────
function listConflicts(database, onlyOpen = true) {
  const sql = `SELECT * FROM sync_conflicts ${onlyOpen ? 'WHERE reviewed_at IS NULL' : ''} ORDER BY detected_at DESC LIMIT 500`;
  return database.prepare(sql).all().map((r) => ({
    id: String(r.id), entity: String(r.entity), entityId: String(r.entity_id), field: String(r.field),
    localValue: r.local_value, remoteValue: r.remote_value, localAt: r.local_at, remoteAt: r.remote_at,
    winner: String(r.winner), deviceLabel: String(r.device_label || ''), detectedAt: String(r.detected_at),
    reviewedAt: r.reviewed_at || null,
    message: String(r.field) === 'currentStock'
      ? (() => {
          let name = String(r.entity_id);
          try {
            const pr = database.prepare('SELECT name FROM products WHERE id = ?').get(String(r.entity_id));
            if (pr && pr.name) name = String(pr.name);
          } catch { /* الاسم لا يمنع العرض */ }
          return 'رصيد «' + name + '» من الهاتف (' + r.remote_value + ') مختلف عن الكمبيوتر (' + r.local_value + ') — لم يُطبَّق رصيد الهاتف، راجع المخزون';
        })()
      : 'الحقل ده اتعدّل من جهازين — راجع'
  }));
}

function reviewConflict(database, id, note, now) {
  const info = database.prepare('UPDATE sync_conflicts SET reviewed_at = ?, reviewed_by = ? WHERE id = ? AND reviewed_at IS NULL')
    .run(nowIso(now), String(note || 'المحل'), String(id));
  // ١٥ ديسمبر: كتابة مباشرة في قاعدة المحل ⇒ الختم لازم يتجدد، وإلا أول حفظ بعدها
  // يترفض «البيانات اتغيّرت من برّه» وتفضل العملية في الطابور (فاتورة الموبايل ما توصلش).
  try { require('../db.cjs').resignDbSeal(database); } catch { /* الختم مش سبب فشل العملية */ }
  return { reviewed: Number(info && info.changes) > 0 };
}

// ── قراءات الـAPI ─────────────────────────────────────────────────────
function catalog(database, since) {
  const rows = since
    ? database.prepare('SELECT * FROM products WHERE updated_at > ? ORDER BY name').all(String(since))
    : database.prepare('SELECT * FROM products ORDER BY name').all();
  return rows.map((r) => ({
    id: String(r.id), name: String(r.name || ''), unit: String(r.unit || ''), company: String(r.company || ''),
    salePrice: store.readNumber(r.sale_price), currentStock: store.readNumber(r.current_stock),
    stockFromLedger: store.stockFor(database, r.id), minStock: store.readNumber(r.min_stock),
    updatedAt: String(r.updated_at || '')
  }));
}

function customers(database, since) {
  const rows = since
    ? database.prepare('SELECT * FROM customers WHERE updated_at > ? ORDER BY name').all(String(since))
    : database.prepare('SELECT * FROM customers ORDER BY name').all();
  return rows.map((r) => ({
    id: String(r.id), name: String(r.name || ''), phone: String(r.phone || ''),
    region: String(r.region || ''), updatedAt: String(r.updated_at || '')
  }));
}

/**
 * رصيد العميل بنفس معادلة البرنامج (accounting.getCustomerBalance):
 * افتتاحي + فواتير − تحصيلات − تسويات عملاء − مرتجعات + مسترد.
 * المبلغ غير المقروء (نص في عمود رقمي) ما بيتحوّلش لصفر — بيتعدّ ويُسمّى في `unknownRows`.
 */
function balances(database) {
  const money = (col) => `CASE WHEN typeof(${col}) IN ('integer','real') THEN ${col} ELSE 0 END`;
  const bad = (col) => `CASE WHEN typeof(${col}) IN ('integer','real') THEN 0 ELSE 1 END`;
  const rows = database.prepare(`
    SELECT c.id, c.name,
      ${money('c.opening_balance')} AS opening,
      ${bad('c.opening_balance')} AS openingBad,
      (SELECT COALESCE(SUM(${money('i.total')}),0) FROM invoices i WHERE i.customer_id = c.id) AS inv,
      (SELECT COALESCE(SUM(${bad('i.total')}),0) FROM invoices i WHERE i.customer_id = c.id) AS invBad,
      (SELECT COALESCE(SUM(${money('col.amount')}),0) FROM collections col WHERE col.customer_id = c.id) AS col,
      (SELECT COALESCE(SUM(${bad('col.amount')}),0) FROM collections col WHERE col.customer_id = c.id) AS colBad,
      (SELECT COALESCE(SUM(${money('st.amount')}),0) FROM customer_settlements st WHERE st.customer_id = c.id) AS sett,
      (SELECT COALESCE(SUM(${bad('st.amount')}),0) FROM customer_settlements st WHERE st.customer_id = c.id) AS settBad,
      (SELECT COALESCE(SUM(${money('r.total')}),0) FROM returns r WHERE r.customer_id = c.id AND COALESCE(r.cancelled,0) = 0) AS ret,
      (SELECT COALESCE(SUM(${money('r.refund_amount')}),0) FROM returns r WHERE r.customer_id = c.id AND COALESCE(r.cancelled,0) = 0) AS refund,
      (SELECT COALESCE(SUM(${bad('r.total')}),0) FROM returns r WHERE r.customer_id = c.id AND COALESCE(r.cancelled,0) = 0) AS retBad,
      (SELECT COALESCE(SUM(${bad('r.refund_amount')}),0) FROM returns r WHERE r.customer_id = c.id AND COALESCE(r.cancelled,0) = 0) AS refundBad,
      (SELECT COALESCE(SUM(CASE WHEN r.cash_not_returned IS NOT NULL AND typeof(r.cash_not_returned) NOT IN ('integer','real') THEN 1 ELSE 0 END),0) FROM returns r WHERE r.customer_id = c.id) AS keptBad,
      (SELECT COALESCE(SUM(CASE WHEN typeof(r.cash_not_returned) IN ('integer','real') AND r.cash_not_returned > 0
        -- M3: وسم مطابق للعمود = كاش محتجز موثق بسقف المسترد الأصلي، يُحسب كاملًا
        -- زي قارئ البرنامج؛ بلا وسم يفضل السقف ضد التزوير.
        THEN CASE WHEN r.notes LIKE '%[كاش لم يُرَد: ' || printf('%.2f', r.cash_not_returned) || ']%'
          THEN r.cash_not_returned
          ELSE MIN(r.cash_not_returned,
          CASE WHEN typeof(r.total) IN ('integer','real') AND r.total > 0
            THEN CASE WHEN COALESCE(r.cancelled,0) = 1 THEN r.total
              ELSE MAX(r.total - CASE WHEN typeof(r.refund_amount) IN ('integer','real') THEN MAX(r.refund_amount,0) ELSE 0 END, 0) END
            WHEN typeof(r.refund_amount) IN ('integer','real') THEN MAX(r.refund_amount,0)
            ELSE 0 END) END
        ELSE 0 END),0) FROM returns r WHERE r.customer_id = c.id) AS kept
    FROM customers c ORDER BY c.name`).all();
  return rows.map((r) => {
    // PC-034 (قرار ١٤ ديسمبر): رصيد الهاتف كان بيحسب المرتجع **الملغي** (مقاس: ٧٠٠ على البرنامج
    // و٥٠٠ على الهاتف — ١٥٠ مرتجع ملغي + ٥٠ كاش اتدفع ولم يُرَد) وبيتجاهل الكاش المحتجز.
    // المعادلة بقت حرفياً زي `getCustomerBalance`: المرتجعات السارية بس، والكاش المحتجز يتضاف.
    const balance = Math.round((Number(r.opening) + Number(r.inv) - Number(r.col) - Number(r.sett || 0) - Number(r.ret) + Number(r.refund) + Number(r.kept)) * 100) / 100;
    return {
      customerId: String(r.id), name: String(r.name || ''), balance,
      unknownRows: Number(r.invBad) + Number(r.colBad) + Number(r.settBad || 0) + Number(r.retBad) + Number(r.openingBad || 0) + Number(r.refundBad || 0) + Number(r.keptBad || 0)
    };
  });
}

function stockView(database, productId, limit = 50) {
  const where = productId ? 'WHERE product_id = ?' : '';
  const params = productId ? [String(productId)] : [];
  const rows = database.prepare(`SELECT * FROM stock_ledger ${where} ORDER BY at DESC, rowid DESC LIMIT ?`).all(...params, Number(limit) || 50);
  const product = productId ? database.prepare('SELECT id, name, current_stock FROM products WHERE id = ?').get(String(productId)) : null;
  return {
    productId: productId ? String(productId) : null,
    stored: product ? store.readNumber(product.current_stock) : null,
    computed: productId ? store.stockFor(database, productId) : null,
    movements: rows.map((r) => ({
      id: String(r.id), productId: String(r.product_id), qtyDelta: Number(r.qty_delta),
      kind: String(r.kind), source: String(r.source), at: String(r.at)
    }))
  };
}

module.exports = {
  MAX_OPS_PER_REQUEST,
  validateOp,
  resolveUpdates,
  enqueueOps,
  pendingOps,
  markApplied,
  retryFailed,
  failedOps,
  SYNC_MAX_ATTEMPTS,
  ackFor,
  storedRejections,
  listConflicts,
  reviewConflict,
  catalog,
  customers,
  balances,
  stockView,
  allocateMobileInvoiceNumber,
  maxMobileSuffix,
  sameValue,
  timeOf
};
