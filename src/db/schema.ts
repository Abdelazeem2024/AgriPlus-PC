/**
 * Drizzle ORM Schema — مطابق حرفيًا لجداول SQLite التي ينشئها electron/db.cjs
 * وelectron/sync/syncStore.cjs (متوسط ٢٥/D4). كان متأخرًا: أعمدة ربط
 * التحصيل/التسوية بالفاتورة وجداول كاملة غائبة، فأي db:generate/push
 * كان سيحذفها. حارس guard-1767-medium24-29 يقارن هذا الملف بقاعدة
 * منشأة فعليًا جدولًا جدولًا وعمودًا عمودًا — أي عمود جديد في القاعدة
 * بلا مقابل هنا (أو العكس) يفشل الحارس قبل أي توليد.
 */
import { sqliteTable, text, real, integer, primaryKey } from 'drizzle-orm/sqlite-core';

export const meta = sqliteTable('meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull()
});

export const customers = sqliteTable('customers', {
  id: text('id').primaryKey(),
  syncOpId: text('sync_op_id').default(''),
  name: text('name').notNull(),
  phone: text('phone').default(''),
  address: text('address').default(''),
  region: text('region').default(''),
  notes: text('notes').default(''),
  status: text('status').default('active'),
  representativeId: text('representative_id'),
  openingBalance: real('opening_balance').default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  openingBalanceDate: text('opening_balance_date'),
  extraJson: text('extra_json')
});

export const representatives = sqliteTable('representatives', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').default(''),
  company: text('company').default(''),
  region: text('region').default(''),
  notes: text('notes').default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  openingBalance: real('opening_balance').default(0),
  openingBalanceDate: text('opening_balance_date'),
  extraJson: text('extra_json')
});

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  syncOpId: text('sync_op_id').default(''),
  name: text('name').notNull(),
  tradeName: text('trade_name').default(''),
  activeIngredient: text('active_ingredient').default(''),
  concentration: text('concentration').default(''),
  company: text('company').default(''),
  unit: text('unit').default('عبوة'),
  purchasePrice: real('purchase_price').default(0),
  salePrice: real('sale_price').default(0),
  minStock: real('min_stock').default(0),
  currentStock: real('current_stock').default(0),
  category: text('category').default('insecticide'),
  notes: text('notes').default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  extraJson: text('extra_json')
});

export const invoices = sqliteTable('invoices', {
  id: text('id').primaryKey(),
  number: text('number').notNull(),
  customerId: text('customer_id').notNull(),
  customerName: text('customer_name').notNull(),
  itemsJson: text('items_json').notNull(),
  subtotal: real('subtotal').default(0),
  discount: real('discount').default(0),
  total: real('total').default(0),
  notes: text('notes').default(''),
  date: text('date').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  printedAt: text('printed_at').default(''),
  syncOpId: text('sync_op_id').default(''),
  extraJson: text('extra_json')
});

export const collections = sqliteTable('collections', {
  id: text('id').primaryKey(),
  customerId: text('customer_id').notNull(),
  customerName: text('customer_name').notNull(),
  amount: real('amount').notNull(),
  invoiceId: text('invoice_id').default(''),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  createdAt: text('created_at').notNull(),
  syncOpId: text('sync_op_id').default(''),
  extraJson: text('extra_json')
});

export const customerSettlements = sqliteTable('customer_settlements', {
  id: text('id').primaryKey(),
  customerId: text('customer_id').notNull(),
  customerName: text('customer_name').notNull(),
  amount: real('amount').notNull(),
  invoiceId: text('invoice_id').default(''),
  invoiceNumber: text('invoice_number').default(''),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').default(''),
  extraJson: text('extra_json')
});

export const returns = sqliteTable('returns', {
  id: text('id').primaryKey(),
  invoiceId: text('invoice_id').default(''),
  customerId: text('customer_id').notNull(),
  customerName: text('customer_name').notNull(),
  itemsJson: text('items_json').notNull(),
  total: real('total').default(0),
  totalCost: real('total_cost').default(0),
  costUnknown: integer('cost_unknown'),
  refundAmount: real('refund_amount').default(0),
  discount: real('discount').default(0),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  createdAt: text('created_at').notNull(),
  syncOpId: text('sync_op_id').default(''),
  cancelReason: text('cancel_reason').default(''),
  cancelledAt: text('cancelled_at').default(''),
  cancelled: integer('cancelled').default(0),
  cashNotReturned: real('cash_not_returned'),
  extraJson: text('extra_json')
});

export const stockReceipts = sqliteTable('stock_receipts', {
  id: text('id').primaryKey(),
  representativeId: text('representative_id').notNull(),
  representativeName: text('representative_name').notNull(),
  itemsJson: text('items_json').notNull(),
  totalValue: real('total_value').default(0),
  paidAmount: real('paid_amount').default(0),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  createdAt: text('created_at').notNull(),
  extraJson: text('extra_json')
});

export const representativeReturns = sqliteTable('representative_returns', {
  id: text('id').primaryKey(),
  representativeId: text('representative_id').notNull(),
  representativeName: text('representative_name').notNull(),
  itemsJson: text('items_json').notNull(),
  totalValue: real('total_value').default(0),
  paidAmount: real('paid_amount').default(0),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  createdAt: text('created_at').notNull(),
  extraJson: text('extra_json')
});

export const payments = sqliteTable('payments', {
  id: text('id').primaryKey(),
  representativeId: text('representative_id').notNull(),
  representativeName: text('representative_name').notNull(),
  amount: real('amount').notNull(),
  stockReceiptId: text('stock_receipt_id').default(''),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  createdAt: text('created_at').notNull(),
  extraJson: text('extra_json')
});

export const expenses = sqliteTable('expenses', {
  id: text('id').primaryKey(),
  category: text('category').default(''),
  amount: real('amount').notNull(),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  representativeId: text('representative_id').default(''),
  representativeName: text('representative_name').default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').default(''),
  extraJson: text('extra_json')
});

export const stockMovements = sqliteTable('stock_movements', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull(),
  productName: text('product_name').notNull(),
  type: text('type').notNull(),
  quantity: real('quantity').notNull(),
  reference: text('reference').default(''),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  extraJson: text('extra_json')
});

export const settings = sqliteTable('settings', {
  id: integer('id').primaryKey(),
  name: text('name').default(''),
  phone: text('phone').default(''),
  address: text('address').default(''),
  logo: text('logo').default(''),
  currency: text('currency').default('ج.م'),
  profitPassword: text('profit_password').default(''),
  invoicePaperSize: text('invoice_paper_size').default(''),
  extraJson: text('extra_json').default('')
});

export const license = sqliteTable('license', {
  id: integer('id').primaryKey(),
  activated: integer('activated').default(0),
  type: text('type').default('trial'),
  machineId: text('machine_id').default(''),
  expiresAt: text('expires_at'),
  activatedAt: text('activated_at'),
  licenseCode: text('license_code').default(''),
  expiryBasis: text('expiry_basis'),
  lastSeenAt: text('last_seen_at'),
  hwFingerprint: text('hw_fingerprint'),
  legacyPaidAt: text('legacy_paid_at'),
  machineIdHash: text('machine_id_hash')
});

export const inventoryLayers = sqliteTable('inventory_layers', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull(),
  quantity: real('quantity').notNull(),
  unitCost: real('unit_cost').notNull(),
  receiptId: text('receipt_id').notNull(),
  date: text('date').notNull(),
  seq: integer('seq').default(0),
  createdAt: text('created_at').default(''),
  extraJson: text('extra_json'),
  costUnknown: integer('cost_unknown'),
  availableFrom: text('available_from')
});

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id').default(''),
  details: text('details').default(''),
  timestamp: text('timestamp').notNull(),
  extraJson: text('extra_json')
});

export const openingInventoryDocs = sqliteTable('opening_inventory_docs', {
  id: text('id').primaryKey(),
  docNumber: text('doc_number').notNull(),
  openingDate: text('opening_date').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  approvedAt: text('approved_at'),
  createdBy: text('created_by').default(''),
  approvedBy: text('approved_by').default(''),
  status: text('status').notNull().default('draft'),
  entryMode: text('entry_mode').notNull().default('manual'),
  groupsJson: text('groups_json').notNull().default('[]'),
  itemsJson: text('items_json').notNull().default('[]'),
  itemCount: integer('item_count').default(0),
  totalQuantity: real('total_quantity').default(0),
  totalValuedAmount: real('total_valued_amount').default(0),
  unknownCostCount: integer('unknown_cost_count').default(0),
  notes: text('notes').default(''),
  extraJson: text('extra_json')
});

export const openingInventoryAdjustments = sqliteTable('opening_inventory_adjustments', {
  id: text('id').primaryKey(),
  docId: text('doc_id').notNull(),
  docNumber: text('doc_number').notNull(),
  adjustmentType: text('adjustment_type').notNull(),
  reason: text('reason').default(''),
  adjustedBy: text('adjusted_by').default(''),
  date: text('date').notNull(),
  createdAt: text('created_at').notNull(),
  itemsJson: text('items_json').notNull().default('[]'),
  notes: text('notes').default(''),
  extraJson: text('extra_json')
});

export const preservedUnknownSections = sqliteTable('preserved_unknown_sections', {
  section: text('section').notNull(),
  idx: integer('idx').notNull(),
  kind: text('kind').notNull(),
  valueJson: text('value_json').notNull()
}, (table) => [primaryKey({ columns: [table.section, table.idx] })]);

export const stockLedger = sqliteTable('stock_ledger', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull(),
  qtyDelta: real('qty_delta').notNull(),
  kind: text('kind').notNull(),
  refType: text('ref_type').notNull().default(''),
  refId: text('ref_id').notNull().default(''),
  source: text('source').notNull(),
  at: text('at').notNull(),
  createdAt: text('created_at').notNull()
});

export const syncDevices = sqliteTable('sync_devices', {
  id: text('id').primaryKey(),
  label: text('label').notNull().default(''),
  tokenHash: text('token_hash').notNull(),
  pairedIp: text('paired_ip').notNull().default(''),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at'),
  lastSeq: integer('last_seq').notNull().default(0),
  appliedSeq: integer('applied_seq').notNull().default(0),
  revokedAt: text('revoked_at'),
  tokenExpiresAt: text('token_expires_at')
});

export const syncPairCodes = sqliteTable('sync_pair_codes', {
  codeHash: text('code_hash').primaryKey(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at')
});

export const syncOps = sqliteTable('sync_ops', {
  opId: text('op_id').primaryKey(),
  recvSeq: integer('recv_seq').notNull(),
  deviceId: text('device_id').notNull(),
  deviceSeq: integer('device_seq').notNull(),
  kind: text('kind').notNull(),
  at: text('at').notNull(),
  payloadJson: text('payload_json').notNull(),
  payloadHash: text('payload_hash').notNull(),
  invoiceNumber: text('invoice_number'),
  status: text('status').notNull().default('pending'),
  reason: text('reason'),
  attempts: integer('attempts').notNull().default(0),
  receivedAt: text('received_at').notNull(),
  appliedAt: text('applied_at')
});

export const syncConflicts = sqliteTable('sync_conflicts', {
  id: text('id').primaryKey(),
  entity: text('entity').notNull(),
  entityId: text('entity_id').notNull(),
  field: text('field').notNull(),
  localValue: text('local_value'),
  remoteValue: text('remote_value'),
  localAt: text('local_at'),
  remoteAt: text('remote_at'),
  winner: text('winner').notNull(),
  deviceId: text('device_id').notNull().default(''),
  deviceLabel: text('device_label').notNull().default(''),
  detectedAt: text('detected_at').notNull(),
  reviewedAt: text('reviewed_at'),
  reviewedBy: text('reviewed_by')
});

export const syncOpRejections = sqliteTable('sync_op_rejections', {
  deviceId: text('device_id').notNull(),
  deviceSeq: integer('device_seq').notNull(),
  opId: text('op_id').notNull().default(''),
  reason: text('reason').notNull().default(''),
  message: text('message').notNull().default(''),
  at: text('at').notNull()
}, (table) => [primaryKey({ columns: [table.deviceId, table.deviceSeq] })]);

export const syncAppliedOps = sqliteTable('sync_applied_ops', {
  opId: text('op_id').primaryKey(),
  appliedAt: text('applied_at').notNull()
});
